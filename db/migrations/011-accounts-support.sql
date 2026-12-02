ALTER TABLE users ADD COLUMN login TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login ON users(login);
CREATE TABLE IF NOT EXISTS generation_candidates(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES generation_jobs(id) ON DELETE CASCADE,stage INTEGER NOT NULL,role TEXT NOT NULL,attempt INTEGER NOT NULL,candidate TEXT NOT NULL,issues TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_generation_candidates ON generation_candidates(job_id,stage,created_at);
CREATE TABLE IF NOT EXISTS learning_path_versions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,version INTEGER NOT NULL,previous_id TEXT,config TEXT NOT NULL,reason TEXT NOT NULL,created_at BIGINT NOT NULL,UNIQUE(user_id,course_id,version));
CREATE TABLE IF NOT EXISTS learning_path_state(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,version_id TEXT REFERENCES learning_path_versions(id) ON DELETE SET NULL,revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,course_id));
