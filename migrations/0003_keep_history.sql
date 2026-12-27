-- Every version of every cell is kept. A version only grows while someone types on (see
-- server/sync.ts); any other edit is a new version, so no text that reached the server is lost.

-- The change number of the edit, so a device or an export can read the history in steps.
ALTER TABLE history ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
CREATE INDEX history_seq ON history (user, seq);

-- Nothing that holds notes can be deleted or overwritten, not even by a mistaken command.
-- INSERT OR REPLACE deletes without firing delete triggers, hence the checks on insert.
CREATE TRIGGER history_keep BEFORE DELETE ON history
BEGIN
  SELECT RAISE(ABORT, 'history is never deleted');
END;

CREATE TRIGGER history_grow BEFORE UPDATE ON history
WHEN NEW.id IS NOT OLD.id OR NEW.user IS NOT OLD.user OR NEW.page IS NOT OLD.page
  OR NEW.row IS NOT OLD.row OR NEW.col IS NOT OLD.col
  OR substr(NEW.value, 1, length(OLD.value)) IS NOT OLD.value
BEGIN
  SELECT RAISE(ABORT, 'a version in the history can only grow');
END;

CREATE TRIGGER history_once BEFORE INSERT ON history
WHEN EXISTS (SELECT 1 FROM history WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'history is never replaced');
END;

CREATE TRIGGER cells_keep BEFORE DELETE ON cells
BEGIN
  SELECT RAISE(ABORT, 'cells are never deleted');
END;

CREATE TRIGGER layouts_keep BEFORE DELETE ON layouts
BEGIN
  SELECT RAISE(ABORT, 'layouts are never deleted');
END;

CREATE TRIGGER layouts_fixed BEFORE UPDATE ON layouts
BEGIN
  SELECT RAISE(ABORT, 'a saved layout never changes');
END;

CREATE TRIGGER layouts_once BEFORE INSERT ON layouts
WHEN EXISTS (SELECT 1 FROM layouts WHERE user = NEW.user AND version = NEW.version)
BEGIN
  SELECT RAISE(ABORT, 'a saved layout never changes');
END;
