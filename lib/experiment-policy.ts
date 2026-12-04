import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import { operationContext } from "./operation-context";
export const featureKeys = [
  "neuralProfile",
  "knowledgeGraph",
  "predictiveEngine",
  "strategyEngine",
  "adaptiveTasks",
  "generatedMinigames",
  "dynamicUI",
  "spacedRepetition",
] as const;
export type Feature = (typeof featureKeys)[number];
export const allFeatures = Object.fromEntries(
  featureKeys.map((k) => [k, true]),
) as Record<Feature, boolean>;
export const noFeatures = Object.fromEntries(
  featureKeys.map((k) => [k, false]),
) as Record<Feature, boolean>;
export async function researchRole(db: DB, userId: string) {
  const allowed = (process.env.RESEARCHER_USER_IDS || "")
    .split(",")
    .map((s) => s.trim());
  return (
    allowed.includes(userId) ||
    !!(await db.get("SELECT user_id FROM researcher_roles WHERE user_id=?", [
      userId,
    ]))
  );
}
export async function requireResearcher(db: DB, userId: string) {
  if (!(await researchRole(db, userId)))
    throw new HttpError(403, "Этот раздел доступен исследователю.");
}
export async function activeParticipant(db: DB, userId: string) {
  return db.get(
    "SELECT p.*,e.course_id,e.status AS experiment_status FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE p.user_id=? AND p.stage NOT IN ('completed','withdrawn') AND e.status='running' ORDER BY p.created_at DESC LIMIT 1",
    [userId],
  );
}
export async function effectiveFeatures(
  db: DB,
  userId: string,
): Promise<Record<Feature, boolean>> {
  const p = await activeParticipant(db, userId);
  if (!p) return { ...allFeatures };
  if (p.stage !== "learning") return { ...noFeatures };
  return { ...noFeatures, ...json(p.configuration).features };
}
export async function featureAllowed(db: DB, userId: string, feature: Feature) {
  return (await effectiveFeatures(db, userId))[feature] === true;
}
// Every web route passes this guard; services additionally enforce their own ownership.
export async function enforceExperimentPolicy(
  db: DB,
  userId: string,
  path: string[],
  write: boolean,
  input: any = {},
) {
  const p = await activeParticipant(db, userId);
  if (!p) return;
  const ctx = operationContext.getStore();
  if (ctx) ctx.experimentId = p.experiment_id;
  if (["experiments", "me", "health"].includes(path[0])) return;
  if (p.stage !== "learning")
    throw new HttpError(423, "Сначала завершите текущий этап эксперимента.");
  const flags = await effectiveFeatures(db, userId),
    key = path[0];
  if (!write) {
    if (["research", "generation"].includes(key))
      throw new HttpError(403, "Раздел недоступен во время эксперимента.");
    if (key === "courses" && path[1] && path[1] !== p.course_id)
      throw new HttpError(403, "В эксперименте назначен другой курс.");
    if (
      key === "lessons" &&
      path[1] &&
      !(await db.get("SELECT id FROM lessons WHERE id=? AND course_id=?", [
        path[1],
        p.course_id,
      ]))
    )
      throw new HttpError(403, "Урок не входит в эксперимент.");
    if (
      ["artifacts", "components", "versions"].includes(key) &&
      !flags.generatedMinigames
    )
      throw new HttpError(403, "Генерация компонентов отключена протоколом.");
    if (key === "personal-ui" && !flags.dynamicUI) return;
    return;
  }
  const required: Record<string, Feature> = {
    artifacts: "generatedMinigames",
    practice: "adaptiveTasks",
    assistant: "strategyEngine",
    tutor: "strategyEngine",
    "personal-ui": "dynamicUI",
    "personal-components": "dynamicUI",
  };
  if (required[key] && !flags[required[key]])
    throw new HttpError(403, "Эта функция отключена протоколом группы.");
  if (key === "lessons" && path[2] === "coaching" && !flags.adaptiveTasks)
    throw new HttpError(403, "Дополнительная практика отключена протоколом группы.");
  if (key === "didapt-v2") {
    if (!["session", "events", "adaptations", "manual"].includes(path[1]))
      throw new HttpError(403, "Настройки исследования зафиксированы.");
    if (!["session", "events"].includes(path[1]) && !flags.strategyEngine)
      throw new HttpError(403, "Адаптация отключена протоколом группы.");
  }
  if (
    ![
      "attempts",
      "complete",
      "lessons",
      "didapt-v2",
      "artifacts",
      "practice",
      "assistant",
      "tutor",
      "personal-ui",
      "personal-components",
    ].includes(key)
  )
    throw new HttpError(403, "Действие недоступно во время эксперимента.");
  let lessonId = key === "lessons" ? path[1] : input.lessonId;
  if (key === "attempts" && input.exerciseId) {
    const row = await db.get(
      "SELECT lesson_id FROM exercises WHERE id=? AND (user_id IS NULL OR user_id=?)",
      [input.exerciseId, userId],
    );
    lessonId = row?.lesson_id;
    if (!row) throw new HttpError(404, "Задание не найдено.");
  }
  if (
    lessonId &&
    !(await db.get("SELECT id FROM lessons WHERE id=? AND course_id=?", [
      lessonId,
      p.course_id,
    ]))
  )
    throw new HttpError(403, "Задание не входит в эксперимент.");
  if (["attempts", "complete", "practice"].includes(key) && !lessonId)
    throw new HttpError(400, "Укажите назначенный урок.");
  if (key === "didapt-v2" && path[1] === "adaptations") {
    const a = await db.get(
      "SELECT l.course_id FROM didapt_interventions d JOIN lessons l ON l.id=d.lesson_id WHERE d.id=? AND d.user_id=?",
      [path[2], userId],
    );
    if (a?.course_id !== p.course_id)
      throw new HttpError(403, "Адаптация не входит в эксперимент.");
  }
  if (["assistant", "tutor"].includes(key) && input.courseId !== p.course_id)
    throw new HttpError(403, "Ассистент доступен в назначенном курсе.");
}
