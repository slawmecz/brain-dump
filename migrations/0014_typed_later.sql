-- With its text, a cell keeps which browser sent it (a number from its session, null when the
-- server wrote it) and when it was typed by that browser's own clock. The browser's next text
-- for the cell is then known to be the later one, however long each request took to arrive
-- (see SAVE in server/sync.ts).

ALTER TABLE cells ADD COLUMN session INTEGER;
ALTER TABLE cells ADD COLUMN typed INTEGER;
