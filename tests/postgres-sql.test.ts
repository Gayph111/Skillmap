process.env.DIDAPT_V2_ENABLED = "true";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import {
  createExperiment,
  joinExperiment,
  researcherAction,
  participantView,
  participantAction,
} from "../lib/experiments";
import { allFeatures } from "../lib/experiment-policy";
test("PostgreSQL engine without Docker: all migrations, frozen course, advisory locks, group assignment and server grading", async () => {
  const pg = new PGlite(),
    before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://test-only";
  const sql = (s: string) => {
    let i = 0;
    return s.replace(/\?/g, () => "$" + ++i);
  };
  const db: DB = {
    async all(s, p = []) {
      return (await pg.query(sql(s), p)).rows as any;
    },
    async get(s, p = []) {
      return (await db.all(s, p))[0];
    },
    async run(s, p = []) {
      await pg.query(sql(s), p);
    },
    async tx(work) {
      await pg.exec("BEGIN");
      try {
        const result = await work(db);
        await pg.exec("COMMIT");
        return result;
      } catch (e) {
        await pg.exec("ROLLBACK");
        throw e;
      }
    },
  };
  try {
    await pg.exec(readFileSync("db/schema.sql", "utf8"));
    await db.tx((tx) => migrate(tx, true));
    await db.tx((tx) => migrate(tx, true));
    assert.equal(
      (await db.get("SELECT MAX(version) AS n FROM schema_migrations"))!.n,
      13,
    );
    for (const id of ["r", "p"])
      await db.run(
        "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
        [id, id + "@invalid.test", id, "disabled", Date.now()],
      );
    await db.run(
      "INSERT INTO researcher_roles(user_id,role,created_at) VALUES('r','researcher',?)",
      [Date.now()],
    );
    await insertCourse(db, "pg-algebra", demoCourses.algebra);
    const q = (id: string, n: number) => ({
      id,
      skill: "Арифметика",
      prompt: "Вычислите " + n + " + 2",
      kind: "number",
      options: [],
      answer: n + 2,
      isTransfer: true,
    });
    const e = await createExperiment(db, "r", {
      title: "PG SQL verification, no human data",
      courseId: "pg-algebra",
      lessonIds: ["pg-algebra-l0"],
      features: allFeatures,
      forms: { pre: [q("p1", 1), q("p2", 2)], post: [q("s1", 3), q("s2", 4)] },
      protocol: {
        hypothesis: "Автоматический тест SQL, не педагогический результат.",
        recruitment: "Синтетический участник теста без персональных данных.",
        durationMinutes: 20,
        consentText:
          "Автоматический сценарий проверки схемы и транзакций PostgreSQL. Реальные люди в тесте не участвуют.",
        retentionDays: 7,
        teacherReviewed: true,
        consentProcedureReviewed: true,
        processorReviewed: true,
      },
    });
    await researcherAction(db, "r", e.id, { action: "start" });
    await joinExperiment(db, "p", {
      code: e.joinCode,
      consent: true,
      consentVersion: "consent-1.0",
    });
    const view = await participantView(db, "p");
    assert.equal(view.form.length, 2);
    await participantAction(db, "p", {
      action: "submit",
      phase: "pre",
      submissionId: crypto.randomUUID(),
      formHash: view.formHash,
      answers: [
        { id: "p1", value: 3, activeMs: 0 },
        { id: "p2", value: 4, activeMs: 0 },
      ],
    });
    assert.equal(
      (await participantView(db, "p")).participant!.stage,
      "learning",
    );
    assert.equal(
      (await db.get(
        "SELECT score FROM experiment_assessments WHERE phase='pre'",
      ))!.score,
      100,
    );
    await assert.rejects(() =>
      db.tx(async (tx) => {
        await tx.run("UPDATE users SET xp=999 WHERE id='p'");
        throw Error("test rollback");
      }),
    );
    assert.equal((await db.get("SELECT xp FROM users WHERE id='p'"))!.xp, 0);
  } finally {
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
    await pg.close();
  }
});
