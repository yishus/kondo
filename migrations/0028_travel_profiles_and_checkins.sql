-- A traveler's own description of how they like to travel. Shared with the
-- planning chat of every trip they own so suggestions fit the whole group.
CREATE TABLE user_travel_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  style TEXT NOT NULL DEFAULT '' CHECK (length(style) <= 4000),
  pace TEXT CHECK (pace IN ('relaxed', 'balanced', 'packed')),
  budget TEXT CHECK (budget IN ('low', 'mid', 'splurge')),
  interests TEXT NOT NULL DEFAULT '[]',
  hard_constraints TEXT NOT NULL DEFAULT '' CHECK (length(hard_constraints) <= 1000),
  updated_at TEXT NOT NULL
);

-- Whether each traveler actually did a scheduled stop, recorded during the trip.
CREATE TABLE card_checkins (
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('done', 'skipped')),
  skip_reason TEXT CHECK (skip_reason IN ('time', 'weather', 'closed', 'not_interested')),
  reaction TEXT CHECK (reaction IN ('up', 'down')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (card_id, user_id),
  CHECK (status = 'skipped' OR skip_reason IS NULL),
  CHECK (status = 'done' OR reaction IS NULL)
);
CREATE INDEX card_checkins_user_idx ON card_checkins(user_id);
