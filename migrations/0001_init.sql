-- Accounts. People sign in with Google; the first sign-in needs an invite.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,    -- last change number given out in this account
  layout INTEGER NOT NULL DEFAULT 0  -- current layout version, 0 while there is none
);

CREATE TABLE invites (
  hash TEXT PRIMARY KEY,             -- SHA-256 of the code in the link
  email TEXT,                        -- when set, only this Google account can use it
  created INTEGER NOT NULL,
  used INTEGER,
  used_by INTEGER REFERENCES users (id)
);

CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,             -- SHA-256 of the cookie
  user INTEGER NOT NULL REFERENCES users (id),
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user);

-- Every version is kept, so a change can be undone.
CREATE TABLE layouts (
  user INTEGER NOT NULL REFERENCES users (id),
  version INTEGER NOT NULL,
  body TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user, version)
) WITHOUT ROWID;

-- The latest value of every cell. An empty value is a cleared cell.
CREATE TABLE cells (
  user INTEGER NOT NULL,
  page TEXT NOT NULL,
  row TEXT NOT NULL,
  col TEXT NOT NULL,
  value TEXT NOT NULL,
  at INTEGER NOT NULL,               -- when it was typed, ms since 1970
  seq INTEGER NOT NULL,              -- change number, so devices can ask for what is new
  PRIMARY KEY (user, page, row, col)
) WITHOUT ROWID;
CREATE INDEX cells_seq ON cells (user, seq);

-- Earlier values. Edits of one cell within ten minutes are kept as one version.
CREATE TABLE history (
  id INTEGER PRIMARY KEY,
  user INTEGER NOT NULL,
  page TEXT NOT NULL,
  row TEXT NOT NULL,
  col TEXT NOT NULL,
  value TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX history_cell ON history (user, page, row, col, at);
