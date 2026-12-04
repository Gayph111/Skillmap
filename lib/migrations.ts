import type { DB } from "./db";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
async function backfillExerciseOwners(db: DB) {
  if (
    await db.get("SELECT version FROM schema_migrations WHERE version=?", [3])
  )
    return;
  const rows = await db.all(
    "SELECT e.id,s.user_id AS lesson_owner FROM exercises e JOIN lessons l ON l.id=e.lesson_id JOIN skills s ON s.id=l.skill_id WHERE e.user_id IS NULL",
  );
  for (const row of rows) {
    if (/-e\d+$/.test(row.id)) continue;
    const first = await db.get(
      "SELECT user_id FROM exercise_attempts WHERE exercise_id=? ORDER BY created_at LIMIT 1",
      [row.id],
    );
    let owner = row.lesson_owner || first?.user_id;
    if (!owner) {
      owner = "migration-archive";
      await db.run(
        "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
        [
          owner,
          "migration-archive@skillmap.local",
          "Archived exercise ownership",
          "disabled",
          Date.now(),
        ],
      );
    }
    await db.run("UPDATE exercises SET user_id=? WHERE id=?", [owner, row.id]);
  }
  await db.run(
    "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
    [3, Date.now()],
  );
}
export async function migrate(db: DB, postgres: boolean) {
  await db.run(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY,applied_at BIGINT NOT NULL)",
  );
  const columns = postgres
    ? await db.all(
        "SELECT column_name AS name FROM information_schema.columns WHERE table_schema='public' AND table_name='exercises'",
      )
    : await db.all("PRAGMA table_info(exercises)");
  if (!columns.some((c) => c.name === "user_id"))
    await db.run(
      "ALTER TABLE exercises ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE",
    );
  await db.run(
    "CREATE INDEX IF NOT EXISTS idx_exercises_lesson_user ON exercises(lesson_id,user_id)",
  );
  await db.run(
    "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?) ON CONFLICT(version) DO NOTHING",
    [2, Date.now()],
  );
  await backfillExerciseOwners(db);
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=7"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/007-didapt-events.sql"),
      "utf8",
    )
      .split(";")
      .filter((s) => s.trim()))
      await db.run(sql);
    for (const [name, type] of Object.entries({
      engine_version: "INTEGER NOT NULL DEFAULT 1",
      status: "TEXT NOT NULL DEFAULT 'offered'",
      lesson_id: "TEXT",
      trigger_attempt: "TEXT",
      control_exercise_id: "TEXT",
    }))
      await db.run(
        `ALTER TABLE didapt_interventions ADD COLUMN ${name} ${type}`,
      );
    for (const [name, type] of Object.entries({
      adaptation_id: "TEXT",
      phase: "TEXT",
    }))
      await db.run(`ALTER TABLE exercises ADD COLUMN ${name} ${type}`);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [7, Date.now()],
    );
  }
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=8"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/008-personal-runtime.sql"),
      "utf8",
    )
      .split(";")
      .filter((s) => s.trim()))
      await db.run(sql);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [8, Date.now()],
    );
  }
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=9"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/009-runtime-evidence.sql"),
      "utf8",
    )
      .split(";")
      .filter((s) => s.trim()))
      await db.run(sql);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [9, Date.now()],
    );
  }
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=10"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/010-curriculum-research.sql"),
      "utf8",
    )
      .split(";")
      .filter((s) => s.trim()))
      await db.run(sql);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [10, Date.now()],
    );
  }
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=11"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/011-accounts-support.sql"),
      "utf8",
    )
      .split(";")
      .filter((x) => x.trim()))
      await db.run(sql);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [11, Date.now()],
    );
  }
  if (
    !(await db.get("SELECT version FROM schema_migrations WHERE version=12"))
  ) {
    for (const sql of readFileSync(
      path.join(process.cwd(), "db/migrations/012-learning-consistency.sql"),
      "utf8",
    )
      .split(";")
      .filter((s) => s.trim()))
      await db.run(sql);
    await db.run(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
      [12, Date.now()],
    );
  }
  if (!(await db.get("SELECT version FROM schema_migrations WHERE version=13"))) {
    for (const sql of readFileSync(path.join(process.cwd(), "db/migrations/013-personal-components.sql"), "utf8").split(";").filter(s=>s.trim()))
      await db.run(sql);
    await db.run("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)", [13,Date.now()]);
  }
  if (!(await db.get("SELECT version FROM schema_migrations WHERE version=14"))) {
    await db.run(readFileSync(path.join(process.cwd(), "db/migrations/014-personal-lesson-editions.sql"), "utf8").trim());
    await db.run("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?) ON CONFLICT(version) DO NOTHING", [14, Date.now()]);
  }
}
