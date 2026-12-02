import { featureAllowed } from "./experiment-policy";
import { z } from "zod";
import { createHash } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import { expressionValue, renderArtifact } from "./artifact-runtime";
import { attempt } from "./service";
import { preferences } from "./learning-events";
import { renderInteractive } from "./interactive-runtime";
import {
  interactiveRuntime,
  interactiveSchema,
  type InteractiveSource,
} from "./interactive-contract";
import { contentHash } from "./didapt-rag";
import { publicExercise } from "./service";
import { persistAlignment } from "./learning-consistency";
function interactiveSource(config: any) {
  return Object.fromEntries(
    Object.keys(interactiveSchema.shape).map((k) => [k, config[k]]),
  ) as InteractiveSource;
}
async function currentSource(db: DB, artifact: any) {
  const config = json(artifact.config);
  if (config.runtime === interactiveRuntime) {
    const lesson = await db.get("SELECT content FROM lessons WHERE id=?", [
      artifact.lesson_id,
    ]);
    if (!lesson || contentHash(lesson.content) !== config.sourceHash)
      throw new HttpError(
        409,
        "Материал урока изменился. Создайте новый компонент по текущей версии.",
      );
  }
  return config;
}
export async function artifactsView(db: DB, userId: string, lessonId?: string) {
  if (!(await featureAllowed(db, userId, "generatedMinigames"))) return [];
  return (
    await db.all(
      "SELECT a.id,a.lesson_id,a.config,a.status,a.version,a.previous_id,a.created_at,a.validation,l.content AS source_content FROM personal_artifacts a JOIN lessons l ON l.id=a.lesson_id WHERE a.user_id=? ORDER BY a.created_at DESC LIMIT 50",
      [userId],
    )
  )
    .filter((a) => !lessonId || a.lesson_id === lessonId)
    .map((a) => ({
      id: a.id,
      lessonId: a.lesson_id,
      title: json(a.config).title || "Компонент не прошёл проверку",
      status:
        json(a.config).runtime === interactiveRuntime &&
        json(a.config).sourceHash !== contentHash(a.source_content)
          ? "stale"
          : a.status,
      runtime: json(a.config).runtime,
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
  const config = await currentSource(db, a);
  return config.runtime === interactiveRuntime
    ? renderInteractive(interactiveSource(config), a.id)
    : renderArtifact(config, a.id);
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
      z.object({ action: z.literal("assessment") }).strict(),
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
    if (body.action === "activate") await currentSource(db, a);
    await db.tx(async (tx) => {
      if (body.action === "activate")
        await tx.run(
          "UPDATE personal_artifacts SET status='paused' WHERE user_id=? AND lesson_id=? AND status='active' AND id<>?",
          [userId, a.lesson_id, id],
        );
      await tx.run(
        "UPDATE personal_artifacts SET status=? WHERE id=? AND user_id=?",
        [body.action === "activate" ? "active" : "paused", id, userId],
      );
    });
    return { status: body.action === "activate" ? "active" : "paused" };
  }
  const config = await currentSource(db, a);
  if (body.action === "assessment") {
    if (config.runtime !== interactiveRuntime || a.status !== "active")
      throw new HttpError(409, "Сначала включите эту мини-игру в урок.");
    if (!(await featureAllowed(db, userId, "adaptiveTasks")))
      throw new HttpError(403, "Проверка отключена протоколом группы.");
    const check = interactiveSchema.parse(interactiveSource(config)).check,
      exerciseId = "interactive-control-" + id;
    await db.run(
      "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id,phase) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        exerciseId,
        a.lesson_id,
        check.kind,
        check.prompt,
        JSON.stringify(check.options),
        JSON.stringify(
          check.kind === "number" ? Number(check.answer) : check.answer,
        ),
        "Примените правило урока к новому примеру.",
        check.explanation,
        "[]",
        0.5,
        userId,
        "control",
      ],
    );
    const checked = await db.get(
      "SELECT id,report,candidate FROM lce_checks WHERE id=? AND user_id=? AND status IN ('passed','repaired')",
      [json(a.validation).lceCheckId || "", userId],
    );
    if (checked) {
      const lesson = (await db.get("SELECT * FROM lessons WHERE id=?", [
        a.lesson_id,
      ]))!;
      await persistAlignment(
        db,
        userId,
        lesson,
        checked.id,
        json(checked.report),
        json(checked.candidate),
        { check: exerciseId },
      );
    }
    return publicExercise(
      (await db.get("SELECT * FROM exercises WHERE id=? AND user_id=?", [
        exerciseId,
        userId,
      ]))!,
    );
  }
  if (config.runtime === interactiveRuntime)
    throw new HttpError(
      400,
      "Результат игры не является учебной проверкой. Откройте отдельное задание.",
    );
  if (a.status !== "active" || !(await preferences(db, userId)).enabled)
    throw new HttpError(409, "Сначала включите компонент и персонализацию.");
  const answer = expressionValue(config.expression, body.x, body.y),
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
