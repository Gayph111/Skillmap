CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password_hash TEXT NOT NULL,created_at BIGINT NOT NULL,xp INTEGER NOT NULL DEFAULT 0,streak INTEGER NOT NULL DEFAULT 0,last_active TEXT);
CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,level TEXT NOT NULL DEFAULT 'beginner',style TEXT NOT NULL DEFAULT 'visual',minutes INTEGER NOT NULL DEFAULT 20,goal TEXT NOT NULL DEFAULT '',deadline TEXT,timezone TEXT NOT NULL DEFAULT 'Asia/Yakutsk');
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS courses (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,color TEXT NOT NULL,icon TEXT NOT NULL,hours INTEGER NOT NULL,level TEXT NOT NULL,goal TEXT NOT NULL,provider TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS user_courses (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,enrolled_at BIGINT NOT NULL,PRIMARY KEY(user_id,course_id));
CREATE TABLE IF NOT EXISTS course_modules (id TEXT PRIMARY KEY,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,title TEXT NOT NULL,position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS skill_maps (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,revision INTEGER NOT NULL DEFAULT 1,UNIQUE(user_id,course_id));
CREATE TABLE IF NOT EXISTS skills (id TEXT PRIMARY KEY,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,position INTEGER NOT NULL,importance INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS skill_dependencies (skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,prerequisite_id TEXT REFERENCES skills(id) ON DELETE CASCADE,PRIMARY KEY(skill_id,prerequisite_id));
CREATE TABLE IF NOT EXISTS user_skills (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,mastery REAL NOT NULL DEFAULT 0,confidence REAL NOT NULL DEFAULT 0,model TEXT NOT NULL,PRIMARY KEY(user_id,skill_id));
CREATE TABLE IF NOT EXISTS lessons (id TEXT PRIMARY KEY,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,module_id TEXT REFERENCES course_modules(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,title TEXT NOT NULL,content TEXT NOT NULL,minutes INTEGER NOT NULL,position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lesson_progress (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,completed_at BIGINT NOT NULL,PRIMARY KEY(user_id,lesson_id));
CREATE TABLE IF NOT EXISTS exercises (id TEXT PRIMARY KEY,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,kind TEXT NOT NULL,prompt TEXT NOT NULL,options TEXT NOT NULL,answer TEXT NOT NULL,hint TEXT NOT NULL,explanation TEXT NOT NULL,rubric TEXT NOT NULL,difficulty REAL NOT NULL);
CREATE TABLE IF NOT EXISTS exercise_attempts (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,exercise_id TEXT REFERENCES exercises(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,answer TEXT NOT NULL,score REAL NOT NULL,feedback TEXT NOT NULL,signals TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS tests (id TEXT PRIMARY KEY,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS test_results (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,test_id TEXT REFERENCES tests(id) ON DELETE CASCADE,score REAL NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,UNIQUE(user_id,course_id));
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY,chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,role TEXT NOT NULL,content TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS learning_sessions (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,duration INTEGER NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS didapt_events (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,signals TEXT NOT NULL,decision TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS didapt_interventions (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,event_id TEXT REFERENCES didapt_events(id),action TEXT NOT NULL,problem TEXT NOT NULL,rationale TEXT NOT NULL,confidence REAL NOT NULL,before_metrics TEXT NOT NULL,after_metrics TEXT,outcome REAL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS generated_learning_components (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,intervention_id TEXT REFERENCES didapt_interventions(id) ON DELETE CASCADE,version INTEGER NOT NULL,config TEXT NOT NULL,validation TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS achievements (id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL,threshold INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_achievements (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,achievement_id TEXT REFERENCES achievements(id) ON DELETE CASCADE,earned_at BIGINT NOT NULL,PRIMARY KEY(user_id,achievement_id));
CREATE TABLE IF NOT EXISTS daily_plans (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,date TEXT NOT NULL,items TEXT NOT NULL,UNIQUE(user_id,date));
CREATE TABLE IF NOT EXISTS review_schedules (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE,due_at BIGINT NOT NULL,interval_days REAL NOT NULL,ease REAL NOT NULL,PRIMARY KEY(user_id,skill_id));
CREATE TABLE IF NOT EXISTS analytics_events (id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,event TEXT NOT NULL,data TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_attempts_user_skill_date ON exercise_attempts(user_id,skill_id,created_at);
CREATE INDEX IF NOT EXISTS idx_interventions_user_skill ON didapt_interventions(user_id,skill_id,created_at);
CREATE INDEX IF NOT EXISTS idx_messages_chat_date ON messages(chat_id,created_at);
CREATE INDEX IF NOT EXISTS idx_reviews_user_due ON review_schedules(user_id,due_at);
CREATE INDEX IF NOT EXISTS idx_skills_course ON skills(course_id,position);
CREATE INDEX IF NOT EXISTS idx_learning_sessions_user_date ON learning_sessions(user_id,created_at);
CREATE TABLE IF NOT EXISTS lesson_experiences (lesson_id TEXT PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,source_hash TEXT NOT NULL,config TEXT NOT NULL,provider TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS learning_notes (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,body TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,updated_at BIGINT NOT NULL,PRIMARY KEY(user_id,lesson_id));
CREATE TABLE IF NOT EXISTS learning_activity (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,state TEXT NOT NULL DEFAULT '{}',updated_at BIGINT NOT NULL,PRIMARY KEY(user_id,lesson_id));
CREATE TABLE IF NOT EXISTS board_cards (user_id TEXT REFERENCES users(id) ON DELETE CASCADE,lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,summary TEXT NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,review_due_at BIGINT NOT NULL,review_count INTEGER NOT NULL DEFAULT 0,created_at BIGINT NOT NULL,PRIMARY KEY(user_id,lesson_id));
CREATE TABLE IF NOT EXISTS course_intakes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  config TEXT NOT NULL,
  diagnosis TEXT,
  state TEXT NOT NULL DEFAULT 'draft',
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL
);
