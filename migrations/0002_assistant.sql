-- How much each account used the assistant per day, to keep the bill for the AI in check.
CREATE TABLE ai_usage (
  user INTEGER NOT NULL REFERENCES users (id),
  day TEXT NOT NULL,                 -- YYYY-MM-DD in UTC
  requests INTEGER NOT NULL DEFAULT 0,
  input INTEGER NOT NULL DEFAULT 0,  -- tokens
  output INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user, day)
) WITHOUT ROWID;

-- A version made by taking back a change holds the version it brought back, so taking back
-- again goes one step further instead of redoing the change.
ALTER TABLE layouts ADD COLUMN restores INTEGER;
