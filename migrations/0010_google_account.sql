-- The Google account each account signs in with: Google's id for it ("sub"), which never
-- changes, while an address can pass to someone else (a work address, or one on an own domain).
-- Kept at the first sign-in; a later one must come from the same Google account. `admin move`
-- clears it, so that the new address can sign in.
ALTER TABLE users ADD COLUMN google TEXT;
