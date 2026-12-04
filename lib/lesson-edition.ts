import { randomUUID } from "node:crypto";
import { z } from "zod";
import { aiWithFallback } from "./ai";
import { parseModelJSON } from "./ai-contract";
import { HttpError } from "./auth";
import type { DB } from "./db";
import { generationBudget } from "./generation-budget";
import { ensureLessonConsistency, lceHash } from "./learning-consistency";
import {
  lessonEditionReviewSchema,
  lessonEditionSchema,
  type LessonEdition,
} from "./lesson-edition-contract";
import type { Row } from "./types";

function savedEdition(db: DB, userId: string, lessonId: string) {
  return db.get(
    "SELECT id,source_hash,body FROM personal_lesson_editions WHERE user_id=? AND lesson_id=?",
    [userId, lessonId],
  );
}

export async function lessonEdition(
  db: DB,
  userId: string,
  lesson: Row,
): Promise<LessonEdition | null> {
  const saved = await savedEdition(db, userId, lesson.id);
  if (!saved || saved.source_hash !== lceHash(lesson.content)) return null;
  return { id: saved.id, lessonId: lesson.id, body: saved.body };
}

export async function editLesson(
  db: DB,
  userId: string,
  lesson: Row,
  request: string,
): Promise<LessonEdition> {
  if (!lesson.content?.trim())
    throw new HttpError(409, "Сначала подготовьте материал урока.");
  const remaining = generationBudget(225000);
  await ensureLessonConsistency(db, userId, lesson);
  const sourceHash = lceHash(lesson.content);
  const saved = await savedEdition(db, userId, lesson.id);
  const current =
    saved?.source_hash === sourceHash ? saved.body : lesson.content;
  const practice = await db.all(
    "SELECT prompt FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 8",
    [lesson.id],
  );
  const input = {
    request,
    title: lesson.title,
    source: lesson.content,
    previousEdition: current === lesson.content ? null : current,
    practicePrompts: practice.map((row) => row.prompt),
  };
  let candidate: string | null = null;
  let issues: string[] = [];
  for (let pass = 0; pass < 2; pass++) {
    const drafted = await aiWithFallback(
      "personal_lesson",
      {
        ...input,
        candidate,
        issues,
        schema: z.toJSONSchema(lessonEditionSchema),
        requestTimeoutMs: remaining(80000),
      },
      true,
      lessonEditionSchema,
    );
    candidate = lessonEditionSchema.parse(parseModelJSON(drafted.content)).body;
    if (
      candidate.replace(/\s+/g, " ").trim() ===
      current.replace(/\s+/g, " ").trim()
    ) {
      issues = [
        "Текст совпадает с текущей версией. Выполните запрошенное изменение в самом тексте.",
      ];
      continue;
    }
    const reviewed = await aiWithFallback(
      "personal_lesson_review",
      {
        ...input,
        candidate,
        schema: z.toJSONSchema(lessonEditionReviewSchema),
        requestTimeoutMs: remaining(80000),
      },
      true,
      lessonEditionReviewSchema,
    );
    const review = lessonEditionReviewSchema.parse(
      parseModelJSON(reviewed.content),
    );
    if (review.approved && !review.issues.length) {
      const body = candidate,
        id = randomUUID();
      return db.tx(async (tx) => {
        const fresh = await tx.get(
          "SELECT content FROM lessons WHERE id=?" +
            (process.env.DATABASE_URL?.startsWith("postgres")
              ? " FOR UPDATE"
              : ""),
          [lesson.id],
        );
        if (!fresh || lceHash(fresh.content) !== sourceHash)
          throw new HttpError(
            409,
            "Материал урока обновился. Повторите запрос для новой версии.",
          );
        const changed = await tx.get(
          "INSERT INTO personal_lesson_editions(user_id,lesson_id,id,source_hash,body,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,lesson_id) DO UPDATE SET id=excluded.id,source_hash=excluded.source_hash,body=excluded.body,updated_at=excluded.updated_at WHERE personal_lesson_editions.id=? RETURNING id",
          [
            userId,
            lesson.id,
            id,
            sourceHash,
            body,
            Date.now(),
            saved?.id || "",
          ],
        );
        if (!changed)
          throw new HttpError(
            409,
            "У урока уже есть более свежая правка. Повторите запрос, чтобы продолжить с неё.",
          );
        return { id, lessonId: lesson.id, body };
      });
    }
    issues = review.issues.length
      ? review.issues
      : ["Исправьте соответствие запросу и исходному объяснению."];
  }
  throw new HttpError(
    422,
    "Новый вариант урока пока не прошёл проверку. Текущая версия доступна.",
  );
}
