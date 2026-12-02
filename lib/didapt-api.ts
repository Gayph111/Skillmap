import { activeParticipant } from "./experiment-policy";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import type { Row } from "./types";
import { json } from "./db";
import { HttpError } from "./auth";
import {
  accessibleLesson,
  requireUnlocked,
  parseExercise,
  publicExercise,
} from "./service";
import {
  preferences,
  sessionFor,
  clientEventSchema,
  writeEvent,
  cleanupTelemetry,
} from "./learning-events";
import {
  latestAdaptation,
  prepareAdaptation,
  dismissAdaptation,
  proposeAdaptation,
  createAdaptiveExercises,
} from "./didapt-runtime";
import { formats, validateAdaptiveSpec } from "./didapt-spec";
import { initialModel, updateModel } from "./didapt";
import { grade } from "./grading";
import { hydrateBKT, saveBKT } from "./bkt-storage";
import { bktParameters } from "./bkt";
import { personalUI } from "./personal-ui";
import { contentHash, retrieveApproved } from "./didapt-rag";
export async function didaptOverview(db: DB, userId: string) {
  await cleanupTelemetry(db, userId);
  const skills = await db.all(
    "SELECT s.id,s.title,s.course_id,us.model FROM user_skills us JOIN skills s ON s.id=us.skill_id WHERE us.user_id=? ORDER BY s.title",
    [userId],
  );
  const adaptations = await db.all(
    "SELECT d.id,d.action,d.status,d.rationale,d.confidence,d.trigger_attempt,d.before_metrics,d.after_metrics,d.created_at,d.lesson_id,s.title,g.version,g.validation FROM didapt_interventions d JOIN skills s ON s.id=d.skill_id LEFT JOIN generated_learning_components g ON g.intervention_id=d.id AND g.active=1 WHERE d.user_id=? AND d.engine_version=2 ORDER BY d.created_at DESC LIMIT 50",
    [userId],
  );
  for (const skill of skills) {
    const model = json(skill.model, initialModel());
    if (!model.bkt) {
      await hydrateBKT(db, userId, skill.id, model);
      skill.model = JSON.stringify(model);
      await db.run(
        "UPDATE user_skills SET model=? WHERE user_id=? AND skill_id=?",
        [skill.model, userId, skill.id],
      );
    }
  }
  const bktHistory = await db.all(
    "SELECT skill_id,prior,posterior,probability,parameters,created_at FROM bkt_history WHERE user_id=? ORDER BY created_at DESC LIMIT 300",
    [userId],
  );
  return {
    concepts: await db.all(
      "SELECT k.*,c.title,c.first_lesson_id FROM concept_knowledge k JOIN course_concepts c ON c.course_id=k.course_id AND c.id=k.concept_id WHERE k.user_id=? ORDER BY k.updated_at DESC",
      [userId],
    ),
    preferences: await preferences(db, userId),
    skills: skills.map((s) => {
      const m = json(s.model, initialModel());
      const recent = m.recent || [];
      return {
        id: s.id,
        title: s.title,
        courseId: s.course_id,
        mastery_score: m.mastery / 100,
        confidence: m.confidence,
        observations: m.observations,
        attempts: m.attempts || m.observations,
        accuracy:
          m.accuracy ??
          (recent.length
            ? recent.reduce((n: number, o: Row) => n + o.correct, 0) /
              recent.length
            : null),
        hintRate:
          m.hintRate ??
          (recent.length
            ? recent.filter((o: Row) => o.hints > 0).length / recent.length
            : null),
        errors:
          m.errorCounts ||
          recent
            .filter((o: Row) => o.correct < 0.6)
            .reduce(
              (counts: Row, o: Row) => ({
                ...counts,
                [o.errorType]: (counts[o.errorType] || 0) + 1,
              }),
              {},
            ),
        independentCorrect:
          m.independentCorrect ??
          recent.filter(
            (o: Row) =>
              o.correct >= 0.8 && !o.hints && !o.assisted && o.attempts === 1,
          ).length,
        baselineSeconds: m.baselineSeconds || null,
        formatMemory: m.formatMemory,
        delayedChecks: m.delayedChecks || 0,
        assessmentChecks: m.assessmentChecks || 0,
        bkt: m.bkt || null,
        bktHistory: bktHistory
          .filter((h) => h.skill_id === s.id)
          .map((h) => ({ ...h, parameters: json(h.parameters) }))
          .reverse(),
        status:
          m.observations < 5
            ? "Недостаточно данных"
            : "Предварительная вычисленная оценка",
      };
    }),
    adaptations: adaptations.map((a) => ({
      ...a,
      before: json(a.before_metrics),
      after: json(a.after_metrics, null),
      validation: json(a.validation),
    })),
    events: await db.all(
      "SELECT event_id,session_id,timestamp,lesson_id,skill_id,event_type,attempt_id,verified_outcome,duration_seconds,hint_count,activity_id,adaptation_id FROM learning_events WHERE user_id=? ORDER BY timestamp DESC LIMIT 300",
      [userId],
    ),
    generation: await db.all(
      "SELECT status,provider,COUNT(*) AS count FROM didapt_generation_log WHERE user_id=? GROUP BY status,provider",
      [userId],
    ),
    corrections: await db.all(
      "SELECT attempt_id,old_score,new_score,reason,created_at FROM assessment_corrections WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
      [userId],
    ),
  };
}
export async function didaptPost(
  db: DB,
  userId: string,
  path: string[],
  input: unknown,
) {
  const route = path[1];
  if (route === "authorize-source") {
    const a = z
      .object({ lessonId: z.string().max(100), confirm: z.literal(true) })
      .strict()
      .parse(input);
    if (await activeParticipant(db, userId))
      throw new HttpError(403, "Материалы эксперимента зафиксированы.");
    const l = await accessibleLesson(db, a.lessonId, userId);
    await requireUnlocked(db, l, userId);
    const c = await db.get("SELECT user_id FROM courses WHERE id=?", [
      l.course_id,
    ]);
    if (c?.user_id !== userId)
      throw new HttpError(
        403,
        "Разрешить личную адаптацию может только владелец курса.",
      );
    const hash = contentHash(l.content);
    await db.run(
      "INSERT INTO approved_learning_sources(id,skill_id,lesson_id,title,content,source_hash,origin,approved_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        `personal:${l.id}:${hash}`,
        l.skill_id,
        l.id,
        l.title,
        l.content,
        hash,
        "Разрешено владельцем для личной адаптации. Предметная экспертиза не подтверждена.",
        Date.now(),
      ],
    );
    return { authorized: true };
  }
  if (route === "preferences") {
    const a = z
      .object({
        enabled: z.boolean(),
        allowAI: z.boolean(),
        retentionDays: z.union([z.literal(30), z.literal(90)]),
        consent: z.boolean(),
      })
      .strict()
      .parse(input);
    if (a.enabled && !a.consent)
      throw new HttpError(
        400,
        "Сначала ознакомьтесь с описанием учебных данных.",
      );
    await db.run(
      "INSERT INTO didapt_preferences(user_id,enabled,allow_ai,retention_days,consent_version,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,allow_ai=excluded.allow_ai,retention_days=excluded.retention_days,consent_version=excluded.consent_version,updated_at=excluded.updated_at",
      [
        userId,
        a.enabled ? 1 : 0,
        a.allowAI ? 1 : 0,
        a.retentionDays,
        a.consent ? "2026-11-v1" : null,
        Date.now(),
      ],
    );
    if (!a.enabled)
      await db.run(
        "UPDATE didapt_interventions SET status='disabled' WHERE user_id=? AND engine_version=2 AND status IN ('offered','accepted','practiced')",
        [userId],
      );
    return preferences(db, userId);
  }
  if (route === "erase") {
    z.object({ confirm: z.literal(true) })
      .strict()
      .parse(input);
    await db.tx(async (tx) => {
      for (const table of [
        "learning_events",
        "bkt_history",
        "didapt_sessions",
        "didapt_generation_log",
        "assessment_corrections",
        "didapt_interventions",
        "didapt_events",
        "user_skills",
        "review_schedules",
      ])
        await tx.run(`DELETE FROM ${table} WHERE user_id=?`, [userId]);
      await tx.run(
        "DELETE FROM exercises WHERE user_id=? AND adaptation_id IS NOT NULL",
        [userId],
      );
      await tx.run("DELETE FROM didapt_preferences WHERE user_id=?", [userId]);
      await tx.run(
        "INSERT INTO didapt_preferences(user_id,enabled,allow_ai,retention_days,consent_version,updated_at,reset_after) VALUES(?,?,?,?,?,?,?)",
        [userId, 0, 0, 90, null, Date.now(), Date.now()],
      );
    });
    return {
      erased: true,
      retained:
        "Курсы, заметки и завершённые уроки сохранены. Адаптивный профиль выключен и сброшен; основные учебные попытки остаются в истории курса.",
    };
  }
  if (route === "session") {
    const a = z
      .object({ lessonId: z.string().max(100) })
      .strict()
      .parse(input);
    const l = await accessibleLesson(db, a.lessonId, userId);
    await requireUnlocked(db, l, userId);
    const pref = await preferences(db, userId);
    if (!pref.enabled && !(await activeParticipant(db, userId)))
      return { enabled: false };
    if (
      (await personalUI(db, userId)).config.interactivePreferred &&
      !(await db.get(
        "SELECT id FROM didapt_interventions WHERE user_id=? AND lesson_id=? AND engine_version=2",
        [userId, l.id],
      ))
    ) {
      const raw = await db.get(
        "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
        [l.id],
      );
      if (raw)
        await db.tx((tx) =>
          proposeAdaptation(
            tx,
            userId,
            l,
            parseExercise(raw),
            json(null, initialModel()),
            "explicit-interactive-preference",
            "interactive_diagram",
          ),
        );
    }
    const sources = await retrieveApproved(db, l),
      owner = await db.get("SELECT user_id FROM courses WHERE id=?", [
        l.course_id,
      ]);
    return db.tx(async (tx) => ({
      enabled: true,
      sourceAvailable: sources.length > 0,
      canAuthorizeSource:
        owner?.user_id === userId && !(await activeParticipant(tx, userId)),
      sessionId: await sessionFor(tx, userId, l.id),
      adaptation: await latestAdaptation(tx, userId, l.id),
    }));
  }
  if (route === "events") {
    const a = clientEventSchema.parse(input);
    const session = await db.get(
      "SELECT lesson_id FROM didapt_sessions WHERE id=? AND user_id=?",
      [a.session_id, userId],
    );
    if (!session) throw new HttpError(404, "Учебная сессия не найдена.");
    const l = await accessibleLesson(db, session.lesson_id, userId);
    await requireUnlocked(db, l, userId);
    if (
      ["task_shown", "hint_requested"].includes(a.event_type) &&
      !a.activity_id
    )
      throw new HttpError(400, "Нужно указать задание.");
    if (a.event_type.startsWith("adaptation_") && !a.adaptation_id)
      throw new HttpError(400, "Нужно указать адаптацию.");
    return db.tx((tx) => writeEvent(tx, userId, l, a));
  }
  if (route === "manual") {
    const a = z
      .object({ lessonId: z.string().max(100), format: z.enum(formats) })
      .strict()
      .parse(input);
    const l = await accessibleLesson(db, a.lessonId, userId);
    await requireUnlocked(db, l, userId);
    const raw = await db.get(
      "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
      [l.id],
    );
    if (!raw) throw new HttpError(404, "Нет задания.");
    const m = await db.get(
      "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
      [userId, l.skill_id],
    );
    const trigger = await db.get(
      "SELECT id FROM exercise_attempts WHERE user_id=? AND skill_id=? ORDER BY created_at DESC LIMIT 1",
      [userId, l.skill_id],
    );
    const result = await db.tx((tx) =>
      proposeAdaptation(
        tx,
        userId,
        l,
        parseExercise(raw),
        json(m?.model, initialModel()),
        trigger?.id || "manual",
        a.format,
      ),
    );
    if (!result)
      throw new HttpError(
        409,
        "Этот формат пока не подходит проверяемому заданию или персонализация выключена.",
      );
    return result;
  }
  if (route === "rescore") {
    const a = z.object({ attemptId: z.string().uuid() }).strict().parse(input);
    const attempt = await db.get(
      "SELECT a.*,e.lesson_id FROM exercise_attempts a JOIN exercises e ON e.id=a.exercise_id WHERE a.id=? AND a.user_id=?",
      [a.attemptId, userId],
    );
    if (!attempt) throw new HttpError(404, "Попытка не найдена.");
    const raw = (await db.get("SELECT * FROM exercises WHERE id=?", [
      attempt.exercise_id,
    ]))!;
    if (["explain", "project", "open", "problem"].includes(raw.kind))
      throw new HttpError(
        409,
        "Для открытого ответа нужен разбор наставника; автоматическая корректировка доступна проверяемым ответам.",
      );
    const result = await grade(parseExercise(raw), json(attempt.answer));
    return db.tx(async (tx) => {
      const current = (await tx.get(
        "SELECT * FROM exercise_attempts WHERE id=?",
        [a.attemptId],
      ))!;
      if (current.score !== result.score) {
        await tx.run(
          "INSERT INTO assessment_corrections(id,user_id,attempt_id,old_score,new_score,reason,created_at) VALUES(?,?,?,?,?,?,?)",
          [
            randomUUID(),
            userId,
            current.id,
            current.score,
            result.score,
            "Повторная проверка текущим детерминированным правилом",
            Date.now(),
          ],
        );
        const signals = {
          ...json(current.signals),
          correct: result.score,
          errorType: result.errorType,
        };
        await tx.run(
          "UPDATE exercise_attempts SET score=?,signals=?,feedback=? WHERE id=?",
          [
            result.score,
            JSON.stringify(signals),
            JSON.stringify({
              ...json(current.feedback),
              ...result,
              xp: 0,
              corrected: true,
            }),
            current.id,
          ],
        );
        await tx.run(
          "UPDATE learning_events SET verified_outcome=? WHERE user_id=? AND attempt_id=?",
          [result.score, userId, current.id],
        );
        const reset = await tx.get(
          "SELECT reset_after FROM didapt_preferences WHERE user_id=?",
          [userId],
        );
        const all = await tx.all(
          "SELECT id,signals,created_at FROM exercise_attempts WHERE user_id=? AND skill_id=? AND created_at>=? ORDER BY created_at,id",
          [userId, current.skill_id, reset?.reset_after || 0],
        );
        const previous = await tx.get(
          "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
          [userId, current.skill_id],
        );
        let model = initialModel();
        await tx.run("DELETE FROM bkt_history WHERE user_id=? AND skill_id=?", [
          userId,
          current.skill_id,
        ]);
        for (const row of all) {
          const prior = model.bkt?.probability ?? bktParameters().initial;
          model = updateModel(model, json(row.signals));
          if (model.bkt)
            await saveBKT(
              tx,
              userId,
              current.skill_id,
              row.id,
              prior,
              model.bkt,
              row.created_at,
            );
        }
        model.assessmentChecks =
          json(previous?.model, initialModel()).assessmentChecks || 0;
        model.formatMemory = {}; // Before/after comparisons involving corrected data must be measured again.
        await tx.run(
          "UPDATE didapt_interventions SET after_metrics=NULL,outcome=NULL,status='corrected' WHERE user_id=? AND skill_id=? AND engine_version=2",
          [userId, current.skill_id],
        );
        await tx.run(
          "INSERT INTO user_skills(user_id,skill_id,mastery,confidence,model) VALUES(?,?,?,?,?) ON CONFLICT(user_id,skill_id) DO UPDATE SET mastery=excluded.mastery,confidence=excluded.confidence,model=excluded.model",
          [
            userId,
            current.skill_id,
            model.mastery,
            model.confidence,
            JSON.stringify(model),
          ],
        );
        await tx.run(
          "UPDATE review_schedules SET due_at=?,interval_days=?,ease=? WHERE user_id=? AND skill_id=?",
          [
            Date.now() + model.interval * 86400000,
            model.interval,
            model.ease,
            userId,
            current.skill_id,
          ],
        );
      }
      return {
        score: result.score,
        changed: current.score !== result.score,
        xpChanged: false,
      };
    });
  }
  if (route === "adaptations" && path[2]) {
    const id = z.string().uuid().parse(path[2]);
    const a = z
      .object({
        action: z.enum(["accept", "dismiss", "exercise"]),
        phase: z.enum(["activity", "control"]).optional(),
      })
      .strict()
      .parse(input);
    const ad = await db.get(
      "SELECT * FROM didapt_interventions WHERE id=? AND user_id=? AND engine_version=2",
      [id, userId],
    );
    if (!ad) throw new HttpError(404, "Адаптация не найдена.");
    const l = await accessibleLesson(db, ad.lesson_id, userId);
    await requireUnlocked(db, l, userId);
    if (a.action === "dismiss")
      return db.tx((tx) => dismissAdaptation(tx, userId, id));
    if (a.action === "accept") return prepareAdaptation(db, userId, id);
    if (
      !(await preferences(db, userId)).enabled ||
      !["accepted", "practiced", "measured"].includes(ad.status)
    )
      throw new HttpError(409, "Сначала откройте предложенное упражнение.");
    if (a.phase === "control" && !["practiced", "measured"].includes(ad.status))
      throw new HttpError(409, "Сначала завершите мини-игру.");
    const component = await db.get(
      "SELECT config FROM generated_learning_components WHERE intervention_id=? AND user_id=? AND active=1",
      [id, userId],
    );
    if (!component) throw new HttpError(409, "Спецификация ещё не готова.");
    const spec = json(component.config) as any;
    const ids = await db.tx((tx) =>
      createAdaptiveExercises(tx, userId, ad, spec),
    );
    return publicExercise(
      (await db.get("SELECT * FROM exercises WHERE id=? AND user_id=?", [
        a.phase === "control" ? ids.control : ids.activity,
        userId,
      ]))!,
    );
  }
  throw new HttpError(404, "Маршрут Didapt не найден.");
}
