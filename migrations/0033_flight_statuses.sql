-- Live status for flight transport cards, looked up from FlightAware AeroAPI.
-- One row per card. ident/flight_date/departure_time record what the row was
-- matched for, so an edited or moved card is rematched instead of showing a
-- stale flight. next_check_at drives the scheduled refresh (NULL = finished).
CREATE TABLE flight_statuses (
  card_id TEXT PRIMARY KEY NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  ident TEXT NOT NULL,
  flight_date TEXT NOT NULL CHECK (flight_date GLOB '????-??-??'),
  departure_time TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'matched', 'not_found')),
  fa_flight_id TEXT,
  flight TEXT,
  checked_at TEXT,
  next_check_at INTEGER
);

CREATE INDEX flight_statuses_next_check_idx ON flight_statuses (next_check_at) WHERE next_check_at IS NOT NULL;
