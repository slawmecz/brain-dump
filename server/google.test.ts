import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { verifyGoogle } from "./google";

const google = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(google.publicKey)), kid: "g1", alg: "RS256" }],
});

interface Options {
  claims?: Record<string, unknown>;
  issuer?: string;
  audience?: string;
  expires?: number | string;
  key?: CryptoKey;
}

function idToken({ claims, issuer, audience, expires, key }: Options = {}) {
  const payload = { sub: "1001", email: "Anna@Example.com", email_verified: true, name: "Anna" };
  return new SignJWT({ ...payload, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "g1" })
    .setIssuer(issuer ?? "https://accounts.google.com")
    .setAudience(audience ?? "client-1")
    .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
    .setExpirationTime(expires ?? "1h")
    .sign(key ?? google.privateKey);
}

describe("Google ID tokens", () => {
  it("accepts a token Google signed for this app", async () => {
    expect(await verifyGoogle(await idToken(), "client-1", keys)).toEqual({
      email: "anna@example.com",
      name: "Anna",
      sub: "1001",
    });
  });

  it("refuses a token made for another app", async () => {
    const token = await idToken({ audience: "client-2" });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow();
  });

  it("refuses a token from someone else than Google", async () => {
    const token = await idToken({ issuer: "https://accounts.example.com" });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow();
  });

  it("refuses a token signed with another key", async () => {
    const token = await idToken({ key: stranger.privateKey });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow();
  });

  it("refuses an expired token", async () => {
    const token = await idToken({ expires: Math.floor(Date.now() / 1000) - 60 });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow();
  });

  it("refuses an address Google has not confirmed", async () => {
    const token = await idToken({ claims: { email_verified: false } });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow("not confirmed");
  });

  it("refuses everything when the client id is missing", async () => {
    await expect(verifyGoogle(await idToken({ audience: "" }), "", keys)).rejects.toThrow();
  });

  it("refuses a token that names no Google account", async () => {
    const token = await idToken({ claims: { sub: undefined } });
    await expect(verifyGoogle(token, "client-1", keys)).rejects.toThrow("no Google account");
  });
});
