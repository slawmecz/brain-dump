-- How many times `npm run admin -- budget release` gave back what calls held in the month. A call
-- that ends frees its hold only when no release came while it ran: else its hold is gone already,
-- and what is held belongs to calls that began after.
ALTER TABLE ai_month ADD COLUMN releases INTEGER NOT NULL DEFAULT 0;
