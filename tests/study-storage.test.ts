import {microPrerequisites} from "../lib/study-service";
import {acknowledgeBridge} from "../lib/learning-consistency";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import {
  prepareExperience,
  studyAction,
  studyView,
  boardView,
  saveBoardCard,
  activeExercise,
} from "../lib/study-service";
import { accessibleLesson } from "../lib/service";

async function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  sqlite.exec(readFileSync("db/schema.sql", "utf8"));
  const db: DB = {
    all: async (s, p = []) => sqlite.prepare(s).all(...p),
    get: async (s, p = []) => sqlite.prepare(s).get(...p),
    run: async (s, p = []) => {
      sqlite.prepare(s).run(...p);
    },
    tx: async (fn) => {
      sqlite.exec("BEGIN");
      try {
        const r = await fn(db);
        sqlite.exec("COMMIT");
        return r;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  await migrate(db, false);
  for (const id of ["alice", "bob"])
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, `${id}@test.invalid`, id, "disabled", Date.now()],
    );
  await insertCourse(db, "python", demoCourses.python);
  const lesson = (await db.get("SELECT * FROM lessons WHERE id='python-l0'"))!;
  return { db, lesson, close: () => sqlite.close() };
}

test("SQLite study state: persistent private notes, stale-write protection, checks without XP and locked lesson guard", async () => {
  const f = await fixture();
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  try {
    await prepareExperience(f.db, f.lesson, "alice");
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "stage",
      stage: 2,
    });
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "note",
      body: "Строки соединяются, числа складываются.",
      revision: 0,
    });
    await assert.rejects(
      studyAction(f.db, "alice", f.lesson.id, {
        action: "note",
        body: "overwritten",
        revision: 0,
      }),
      /другой вкладке/,
    );
    const own = await studyView(f.db, f.lesson, "alice"),
      other = await studyView(f.db, f.lesson, "bob");
    assert.equal(own.state.stage, 2);
    assert.match(own.note.body, /Строки/);
    assert.equal(other.note.body, "");
    const ix = own.experience!.prediction.options.indexOf("5");
    const checked = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "prediction",
      answer: ix,
    });
    assert.equal(checked.correct, true);
    assert.equal(
      (await f.db.get("SELECT xp FROM users WHERE id='alice'"))!.xp,
      0,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM lesson_progress"))!.n,
      0,
    );
    await assert.rejects(
      studyAction(f.db, "alice", "python-l1", { action: "stage", stage: 0 }),
      /prerequisite/,
    );
    await assert.rejects(
      studyAction(f.db, "alice", f.lesson.id, {
        action: "note",
        body: "x".repeat(6001),
        revision: 1,
      }),
    );
  } finally {
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});

test("SQLite board: backfills completed lessons once, respects owners and pinning, schedules recall from one day later", async () => {
  const f = await fixture();
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  try {
    await prepareExperience(f.db, f.lesson, "alice");
    const completed = Date.now() - 2 * 86400000;
    await f.db.run(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
      ["alice", f.lesson.id, completed],
    );
    let board = await boardView(f.db, "alice");
    assert.equal(board.cards.length, 1);
    assert.equal(board.due, 1);
    assert.equal(board.cards[0].review_due_at, completed + 86400000);
    await saveBoardCard(f.db, "alice", f.lesson);
    assert.equal((await boardView(f.db, "alice")).cards.length, 1);
    assert.equal((await boardView(f.db, "bob")).cards.length, 0);
    await assert.rejects(
      studyAction(f.db, "bob", f.lesson.id, { action: "pin", pinned: true }),
      /Шпаргалка/,
    );
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "pin",
      pinned: true,
    });
    assert.equal((await boardView(f.db, "alice")).cards[0].pinned, true);
    const pack = (await studyView(f.db, f.lesson, "alice")).experience!;
    const right = pack.recall.options.indexOf("5");
    const wrong = right === 0 ? 1 : 0;
    for(const b of (await microPrerequisites(f.db,"alice",f.lesson,"recall")).bridges)await acknowledgeBridge(f.db,"alice",b.id);
    const failed = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "recall",
      answer: wrong,
    });
    assert.equal(failed.correct, false);
    assert.ok(failed.reviewDueAt < Date.now() + 11 * 60000);
    await f.db.run(
      "UPDATE board_cards SET review_due_at=? WHERE user_id='alice'",
      [Date.now() - 1],
    );
    const good = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "recall",
      answer: right,
    });
    assert.equal(good.correct, true);
    assert.ok(good.reviewDueAt > Date.now() + 86400000);
    assert.equal((await boardView(f.db, "alice")).due, 0);
    const exercise = await activeExercise(f.db, "alice", f.lesson, "transfer");
    assert.equal("answer" in exercise, false);
    assert.equal(
      (await f.db.get("SELECT user_id FROM exercises WHERE id=?", [
        exercise.id,
      ]))!.user_id,
      "alice",
    );
    const privateCourse = structuredClone(demoCourses.python);
    await insertCourse(f.db, "private", privateCourse, "alice");
    await assert.rejects(
      accessibleLesson(f.db, "private-l0", "bob"),
      /not found/,
    );
  } finally {
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});
