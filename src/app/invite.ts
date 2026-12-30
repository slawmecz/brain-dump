interface Address {
  pathname: string;
  search: string;
  hash: string;
}

const inHash = (hash: string) => new URLSearchParams(hash.slice(1)).get("invite");

/**
 * The code of an invite link. A link carries it after the # (#invite=...), which no server, log
 * or search engine sees; links made before have it in the query (?invite=...).
 */
export function inviteCode(where: Address): string | undefined {
  return inHash(where.hash) ?? new URLSearchParams(where.search).get("invite") ?? undefined;
}

/** The address without the invite's code, or null when it has none. The # of a tab stays. */
export function withoutInvite(where: Address): string | null {
  const hash = inHash(where.hash) === null ? where.hash : "";
  if (!where.search && hash === where.hash) return null;
  return where.pathname + hash;
}
