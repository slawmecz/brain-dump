-- What each account keeps is counted in bytes of the database instead of characters typed: a
-- Polish letter takes two bytes and an emoji four, and every row also takes room for its place
-- (page, row and column) and in the indexes. The current text of every cell counts as well as
-- its history. With k the bytes of the place and n those of the text, a row takes:
--   in the history: its share of a page of 4 KB that holds as many whole rows as fit (so a
--     version of 2.1 KB takes a page of its own), or for a longer one its bytes and 1 KB; and
--     its entries in two indexes.
--   in the cells, and a layout with k = 0: up to about 1 KB lies in its page, with the room an
--     index page leaves free; a longer one takes whole pages of 4 KB besides. And its entry in
--     one index. A cell also keeps which browser sent its text and when it was typed
--     (migration 0014): up to 16 bytes that a layout has not.
-- Measured on a database, the count came out at or above its real growth for short notes, long
-- ones, pasted texts, and texts corrected in the middle many times.

DROP TRIGGER history_stored;
DROP TRIGGER history_stored_grow;
DROP TRIGGER layouts_stored;

CREATE TRIGGER history_stored AFTER INSERT ON history
BEGIN
  UPDATE users SET stored = stored + (
    SELECT CASE WHEN k + n <= 4034 THEN 4096 / (4088 / (k + n + 27)) ELSE k + n + 1024 END
      + k * 5 / 4 + 60
    FROM (SELECT length(CAST(NEW.page || NEW.row || NEW.col AS BLOB)) AS k,
      length(CAST(NEW.value AS BLOB)) AS n))
  WHERE id = NEW.user;
END;

CREATE TRIGGER history_stored_grow AFTER UPDATE OF value ON history
BEGIN
  UPDATE users SET stored = stored + (
    SELECT sum(sign * (CASE WHEN k + n <= 4034 THEN 4096 / (4088 / (k + n + 27))
      ELSE k + n + 1024 END + k * 5 / 4 + 60))
    FROM (SELECT 1 AS sign, length(CAST(NEW.page || NEW.row || NEW.col AS BLOB)) AS k,
        length(CAST(NEW.value AS BLOB)) AS n
      UNION ALL
      SELECT -1, length(CAST(OLD.page || OLD.row || OLD.col AS BLOB)),
        length(CAST(OLD.value AS BLOB))))
  WHERE id = NEW.user;
END;

CREATE TRIGGER cells_stored AFTER INSERT ON cells
BEGIN
  UPDATE users SET stored = stored + (
    SELECT CASE WHEN k + n <= 964 THEN (k + n + 40) * 7 / 5
      ELSE 4096 * ((k + n + 3638) / 4092) + 640 END + k * 5 / 4 + 18
    FROM (SELECT length(CAST(NEW.page || NEW.row || NEW.col AS BLOB)) AS k,
      length(CAST(NEW.value AS BLOB)) AS n))
  WHERE id = NEW.user;
END;

CREATE TRIGGER cells_stored_change AFTER UPDATE OF value ON cells
BEGIN
  UPDATE users SET stored = stored + (
    SELECT sum(sign * (CASE WHEN k + n <= 964 THEN (k + n + 40) * 7 / 5
      ELSE 4096 * ((k + n + 3638) / 4092) + 640 END + k * 5 / 4 + 18))
    FROM (SELECT 1 AS sign, length(CAST(NEW.page || NEW.row || NEW.col AS BLOB)) AS k,
        length(CAST(NEW.value AS BLOB)) AS n
      UNION ALL
      SELECT -1, length(CAST(OLD.page || OLD.row || OLD.col AS BLOB)),
        length(CAST(OLD.value AS BLOB))))
  WHERE id = NEW.user;
END;

CREATE TRIGGER layouts_stored AFTER INSERT ON layouts
BEGIN
  UPDATE users SET stored = stored + (
    SELECT CASE WHEN n <= 980 THEN (n + 24) * 7 / 5
      ELSE 4096 * ((n + 3622) / 4092) + 640 END + 18
    FROM (SELECT length(CAST(NEW.body AS BLOB)) AS n))
  WHERE id = NEW.user;
END;

-- What the accounts keep already, counted the same way.
UPDATE users SET stored = 0;

UPDATE users SET stored = kept.bytes
FROM (
  SELECT user, sum(bytes) AS bytes FROM (
    SELECT user, CASE WHEN k + n <= 4034 THEN 4096 / (4088 / (k + n + 27))
      ELSE k + n + 1024 END + k * 5 / 4 + 60 AS bytes
    FROM (SELECT user, length(CAST(page || row || col AS BLOB)) AS k,
      length(CAST(value AS BLOB)) AS n FROM history)
    UNION ALL
    SELECT user, CASE WHEN k + n <= 964 THEN (k + n + 40) * 7 / 5
      ELSE 4096 * ((k + n + 3638) / 4092) + 640 END + k * 5 / 4 + 18
    FROM (SELECT user, length(CAST(page || row || col AS BLOB)) AS k,
      length(CAST(value AS BLOB)) AS n FROM cells)
    UNION ALL
    SELECT user, CASE WHEN n <= 980 THEN (n + 24) * 7 / 5
      ELSE 4096 * ((n + 3622) / 4092) + 640 END + 18
    FROM (SELECT user, length(CAST(body AS BLOB)) AS n FROM layouts))
  GROUP BY user) AS kept
WHERE users.id = kept.user;

-- Room the owner gave an account, in characters until now: the same share of the new limit,
-- which is 150 MB where it was 100 million characters.
UPDATE users SET room = room * 3 / 2 WHERE room IS NOT NULL;
