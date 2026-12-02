import { featureAllowed } from "./experiment-policy";
import { z } from "zod";
import { createHash } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import { expressionValue, renderArtifact } from "./artifact-runtime";
import { attempt } from "./service";
import { preferences } from "./learning-events";
export async function artifactsView(db: DB, userId: string, lessonId?: string) {
  if (!(await featureAllowed(db, userId, "generatedMinigames"))) return [];
  return (
    await db.all(
      "SELECT id,lesson_id,config,status,version,previous_id,created_at,validation FROM personal_artifacts WHERE user_id=? ORDER BY created_at DESC LIMIT 50",
      [userId],
    )
  )
    .filter((a) => !lessonId || a.lesson_id === lessonId)
    .map((a) => ({
      id: a.id,
      lessonId: a.lesson_id,
      title: json(a.config).title || "Компонент не прошёл проверку",
      status: a.status,
      version: a.version,
      previousId: a.previous_id,
      createdAt: a.created_at,
      validation: json(a.validation),
    }));
}
export async function artifactFor(db: DB, userId: string, id: string) {
  const a = await db.get(
    "SELECT * FROM personal_artifacts WHERE id=? AND user_id=?",
    [id, userId],
  );
  if (!a) throw new HttpError(404, "Компонент не найден.");
  return a;
}
export async function artifactHTML(db: DB, userId: string, id: string) {
  const a = await artifactFor(db, userId, id);
  if (!["preview", "active"].includes(a.status))
    throw new HttpError(409, "Компонент не прошёл проверку или выключен.");
  return renderArtifact(json(a.config), a.id);
}
export async function artifactPost(
  db: DB,
  userId: string,
  id: string,
  input: unknown,
) {
  const a = await artifactFor(db, userId, id);
  const body = z
    .discriminatedUnion("action", [
      z.object({ action: z.literal("activate") }).strict(),
      z.object({ action: z.literal("pause") }).strict(),
      z
        .object({
          action: z.literal("check"),
          x: z.number().min(-50).max(50),
          y: z.number().min(-50).max(50),
          answer: z.number().finite(),
          requestId: z.string().uuid(),
        })
        .strict(),
    ])
    .parse(input);
  if (!["preview", "active", "paused"].includes(a.status))
    throw new HttpError(409, "Непроверенный компонент включить нельзя.");
  if (body.action === "activate" || body.action === "pause") {
    await db.run(
      "UPDATE personal_artifacts SET status=? WHERE id=? AND user_id=?",
      [body.action === "activate" ? "active" : "paused", id, userId],
    );
    return { status: body.action === "activate" ? "active" : "paused" };
  }
  if (a.status !== "active" || !(await preferences(db, userId)).enabled)
    throw new HttpError(409, "Сначала включите компонент и персонализацию.");
  const config = json(a.config),
    answer = expressionValue(config.expression, body.x, body.y),
    exerciseId =
      "artifact-" +
      createHash("sha256")
        .update(id + ":" + body.x + ":" + body.y)
        .digest("hex")
        .slice(0, 40);
  await db.run(
    "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id,adaptation_id,phase) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    [
      exerciseId,
      a.lesson_id,
      "number",
      "Какой результат даёт модель при x=" + body.x + ", y=" + body.y + "?",
      "[]",
      JSON.stringify(answer),
      "Примените проверенное правило модели.",
      "Проверьте вычисление по правилу модели.",
      "[]",
      0.5,
      userId,
      a.adaptation_id,
      "activity",
    ],
  );
  return attempt(userId, {
    exerciseId,
    requestId: body.requestId,
    answer: body.answer,
    hints: 0,
    latency: 0,
    readTime: 0,
    confidence: 0.5,
  });
}
