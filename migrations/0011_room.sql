-- Room an account may keep, in characters, when the owner gave it more than STORED_LIMIT in
-- server/allowance.ts with `npm run admin -- room`. NULL: STORED_LIMIT.
ALTER TABLE users ADD COLUMN room INTEGER;
