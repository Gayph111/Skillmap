import { randomUUID } from "node:crypto";
import { z } from "zod";
import { aiWithFallback } from "./ai";
import { parseModelJSON } from "./ai-contract";
import { HttpError } from "./auth";
import { json, type DB } from "./db";
import { generationBudget } from "./generation-budget";
import {
  coachingKinds,
  coachingSchema,
  type Coaching,
} from "./lesson-coaching-contract";
import {
  ensureLessonConsistency,
  lceHash,
  persistAlignment,
  reviewConsistency,
  saveConcepts,
} from "./learning-consistency";
import type { ConsistencyBundle } from "./lce-contracts";
import { publicExercise } from "./service";
import type { Row } from "./types";

const kind = "lesson_coaching";
const hash = (lesson: Row) => lceHash(lesson.content);
function idsFor(lesson: Row) {
  const suffix = lceHash([kind, lesson.id, hash(lesson)]).slice(0, 40);
  return {
    mistake: "active-mistake-" + suffix,
    teach: "active-teach-" + suffix,
    apply: "active-transfer-" + suffix,
  };
}

export async function lessonCoaching(db: DB, lesson: Row) {
  const saved = await db.get(
    "SELECT candidate FROM lce_checks WHERE lesson_id=? AND kind=? AND source_hash=? AND status='published' ORDER BY created_at DESC LIMIT 1",
    [lesson.id, kind, hash(lesson)],
  );
  const parsed = coachingSchema.safeParse(json(saved?.candidate));
  if (!parsed.success) return null;
  const ids = idsFor(lesson);
  const rows = await db.all(
    "SELECT * FROM exercises WHERE lesson_id=? AND id IN (?,?,?)",
    [lesson.id, ids.mistake, ids.teach, ids.apply],
  );
  const mistake = rows.find((row) => row.id === ids.mistake);
  const teach = rows.find((row) => row.id === ids.teach);
  const apply = rows.find((row) => row.id === ids.apply);
  if (!mistake || !teach || !apply) return null;
  return {
    walkthrough: parsed.data.walkthrough,
    mistake: publicExercise(mistake),
    teach: publicExercise(teach),
    apply: publicExercise(apply),
  };
}

const preparing = new Map<string, Promise<void>>();
export async function prepareLessonCoaching(
  db: DB,
  userId: string,
  lesson: Row,
) {
  await ensureLessonConsistency(db, userId, lesson);
  const existing = await lessonCoaching(db, lesson);
  if (existing) return existing;
  if (!lesson.content?.trim())
    throw new HttpError(409, "Сначала подготовьте материал урока.");
  const key = lesson.id + ":" + hash(lesson);
  let work = preparing.get(key);
  if (!work) {
    work = generate(db, userId, lesson);
    preparing.set(key, work);
    work.finally(() => preparing.delete(key)).catch(() => {});
  }
  await work;
  const published = await lessonCoaching(db, lesson);
  if (!published)
    throw new HttpError(409, "Материал урока обновился. Откройте его заново.");
  return published;
}

function bundleFor(lesson: Row, coaching: Coaching): ConsistencyBundle {
  const ids = idsFor(lesson);
  return {
    theory: [
      lesson.content,
      coaching.walkthrough.scenario,
      ...coaching.walkthrough.steps.map(
        (step) => step.action + "\n" + step.result,
      ),
    ].join("\n\n"),
    exercises: coachingKinds.map((mode) => {
      const task = coaching[mode];
      return {
        id: ids[mode],
        kind: "explain",
        prompt: task.prompt,
        options: [],
        answerJson: JSON.stringify(task.reference),
        hint: task.hint,
        explanation: "Сопоставьте выбранное действие с результатом.",
        rubric: task.rubric,
        difficulty: 0.55,
      };
    }),
  };
}

async function generate(db: DB, userId: string, lesson: Row) {
  const remaining = generationBudget(180000);
  const course = await db.get(
    "SELECT title,goal,category FROM courses WHERE id=?",
    [lesson.course_id],
  );
  const baseQuestions = await db.all(
    "SELECT prompt FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 5",
    [lesson.id],
  );
  const saved = await db.get(
    "SELECT candidate,report FROM lce_checks WHERE lesson_id=? AND kind=? AND source_hash=? AND status='candidate' ORDER BY created_at DESC LIMIT 1",
    [lesson.id, kind, hash(lesson)],
  );
  let draft = coachingSchema.safeParse(json(saved?.candidate)).data;
  let issues = json(saved?.report).issues as string[] | undefined;
  const draftId = randomUUID();
  for (let pass = 0; pass < 2; pass++) {
    if (!draft || issues?.length) {
      const response = await aiWithFallback(
        "lesson_coaching",
        {
          lesson: { title: lesson.title, content: lesson.content },
          course,
          baseQuestions,
          previous: draft,
          issues,
          schema: z.toJSONSchema(coachingSchema),
          requestTimeoutMs: remaining(90000),
        },
        true,
        coachingSchema,
      );
      draft = coachingSchema.parse(parseModelJSON(response.content));
    }
    const prompts = coachingKinds.map((mode) =>
      draft![mode].prompt.toLowerCase().replace(/\s+/g, " "),
    );
    if (new Set(prompts).size !== prompts.length) {
      issues = [
        "Три задания должны проверять разные решения в разных ситуациях.",
      ];
      continue;
    }
    await db.run(
      "INSERT INTO lce_checks(id,user_id,course_id,lesson_id,target_id,kind,source_hash,status,report,candidate,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET candidate=excluded.candidate,report=excluded.report,created_at=excluded.created_at",
      [
        draftId,
        userId,
        lesson.course_id,
        lesson.id,
        kind,
        kind,
        hash(lesson),
        "candidate",
        "{}",
        JSON.stringify(draft),
        0,
        Date.now(),
      ],
    );
    const bundle = bundleFor(lesson, draft);
    const check = await reviewConsistency(
      db,
      userId,
      lesson,
      bundle,
      kind,
      {
        instruction:
          "Check that troubleshooting includes a real symptom, tasks assess different decisions, and the walkthrough names concrete actions and observable results. Do not require details that are outside this lesson.",
      },
      undefined,
      remaining(80000),
      undefined,
      true,
    );
    if (!check.approved) {
      issues = [
        ...check.errors,
        ...check.report.violations.map((v) => v.detail),
      ];
      if (!issues.length)
        issues = [
          "Перепроверьте точность разбора и связь задач с объяснением.",
        ];
      await db.run("UPDATE lce_checks SET report=? WHERE id=?", [
        JSON.stringify({ issues }),
        draftId,
      ]);
      continue;
    }
    await db.tx(async (tx) => {
      const current = await tx.get(
        "SELECT content FROM lessons WHERE id=?" +
          (process.env.DATABASE_URL?.startsWith("postgres")
            ? " FOR UPDATE"
            : ""),
        [lesson.id],
      );
      if (current?.content !== lesson.content) return;
      if (await lessonCoaching(tx, lesson)) return;
      // New concepts must be present before their checked links are persisted.
      if (check.newConcepts.length)
        await saveConcepts(tx, lesson.course_id, check.newConcepts);
      for (const [index, ex] of bundle.exercises.entries()) {
        const phase =
          coachingKinds[index] === "apply" ? "lesson_transfer" : kind;
        await tx.run(
          "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,phase) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
          [
            ex.id,
            lesson.id,
            ex.kind,
            ex.prompt,
            "[]",
            ex.answerJson,
            ex.hint,
            ex.explanation,
            JSON.stringify(ex.rubric),
            ex.difficulty,
            phase,
          ],
        );
      }
      await persistAlignment(
        tx,
        userId,
        lesson,
        check.id,
        check.report,
        bundle,
        {},
        lesson.content,
      );
      await tx.run("UPDATE lce_checks SET status='published' WHERE id=?", [
        draftId,
      ]);
    });
    return;
  }
  throw new HttpError(
    422,
    "Задания по этому примеру ещё не прошли проверку. Можно продолжить подготовку или перейти к основной практике.",
  );
}
