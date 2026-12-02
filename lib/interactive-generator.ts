import { z } from "zod";
import { randomUUID } from "node:crypto";
import { type DB, json } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { accessibleLesson, requireUnlocked } from "./service";
import { aiWithFallback } from "./ai";
import {
  interactiveRuntime,
  interactiveSchema,
  interactiveReviewSchema,
  type InteractiveSource,
} from "./interactive-contract";
import { validateInteractive } from "./interactive-validation";
import { contentHash } from "./didapt-rag";
import { requestedModel } from "./ai-settings";
import { recordTrace } from "./system-traces";
import { AIContractError } from "./ai-contract";
import { generationBudget } from "./generation-budget";
import {
  ensureLessonConsistency,
  knowledgeContext,
  reviewConsistency,
} from "./learning-consistency";
export async function generateInteractive(
  db: DB,
  userId: string,
  lessonId: string,
  request: string,
  history: Row[] = [],
) {
  const lesson = await accessibleLesson(db, lessonId, userId);
  await requireUnlocked(db, lesson, userId);
  await ensureLessonConsistency(db, userId, lesson);
  const learningConsistency = await knowledgeContext(db, userId, lesson);
  if (!lesson.content?.trim())
    throw new HttpError(409, "Сначала подготовьте материал урока.");
  const original = await db.get(
    "SELECT prompt FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
    [lesson.id],
  );
  let feedback: string[] = [],
    source: InteractiveSource | undefined,
    provider = "",
    lceCheckId = "";
  const remaining = generationBudget();
  for (let pass = 0; pass < 2; pass++) {
    try {
      const generated = await aiWithFallback(
        "interactive",
        {
          request: request.slice(0, 2000),
          lesson: {
            title: lesson.title,
            content: lesson.content.slice(0, 18000),
          },
          originalPrompt: original?.prompt || "",
          recentQuestions: history
            .filter((m) => m.role === "user")
            .slice(-3)
            .map((m) => String(m.content).slice(0, 500)),
          feedback,
          learningConsistency,
          requestTimeoutMs: remaining(),
          schema: z.toJSONSchema(interactiveSchema),
        },
        true,
        interactiveSchema,
      );
      const candidate = validateInteractive(
        JSON.parse(generated.content),
        lesson.content,
        original?.prompt,
      );
      const review = await aiWithFallback(
        "interactive_review",
        {
          request,
          source: lesson.content.slice(0, 18000),
          originalPrompt: original?.prompt || "",
          component: candidate,
          learningConsistency,
          requestTimeoutMs: remaining(45000),
          schema: z.toJSONSchema(interactiveReviewSchema),
        },
        true,
        interactiveReviewSchema,
      );
      const decision = interactiveReviewSchema.parse(
        JSON.parse(review.content),
      );
      if (!decision.approved || decision.issues.length) {
        feedback = decision.issues.length
          ? decision.issues
          : ["Исправьте логику и учебную проверку."];
        console.warn("Interactive review rejected", {
          pass: pass + 1,
          issues: feedback,
        });
        continue;
      }
      const check = candidate.check;
      const aligned = await reviewConsistency(
        db,
        userId,
        lesson,
        {
          theory: lesson.content,
          exercises: [
            {
              id: "check",
              kind: check.kind,
              prompt: check.prompt,
              options: check.options,
              answerJson: JSON.stringify(
                check.kind === "number" ? Number(check.answer) : check.answer,
              ),
              hint: "Примените правило урока.",
              explanation: check.explanation,
              rubric: [],
              difficulty: 0.5,
            },
          ],
        },
        "interactive",
        candidate,
      );
      if (!aligned.approved) {
        feedback = [
          ...aligned.errors,
          ...aligned.report.violations.map((v) => v.detail),
        ];
        continue;
      }
      lceCheckId = aligned.id;
      source = candidate;
      provider = generated.provider;
      break;
    } catch (e) {
      if (e instanceof HttpError && !(e instanceof AIContractError)) throw e;
      feedback = [
        (e instanceof Error
          ? e.message
          : "Неверная структура компонента"
        ).slice(0, 700),
      ];
      console.warn("Interactive validation rejected", {
        pass: pass + 1,
        issues: feedback,
      });
    }
  }
  if (!source)
    throw new HttpError(
      422,
      "Компонент не прошёл проверку. Уточните механику игры и повторите запрос. Обычная практика доступна.",
    );
  const id = randomUUID(),
    adaptationId = randomUUID(),
    config = {
      ...source,
      runtime: interactiveRuntime,
      sourceHash: contentHash(lesson.content),
    };
  const version = await db.tx(async (tx) => {
    const previous = await tx.get(
      "SELECT id,version FROM personal_artifacts WHERE user_id=? AND lesson_id=? ORDER BY version DESC LIMIT 1",
      [userId, lesson.id],
    );
    const version = Number(previous?.version || 0) + 1;
    await tx.run(
      "INSERT INTO didapt_interventions(id,user_id,skill_id,action,problem,rationale,confidence,before_metrics,created_at,engine_version,status,lesson_id,trigger_attempt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        adaptationId,
        userId,
        lesson.skill_id,
        "Личная интерактивная игра",
        "Запрос ученика",
        request.slice(0, 500),
        0,
        JSON.stringify({ source: "explicit-request", tracksLearning: false }),
        Date.now(),
        3,
        "accepted",
        lesson.id,
        "manual",
      ],
    );
    await tx.run(
      "INSERT INTO personal_artifacts(id,user_id,lesson_id,adaptation_id,request,config,status,version,validation,created_at,previous_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        lesson.id,
        adaptationId,
        request.slice(0, 2000),
        JSON.stringify(config),
        "preview",
        version,
        JSON.stringify({
          runtime: interactiveRuntime,
          provider,
          requestedModel: requestedModel("interactive"),
          schema: "validated",
          code: "parsed",
          review: "passed",
          assessment: "separate-server-check",
          lceCheckId,
          sourceHash: config.sourceHash,
        }),
        Date.now(),
        previous?.id || null,
      ],
    );
    await recordTrace(
      tx,
      "AI Generator",
      "interactive",
      "completed",
      { lessonId: lesson.id },
      { runtime: interactiveRuntime, version },
    );
    await recordTrace(
      tx,
      "Verification Engine",
      "interactive",
      "completed",
      { worker: true },
      { reviewed: true, independentAssessment: true },
    );
    return version;
  });
  return {
    id,
    lessonId: lesson.id,
    title: source.title,
    status: "preview",
    version,
    runtime: interactiveRuntime,
    provider,
    requestedModel: requestedModel("interactive"),
  };
}
