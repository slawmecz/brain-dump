-- Read-only links to one project, for someone without an account. Only the SHA-256 of a link's
-- key is kept, so a copy of the database opens nothing. A link switched off stays off.
CREATE TABLE share_links (
  hash TEXT PRIMARY KEY,               -- SHA-256 of the key, hex
  user INTEGER NOT NULL REFERENCES users (id),
  page TEXT NOT NULL,                  -- the project's page id
  label TEXT NOT NULL,                 -- who it is for, in the owner's words
  made INTEGER NOT NULL,               -- ms since 1970
  revoked INTEGER,                     -- when it was switched off
  day TEXT NOT NULL DEFAULT '',        -- the UTC day that `loads` counts
  loads INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE INDEX share_links_user ON share_links (user);

CREATE TRIGGER share_links_kept BEFORE DELETE ON share_links
BEGIN
  SELECT RAISE(ABORT, 'a share link is never deleted');
END;

-- INSERT OR REPLACE deletes without firing delete triggers, hence the check on insert.
CREATE TRIGGER share_links_once BEFORE INSERT ON share_links
WHEN EXISTS (SELECT 1 FROM share_links WHERE hash = NEW.hash)
BEGIN
  SELECT RAISE(ABORT, 'a share link is never replaced');
END;

CREATE TRIGGER share_links_fixed BEFORE UPDATE OF hash, user, page, label, made ON share_links
BEGIN
  SELECT RAISE(ABORT, 'a share link keeps its key, account, project and label');
END;

CREATE TRIGGER share_links_off BEFORE UPDATE OF revoked ON share_links
WHEN OLD.revoked IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a share link switched off stays off');
END;
