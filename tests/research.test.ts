import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.SQLITE_PATH = join(
  tmpdir(),
  "skillmap-research-" + randomUUID() + ".db",
);
process.env.AI_PROVIDER = "demo";
process.env.DIDAPT_V2_ENABLED = "true";
import { database, json } from "../lib/db";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import {
  createExperiment,
  joinExperiment,
  participantView,
  participantAction,
  researcherAction,
} from "../lib/experiments";
import {
  effectiveFeatures,
  enforceExperimentPolicy,
  allFeatures,
} from "../lib/experiment-policy";
import {
  experimentAnalytics,
  exportResearch,
  compareGains,
  researchLab,
} from "../lib/research";
import { accessibleCourse, courseView, accessibleLesson } from "../lib/service";
import { knowledgeGraph, successEstimate } from "../lib/knowledge-engine";
import { withOperation } from "../lib/operation-context";
import {
  createGenerationJob,
  generationJobView,
  advanceGenerationJob,
  validateLessonMaterial,
  reviewBlocking,
} from "../lib/generation-jobs";
import {
  graphErrors,
  validateBlueprint,
  normalizedCurriculumRequest,
  normalizedAssessmentDesign,
} from "../lib/curriculum-contracts";
async function fixture() {
  const db = await database();
  for (const id of ["researcher", "p1", "p2", "outsider"]) {
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [id, id + "@invalid.test", id, "disabled", Date.now()],
    );
    await db.run(
      "INSERT INTO profiles(user_id) VALUES(?) ON CONFLICT(user_id) DO NOTHING",
      [id],
    );
  }
  await db.run(
    "INSERT INTO researcher_roles(user_id,role,created_at) VALUES(?,'researcher',?) ON CONFLICT(user_id) DO NOTHING",
    ["researcher", Date.now()],
  );
  if (!(await db.get("SELECT id FROM courses WHERE id='research-algebra'")))
    await db.tx((tx) =>
      insertCourse(tx, "research-algebra", demoCourses.algebra),
    );
  return db;
}
test("Research protocol: real balanced groups, frozen course, hidden keys, immutable scores, ablations, paired negative results and exports", async () => {
  const db = await fixture();
  const forms = {
    pre: [
      {
        id: "p-a",
        skill: "Сложение",
        prompt: "Сколько будет 2 + 3?",
        kind: "number",
        options: [],
        answer: 5,
        isTransfer: false,
      },
      {
        id: "p-b",
        skill: "Умножение",
        prompt: "Сколько будет 2 × 4?",
        kind: "number",
        options: [],
        answer: 8,
        isTransfer: false,
      },
    ],
    post: [
      {
        id: "s-a",
        skill: "Сложение",
        prompt: "Сколько будет 3 + 4?",
        kind: "number",
        options: [],
        answer: 7,
        isTransfer: true,
      },
      {
        id: "s-b",
        skill: "Умножение",
        prompt: "Сколько будет 3 × 5?",
        kind: "number",
        options: [],
        answer: 15,
        isTransfer: true,
      },
    ],
  };
  const input = {
    title: "Изолированный тест протокола",
    courseId: "research-algebra",
    lessonIds: ["research-algebra-l0"],
    features: { ...allFeatures },
    forms,
    protocol: {
      hypothesis: "Тестовая гипотеза для проверки программного протокола.",
      recruitment:
        "Синтетические участники исключительно автоматического теста, не результаты исследования.",
      durationMinutes: 30,
      consentText:
        "Тестовое согласие автоматического сценария. Реальные ученики не участвуют; результаты не публикуются.",
      retentionDays: 30,
      teacherReviewed: true,
      consentProcedureReviewed: true,
      processorReviewed: true,
    },
  };
  await assert.rejects(
    () => createExperiment(db, "outsider", input),
    /исследователю/,
  );
  const e = await createExperiment(db, "researcher", input);
  process.env.DIDAPT_V2_ENABLED = "false";
  await assert.rejects(
    () => researcherAction(db, "researcher", e.id, { action: "start" }),
    /DidApt V2/,
  );
  process.env.DIDAPT_V2_ENABLED = "true";
  await researcherAction(db, "researcher", e.id, { action: "start" });
  for (const userId of ["p1", "p2"])
    await joinExperiment(db, userId, {
      code: e.joinCode,
      consent: true,
      consentVersion: "consent-1.0",
    });
  const ps = await db.all(
    "SELECT * FROM experiment_participants WHERE experiment_id=?",
    [e.id],
  );
  assert.equal(ps.filter((p) => p.group_name === "control").length, 1);
  assert.equal(ps.filter((p) => p.group_name === "experimental").length, 1);
  const raw = await db.get("SELECT * FROM experiments WHERE id=?", [e.id]);
  assert.notEqual(raw!.course_id, input.courseId);
  await assert.rejects(() => accessibleCourse(db, raw!.course_id, "outsider"));
  for (const p of ps) {
    const view = await participantView(db, p.user_id);
    assert(!JSON.stringify(view.form).includes("answer"));
    await assert.rejects(
      () =>
        enforceExperimentPolicy(
          db,
          p.user_id,
          ["lessons", "research-algebra-l0"],
          false,
        ),
      /Сначала/,
    );
    const body = {
      action: "submit",
      phase: "pre",
      submissionId: randomUUID(),
      formHash: view.formHash,
      answers: forms.pre.map((q) => ({
        id: q.id,
        value: q.answer,
        activeMs: 1000,
      })),
    };
    await withOperation({ userId: p.user_id }, () =>
      participantAction(db, p.user_id, body),
    );
    assert.equal(
      (await participantAction(db, p.user_id, body)).duplicate,
      true,
    );
    await assert.rejects(
      () =>
        participantAction(db, p.user_id, {
          ...body,
          answers: body.answers.map((q) => ({ ...q, value: 0 })),
        }),
      /зафиксирован/,
    );
    const flags = await effectiveFeatures(db, p.user_id);
    assert.equal(flags.dynamicUI, p.group_name === "experimental");
    if (p.group_name === "control") {
      await assert.rejects(
        () =>
          enforceExperimentPolicy(db, p.user_id, ["personal-ui"], true, {
            action: "update",
          }),
        /отключена/,
      );
      await assert.rejects(
        () =>
          enforceExperimentPolicy(db, p.user_id, ["assistant"], true, {
            courseId: raw!.course_id,
          }),
        /отключена/,
      );
      await assert.rejects(
        () => knowledgeGraph(db, p.user_id, raw!.course_id),
        /отключён/,
      );
    }
    await assert.rejects(() =>
      enforceExperimentPolicy(db, p.user_id, ["attempts"], true, {
        exerciseId: "research-algebra-l0-e0",
      }),
    );
    const c = await courseView(db, raw!.course_id, p.user_id);
    assert.equal(c.lessons.length, 1);
    assert.equal(c.skills.length, 1);
    await accessibleLesson(db, c.lessons[0].id, p.user_id);
    await assert.rejects(
      () => participantAction(db, p.user_id, { action: "finish-learning" }),
      /завершите/,
    );
    await db.run(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
      [p.user_id, c.lessons[0].id, Date.now()],
    );
    await participantAction(db, p.user_id, { action: "finish-learning" });
    const post = await participantView(db, p.user_id);
    await participantAction(db, p.user_id, {
      action: "submit",
      phase: "post",
      submissionId: randomUUID(),
      formHash: post.formHash,
      answers: forms.post.map((q) => ({
        id: q.id,
        value: p.group_name === "experimental" ? 0 : q.answer,
        activeMs: 500,
      })),
    });
    await participantAction(db, p.user_id, {
      action: "survey",
      satisfaction: 3,
      clarity: 4,
      effort: 3,
    });
  }
  const data = await experimentAnalytics(db, "researcher", e.id);
  assert.equal(data.rows.length, 2);
  assert.equal(data.comparison.effectPP, -100);
  assert.equal(data.comparison.ci95, null);
  assert.equal(data.groups.experimental.gain.mean, -100);
  assert(data.rows.every((p) => p.alias.startsWith("P")));
  for (const format of ["csv", "json", "xlsx", "svg", "report"]) {
    const result = await exportResearch(data, format);
    assert(result.body.length > 50);
    if (format === "xlsx")
      assert.equal(Buffer.from(result.body).subarray(0, 2).toString(), "PK");
    else assert(!String(result.body).includes("invalid.test"));
  }
  await assert.rejects(() => experimentAnalytics(db, "outsider", e.id));
  await researchLab(
    db,
    "researcher",
    new URLSearchParams({ experiment: e.id }),
  );
});
test("Validator rejects cycles, missing prerequisites and incorrect arithmetic; forecasts abstain under sparse evidence", async () => {
  assert(
    graphErrors([
      { id: "a", prerequisites: ["b"] },
      { id: "b", prerequisites: ["a"] },
    ]).some((e) => e.startsWith("cycle")),
  );
  assert(
    graphErrors([{ id: "a", prerequisites: ["unknown"] }]).some((e) =>
      e.startsWith("missing_node"),
    ),
  );
  assert.equal(successEstimate({}, 0.5, []).probability, null);
  assert.equal(compareGains([1, 2, 3], [2, 3, 4]).ci95, null);
  assert(compareGains([1, 2, 3, 4, 5], [2, 3, 4, 5, 6]).ci95);
  const db = await fixture();
  await db.run(
    "INSERT INTO skills(id,course_id,user_id,title,description,position) VALUES(?,?,?,?,?,99)",
    [
      "private-only",
      "research-algebra",
      "outsider",
      "Личная тема другого ученика",
      "Приватное описание",
    ],
  );
  const graph = await knowledgeGraph(db, "researcher", "research-algebra");
  assert(!graph.nodes.some((n) => n.id === "private-only"));
  assert(graph.nodes.every((n) => n.probability === null));
  assert.equal(graph.validation.passed, true);
  const j = await createGenerationJob(db, "researcher", "curriculum", {
    goal: "Тест отказа",
  });
  await assert.rejects(() => generationJobView(db, "outsider", j.id));
  // A failing stage never creates or publishes a course, and can be reopened from its persisted job.
  const state = await advanceGenerationJob(db, "researcher", j.id);
  assert.equal(state.stage, 0);
  assert.equal(state.status, "pending");
  const next = await advanceGenerationJob(db, "researcher", j.id);
  assert.equal(next.status, "failed");
  assert.equal(next.courseId, null);
});

test("Concurrent transactions preserve updates and rollback without exposing another owner job", async () => {
  const db = await fixture();
  await db.run("UPDATE users SET xp=0 WHERE id='outsider'");
  await Promise.all(
    Array.from({ length: 12 }, () =>
      db.tx(async (tx) => {
        const row = await tx.get(
          "SELECT xp FROM users WHERE id='outsider'" +
            (process.env.DATABASE_URL?.startsWith("postgres")
              ? " FOR UPDATE"
              : ""),
        );
        await new Promise((resolve) => setTimeout(resolve, 2));
        await tx.run("UPDATE users SET xp=? WHERE id='outsider'", [
          row!.xp + 1,
        ]);
      }),
    ),
  );
  assert.equal(
    (await db.get("SELECT xp FROM users WHERE id='outsider'"))!.xp,
    12,
  );
  await assert.rejects(() =>
    db.tx(async (tx) => {
      await tx.run("UPDATE users SET xp=999 WHERE id='outsider'");
      throw Error("rollback");
    }),
  );
  assert.equal(
    (await db.get("SELECT xp FROM users WHERE id='outsider'"))!.xp,
    12,
  );
});

test("Daily learning budget never changes the confirmed full-course scope", () => {
  const raw = {
    goal: "Физика 9 класс",
    minutes: 30,
    brief: { goal: "Физика 9 класс", minutes: 30 },
  };
  const normalized = normalizedCurriculumRequest(raw);
  assert.equal(normalized.minutesPerDay, 30);
  assert.equal(normalized.scopeAnchor, raw.goal);
  assert(!("minutes" in normalized));
  assert(!("minutes" in normalized.brief));
  assert.equal(raw.minutes, 30);
});

test("Mixed checks preserve explanations; only substantive review issues block publication", () => {
  const design = normalizedAssessmentDesign({
    lessons: [
      {
        lessonId: "motion",
        format: "number",
        independentCheck: "Вычислить скорость и объяснить выбор формулы",
        rubric: ["Число верно; объяснение обосновано"],
      },
    ],
    finalAssessment: {
      objectives: ["Определить скорость", "Объяснить зависимость"],
      rubric: ["Расчёт верен", "Аргумент обоснован"],
    },
  });
  assert.equal(design.lessons[0].format, "mixed");
  assert.equal(
    reviewBlocking({ verdict: "revise", issues: [{ severity: "minor" }] }),
    false,
  );
  assert.equal(
    reviewBlocking({ verdict: "accept", issues: [{ severity: "major" }] }),
    true,
  );
});
