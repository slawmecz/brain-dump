-- Each account's own part of the epoch (see 0004). It changes when a device of the account is
-- ahead of the database, which then was put back: the account's other devices send all their
-- notes again too, also those that can't tell by themselves.
ALTER TABLE users ADD COLUMN epoch TEXT NOT NULL DEFAULT '';
