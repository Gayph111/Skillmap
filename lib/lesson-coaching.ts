import { randomUUID } from "node:crypto";
import { z } from "zod";
import { aiWithFallback, isAITimeout, isTransientAIError } from "./ai";
import { AIContractError, parseModelJSON } from "./ai-contract";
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

const jobKind = "lesson_coaching_job";
const leaseMs = 270000;
const maxFailures = 3;
const maxRejections = 3;
const failedMessage =
  "Задания пока не готовы. Можно продолжить подготовку или перейти к основной практике.";

type Phase = "writing" | "checking";
type Step = { phase: Phase; failures: number; rejections: number };
type Job = Step & { id: string; token: string };
export type CoachingStatus =
  | {
      status: "ready";
      coaching: NonNullable<Awaited<ReturnType<typeof lessonCoaching>>>;
    }
  | { status: "pending" | "running" | "retry"; phase: Phase; retryAt?: number }
  | { status: "failed"; message: string };

const jobId = (lesson: Row) => lceHash([jobKind, lesson.id, hash(lesson)]);
const progress = (job?: Row): Step => ({
  phase: json(job?.report).phase === "checking" ? "checking" : "writing",
  failures: Number(json(job?.report).failures) || 0,
  rejections: Number(json(job?.report).rejections) || 0,
});
const rowFor = (db: DB, lesson: Row) =>
  db.get(
    "SELECT target_id,status,report,created_at FROM lce_checks WHERE id=?",
    [jobId(lesson)],
  );

function nextTry(job: Row) {
  return Number(job.created_at) + progress(job).failures * 2500;
}

async function savedDraft(db: DB, lesson: Row) {
  return db.get(
    "SELECT id,candidate,report FROM lce_checks WHERE lesson_id=? AND kind=? AND source_hash=? AND status='candidate' ORDER BY created_at DESC LIMIT 1",
    [lesson.id, kind, hash(lesson)],
  );
}

export async function coachingStatus(
  db: DB,
  lesson: Row,
): Promise<CoachingStatus> {
  const coaching = await lessonCoaching(db, lesson);
  if (coaching) return { status: "ready", coaching };
  const job = await rowFor(db, lesson);
  const phase = job
    ? progress(job).phase
    : (await savedDraft(db, lesson))
      ? "checking"
      : "writing";
  if (job?.status === "failed")
    return { status: "failed", message: failedMessage };
  if (
    job?.status === "running" &&
    Number(job.created_at) + leaseMs > Date.now()
  )
    return { status: "running", phase };
  if (job?.status === "retry" && nextTry(job) > Date.now())
    return { status: "retry", phase, retryAt: nextTry(job) };
  return { status: "pending", phase };
}

export async function claimCoachingStep(
  db: DB,
  userId: string,
  lesson: Row,
  retry = false,
) {
  if (!lesson.content?.trim())
    throw new HttpError(409, "Сначала подготовьте материал урока.");
  const job = await rowFor(db, lesson);
  const now = Date.now();
  if (job?.status === "running" && Number(job.created_at) + leaseMs > now)
    return null;
  if (job?.status === "retry" && nextTry(job) > now) return null;
  if (job?.status === "failed" && !retry) return null;
  if (await lessonCoaching(db, lesson)) return null;

  const saved = await savedDraft(db, lesson);
  const phase: Phase =
    saved && !json(saved.report).issues?.length ? "checking" : "writing";
  const step =
    retry && job?.status === "failed"
      ? { phase, failures: 0, rejections: 0 }
      : { ...progress(job), phase };
  const id = jobId(lesson),
    token = randomUUID();
  const claimed = await db.get(
    "INSERT INTO lce_checks(id,user_id,course_id,lesson_id,target_id,kind,source_hash,status,report,candidate,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET target_id=excluded.target_id,status=excluded.status,report=excluded.report,created_at=excluded.created_at WHERE lce_checks.target_id=? AND lce_checks.status=? RETURNING id",
    [
      id,
      userId,
      lesson.course_id,
      lesson.id,
      token,
      jobKind,
      hash(lesson),
      "running",
      JSON.stringify(step),
      "{}",
      0,
      now,
      job?.target_id || "",
      job?.status || "",
    ],
  );
  return claimed ? { ...step, id, token } : null;
}

type StepResult = "written" | "rejected" | "published";

export async function runCoachingStep(
  db: DB,
  userId: string,
  lesson: Row,
  job: Job,
  remaining = (cap: number) => cap,
) {
  let state = "pending";
  let step: Step = {
    phase: job.phase,
    failures: job.failures,
    rejections: job.rejections,
  };
  try {
    const source = lesson.content;
    await ensureLessonConsistency(db, userId, lesson);
    if (lesson.content === source) {
      const result = await advanceDraft(db, userId, lesson, remaining);
      switch (result) {
        case "written":
          step = { ...step, phase: "checking", failures: 0 };
          break;
        case "rejected":
          step = {
            phase: "writing",
            failures: 0,
            rejections: step.rejections + 1,
          };
          if (step.rejections >= maxRejections) state = "failed";
          break;
        case "published":
          state = "finished";
          break;
      }
    }
  } catch (error) {
    step.failures++;
    const retryable =
      isAITimeout(error) ||
      isTransientAIError(error) ||
      error instanceof AIContractError ||
      (error instanceof HttpError && error.status >= 500);
    state = retryable && step.failures < maxFailures ? "retry" : "failed";
    console.warn("Coaching step interrupted", {
      phase: job.phase,
      retryable,
      type: error instanceof Error ? error.name : typeof error,
    });
  }
  await db.run(
    "UPDATE lce_checks SET status=?,report=?,created_at=? WHERE id=? AND target_id=?",
    [state, JSON.stringify(step), Date.now(), job.id, job.token],
  );
  return state;
}

// Older lesson clients and the exercise endpoint still accept a single request.
export async function prepareLessonCoaching(
  db: DB,
  userId: string,
  lesson: Row,
) {
  await ensureLessonConsistency(db, userId, lesson);
  const remaining = generationBudget(225000);
  for (let count = 0; count <= 2 * maxRejections; count++) {
    const existing = await lessonCoaching(db, lesson);
    if (existing) return existing;
    const job = await claimCoachingStep(db, userId, lesson, count === 0);
    if (!job) break;
    const status = await runCoachingStep(db, userId, lesson, job, remaining);
    if (status === "retry" || status === "failed") break;
  }
  throw new HttpError(409, failedMessage);
}

async function advanceDraft(
  db: DB,
  userId: string,
  lesson: Row,
  remaining: (cap: number) => number,
): Promise<StepResult> {
  const saved = await savedDraft(db, lesson);
  let draft = coachingSchema.safeParse(json(saved?.candidate)).data;
  const issues = json(saved?.report).issues as string[] | undefined;
  const draftId = saved?.id || randomUUID();
  if (!draft || issues?.length) {
    const [course, baseQuestions] = await Promise.all([
      db.get("SELECT title,goal,category FROM courses WHERE id=?", [
        lesson.course_id,
      ]),
      db.all(
        "SELECT prompt FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 5",
        [lesson.id],
      ),
    ]);
    const response = await aiWithFallback(
      "lesson_coaching",
      {
        lesson: { title: lesson.title, content: lesson.content },
        course,
        baseQuestions,
        previous: draft,
        issues,
        schema: z.toJSONSchema(coachingSchema),
        requestTimeoutMs: remaining(100000),
      },
      true,
      coachingSchema,
    );
    draft = coachingSchema.parse(parseModelJSON(response.content));
    const prompts = coachingKinds.map((mode) =>
      draft![mode].prompt.toLowerCase().replace(/\s+/g, " ").trim(),
    );
    const duplicates = new Set(prompts).size !== prompts.length;
    await db.run(
      "INSERT INTO lce_checks(id,user_id,course_id,lesson_id,target_id,kind,source_hash,status,report,candidate,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET candidate=excluded.candidate,report=excluded.report,created_at=excluded.created_at WHERE lce_checks.status='candidate'",
      [
        draftId,
        userId,
        lesson.course_id,
        lesson.id,
        kind,
        kind,
        hash(lesson),
        "candidate",
        duplicates
          ? JSON.stringify({
              issues: [
                "Три задания должны проверять разные решения в разных ситуациях.",
              ],
            })
          : "{}",
        JSON.stringify(draft),
        0,
        Date.now(),
      ],
    );
    return duplicates ? "rejected" : "written";
  }
  const bundle = bundleFor(lesson, draft);
  const check = await reviewConsistency(
    db,
    userId,
    lesson,
    bundle,
    kind,
    {
      instruction:
        "Review the new walkthrough (the last part of the theory) and the three supplied tasks. Use the existing lesson as reference. Check for concrete actions and observable results, different decisions in the tasks, and a real symptom in the troubleshooting task. Only assess the supplied exercise IDs. Copy short, exact definition and example quotes from the lesson text or the added walkthrough, using prior theory only for prior concepts. Registry entries are labels, not citation sources. Keep terms and criteria specific to this lesson.",
    },
    undefined,
    remaining(120000),
    undefined,
    true,
  );
  if (!check.approved) {
    const issues = [
      ...check.errors,
      ...check.report.violations.map((v) => v.detail),
    ];
    await db.run(
      "UPDATE lce_checks SET report=? WHERE id=? AND status='candidate'",
      [
        JSON.stringify({
          issues: issues.length
            ? issues
            : ["Перепроверьте точность разбора и связь задач с объяснением."],
        }),
        draftId,
      ],
    );
    return "rejected";
  }
  await db.tx(async (tx) => {
    const current = await tx.get(
      "SELECT content FROM lessons WHERE id=?" +
        (process.env.DATABASE_URL?.startsWith("postgres") ? " FOR UPDATE" : ""),
      [lesson.id],
    );
    if (current?.content !== lesson.content) return;
    if (await lessonCoaching(tx, lesson)) return;
    // New concepts must be present before their checked links are persisted.
    if (check.newConcepts.length)
      await saveConcepts(tx, lesson.course_id, check.newConcepts);
    for (const [index, ex] of bundle.exercises.entries()) {
      const phase = coachingKinds[index] === "apply" ? "lesson_transfer" : kind;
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

  return "published";
}
