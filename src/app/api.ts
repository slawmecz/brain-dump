/**
 * Requests for notes name the account this tab shows. Once another account signs in on the
 * same browser, the cookie is that account's: the server then refuses this tab instead of
 * answering with the other account's notes, and the tab asks to sign in again.
 */
let shown = 0;

export function showAccount(id: number): void {
  shown = id;
}

export function api(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (shown) headers.set("x-account", String(shown));
  return fetch(url, { ...init, headers });
}
