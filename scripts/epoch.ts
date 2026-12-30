// What `npm run admin -- epoch --yes` runs after the database was put back to an earlier
// state, in this order: the notes first. The server's tests run the same statements.
export const AFTER_PUT_BACK = [
  // Every device sends all its notes again, so nothing typed since is lost.
  `UPDATE meta SET value = lower(hex(randomblob(8))) WHERE key = 'epoch'`,
  // A link switched off after that state would work again: every link goes off, and the
  // owner makes new ones.
  `UPDATE share_links SET revoked = strftime('%s', 'now') * 1000 WHERE revoked IS NULL`,
  // So would a device signed out, an invite used and a Clockify key removed since then:
  // everyone signs in again, open invites are made again, and keys are put in again.
  `DELETE FROM sessions`,
  `UPDATE invites SET used = strftime('%s', 'now') * 1000 WHERE used IS NULL`,
  `DELETE FROM clockify`,
];
