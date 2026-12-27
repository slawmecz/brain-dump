import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface GoogleProfile {
  email: string;
  name: string;
}

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** Checks the ID token from the "Sign in with Google" button. Throws when it is not valid. */
export async function verifyGoogle(
  token: string,
  clientId: string,
  keys: JWTVerifyGetKey = googleKeys,
): Promise<GoogleProfile> {
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID is not set");
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ["RS256"],
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: clientId,
  });
  if (typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("Google has not confirmed this email address");
  }
  return {
    email: payload.email.toLowerCase(),
    name: typeof payload.name === "string" ? payload.name : "",
  };
}
