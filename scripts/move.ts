// What `npm run admin -- move <email> <new>` runs, the new address given as SQL text. A move is
// for an address whose Google account was lost or taken over, so every device signed in before
// it is signed out; the notes stay with the account. The server's tests run the same statements.
export const moveAccount = (user: number, email: string) => [
  `UPDATE users SET email = ${email} WHERE id = ${user}`,
  `DELETE FROM sessions WHERE user = ${user}`,
];
