// What `npm run admin -- signout <email>` and `move <email> <new>` run, the new address given
// as SQL text. The server's tests run the same statements.

/**
 * Ends what a session could have opened: the sessions, and the share links, which go on
 * working without one. The owner makes new links for whoever should still read.
 */
export const signOutAccount = (user: number) => [
  `DELETE FROM sessions WHERE user = ${user}`,
  `UPDATE share_links SET revoked = strftime('%s', 'now') * 1000
   WHERE user = ${user} AND revoked IS NULL`,
];

/**
 * A move is for an address whose Google account was lost or taken over, so it signs the
 * account out everywhere, and the account takes the Google account that signs in next with
 * the new address; the notes stay with the account. A Clockify key put in by whoever had the
 * old account would go on writing hours, so Clockify is connected again too.
 */
export const moveAccount = (user: number, email: string) => [
  `UPDATE users SET email = ${email}, google = NULL WHERE id = ${user}`,
  ...signOutAccount(user),
  `DELETE FROM clockify WHERE user = ${user}`,
];
