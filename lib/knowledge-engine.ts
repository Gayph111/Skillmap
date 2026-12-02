import { randomUUID } from "node:crypto";
import { json, type DB } from "./db";
import { HttpError } from "./auth";
import { accessibleCourse } from "./service";
import { graphErrors, type DomainMap } from "./curriculum-contracts";
import { activeParticipant, featureAllowed } from "./experiment-policy";
import { recordTrace } from "./system-traces";
import type { Row } from "./types";
export function successEstimate(
  model: Row,
  difficulty: number,
  prerequisites: Row[],
) {
  const bkt = model.bkt,
    n = bkt?.observations || 0;
  const evidence = {
    observations: n,
    difficulty,
    prerequisites: prerequisites.length,
    observedPrerequisites: prerequisites.filter((p) => p.observations >= 3)
      .length,
    hintRate: model.hintRate || 0,
    errorRate: 1 - (model.accuracy ?? 1),
  };
  if (n < 3 || !Number.isFinite(bkt.probability))
    return {
      probability: null,
      evidence,
      reason: "Недостаточно данных: нужны минимум 3 проверенных наблюдения.",
    };
  const p = bkt.probability,
    params = bkt.parameters,
    base = p * (1 - params.slip) + (1 - p) * params.guess;
  const observed = prerequisites.filter((p) => p.observations >= 3),
    prereqFactor = observed.length
      ? Math.min(...observed.map((p) => 0.7 + 0.3 * p.probability))
      : 1;
  const probability = Math.max(
    0.05,
    Math.min(
      0.95,
      base *
        (1 - 0.25 * (difficulty - 0.5)) *
        prereqFactor *
        (1 - 0.15 * evidence.hintRate) *
        (1 - 0.1 * evidence.errorRate),
    ),
  );
  return {
    probability,
    evidence,
    reason:
      probability < 0.5
        ? "Можно сначала разобрать пример или повторить основу. Переход к заданию открыт."
        : "Можно попробовать самостоятельно; прогноз не гарантирует результат.",
  };
}
export async function forecastExercises(
  db: DB,
  userId: string,
  lesson: Row,
  exercises: Row[],
) {
  if (
    !(await featureAllowed(db, userId, "predictiveEngine")) ||
    !(await featureAllowed(db, userId, "neuralProfile"))
  )
    return [];
  const model = json(
      (
        await db.get(
          "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
          [userId, lesson.skill_id],
        )
      )?.model,
    ),
    parents = await db.all(
      "SELECT us.model FROM skill_dependencies d LEFT JOIN user_skills us ON us.skill_id=d.prerequisite_id AND us.user_id=? WHERE d.skill_id=?",
      [userId, lesson.skill_id],
    ),
    prerequisites = parents.map(
      (p) => json(p.model).bkt || { observations: 0 },
    ),
    p = await activeParticipant(db, userId),
    forecasts = [];
  for (const ex of exercises) {
    const count = await db.get(
        "SELECT COUNT(*) AS n FROM exercise_attempts WHERE user_id=? AND exercise_id=?",
        [userId, ex.id],
      ),
      number = Number(count!.n) + 1,
      estimate = successEstimate(model, ex.difficulty, prerequisites);
    await db.run(
      "INSERT INTO learning_predictions(id,user_id,exercise_id,participant_id,attempt_number,probability,model_version,evidence,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,exercise_id,attempt_number) DO NOTHING",
      [
        randomUUID(),
        userId,
        ex.id,
        p?.id || null,
        number,
        estimate.probability,
        "success-heuristic-1.0",
        JSON.stringify(estimate.evidence),
        Date.now(),
      ],
    );
    const saved = await db.get(
      "SELECT probability,evidence FROM learning_predictions WHERE user_id=? AND exercise_id=? AND attempt_number=?",
      [userId, ex.id, number],
    );
    forecasts.push({
      exerciseId: ex.id,
      probability: saved!.probability,
      evidence: json(saved!.evidence),
      reason: estimate.reason,
      model: "Эвристика, пока не откалибрована",
    });
  }
  await recordTrace(
    db,
    "Predictive Engine",
    "before_task",
    "completed",
    { skillId: lesson.skill_id, tasks: exercises.length },
    { estimated: forecasts.filter((f) => f.probability !== null).length },
    0,
  );
  return forecasts;
}
export async function compareForecast(
  db: DB,
  userId: string,
  exerciseId: string,
  attemptNumber: number,
  score: number,
  hints: number,
  assisted: boolean,
) {
  if (attemptNumber !== 1 || hints || assisted) return;
  const measured = await db.get(
    "UPDATE learning_predictions SET actual_score=?,squared_error=CASE WHEN probability IS NULL THEN NULL ELSE (probability-?)*(probability-?) END WHERE user_id=? AND exercise_id=? AND attempt_number=? AND actual_score IS NULL RETURNING id",
    [score, score, score, userId, exerciseId, attemptNumber],
  );
  if (measured)
    await recordTrace(
      db,
      "Predictive Engine",
      "compare",
      "completed",
      { firstIndependent: true },
      { score },
      0,
    );
}
export async function knowledgeGraph(db: DB, userId: string, courseId: string) {
  await accessibleCourse(db, courseId, userId);
  if (!(await featureAllowed(db, userId, "knowledgeGraph")))
    throw new HttpError(403, "Граф отключён протоколом группы.");
  const skills = await db.all(
      "SELECT s.*,us.model FROM skills s LEFT JOIN user_skills us ON us.skill_id=s.id AND us.user_id=? WHERE s.course_id=? AND (s.user_id IS NULL OR s.user_id=? OR s.user_id=(SELECT user_id FROM courses WHERE id=?)) ORDER BY s.position",
      [userId, courseId, userId, courseId],
    ),
    dependencies = await db.all(
      "SELECT d.* FROM skill_dependencies d JOIN skills s ON s.id=d.skill_id WHERE s.course_id=?",
      [courseId],
    );
  const visible = new Set(skills.map((s) => s.id));
  const scopedDependencies = dependencies.filter(
    (d) => visible.has(d.skill_id) && visible.has(d.prerequisite_id),
  );
  const version = await db.get(
    "SELECT blueprint FROM curriculum_versions WHERE course_id=? ORDER BY version DESC LIMIT 1",
    [courseId],
  );
  const plans = await db.all(
    "SELECT l.id,l.skill_id,p.blueprint FROM lessons l JOIN lesson_plans p ON p.lesson_id=l.id WHERE l.course_id=?",
    [courseId],
  );
  const packet = json(version?.blueprint),
    concepts = packet.domain?.concepts as DomainMap["concepts"] | undefined;
  const source =
    concepts ||
    skills.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      difficulty: 0.5,
      prerequisites: scopedDependencies
        .filter((d) => d.skill_id === s.id)
        .map((d) => d.prerequisite_id),
      related: [],
      criteria: ["Самостоятельно выполнить проверочное задание по теме."],
    }));
  const nodes = source.map((c) => {
    const linked = concepts
        ? plans
            .filter((p) => json(p.blueprint).concepts.includes(c.id))
            .map((p) => p.skill_id)
        : [c.id],
      models = skills
        .filter((s) => linked.includes(s.id))
        .map((s) => json(s.model)),
      observed = models.filter((m) => m.bkt?.observations),
      observations = observed.reduce((n, m) => n + m.bkt.observations, 0),
      probability =
        observations >= 3
          ? observed.reduce(
              (s, m) => s + m.bkt.probability * m.bkt.observations,
              0,
            ) / observations
          : null,
      confidence =
        observations >= 3
          ? observations < 8
            ? "предварительная"
            : "накоплены наблюдения"
          : "недостаточно данных";
    return {
      ...c,
      observations,
      probability,
      confidence,
      related: c.related || [],
      criteria: c.criteria || [],
      lessonIds: plans
        .filter((p) => linked.includes(p.skill_id))
        .map((p) => p.id),
      status:
        probability === null
          ? "unknown"
          : probability >= 0.8
            ? "mastered"
            : probability < 0.5
              ? "gap"
              : "learning",
    };
  });
  const validation = graphErrors(nodes),
    ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes)
    for (const r of n.related)
      if (!ids.has(r)) validation.push("missing_related:" + r);
  for (const n of nodes)
    if (
      n.status === "unknown" &&
      n.prerequisites.some(
        (p: string) => nodes.find((k) => k.id === p)?.status === "gap",
      )
    )
      n.status = "prerequisite";
  const gapCandidates = (target: string) => {
    const seen = new Set<string>();
    function walk(id: string) {
      for (const p of nodes.find((n) => n.id === id)?.prerequisites || [])
        if (!seen.has(p)) {
          seen.add(p);
          walk(p);
        }
    }
    walk(target);
    return nodes
      .filter((n) => seen.has(n.id) && n.status === "gap")
      .map((n) => ({ id: n.id, title: n.title, observations: n.observations }));
  };
  await recordTrace(
    db,
    "Knowledge Graph",
    "analyze",
    "completed",
    { nodes: nodes.length },
    {
      valid: validation.length === 0,
      gaps: nodes.filter((n) => n.status === "gap").length,
    },
    0,
  );
  return {
    courseId,
    concepts: await (
      await import("./learning-consistency")
    ).glossaryView(db, userId, courseId),
    nodes: nodes.map((n) => ({ ...n, gapCandidates: gapCandidates(n.id) })),
    validation: { passed: !validation.length, errors: validation },
    estimate:
      "BKT с начальными параметрами; агрегирование по связанным навыкам, не научная калибровка.",
    recommended:
      nodes.find((n) => n.status === "gap")?.id ||
      nodes.find((n) => n.status === "learning" || n.status === "unknown")
        ?.id ||
      null,
  };
}
