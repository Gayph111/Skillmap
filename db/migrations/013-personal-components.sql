CREATE TABLE IF NOT EXISTS personal_components (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 kind TEXT NOT NULL,
 placement TEXT NOT NULL,
 config TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT '{}',
 revision INTEGER NOT NULL DEFAULT 0,
 active INTEGER NOT NULL DEFAULT 1,
 request TEXT NOT NULL,
 previous_config TEXT,
 created_at BIGINT NOT NULL,
 updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_personal_components_owner ON personal_components(user_id,course_id);
