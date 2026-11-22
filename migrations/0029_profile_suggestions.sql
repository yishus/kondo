-- Stops added from the day recap were not on the plan: a strong taste signal.
ALTER TABLE card_checkins ADD COLUMN unplanned INTEGER NOT NULL DEFAULT 0 CHECK (unplanned IN (0, 1));

-- Proposed travel-style edits learned from a traveler's own trips. Nothing is
-- applied until they accept it; dismissed ones are not proposed again.
CREATE TABLE travel_profile_suggestions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('add_style_note', 'set_pace', 'add_interest', 'remove_interest')),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 300),
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
  created_at TEXT NOT NULL
);
CREATE INDEX travel_profile_suggestions_user_idx ON travel_profile_suggestions(user_id, status);
