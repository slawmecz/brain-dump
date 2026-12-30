import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { moveAccount } from "../scripts/move";
import { addInvite, Browser, count, DAY, signIn, signUp, SITE, testApp } from "./test-helpers";
import { sha256 } from "./tokens";

describe("sign-in", () => {
  it("tells a signed-out browser which Google client to use", async () => {
    const res = await new Browser(testApp()).call("/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ clientId: "test-client" });
  });

  it("answers with headers that keep the API from being framed or sniffed", async () => {
    const res = await new Browser(testApp()).call("/me");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("needs an invite for a new account", async () => {
    const res = await new Browser(testApp()).call("/login", {
      credential: "google:anna@example.com",
    });
    expect(res.status).toBe(403);
    expect(await count("users")).toBe(0);
  });

  it("makes the account with an invite and keeps the browser signed in", async () => {
    const t = testApp();
    await addInvite("code-1", t.clock.now);
    const browser = new Browser(t);
    const res = await browser.call("/login", {
      credential: "google:anna@example.com",
      invite: "code-1",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { id: 1, email: "anna@example.com", name: "anna", ai: false },
    });

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-session=[\w-]{43};/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=31536000"]) {
      expect(cookie).toContain(part);
    }
    expect((await browser.json("/me")).user.email).toBe("anna@example.com");
  });

  it("keeps the Google account of the first sign-in and refuses another with the same address", async () => {
    const t = testApp();
    await signUp(t, "anna@example.com");
    const other = await new Browser(t).call("/login", { credential: "google:anna@example.com/2" });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ error: "google account" });
    const same = await new Browser(t).call("/login", { credential: "google:anna@example.com" });
    expect(same.status).toBe(200);
  });

  it("takes the Google account of an account made before they were kept at its next sign-in", async () => {
    const t = testApp();
    await env.DB.prepare(
      `INSERT INTO users (email, name, created) VALUES ('anna@example.com', 'Anna', 0)`,
    ).run();
    const first = await new Browser(t).call("/login", { credential: "google:anna@example.com/7" });
    expect(first.status).toBe(200);
    const row = await env.DB.prepare(`SELECT google FROM users`).first<{ google: string }>();
    expect(row?.google).toBe("7");
    const other = await new Browser(t).call("/login", { credential: "google:anna@example.com/8" });
    expect(other.status).toBe(403);
  });

  it("uses an invite only once", async () => {
    const t = testApp();
    await addInvite("code-1", t.clock.now);
    await new Browser(t).json("/login", {
      credential: "google:anna@example.com",
      invite: "code-1",
    });
    const res = await new Browser(t).call("/login", {
      credential: "google:ben@example.com",
      invite: "code-1",
    });
    expect(res.status).toBe(403);
  });

  it("uses up a link that someone who has an account opens", async () => {
    const t = testApp();
    await signUp(t);
    await addInvite("code-1", t.clock.now);
    const anna = await new Browser(t).call("/login", {
      credential: "google:anna@example.com",
      invite: "code-1",
    });
    expect(anna.status).toBe(200);
    const stranger = await new Browser(t).call("/login", {
      credential: "google:ben@example.com",
      invite: "code-1",
    });
    expect(stranger.status).toBe(403);
  });

  it("leaves the link open when the account could not be made", async () => {
    const t = testApp();
    await addInvite("code-1", t.clock.now);
    const db = env.DB;
    let failed = false;
    t.bindings.DB = new Proxy(db, {
      get(target, key) {
        if (key === "batch" && !failed) {
          failed = true;
          return () => Promise.reject(new Error("D1_ERROR: database or disk is full"));
        }
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const login = { credential: "google:anna@example.com", invite: "code-1" };
    expect((await new Browser(t).call("/login", login)).status).toBe(500);
    expect((await new Browser(t).call("/login", login)).status).toBe(200);
  });

  it("keeps an invite for one address to that address", async () => {
    const t = testApp();
    await addInvite("code-1", t.clock.now, "anna@example.com");
    const ben = await new Browser(t).call("/login", {
      credential: "google:ben@example.com",
      invite: "code-1",
    });
    expect(ben.status).toBe(403);
    const anna = await new Browser(t).call("/login", {
      credential: "google:anna@example.com",
      invite: "code-1",
    });
    expect(anna.status).toBe(200);
  });

  it("refuses an invite older than two weeks", async () => {
    const t = testApp();
    await addInvite("code-1", t.clock.now - 15 * DAY);
    const res = await new Browser(t).call("/login", {
      credential: "google:anna@example.com",
      invite: "code-1",
    });
    expect(res.status).toBe(403);
  });

  it("lets a known account in on another device without an invite", async () => {
    const t = testApp();
    await signUp(t);
    const phone = await signIn(t);
    expect((await phone.json("/me")).user.email).toBe("anna@example.com");
  });

  it("refuses a token that Google did not sign", async () => {
    const res = await new Browser(testApp()).call("/login", { credential: "forged" });
    expect(res.status).toBe(401);
  });

  it("keeps only hashes of cookies and invite codes", async () => {
    const t = testApp();
    const { browser } = await signUp(t);
    const token = browser.cookie.slice(browser.cookie.indexOf("=") + 1);
    const session = await env.DB.prepare(`SELECT hash FROM sessions`).first<string>("hash");
    expect(session).toBe(await sha256(token));
    const invite = await env.DB.prepare(`SELECT hash FROM invites`).first<string>("hash");
    expect(invite).toBe(await sha256("invite-for-anna@example.com"));
  });

  it("gives the assistant only to the accounts on the list", async () => {
    const t = testApp({ AI_EMAILS: "anna@example.com, carl@example.com" });
    const anna = await signUp(t, "anna@example.com");
    const ben = await signUp(t, "ben@example.com");
    expect((await anna.browser.json("/me")).user.ai).toBe(true);
    expect((await ben.browser.json("/me")).user.ai).toBe(false);
  });

  it("signs out", async () => {
    const t = testApp();
    const { browser } = await signUp(t);
    const res = await browser.call("/logout", {});
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-session=;/);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await count("sessions")).toBe(0);
    expect((await browser.call("/me")).status).toBe(401);
  });

  it("moves an account to another address, signs out its devices and keeps its notes", async () => {
    const t = testApp();
    const anna = await signUp(t, "anna@example.com");
    const phone = await signIn(t, "anna@example.com");
    const ben = await signUp(t, "ben@example.com");
    const note = {
      page: "log",
      row: "2027-01-05",
      col: "note",
      value: "Dentysta",
      at: t.clock.now,
    };
    const sync = (device: Browser, cells: object[] = []) =>
      device.json("/sync", { app: 1, user: anna.user.id, cursor: 0, layoutVersion: 0, cells });
    await sync(anna.browser, [note]);

    for (const statement of moveAccount(anna.user.id, "'anna.new@example.com'")) {
      await env.DB.prepare(statement).run();
    }
    expect((await anna.browser.call("/me")).status).toBe(401);
    expect((await phone.call("/me")).status).toBe(401);
    expect((await ben.browser.json("/me")).user.email).toBe("ben@example.com");
    const old = await new Browser(t).call("/login", { credential: "google:anna@example.com" });
    expect(old.status).toBe(403);
    const moved = await signIn(t, "anna.new@example.com");
    expect((await moved.json("/me")).user).toMatchObject({ id: anna.user.id });
    expect((await sync(moved)).cells).toMatchObject([{ value: "Dentysta" }]);
  });

  it("renews a session that is in use, about once a month", async () => {
    const t = testApp();
    const { browser } = await signUp(t);
    t.clock.now += 10 * DAY;
    expect((await browser.call("/me")).headers.get("set-cookie")).toBeNull();
    t.clock.now += 30 * DAY;
    expect((await browser.call("/me")).headers.get("set-cookie")).toContain("Max-Age=31536000");
    t.clock.now += 300 * DAY;
    expect((await browser.call("/me")).status).toBe(200);
  });

  it("ends a session after a year without use", async () => {
    const t = testApp();
    const { browser } = await signUp(t);
    t.clock.now += 366 * DAY;
    expect((await browser.call("/me")).status).toBe(401);
  });

  it("refuses changes sent by another site or as a form", async () => {
    const t = testApp();
    const { browser, user } = await signUp(t);
    const body = { app: 1, user: user.id, cursor: 0, layoutVersion: 0, cells: [] };
    const elsewhere = await browser.call("/sync", body, { origin: "https://evil.example" });
    expect(elsewhere.status).toBe(403);
    const form = await browser.call("/sync", body, { "content-type": "text/plain" });
    expect(form.status).toBe(415);
    expect((await browser.call("/sync", body, { origin: SITE })).status).toBe(200);
  });
});
