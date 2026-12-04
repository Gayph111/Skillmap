import { AIContractError, parseModelJSON, type ContractIssue } from "./ai-contract";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import { json, type DB } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { GatewayError } from "./ai-gateway";
import { aiWithFallback, isAITimeout, isTransientAIError, type Role } from "./ai";
import { withOperation } from "./operation-context";
import { recordTrace } from "./system-traces";
import {
  normalizedCurriculumRequest,
  normalizedAssessmentDesign,
  curriculumStages,
  intentAnalysisSchema,
  domainMapSchema,
  blueprintSchema,
  assessmentDesignSchema,
  lessonAssessmentBatchSchema,
  finalAssessmentSchema,
  curriculumReviewSchema,
  lessonMaterialSchema,
  validateBlueprint,
  graphErrors,
} from "./curriculum-contracts";
import { expressionValue } from "./artifact-runtime";
import { accessibleLesson, enroll } from "./service";
import {
  buildRegistry,
  saveConcepts,
  reviewConsistency,
  persistAlignment,
  lceHash,
  conceptEvent,
  plannedConcepts,
  registryErrors,
  RegistryDraftReady,
  RegistryReviewError,
  registryContinuing,
  registryFailure,
  registryIssuesForJob,
} from "./learning-consistency";
import type { CourseConcept, ConsistencyBundle } from "./lce-contracts";
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const finalReviewFailure =
  "Остались существенные замечания после двух проходов исправления. Требуется предметная проверка.";
const invalidCurriculumStructure = "Структура программы не прошла проверку: ";
const approvedCurriculumReviewOrdinal = 2199;
const registryAttemptLimit = 6;
const timeoutAttemptLimit = 4;
const finalAssessmentRole = "curriculum_final_assessment";
function canRetryCurriculumRefinement(job: Row) {
  return (
    job.kind === "curriculum" &&
    job.status === "failed" &&
    job.stage === 8 &&
    (job.error_code === finalReviewFailure ||
      job.error_code?.startsWith(invalidCurriculumStructure) === true)
  );
}
async function lockJob(db: DB, id: string, userId: string) {
  return db.get(
    "SELECT * FROM generation_jobs WHERE id=? AND user_id=?" +
      (process.env.DATABASE_URL?.startsWith("postgres") ? " FOR UPDATE" : ""),
    [id, userId],
  );
}
export async function createGenerationJob(
  db: DB,
  userId: string,
  kind: "curriculum" | "lesson",
  input: Row,
  lessonId?: string,
) {
  return db.tx(async (tx) => {
    if (process.env.DATABASE_URL?.startsWith("postgres"))
      await tx.get("SELECT pg_advisory_xact_lock(hashtext(?))", [userId]);
    const running = await tx.get(
      "SELECT * FROM generation_jobs WHERE user_id=? AND kind=? AND status IN ('pending','running','review') AND COALESCE(lesson_id,'')=? ORDER BY created_at DESC LIMIT 1",
      [userId, kind, lessonId || ""],
    );
    if (running) {
      if (kind === "lesson" || digest(json(running.input)) === digest(input))
        return generationJobView(tx, userId, running.id);
      throw new HttpError(
        409,
        "Сначала завершите или отмените текущее создание курса.",
      );
    }
    const id = randomUUID();
    await tx.run(
      "INSERT INTO generation_jobs(id,user_id,kind,status,input,lesson_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        kind,
        "pending",
        JSON.stringify(input),
        lessonId || null,
        Date.now(),
        Date.now(),
      ],
    );
    await recordTrace(
      tx,
      "Curriculum Engine",
      kind + "_queued",
      "completed",
      { kind },
      { jobCreated: true },
    );
    return generationJobView(tx, userId, id);
  });
}
export async function generationJobView(db: DB, userId: string, id: string) {
  const job = await db.get(
    "SELECT * FROM generation_jobs WHERE id=? AND user_id=?",
    [id, userId],
  );
  if (!job) throw new HttpError(404, "Задание генерации не найдено.");
  const steps = await db.all(
    "SELECT ordinal,role,status,duration_ms,created_at,output FROM generation_steps WHERE job_id=? AND ordinal<>? ORDER BY ordinal",
    [id, approvedCurriculumReviewOrdinal],
  );
  const diagnostic = await db.get(
    "SELECT issues FROM generation_candidates WHERE job_id=? AND stage=? ORDER BY created_at DESC LIMIT 1",
    [id, job.stage],
  );
  const registryRepairing = job.error_code === registryContinuing;
  const registryIssues =
    registryRepairing || job.error_code === registryFailure
      ? await registryIssuesForJob(db, userId, id)
      : [];
  return {
    validationIssues: diagnostic ? json(diagnostic.issues, []) : [],
    registryIssues,
    registryRepairing,
    retryRefinement: canRetryCurriculumRefinement(job),
    id: job.id,
    kind: job.kind,
    status: job.status,
    stage: job.stage,
    totalStages: job.kind === "curriculum" ? 9 : 2,
    errorCode: job.error_code,
    courseId: job.course_id,
    lessonId: job.lesson_id,
    result: json(job.output),
    steps: steps.map((s) => ({ ...s, output: json(s.output) })),
    leaseUntil: job.lease_until,
    updatedAt: job.updated_at,
  };
}
async function clearRefinementParts(db: DB, id: string) {
  await db.run(
    "DELETE FROM generation_steps WHERE job_id=? AND (ordinal IN (8,?) OR (ordinal>=1700 AND ordinal<1800) OR (ordinal>=2200 AND ordinal<2400))",
    [id, approvedCurriculumReviewOrdinal],
  );
}
export async function retryGenerationJob(db: DB, userId: string, id: string) {
  return db.tx(async (tx) => {
    if (process.env.DATABASE_URL?.startsWith("postgres"))
      await tx.get("SELECT pg_advisory_xact_lock(hashtext(?))", [userId]);
    const job = await lockJob(tx, id, userId);
    if (!job) throw new HttpError(404, "Задание генерации не найдено.");
    if (job.status === "failed") {
      if (
        job.kind === "curriculum" &&
        (await tx.get(
          "SELECT id FROM generation_jobs WHERE user_id=? AND kind='curriculum' AND id<>? AND status IN ('pending','running','review')",
          [userId, id],
        ))
      )
        throw new HttpError(409, "Сначала завершите другое создание курса.");
      const refine = canRetryCurriculumRefinement(job);
      const context =
        refine && job.error_code === finalReviewFailure ? await contextFor(tx, job) : null;
      const retryFinalAssessment = context && finalAssessmentOnly(context.finalReview);
      if (retryFinalAssessment) {
        await tx.run(
          "UPDATE generation_steps SET role='curriculum_assessment' WHERE job_id=? AND ordinal=?",
          [id, context.assessmentOrdinal],
        );
        await tx.run("DELETE FROM generation_steps WHERE job_id=? AND ordinal=?", [
          id,
          approvedCurriculumReviewOrdinal,
        ]);
      } else if (refine) await clearRefinementParts(tx, id);
      await tx.run(
        "UPDATE generation_jobs SET stage=?,status='pending',attempts=0,error_code=NULL,lease_token=NULL,lease_until=0,updated_at=? WHERE id=? AND user_id=?",
        [refine && !retryFinalAssessment ? 6 : job.stage, Date.now(), id, userId],
      );
    }
    return generationJobView(tx, userId, id);
  });
}
async function contextFor(db: DB, job: Row) {
  const steps = await db.all(
      "SELECT ordinal,role,output,created_at FROM generation_steps WHERE job_id=? ORDER BY ordinal",
      [job.id],
    ),
    result = Object.fromEntries(steps.map((s) => [s.ordinal, json(s.output)])),
    assessmentOrdinal = result[7] ? 7 : 4,
    input = normalizedCurriculumRequest(json(job.input)),
    finalReview = json(
      steps
        .filter((s) => s.ordinal >= 950 && s.ordinal < 1000)
        .sort((a, b) => a.created_at - b.created_at)
        .at(-1)?.output,
      null,
    );
  return {
    input,
    steps: result,
    materialSavedAt: steps.find((s) => s.ordinal === 0)?.created_at ?? 0,
    intent: result[0],
    domain: result[2]?.domain || result[1],
    blueprint: result[6] || result[3],
    assessment: normalizedAssessmentDesign(result[assessmentOrdinal]),
    assessmentOrdinal,
    finalAssessmentReady: steps.some(
      (s) => s.ordinal === assessmentOrdinal && s.role === finalAssessmentRole,
    ),
    initialAssessmentReady: steps.some((s) => s.ordinal === 4 && s.role === finalAssessmentRole),
    expert: result[2]?.review,
    finalReview,
    critic: finalReview || result[5],
  };
}
function isFinalAssessmentIssue(issue: Row) {
  return /^(?:assessment\.)?(?:finalAssessment|final-assessment)(?:$|\.|\[)/i.test(issue.target);
}
function finalAssessmentOnly(review: Row | null) {
  const issues = (review?.issues || []).filter((i: Row) =>
    ["critical", "major"].includes(i.severity),
  );
  return issues.length > 0 && issues.every(isFinalAssessmentIssue);
}
function finalAssessmentInput(
  context: Awaited<ReturnType<typeof contextFor>>,
  checks: z.infer<typeof lessonAssessmentBatchSchema>["lessons"],
  repair?: unknown,
) {
  const checksByLesson = new Map(checks.map((check) => [check.lessonId, check]));
  return {
    goal: context.input.goal || context.intent.objective,
    outcomes: context.intent.outcomes,
    finalProject: context.blueprint.finalProject,
    modules: context.blueprint.modules.map((m: Row) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l: Row) => ({
        id: l.id,
        title: l.title,
        objective: l.objective,
        check: checksByLesson.get(l.id)?.independentCheck,
      })),
    })),
    reviewIssues: context.critic?.issues?.filter(isFinalAssessmentIssue),
    schema: z.toJSONSchema(finalAssessmentSchema),
    repair,
  };
}
async function generateFinalAssessment(input: Row) {
  const result = await aiWithFallback(
    finalAssessmentRole,
    input,
    true,
    finalAssessmentSchema,
  );
  return finalAssessmentSchema.parse(parseModelJSON(result.content));
}
export function reviewBlocking(review: Row) {
  return (
    review.issues.some((i: Row) =>
      ["critical", "major"].includes(i.severity),
    ) ||
    (review.verdict === "revise" && review.issues.length === 0)
  );
}

export function validateLessonMaterial(raw: unknown) {
  const material = lessonMaterialSchema.parse(raw);
  const issues: ContractIssue[] = [];
  for (const [index, ex] of material.practice.entries()) {
    const invalid = (field: string, message: string) =>
      issues.push({ path: `practice.${index}.${field}`, code: "invalid_exercise", message });
    if (ex.kind === "choice") {
      ex.options = ex.options.map((option) => option.trim());
      ex.answer = String(ex.answer).trim();
    }
    if (
      ex.kind === "choice" &&
      (ex.options.length < 2 ||
        !ex.options.includes(String(ex.answer)) ||
        new Set(ex.options).size !== ex.options.length)
    )
      invalid("answer", "Ответ должен совпадать с одним из разных вариантов.");
    if (ex.kind === "number") {
      let value = NaN;
      if (ex.calculation && /^[\d.\s()+*/-]+$/.test(ex.calculation))
        try { value = expressionValue(ex.calculation, 0, 0); } catch { /* Invalid arithmetic. */ }
      if (!String(ex.answer).trim() || !Number.isFinite(Number(ex.answer)) ||
          !Number.isFinite(value) || Math.abs(value - Number(ex.answer)) > 1e-6)
        invalid("calculation", "Укажите арифметическое выражение из чисел, которое даёт правильный ответ.");
    }
    if (
      ["open", "explain", "project"].includes(ex.kind) &&
      ex.rubric.length < 2
    )
      invalid("rubric", "Укажите минимум два измеримых критерия.");
  }
  if (!material.practice.some((ex) => ["choice", "number", "text"].includes(ex.kind)))
    issues.push({ path: "practice", code: "missing_closed_exercise", message: "Добавьте независимо проверяемое закрытое упражнение." });
  if (issues.length) throw new AIContractError(material, issues);
  return material;
}
export async function advanceGenerationJob(db: DB, userId: string, id: string) {
  const token = randomUUID(),
    job = await db.tx(async (tx) => {
      const row = await lockJob(tx, id, userId);
      if (!row) throw new HttpError(404, "Задание не найдено.");
      if (["completed", "review", "cancelled", "failed"].includes(row.status))
        return row;
      if (row.lease_until > Date.now()) return row;
      const claimed = await tx.get(
        "UPDATE generation_jobs SET status='running',lease_token=?,lease_until=?,attempts=attempts+1,updated_at=? WHERE id=? AND lease_until<=? RETURNING *",
        [token, Date.now() + 225000, Date.now(), id, Date.now()],
      );
      if (!claimed)
        throw new HttpError(409, "Этап уже занят другим обработчиком.");
      return claimed;
    });
  if (job.lease_token !== token) return generationJobView(db, userId, id);
  return withOperation(
    {
      userId,
      courseId: job.course_id || undefined,
      budgetScope: job.id,
      traceId: job.id,
    },
    async () => {
      const start = Date.now();
      let role: Role = "curriculum_intent";
      let stepStatus = "completed";
      let registryReviewStarted = false;
      try {
        const context = await contextFor(db, job);
        let output: Row, input: Row;
        if (job.kind === "curriculum") {
          const stage = curriculumStages[job.stage];
          if (!stage) throw new HttpError(422, "Неизвестный этап программы.");
          role = stage[0];
          input = {
            confirmedRequest: context.input,
            intent: context.intent,
            domain: context.domain,
            blueprint: context.blueprint,
            assessment: context.assessment,
            expertIssues: context.expert,
            criticIssues: context.critic,
            structuralIssues:
              context.intent && context.domain && context.blueprint
                ? validateBlueprint(
                    context.intent,
                    context.domain,
                    context.blueprint,
                    context.assessment,
                    context.input.brief,
                  )
                : null,
            schema: z.toJSONSchema(stage[1]),
            previousFailure: job.error_code || null,
          };
          const reviewHash =
            job.stage === 8 ? digest({ ...input, previousFailure: null }) : null;
          const savedReview = reviewHash && await db.get(
              "SELECT output FROM generation_steps WHERE job_id=? AND ordinal=? AND input_hash=?",
              [id, approvedCurriculumReviewOrdinal, reviewHash],
            );
          const previousCandidate = await db.get(
            "SELECT role,candidate,issues FROM generation_candidates WHERE job_id=? AND stage=? ORDER BY created_at DESC LIMIT 1",
            [job.id, job.stage],
          );
          if (
            previousCandidate &&
            job.error_code === "schema_validation_failed"
          )
            input.repair = {
              candidate: json(previousCandidate.candidate),
              issues: json(previousCandidate.issues, []),
              instruction:
                "Repair the JSON schema issues; preserve the confirmed goal, correct IDs and facts. Return only the required schema.",
            };
          if (
            job.stage === 8 && input.structuralIssues?.passed &&
            context.assessment && !context.finalAssessmentReady
          ) {
            role = finalAssessmentRole;
            input = finalAssessmentInput(
              context,
              context.assessment.lessons,
              previousCandidate?.role === role ? input.repair : undefined,
            );
            const assessment = {
              ...context.assessment,
              finalAssessment: await generateFinalAssessment(input),
            };
            await db.tx(async (tx) => {
              const current = await lockJob(tx, id, userId);
              if (current?.lease_token !== token || current.status !== "running")
                throw new HttpError(409, "Сохранённый этап уже изменён.");
              await tx.run(
                "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET role=excluded.role,input_hash=excluded.input_hash,output=excluded.output,status=excluded.status,duration_ms=excluded.duration_ms,created_at=excluded.created_at",
                [
                  randomUUID(), id, context.assessmentOrdinal, role, digest(input),
                  JSON.stringify(assessment), "completed", Date.now() - start, Date.now(),
                ],
              );
              await tx.run(
                "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,attempts=0,error_code=NULL,updated_at=? WHERE id=?",
                [Date.now(), id],
              );
            });
            return generationJobView(db, userId, id);
          }
          const skipRefine =
              job.stage === 6 &&
              input.structuralIssues?.passed &&
              context.critic &&
              !reviewBlocking(context.critic),
            skipAssessment =
              job.stage === 7 &&
              context.initialAssessmentReady &&
              !context.finalReview &&
              (!context.critic || !reviewBlocking(context.critic)) &&
              context.steps[6] &&
              digest(context.steps[6]) === digest(context.steps[3]);
          if (savedReview)
            output = curriculumReviewSchema.parse(json(savedReview.output));
          else if (skipRefine) {
            output = context.steps[3];
            stepStatus = "skipped";
          } else if (skipAssessment) {
            role = finalAssessmentRole;
            output = context.steps[4];
          } else if ((job.stage === 4 || job.stage === 7) && context.input.intakeId) {
            // These are specifications. Each actual exercise is written and verified with its lesson.
            const lessons = lessonAssessmentBatchSchema.parse({
              lessons: context.blueprint.modules.flatMap((m: Row) =>
                m.lessons.map((l: Row) => ({
                  lessonId: l.id,
                  format: l.kind === "project" ? "project" : "mixed",
                  independentCheck: l.objective,
                  rubric: l.criteria,
                })),
              ),
            }).lessons;
            role = finalAssessmentRole;
            input = finalAssessmentInput(
              context, lessons, previousCandidate?.role === role ? input.repair : undefined,
            );
            output = { lessons, finalAssessment: await generateFinalAssessment(input) };
          } else if (job.stage === 4 || job.stage === 7) {
            const baseOrdinal = 1000 + job.stage * 100,
              allLessons = context.blueprint.modules.flatMap(
                (m: Row) => m.lessons,
              ),
              chunkSize = 8,
              total = Math.ceil(allLessons.length / chunkSize);
            const saved = await db.all(
              "SELECT ordinal,output FROM generation_steps WHERE job_id=? AND ordinal>=? AND ordinal<? ORDER BY ordinal",
              [job.id, baseOrdinal, baseOrdinal + 100],
            );
            if (saved.length < total) {
              const selected = allLessons.slice(
                saved.length * chunkSize,
                (saved.length + 1) * chunkSize,
              );
              const repair = previousCandidate?.role === role ? input.repair : undefined;
              const lessonIds = new Set(allLessons.map((l: Row) => l.id));
              const selectedIds = new Set(selected.map((l: Row) => l.id));
              const previousAssessment =
                job.stage === 7 ? context.assessment : undefined;
              input = {
                repair,
                intent: context.intent,
                lessons: selected,
                finalProject: context.blueprint.finalProject,
                previousAssessment: previousAssessment && {
                  lessons: previousAssessment.lessons.filter((l: Row) =>
                    selectedIds.has(l.lessonId),
                  ),
                },
                reviewIssues:
                  job.stage === 7
                    ? context.critic?.issues?.filter(
                        (issue: Row) =>
                          !isFinalAssessmentIssue(issue) &&
                          (!lessonIds.has(issue.target) || selectedIds.has(issue.target)),
                      )
                    : undefined,
                schema: z.toJSONSchema(lessonAssessmentBatchSchema),
                instruction:
                  "Use the supplied review issues to correct the previous lesson checks where applicable. Keep valid checks. Return checks ONLY for these lesson IDs. Exactly ONE concise rubric criterion per lesson (under 60 characters), independentCheck under 90 characters.",
              };
              const chunk = lessonAssessmentBatchSchema.parse(
                parseModelJSON(
                  (
                    await aiWithFallback(
                      role,
                      input,
                      true,
                      lessonAssessmentBatchSchema,
                    )
                  ).content,
                ),
              );
              if (
                chunk.lessons.length !== selected.length ||
                new Set(chunk.lessons.map((l) => l.lessonId)).size !==
                  selected.length ||
                chunk.lessons.some(
                  (l) => !selected.some((s: Row) => s.id === l.lessonId),
                )
              )
                throw new HttpError(
                  422,
                  "Проверки не соответствуют текущей части программы.",
                );
              await db.tx(async (tx) => {
                const current = await lockJob(tx, id, userId);
                if (
                  current?.lease_token !== token ||
                  current.status !== "running"
                )
                  throw new HttpError(409, "Задание изменено.");
                await tx.run(
                  "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO NOTHING",
                  [
                    randomUUID(),
                    id,
                    baseOrdinal + saved.length,
                    role,
                    digest(input),
                    JSON.stringify(chunk),
                    "completed",
                    Date.now() - start,
                    Date.now(),
                  ],
                );
                await tx.run(
                  "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,attempts=0,error_code=NULL,updated_at=? WHERE id=? AND lease_token=?",
                  [Date.now(), id, token],
                );
                await recordTrace(
                  tx,
                  "Curriculum Engine",
                  "assessment_batch",
                  "completed",
                  { stage: job.stage, batch: saved.length + 1 },
                  { lessons: selected.length, totalBatches: total },
                  Date.now() - start,
                );
              });
              return generationJobView(db, userId, id);
            }
            const { lessons } = lessonAssessmentBatchSchema.parse({
              lessons: saved.flatMap((s) => json(s.output).lessons),
            });
            role = finalAssessmentRole;
            input = finalAssessmentInput(
              context,
              lessons,
              previousCandidate?.role === role ? input.repair : undefined,
            );
            output = { lessons, finalAssessment: await generateFinalAssessment(input) };
          } else
            output = stage[1].parse(
              parseModelJSON(
                (await aiWithFallback(role, input, true, stage[1])).content,
              ),
            );
          if (job.stage === 2) {
            const delta = output,
              base = domainMapSchema.parse(context.domain);
            const map = new Map(base.concepts.map((c) => [c.id, c]));
            for (const key of delta.remove) map.delete(key);
            for (const c of delta.corrections) {
              if (!map.has(c.id))
                throw new HttpError(
                  422,
                  "Исправление ссылается на отсутствующее понятие.",
                );
              map.set(c.id, c);
            }
            for (const c of delta.additions) {
              if (map.has(c.id))
                throw new HttpError(422, "Повтор понятия в дополнениях.");
              map.set(c.id, c);
            }
            output = {
              domain: domainMapSchema.parse({
                ...base,
                concepts: [...map.values()],
              }),
              review: delta.review,
              changes: {
                additions: delta.additions.length,
                corrections: delta.corrections.length,
                remove: delta.remove.length,
              },
            };
          }
          if (job.stage === 0) {
            const intent = intentAnalysisSchema.parse(output),
              goal = String(
                context.input.goal || context.input.brief?.goal || "",
              );
            if (
              /\d+\s*класс/i.test(goal) &&
              intent.scopeType !== "full_subject"
            )
              throw new HttpError(
                422,
                "Школьный класс должен сохранять полный предметный охват.",
              );
          }
          if (job.stage === 1 || job.stage === 2) {
            const domain = domainMapSchema.parse(
                job.stage === 2 ? output.domain : output,
              ),
              errors = graphErrors(domain.concepts);
            if (errors.length)
              throw new HttpError(
                422,
                "Некорректный граф предмета: " +
                  errors.join(", ").slice(0, 200),
              );
          }
          if (job.stage === 8) {
            const blueprint = blueprintSchema.parse(context.blueprint),
              domain = domainMapSchema.parse(context.domain),
              assessment = assessmentDesignSchema.parse(context.assessment),
              validation = validateBlueprint(
                intentAnalysisSchema.parse(context.intent),
                domain,
                blueprint,
                assessment,
                context.input.brief,
              );
            if (!validation.passed || reviewBlocking(output)) {
              await db.tx(async (tx) => {
                const current = await lockJob(tx, id, userId);
                if (current?.lease_token !== token)
                  throw new HttpError(409, "Задание изменено.");
                const archived = await tx.all(
                  "SELECT ordinal,status FROM generation_steps WHERE job_id=? AND ordinal>=900 AND ordinal<910",
                  [id],
                );
                const previous = await tx.get(
                  "SELECT * FROM generation_steps WHERE job_id=? AND ordinal=6",
                  [id],
                );
                const used =
                  archived.filter((step) => step.status === "superseded").length +
                  (previous?.status === "completed" ? 1 : 0);
                await tx.run(
                  "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET output=excluded.output,status=excluded.status,created_at=excluded.created_at",
                  [
                    randomUUID(),
                    id,
                    950 + used,
                    role,
                    digest(input),
                    JSON.stringify({ ...output, structuralValidation: validation }),
                    "rejected",
                    Date.now() - start,
                    Date.now(),
                  ],
                );
                if (used < 2) {
                  if (previous)
                    await tx.run(
                      "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                      [
                        randomUUID(),
                        id,
                        900 + archived.length,
                        previous.role,
                        previous.input_hash,
                        previous.output,
                        previous.status === "skipped" ? "skipped" : "superseded",
                        previous.duration_ms,
                        Date.now(),
                      ],
                    );
                  const oldAssessment = await tx.get(
                    "SELECT * FROM generation_steps WHERE job_id=? AND ordinal=7",
                    [id],
                  );
                  if (oldAssessment)
                    await tx.run(
                      "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                      [
                        randomUUID(),
                        id,
                        920 + archived.length,
                        oldAssessment.role,
                        oldAssessment.input_hash,
                        oldAssessment.output,
                        "superseded",
                        oldAssessment.duration_ms,
                        Date.now(),
                      ],
                    );
                  await clearRefinementParts(tx, id);
                  await tx.run(
                    "UPDATE generation_jobs SET stage=6,status='pending',lease_token=NULL,lease_until=0,attempts=0,error_code=?,updated_at=? WHERE id=?",
                    [
                      "Итоговая проверка нашла замечания. Выполняем дополнительное исправление программы.",
                      Date.now(),
                      id,
                    ],
                  );
                } else
                  await tx.run(
                    "UPDATE generation_jobs SET status='failed',lease_token=NULL,lease_until=0,attempts=2,error_code=?,updated_at=? WHERE id=?",
                    [
                      validation.passed
                        ? finalReviewFailure
                        : invalidCurriculumStructure +
                          validation.errors.slice(0, 4).join(", ").slice(0, 250),
                      Date.now(),
                      id,
                    ],
                  );
                await recordTrace(
                  tx,
                  "Verification Engine",
                  "curriculum_review",
                  "rejected",
                  { refinementsUsed: used },
                  { scheduledRefinement: used < 2, expertReviewRequired: true },
                  Date.now() - start,
                );
              });
              return generationJobView(db, userId, id);
            }
            if (!savedReview) {
              await db.tx(async (tx) => {
                const current = await lockJob(tx, id, userId);
                if (current?.lease_token !== token || current.status !== "running")
                  throw new HttpError(409, "Сохранённый этап уже изменён.");
                await tx.run(
                  "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET input_hash=excluded.input_hash,output=excluded.output,duration_ms=excluded.duration_ms,created_at=excluded.created_at",
                  [
                    randomUUID(),
                    id,
                    approvedCurriculumReviewOrdinal,
                    role,
                    reviewHash,
                    JSON.stringify(output),
                    "completed",
                    Date.now() - start,
                    Date.now(),
                  ],
                );
                await tx.run(
                  "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,attempts=0,error_code=NULL,updated_at=? WHERE id=?",
                  [Date.now(), id],
                );
              });
              return generationJobView(db, userId, id);
            }
            const lessons = blueprint.modules
              .flatMap((m) => m.lessons)
              .map((l, position) => ({ ...l, position }));
            const registryConcepts = plannedConcepts(domain.concepts, lessons);
            const registryHash = digest({ registryConcepts, lessons });
            const chunks = await db.all(
              "SELECT ordinal,output FROM generation_steps WHERE job_id=? AND ordinal>=2200 AND ordinal<2400 AND input_hash=? ORDER BY ordinal",
              [job.id, registryHash],
            );
            const registry: CourseConcept[] = chunks.flatMap(
              (c) => json(c.output).concepts,
            );
            const size = 10,
              total = Math.ceil(registryConcepts.length / size);
            if (chunks.length < total && context.input.intakeId) {
              const present = new Set(chunks.map((c) => c.ordinal));
              const outstanding = Array.from({ length: total }, (_, index) => index)
                .filter((index) => !present.has(2200 + index)).slice(0, 3);
              role = "concept_registry";
              const results = await Promise.allSettled(outstanding.map(async (index) => {
                const selectedConcepts = registryConcepts.slice(index * size, (index + 1) * size);
                const selectedIds = new Set(selectedConcepts.map((c) => c.id));
                const concepts = await buildRegistry(db, userId, {
                  compact: true,
                  domain,
                  course: { title: blueprint.title, goal: context.input.goal },
                  lessons,
                  selectedConcepts,
                  existingConcepts: registryConcepts.filter((c) => !selectedIds.has(c.id)),
                }, id, () => { registryReviewStarted = true; });
                await db.tx(async (tx) => {
                  const current = await lockJob(tx, id, userId);
                  if (current?.lease_token !== token || current.status !== "running")
                    throw new HttpError(409, "Сохранённый этап уже изменён.");
                  await tx.run(
                    "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET input_hash=excluded.input_hash,output=excluded.output,duration_ms=excluded.duration_ms,created_at=excluded.created_at",
                    [randomUUID(), id, 2200 + index, role, registryHash, JSON.stringify({ concepts }),
                      "completed", Date.now() - start, Date.now()],
                  );
                });
                return concepts;
              }));
              const errors = results.flatMap((r) => r.status === "rejected" ? [r.reason] : []);
              const blocking = errors.find((error) => !(error instanceof RegistryDraftReady));
              if (blocking) throw blocking;
              if (errors.length || chunks.length + outstanding.length < total)
                throw new RegistryDraftReady();
              for (const result of results)
                if (result.status === "fulfilled") registry.push(...result.value);
              role = stage[0];
            } else if (chunks.length < total) {
              const selected = registryConcepts.slice(
                  chunks.length * size,
                  (chunks.length + 1) * size,
                ),
                selectedIds = new Set(selected.map((c) => c.id)),
                checked = new Map(registry.map((c) => [c.id, c]));
              role = "concept_registry";
              const concepts = await buildRegistry(
                db,
                userId,
                {
                  domain,
                  course: { title: blueprint.title, goal: context.input.goal },
                  lessons,
                  selectedConcepts: selected,
                  existingConcepts: registryConcepts
                    .filter((c) => !selectedIds.has(c.id))
                    .map((c) => checked.get(c.id) ?? c),
                },
                job.id,
                () => {
                  registryReviewStarted = true;
                },
              );
              role = stage[0];
              const hasMore = chunks.length + 1 < total;
              await db.tx(async (tx) => {
                const current = await lockJob(tx, id, userId);
                if (current?.lease_token !== token || current.status !== "running")
                  throw new HttpError(409, "Сохранённый этап уже изменён.");
                await tx.run(
                  "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET input_hash=excluded.input_hash,output=excluded.output,duration_ms=excluded.duration_ms,created_at=excluded.created_at",
                  [
                    randomUUID(),
                    job.id,
                    2200 + chunks.length,
                    "concept_registry",
                    registryHash,
                    JSON.stringify({ concepts }),
                    "completed",
                    Date.now() - start,
                    Date.now(),
                  ],
                );
                if (hasMore)
                  await tx.run(
                    "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,attempts=0,error_code=NULL,updated_at=? WHERE id=?",
                    [Date.now(), id],
                  );
              });
              if (hasMore) return generationJobView(db, userId, id);
              registry.push(...concepts);
            }
            const errors = registryErrors(registry, lessons);
            if (errors.length)
              throw new HttpError(422, errors.slice(0, 5).join(" "));
            output = {
              ...output,
              structuralValidation: validation,
              conceptRegistry: registry,
            };
          }
        } else {
          const lesson = await accessibleLesson(db, job.lesson_id, userId),
            plan = (await db.get(
              "SELECT p.*,v.blueprint AS course_blueprint FROM lesson_plans p JOIN curriculum_versions v ON v.id=p.version_id WHERE p.lesson_id=?",
              [lesson.id],
            ))!;
          if (!plan) throw new HttpError(404, "План урока не найден.");
          const previous = context.steps[0];
          const { knowledgeContext } = await import("./learning-consistency");
          const failedCandidate = await db.get(
            "SELECT candidate,issues,role FROM generation_candidates WHERE job_id=? AND stage=? ORDER BY created_at DESC LIMIT 1",
            [id, job.stage],
          );
          const reviewFeedback = job.stage === 1 && await db.get(
            "SELECT issues FROM generation_candidates WHERE job_id=? AND stage=1 AND role='consistency_review' AND created_at>? ORDER BY created_at DESC LIMIT 1",
            [id, context.materialSavedAt],
          );
          if (job.stage === 0 || reviewFeedback) {
            role = "lesson_material";
            input = {
              course: json(plan.course_blueprint).intent,
              lessonPlan: json(plan.blueprint),
              learningConsistency: await knowledgeContext(db, userId, lesson),
              reviewIssues: reviewFeedback ? json(reviewFeedback.issues) : undefined,
              repair: failedCandidate?.role === role
                ? { candidate: json(failedCandidate.candidate), issues: json(failedCandidate.issues) }
                : previous ? { candidate: previous } : undefined,
              schema: z.toJSONSchema(lessonMaterialSchema),
              requestTimeoutMs: 100000,
            };
            output = validateLessonMaterial(parseModelJSON(
              (await aiWithFallback(role, input, true, lessonMaterialSchema)).content,
            ));
            if (job.stage === 1) {
              await db.tx(async (tx) => {
                const current = await lockJob(tx, id, userId);
                if (current?.lease_token !== token || current.status !== "running")
                  throw new HttpError(409, "Сохранённый этап уже изменён.");
                await tx.run(
                  "UPDATE generation_steps SET output=?,input_hash=?,duration_ms=?,created_at=? WHERE job_id=? AND ordinal=0",
                  [JSON.stringify(output), digest(input), Date.now()-start, Date.now(), id],
                );
                await tx.run(
                  "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,error_code=NULL,updated_at=? WHERE id=?",
                  [Date.now(), id],
                );
              });
              return generationJobView(db, userId, id);
            }
          } else {
            role = "consistency_review";
            const material = validateLessonMaterial(previous);
            const bundle: ConsistencyBundle = {
              theory: materialTheory(material),
              exercises: material.practice.map((ex, i) => ({
                id: lesson.id + "-e" + i,
                kind: ex.kind,
                prompt: ex.prompt,
                options: ex.options,
                answerJson: JSON.stringify(ex.answer),
                calculation: ex.calculation,
                hint: ex.hint,
                explanation: ex.explanation,
                rubric: ex.rubric,
                difficulty: json(plan.blueprint).difficulty ?? 0.5,
              })),
            };
            input = { lessonId: lesson.id, material };
            const checked = await reviewConsistency(
              db, userId, lesson, bundle, "lesson", { objective: material.objective },
              undefined, 90000, undefined, true,
            );
            if (!checked.approved) {
              const findings = [
                ...checked.report.violations.map((v) => ({ path: v.target || "material", code: v.code, message: v.detail })),
                ...checked.errors.map((message) => ({ path: "material", code: "alignment", message })),
              ];
              throw new AIContractError(material, findings.length ? findings : [
                { path: "material", code: "review", message: "Проверьте точность объяснения, примеров и ответов по плану урока." },
              ]);
            }
            output = {
              verdict: "accept",
              expertReviewRequired: true,
              lceCheckId: checked.id,
              lceReport: checked.report,
              consistencyBundle: bundle,
              newConcepts: checked.newConcepts,
            };
          }
        }
        await db.tx(async (tx) => {
          const current = await lockJob(tx, id, userId);
          if (current?.lease_token !== token || current.status !== "running")
            throw new HttpError(409, "Сохранённый этап уже изменён.");
          await tx.run(
            "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,ordinal) DO UPDATE SET role=excluded.role,input_hash=excluded.input_hash,output=excluded.output,status=excluded.status,duration_ms=excluded.duration_ms,created_at=excluded.created_at",
            [
              randomUUID(),
              id,
              job.stage,
              role,
              digest(input),
              JSON.stringify(output),
              stepStatus,
              Date.now() - start,
              Date.now(),
            ],
          );
          const final = job.stage === (job.kind === "curriculum" ? 8 : 1);
          let result: Row = {};
          if (final && job.kind === "curriculum") {
            const all = await contextFor(tx, job),
              versionId = randomUUID();
            const blueprint = {
              intent: all.intent,
              domain: all.domain,
              plan: all.blueprint,
              assessment: all.assessment,
              confirmedRequest: all.input,
              conceptRegistry: all.steps[8].conceptRegistry,
            };
            await tx.run(
              "INSERT INTO curriculum_versions(id,user_id,job_id,version,blueprint,verification,status,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(job_id) DO NOTHING",
              [
                versionId,
                userId,
                id,
                1,
                JSON.stringify(blueprint),
                JSON.stringify(output),
                "review",
                Date.now(),
              ],
            );
            result = { versionId, blueprint, verification: output };
          }
          if (final && job.kind === "lesson") {
            const material = validateLessonMaterial(
              (await contextFor(tx, job)).steps[0],
            );
            await saveLessonMaterial(
              tx,
              userId,
              job.lesson_id,
              material,
              output,
            );
            result = { lessonId: job.lesson_id, ready: true };
          }
          await tx.run(
            "UPDATE generation_jobs SET stage=stage+1,status=?,output=?,lease_token=NULL,lease_until=0,attempts=0,error_code=NULL,updated_at=? WHERE id=?",
            [
              final
                ? job.kind === "curriculum"
                  ? "review"
                  : "completed"
                : "pending",
              JSON.stringify(result),
              Date.now(),
              id,
            ],
          );
          await recordTrace(
            tx,
            job.kind === "curriculum"
              ? "Curriculum Engine"
              : "Lesson Generator",
            role,
            "completed",
            { stage: job.stage },
            { stageSaved: true, final },
            Date.now() - start,
          );
          if (final)
            await recordTrace(
              tx,
              "Verification Engine",
              job.kind,
              "completed",
              { stage: job.stage },
              { structureChecked: true, expertReviewRequired: true },
              Date.now() - start,
            );
        });
      } catch (e) {
        if (e instanceof RegistryDraftReady) {
          await db.run(
            "UPDATE generation_jobs SET status='pending',lease_token=NULL,lease_until=0,error_code=NULL,attempts=?,updated_at=? WHERE id=? AND lease_token=?",
            [Math.max(0, job.attempts - 1), Date.now(), id, token],
          );
          return generationJobView(db, userId, id);
        }
        if (e instanceof AIContractError)
          await db.run(
            "INSERT INTO generation_candidates(id,job_id,stage,role,attempt,candidate,issues,created_at) VALUES(?,?,?,?,?,?,?,?)",
            [
              randomUUID(),
              id,
              job.stage,
              role,
              job.attempts,
              JSON.stringify(e.candidate),
              JSON.stringify(e.issues),
              Date.now(),
            ],
          );
        const registryPhase = role === "concept_registry",
          failedRole = registryPhase && registryReviewStarted ? "consistency_review" : role,
          capacity = e instanceof GatewayError && e.code === "capacity",
          timeout = isAITimeout(e) || (e instanceof HttpError && e.status === 504),
          retryTimeout =
            timeout && job.attempts < (registryPhase ? registryAttemptLimit : timeoutAttemptLimit),
          retryRegistry =
            registryPhase &&
            e instanceof RegistryReviewError &&
            job.attempts < registryAttemptLimit,
          retryTransient = isTransientAIError(e) && job.attempts < 4,
          retryLesson = job.kind === "lesson" && e instanceof AIContractError &&
            job.attempts < (job.stage === 0 ? 3 : 6),
          code =
            retryRegistry
              ? registryContinuing
              : timeout
                ? `timeout:${failedRole}`
                : e instanceof AIContractError
                    ? e.code
                    : e instanceof GatewayError
                      ? e.code
                      : e instanceof HttpError
                        ? e.message.slice(0, 350)
                        : e instanceof z.ZodError
                          ? "schema_validation_failed"
                          : "generation_failed";
        await db.tx(async (tx) => {
          await tx.run(
            "UPDATE generation_jobs SET status=?,lease_token=NULL,lease_until=0,error_code=?,attempts=?,updated_at=? WHERE id=? AND lease_token=?",
            [
              capacity || retryRegistry || retryTimeout || retryTransient || retryLesson || job.attempts < 2
                ? "pending" : "failed",
              code,
              capacity ? Math.max(0, job.attempts - 1) : job.attempts,
              Date.now(),
              id,
              token,
            ],
          );
          await recordTrace(
            tx,
            "Verification Engine",
            failedRole,
            "failed",
            { stage: job.stage },
            { errorCode: capacity ? "capacity" : timeout ? "timeout" : "stage_not_applied" },
            Date.now() - start,
          );
        });
      }
      return generationJobView(db, userId, id);
    },
  );
}
async function saveLessonMaterial(
  db: DB,
  userId: string,
  lessonId: string,
  material: z.infer<typeof lessonMaterialSchema>,
  review: Row,
) {
  const storedPlan = await db.get(
    "SELECT blueprint FROM lesson_plans WHERE lesson_id=?",
    [lessonId],
  );
  const difficulty = json(storedPlan?.blueprint).difficulty ?? 0.5;
  const content = review.consistencyBundle?.theory || materialTheory(material);
  const practice =
    review.consistencyBundle?.exercises ||
    material.practice.map((ex, i) => ({
      ...ex,
      id: lessonId + "-e" + i,
      answerJson: JSON.stringify(ex.answer),
    }));
  await db.run("UPDATE lessons SET content=? WHERE id=?", [content, lessonId]);
  for (const ex of practice)
    await db.run(
      "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        ex.id,
        lessonId,
        ex.kind,
        ex.prompt,
        JSON.stringify(ex.options),
        ex.answerJson,
        ex.hint,
        ex.explanation,
        JSON.stringify(ex.rubric),
        ex.difficulty ?? difficulty,
      ],
    );
  if (review.lceCheckId) {
    const lesson = (await db.get("SELECT * FROM lessons WHERE id=?", [
      lessonId,
    ]))!;
    if (review.newConcepts?.length) await saveConcepts(db, lesson.course_id, review.newConcepts);
    await persistAlignment(
      db,
      userId,
      lesson,
      review.lceCheckId,
      review.lceReport,
      review.consistencyBundle,
    );
    await db.run("UPDATE lce_checks SET source_hash=? WHERE id=?", [
      lceHash(content),
      review.lceCheckId,
    ]);
  }
  await db.run(
    "UPDATE lesson_plans SET status='ready',verification=?,updated_at=? WHERE lesson_id=?",
    [
      JSON.stringify({
        review,
        factualStatus: "expert_review_required",
        sourceHash: digest(content),
      }),
      Date.now(),
      lessonId,
    ],
  );
}
function materialTheory(material: z.infer<typeof lessonMaterialSchema>) {
  return [
    "## " + material.objective,
    material.explanation,
    ...material.examples.map(
      (e) =>
        "### " +
        e.title +
        "\n" +
        e.problem +
        "\n" +
        e.steps.map((s, i) => i + 1 + ". " + s).join("\n"),
    ),
    "### Частые ошибки\n" +
      material.misconceptions.map((m) => "- " + m).join("\n"),
    "### Критерии освоения\n" +
      material.criteria.map((c) => "- " + c).join("\n"),
  ].join("\n\n");
}
export async function publishCurriculum(db: DB, userId: string, jobId: string) {
  const pendingVersion = await db.get(
    "SELECT v.blueprint FROM curriculum_versions v JOIN generation_jobs j ON j.id=v.job_id WHERE j.id=? AND j.user_id=? AND j.status='review' AND j.course_id IS NULL",
    [jobId, userId],
  );
  if (
    pendingVersion &&
    !json(pendingVersion.blueprint).conceptRegistry?.length
  ) {
    await db.tx(async (tx) => {
      await tx.run(
        "DELETE FROM generation_steps WHERE job_id=? AND ordinal=8",
        [jobId],
      );
      await tx.run(
        "DELETE FROM curriculum_versions WHERE job_id=? AND course_id IS NULL",
        [jobId],
      );
      await tx.run(
        "UPDATE generation_jobs SET stage=8,status='pending',attempts=0,error_code=NULL,lease_until=0,lease_token=NULL,updated_at=? WHERE id=? AND user_id=?",
        [Date.now(), jobId, userId],
      );
    });
    return { pending: true, jobId };
  }
  return db.tx(async (tx) => {
    const job = await lockJob(tx, jobId, userId);
    if (!job) throw new HttpError(404, "Задание не найдено.");
    if (job.course_id) return { courseId: job.course_id };
    if (job.status !== "review")
      throw new HttpError(409, "Сначала завершите проверку структуры.");
    const version = (await tx.get(
      "SELECT * FROM curriculum_versions WHERE job_id=? AND user_id=? AND status='review'",
      [jobId, userId],
    ))!;
    if (!version) throw new HttpError(409, "Нет проверенной версии.");
    const data = json(version.blueprint),
      intent = intentAnalysisSchema.parse(data.intent),
      domain = domainMapSchema.parse(data.domain),
      plan = blueprintSchema.parse(data.plan),
      assessment = assessmentDesignSchema.parse(data.assessment),
      validation = validateBlueprint(intent, domain, plan, assessment);
    if (!validation.passed)
      throw new HttpError(422, "Структурная проверка не пройдена.");
    const courseId = randomUUID();
    await tx.run(
      "INSERT INTO courses(id,user_id,title,description,category,color,icon,hours,level,goal,provider,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        courseId,
        userId,
        plan.title,
        plan.description,
        intent.domain,
        "#e7f1e7",
        "math",
        Math.ceil(plan.estimatedHours),
        intent.startLevel,
        data.confirmedRequest.goal || intent.objective,
        "curriculum-api",
        Date.now(),
      ],
    );
    let position = 0;
    const lessonIds = new Map<string, string>(),
      skillIds = new Map<string, string>();
    for (const m of plan.modules)
      for (const l of m.lessons) {
        lessonIds.set(l.id, courseId + "-l" + position);
        skillIds.set(l.id, courseId + "-s" + position++);
      }
    position = 0;
    for (const [mi, courseModule] of plan.modules.entries()) {
      const moduleId = courseId + "-m" + mi;
      await tx.run(
        "INSERT INTO course_modules(id,course_id,title,position) VALUES(?,?,?,?)",
        [moduleId, courseId, courseModule.title, mi],
      );
      for (const lesson of courseModule.lessons) {
        const lid = lessonIds.get(lesson.id)!,
          sid = skillIds.get(lesson.id)!;
        await tx.run(
          "INSERT INTO skills(id,course_id,user_id,title,description,position,importance) VALUES(?,?,?,?,?,?,?)",
          [
            sid,
            courseId,
            null,
            lesson.title,
            lesson.objective,
            position,
            lesson.kind === "checkpoint" ? 2 : 1,
          ],
        );
        await tx.run(
          "INSERT INTO lessons(id,course_id,module_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?,?)",
          [
            lid,
            courseId,
            moduleId,
            sid,
            lesson.title,
            "",
            lesson.minutes,
            position++,
          ],
        );
        await tx.run(
          "INSERT INTO lesson_plans(lesson_id,version_id,blueprint,status,updated_at) VALUES(?,?,?,?,?)",
          [
            lid,
            version.id,
            JSON.stringify({
              ...lesson,
              assessment: assessment.lessons.find(
                (a) => a.lessonId === lesson.id,
              ),
            }),
            "pending",
            Date.now(),
          ],
        );
      }
    }
    for (const courseModule of plan.modules)
      for (const lesson of courseModule.lessons)
        for (const dependency of lesson.prerequisites)
          await tx.run(
            "INSERT INTO skill_dependencies(skill_id,prerequisite_id) VALUES(?,?)",
            [skillIds.get(lesson.id), skillIds.get(dependency)],
          );
    if (!data.conceptRegistry?.length)
      throw new HttpError(
        409,
        "Реестр понятий ещё не подготовлен. Повторите проверку программы.",
      );
    await saveConcepts(
      tx,
      courseId,
      data.conceptRegistry.map((c: CourseConcept) => ({
        ...c,
        firstLessonId: lessonIds.get(c.firstLessonId)!,
      })),
    );
    const diagnosis =
      data.confirmedRequest?.diagnosis ||
      data.confirmedRequest?.brief?.diagnosis;
    if (diagnosis?.basis === "diagnostic" && !diagnosis.skipped)
      for (const d of diagnosis.details || [])
        if (d.correct)
          for (const c of data.conceptRegistry as CourseConcept[])
            if (
              [c.title, ...c.aliases].some((alias) =>
                [d.area, ...(d.concepts || [])].some(
                  (name: string) =>
                    alias.trim().toLowerCase() === name.trim().toLowerCase(),
                ),
              )
            )
              await conceptEvent(
                tx,
                userId,
                courseId,
                c.id,
                "diagnostic",
                jobId + ":" + (d.id || d.area),
                { area: d.area, confirmed: true },
              );
    await tx.run("INSERT INTO tests(id,course_id,title) VALUES(?,?,?)", [
      courseId + "-test",
      courseId,
      "Итоговая проверка курса",
    ]);
    await enroll(tx, userId, courseId);
    await tx.run(
      "UPDATE curriculum_versions SET course_id=?,status='published' WHERE id=?",
      [courseId, version.id],
    );
    await tx.run(
      "UPDATE generation_jobs SET course_id=?,status='completed',output=?,updated_at=? WHERE id=?",
      [
        courseId,
        JSON.stringify({ courseId, versionId: version.id }),
        Date.now(),
        jobId,
      ],
    );
    if (data.confirmedRequest.intakeId)
      await tx.run(
        "UPDATE course_intakes SET state='complete',course_id=? WHERE id=? AND user_id=?",
        [courseId, data.confirmedRequest.intakeId, userId],
      );
    await recordTrace(
      tx,
      "Curriculum Engine",
      "publish",
      "completed",
      { lessons: position },
      { coursePublished: true, expertReviewed: false },
    );
    return { courseId };
  });
}
export async function cancelGenerationJob(db: DB, userId: string, id: string) {
  const owned = await db.get(
    "SELECT input FROM generation_jobs WHERE id=? AND user_id=?",
    [id, userId],
  );
  if (!owned) throw new HttpError(404, "Задание не найдено.");
  const intakeId = json(owned.input).intakeId;
  if (intakeId)
    await db.run(
      "UPDATE course_intakes SET state='ready' WHERE id=? AND user_id=? AND state LIKE 'generating:%'",
      [intakeId, userId],
    );
  await db.run(
    "UPDATE generation_jobs SET status='cancelled',lease_token=NULL,lease_until=0,updated_at=? WHERE id=? AND user_id=? AND status!='completed'",
    [Date.now(), id, userId],
  );
  return generationJobView(db, userId, id);
}
