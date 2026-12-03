import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import { completeLesson } from "../lib/lesson-completion";
test("PostgreSQL lesson completion accepts fractional browser time, saves the board, unlocks the next lesson and awards once", async () => {
  const pg = new PGlite(),
    before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://test-only";
  let queue = Promise.resolve();
  const sql = (q: string) => {
    let i = 0;
    return q.replace(/\?/g, () => "$" + ++i);
  };
  const db: DB = {
    async all(q, p = []) {
      return (await pg.query(sql(q), p)).rows as any;
    },
    async get(q, p = []) {
      return (await db.all(q, p))[0];
    },
    async run(q, p = []) {
      await pg.query(sql(q), p);
    },
    async tx(fn) {
      const previous = queue;
      let release!: () => void;
      queue = new Promise((r) => (release = r));
      await previous;
      await pg.exec("BEGIN");
      try {
        const result = await fn(db);
        await pg.exec("COMMIT");
        return result;
      } catch (e) {
        await pg.exec("ROLLBACK");
        throw e;
      } finally {
        release();
      }
    },
  };
  try {
    await pg.exec(readFileSync("db/schema.sql", "utf8"));
    await migrate(db, true);
    for (const id of ["a", "b"]) {
      await db.run(
        "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
        [id, id + "@test.invalid", id, "disabled", Date.now()],
      );
      await db.run("INSERT INTO profiles(user_id,timezone) VALUES(?,?)", [
        id,
        "Asia/Yakutsk",
      ]);
    }
    await insertCourse(db, "completion", demoCourses.python);
    await assert.rejects(
      completeLesson(db, "a", { lessonId: "completion-l0", duration: 43.892 }),
      /practice check/,
    );
    await db.run(
      "INSERT INTO exercise_attempts(id,user_id,exercise_id,skill_id,answer,score,feedback,signals,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        randomUUID(),
        "a",
        "completion-e0",
        "completion-s0",
        "5",
        1,
        "{}",
        "{}",
        Date.now(),
      ],
    );
    const result = await completeLesson(db, "a", {
      lessonId: "completion-l0",
      duration: 43.892,
    });
    assert.equal(result.progress, 10);
    assert.equal(result.skills[1].status, "Available");
    const first = await db.get(
      "SELECT completed_at FROM lesson_progress WHERE user_id='a' AND lesson_id='completion-l0'",
    );
    assert.equal(
      (await db.get(
        "SELECT duration FROM learning_sessions WHERE user_id='a'",
      ))!.duration,
      43,
    );
    const board = await db.get(
      "SELECT review_due_at FROM board_cards WHERE user_id='a' AND lesson_id='completion-l0'",
    );
    assert.equal(
      Number(board!.review_due_at),
      Number(first!.completed_at) + 86400000,
    );
    await Promise.all([
      completeLesson(db, "a", { lessonId: "completion-l0", duration: 512.8 }),
      completeLesson(db, "a", { lessonId: "completion-l0", duration: 0.99 }),
    ]);
    assert.equal(
      Number(
        (await db.get(
          "SELECT count(*) AS n FROM learning_sessions WHERE user_id='a'",
        ))!.n,
      ),
      1,
    );
    assert.equal(
      Number(
        (await db.get(
          "SELECT count(*) AS n FROM board_cards WHERE user_id='a'",
        ))!.n,
      ),
      1,
    );
    assert.equal((await db.get("SELECT xp FROM users WHERE id='a'"))!.xp, 30);
    await assert.rejects(
      completeLesson(db, "b", { lessonId: "completion-l0", duration: 14.25 }),
      /practice check/,
    );
    await insertCourse(db, "private-completion", demoCourses.python, "a");
    await assert.rejects(
      completeLesson(db, "b", {
        lessonId: "private-completion-l0",
        duration: 14.25,
      }),
      /not found/,
    );
  } finally {
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
    await pg.close();
  }
});
