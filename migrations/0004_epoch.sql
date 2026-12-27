-- Settings of the whole database. "epoch" changes when the database is restored from a backup
-- (npm run admin -- epoch): devices see the new value and send all their notes again, so
-- nothing typed after the backup was made is lost.
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

INSERT INTO meta (key, value) VALUES ('epoch', lower(hex(randomblob(8))));
