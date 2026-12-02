import { randomUUID } from "node:crypto";
import { type DB, json } from "./db";
import { accessibleLesson, requireUnlocked } from "./service";
import { quickCards } from "./learning-experience";
import { aiWithFallback } from "./ai";
import { diagramSchema, type SavedDiagram } from "./diagram-contract";
import { contentHash } from "./didapt-rag";
import { z } from "zod";
import type { Row } from "./types";
import {
  diagramDraftSchema,
  diagramReviewSchema,
  diagramGroundingIssues,
} from "./diagram-quality";
import { requestedModel } from "./ai-settings";
import { HttpError } from "./auth";
import { generationBudget } from "./generation-budget";
import { AIContractError } from "./ai-contract";
import {
  ensureLessonConsistency,
  knowledgeContext,
  reviewConsistency,
} from "./learning-consistency";
export async function createLearningDiagram(
  db: DB,
  userId: string,
  lessonId: string,
  request: string,
  history: Row[] = [],
): Promise<SavedDiagram> {
  const lesson = await accessibleLesson(db, lessonId, userId);
  await requireUnlocked(db, lesson, userId);
  await ensureLessonConsistency(db, userId, lesson);
  const learningConsistency = await knowledgeContext(db, userId, lesson);
  const source = String(lesson.content || "").slice(0, 18000);
  if (!source.trim())
    throw new HttpError(409, "Сначала подготовьте материал урока.");
  let feedback: string[] = [];
  let previousDraft: unknown = null;
  const sourceExcerpts = source
    .split(/\n+/)
    .flatMap((line) => line.match(/.{1,450}/gu) || [])
    .filter((line) => line.trim().length >= 8);
  const remaining = generationBudget();
  for (let pass = 0; pass < 3; pass++) {
    try {
      const result = await aiWithFallback(
        "diagram",
        {
          request: request.slice(0, 1000),
          recentQuestions: history
            .filter((m) => m.role === "user")
            .slice(-3)
            .map((m) => String(m.content).slice(0, 500)),
          lesson: { title: lesson.title, content: source },
          sourceExcerpts,
          previousDraft,
          learningConsistency,
          cards: quickCards(lesson.content),
          feedback,
          requestTimeoutMs: remaining(),
          schema: z.toJSONSchema(diagramDraftSchema),
        },
        true,
        diagramDraftSchema,
      );
      const draft = diagramDraftSchema.parse(JSON.parse(result.content));
      previousDraft = draft;
      feedback = diagramGroundingIssues(draft, source);
      if (!feedback.length) {
        const review = await aiWithFallback(
          "diagram_review",
          {
            request,
            recentQuestions: history
              .filter((m) => m.role === "user")
              .slice(-3)
              .map((m) => String(m.content).slice(0, 500)),
            source,
            diagram: draft,
            learningConsistency,
            requestTimeoutMs: remaining(45000),
            schema: z.toJSONSchema(diagramReviewSchema),
          },
          true,
          diagramReviewSchema,
        );
        const judgment = diagramReviewSchema.parse(JSON.parse(review.content));
        if (!judgment.approved || judgment.issues.length)
          feedback = judgment.issues.length
            ? judgment.issues
            : ["Уточните смысл и направление связей."];
      }
      if (feedback.length) {
        console.warn("Diagram quality rejected", {
          pass: pass + 1,
          issues: feedback,
        });
        continue;
      }
      const aligned = await reviewConsistency(
        db,
        userId,
        lesson,
        { theory: lesson.content, exercises: [] },
        "diagram",
        draft,
      );
      if (!aligned.approved) {
        feedback = [
          ...aligned.errors,
          ...aligned.report.violations.map((v) => v.detail),
        ];
        continue;
      }
      const { evidence: _evidence, ...diagram } = draft;
      return {
        ...diagramSchema.parse(diagram),
        id: randomUUID(),
        lessonId,
        sourceHash: contentHash(lesson.content),
        provider: result.provider,
        requestedModel: requestedModel("diagram"),
        reviewed: true,
      };
    } catch (e) {
      if (!(e instanceof AIContractError)) throw e;
      feedback = e.issues
        .map((issue) => `${issue.path}: ${issue.message}`.slice(0, 300))
        .slice(0, 8);
      previousDraft = e.candidate;
      console.warn("Diagram structure rejected", {
        pass: pass + 1,
        issues: feedback,
      });
    }
  }
  throw new HttpError(
    422,
    "Схема не прошла проверку связей с материалом. Уточните, какую часть темы показать, и повторите запрос.",
  );
}
export async function diagramsForLesson(db: DB, userId: string, lesson: Row) {
  const messages = await db.all(
    "SELECT actions FROM assistant_messages WHERE user_id=? AND (scope=? OR scope='workspace') AND role='assistant' ORDER BY created_at DESC LIMIT 60",
    [userId, lesson.course_id],
  );
  const diagrams: SavedDiagram[] = [],
    seen = new Set<string>();
  for (const message of messages)
    for (const action of json(message.actions, [])) {
      const d = action.diagram;
      if (
        action.status !== "created" ||
        d?.lessonId !== lesson.id ||
        d.sourceHash !== contentHash(lesson.content) ||
        seen.has(d.id)
      )
        continue;
      const parsed = diagramSchema.safeParse(
        d &&
          Object.fromEntries(
            Object.entries(d).filter(([k]) =>
              ["title", "type", "summary", "nodes", "edges"].includes(k),
            ),
          ),
      );
      if (parsed.success) {
        diagrams.push({
          ...parsed.data,
          id: d.id,
          lessonId: lesson.id,
          sourceHash: d.sourceHash,
          provider: d.provider,
          requestedModel: d.requestedModel,
          reviewed: d.reviewed,
        });
        seen.add(d.id);
      }
    }
  return diagrams.slice(0, 6);
}
