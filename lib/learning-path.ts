import { randomUUID } from "node:crypto";
import { z } from "zod";
import { json, type DB } from "./db";
import { HttpError } from "./auth";
import { activeParticipant } from "./experiment-policy";
export { pathLabels } from "./learning-path-labels";
const configSchema = z
  .object({
    focus: z.enum(["balanced", "practice", "foundation", "short_steps"]),
    order: z.array(z.string()).max(300),
  })
  .strict();
export async function personalPath(db: DB, userId: string, courseId: string) {
  const row = await db.get(
    "SELECT v.id,v.version,v.config,v.reason,s.revision FROM learning_path_state s JOIN learning_path_versions v ON v.id=s.version_id WHERE s.user_id=? AND s.course_id=?",
    [userId, courseId],
  );
  return row
    ? {
        id: String(row.id),
        version: Number(row.version),
        revision: Number(row.revision),
        reason: String(row.reason),
        config: configSchema.parse(json(row.config)),
      }
    : null;
}
export async function changeLearningPath(
  db: DB,
  userId: string,
  courseId: string,
  request: string,
  action: "change" | "rollback" = "change",
) {
  if (await activeParticipant(db, userId))
    throw new HttpError(403, "Программа эксперимента зафиксирована.");
  const course = await db.get(
    "SELECT id FROM courses WHERE id=? AND (user_id IS NULL OR user_id=?)",
    [courseId, userId],
  );
  if (!course) throw new HttpError(404, "Курс не найден.");
  return db.tx(async (tx) => {
    await tx.run(
      "INSERT INTO learning_path_state(user_id,course_id,revision) VALUES(?,?,0) ON CONFLICT(user_id,course_id) DO NOTHING",
      [userId, courseId],
    );
    // An UPDATE obtains a row lock on PostgreSQL, serializing concurrent versions.
    await tx.run(
      "UPDATE learning_path_state SET revision=revision+1 WHERE user_id=? AND course_id=?",
      [userId, courseId],
    );
    const current = await personalPath(tx, userId, courseId),
      lessons = await tx.all(
        "SELECT id,skill_id,minutes FROM lessons WHERE course_id=? ORDER BY position",
        [courseId],
      );
    let config: z.infer<typeof configSchema>,
      reason = request.slice(0, 500);
    if (action === "rollback") {
      const now = current
        ? await tx.get(
            "SELECT previous_id FROM learning_path_versions WHERE id=?",
            [current.id],
          )
        : null;
      if (!now) throw new HttpError(409, "Изменений маршрута пока нет.");
      const previous = now.previous_id
        ? await tx.get(
            "SELECT config FROM learning_path_versions WHERE id=? AND user_id=? AND course_id=?",
            [now.previous_id, userId, courseId],
          )
        : null;
      config = previous
        ? configSchema.parse(json(previous.config))
        : { focus: "balanced", order: lessons.map((l) => l.id) };
      reason = "Отмена: " + reason;
    } else {
      const m = request.toLowerCase(),
        focus = /практик|задач|упражнен/.test(m)
          ? "practice"
          : /основ|баз|сначала|начал/.test(m)
            ? "foundation"
            : /корот|меньше|быстр|по шаг/.test(m)
              ? "short_steps"
              : /баланс|обычн/.test(m)
                ? "balanced"
                : null;
      if (!focus)
        throw new HttpError(
          400,
          "Уточните изменение: больше практики, сначала основы, короткие шаги или сбалансированный маршрут.",
        );
      const deps = await tx.all(
        "SELECT d.* FROM skill_dependencies d JOIN skills s ON s.id=d.skill_id WHERE s.course_id=?",
        [courseId],
      );
      const candidates =
          focus === "short_steps"
            ? [...lessons].sort((a, b) => a.minutes - b.minutes)
            : [...lessons],
        ordered: typeof lessons = [];
      while (candidates.length) {
        const index = candidates.findIndex((l) =>
          deps
            .filter((d) => d.skill_id === l.skill_id)
            .every(
              (d) =>
                !lessons.some((p) => p.skill_id === d.prerequisite_id) ||
                ordered.some((p) => p.skill_id === d.prerequisite_id),
            ),
        );
        if (index < 0)
          throw new HttpError(409, "Обнаружен цикл зависимостей программы.");
        ordered.push(candidates.splice(index, 1)[0]);
      }
      config = { focus, order: ordered.map((l) => l.id) };
    }
    const id = randomUUID(),
      version =
        Number(
          (
            await tx.get(
              "SELECT MAX(version) AS n FROM learning_path_versions WHERE user_id=? AND course_id=?",
              [userId, courseId],
            )
          )?.n || 0,
        ) + 1;
    await tx.run(
      "INSERT INTO learning_path_versions(id,user_id,course_id,version,previous_id,config,reason,created_at) VALUES(?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        courseId,
        version,
        current?.id || null,
        JSON.stringify(config),
        reason,
        Date.now(),
      ],
    );
    await tx.run(
      "UPDATE learning_path_state SET version_id=? WHERE user_id=? AND course_id=?",
      [id, userId, courseId],
    );
    return personalPath(tx, userId, courseId);
  });
}
