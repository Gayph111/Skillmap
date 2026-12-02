ALTER TABLE personal_artifacts ADD COLUMN previous_id TEXT REFERENCES personal_artifacts(id) ON DELETE SET NULL;
ALTER TABLE didapt_preferences ADD COLUMN reset_after BIGINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS strategy_trials (adaptation_id TEXT PRIMARY KEY REFERENCES didapt_interventions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,format TEXT NOT NULL,context_key TEXT NOT NULL,reward REAL NOT NULL,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_strategy_context ON strategy_trials(user_id,skill_id,context_key);
