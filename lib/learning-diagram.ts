import { randomUUID } from "node:crypto";
import { type DB, json } from "./db";
import { accessibleLesson, requireUnlocked } from "./service";
import { quickCards } from "./learning-experience";
import { aiWithFallback } from "./ai";
import { diagramSchema, type SavedDiagram } from "./diagram-contract";
import { contentHash } from "./didapt-rag";
import { z } from "zod";
import type { Row } from "./types";
export async function createLearningDiagram(
  db: DB,
  userId: string,
  lessonId: string,
  request: string,
  history: Row[] = [],
): Promise<SavedDiagram> {
  const lesson = await accessibleLesson(db, lessonId, userId);
  await requireUnlocked(db, lesson, userId);
  const result = await aiWithFallback(
    "diagram",
    {
      request: request.slice(0, 1000),
      recentQuestions: history
        .filter((m) => m.role === "user")
        .slice(-3)
        .map((m) => String(m.content).slice(0, 500)),
      lesson: { title: lesson.title, content: lesson.content.slice(0, 12000) },
      cards: quickCards(lesson.content),
      schema: z.toJSONSchema(diagramSchema),
    },
    true,
    diagramSchema,
  );
  return {
    ...diagramSchema.parse(JSON.parse(result.content)),
    id: randomUUID(),
    lessonId,
    sourceHash: contentHash(lesson.content),
    provider: result.provider,
  };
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
        });
        seen.add(d.id);
      }
    }
  return diagrams.slice(0, 6);
}
