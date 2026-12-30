-- An account's Clockify API key, to read its hours. The key is never sent back to a browser,
-- and disconnecting removes the row: it is a key, not a note.
CREATE TABLE clockify (
  user INTEGER PRIMARY KEY REFERENCES users (id),
  key TEXT NOT NULL,
  workspace TEXT NOT NULL,             -- the Clockify user's active workspace
  person TEXT NOT NULL,                -- the Clockify user's id
  zone TEXT NOT NULL,                  -- the Clockify user's time zone: it decides the day
  name TEXT NOT NULL,                  -- the Clockify user's name, shown in the app
  checked INTEGER NOT NULL DEFAULT 0,  -- when the hours were last read, ms since 1970
  problem TEXT NOT NULL DEFAULT '',    -- what went wrong then, '' when nothing did
  projects TEXT NOT NULL DEFAULT '[]', -- the workspace's projects, ids and names, as JSON
  listed INTEGER NOT NULL DEFAULT 0    -- when that list was read
);
