import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { recordDelayedCheck } from "./didapt-runtime";
import { z } from "zod";
import type { DB } from "./db";
import { json } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { aiWithFallback } from "./ai";
import {
  accessibleLesson,
  requireUnlocked,
  parseExercise,
  publicExercise,
} from "./service";
import {
  experienceSchema,
  publicExperience,
  quickCards,
  labFor,
} from "./learning-experience";

const hash = (l: Row) =>
  createHash("sha256")
    .update(`active-v1:${l.title}:${l.content}`)
    .digest("hex");
async function cached(db: DB, lesson: Row) {
  const row = await db.get(
    "SELECT * FROM lesson_experiences WHERE lesson_id=? AND source_hash=?",
    [lesson.id, hash(lesson)],
  );
  if (!row) return null;
  const pack = experienceSchema.safeParse(json(row.config));
  return pack.success ? { pack: pack.data, provider: row.provider } : null;
}
export async function studyView(db: DB, lesson: Row, userId: string) {
  const stored = await cached(db, lesson);
  const course = await db.get("SELECT title,goal FROM courses WHERE id=?", [
    lesson.course_id,
  ]);
  return {
    experience: stored ? publicExperience(stored.pack) : null,
    provider: stored?.provider,
    cards: stored?.pack.cards || quickCards(lesson.content),
    lab: labFor(lesson as any, course as any),
    note: (await db.get(
      "SELECT body,revision,updated_at FROM learning_notes WHERE user_id=? AND lesson_id=?",
      [userId, lesson.id],
    )) || { body: "", revision: 0 },
    state: json(
      (
        await db.get(
          "SELECT state FROM learning_activity WHERE user_id=? AND lesson_id=?",
          [userId, lesson.id],
        )
      )?.state,
    ),
  };
}
const preparing = new Map<string, Promise<void>>();
export async function prepareExperience(db: DB, lesson: Row, userId: string) {
  if (!(await cached(db, lesson))) {
    const key = `${lesson.id}:${hash(lesson)}`;
    let work = preparing.get(key);
    if (!work) {
      work = (async () => {
        const course = await db.get(
          "SELECT title,goal FROM courses WHERE id=?",
          [lesson.course_id],
        );
        const raw = await db.get(
          "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
          [lesson.id],
        );
        if (!raw) throw new HttpError(404, "Для урока пока нет задания.");
        const result = await aiWithFallback(
          "lesson",
          {
            lesson: { title: lesson.title, content: lesson.content },
            course,
            exercise: parseExercise(raw),
            sourceCards: quickCards(lesson.content),
            labKind: labFor(lesson as any, course as any),
            schema: z.toJSONSchema(experienceSchema),
          },
          true,
          experienceSchema,
        );
        let output: unknown;
        try {
          output = JSON.parse(result.content);
        } catch {
          throw new HttpError(
            503,
            "Наставник не смог подготовить задания. Конспект и основная практика доступны; подготовку можно повторить.",
          );
        }
        const parsed = experienceSchema.safeParse(output);
        if (!parsed.success)
          throw new HttpError(
            503,
            "Задания не прошли проверку качества. Конспект и основная практика доступны; подготовку можно повторить.",
          );
        const pack = parsed.data;
        await db.run(
          "INSERT INTO lesson_experiences(lesson_id,source_hash,config,provider,created_at) VALUES(?,?,?,?,?) ON CONFLICT(lesson_id) DO UPDATE SET source_hash=excluded.source_hash,config=excluded.config,provider=excluded.provider,created_at=excluded.created_at",
          [
            lesson.id,
            hash(lesson),
            JSON.stringify(pack),
            result.provider,
            Date.now(),
          ],
        );
        // A completed lesson may have acquired a source-only summary before its active version was ready.
        await db.run("UPDATE board_cards SET summary=? WHERE lesson_id=?", [
          JSON.stringify(pack.cards),
          lesson.id,
        ]);
      })();
      preparing.set(key, work);
      work.finally(() => preparing.delete(key)).catch(() => {});
    }
    await work;
  }
  return studyView(db, lesson, userId);
}

export async function saveBoardCard(
  db: DB,
  userId: string,
  lesson: Row,
  completedAt = Date.now(),
) {
  const pack = await cached(db, lesson);
  await db.run(
    "INSERT INTO board_cards(user_id,lesson_id,summary,review_due_at,created_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,lesson_id) DO NOTHING",
    [
      userId,
      lesson.id,
      JSON.stringify(pack?.pack.cards || quickCards(lesson.content)),
      completedAt + 86400000,
      completedAt,
    ],
  );
}

export async function boardView(db: DB, userId: string) {
  const missing = await db.all(
    "SELECT l.*,lp.completed_at FROM lesson_progress lp JOIN lessons l ON l.id=lp.lesson_id LEFT JOIN board_cards b ON b.lesson_id=lp.lesson_id AND b.user_id=lp.user_id WHERE lp.user_id=? AND b.lesson_id IS NULL",
    [userId],
  );
  for (const lesson of missing)
    await saveBoardCard(db, userId, lesson, lesson.completed_at);
  const rows = await db.all(
    "SELECT b.*,l.title,l.course_id,c.title AS course_title,n.body AS note,n.revision AS note_revision FROM board_cards b JOIN lessons l ON l.id=b.lesson_id JOIN courses c ON c.id=l.course_id LEFT JOIN learning_notes n ON n.lesson_id=b.lesson_id AND n.user_id=b.user_id WHERE b.user_id=? ORDER BY b.pinned DESC,b.created_at DESC",
    [userId],
  );
  const notes = await db.all(
    "SELECT n.*,l.title,l.course_id,c.title AS course_title FROM learning_notes n JOIN lessons l ON l.id=n.lesson_id JOIN courses c ON c.id=l.course_id WHERE n.user_id=? AND n.body<>'' ORDER BY n.updated_at DESC",
    [userId],
  );
  return {
    cards: rows.map((r): Row => ({
      ...r,
      summary: json(r.summary, []),
      pinned: !!r.pinned,
    })),
    notes,
    due: rows.filter((r) => r.review_due_at <= Date.now()).length,
  };
}

export async function studyAction(
  db: DB,
  userId: string,
  lessonId: string,
  input: unknown,
): Promise<Row> {
  const lesson = await accessibleLesson(db, lessonId, userId);
  await requireUnlocked(db, lesson, userId);
  const a = z
    .discriminatedUnion("action", [
      z
        .object({
          action: z.literal("stage"),
          stage: z.number().int().min(0).max(5),
        })
        .strict(),
      z
        .object({
          action: z.literal("check"),
          kind: z.enum(["prediction", "mistake", "recall"]),
          answer: z.number().int().min(0).max(3),
        })
        .strict(),
      z
        .object({
          action: z.literal("note"),
          body: z.string().max(6000),
          revision: z.number().int().min(0),
        })
        .strict(),
      z.object({ action: z.literal("pin"), pinned: z.boolean() }).strict(),
    ])
    .parse(input);
  if (a.action === "note") {
    return db.tx(async (tx) => {
      const old = await tx.get(
        "SELECT * FROM learning_notes WHERE user_id=? AND lesson_id=?",
        [userId, lesson.id],
      );
      if ((old?.revision || 0) !== a.revision)
        throw new HttpError(
          409,
          "Заметка изменена в другой вкладке. Обновите страницу перед сохранением.",
        );
      const revision = a.revision + 1;
      await tx.run(
        "INSERT INTO learning_notes(user_id,lesson_id,body,revision,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,lesson_id) DO UPDATE SET body=excluded.body,revision=excluded.revision,updated_at=excluded.updated_at",
        [userId, lesson.id, a.body.trim(), revision, Date.now()],
      );
      return { body: a.body.trim(), revision };
    });
  }
  if (a.action === "pin") {
    const card = await db.get(
      "SELECT lesson_id FROM board_cards WHERE user_id=? AND lesson_id=?",
      [userId, lesson.id],
    );
    if (!card)
      throw new HttpError(404, "Шпаргалка появится после завершения урока.");
    await db.run(
      "UPDATE board_cards SET pinned=? WHERE user_id=? AND lesson_id=?",
      [a.pinned ? 1 : 0, userId, lesson.id],
    );
    return { pinned: a.pinned };
  }
  const stored = a.action === "check" ? await cached(db, lesson) : null;
  if (
    a.action === "check" &&
    (!stored || a.answer >= stored.pack[a.kind].options.length)
  )
    throw new HttpError(409, "Сначала подготовьте задания урока.");
  return db.tx(async (tx) => {
    const state = json(
      (
        await tx.get(
          "SELECT state FROM learning_activity WHERE user_id=? AND lesson_id=?",
          [userId, lesson.id],
        )
      )?.state,
    );
    let feedback: Row = {};
    if (a.action === "stage") state.stage = a.stage;
    else {
      const q = stored!.pack[a.kind];
      const correct = q.answerIndex === a.answer;
      feedback = {
        correct,
        explanation: q.explanation,
        answerIndex: q.answerIndex,
      };
      state[a.kind] = {
        correct,
        answer: a.answer,
        attempts: (state[a.kind]?.attempts || 0) + 1,
        at: Date.now(),
      };
      if (a.kind === "recall") {
        const card = await tx.get(
          "SELECT * FROM board_cards WHERE user_id=? AND lesson_id=?",
          [userId, lesson.id],
        );
        if (!card)
          throw new HttpError(
            409,
            "Повторение доступно после завершения урока.",
          );
        if (card.review_due_at <= Date.now()) {
          await recordDelayedCheck(
            tx,
            userId,
            lesson,
            q,
            correct,
            randomUUID(),
            a.answer,
          );
          const count = card.review_count + (correct ? 1 : 0);
          const next =
            Date.now() +
            (correct ? Math.min(14, 2 ** count) * 86400000 : 600000);
          await tx.run(
            "UPDATE board_cards SET review_due_at=?,review_count=? WHERE user_id=? AND lesson_id=?",
            [next, count, userId, lesson.id],
          );
          feedback.reviewDueAt = next;
          await tx.run(
            "UPDATE review_schedules SET due_at=?,interval_days=? WHERE user_id=? AND skill_id=?",
            [next, (next - Date.now()) / 86400000, userId, lesson.skill_id],
          );
        }
      }
    }
    await tx.run(
      "INSERT INTO learning_activity(user_id,lesson_id,state,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,lesson_id) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at",
      [userId, lesson.id, JSON.stringify(state), Date.now()],
    );
    return { state, ...feedback };
  });
}

export async function activeExercise(
  db: DB,
  userId: string,
  lesson: Row,
  kind: "teach" | "transfer",
) {
  const stored = await cached(db, lesson);
  if (!stored) throw new HttpError(409, "Сначала подготовьте задания урока.");
  const id = `active-${kind}-${createHash("sha256")
    .update(`${userId}:${lesson.id}:${hash(lesson)}:${kind}`)
    .digest("hex")
    .slice(0, 48)}`;
  const pack = stored.pack;
  const ex =
    kind === "teach"
      ? {
          kind: "explain",
          prompt: pack.teachBack.prompt,
          options: [],
          answer: "",
          hint: "Объясните правило, приведите свой пример и покажите, как проверить результат.",
          explanation: "Проверьте объяснение по правилу и примеру из урока.",
          rubric: pack.teachBack.rubric,
        }
      : { ...pack.transfer, rubric: [] };
  const answer =
    ex.kind === "number" ? Number(ex.answer.replace(",", ".")) : ex.answer;
  await db.run(
    "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    [
      id,
      lesson.id,
      ex.kind,
      ex.prompt,
      JSON.stringify(ex.options),
      JSON.stringify(answer),
      ex.hint,
      ex.explanation,
      JSON.stringify(ex.rubric),
      0.55,
      userId,
    ],
  );
  return publicExercise(
    (await db.get("SELECT * FROM exercises WHERE id=? AND user_id=?", [
      id,
      userId,
    ]))!,
  );
}
