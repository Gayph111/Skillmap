import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { json, type DB } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { recordTrace } from "./system-traces";
import { updateBKT, bktParameters } from "./bkt";
import {
  registrySchema,
  registryRepairSchema,
  consistencyReviewSchema,
  consistencyBundleSchema,
  type CourseConcept,
  type ConsistencyBundle,
  type ConsistencyReview,
} from "./lce-contracts";
import { generationBudget } from "./generation-budget";
import { expressionValue } from "./artifact-runtime";
import type { DomainMap } from "./curriculum-contracts";
export const lceHash = (s: unknown) =>
  createHash("sha256")
    .update(typeof s === "string" ? s : JSON.stringify(s))
    .digest("hex");
const norm = (s: string) =>
  s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const included = (source: string, quote: string) =>
  !!quote.trim() && norm(source).includes(norm(quote));
const explained = new Set([
  "EXPLAINED",
  "PRACTICED",
  "ASSESSED",
  "MASTERED",
  "NEEDS_REVIEW",
]);
type RegistryNode = Pick<
  CourseConcept,
  "id" | "firstLessonId" | "prerequisites" | "related"
>;
export function registryErrors(concepts: RegistryNode[], lessons: Row[]) {
  const issues: string[] = [],
    map = new Map(concepts.map((c) => [c.id, c])),
    positions = new Map(lessons.map((l) => [l.id, l.position]));
  if (map.size !== concepts.length)
    issues.push("Повтор идентификатора понятия.");
  for (const c of concepts) {
    if (!positions.has(c.firstLessonId))
      issues.push(`У ${c.id} отсутствует урок первого объяснения.`);
    for (const id of [...c.prerequisites, ...c.related])
      if (!map.has(id) || id === c.id)
        issues.push(`Неизвестная или собственная зависимость ${c.id}: ${id}.`);
    for (const id of c.prerequisites)
      if (
        map.has(id) &&
        positions.get(map.get(id)!.firstLessonId)! >
          positions.get(c.firstLessonId)!
      )
        issues.push(`Понятие ${c.id} требует будущего понятия ${id}.`);
  }
  const active = new Set<string>(),
    done = new Set<string>();
  function visit(id: string) {
    if (active.has(id)) {
      issues.push("Цикл предварительных знаний: " + id);
      return;
    }
    if (done.has(id)) return;
    active.add(id);
    for (const pre of map.get(id)?.prerequisites || [])
      if (map.has(pre)) visit(pre);
    active.delete(id);
    done.add(id);
  }
  for (const id of map.keys()) visit(id);
  return [...new Set(issues)];
}
export function plannedConcepts<
  T extends { id: string; prerequisites: string[]; related: string[] },
>(concepts: T[], lessons: { id: string; concepts: string[] }[]) {
  const firstLessons = new Map<string, string>();
  for (const lesson of lessons)
    for (const id of lesson.concepts)
      if (!firstLessons.has(id)) firstLessons.set(id, lesson.id);
  return concepts
    .filter((c) => firstLessons.has(c.id))
    .map((c) => {
      if (c.prerequisites.some((id) => !firstLessons.has(id)))
        throw new HttpError(
          422,
          "В программе отсутствует урок обязательного предварительного понятия: " +
            c.id,
        );
      return {
        ...c,
        related: c.related.filter((id) => id !== c.id && firstLessons.has(id)),
        firstLessonId: firstLessons.get(c.id)!,
      };
    });
}
export async function conceptsFor(db: DB, courseId: string) {
  return (
    await db.all(
      "SELECT * FROM course_concepts WHERE course_id=? ORDER BY created_at,id",
      [courseId],
    )
  ).map((c): CourseConcept => ({
    id: c.id,
    title: c.title,
    aliases: json(c.aliases, []),
    definition: c.definition,
    simpleExplanation: c.simple_explanation,
    example: c.example,
    prerequisites: json(c.prerequisites, []),
    related: json(c.related, []),
    firstLessonId: c.first_lesson_id,
    criteria: json(c.criteria, []),
    difficulty: c.difficulty,
  }));
}
export async function saveConcepts(
  db: DB,
  courseId: string,
  concepts: CourseConcept[],
) {
  const supplied = new Set(concepts.map((concept) => concept.id));
  const existing = (await conceptsFor(db, courseId)).filter((concept) => !supplied.has(concept.id));
  const lessons = await db.all(
      "SELECT id,position FROM lessons WHERE course_id=?",
      [courseId],
    ),
    errors = registryErrors([...existing, ...concepts], lessons);
  if (errors.length) throw new HttpError(422, errors.slice(0, 5).join(" "));
  for (const c of concepts)
    await db.run(
      "INSERT INTO course_concepts(course_id,id,title,aliases,definition,simple_explanation,example,prerequisites,related,first_lesson_id,criteria,difficulty,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(course_id,id) DO NOTHING",
      [
        courseId,
        c.id,
        c.title,
        JSON.stringify(c.aliases),
        c.definition,
        c.simpleExplanation,
        c.example,
        JSON.stringify(c.prerequisites),
        JSON.stringify(c.related),
        c.firstLessonId,
        JSON.stringify(c.criteria),
        c.difficulty,
        Date.now(),
      ],
    );
}
async function ai(
  role: "concept_registry" | "concept_registry_repair" | "consistency_review" | "consistency_repair",
  input: Row,
  schema: z.ZodType,
) {
  const { aiWithFallback } = await import("./ai");
  return JSON.parse(
    (
      await aiWithFallback(
        role,
        { ...input, schema: z.toJSONSchema(schema) },
        true,
        schema,
      )
    ).content,
  );
}
async function recordCheck(
  db: DB,
  userId: string,
  lesson: Row | null,
  kind: string,
  target: string,
  sourceHash: string,
  report: unknown,
  candidate: unknown,
  status: string,
  started: number,
  jobId?: string,
  checkId?: string,
) {
  const id = checkId || randomUUID();
  if (checkId)
    await db.run(
      "UPDATE lce_checks SET status=?,report=?,candidate=?,duration_ms=?,created_at=? WHERE id=?",
      [
        status,
        JSON.stringify(report),
        JSON.stringify(candidate),
        Date.now() - started,
        Date.now(),
        id,
      ],
    );
  else
    await db.run(
      "INSERT INTO lce_checks(id,user_id,course_id,lesson_id,job_id,target_id,kind,source_hash,status,report,candidate,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        lesson?.course_id || null,
        lesson?.id || null,
        jobId || null,
        target,
        kind,
        sourceHash,
        status,
        JSON.stringify(report),
        JSON.stringify(candidate),
        Date.now() - started,
        Date.now(),
      ],
    );
  await recordTrace(
    db,
    "Learning Consistency Engine",
    kind,
    status,
    { target },
    { violations: (report as any)?.violations?.length || 0 },
    Date.now() - started,
  );
  return id;
}
export const registryFailure =
  "Реестр понятий не прошёл проверку определений и зависимостей. Этап сохранён для повторной подготовки.";
export const registryContinuing =
  "Уточняем определения и примеры в сохранённой части реестра…";
export class RegistryReviewError extends HttpError {
  constructor() {
    super(422, registryFailure);
  }
}
export class RegistryDraftReady extends HttpError {
  constructor() {
    super(425, "Черновик части реестра сохранён. Начинаем проверку определений…");
  }
}
type RegistryReport = Partial<ConsistencyReview> & { structuralErrors?: string[] };
function registryFeedback(report: RegistryReport) {
  return {
    structuralErrors: report.structuralErrors || [],
    violations: report.violations || [],
    missingReason:
      report.approved === false && !report.violations?.length && !report.structuralErrors?.length
        ? "The reviewer did not identify a specific violation. Recheck each definition and worked example against its assigned lesson."
        : undefined,
  };
}
async function repairRegistryDraft(
  input: Row,
  draft: unknown,
  feedback: ReturnType<typeof registryFeedback>,
  requestTimeoutMs: number,
) {
  if (feedback.structuralErrors.length || !feedback.violations.length) return;
  const parsed = registrySchema.safeParse(draft);
  if (!parsed.success) return;
  const { concepts } = parsed.data;
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  const titleKey = (value: string) => norm(value).replace(/\.$/, "");
  const titleIds = new Map<string, string | null>();
  for (const concept of concepts) {
    const key = titleKey(concept.title);
    titleIds.set(key, titleIds.has(key) ? null : concept.id);
  }
  const findings = new Map<string, ConsistencyReview["violations"]>();
  for (const issue of feedback.violations) {
    const ids = new Set(
      [...issue.conceptIds, issue.target].flatMap((target) => {
        const id = byId.has(target) ? target : titleIds.get(titleKey(target));
        return id ? [id] : [];
      }),
    );
    if (!ids.size) return;
    for (const id of ids) {
      const current = findings.get(id) || [];
      current.push(issue);
      findings.set(id, current);
    }
  }
  const items = Array.from(findings, ([id, issues]) => ({
    concept: byId.get(id)!,
    issues,
    exampleOnly: issues.every((issue) =>
      issue.code === "missing_example" || /(?:^|\.)example$/i.test(issue.target),
    ),
  }));
  const lessonIds = new Set([
    ...items.map(({ concept }) => concept.firstLessonId),
    ...feedback.violations.flatMap((issue) => issue.detail.match(/[a-z][a-z0-9_-]*/gi) || []),
  ]);
  const dependencyIds = new Set(items.flatMap(({ concept }) => concept.prerequisites));
  const existing: { id: string }[] = input.existingConcepts || [];
  const lessons: Row[] = input.lessons || input.allLessons || [];
  const patch = registryRepairSchema.parse(
    await ai(
      "concept_registry_repair",
      {
        course: input.course,
        items,
        lessons: lessons.filter((l) => lessonIds.has(l.id)),
        prerequisites: [...concepts, ...existing].filter((c) => dependencyIds.has(c.id)),
        requestTimeoutMs,
      },
      registryRepairSchema,
    ),
  );
  const patches = new Map(patch.concepts.map((concept) => [concept.id, concept]));
  if (
    patch.concepts.length !== items.length ||
    items.some(({ concept }) => !patches.has(concept.id))
  )
    throw new HttpError(
      422,
      "Исправление должно вернуть ровно те понятия, которые указаны в замечаниях.",
    );
  const exampleOnly = new Set(items.filter((item) => item.exampleOnly).map((item) => item.concept.id));
  return {
    concepts: concepts.map((concept) => {
      const update = patches.get(concept.id);
      if (!update) return concept;
      const example = update.example ?? concept.example;
      if (exampleOnly.has(concept.id)) return { ...concept, example };
      return {
        ...concept,
        example,
        definition: update.definition ?? concept.definition,
        simpleExplanation: update.simpleExplanation ?? concept.simpleExplanation,
      };
    }),
  };
}
export async function registryIssuesForJob(db: DB, userId: string, jobId: string) {
  const last = await db.get(
    "SELECT report,candidate FROM lce_checks WHERE user_id=? AND job_id=? AND kind='registry' AND status='rejected' ORDER BY created_at DESC LIMIT 1",
    [userId, jobId],
  );
  if (!last) return [];
  const report: RegistryReport = json(last.report);
  const titles = new Map<string, string>(
    (json(last.candidate).concepts || []).map((c: CourseConcept) => [c.id, c.title]),
  );
  const issues = [
    ...(report.structuralErrors || []).map((message) => ({ message })),
    ...(report.violations || []).map((v) => ({
      target: v.conceptIds.length
        ? v.conceptIds.map((id) => titles.get(id) || id).join(", ")
        : titles.get(v.target) || v.target,
      message: v.detail,
    })),
  ];
  return issues.length
    ? issues
    : [{ message: "Проверка отклонила эту часть без указания конкретного понятия." }];
}
export async function buildRegistry(
  db: DB,
  userId: string,
  input: Row,
  jobId?: string,
  onReview?: () => void,
) {
  const remaining = generationBudget(),
    started = Date.now();
  const target = jobId || input.course?.id || "registry",
    sourceHash = lceHash(input);
  const saved = await db.get(
    "SELECT id,candidate,report,status FROM lce_checks WHERE target_id=? AND kind='registry' AND source_hash=? AND status IN ('candidate','rejected','passed','repaired') ORDER BY created_at DESC LIMIT 1",
    [target, sourceHash],
  );
  let candidate: unknown = saved ? json(saved.candidate) : null;
  if (saved?.status === "passed" || saved?.status === "repaired")
    return registrySchema.parse(candidate).concepts;
  const selected = input.selectedConcepts as RegistryNode[] | undefined;
  const planned = new Map(selected?.map((c) => [c.id, c]));
  const existing = (input.existingConcepts || []) as RegistryNode[];
  let feedback = registryFeedback(json(saved?.report));
  const passes = jobId ? 1 : 2;
  for (let pass = 0; pass < passes; pass++) {
    const resume = pass === 0 && saved?.status === "candidate";
    const repairing = candidate !== null && !resume;
    const repaired = repairing
      ? await repairRegistryDraft(input, candidate, feedback, remaining(180000))
      : undefined;
    const output = registrySchema.parse(
      resume
        ? candidate
        : repaired ?? await ai(
            "concept_registry",
            {
              ...input,
              feedback,
              previousCandidate: candidate,
              requestTimeoutMs: remaining(180000),
            },
            registrySchema,
          ),
    );
    if (selected) {
      output.concepts = output.concepts.map((concept) => {
        const node = planned.get(concept.id);
        return node
          ? {
              ...concept,
              prerequisites: node.prerequisites,
              related: node.related,
              firstLessonId: node.firstLessonId,
            }
          : concept;
      });
    } else {
      const existingIds = new Set(existing.map((c) => c.id));
      output.concepts = output.concepts.filter((c) => !existingIds.has(c.id));
    }
    candidate = output;
    const checkId = resume
      ? saved.id
      : await recordCheck(
          db,
          userId,
          null,
          "registry",
          target,
          sourceHash,
          { stage: "awaiting_review" },
          output,
          "candidate",
          started,
          jobId,
        );
    if (jobId && !resume) throw new RegistryDraftReady();
    const lessons = (input.allLessons || input.lessons) as Row[];
    const errors = registryErrors(
      [...existing, ...output.concepts],
      lessons,
    );
    if (selected) {
      if (
        selected.length !== output.concepts.length ||
        output.concepts.some((c) => !planned.has(c.id))
      )
        errors.push(
          "Реестр должен сохранить все идентификаторы текущей части карты.",
        );
    }
    onReview?.();
    const judgment = consistencyReviewSchema.parse(
      await ai(
        "consistency_review",
        {
          kind: "registry",
          registry: output,
          existingConcepts: existing.filter((c) => "definition" in c),
          plannedConcepts: existing.filter((c) => !("definition" in c)),
          lessonPlan: lessons,
          domain: input.domain,
          requestTimeoutMs: remaining(jobId ? 120000 : 45000),
        },
        consistencyReviewSchema,
      ),
    );
    const report = { ...judgment, structuralErrors: errors };
    feedback = registryFeedback(report);
    const approved =
      errors.length === 0 &&
      judgment.approved &&
      judgment.violations.length === 0;
    await recordCheck(
      db,
      userId,
      null,
      "registry",
      target,
      sourceHash,
      report,
      output,
      approved ? (repairing ? "repaired" : "passed") : "rejected",
      started,
      jobId,
      checkId,
    );
    if (approved) return output.concepts;
  }
  if (!jobId) {
    const rejected = await db.get(
      "SELECT COUNT(*) AS n FROM lce_checks WHERE target_id=? AND kind='registry' AND source_hash=? AND status='rejected'",
      [target, sourceHash],
    );
    if (Number(rejected?.n || 0) < 6)
      throw new HttpError(
        425,
        "Проверка запросила уточнение примеров и зависимостей. Сохранённую часть исправляем автоматически…",
      );
  }
  throw new RegistryReviewError();
}
const registries = new Map<string, Promise<void>>();
export async function ensureCourseConcepts(
  db: DB,
  userId: string,
  courseId: string,
  maxNewParts = process.env.AI_PROVIDER === "demo" ? Infinity : 1,
) {
  const concepts = await conceptsFor(db, courseId);
  if (concepts.length) return concepts;
  let work = registries.get(courseId);
  if (!work) {
    work = (async () => {
      const course = await db.get(
        "SELECT id,title,goal FROM courses WHERE id=?",
        [courseId],
      );
      const lessons = await db.all(
        "SELECT l.id,l.title,l.position,l.content,p.blueprint FROM lessons l LEFT JOIN lesson_plans p ON p.lesson_id=l.id WHERE l.course_id=? ORDER BY l.position",
        [courseId],
      );
      if (!lessons.length)
        throw new HttpError(409, "Сначала подготовьте программу курса.");
      const version = await db.get(
          "SELECT blueprint FROM curriculum_versions WHERE course_id=? ORDER BY version DESC LIMIT 1",
          [courseId],
        ),
        domain = json(version?.blueprint).domain as DomainMap | undefined;
      const selectedConcepts = domain?.concepts
        ? plannedConcepts(
            domain.concepts,
            lessons.map((l) => ({
              id: l.id,
              concepts: json(l.blueprint).concepts || [],
            })),
          )
        : undefined;
      if (!selectedConcepts && !lessons.some((l) => l.content.trim()))
        throw new HttpError(
          409,
          "У программы пока нет карты понятий и материала.",
        );
      const sourceLessons = lessons.map((l) => ({
        ...l,
        concepts: json(l.blueprint).concepts,
        objective: json(l.blueprint).objective,
        content: l.content.slice(0, 7000),
      }));
      const metadata = lessons.map((l) => ({
        id: l.id,
        title: l.title,
        position: l.position,
        concepts: json(l.blueprint).concepts,
        objective: json(l.blueprint).objective,
      }));
      const size = selectedConcepts ? 8 : 2;
      const count = Math.ceil(
        (selectedConcepts?.length || lessons.length) / size,
      );
      const result: CourseConcept[] = [];
      let generated = 0;
      for (let part = 0; part < count; part++) {
        const selected = selectedConcepts?.slice(
          part * size,
          (part + 1) * size,
        );
        const scopedLessons = selected
          ? sourceLessons
          : sourceLessons.slice(part * size, (part + 1) * size);
        const input = {
          course,
          domain: selected ? domain : undefined,
          selectedConcepts: selected,
          existingConcepts: [
            ...result,
            ...(selectedConcepts || []).filter(
              (c) =>
                !result.some((r) => r.id === c.id) &&
                !selected?.some((r: Row) => r.id === c.id),
            ),
          ],
          lessons: scopedLessons,
          allLessons: metadata,
          instruction:
            "Extract ONLY the concepts introduced in the supplied lesson content/current selectedConcepts. Reuse earlier concept IDs from existingConcepts without returning duplicates. Define newly needed terms simply with a worked example. Other lesson metadata is for placement only. Do not invent future content. Return only this part of the registry.",
        };
        const cached = await db.get(
          "SELECT candidate FROM lce_checks WHERE target_id=? AND kind='registry' AND source_hash=? AND status IN ('passed','repaired') ORDER BY created_at DESC LIMIT 1",
          [courseId, lceHash(input)],
        );
        if (cached) {
          result.push(...registrySchema.parse(json(cached.candidate)).concepts);
          continue;
        }
        if (generated >= maxNewParts)
          throw new HttpError(
            425,
            `Подготавливаем словарь курса: ${part} из ${count} частей проверено. Продолжаем автоматически…`,
          );
        const next = await buildRegistry(db, userId, input);
        result.push(...next);
        generated++;
      }
      const errors = registryErrors(result, lessons);
      if (!result.length) errors.push("Не выделены учебные понятия курса.");
      if (errors.length)
        throw new HttpError(
          422,
          "Реестр требует исправления зависимостей: " + errors.join(" "),
        );
      await db.tx((tx) => saveConcepts(tx, courseId, result));
      if (generated && process.env.AI_PROVIDER !== "demo")
        throw new HttpError(
          425,
          "Словарь курса проверен. Продолжаем подготовку урока…",
        );
    })();
    registries.set(courseId, work);
    work.finally(() => registries.delete(courseId)).catch(() => {});
  }
  await work;
  return conceptsFor(db, courseId);
}
export async function knowledgeContext(
  db: DB,
  userId: string,
  lesson: Row,
  concepts?: CourseConcept[],
) {
  const registry =
    concepts || (await ensureCourseConcepts(db, userId, lesson.course_id));
  const lessons = await db.all(
    "SELECT id,title,position,content FROM lessons WHERE course_id=? ORDER BY position",
    [lesson.course_id],
  );
  const states = await db.all(
    "SELECT * FROM concept_knowledge WHERE user_id=? AND course_id=?",
    [userId, lesson.course_id],
  );
  const current = Number(lesson.position),
    positions = new Map(lessons.map((l) => [l.id, Number(l.position)]));
  return {
    registry: registry.map((c) => ({
      ...c,
      state:
        states.find((s) => s.concept_id === c.id)?.state || "NOT_INTRODUCED",
      diagnosticConfirmed: !!states.find((s) => s.concept_id === c.id)
        ?.diagnostic_confirmed,
      placement:
        positions.get(c.firstLessonId)! < current
          ? "prior"
          : c.firstLessonId === lesson.id
            ? "current"
            : "future",
    })),
    priorTheory: lessons
      .filter((l) => Number(l.position) < current && l.content.trim())
      .map((l) => ({
        lessonId: l.id,
        title: l.title,
        theory: l.content.slice(0, 12000),
      })),
    currentLessonId: lesson.id,
    knowledgeStates: states.map((s) => ({
      conceptId: s.concept_id,
      state: s.state,
      probability: s.probability,
      observations: s.observations,
      diagnosticConfirmed: !!s.diagnostic_confirmed,
    })),
  };
}
export function alignmentErrors(
  report: ConsistencyReview,
  context: Awaited<ReturnType<typeof knowledgeContext>>,
  bundle: ConsistencyBundle,
) {
  const errors: string[] = [],
    map = new Map(context.registry.map((c) => [c.id, c])),
    theories = new Map(context.priorTheory.map((l) => [l.lessonId, l.theory]));
  theories.set(context.currentLessonId, bundle.theory);
  for (const usage of report.usage) {
    if (!map.has(usage.conceptId)) {
      errors.push("Неизвестное понятие " + usage.conceptId);
      continue;
    }
    if (
      usage.mode === "introduced" &&
      (!included(bundle.theory, usage.quote) ||
        !included(bundle.theory, usage.exampleQuote))
    )
      errors.push(
        "Нет определения с примером в текущей теории: " + usage.conceptId,
      );
    if (usage.mode === "introduced")
      for (const pre of map.get(usage.conceptId)!.prerequisites) {
        const prerequisite = map.get(pre);
        if (
          prerequisite &&
          prerequisite.placement !== "prior" &&
          report.usage.find((u) => u.conceptId === pre)?.mode !== "introduced"
        )
          errors.push(
            "Новое определение требует предварительного объяснения: " + pre,
          );
      }
  }
  const ids = new Set(report.assessments.map((a) => a.exerciseId));
  if (
    ids.size !== report.assessments.length ||
    bundle.exercises.some((e) => !ids.has(e.id)) ||
    report.assessments.some(
      (a) => !bundle.exercises.some((e) => e.id === a.exerciseId),
    )
  )
    errors.push("Не все задания проверены на соответствие теории.");
  for (const a of report.assessments)
    for (const id of a.requiredConcepts) {
      const concept = map.get(id),
        usage = report.usage.find((u) => u.conceptId === id);
      if (!concept) {
        errors.push("Задание требует неизвестное понятие: " + id);
        continue;
      }
      if (usage?.mode === "preview")
        errors.push("Ознакомительное упоминание нельзя проверять: " + id);
      if (concept.placement === "future" && usage?.mode !== "introduced")
        errors.push("Задание требует будущую тему: " + id);
      if (
        !a.theoryRefs.some(
          (r) =>
            r.conceptId === id &&
            included(theories.get(r.lessonId) || "", r.quote),
        )
      )
        errors.push("Нет подтверждённой ссылки на объяснение: " + id);
      if (concept.placement === "current" && usage?.mode !== "introduced")
        errors.push("Текущее понятие нужно объяснить с примером: " + id);
    }
  return [...new Set(errors)];
}
export function exerciseBundle(e: Row) {
  return {
    id: e.id,
    kind: e.kind,
    prompt: e.prompt,
    options: Array.isArray(e.options) ? e.options : json(e.options, []),
    answerJson:
      typeof e.answer === "string" ? e.answer : JSON.stringify(e.answer),
    hint: e.hint || "",
    explanation: e.explanation || "Примените правило урока.",
    rubric: Array.isArray(e.rubric) ? e.rubric : json(e.rubric, []),
    difficulty: e.difficulty ?? 0.5,
  };
}
export async function savedActiveReview(db: DB, lesson: Row, bundle: ConsistencyBundle, pack: unknown) {
  const row = await db.get(
    "SELECT id,report FROM lce_checks WHERE lesson_id=? AND source_hash=? AND kind='active' AND status='rejected' ORDER BY created_at DESC LIMIT 1",
    [lesson.id, lceHash({ bundle, extra: pack })],
  );
  if (!row) return;
  const draft = json(row.report);
  delete draft.structuralErrors;
  const parsed = consistencyReviewSchema.safeParse(draft);
  if (parsed.success && parsed.data.approved && !parsed.data.violations.length)
    return { id: row.id as string, report: parsed.data };
}

export function anchorActiveEvidence(report: ConsistencyReview, lessonId: string, theory: string) {
  if (!report.approved || report.violations.length) return;
  const passages = new Map(
    report.usage
      .filter((u) => u.mode === "introduced" && included(theory, u.quote) && included(theory, u.exampleQuote))
      .map((u) => [u.conceptId, u.quote]),
  );
  for (const a of report.assessments)
    for (const ref of a.theoryRefs) {
      // The reviewer already tied this exact question to this concept in this lesson.
      // Anchor an imprecise citation to its verified passage in the same source.
      const quote = passages.get(ref.conceptId);
      if (ref.lessonId === lessonId && quote && !included(theory, ref.quote))
        ref.quote = quote;
    }
}

function coachingReviewContext(
  context: Awaited<ReturnType<typeof knowledgeContext>>,
  bundle: ConsistencyBundle,
) {
  const source = [bundle.theory, ...bundle.exercises.flatMap((e) => [e.prompt, e.answerJson])]
    .join("\n").toLowerCase();
  const relevant = context.registry.filter((concept) =>
    concept.placement === "current" ||
    [concept.title, ...concept.aliases].some((term) =>
      term.length >= 3 && source.includes(term.toLowerCase()),
    ),
  );
  const dependencies = new Set(relevant.flatMap((concept) => concept.prerequisites));
  const registry = context.registry
    .filter((concept) => relevant.includes(concept) || dependencies.has(concept.id))
    .map(({ id, title, aliases, placement, firstLessonId, prerequisites }) =>
      ({ id, title, aliases, placement, firstLessonId, prerequisites }),
    );
  const previous = new Map(
    context.priorTheory.filter(({ lessonId }) =>
      registry.some((concept) => concept.firstLessonId === lessonId),
    ).concat(context.priorTheory.slice(-2)).map((entry) => [entry.lessonId, entry]),
  );
  const priorTheory = [...previous.values()].slice(-3).map((entry) => ({
    ...entry,
    theory: entry.theory.slice(0, 2600),
  }));
  return { currentLessonId: context.currentLessonId, registry, priorTheory };
}

export async function reviewConsistency(
  db: DB,
  userId: string,
  lesson: Row,
  bundle: ConsistencyBundle,
  kind: string,
  extra?: unknown,
  override?: CourseConcept[],
  requestTimeoutMs = 90000,
  referenceExercise?: ConsistencyBundle["exercises"][number],
  acceptExplainedConcepts = false,
  savedReview?: Awaited<ReturnType<typeof savedActiveReview>>,
) {
  const start = Date.now(),
    context = await knowledgeContext(db, userId, lesson, override);
  const active = kind === "active" ? extra as Row | undefined : undefined;
  const modelExtra = active
    ? { mission: active.mission, outcome: active.outcome, hints: active.hints }
    : extra;
  const report = savedReview?.report ?? consistencyReviewSchema.parse(
    await ai(
      "consistency_review",
      {
        kind,
        lesson: { id: lesson.id, title: lesson.title },
        ...(kind === "lesson_coaching" ? coachingReviewContext(context, bundle) : context),
        bundle,
        extra: modelExtra || null,
        referenceExercise: referenceExercise || null,
        requestTimeoutMs,
      },
      consistencyReviewSchema,
    ),
  );
  if (kind === "active" || kind === "lesson_coaching")
    anchorActiveEvidence(report, lesson.id, bundle.theory);
  const newIds = new Set(context.registry.map((c) => c.id)),
    newConcepts = report.additionalConcepts
      .filter((c) => !newIds.has(c.id))
      .map((c) => ({ ...c, firstLessonId: lesson.id }));
  const registry = [...context.registry, ...newConcepts],
    lessons = await db.all(
      "SELECT id,position FROM lessons WHERE course_id=?",
      [lesson.course_id],
    );
  const errors = registryErrors(registry, lessons);
  // Active cards may already teach a focused subskill missing from the course registry.
  // Require the independent review AND actual definition/example quotes before accepting it.
  const canIntroduce = kind === "active" || acceptExplainedConcepts;
  const activeContext = canIntroduce ? {
    ...context,
    registry: [...context.registry, ...newConcepts.map((c) => ({
      ...c, state: "NOT_INTRODUCED", diagnosticConfirmed: false, placement: "current" as const,
    }))],
  } : context;
  errors.push(...alignmentErrors(report, activeContext, bundle));
  if (canIntroduce) {
    for (const c of newConcepts)
      if (report.usage.find((u) => u.conceptId === c.id)?.mode !== "introduced")
        errors.push("Дополнительное понятие нужно объяснить с примером: " + c.title);
  } else if (newConcepts.length)
    errors.push(
      "Дополнительные понятия нужно включить в теорию и повторно проверить: " +
        newConcepts.map((c) => c.title).join(", "),
    );
  const approved =
    report.approved && !report.violations.length && !errors.length;
  const id = await recordCheck(
    db,
    userId,
    lesson,
    kind,
    kind,
    lceHash({ bundle, extra: extra || null }),
    { ...report, structuralErrors: errors },
    bundle,
    approved ? "passed" : "rejected",
    start,
    undefined,
    savedReview?.id,
  );
  return { id, approved, report, errors, context, newConcepts };
}
export async function repairAndReview(
  db: DB,
  userId: string,
  lesson: Row,
  bundle: ConsistencyBundle,
  kind = "lesson",
) {
  let candidate = bundle,
    registry: CourseConcept[] | undefined;
  const remaining = generationBudget();
  for (let pass = 0; pass < 3; pass++) {
    const result = await reviewConsistency(
      db,
      userId,
      lesson,
      candidate,
      kind,
      undefined,
      registry,
      remaining(),
    );
    if (result.approved) {
      if (registry) await saveConcepts(db, lesson.course_id, registry);
      if (pass)
        await db.run("UPDATE lce_checks SET status='repaired' WHERE id=?", [
          result.id,
        ]);
      return { ...result, bundle: candidate };
    }
    registry = [
      ...(registry || result.context.registry),
      ...result.newConcepts,
    ];
    if (pass === 2) break;
    const repaired = consistencyBundleSchema.parse(
      await ai(
        "consistency_repair",
        {
          lesson: { id: lesson.id, title: lesson.title },
          ...result.context,
          registry,
          candidate,
          violations: result.report.violations,
          structuralErrors: result.errors,
          requestTimeoutMs: remaining(),
        },
        consistencyBundleSchema,
      ),
    );
    if (
      repaired.exercises.length !== bundle.exercises.length ||
      repaired.exercises.some(
        (e) =>
          !bundle.exercises.some(
            (original) => original.id === e.id && original.kind === e.kind,
          ),
      )
    )
      throw new HttpError(
        422,
        "Исправление изменило состав заданий. Материал не опубликован.",
      );
    for (const e of repaired.exercises) {
      const answer = JSON.parse(e.answerJson);
      if (
        e.kind === "choice" &&
        (!e.options.includes(String(answer)) ||
          new Set(e.options).size !== e.options.length)
      )
        throw new HttpError(422, "Некорректный ответ исправленного задания.");
      if (
        e.kind === "number" &&
        (!e.calculation ||
          /[a-z]/i.test(e.calculation) ||
          !Number.isFinite(Number(answer)) ||
          Math.abs(expressionValue(e.calculation, 0, 0) - Number(answer)) >
            1e-6)
      )
        throw new HttpError(
          422,
          "Исправленный числовой ответ не прошёл независимый расчёт.",
        );
    }
    candidate = repaired;
  }
  throw new HttpError(
    422,
    "Материал пока не прошёл проверку последовательности. Проблемные задания не опубликованы; повторите подготовку.",
  );
}
export async function persistAlignment(
  db: DB,
  userId: string,
  lesson: Row,
  checkId: string,
  report: ConsistencyReview,
  bundle: ConsistencyBundle,
  idMap: Record<string, string> = {},
  sourceTheory = bundle.theory,
) {
  const sourceHash = lceHash(sourceTheory);
  for (const usage of report.usage) {
    if (usage.mode === "introduced")
      await db.run(
        "UPDATE course_concepts SET first_lesson_id=?,revision=revision+1 WHERE course_id=? AND id=? AND first_lesson_id IN (SELECT id FROM lessons WHERE course_id=? AND position>?)",
        [
          lesson.id,
          lesson.course_id,
          usage.conceptId,
          lesson.course_id,
          lesson.position,
        ],
      );
    await db.run(
      "INSERT INTO lesson_concepts(lesson_id,course_id,concept_id,usage,theory_quote,example_quote,source_hash) VALUES(?,?,?,?,?,?,?) ON CONFLICT(lesson_id,concept_id) DO UPDATE SET usage=excluded.usage,theory_quote=excluded.theory_quote,example_quote=excluded.example_quote,source_hash=excluded.source_hash",
      [
        lesson.id,
        lesson.course_id,
        usage.conceptId,
        usage.mode,
        usage.quote,
        usage.exampleQuote,
        sourceHash,
      ],
    );
  }
  for (const a of report.assessments) {
    const id = idMap[a.exerciseId] || a.exerciseId;
    const exercise = await db.get(
      "SELECT difficulty,user_id FROM exercises WHERE id=? AND lesson_id=?",
      [id, lesson.id],
    );
    if (!exercise) continue;
    await db.run(
      "INSERT INTO exercise_alignment(exercise_id,user_id,course_id,lesson_id,objective,concepts,theory_refs,criteria,difficulty,source_hash,check_id) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(exercise_id) DO UPDATE SET objective=excluded.objective,concepts=excluded.concepts,theory_refs=excluded.theory_refs,criteria=excluded.criteria,source_hash=excluded.source_hash,check_id=excluded.check_id",
      [
        id,
        exercise.user_id || null,
        lesson.course_id,
        lesson.id,
        a.objective,
        JSON.stringify(a.requiredConcepts),
        JSON.stringify(a.theoryRefs),
        JSON.stringify(a.criteria),
        exercise.difficulty,
        sourceHash,
        checkId,
      ],
    );
  }
}
const preparing = new Map<string, Promise<void>>();
export async function ensureLessonConsistency(
  db: DB,
  userId: string,
  lesson: Row,
) {
  if (!lesson.content?.trim()) return;
  const key = userId + ":" + lesson.id + ":" + lceHash(lesson.content);
  const done = await db.get(
    "SELECT c.id FROM lce_checks c WHERE c.lesson_id=? AND c.kind='lesson' AND c.source_hash=? AND c.status IN ('passed','repaired')",
    [lesson.id, lceHash(lesson.content)],
  );
  if (done) return;
  let work = preparing.get(key);
  if (!work) {
    work = (async () => {
      await ensureCourseConcepts(db, userId, lesson.course_id);
      const rows = await db.all(
        "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id",
        [lesson.id],
      );
      const original = {
        theory: lesson.content,
        exercises: rows.map(exerciseBundle),
      } as ConsistencyBundle;
      const checked = await repairAndReview(db, userId, lesson, original);
      const course = await db.get("SELECT provider FROM courses WHERE id=?", [
        lesson.course_id,
      ]);
      if (
        course?.provider === "experiment-snapshot" &&
        lceHash(checked.bundle) !== lceHash(original)
      ) {
        await db.run("UPDATE lce_checks SET status='rejected' WHERE id=?", [
          checked.id,
        ]);
        throw new HttpError(
          422,
          "Материал исследовательской сессии требует исправления. Зафиксированная программа не изменена; исследователь должен подготовить новую согласованную версию.",
        );
      }
      await db.tx(async (tx) => {
        await tx.run("UPDATE lessons SET content=? WHERE id=?", [
          checked.bundle.theory,
          lesson.id,
        ]);
        const idMap: Record<string, string> = {};
        for (const ex of checked.bundle.exercises) {
          const before = original.exercises.find((e) => e.id === ex.id)!;
          const changed = lceHash(before) !== lceHash(ex);
          const id = changed ? "lce-" + lceHash(ex).slice(0, 48) : ex.id;
          idMap[ex.id] = id;
          if (changed)
            await tx.run(
              "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
              [
                id,
                lesson.id,
                ex.kind,
                ex.prompt,
                JSON.stringify(ex.options),
                ex.answerJson,
                ex.hint,
                ex.explanation,
                JSON.stringify(ex.rubric),
                ex.difficulty,
              ],
            );
        }
        await persistAlignment(
          tx,
          userId,
          lesson,
          checked.id,
          checked.report,
          checked.bundle,
          idMap,
        );
        await tx.run("UPDATE lce_checks SET source_hash=? WHERE id=?", [
          lceHash(checked.bundle.theory),
          checked.id,
        ]);
      });
      lesson.content = checked.bundle.theory;
    })();
    preparing.set(key, work);
    work.finally(() => preparing.delete(key)).catch(() => {});
  }
  await work;
  const latest = await db.get("SELECT content FROM lessons WHERE id=?", [
    lesson.id,
  ]);
  if (latest) lesson.content = latest.content;
}
export async function conceptEvent(
  db: DB,
  userId: string,
  courseId: string,
  conceptId: string,
  event: string,
  sourceId: string,
  payload: Row = {},
) {
  const exists = await db.get(
    "SELECT id FROM concept_evidence WHERE user_id=? AND course_id=? AND concept_id=? AND event_type=? AND source_id=?",
    [userId, courseId, conceptId, event, sourceId],
  );
  if (exists) return;
  const concept = await db.get(
    "SELECT id FROM course_concepts WHERE course_id=? AND id=?",
    [courseId, conceptId],
  );
  if (!concept) return;
  const old = await db.get(
    "SELECT * FROM concept_knowledge WHERE user_id=? AND course_id=? AND concept_id=?",
    [userId, courseId, conceptId],
  );
  let state = old?.state || "NOT_INTRODUCED",
    probability = old?.probability ?? bktParameters().initial,
    observations = Number(old?.observations || 0),
    correct = Number(old?.independent_correct || 0),
    diagnostic = Number(old?.diagnostic_confirmed || 0);
  if (event === "introduced" && state === "NOT_INTRODUCED")
    state = "INTRODUCED";
  if (event === "explained" && ["NOT_INTRODUCED", "INTRODUCED"].includes(state))
    state = "EXPLAINED";
  if (event === "confused") state = "NEEDS_REVIEW";
  if (event === "diagnostic") {
    diagnostic = 1;
    state = "ASSESSED";
    probability = Math.max(probability, 0.65);
  }
  if (event === "attempt") {
    const success = payload.score >= 0.6,
      independent = !payload.assisted && payload.hints === 0;
    const bkt = updateBKT(probability, success, bktParameters(payload.kind));
    probability = bkt.probability;
    observations++;
    if (success && independent) correct++;
    const previousCorrect = await db.all(
      "SELECT payload FROM concept_evidence WHERE user_id=? AND course_id=? AND concept_id=? AND event_type='attempt'",
      [userId, courseId, conceptId],
    );
    const distinct = new Set(
      previousCorrect
        .map((e) => json(e.payload))
        .filter((p) => p.score >= 0.6 && !p.assisted && p.hints === 0)
        .map((p) => p.exerciseId),
    );
    if (success && independent) distinct.add(payload.exerciseId);
    state = !success
      ? "NEEDS_REVIEW"
      : correct >= 3 && distinct.size >= 2 && probability >= 0.85
        ? "MASTERED"
        : payload.control
          ? "ASSESSED"
          : "PRACTICED";
  }
  await db.run(
    "INSERT INTO concept_evidence(id,user_id,course_id,concept_id,event_type,source_id,payload,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,course_id,concept_id,event_type,source_id) DO NOTHING",
    [
      randomUUID(),
      userId,
      courseId,
      conceptId,
      event,
      sourceId,
      JSON.stringify(payload),
      Date.now(),
    ],
  );
  await db.run(
    "INSERT INTO concept_knowledge(user_id,course_id,concept_id,state,probability,observations,independent_correct,diagnostic_confirmed,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,course_id,concept_id) DO UPDATE SET state=excluded.state,probability=excluded.probability,observations=excluded.observations,independent_correct=excluded.independent_correct,diagnostic_confirmed=excluded.diagnostic_confirmed,updated_at=excluded.updated_at",
    [
      userId,
      courseId,
      conceptId,
      state,
      probability,
      observations,
      correct,
      diagnostic,
      Date.now(),
    ],
  );
}
export async function lessonConceptEvent(
  db: DB,
  userId: string,
  lesson: Row,
  stage: number,
) {
  const items = await db.all(
    "SELECT concept_id,usage FROM lesson_concepts WHERE lesson_id=? AND source_hash=?",
    [lesson.id, lceHash(lesson.content)],
  );
  for (const c of items)
    if (c.usage === "introduced")
      await conceptEvent(
        db,
        userId,
        lesson.course_id,
        c.concept_id,
        stage >= 1 ? "explained" : "introduced",
        lesson.id,
      );
}
export async function alignedExercises(db: DB, lesson: Row, rows: Row[]) {
  const allowed = await db.all(
      "SELECT exercise_id FROM exercise_alignment WHERE lesson_id=? AND source_hash=?",
      [lesson.id, lceHash(lesson.content)],
    ),
    ids = new Set(allowed.map((a) => a.exercise_id));
  return rows.filter((r) => ids.has(r.id));
}
export async function prepareExerciseGate(
  db: DB,
  userId: string,
  lesson: Row,
  exercise: Row,
) {
  let alignment = await db.get(
    "SELECT * FROM exercise_alignment WHERE exercise_id=? AND lesson_id=?",
    [exercise.id, lesson.id],
  );
  if (!alignment || alignment.source_hash !== lceHash(lesson.content)) {
    const bundle = {
      theory: lesson.content,
      exercises: [exerciseBundle(exercise)],
    } as ConsistencyBundle;
    const checked = await reviewConsistency(
      db,
      userId,
      lesson,
      bundle,
      "exercise",
    );
    if (!checked.approved)
      throw new HttpError(
        422,
        "Задание требует дополнительного объяснения или исправления. Обновите урок; ответ не оценивался.",
      );
    await persistAlignment(
      db,
      userId,
      lesson,
      checked.id,
      checked.report,
      bundle,
    );
    alignment = await db.get(
      "SELECT * FROM exercise_alignment WHERE exercise_id=?",
      [exercise.id],
    );
  }
  return requiredConceptGate(
    db,
    userId,
    lesson,
    json(alignment!.concepts, []),
    exercise.difficulty,
    {
      objective: alignment!.objective,
      theoryRefs: json(alignment!.theory_refs, []),
      criteria: json(alignment!.criteria, []),
    },
  );
}
export async function requiredConceptGate(
  db: DB,
  userId: string,
  lesson: Row,
  conceptIds: string[],
  difficulty = 0.4,
  alignment: Row = {},
) {
  const concepts = await conceptsFor(db, lesson.course_id),
    required = new Set<string>(conceptIds);
  function add(id: string) {
    for (const pre of concepts.find((c) => c.id === id)?.prerequisites || [])
      if (!required.has(pre)) {
        required.add(pre);
        add(pre);
      }
  }
  for (const id of [...required]) add(id);
  const states = await db.all(
    "SELECT * FROM concept_knowledge WHERE user_id=? AND course_id=?",
    [userId, lesson.course_id],
  );
  const missing = [...required].filter((id) => {
    const s = states.find((s) => s.concept_id === id);
    return !s?.diagnostic_confirmed && !explained.has(s?.state);
  });
  const bridges: {
    id: string;
    body: Row;
    status: string;
    conceptId: string;
  }[] = [];
  for (const id of missing) {
    const c = concepts.find((c) => c.id === id)!;
    if (!c.example.trim()) continue;
    let bridge = await db.get(
      "SELECT * FROM knowledge_bridges WHERE user_id=? AND lesson_id=? AND concept_id=? AND status='offered'",
      [userId, lesson.id, id],
    );
    if (!bridge) {
      bridge = {
        id: randomUUID(),
        body: JSON.stringify({
          title: c.title,
          explanation: c.simpleExplanation,
          definition: c.definition,
          example: c.example,
        }),
        status: "offered",
      };
      await db.run(
        "INSERT INTO knowledge_bridges(id,user_id,course_id,concept_id,lesson_id,body,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
        [
          bridge.id,
          userId,
          lesson.course_id,
          id,
          lesson.id,
          bridge.body,
          "offered",
          Date.now(),
        ],
      );
    }
    bridges.push({
      id: bridge.id,
      conceptId: id,
      status: bridge.status,
      body: json(bridge.body),
    });
  }
  const weak = states
    .filter(
      (s) =>
        required.has(s.concept_id) &&
        (s.state === "NEEDS_REVIEW" ||
          (s.observations >= 2 && s.probability < 0.35)),
    )
    .map((s) => s.concept_id);
  return {
    ready: !bridges.length,
    bridges,
    requiredConcepts: [...required],
    difficulty: Math.max(
      0.1,
      Number(difficulty) - Math.min(0.2, weak.length * 0.05),
    ),
    guidance: weak.length
      ? "Сначала разберите пример и воспользуйтесь подсказкой. Оценка предварительных навыков пока низкая; практика остаётся доступной."
      : null,
    alignment,
  };
}
export async function acknowledgeBridge(db: DB, userId: string, id: string) {
  const b = await db.get(
    "SELECT * FROM knowledge_bridges WHERE id=? AND user_id=?",
    [id, userId],
  );
  if (!b) throw new HttpError(404, "Объяснение не найдено.");
  await db.tx(async (tx) => {
    await conceptEvent(
      tx,
      userId,
      b.course_id,
      b.concept_id,
      "explained",
      b.id,
    );
    await tx.run(
      "UPDATE knowledge_bridges SET status='completed',completed_at=? WHERE id=? AND user_id=?",
      [Date.now(), id, userId],
    );
  });
  return { completed: true, lessonId: b.lesson_id };
}
export async function recordConceptAttempt(
  db: DB,
  userId: string,
  lesson: Row,
  exercise: Row,
  sourceId: string,
  payload: Row,
) {
  const alignment = await db.get(
    "SELECT concepts FROM exercise_alignment WHERE exercise_id=?",
    [exercise.id],
  );
  for (const id of json(alignment?.concepts, []))
    await conceptEvent(db, userId, lesson.course_id, id, "attempt", sourceId, {
      ...payload,
      kind: exercise.kind,
      exerciseId: exercise.id,
      control: ["control", "control_repeat"].includes(exercise.phase),
    });
}
export async function glossaryView(db: DB, userId: string, courseId: string) {
  const concepts = await conceptsFor(db, courseId),
    states = await db.all(
      "SELECT * FROM concept_knowledge WHERE user_id=? AND course_id=?",
      [userId, courseId],
    ),
    links = await db.all(
      "SELECT exercise_id,concepts,objective,theory_refs FROM exercise_alignment WHERE course_id=? AND (user_id IS NULL OR user_id=?)",
      [courseId, userId],
    );
  return {
    concepts: concepts.map((c) => ({
      ...c,
      state:
        states.find((s) => s.concept_id === c.id)?.state || "NOT_INTRODUCED",
      knowledge: states.find((s) => s.concept_id === c.id) || null,
      exercises: links
        .filter((e) => json(e.concepts, []).includes(c.id))
        .map((e) => ({
          id: e.exercise_id,
          objective: e.objective,
          theoryRefs: json(e.theory_refs, []),
        })),
    })),
    edges: concepts.flatMap((c) =>
      c.prerequisites.map((pre) => ({ from: pre, to: c.id })),
    ),
  };
}
export async function consistencyInspector(
  db: DB,
  userId: string,
  courseId?: string,
) {
  const checks = await db.all(
    "SELECT id,course_id,lesson_id,target_id,kind,status,report,duration_ms,created_at FROM lce_checks WHERE user_id=? AND (?='' OR course_id=?) ORDER BY created_at DESC LIMIT 200",
    [userId, courseId || "", courseId || ""],
  );
  const courses = await db.all(
    "SELECT DISTINCT c.id,c.title FROM courses c JOIN course_concepts r ON r.course_id=c.id WHERE c.user_id IS NULL OR c.user_id=? OR EXISTS(SELECT 1 FROM user_courses u WHERE u.course_id=c.id AND u.user_id=?)",
    [userId, userId],
  );
  if (courseId && !courses.some((c) => c.id === courseId))
    throw new HttpError(404, "Понятия этого курса недоступны.");
  const selected = courseId || courses[0]?.id;
  const bridges = await db.all(
    "SELECT id,lesson_id,concept_id,body,status,created_at FROM knowledge_bridges WHERE user_id=? AND (?='' OR course_id=?) ORDER BY created_at DESC LIMIT 100",
    [userId, courseId || "", courseId || ""],
  );
  return {
    courses,
    courseId: selected,
    registry: selected
      ? await glossaryView(db, userId, selected)
      : { concepts: [], edges: [] },
    checks: checks.map((c) => ({ ...c, report: json(c.report) })),
    bridges: bridges.map((b) => ({ ...b, body: json(b.body) })),
    metrics: {
      checks: checks.length,
      violations: checks.reduce(
        (n, c) =>
          n +
          (json(c.report).violations?.length || 0) +
          (json(c.report).structuralErrors?.length || 0),
        0,
      ),
      repaired: checks.filter((c) => c.status === "repaired").length,
      rejected: checks.filter((c) => c.status === "rejected").length,
      alignedExercises: selected
        ? Number(
            (
              await db.get(
                "SELECT COUNT(*) AS n FROM exercise_alignment WHERE course_id=? AND (user_id IS NULL OR user_id=?)",
                [selected, userId],
              )
            )?.n || 0,
          )
        : 0,
      meanDurationMs: checks.length
        ? checks.reduce((n, c) => n + c.duration_ms, 0) / checks.length
        : 0,
    },
  };
}
