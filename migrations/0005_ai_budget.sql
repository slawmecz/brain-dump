-- What the assistant cost per month (UTC), all accounts together, in millionths of a dollar.
-- held: the most that model calls still running can cost. When a call ends, its real cost
-- moves to spent; a call that never ends keeps its part held, so the month still can't go over.
CREATE TABLE ai_month (
  month TEXT PRIMARY KEY,            -- YYYY-MM
  spent INTEGER NOT NULL DEFAULT 0,
  held INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- What each account's requests cost, in millionths of a dollar.
ALTER TABLE ai_usage ADD COLUMN cost INTEGER NOT NULL DEFAULT 0;
