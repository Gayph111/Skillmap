import { ensureCourseConcepts } from "../lib/learning-consistency";
import { test } from "node:test";
import { DemoAIProvider, rolePrompts } from "../lib/ai";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { DB } from "../lib/db";
import { json } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import { initialModel, updateModel, decide } from "../lib/didapt";
import {
  planAdaptation,
  gradeAdaptive,
  validateAdaptiveSpec,
} from "../lib/didapt-spec";
import { didaptPost, didaptOverview } from "../lib/didapt-api";
import { parseExercise } from "../lib/service";
import { proposeAdaptation, prepareAdaptation } from "../lib/didapt-runtime";
import { retrieveApproved } from "../lib/didapt-rag";

async function lceTransport(init: RequestInit | undefined) {
  const request = JSON.parse(String(init?.body || "{}"));
  const role = Object.entries(rolePrompts).find(([, prompt]) =>
    String(
      request.messages?.[0]?.content || request.instructions || "",
    ).includes(prompt),
  )?.[0];
  if (!["concept_registry", "consistency_review"].includes(role || ""))
    return null;
  const input = JSON.parse(
    request.messages?.at(-1)?.content || request.input || "{}",
  );
  return Response.json({
    choices: [
      {
        message: {
          content: await new DemoAIProvider().complete(role as any, input),
        },
      },
    ],
  });
}

process.env.DIDAPT_V2_ENABLED = "true";
process.env.AI_PROVIDER = "demo";
test("Validated generation is cached and obsolete zero-budget settings no longer block AI requests", async () => {
  const f = await fixture();
  await ensureCourseConcepts(f.db, "a", "algebra");
  const fetchBefore = globalThis.fetch,
    keyBefore = process.env.AI_API_KEY;
  try {
    process.env.AI_PROVIDER = "auto";
    process.env.AI_API_KEY = "test-only";
    process.env.DIDAPT_AI_DAILY_LIMIT = "8";
    let calls = 0;
    globalThis.fetch = async (_url, init) => {
      const lce = await lceTransport(init);
      if (lce) return lce;
      calls++;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "Равновесие уравнения",
                instructions:
                  "Выполняйте одинаковое действие с обеими частями уравнения.",
                items: [
                  {
                    label: "Обе части",
                    value: "Вычтите свободное слагаемое слева и справа.",
                  },
                ],
                hints: ["Сохраните равенство обеих частей."],
              }),
            },
          },
        ],
      });
    };
    for (const user of ["a", "b"]) {
      await didaptPost(f.db, user, ["didapt-v2", "preferences"], {
        enabled: true,
        allowAI: true,
        retentionDays: 30,
        consent: true,
      });
      const ad = (await proposeAdaptation(
        f.db,
        user,
        f.lesson,
        f.ex,
        initialModel(),
        "manual",
        "balance_equation_game",
      ))!;
      const result = (await prepareAdaptation(f.db, user, ad.id))!;
      assert.equal(
        result.validation.status,
        user === "a" ? "validated" : "cache",
      );
    }
    assert.equal(calls, 1);
    process.env.DIDAPT_AI_DAILY_LIMIT = "0";
    const ad = (await proposeAdaptation(
      f.db,
      "a",
      f.lesson,
      f.ex,
      initialModel(),
      "manual",
      "flashcards",
    ))!;
    assert.equal(
      (await prepareAdaptation(f.db, "a", ad.id))!.validation.status,
      "validated",
    );
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = fetchBefore;
    process.env.AI_PROVIDER = "demo";
    delete process.env.DIDAPT_AI_DAILY_LIMIT;
    if (keyBefore === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = keyBefore;
    f.close();
  }
});
test("Correcting a wrong deterministic grade replays history, records audit once and cannot change another learner", async () => {
  const f = await fixture();
  try {
    const id = randomUUID(),
      o = { ...obs(0), errorType: "procedural" };
    await f.db.run(
      "INSERT INTO exercise_attempts(id,user_id,exercise_id,skill_id,answer,score,feedback,signals,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        "a",
        f.ex.id,
        f.lesson.skill_id,
        JSON.stringify(f.ex.answer),
        0,
        "{}",
        JSON.stringify(o),
        Date.now(),
      ],
    );
    await assert.rejects(
      didaptPost(f.db, "b", ["didapt-v2", "rescore"], { attemptId: id }),
    );
    const result = (await didaptPost(f.db, "a", ["didapt-v2", "rescore"], {
      attemptId: id,
    })) as any;
    assert.equal(result.changed, true);
    assert.equal(result.score, 1);
    const overview = await didaptOverview(f.db, "a");
    assert.equal(overview.skills[0].observations, 1);
    assert.equal(overview.skills[0].accuracy, 1);
    await didaptPost(f.db, "a", ["didapt-v2", "rescore"], { attemptId: id });
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM assessment_corrections"))!.n,
      1,
    );
    assert.equal((await f.db.get("SELECT xp FROM users WHERE id='a'"))!.xp, 0);
  } finally {
    f.close();
  }
});
test("Format memory uses observed unsuccessful controls without making a fixed learner type", () => {
  let m = initialModel();
  m = updateModel(updateModel(m, obs(0)), obs(0));
  m.formatMemory.balance_equation_game = { benefit: -0.5, count: 2 };
  const ex = { kind: "number", prompt: "2x + 3 = 11", answer: 4 } as any;
  assert.equal(planAdaptation(m, ex)!.type, "interactive_diagram");
  assert.equal(
    planAdaptation(m, ex, 0, Date.now(), "balance_equation_game")!.type,
    "balance_equation_game",
  );
});
async function fixture() {
  const f = new DatabaseSync(":memory:");
  f.exec("PRAGMA foreign_keys=ON");
  f.exec(readFileSync("db/schema.sql", "utf8"));
  const db: DB = {
    all: async (s, p = []) => f.prepare(s).all(...p),
    get: async (s, p = []) => f.prepare(s).get(...p),
    run: async (s, p = []) => {
      f.prepare(s).run(...p);
    },
    tx: async (fn) => {
      f.exec("BEGIN");
      try {
        const r = await fn(db);
        f.exec("COMMIT");
        return r;
      } catch (e) {
        f.exec("ROLLBACK");
        throw e;
      }
    },
  };
  await migrate(db, false);
  await migrate(db, false);
  for (const id of ["a", "b"])
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, id + "@test.invalid", id, "disabled", Date.now()],
    );
  await insertCourse(db, "algebra", demoCourses.algebra);
  for (let i = 0; i < 3; i++)
    await db.run(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
      ["a", `algebra-l${i}`, Date.now()],
    );
  await didaptPost(db, "a", ["didapt-v2", "preferences"], {
    enabled: true,
    allowAI: false,
    retentionDays: 30,
    consent: true,
  });
  return {
    db,
    lesson: (await db.get("SELECT * FROM lessons WHERE id='algebra-l3'"))!,
    ex: parseExercise(
      (await db.get("SELECT * FROM exercises WHERE id='algebra-e3'"))!,
    ),
    close: () => f.close(),
  };
}
const obs = (correct: number) => ({
  correct,
  latency: 40,
  readTime: 90,
  hints: 0,
  attempts: 1,
  confidence: 0.6,
  difficulty: 0.5,
  errorType: correct ? "none" : "sign_transfer",
  timestamp: Date.now(),
});
test("Planner uses two verified errors, uncertainty and cooldown; pauses alone never diagnose difficulty", () => {
  let m = initialModel();
  m = updateModel(m, obs(0));
  const ex = { prompt: "Решите 2x + 3 = 13", kind: "number", answer: 5 } as any;
  assert.equal(planAdaptation(m, ex), null);
  m = updateModel(m, obs(0));
  assert.equal(planAdaptation(m, ex)!.type, "balance_equation_game");
  assert.ok(m.mastery < 50 && m.confidence < 0.5);
  assert.equal(planAdaptation(m, ex, Date.now()), null);
  let slow = initialModel();
  for (let i = 0; i < 3; i++)
    slow = updateModel(slow, { ...obs(1), latency: 500, readTime: 2000 });
  assert.equal(decide(slow).severity, "none");
  assert.equal(slow.errorCounts?.sign_transfer, undefined);
  assert.equal(m.errorCounts?.sign_transfer, 2);
});
test("Events validate, deduplicate, isolate owners and forbid client-supplied scores", async () => {
  const f = await fixture();
  try {
    const session: any = await didaptPost(f.db, "a", ["didapt-v2", "session"], {
      lessonId: f.lesson.id,
    });
    const e = {
      event_id: randomUUID(),
      session_id: session.sessionId,
      event_type: "task_shown",
      activity_id: f.ex.id,
    };
    await didaptPost(f.db, "a", ["didapt-v2", "events"], e);
    assert.equal(
      ((await didaptPost(f.db, "a", ["didapt-v2", "events"], e)) as any)
        .duplicate,
      true,
    );
    await assert.rejects(
      didaptPost(f.db, "a", ["didapt-v2", "events"], { ...e, hint_count: 3 }),
    );
    await assert.rejects(didaptPost(f.db, "b", ["didapt-v2", "events"], e));
    await assert.rejects(
      didaptPost(f.db, "a", ["didapt-v2", "events"], {
        ...e,
        event_id: randomUUID(),
        verified_outcome: 1,
      }),
    );
    await assert.rejects(
      didaptPost(f.db, "a", ["didapt-v2", "events"], {
        ...e,
        event_id: randomUUID(),
        event_type: "answer_submitted",
      }),
    );
    assert.equal((await didaptOverview(f.db, "b")).events.length, 0);
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM learning_events"))!.n,
      1,
    );
  } finally {
    f.close();
  }
});
async function proposal(f: Awaited<ReturnType<typeof fixture>>) {
  let m = initialModel();
  for (let i = 0; i < 2; i++) m = updateModel(m, obs(0));
  return (await proposeAdaptation(f.db, "a", f.lesson, f.ex, m, "manual"))!;
}
test("RAG and validator bind the exact skill, sources and answer; ordinary task survives empty RAG", async () => {
  const f = await fixture();
  try {
    const ad = await proposal(f);
    const result = (await prepareAdaptation(f.db, "a", ad.id))!;
    assert.equal(result.config!.component_type, "balance_equation_game");
    assert.equal("validation" in result.config!, false);
    const component = (await f.db.get(
      "SELECT config FROM generated_learning_components WHERE intervention_id=?",
      [ad.id],
    ))!;
    const spec = json(component.config);
    assert.equal(gradeAdaptive(spec, String(f.ex.answer)), true);
    assert.equal(gradeAdaptive(spec, "8"), false);
    const validate = (s: any) =>
      validateAdaptiveSpec(s, f.ex, f.lesson.skill_id, spec.source_ids);
    assert.throws(() =>
      validate({ ...spec, validation: { type: "numeric_exact", expected: 8 } }),
    );
    assert.throws(() => validate({ ...spec, skill_id: "other" }));
    assert.throws(() => validate({ ...spec, source_ids: ["external"] }));
    assert.throws(() =>
      validate({ ...spec, instructions: "<script>alert(1)</script>" }),
    );
    assert.throws(() =>
      validate({ ...spec, equation: { a: 1, b: 3, c: 2000 } }),
    );
    await f.db.run("UPDATE lessons SET content=? WHERE id=?", [
      "Unreviewed AI material",
      f.lesson.id,
    ]);
    assert.equal(
      (
        await retrieveApproved(f.db, {
          ...f.lesson,
          content: "Unreviewed AI material",
        })
      ).length,
      0,
    );
    await assert.rejects(
      didaptPost(f.db, "b", ["didapt-v2", "adaptations", ad.id], {
        action: "accept",
      }),
    );
  } finally {
    f.close();
  }
});
test("Dismissal is persistent; disabling stops events, erase removes adaptive data and keeps completed lessons", async () => {
  const f = await fixture();
  try {
    const ad = await proposal(f);
    await didaptPost(f.db, "a", ["didapt-v2", "adaptations", ad.id], {
      action: "dismiss",
    });
    await assert.rejects(prepareAdaptation(f.db, "a", ad.id));
    assert.equal(
      (await f.db.get("SELECT status FROM didapt_interventions WHERE id=?", [
        ad.id,
      ]))!.status,
      "dismissed",
    );
    await didaptPost(f.db, "a", ["didapt-v2", "erase"], { confirm: true });
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM didapt_interventions"))!.n,
      0,
    );
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM lesson_progress WHERE user_id='a'",
      ))!.n,
      3,
    );
    assert.equal((await didaptOverview(f.db, "a")).preferences.enabled, false);
  } finally {
    f.close();
  }
});
test("Invalid model JSON and network failure retry twice then retain checked authored material with generation log", async () => {
  const f = await fixture();
  await ensureCourseConcepts(f.db, "a", "algebra");
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.AI_API_KEY;
  try {
    await didaptPost(f.db, "a", ["didapt-v2", "preferences"], {
      enabled: true,
      allowAI: true,
      retentionDays: 30,
      consent: true,
    });
    process.env.AI_PROVIDER = "auto";
    process.env.AI_API_KEY = "test-only";
    process.env.AI_ALLOW_DEMO_FALLBACK = "false";
    let calls = 0;
    globalThis.fetch = async (_url, init) => {
      const lce = await lceTransport(init);
      if (lce) return lce;
      calls++;
      assert.ok(!String(init?.body).includes('"user_id"'));
      return Response.json({
        choices: [{ message: { content: '{"title":"incomplete"}' } }],
      });
    };
    let ad = await proposal(f);
    let result = (await prepareAdaptation(f.db, "a", ad.id))!;
    assert.equal(calls, 2);
    assert.equal(result.validation.status, "fallback");
    assert.equal(result.config!.component_type, "balance_equation_game");
    globalThis.fetch = async (_url, init) => {
      const lce = await lceTransport(init);
      if (lce) return lce;
      calls++;
      throw Error("network unavailable");
    };
    ad = (await proposeAdaptation(
      f.db,
      "a",
      f.lesson,
      f.ex,
      initialModel(),
      "manual",
      "flashcards",
    ))!;
    result = (await prepareAdaptation(f.db, "a", ad.id))!;
    assert.equal(calls, 4);
    assert.equal(result.validation.status, "fallback");
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM didapt_generation_log WHERE status='fallback'",
      ))!.n,
      2,
    );
  } finally {
    globalThis.fetch = oldFetch;
    process.env.AI_PROVIDER = "demo";
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
    f.close();
  }
});
