import { personalPath } from "./learning-path";
import { setTrace } from "./operation-context";
import { compareForecast } from "./knowledge-engine";
import { randomUUID } from "node:crypto";
import { database, json, type DB } from "./db";
import { HttpError } from "./auth";
import { GatewayError } from "./ai-gateway";
import { CodexError } from "./codex-client";
import {
  initialModel,
  updateModel,
  decide,
  metrics,
  measureOutcome,
  day,
  retention,
} from "./didapt";
import { generateComponent } from "./code-engine";
import { grade } from "./grading";
import { explainDecision } from "./orchestration";
import { engineEnabled, preferences, serverEvent } from "./learning-events";
import { proposeAdaptation, adaptiveOutcome } from "./didapt-runtime";
import { equationOf as equationOfForError } from "./didapt-spec";
import { publicSpec } from "./didapt-spec";
import { hydrateBKT, saveBKT } from "./bkt-storage";
import { bktParameters } from "./bkt";
import { featureAllowed } from "./experiment-policy";
import { recordTrace } from "./system-traces";
import {
  ensureLessonConsistency,
  prepareExerciseGate,
  recordConceptAttempt,
  knowledgeContext,
  reviewConsistency,
  exerciseBundle,
} from "./learning-consistency";
import type {
  Exercise,
  Observation,
  LearnerState,
  Decision,
  Row,
} from "./types";
export async function accessibleCourse(db: DB, id: string, userId: string) {
  const c = await db.get(
    "SELECT c.* FROM courses c WHERE c.id=? AND (c.user_id IS NULL OR c.user_id=? OR EXISTS(SELECT 1 FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE e.course_id=c.id AND p.user_id=? AND p.stage<>'withdrawn'))",
    [id, userId, userId],
  );
  if (!c) throw new HttpError(404, "Course not found.");
  return c;
}
export async function accessibleLesson(db: DB, id: string, userId: string) {
  const l = await db.get(
    "SELECT l.*,s.user_id AS skill_owner FROM lessons l JOIN skills s ON s.id=l.skill_id JOIN courses c ON c.id=l.course_id WHERE l.id=? AND (c.user_id IS NULL OR c.user_id=? OR EXISTS(SELECT 1 FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE e.course_id=c.id AND p.user_id=? AND p.stage<>'withdrawn')) AND (s.user_id IS NULL OR s.user_id=? OR s.user_id=c.user_id)",
    [id, userId, userId, userId],
  );
  if (!l) throw new HttpError(404, "Lesson not found.");
  return l;
}
export function parseExercise(e: Row): Exercise {
  return {
    ...e,
    options: json(e.options, []),
    answer: json(e.answer),
    rubric: json(e.rubric, []),
  } as Exercise;
}
export function publicExercise(e: Row) {
  const { answer, rubric, ...rest } = parseExercise(e);
  return {
    ...rest,
    ...(e.kind === "matching"
      ? { matchingValues: [...parseExercise(e).answer].sort() }
      : {}),
  };
}
export async function courseView(
  db: DB,
  id: string,
  userId: string,
): Promise<any> {
  const course = await accessibleCourse(db, id, userId);
  const enrolled = !!(await db.get(
    "SELECT course_id FROM user_courses WHERE user_id=? AND course_id=?",
    [userId, id],
  ));
  const skills = await db.all(
    "SELECT s.*,us.mastery,us.confidence,us.model,r.due_at FROM skills s LEFT JOIN user_skills us ON us.skill_id=s.id AND us.user_id=? LEFT JOIN review_schedules r ON r.skill_id=s.id AND r.user_id=? WHERE s.course_id=? AND (s.user_id IS NULL OR s.user_id=? OR s.user_id=?) ORDER BY s.position",
    [userId, userId, id, userId, course.user_id],
  );
  const lessons = await db.all(
    "SELECT l.*,lp.completed_at FROM lessons l JOIN skills s ON s.id=l.skill_id LEFT JOIN lesson_progress lp ON lp.lesson_id=l.id AND lp.user_id=? WHERE l.course_id=? AND (s.user_id IS NULL OR s.user_id=? OR s.user_id=?) ORDER BY l.position",
    [userId, id, userId, course.user_id],
  );
  const dependencies = await db.all(
    "SELECT sd.* FROM skill_dependencies sd JOIN skills s ON s.id=sd.skill_id JOIN skills ps ON ps.id=sd.prerequisite_id WHERE s.course_id=? AND (ps.user_id IS NULL OR ps.user_id=? OR ps.user_id=?)",
    [id, userId, course.user_id],
  );
  const exercises = await db.all(
    "SELECT e.* FROM exercises e JOIN lessons l ON l.id=e.lesson_id WHERE l.course_id=? AND (e.user_id IS NULL OR e.user_id=?) AND e.phase IS NULL ORDER BY CASE WHEN e.user_id IS NULL THEN 0 ELSE 1 END,e.id",
    [id, userId],
  );
  const attempts = await db.all(
    "SELECT skill_id,COUNT(*) AS count FROM exercise_attempts WHERE user_id=? GROUP BY skill_id",
    [userId],
  );
  const path = await personalPath(db, userId, id);
  if (path) {
    const rank = (lessonId: string) => {
      const index = path.config.order.indexOf(lessonId);
      return index < 0 ? 999 : index;
    };
    lessons.sort((a, b) => rank(a.id) - rank(b.id));
    skills.sort(
      (a, b) =>
        rank(lessons.find((l) => l.skill_id === a.id)?.id) -
        rank(lessons.find((l) => l.skill_id === b.id)?.id),
    );
  }
  const map = skills.map((s) => {
    const lesson = lessons.find((l) => l.skill_id === s.id);
    const deps = dependencies
      .filter((d) => d.skill_id === s.id)
      .map((d) => d.prerequisite_id);
    const canOpen = deps.every(
      (d) =>
        lessons.some((l) => l.skill_id === d && l.completed_at) ||
        skills.some((k) => k.id === d && k.mastery >= 65),
    );
    const count = attempts.find((a) => a.skill_id === s.id)?.count || 0;
    const mastery = s.mastery || 0;
    return {
      ...s,
      model: undefined,
      mastery,
      confidence: s.confidence || 0,
      retention: s.model ? retention(json(s.model)) : 0,
      dependencies: deps,
      lesson_id: lesson?.id,
      status:
        mastery >= 75 && s.confidence >= 0.65
          ? s.due_at && s.due_at < Date.now()
            ? "Needs Review"
            : "Mastered"
          : lesson?.completed_at
            ? "Practice"
            : canOpen
              ? count
                ? "Learning"
                : "Available"
              : "Locked",
    };
  });
  return {
    ...course,
    personalPath: path,
    skills: map,
    lessons: lessons.map((l) => ({
      ...l,
      completed: !!l.completed_at,
      exercises: exercises
        .filter((e) => e.lesson_id === l.id)
        .map(publicExercise),
    })),
    progress: Math.round(
      (lessons.filter((l) => l.completed_at).length /
        Math.max(1, lessons.length)) *
        100,
    ),
    enrolled,
  };
}
export async function requireUnlocked(db: DB, lesson: Row, userId: string) {
  const course = await courseView(db, lesson.course_id, userId);
  const skill = course.skills.find((s: Row) => s.id === lesson.skill_id);
  if (skill?.status === "Locked")
    throw new HttpError(409, "Finish the prerequisite lesson first.");
  return course;
}
export async function enroll(db: DB, userId: string, courseId: string) {
  await accessibleCourse(db, courseId, userId);
  await db.run(
    "INSERT INTO user_courses(user_id,course_id,enrolled_at) VALUES(?,?,?) ON CONFLICT(user_id,course_id) DO NOTHING",
    [userId, courseId, Date.now()],
  );
  await db.run(
    "INSERT INTO skill_maps(id,user_id,course_id) VALUES(?,?,?) ON CONFLICT(user_id,course_id) DO NOTHING",
    [randomUUID(), userId, courseId],
  );
}
export async function createIntervention(
  db: DB,
  userId: string,
  skill: Row,
  decision: Decision,
  model: LearnerState,
  source = "observed",
) {
  const lesson = await db.get("SELECT * FROM lessons WHERE skill_id=?", [
    skill.id,
  ]);
  const ex = await db.get(
    "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id",
    [lesson?.id],
  );
  decision = await explainDecision(decision, model, {
    topic: skill.title,
    lesson: lesson?.content?.slice(0, 2000),
    source,
  });
  const generated = await generateComponent(
    skill.title,
    decision,
    lesson,
    ex ? parseExercise(ex) : undefined,
    lesson ? await knowledgeContext(db, userId, lesson) : undefined,
  );
  if (lesson) {
    const checked = await reviewConsistency(
      db,
      userId,
      lesson,
      {
        theory: lesson.content,
        exercises: ex ? [exerciseBundle(ex)] : [],
      },
      "legacy-component",
      generated.config,
    );
    if (!checked.approved)
      throw new HttpError(
        422,
        "Компонент требует пояснения понятий и не опубликован.",
      );
    Object.assign(generated.validation, { lceCheckId: checked.id });
  }
  const eventId = randomUUID(),
    id = randomUUID(),
    componentId = randomUUID();
  await db.run(
    "INSERT INTO didapt_events(id,user_id,skill_id,signals,decision,created_at) VALUES(?,?,?,?,?,?)",
    [
      eventId,
      userId,
      skill.id,
      JSON.stringify({ source, recent: model.recent }),
      JSON.stringify(decision),
      Date.now(),
    ],
  );
  await db.run(
    "INSERT INTO didapt_interventions(id,user_id,skill_id,event_id,action,problem,rationale,confidence,before_metrics,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    [
      id,
      userId,
      skill.id,
      eventId,
      decision.action,
      decision.problem,
      decision.rationale,
      decision.confidence,
      JSON.stringify({ ...metrics(model.recent.slice(-4)), source }),
      Date.now(),
    ],
  );
  await db.run(
    "INSERT INTO generated_learning_components(id,user_id,intervention_id,version,config,validation,created_at) VALUES(?,?,?,?,?,?,?)",
    [
      componentId,
      userId,
      id,
      1,
      JSON.stringify(generated.config),
      JSON.stringify(generated.validation),
      Date.now(),
    ],
  );
  if (decision.action === "Micro Lesson" && decision.prerequisite) {
    const microId = randomUUID();
    const prerequisite = await db.get(
      "SELECT s.title,l.content FROM skills s JOIN lessons l ON l.skill_id=s.id WHERE s.id=?",
      [decision.prerequisite],
    );
    if (prerequisite) {
      await db.run(
        "INSERT INTO skills(id,course_id,user_id,title,description,position,importance) VALUES(?,?,?,?,?,?,?)",
        [
          microId,
          skill.course_id,
          userId,
          `Reconnect: ${prerequisite.title}`,
          "Дополнительный урок по основам от Didapt.",
          Math.max(0, skill.position),
          1,
        ],
      );
      const courseModule = await db.get(
        "SELECT module_id FROM lessons WHERE skill_id=?",
        [skill.id],
      );
      await db.run(
        "INSERT INTO lessons(id,course_id,module_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?,?)",
        [
          `${microId}-lesson`,
          skill.course_id,
          courseModule?.module_id,
          microId,
          `Reconnect: ${prerequisite.title}`,
          prerequisite.content +
            "\n\n### Connect this to your next lesson\nExplain how this foundation supports " +
            skill.title +
            ".",
          4,
          skill.position,
        ],
      );
      const originalEx = await db.get(
        "SELECT e.* FROM exercises e JOIN lessons l ON l.id=e.lesson_id WHERE l.skill_id=? AND e.user_id IS NULL AND e.phase IS NULL ORDER BY e.id",
        [decision.prerequisite],
      );
      if (originalEx)
        await db.run(
          "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?)",
          [
            `${microId}-exercise`,
            `${microId}-lesson`,
            originalEx.kind,
            originalEx.prompt,
            originalEx.options,
            originalEx.answer,
            originalEx.hint,
            originalEx.explanation,
            originalEx.rubric,
            originalEx.difficulty,
          ],
        );
      await db.run(
        "INSERT INTO skill_dependencies(skill_id,prerequisite_id) VALUES(?,?)",
        [skill.id, microId],
      );
      await db.run(
        "UPDATE skill_maps SET revision=revision+1 WHERE user_id=? AND course_id=?",
        [userId, skill.course_id],
      );
    }
  }
  return {
    id,
    action: decision.action,
    problem: decision.problem,
    rationale: decision.rationale,
    confidence: decision.confidence,
    decision,
    component: {
      id: componentId,
      version: 1,
      config: generated.config,
      validation: generated.validation,
    },
    source,
    foundationLesson:
      decision.action === "Micro Lesson" ? { courseId: skill.course_id } : null,
  };
}
export async function attempt(userId: string, input: Row) {
  setTrace(input.requestId);
  const db = await database();
  const prior = await db.get("SELECT * FROM exercise_attempts WHERE id=?", [
    input.requestId,
  ]);
  if (prior) {
    if (prior.user_id !== userId)
      throw new HttpError(409, "Please submit with a new request ID.");
    return json(prior.feedback);
  }
  const row = await db.get("SELECT * FROM exercises WHERE id=?", [
    input.exerciseId,
  ]);
  if (!row || (row.user_id && row.user_id !== userId))
    throw new HttpError(404, "Exercise not found.");
  const ex = parseExercise(row);
  const lesson = await accessibleLesson(db, ex.lesson_id, userId);
  await requireUnlocked(db, lesson, userId);
  await ensureLessonConsistency(db, userId, lesson);
  const gate = await prepareExerciseGate(db, userId, lesson, row);
  if (!gate.ready)
    throw new HttpError(
      409,
      "Перед ответом разберите короткое объяснение необходимых понятий над заданием.",
    );
  if (row.adaptation_id) {
    const ad = await db.get(
      "SELECT status FROM didapt_interventions WHERE id=? AND user_id=?",
      [row.adaptation_id, userId],
    );
    if (
      !(await preferences(db, userId)).enabled ||
      !ad ||
      ["dismissed", "disabled", "offered"].includes(ad.status)
    )
      throw new HttpError(
        409,
        "Это упражнение сейчас не активно. Вернитесь к обычному уроку.",
      );
    if (
      ["control", "control_repeat"].includes(row.phase) &&
      !["practiced", "measured"].includes(ad.status)
    )
      throw new HttpError(409, "Сначала завершите мини-игру.");
  }
  const result = await grade(ex, input.answer);
  return db.tx(async (tx) => {
    if (process.env.DATABASE_URL?.startsWith("postgres"))
      await tx.get("SELECT pg_advisory_xact_lock(hashtext(?))", [userId]);
    const duplicate = await tx.get(
      "SELECT * FROM exercise_attempts WHERE id=?",
      [input.requestId],
    );
    if (duplicate) {
      if (duplicate.user_id !== userId)
        throw new HttpError(409, "Duplicate request.");
      return json(duplicate.feedback);
    }
    await enroll(tx, userId, lesson.course_id);
    const state = await tx.get(
      "SELECT * FROM user_skills WHERE user_id=? AND skill_id=?",
      [userId, lesson.skill_id],
    );
    const previous = await hydrateBKT(
      tx,
      userId,
      lesson.skill_id,
      json(state?.model, initialModel()) as LearnerState,
    );
    const history = await tx.all(
      "SELECT score,created_at FROM exercise_attempts WHERE user_id=? AND exercise_id=?",
      [userId, ex.id],
    );
    const observation: Observation = {
      taskKind: ex.kind,
      correct: result.score,
      latency: Math.max(0, Math.min(1800, input.latency)),
      readTime: Math.max(0, Math.min(3600, input.readTime)),
      hints: input.hints,
      attempts: history.length + 1,
      confidence: input.confidence,
      difficulty: ex.difficulty,
      errorType: result.errorType,
      timestamp: Date.now(),
    };
    if ((await preferences(tx, userId)).enabled) {
      const seen = await tx.get(
        "SELECT MAX(hint_count) AS n FROM learning_events WHERE user_id=? AND activity_id=? AND event_type='hint_requested'",
        [userId, ex.id],
      );
      observation.hints = Math.max(observation.hints, seen?.n || 0);
    }
    if (["activity", "control_repeat"].includes(row.phase))
      observation.assisted = true;
    observation.evidence = row.phase === "control" ? "control" : "practice";
    if (engineEnabled() && result.score < 0.6) {
      const eq = equationOfForError(ex);
      if (eq)
        observation.errorType =
          eq.b !== 0 &&
          Math.abs(Number(input.answer) - (eq.c + eq.b) / eq.a) < 0.0001
            ? "sign_transfer"
            : "equation_operation";
    }
    const tracking = await featureAllowed(tx, userId, "neuralProfile");
    const model = tracking
      ? updateModel(previous, observation)
      : { ...previous, bkt: undefined };
    await recordTrace(
      tx,
      "Event Collector",
      "answer",
      "completed",
      { skillId: lesson.skill_id, exerciseId: ex.id },
      { score: result.score, hints: observation.hints },
      0,
    );
    const pending = await tx.get(
      "SELECT * FROM didapt_interventions WHERE user_id=? AND skill_id=? AND after_metrics IS NULL AND engine_version=1 ORDER BY created_at DESC",
      [userId, lesson.skill_id],
    );
    let outcome = null;
    if (pending) {
      const post = await tx.all(
        "SELECT signals FROM exercise_attempts WHERE user_id=? AND skill_id=? AND created_at>? ORDER BY created_at",
        [userId, lesson.skill_id, pending.created_at],
      );
      if (post.length >= 2) {
        const after = metrics(
          [...post.map((p) => json(p.signals)), observation].slice(0, 3),
        );
        const before = json(pending.before_metrics);
        outcome = {
          before,
          after,
          benefit: measureOutcome(model, pending.action, before, after),
        };
        await tx.run(
          "UPDATE didapt_interventions SET after_metrics=?,outcome=? WHERE id=?",
          [JSON.stringify(after), outcome.benefit, pending.id],
        );
      }
    }
    await compareForecast(
      tx,
      userId,
      ex.id,
      history.length + 1,
      result.score,
      observation.hints,
      !!row.adaptation_id,
    );
    const best = Math.max(0, ...history.map((h) => h.score));
    const xp = result.score > best ? Math.round((result.score - best) * 20) : 0;
    await tx.run(
      "INSERT INTO exercise_attempts(id,user_id,exercise_id,skill_id,answer,score,feedback,signals,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        input.requestId,
        userId,
        ex.id,
        lesson.skill_id,
        JSON.stringify(input.answer),
        result.score,
        "{}",
        JSON.stringify(observation),
        Date.now(),
      ],
    );
    if (model.bkt)
      await saveBKT(
        tx,
        userId,
        lesson.skill_id,
        input.requestId,
        previous.bkt?.probability ?? bktParameters().initial,
        model.bkt,
      );
    await recordConceptAttempt(tx, userId, lesson, row, input.requestId, {
      score: result.score,
      hints: observation.hints,
      assisted: !!observation.assisted,
    });
    await recordTrace(
      tx,
      "Neural Profile",
      "update",
      "completed",
      { enabled: tracking },
      {
        observations: model.bkt?.observations ?? 0,
        probability: model.bkt?.probability ?? null,
      },
      0,
    );
    await serverEvent(tx, userId, lesson, "answer_submitted", {
      attempt_id: input.requestId,
      activity_id: ex.id,
      adaptation_id: row.adaptation_id || undefined,
      verified_outcome: result.score,
      duration_seconds: observation.latency,
      hint_count: observation.hints,
    });
    const measured = await adaptiveOutcome(
      tx,
      userId,
      lesson,
      row,
      { ...observation, attemptId: input.requestId },
      model,
    );
    if (measured) outcome = measured;
    await tx.run(
      "INSERT INTO user_skills(user_id,skill_id,mastery,confidence,model) VALUES(?,?,?,?,?) ON CONFLICT(user_id,skill_id) DO UPDATE SET mastery=excluded.mastery,confidence=excluded.confidence,model=excluded.model",
      [
        userId,
        lesson.skill_id,
        model.mastery,
        model.confidence,
        JSON.stringify(model),
      ],
    );
    if (await featureAllowed(tx, userId, "spacedRepetition"))
      await tx.run(
        "INSERT INTO review_schedules(user_id,skill_id,due_at,interval_days,ease) VALUES(?,?,?,?,?) ON CONFLICT(user_id,skill_id) DO UPDATE SET due_at=excluded.due_at,interval_days=excluded.interval_days,ease=excluded.ease",
        [
          userId,
          lesson.skill_id,
          Date.now() + model.interval * day,
          model.interval,
          model.ease,
        ],
      );
    await tx.run("UPDATE users SET xp=xp+? WHERE id=?", [xp, userId]);
    const prerequisites = await tx.all(
      "SELECT s.id,COALESCE(us.mastery,0) AS mastery FROM skill_dependencies d JOIN skills s ON s.id=d.prerequisite_id LEFT JOIN user_skills us ON us.skill_id=s.id AND us.user_id=? WHERE d.skill_id=?",
      [userId, lesson.skill_id],
    );
    if (await featureAllowed(tx, userId, "knowledgeGraph"))
      await recordTrace(
        tx,
        "Knowledge Graph",
        "prerequisites",
        "completed",
        { skillId: lesson.skill_id, parents: prerequisites.length },
        { checked: true },
        0,
      );
    const last = await tx.get(
      "SELECT created_at FROM didapt_interventions WHERE user_id=? AND skill_id=? AND confidence>=0.85 ORDER BY created_at DESC",
      [userId, lesson.skill_id],
    );
    const decision = decide(
      model,
      prerequisites as { id: string; mastery: number }[],
      Date.now(),
      last?.created_at || 0,
    );
    let intervention = null;
    let didapt = null;
    if (!(await featureAllowed(tx, userId, "strategyEngine"))) {
      await recordTrace(
        tx,
        "Strategy Engine",
        "disabled",
        "completed",
        { enabled: false },
        { adapted: false },
        0,
      );
    } else if (engineEnabled()) {
      if (!row.adaptation_id)
        didapt = await proposeAdaptation(
          tx,
          userId,
          lesson,
          ex,
          model,
          input.requestId,
        );
    } else if (decision.severity !== "none") {
      const skill = await tx.get("SELECT * FROM skills WHERE id=?", [
        lesson.skill_id,
      ]);
      try {
        intervention = await createIntervention(
          tx,
          userId,
          skill!,
          decision,
          model,
        );
      } catch (error) {
        if (!(error instanceof GatewayError || error instanceof CodexError ||
          (error instanceof HttpError && error.status === 422))) throw error;
        // An optional rejected component must not undo the learner's valid answer.
        await recordTrace(
          tx,
          "Learning Consistency",
          "legacy-component",
          "rejected",
          { skillId: lesson.skill_id },
          { published: false, attemptPreserved: true },
          0,
        );
      }
    } else
      await tx.run(
        "INSERT INTO didapt_events(id,user_id,skill_id,signals,decision,created_at) VALUES(?,?,?,?,?,?)",
        [
          randomUUID(),
          userId,
          lesson.skill_id,
          JSON.stringify(observation),
          JSON.stringify(decision),
          Date.now(),
        ],
      );
    const feedback = {
      ...result,
      attemptId: input.requestId,
      mastery: model.mastery,
      confidence: model.confidence,
      xp,
      intervention,
      didapt,
      outcome,
    };
    await tx.run("UPDATE exercise_attempts SET feedback=? WHERE id=?", [
      JSON.stringify(feedback),
      input.requestId,
    ]);
    return feedback;
  });
}
export async function dailyPlan(db: DB, userId: string) {
  const profile = await db.get("SELECT * FROM profiles WHERE user_id=?", [
    userId,
  ]);
  const zone = profile?.timezone || "Asia/Yakutsk";
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(
    Date.now(),
  );
  const reviews = await db.all(
    "SELECT s.title,s.id AS skill_id,l.id AS lesson_id,s.course_id FROM review_schedules r JOIN skills s ON s.id=r.skill_id JOIN lessons l ON l.skill_id=s.id WHERE r.user_id=? AND r.due_at<=? ORDER BY r.due_at LIMIT 3",
    [userId, Date.now()],
  );
  const courses = await db.all(
    "SELECT course_id FROM user_courses WHERE user_id=? ORDER BY enrolled_at DESC",
    [userId],
  );
  const items: any[] = reviews.map((r) => ({
    ...r,
    kind: "review",
    title: `Повторение: ${r.title}`,
    minutes: 4,
  }));
  for (const c of courses) {
    if (items.length >= 3) break;
    const view = await courseView(db, c.course_id, userId);
    const next = view.skills.find((s: Row) =>
      ["Available", "Learning"].includes(s.status),
    );
    if (next)
      items.push({
        kind: "lesson",
        title: next.title,
        minutes: 8,
        lesson_id: next.lesson_id,
        course_id: c.course_id,
        skill_id: next.id,
      });
  }
  const plan = {
    date,
    minutes: items.reduce((s, i) => s + i.minutes, 0),
    items,
  };
  await db.run(
    "INSERT INTO daily_plans(id,user_id,date,items) VALUES(?,?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET items=excluded.items",
    [randomUUID(), userId, date, JSON.stringify(items)],
  );
  return plan;
}
export async function analytics(db: DB, userId: string) {
  const attempts = await db.all(
    "SELECT score,signals,created_at FROM exercise_attempts WHERE user_id=? ORDER BY created_at",
    [userId],
  );
  const sessions = await db.all(
    "SELECT duration,created_at FROM learning_sessions WHERE user_id=?",
    [userId],
  );
  const skills = await db.all(
    "SELECT s.title,s.id,us.mastery,us.confidence,us.model FROM user_skills us JOIN skills s ON s.id=us.skill_id WHERE us.user_id=? ORDER BY us.mastery DESC",
    [userId],
  );
  const interventions = await db.all(
    "SELECT di.*,s.course_id,s.title AS skill_title,g.id AS component_id,g.version,g.config,g.validation FROM didapt_interventions di JOIN skills s ON s.id=di.skill_id LEFT JOIN generated_learning_components g ON g.intervention_id=di.id AND g.active=1 WHERE di.user_id=? ORDER BY di.created_at DESC",
    [userId],
  );
  const profile = await db.get(
    "SELECT timezone FROM profiles WHERE user_id=?",
    [userId],
  );
  const zone = profile?.timezone || "Asia/Yakutsk";
  const dateOf = (t: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(t);
  const weekly = Array.from({ length: 7 }, (_, i) => {
    const t = Date.now() - (6 - i) * day;
    const date = dateOf(t);
    const daily = sessions.filter((s) => dateOf(s.created_at) === date);
    return {
      date,
      label: new Intl.DateTimeFormat("ru-RU", {
        timeZone: zone,
        weekday: "short",
      }).format(t),
      minutes: Math.round(daily.reduce((sum, s) => sum + s.duration, 0) / 60),
    };
  });
  return {
    attempts: attempts.length,
    accuracy: attempts.length
      ? Math.round(
          (attempts.reduce((s, a) => s + a.score, 0) / attempts.length) * 100,
        )
      : 0,
    totalMinutes: Math.round(sessions.reduce((s, l) => s + l.duration, 0) / 60),
    mastery: skills.length
      ? Math.round(skills.reduce((s, k) => s + k.mastery, 0) / skills.length)
      : 0,
    retention: skills.length
      ? Math.round(
          skills.reduce((s, k) => s + retention(json(k.model)), 0) /
            skills.length,
        )
      : 0,
    skills: skills.map(({ model, ...s }) => s),
    weekly,
    history: interventions.map((i) => ({
      ...i,
      before_metrics: json(i.before_metrics),
      after_metrics: json(i.after_metrics, null),
      config:
        i.engine_version === 2 && i.config
          ? publicSpec(json(i.config))
          : json(i.config),
      validation: json(i.validation),
    })),
    masteryGrowth: attempts
      .map((a) => ({ date: a.created_at, score: a.score }))
      .slice(-20),
  };
}
