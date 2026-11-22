-- What a traveler's own journal says about their taste, one per trip. Sol drafts
-- it; only a summary the traveler approved is used for travel-style suggestions.
-- Raw journal entries are never used for suggestions, and summaries are private.
CREATE TABLE journal_summaries (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 1500),
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX journal_summaries_user_idx ON journal_summaries(user_id, status);
