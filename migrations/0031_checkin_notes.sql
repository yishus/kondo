-- A traveler's own short note on why a stop worked or didn't. Private: shown
-- only to its author and used for their travel-style suggestions.
ALTER TABLE card_checkins ADD COLUMN note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 280);
