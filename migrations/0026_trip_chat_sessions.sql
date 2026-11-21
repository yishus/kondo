-- Planning chats move from one conversation per (trip, user) to many sessions.
CREATE TABLE trip_chat_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 100),
  messages TEXT NOT NULL DEFAULT '[]',
  lock_id TEXT,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX trip_chat_sessions_owner_idx ON trip_chat_sessions(trip_id, user_id, updated_at);
CREATE INDEX trip_chat_sessions_user_idx ON trip_chat_sessions(user_id);

-- Keep existing conversations. Empty threads carry nothing worth migrating.
INSERT INTO trip_chat_sessions (id, trip_id, user_id, title, messages, created_at, updated_at)
SELECT
  lower(hex(randomblob(16))),
  trip_id,
  user_id,
  rtrim(substr(trim(replace(replace(coalesce(json_extract(messages, '$[0].text'), ''), char(10), ' '), char(13), ' ')), 1, 60)),
  messages,
  coalesce(json_extract(messages, '$[0].createdAt'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  coalesce(json_extract(messages, '$[#-1].createdAt'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
FROM trip_chats
WHERE json_valid(messages) AND json_array_length(messages) > 0;

DROP TABLE trip_chats;
