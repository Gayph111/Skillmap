import { contentHash } from "./didapt-rag";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { json, type DB } from "./db";
import { hash, HttpError } from "./auth";
import {
  activeParticipant,
  allFeatures,
  noFeatures,
  requireResearcher,
  featureKeys,
} from "./experiment-policy";
import { recordTrace } from "./system-traces";
const itemSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
    skill: z.string().min(2).max(200),
    prompt: z.string().min(5).max(2000),
    kind: z.enum(["choice", "number", "text"]),
    options: z.array(z.string().max(400)).max(8),
    answer: z.union([z.string().min(1).max(1000), z.number().finite()]),
    isTransfer: z.boolean(),
  })
  .strict();
export const experimentSchema = z
  .object({
    title: z.string().trim().min(3).max(180),
    courseId: z.string().max(100),
    lessonIds: z.array(z.string().max(100)).min(1).max(30),
    features: z
      .object(
        Object.fromEntries(featureKeys.map((k) => [k, z.boolean()])) as Record<
          (typeof featureKeys)[number],
          z.ZodBoolean
        >,
      )
      .strict(),
    forms: z
      .object({
        pre: z.array(itemSchema).min(2).max(40),
        post: z.array(itemSchema).min(2).max(40),
      })
      .strict(),
    protocol: z
      .object({
        hypothesis: z.string().min(10).max(2000),
        recruitment: z.string().min(10).max(2000),
        durationMinutes: z.number().int().min(5).max(600),
        consentText: z.string().min(40).max(10000),
        retentionDays: z.number().int().min(7).max(365),
        teacherReviewed: z.literal(true),
        consentProcedureReviewed: z.literal(true),
        processorReviewed: z.literal(true),
      })
      .strict(),
  })
  .strict();
function validateForms(forms: z.infer<typeof experimentSchema>["forms"]) {
  for (const form of [forms.pre, forms.post]) {
    if (new Set(form.map((i) => i.id)).size !== form.length)
      throw new HttpError(400, "ID вопросов должны быть уникальны.");
    for (const i of form) {
      if (i.kind === "number" && !Number.isFinite(Number(i.answer)))
        throw new HttpError(400, "Числовой вопрос требует числового ключа.");
      if (
        i.kind === "choice" &&
        (i.options.length < 2 ||
          new Set(i.options).size !== i.options.length ||
          !i.options.includes(String(i.answer)))
      )
        throw new HttpError(400, "Проверьте варианты и ключ выбора.");
    }
  }
  if (forms.pre.length !== forms.post.length)
    throw new HttpError(
      400,
      "Для сопоставимости используйте одинаковое число вопросов в формах.",
    );
  const skills = (form: typeof forms.pre) =>
    form
      .map((i) => i.skill.trim().toLowerCase())
      .sort()
      .join("|");
  if (skills(forms.pre) !== skills(forms.post))
    throw new HttpError(
      400,
      "Обе формы должны проверять одинаковые навыки с одинаковым весом.",
    );
  if (
    forms.pre.some((a) =>
      forms.post.some((b) => a.prompt.trim() === b.prompt.trim()),
    )
  )
    throw new HttpError(
      400,
      "Итоговая форма должна содержать другие задачи на те же навыки.",
    );
}
async function lockExperiment(db: DB, id: string) {
  return db.get(
    "SELECT * FROM experiments WHERE id=?" +
      (process.env.DATABASE_URL?.startsWith("postgres") ? " FOR UPDATE" : ""),
    [id],
  );
}
async function ownerExperiment(db: DB, userId: string, id: string) {
  await requireResearcher(db, userId);
  const row = await db.get(
    "SELECT * FROM experiments WHERE id=? AND owner_id=?",
    [id, userId],
  );
  if (!row) throw new HttpError(404, "Эксперимент не найден.");
  return row;
}
// Freeze a separate course, not a mutable reference to the researcher's course.
async function snapshotCourse(
  db: DB,
  userId: string,
  input: z.infer<typeof experimentSchema>,
) {
  const source = await db.get(
    "SELECT * FROM courses WHERE id=? AND (user_id IS NULL OR user_id=?)",
    [input.courseId, userId],
  );
  if (!source) throw new HttpError(404, "Курс не найден.");
  const lessons = await db.all(
    "SELECT * FROM lessons WHERE course_id=? ORDER BY position",
    [source.id],
  );
  const selected = lessons.filter((l) => input.lessonIds.includes(l.id));
  if (selected.length !== input.lessonIds.length)
    throw new HttpError(400, "Не все уроки входят в курс.");
  const id = randomUUID(),
    skillMap = new Map<string, string>(),
    lessonMap = new Map<string, string>();
  await db.run(
    "INSERT INTO courses(id,user_id,title,description,category,color,icon,hours,level,goal,provider,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      id,
      userId,
      source.title + " · эксперимент",
      source.description,
      source.category,
      source.color,
      source.icon,
      Math.max(1, Math.ceil(selected.reduce((s, l) => s + l.minutes, 0) / 60)),
      source.level,
      source.goal,
      "experiment-snapshot",
      Date.now(),
    ],
  );
  const moduleId = randomUUID();
  await db.run(
    "INSERT INTO course_modules(id,course_id,title,position) VALUES(?,?,?,0)",
    [moduleId, id, "Программа эксперимента"],
  );
  for (const [index, l] of selected.entries()) {
    if (!l.content.trim())
      throw new HttpError(
        409,
        "Сначала подготовьте учебные материалы всех назначенных уроков.",
      );
    const pending = await db.get(
      "SELECT status FROM lesson_plans WHERE lesson_id=?",
      [l.id],
    );
    if (pending && pending.status !== "ready")
      throw new HttpError(409, "В курсе есть неподготовленный урок.");
    const skill = randomUUID(),
      lesson = randomUUID();
    skillMap.set(l.skill_id, skill);
    lessonMap.set(l.id, lesson);
    const s = await db.get("SELECT * FROM skills WHERE id=?", [l.skill_id]);
    await db.run(
      "INSERT INTO skills(id,course_id,user_id,title,description,position,importance) VALUES(?,?,?,?,?,?,?)",
      [skill, id, userId, s!.title, s!.description, index, s!.importance],
    );
    await db.run(
      "INSERT INTO lessons(id,course_id,module_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?,?)",
      [lesson, id, moduleId, skill, l.title, l.content, l.minutes, index],
    );
    const exercises = await db.all(
      "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL",
      [l.id],
    );
    if (!exercises.length)
      throw new HttpError(409, "Урок должен содержать проверяемую практику.");
    for (const e of exercises)
      await db.run(
        "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?)",
        [
          randomUUID(),
          lesson,
          e.kind,
          e.prompt,
          e.options,
          e.answer,
          e.hint,
          e.explanation,
          e.rubric,
          e.difficulty,
        ],
      );
    await db.run(
      "INSERT INTO approved_learning_sources(id,skill_id,lesson_id,title,content,source_hash,origin,approved_at) VALUES(?,?,?,?,?,?,?,?)",
      [
        "teacher:" + lesson,
        skill,
        lesson,
        l.title,
        l.content,
        contentHash(l.content),
        "Проверено организатором при фиксации протокола",
        Date.now(),
      ],
    );
  }
  for (const [oldSkill, newSkill] of skillMap) {
    const deps = await db.all(
      "SELECT prerequisite_id FROM skill_dependencies WHERE skill_id=?",
      [oldSkill],
    );
    for (const d of deps)
      if (skillMap.has(d.prerequisite_id))
        await db.run(
          "INSERT INTO skill_dependencies(skill_id,prerequisite_id) VALUES(?,?)",
          [newSkill, skillMap.get(d.prerequisite_id)!],
        );
  }
  return { id, lessonIds: [...lessonMap.values()], sourceId: source.id };
}
export async function createExperiment(db: DB, userId: string, raw: unknown) {
  await requireResearcher(db, userId);
  const input = experimentSchema.parse(raw);
  validateForms(input.forms);
  return db.tx(async (tx) => {
    const frozen = await snapshotCourse(tx, userId, input),
      id = randomUUID(),
      code = randomBytes(9).toString("base64url");
    const config = {
      version: "experiment-1.0",
      sourceCourseId: input.courseId,
      lessonIds: frozen.lessonIds,
      features: input.features,
      controlFeatures: noFeatures,
      assignment: "balanced-random",
      primaryOutcome:
        "mean(post%-pre%) experimental - control, percentage points",
      formHash: hash(JSON.stringify(input.forms)),
    };
    await tx.run(
      "INSERT INTO experiments(id,owner_id,course_id,title,status,configuration,assessment,protocol,join_code_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        frozen.id,
        input.title,
        "draft",
        JSON.stringify(config),
        JSON.stringify(input.forms),
        JSON.stringify({
          ...input.protocol,
          version: "consent-1.0",
          createdAt: Date.now(),
        }),
        hash(code),
        Date.now(),
      ],
    );
    await recordTrace(
      tx,
      "Experiment Mode",
      "create",
      "completed",
      { lessons: frozen.lessonIds.length },
      { frozen: true },
      0,
    );
    return { id, joinCode: code, status: "draft" };
  });
}
export async function researchExperiments(db: DB, userId: string) {
  await requireResearcher(db, userId);
  return db.all(
    "SELECT id,title,status,created_at,started_at,closed_at FROM experiments WHERE owner_id=? ORDER BY created_at DESC",
    [userId],
  );
}
export async function researcherExperiment(
  db: DB,
  userId: string,
  id: string,
): Promise<Record<string, any>> {
  const row = await ownerExperiment(db, userId, id);
  return {
    ...row,
    join_code_hash: undefined,
    configuration: json(row.configuration),
    assessment: json(row.assessment),
    protocol: json(row.protocol),
  };
}
export async function researcherAction(
  db: DB,
  userId: string,
  id: string,
  raw: unknown,
) {
  await ownerExperiment(db, userId, id);
  const a = z
    .object({ action: z.enum(["start", "close", "rotate-code"]) })
    .strict()
    .parse(raw);
  return db.tx(async (tx) => {
    const e = (await lockExperiment(tx, id))!;
    if (a.action === "rotate-code") {
      if (e.status === "closed") throw new HttpError(409, "Сессия закрыта.");
      const code = randomBytes(9).toString("base64url");
      await tx.run("UPDATE experiments SET join_code_hash=? WHERE id=?", [
        hash(code),
        id,
      ]);
      return { joinCode: code };
    }
    if (a.action === "start") {
      const flags = json(e.configuration).features;
      if (
        (flags.strategyEngine ||
          flags.generatedMinigames ||
          flags.adaptiveTasks) &&
        process.env.DIDAPT_V2_ENABLED !== "true"
      )
        throw new HttpError(
          409,
          "Эксперимент требует включённого DidApt V2 на сервере. Проверьте конфигурацию перед стартом.",
        );
      if (e.status !== "draft")
        throw new HttpError(409, "Можно запустить только черновик.");
      await tx.run(
        "UPDATE experiments SET status='running',started_at=? WHERE id=?",
        [Date.now(), id],
      );
    } else {
      if (e.status !== "running")
        throw new HttpError(409, "Сессия не запущена.");
      await tx.run(
        "UPDATE experiments SET status='closed',closed_at=? WHERE id=?",
        [Date.now(), id],
      );
    }
    return { status: a.action === "start" ? "running" : "closed" };
  });
}
export async function joinInfo(db: DB, code: string) {
  const e = await db.get(
    "SELECT title,protocol,status FROM experiments WHERE join_code_hash=?",
    [hash(code)],
  );
  if (!e || e.status !== "running")
    throw new HttpError(404, "Код не найден или сессия закрыта.");
  const p = json(e.protocol);
  return {
    title: e.title,
    consentText: p.consentText,
    version: p.version,
    retentionDays: p.retentionDays,
    durationMinutes: p.durationMinutes,
  };
}
export async function joinExperiment(db: DB, userId: string, raw: unknown) {
  const a = z
    .object({
      code: z.string().min(8).max(100),
      consent: z.literal(true),
      consentVersion: z.literal("consent-1.0"),
    })
    .strict()
    .parse(raw);
  return db.tx(async (tx) => {
    if (process.env.DATABASE_URL?.startsWith("postgres"))
      await tx.get("SELECT pg_advisory_xact_lock(hashtext(?))", [userId]);
    const found = await tx.get(
      "SELECT id FROM experiments WHERE join_code_hash=?",
      [hash(a.code)],
    );
    if (!found) throw new HttpError(404, "Код не найден.");
    const e = (await lockExperiment(tx, found.id))!;
    if (e.status !== "running")
      throw new HttpError(409, "Приём участников закрыт.");
    if (e.owner_id === userId)
      throw new HttpError(
        409,
        "Исследователь не может быть участником своей сессии.",
      );
    const old = await tx.get(
      "SELECT id FROM experiment_participants WHERE experiment_id=? AND user_id=?",
      [e.id, userId],
    );
    if (old) return { participantId: old.id };
    if (await activeParticipant(tx, userId))
      throw new HttpError(
        409,
        "Сначала завершите другую экспериментальную сессию.",
      );
    const prior = await tx.get(
      "SELECT a.id FROM exercise_attempts a JOIN lessons l ON l.skill_id=a.skill_id WHERE a.user_id=? AND l.course_id=? LIMIT 1",
      [userId, json(e.configuration).sourceCourseId],
    );
    if (prior)
      throw new HttpError(
        409,
        "Вы уже занимались по этой программе. Исследователь должен использовать другую выборку или новую сессию.",
      );
    const groups = await tx.all(
        "SELECT group_name,COUNT(*) AS n FROM experiment_participants WHERE experiment_id=? GROUP BY group_name",
        [e.id],
      ),
      n = (g: string) => Number(groups.find((r) => r.group_name === g)?.n || 0),
      total = n("control") + n("experimental");
    const group =
      n("control") === n("experimental")
        ? randomInt(2)
          ? "experimental"
          : "control"
        : n("control") < n("experimental")
          ? "control"
          : "experimental";
    const id = randomUUID(),
      alias = "P" + String(total + 1).padStart(3, "0"),
      config = {
        features:
          group === "control" ? noFeatures : json(e.configuration).features,
        version: "experiment-1.0",
        formHash: json(e.configuration).formHash,
      };
    await tx.run(
      "INSERT INTO experiment_participants(id,experiment_id,user_id,alias,group_name,stage,consent_version,configuration,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        e.id,
        userId,
        alias,
        group,
        "pre",
        a.consentVersion,
        JSON.stringify(config),
        Date.now(),
      ],
    );
    await tx.run(
      "INSERT INTO user_courses(user_id,course_id,enrolled_at) VALUES(?,?,?) ON CONFLICT(user_id,course_id) DO NOTHING",
      [userId, e.course_id, Date.now()],
    );
    return { participantId: id };
  });
}
export async function participantView(db: DB, userId: string) {
  const p = await db.get(
    "SELECT p.*,e.title,e.status AS experiment_status,e.course_id,e.assessment,e.configuration AS experiment_config FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE p.user_id=? ORDER BY p.created_at DESC LIMIT 1",
    [userId],
  );
  if (!p) return { participant: null };
  const config = json(p.experiment_config),
    lessons = await db.all(
      "SELECT l.id,l.title,lp.completed_at FROM lessons l LEFT JOIN lesson_progress lp ON lp.lesson_id=l.id AND lp.user_id=? WHERE l.course_id=? ORDER BY l.position",
      [userId, p.course_id],
    );
  const publicP = {
    id: p.id,
    alias: p.alias,
    stage: p.stage,
    title: p.title,
    courseId: p.course_id,
    status: p.experiment_status,
    features: json(p.configuration).features,
    lessons,
  };
  if (!["pre", "post"].includes(p.stage) || p.experiment_status !== "running")
    return { participant: publicP };
  const form = json(p.assessment)[p.stage],
    id = randomUUID();
  await db.run(
    "INSERT INTO experiment_assessments(id,participant_id,phase,form_hash,started_at) VALUES(?,?,?,?,?) ON CONFLICT(participant_id,phase) DO NOTHING",
    [id, p.id, p.stage, config.formHash, Date.now()],
  );
  return {
    participant: publicP,
    form: form.map(({ answer, ...i }: any) => i),
    formHash: config.formHash,
  };
}
function answerScore(item: any, value: unknown) {
  const clean = (v: unknown) =>
    String(v).trim().toLowerCase().replace(/\s+/g, " ");
  if (item.kind === "number") {
    const n = Number(String(value).replace(",", "."));
    return String(value).trim() &&
      Number.isFinite(n) &&
      Math.abs(n - Number(item.answer)) < 0.0001
      ? 1
      : 0;
  }
  return clean(value) === clean(item.answer) ? 1 : 0;
}
export async function participantAction(db: DB, userId: string, raw: unknown) {
  const base = z
    .object({
      action: z.enum(["submit", "finish-learning", "survey", "withdraw"]),
    })
    .passthrough()
    .parse(raw);
  return db.tx(async (tx) => {
    const row = await tx.get(
      "SELECT experiment_id FROM experiment_participants WHERE user_id=? ORDER BY created_at DESC LIMIT 1",
      [userId],
    );
    if (!row) throw new HttpError(404, "Вы не участвуете в эксперименте.");
    const e = (await lockExperiment(tx, row.experiment_id))!,
      p = (await tx.get(
        "SELECT * FROM experiment_participants WHERE user_id=? AND experiment_id=?",
        [userId, e.id],
      ))!;
    if (base.action === "withdraw") {
      await tx.run(
        "UPDATE experiment_participants SET stage='withdrawn' WHERE id=? AND stage<>'completed'",
        [p.id],
      );
      return { withdrawn: true };
    }
    if (e.status !== "running")
      throw new HttpError(409, "Сессия закрыта исследователем.");
    if (base.action === "submit") {
      const a = z
        .object({
          action: z.literal("submit"),
          phase: z.enum(["pre", "post"]),
          submissionId: z.string().uuid(),
          formHash: z.string().length(64),
          answers: z
            .array(
              z
                .object({
                  id: z.string().max(60),
                  value: z.union([z.string().max(2000), z.number().finite()]),
                  activeMs: z.number().int().min(0).max(3600000),
                })
                .strict(),
            )
            .min(2)
            .max(40),
        })
        .strict()
        .parse(raw);
      const assessment = await tx.get(
        "SELECT * FROM experiment_assessments WHERE participant_id=? AND phase=?",
        [p.id, a.phase],
      );
      if (!assessment) throw new HttpError(409, "Сначала откройте тест.");
      const forms = json(e.assessment),
        form = forms[a.phase],
        formHash = json(e.configuration).formHash;
      if (a.formHash !== formHash)
        throw new HttpError(409, "Версия теста изменилась.");
      if (
        a.answers.length !== form.length ||
        new Set(a.answers.map((i) => i.id)).size !== form.length ||
        a.answers.some((i) => !form.some((f: any) => f.id === i.id))
      )
        throw new HttpError(
          400,
          "Нужно ответить на каждый вопрос теста один раз.",
        );
      if (assessment.submitted_at) {
        const old = await tx.all(
          "SELECT item_id,answer FROM experiment_answers WHERE assessment_id=?",
          [assessment.id],
        );
        if (
          assessment.submission_id !== a.submissionId ||
          old.some(
            (o) =>
              JSON.stringify(
                a.answers.find((i) => i.id === o.item_id)?.value,
              ) !== o.answer,
          )
        )
          throw new HttpError(409, "Результат теста уже зафиксирован.");
        return { saved: true, duplicate: true };
      }
      if (p.stage !== a.phase)
        throw new HttpError(409, "Нарушена последовательность этапов.");
      let score = 0;
      const elapsed = Math.max(0, Date.now() - assessment.started_at),
        reported = a.answers.reduce((s, v) => s + v.activeMs, 0),
        scale = reported > elapsed ? elapsed / reported : 1;
      for (const item of form) {
        const v = a.answers.find((v) => v.id === item.id)!,
          s = answerScore(item, v.value);
        score += s;
        await tx.run(
          "INSERT INTO experiment_answers(assessment_id,item_id,answer,score,active_ms) VALUES(?,?,?,?,?)",
          [
            assessment.id,
            item.id,
            JSON.stringify(v.value),
            s,
            Math.round(v.activeMs * scale),
          ],
        );
      }
      await tx.run(
        "UPDATE experiment_assessments SET submitted_at=?,score=?,submission_id=? WHERE id=?",
        [
          Date.now(),
          (100 * score) / form.length,
          a.submissionId,
          assessment.id,
        ],
      );
      await tx.run(
        "UPDATE experiment_participants SET stage=?,learning_started_at=COALESCE(learning_started_at,?) WHERE id=?",
        [a.phase === "pre" ? "learning" : "survey", Date.now(), p.id],
      );
      await recordTrace(
        tx,
        "Assessment Engine",
        a.phase,
        "completed",
        { items: form.length },
        { score: (100 * score) / form.length, immutable: true },
        0,
        { userId, experimentId: e.id, traceId: assessment.id },
      );
      return { saved: true }; // Answers and pre-test feedback stay hidden until the entire protocol is complete.
    }
    if (base.action === "finish-learning") {
      z.object({ action: z.literal("finish-learning") })
        .strict()
        .parse(raw);
      if (p.stage !== "learning")
        throw new HttpError(409, "Обучение ещё не начато.");
      const required = json(e.configuration).lessonIds as string[];
      for (const id of required)
        if (
          !(await tx.get(
            "SELECT lesson_id FROM lesson_progress WHERE lesson_id=? AND user_id=?",
            [id, userId],
          ))
        )
          throw new HttpError(409, "Сначала завершите все назначенные уроки.");
      await tx.run(
        "UPDATE experiment_participants SET stage='post',learning_ended_at=? WHERE id=?",
        [Date.now(), p.id],
      );
      return { saved: true };
    }
    const a = z
      .object({
        action: z.literal("survey"),
        satisfaction: z.number().int().min(1).max(5),
        clarity: z.number().int().min(1).max(5),
        effort: z.number().int().min(1).max(5),
      })
      .strict()
      .parse(raw);
    if (p.stage === "completed") {
      const old = await tx.get(
        "SELECT * FROM experiment_surveys WHERE participant_id=?",
        [p.id],
      );
      if (
        old &&
        ["satisfaction", "clarity", "effort"].every(
          (k) => old[k] === (a as any)[k],
        )
      )
        return { saved: true, duplicate: true };
    }
    if (p.stage !== "survey")
      throw new HttpError(409, "Сначала завершите итоговый тест.");
    await tx.run(
      "INSERT INTO experiment_surveys(participant_id,satisfaction,clarity,effort,created_at) VALUES(?,?,?,?,?)",
      [p.id, a.satisfaction, a.clarity, a.effort, Date.now()],
    );
    await tx.run(
      "UPDATE experiment_participants SET stage='completed',completed_at=? WHERE id=?",
      [Date.now(), p.id],
    );
    return { saved: true };
  });
}
