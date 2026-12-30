-- What each account saved per day (UTC). One account may save only so much a day, so that it
-- can't use up the database's daily writes for every account.
CREATE TABLE saves (
  user INTEGER NOT NULL REFERENCES users (id),
  day TEXT NOT NULL,                    -- YYYY-MM-DD in UTC
  versions INTEGER NOT NULL DEFAULT 0,  -- new versions of notes
  layouts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user, day)
) WITHOUT ROWID;

-- Characters each account keeps in the history of its notes and in its layouts. Nothing is
-- ever deleted, so a full database would stay full: one account may keep only so much.
ALTER TABLE users ADD COLUMN stored INTEGER NOT NULL DEFAULT 0;

UPDATE users SET stored =
  (SELECT coalesce(sum(length(value)), 0) FROM history WHERE history.user = users.id) +
  (SELECT coalesce(sum(length(body)), 0) FROM layouts WHERE layouts.user = users.id);

CREATE TRIGGER history_stored AFTER INSERT ON history
BEGIN
  UPDATE users SET stored = stored + length(NEW.value) WHERE id = NEW.user;
END;

CREATE TRIGGER history_stored_grow AFTER UPDATE OF value ON history
BEGIN
  UPDATE users SET stored = stored + length(NEW.value) - length(OLD.value) WHERE id = NEW.user;
END;

CREATE TRIGGER layouts_stored AFTER INSERT ON layouts
BEGIN
  UPDATE users SET stored = stored + length(NEW.body) WHERE id = NEW.user;
END;
