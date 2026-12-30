import { env } from "cloudflare:workers";
import { createApp, type Bindings, type Deps } from "./app";
import { sha256 } from "./tokens";

export const SITE = "https://notes.test";
export const DAY = 86_400_000;

/** The tests' CLOCKIFY_SECRET: 32 bytes like the real one, but not random. */
export const SECRET = btoa("a test secret, thirty-two bytes.");

/**
 * Stands in for Google: the token "google:anna@example.com" signs in anna@example.com, and
 * "google:anna@example.com/2" another Google account with the same address.
 */
async function fakeGoogle(token: string) {
  if (!token.startsWith("google:")) throw new Error("not signed by Google");
  const [email, sub = `id-${email}`] = token.slice("google:".length).split("/");
  return { email, name: email.split("@")[0], sub };
}

export type TestApp = ReturnType<typeof testApp>;

export function testApp(bindings: Partial<Bindings> = {}, deps: Partial<Deps> = {}) {
  const clock = { now: Date.UTC(2027, 0, 5, 12) };
  return {
    clock,
    app: createApp({ verifyGoogle: fakeGoogle, now: () => clock.now, ...deps }),
    bindings: {
      DB: env.DB,
      GOOGLE_CLIENT_ID: "test-client",
      CLOCKIFY_SECRET: SECRET,
      ...bindings,
    } as Bindings,
  };
}

/** One browser: it keeps the session cookie between requests. */
export class Browser {
  cookie = "";
  /** The account its tab shows, from the last sign-in: named in every request, as by the app. */
  account = "";

  constructor(private t: TestApp) {}

  async call(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await this.t.app.request(
      `${SITE}/api${path}`,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          origin: SITE,
          "content-type": "application/json",
          ...(this.cookie && { cookie: this.cookie }),
          ...(this.account && { "x-account": this.account }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      this.t.bindings,
    );
    const cookie = res.headers.get("set-cookie");
    if (cookie) this.cookie = /Max-Age=0/i.test(cookie) ? "" : cookie.split(";")[0];
    if ((path === "/login" || path === "/me") && res.ok) {
      const { user } = (await res.clone().json()) as { user?: { id: number } };
      if (user) this.account = String(user.id);
    }
    return res;
  }

  async json<T = any>(path: string, body?: unknown): Promise<T> {
    const res = await this.call(path, body);
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  }
}

export async function addInvite(code: string, created: number, email: string | null = null) {
  await env.DB.prepare(`INSERT INTO invites (hash, email, created) VALUES (?, ?, ?)`)
    .bind(await sha256(code), email, created)
    .run();
}

/** A signed-in browser of a new account. */
export async function signUp(t: TestApp, email = "anna@example.com") {
  const code = `invite-for-${email}`;
  await addInvite(code, t.clock.now);
  const browser = new Browser(t);
  const { user } = await browser.json<{ user: { id: number } }>("/login", {
    credential: `google:${email}`,
    invite: code,
  });
  return { browser, user };
}

/** Another device of an account that already exists. */
export async function signIn(t: TestApp, email = "anna@example.com") {
  const browser = new Browser(t);
  await browser.json("/login", { credential: `google:${email}` });
  return browser;
}

export const count = (table: string) =>
  env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");
