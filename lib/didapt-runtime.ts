import { setTrace } from "./operation-context";
import { knowledgeGraph } from "./knowledge-engine";
import { featureAllowed } from "./experiment-policy";
import { recordTrace } from "./system-traces";
import { randomUUID } from "node:crypto";
import { hydrateBKT, saveBKT } from "./bkt-storage";
import { bktParameters } from "./bkt";
import type { DB } from "./db";
import { json } from "./db";
import type { Exercise, LearnerState, Row } from "./types";
import { HttpError } from "./auth";
import { initialModel, metrics, measureOutcome, updateModel } from "./didapt";
import { preferences, serverEvent, engineEnabled } from "./learning-events";
import { retrieveApproved, contentHash } from "./didapt-rag";
import {
  planAdaptation,
  validateAdaptiveSpec,
  boundValidation,
  equationOf,
  publicSpec,
  formats,
  type AdaptiveSpec,
  type AdaptationFormat,
} from "./didapt-spec";
import { aiWithFallback, aiProvider } from "./ai";
import {
  ensureLessonConsistency,
  knowledgeContext,
  reviewConsistency,
  exerciseBundle,
} from "./learning-consistency";
import { chooseStrategy, strategyContext } from "./strategy-selection";
export async function proposeAdaptation(
  db: DB,
  userId: string,
  lesson: Row,
  ex: Exercise,
  model: LearnerState,
  trigger: string,
  manual?: AdaptationFormat,
) {
  if (
    !(await preferences(db, userId)).enabled ||
    !(await featureAllowed(db, userId, "strategyEngine"))
  )
    return null;
  const last = await db.get(
    "SELECT * FROM didapt_interventions WHERE user_id=? AND skill_id=? AND engine_version=2 ORDER BY created_at DESC LIMIT 1",
    [userId, lesson.skill_id],
  );
  if (
    last &&
    ["offered", "preparing", "accepted", "practiced"].includes(last.status) &&
    !manual
  )
    return {
      id: last.id,
      status: last.status,
      type: last.action,
      reason: last.rationale,
    };
  let plan = planAdaptation(
    model,
    ex,
    last?.created_at || 0,
    Date.now(),
    manual,
  );
  if (!plan) return null;
  if (await featureAllowed(db, userId, "knowledgeGraph")) {
    const graph = await knowledgeGraph(db, userId, lesson.course_id),
      node = graph.nodes.find(
        (n) => n.id === lesson.skill_id || n.lessonIds.includes(lesson.id),
      );
    const gaps = node?.gapCandidates || [];
    if (gaps.length)
      plan = {
        ...plan,
        reason:
          plan.reason +
          " Возможные пробелы в основе: " +
          gaps.map((g) => g.title).join(", ") +
          ". Это гипотеза по наблюдениям, а не установленная причина.",
      };
  }
  await recordTrace(
    db,
    "Strategy Engine",
    "select",
    "completed",
    { skillId: lesson.skill_id, manual: !!manual },
    { format: plan.type },
    0,
  );
  const context = strategyContext(model, ex);
  if (!manual) {
    const strategy = await chooseStrategy(
      db,
      userId,
      lesson.skill_id,
      model,
      ex,
      plan.type,
    );
    plan = {
      ...plan,
      type: strategy.type,
      reason: plan.reason + " " + strategy.reason,
    };
  }
  const id = randomUUID(),
    eventId = randomUUID();
  await db.run(
    "INSERT INTO didapt_events(id,user_id,skill_id,signals,decision,created_at) VALUES(?,?,?,?,?,?)",
    [
      eventId,
      userId,
      lesson.skill_id,
      JSON.stringify({ recent: model.recent.slice(-4) }),
      JSON.stringify(plan),
      Date.now(),
    ],
  );
  await db.run(
    "INSERT INTO didapt_interventions(id,user_id,skill_id,event_id,action,problem,rationale,confidence,before_metrics,created_at,engine_version,status,lesson_id,trigger_attempt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      id,
      userId,
      lesson.skill_id,
      eventId,
      plan.type,
      "Нужно проверить применение правила самостоятельно",
      plan.reason,
      model.confidence,
      JSON.stringify({
        ...metrics(model.recent.slice(-4)),
        strategyContext: context,
        difficulty: ex.difficulty,
      }),
      Date.now(),
      2,
      "offered",
      lesson.id,
      trigger,
    ],
  );
  return { id, status: "offered", type: plan.type, reason: plan.reason };
}
export async function latestAdaptation(
  db: DB,
  userId: string,
  lessonId: string,
) {
  if (!(await preferences(db, userId)).enabled) return null;
  const ad = await db.get(
    "SELECT * FROM didapt_interventions WHERE user_id=? AND lesson_id=? AND engine_version=2 ORDER BY created_at DESC LIMIT 1",
    [userId, lessonId],
  );
  if (!ad || ["dismissed", "disabled"].includes(ad.status)) return null;
  const component = await db.get(
    "SELECT * FROM generated_learning_components WHERE user_id=? AND intervention_id=? AND active=1",
    [userId, ad.id],
  );
  const config = component ? json(component.config) : null;
  return {
    ...ad,
    type: ad.action,
    reason: ad.rationale,
    config: config ? publicSpec(config) : null,
    componentId: component?.id,
    validation: json(component?.validation),
    before: json(ad.before_metrics),
    after: json(ad.after_metrics, null),
  };
}
const generating = new Map<string, Promise<void>>();
export async function prepareAdaptation(db: DB, userId: string, id: string) {
  if (!(await preferences(db, userId)).enabled)
    throw new HttpError(409, "Персонализация выключена.");
  const ad = await db.get(
    "SELECT * FROM didapt_interventions WHERE id=? AND user_id=? AND engine_version=2",
    [id, userId],
  );
  if (!ad) throw new HttpError(404, "Адаптация не найдена.");
  setTrace(
    /^[a-f0-9-]{36}$/i.test(ad.trigger_attempt || "")
      ? ad.trigger_attempt
      : ad.id,
  );
  if (ad.status === "dismissed")
    throw new HttpError(
      409,
      "Это предложение уже отклонено. Можно выбрать другой формат.",
    );
  if (
    await db.get(
      "SELECT id FROM generated_learning_components WHERE intervention_id=? AND user_id=? AND active=1",
      [id, userId],
    )
  )
    return latestAdaptation(db, userId, ad.lesson_id);
  let work = generating.get(id);
  if (!work) {
    work = (async () => {
      const lesson = (await db.get("SELECT * FROM lessons WHERE id=?", [
        ad.lesson_id,
      ]))!;
      const attempt = await db.get(
        "SELECT e.* FROM exercises e JOIN exercise_attempts a ON a.exercise_id=e.id WHERE a.id=? AND a.user_id=?",
        [ad.trigger_attempt, userId],
      );
      await ensureLessonConsistency(db, userId, lesson);
      const learningConsistency = await knowledgeContext(db, userId, lesson);
      const original =
        attempt ||
        (await db.get(
          "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
          [lesson.id],
        ));
      if (!original) throw new HttpError(404, "Нет проверяемого задания.");
      const ex = {
        ...original,
        options: json(original.options, []),
        answer: json(original.answer),
        rubric: json(original.rubric, []),
      } as Exercise;
      const sources = await retrieveApproved(db, lesson);
      if (!sources.length) {
        await db.run(
          "UPDATE didapt_interventions SET status='unavailable' WHERE id=?",
          [id],
        );
        throw new HttpError(
          409,
          "Для этой темы нет утверждённого материала. Продолжайте обычную практику.",
        );
      }
      const validator = boundValidation(ex);
      if (!validator)
        throw new HttpError(
          409,
          "Для этого задания нужна обычная проверка наставником.",
        );
      const equation = equationOf(ex);
      const base: AdaptiveSpec = {
        schema_version: "2.0",
        component_type: ad.action as AdaptationFormat,
        skill_id: lesson.skill_id,
        learning_objective: `Применить правило: ${lesson.title}`.slice(0, 300),
        title: equation
          ? "Математический баланс"
          : "Разберём правило в действии",
        instructions: equation
          ? "Равенство сохраняется, если выполнять одинаковое действие с обеими частями. Сначала уберите свободное слагаемое, затем разделите на коэффициент при x."
          : "Разберите опоры и выполните проверку. После неё будет отдельное самостоятельное задание.",
        source_ids: sources.map((s) => s.id),
        hints: [ex.hint.slice(0, 500)],
        items: [
          { label: "Первый шаг", value: ex.hint.slice(0, 700) },
          { label: "Проверка правила", value: ex.explanation.slice(0, 700) },
        ],
        question: ex.prompt,
        options: ex.options,
        equation,
        validation: validator,
        max_duration_seconds: 180,
      };
      const key = contentHash(
        JSON.stringify({
          version: 2,
          base,
          sources: sources.map((s) => s.source_hash),
        }),
      );
      let spec = base,
        provider = "authored",
        status = "authored";
      const start = Date.now();
      const pref = await preferences(db, userId);
      const cache = pref.allowAI
        ? await db.get(
            "SELECT config FROM didapt_generation_cache WHERE cache_key=? AND created_at>?",
            [key, Date.now() - 7 * 86400000],
          )
        : null;
      if (cache) {
        try {
          spec = validateAdaptiveSpec(
            json(cache.config),
            ex,
            lesson.skill_id,
            base.source_ids,
          );
          provider = "cache";
          status = "cache";
        } catch {}
      } else if (pref.allowAI && aiProvider().name !== "demo") {
        const permit = await db.tx(async (tx) => {
          const logId = randomUUID();
          await tx.run(
            "INSERT INTO didapt_generation_log(id,user_id,skill_id,status,provider,latency_ms,created_at) VALUES(?,?,?,?,?,?,?)",
            [
              logId,
              userId,
              lesson.skill_id,
              "reserved",
              aiProvider().name,
              0,
              Date.now(),
            ],
          );
          return logId;
        });
        if (permit) {
          for (let retry = 0; retry < 2; retry++) {
            try {
              const result = await aiWithFallback(
                "adaptation",
                {
                  module: "GPT6ASTRA",
                  learningConsistency,
                  goal: base.learning_objective,
                  format: base.component_type,
                  sources: sources.map((s) => ({
                    id: s.id,
                    title: s.title,
                    content: s.content.slice(0, 5000),
                  })),
                  checkedTask: {
                    question: ex.prompt,
                    hint: ex.hint,
                    explanation: ex.explanation,
                  },
                  requirements:
                    "Return {title,instructions,items:[{label,value}],hints}. Instructional wording only, no new answers. No personal identifiers or raw learner submissions.",
                },
                true,
              );
              const body = json(result.content, null);
              if (
                !body ||
                Object.keys(body).sort().join(",") !==
                  "hints,instructions,items,title"
              )
                throw Error("Invalid JSON contract");
              spec = validateAdaptiveSpec(
                { ...base, ...body },
                ex,
                lesson.skill_id,
                base.source_ids,
              );
              provider = result.provider;
              status = "validated";
              break;
            } catch {
              status = "fallback";
              spec = base;
            }
          }
          await db.run(
            "UPDATE didapt_generation_log SET status=?,provider=?,latency_ms=? WHERE id=?",
            [status, provider, Date.now() - start, permit],
          );
          if (status === "validated")
            await db.run(
              "INSERT INTO didapt_generation_cache(cache_key,config,created_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET config=excluded.config,created_at=excluded.created_at",
              [key, JSON.stringify(spec), Date.now()],
            );
        } else status = "budget-fallback";
      }
      spec = validateAdaptiveSpec(spec, ex, lesson.skill_id, base.source_ids);
      let aligned = await reviewConsistency(
        db,
        userId,
        lesson,
        { theory: lesson.content, exercises: [exerciseBundle(original)] },
        "adaptation",
        spec,
      );
      if (!aligned.approved) {
        spec = base;
        aligned = await reviewConsistency(
          db,
          userId,
          lesson,
          { theory: lesson.content, exercises: [exerciseBundle(original)] },
          "adaptation",
          base,
        );
      }
      if (!aligned.approved)
        throw new HttpError(
          422,
          "Дополнительное объяснение не согласовано с понятиями урока. Обычная практика доступна.",
        );
      await recordTrace(
        db,
        "AI Generator",
        "adaptation",
        status,
        { provider },
        { format: spec.component_type },
        Date.now() - start,
      );
      await recordTrace(
        db,
        "Verification Engine",
        "adaptive_spec",
        "completed",
        { sources: base.source_ids.length },
        { valid: true },
        Date.now() - start,
      );
      await db.tx(async (tx) => {
        if (!(await preferences(tx, userId)).enabled) return;
        const latest = await tx.get(
          "SELECT status FROM didapt_interventions WHERE id=?",
          [id],
        );
        if (latest?.status === "dismissed") return;
        await tx.run(
          "UPDATE generated_learning_components SET active=0 WHERE intervention_id=?",
          [id],
        );
        await tx.run(
          "INSERT INTO generated_learning_components(id,user_id,intervention_id,version,config,validation,created_at) VALUES(?,?,?,?,?,?,?)",
          [
            randomUUID(),
            userId,
            id,
            1,
            JSON.stringify(spec),
            JSON.stringify({
              schema: "2.0",
              status,
              provider,
              sources: sources.map((s) => ({
                id: s.id,
                title: s.title,
                origin: s.origin,
                hash: s.source_hash,
              })),
              answer: "bound-to-checked-exercise",
            }),
            Date.now(),
          ],
        );
        await tx.run(
          "UPDATE didapt_interventions SET status='accepted' WHERE id=?",
          [id],
        );
        await recordTrace(
          tx,
          "Personal Code Layer",
          "adaptive_component",
          "completed",
          { adaptationId: id },
          { persisted: true, active: true },
          0,
        );
        await serverEvent(tx, userId, lesson, "adaptation_accepted", {
          adaptation_id: id,
        });
      });
    })();
    generating.set(id, work);
    work.finally(() => generating.delete(id)).catch(() => {});
  }
  await work;
  return latestAdaptation(db, userId, ad.lesson_id);
}
export async function dismissAdaptation(db: DB, userId: string, id: string) {
  const ad = await db.get(
    "SELECT * FROM didapt_interventions WHERE id=? AND user_id=? AND engine_version=2",
    [id, userId],
  );
  if (!ad) throw new HttpError(404, "Адаптация не найдена.");
  await db.run(
    "UPDATE didapt_interventions SET status='dismissed' WHERE id=?",
    [id],
  );
  const lesson = (await db.get("SELECT * FROM lessons WHERE id=?", [
    ad.lesson_id,
  ]))!;
  await serverEvent(db, userId, lesson, "adaptation_dismissed", {
    adaptation_id: id,
  });
  return { dismissed: true };
}
export async function createAdaptiveExercises(
  db: DB,
  userId: string,
  ad: Row,
  spec: AdaptiveSpec,
) {
  if (!(await featureAllowed(db, userId, "adaptiveTasks")))
    throw new HttpError(403, "Адаптивные задания отключены протоколом группы.");
  const lesson = (await db.get("SELECT * FROM lessons WHERE id=?", [
    ad.lesson_id,
  ]))!;
  const ids = {
    activity: `didapt-game-${ad.id}`,
    control: `didapt-control-${ad.id}`,
  };
  let control = {
    ...spec,
    equation: spec.equation,
    question: spec.question,
    validation: spec.validation,
  };
  if (spec.equation) {
    const { a, b, c } = spec.equation;
    const next = { a, b: b + 1, c: c + 1 + a * 2 };
    control = {
      ...spec,
      equation: next,
      question: `Решите самостоятельно: ${a === 1 ? "" : a}x ${next.b < 0 ? "-" : "+"} ${Math.abs(next.b)} = ${next.c}. Введите x.`,
      validation: { type: "numeric_exact", expected: (next.c - next.b) / a },
    };
  }
  for (const [phase, s] of [
    ["activity", spec],
    ["control", control],
  ] as const) {
    const kind =
      s.validation.type === "numeric_exact"
        ? "number"
        : s.validation.type === "ordered_exact"
          ? spec.component_type === "drag_and_drop_matching"
            ? "matching"
            : "ordering"
          : s.options.length
            ? "choice"
            : "text";
    await db.run(
      "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id,adaptation_id,phase) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        ids[phase],
        lesson.id,
        kind,
        s.question,
        JSON.stringify(s.options),
        JSON.stringify(s.validation.expected),
        s.hints[0],
        phase === "control"
          ? "Примените то же действие к обеим частям и проверьте подстановкой."
          : spec.instructions,
        "[]",
        Number(json(ad.before_metrics).difficulty) || 0.5,
        userId,
        ad.id,
        phase === "control" && !spec.equation ? "control_repeat" : phase,
      ],
    );
  }
  await db.run(
    "UPDATE didapt_interventions SET control_exercise_id=? WHERE id=?",
    [ids.control, ad.id],
  );
  if (!spec.equation)
    await db.run(
      "UPDATE exercises SET phase='control_repeat' WHERE id=? AND user_id=?",
      [ids.control, userId],
    );
  return ids;
}
export async function recordDelayedCheck(
  db: DB,
  userId: string,
  lesson: Row,
  question: Row,
  correct: boolean,
  requestId: string,
  answerIndex: number,
) {
  if (
    !(await preferences(db, userId)).enabled ||
    !(await featureAllowed(db, userId, "spacedRepetition"))
  )
    return;
  if (await db.get("SELECT id FROM exercise_attempts WHERE id=?", [requestId]))
    return;
  const exId = `didapt-review-${contentHash(lesson.id + question.question).slice(0, 36)}`;
  await db.run(
    "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id,phase) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    [
      exId,
      lesson.id,
      "choice",
      question.question,
      JSON.stringify(question.options),
      JSON.stringify(question.options[question.answerIndex]),
      "Вспомните правило до открытия конспекта.",
      question.explanation,
      "[]",
      0.5,
      null,
      "delayed",
    ],
  );
  const row = await db.get(
    "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
    [userId, lesson.skill_id],
  );
  const observation = {
    correct: correct ? 1 : 0,
    latency: 0,
    readTime: 0,
    hints: 0,
    assisted: true,
    attempts: 1,
    confidence: 0.5,
    difficulty: 0.5,
    errorType: correct ? "none" : "recall",
    timestamp: Date.now(),
    evidence: "delayed" as const,
  };
  // No measured timer / hint history here: conservatively count review as assisted.
  const previous = await hydrateBKT(
    db,
    userId,
    lesson.skill_id,
    json(row?.model, initialModel()),
  );
  const model = updateModel(previous, observation);
  await db.run(
    "INSERT INTO exercise_attempts(id,user_id,exercise_id,skill_id,answer,score,feedback,signals,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    [
      requestId,
      userId,
      exId,
      lesson.skill_id,
      JSON.stringify(question.options[answerIndex]),
      observation.correct,
      JSON.stringify({
        xp: 0,
        score: observation.correct,
        provider: "deterministic",
      }),
      JSON.stringify(observation),
      Date.now(),
    ],
  );
  await db.run(
    "INSERT INTO user_skills(user_id,skill_id,mastery,confidence,model) VALUES(?,?,?,?,?) ON CONFLICT(user_id,skill_id) DO UPDATE SET mastery=excluded.mastery,confidence=excluded.confidence,model=excluded.model",
    [
      userId,
      lesson.skill_id,
      model.mastery,
      model.confidence,
      JSON.stringify(model),
    ],
  );
  if (model.bkt)
    await saveBKT(
      db,
      userId,
      lesson.skill_id,
      requestId,
      previous.bkt?.probability ?? bktParameters().initial,
      model.bkt,
    );
  await serverEvent(db, userId, lesson, "delayed_review_completed", {
    attempt_id: requestId,
    activity_id: exId,
    verified_outcome: observation.correct,
    hint_count: 0,
  });
}
export async function adaptiveOutcome(
  db: DB,
  userId: string,
  lesson: Row,
  ex: Row,
  observation: Row,
  model: LearnerState,
) {
  if (!ex.adaptation_id) return null;
  const ad = await db.get(
    "SELECT * FROM didapt_interventions WHERE id=? AND user_id=?",
    [ex.adaptation_id, userId],
  );
  if (!ad || ["dismissed", "disabled"].includes(ad.status)) return null;
  if (ex.phase === "activity" && observation.correct >= 0.6) {
    await db.run(
      "UPDATE didapt_interventions SET status='practiced' WHERE id=? AND status='accepted'",
      [ad.id],
    );
    await serverEvent(db, userId, lesson, "activity_completed", {
      adaptation_id: ad.id,
      activity_id: ex.id,
      verified_outcome: observation.correct,
    });
  }
  if (
    ex.phase === "control" &&
    observation.hints === 0 &&
    observation.attempts === 1 &&
    !observation.assisted &&
    !ad.after_metrics
  ) {
    const after = metrics([observation as any]),
      before = json(ad.before_metrics);
    const component = await db.get(
      "SELECT config FROM generated_learning_components WHERE intervention_id=? AND user_id=? AND active=1",
      [ad.id, userId],
    );
    if (!json(component?.config).equation) return null;
    const benefit = measureOutcome(model, ad.action, before, after);
    if (
      before.strategyContext &&
      Math.abs(ex.difficulty - before.difficulty) <= 0.05
    )
      await db.run(
        "INSERT INTO strategy_trials(adaptation_id,user_id,skill_id,format,context_key,reward,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(adaptation_id) DO NOTHING",
        [
          ad.id,
          userId,
          lesson.skill_id,
          ad.action,
          before.strategyContext,
          Math.max(-1, Math.min(1, benefit)),
          Date.now(),
        ],
      );
    await db.run(
      "UPDATE didapt_interventions SET status='measured',after_metrics=?,outcome=? WHERE id=? AND after_metrics IS NULL",
      [
        JSON.stringify({
          ...after,
          independent: true,
          attemptId: observation.attemptId,
        }),
        benefit,
        ad.id,
      ],
    );
    return {
      before,
      after: { ...after, independent: true },
      benefit,
      interpretation:
        "Одна контрольная попытка; это не доказательство эффективности метода.",
    };
  }
  return null;
}
