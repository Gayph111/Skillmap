import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { HttpError } from "./auth";
import {
  accessibleLesson,
  requireUnlocked,
  enroll,
  courseView,
} from "./service";
import { serverEvent } from "./learning-events";
import { saveBoardCard } from "./study-service";
export async function completeLesson(db: DB, userId: string, input: unknown) {
  const a = z
    .object({
      lessonId: z.string().max(100),
      duration: z
        .number()
        .min(0)
        .transform((value) => Math.min(1800, Math.floor(value))),
    })
    .parse(input);
  const lesson = await accessibleLesson(db, a.lessonId, userId);
  await requireUnlocked(db, lesson, userId);
  const passed = await db.get(
    "SELECT a.id FROM exercise_attempts a JOIN exercises e ON e.id=a.exercise_id WHERE a.user_id=? AND e.lesson_id=? AND a.score>=0.6 AND (e.phase IS NULL OR e.phase IN ('control','lesson_transfer')) AND (e.id NOT LIKE 'active-%' OR e.id LIKE 'active-transfer-%')",
    [userId, lesson.id],
  );
  if (!passed)
    throw new HttpError(409, "Complete a practice check before moving on.");
  await db.tx(async (tx) => {
    await enroll(tx, userId, lesson.course_id);
    // An atomic insert makes retries/concurrent clicks award completion only once.
    const created = await tx.get(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?) ON CONFLICT(user_id,lesson_id) DO NOTHING RETURNING completed_at",
      [userId, lesson.id, Date.now()],
    );
    if (created) {
      await serverEvent(tx, userId, lesson, "activity_completed", {
        duration_seconds: Math.min(a.duration, 1800),
      });
      const profile = await tx.get(
        "SELECT timezone FROM profiles WHERE user_id=?",
        [userId],
      );
      const fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: profile?.timezone || "Asia/Yakutsk",
      });
      const today = fmt.format(Date.now()),
        yesterday = fmt.format(Date.now() - 86400000);
      const u = await tx.get(
        "SELECT last_active,streak FROM users WHERE id=?",
        [userId],
      );
      const streak =
        u?.last_active === today
          ? u.streak
          : u?.last_active === yesterday
            ? u.streak + 1
            : 1;
      await tx.run(
        "UPDATE users SET xp=xp+30,streak=?,last_active=? WHERE id=?",
        [streak, today, userId],
      );
      await tx.run(
        "INSERT INTO learning_sessions(id,user_id,lesson_id,duration,created_at) VALUES(?,?,?,?,?)",
        [
          randomUUID(),
          userId,
          lesson.id,
          Math.min(a.duration, 1800),
          Date.now(),
        ],
      );
      const count = await tx.get(
        "SELECT COUNT(*) AS n FROM lesson_progress WHERE user_id=?",
        [userId],
      );
      const awards = await tx.all(
        "SELECT id FROM achievements WHERE threshold<=?",
        [count?.n],
      );
      for (const award of awards)
        await tx.run(
          "INSERT INTO user_achievements(user_id,achievement_id,earned_at) VALUES(?,?,?) ON CONFLICT(user_id,achievement_id) DO NOTHING",
          [userId, award.id, Date.now()],
        );
    }
    await saveBoardCard(
      tx,
      userId,
      lesson,
      Number(
        created?.completed_at ??
          (await tx.get(
            "SELECT completed_at FROM lesson_progress WHERE user_id=? AND lesson_id=?",
            [userId, lesson.id],
          ))!.completed_at,
      ),
    );
  });
  return courseView(db, lesson.course_id, userId);
}
