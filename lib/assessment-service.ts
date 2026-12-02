import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB } from "./db";
import { accessibleCourse } from "./service";
import { HttpError } from "./auth";
import { json } from "./db";
import { initialModel } from "./didapt";
export async function saveAssessment(
  db: DB,
  userId: string,
  courseId: string,
  input: unknown,
) {
  await accessibleCourse(db, courseId, userId);
  const { attemptIds } = z
    .object({ attemptIds: z.array(z.string().uuid()).min(1).max(50) })
    .parse(input);
  const unique = [...new Set(attemptIds)];
  const attempts = await db.all(
    `SELECT a.id,a.exercise_id,a.score,a.created_at FROM exercise_attempts a JOIN exercises e ON e.id=a.exercise_id JOIN lessons l ON l.id=e.lesson_id WHERE a.user_id=? AND l.course_id=? AND a.id IN (${unique.map(() => "?").join(",")})`,
    [userId, courseId, ...unique],
  );
  if (attempts.length !== unique.length)
    throw new HttpError(
      400,
      "All test responses must belong to this course and your account.",
    );
  const latest = new Map<string, { score: number; created_at: number }>();
  for (const a of attempts) {
    const old = latest.get(a.exercise_id);
    if (!old || a.created_at > old.created_at)
      latest.set(a.exercise_id, { score: a.score, created_at: a.created_at });
  }
  const score =
    [...latest.values()].reduce((s, v) => s + v.score, 0) / latest.size;
  const id = randomUUID();
  await db.tx(async (tx) => {
    await tx.run(
      "INSERT INTO test_results(id,user_id,test_id,score,created_at) VALUES(?,?,?,?,?)",
      [id, userId, `${courseId}-test`, score, Date.now()],
    );
    const skills = await tx.all(
      `SELECT DISTINCT a.skill_id FROM exercise_attempts a WHERE a.user_id=? AND a.id IN (${unique.map(() => "?").join(",")})`,
      [userId, ...unique],
    );
    for (const s of skills) {
      const old = await tx.get(
        "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
        [userId, s.skill_id],
      );
      if (old) {
        const m = json(old.model, initialModel());
        m.assessmentChecks = (m.assessmentChecks || 0) + 1;
        await tx.run(
          "UPDATE user_skills SET model=? WHERE user_id=? AND skill_id=?",
          [JSON.stringify(m), userId, s.skill_id],
        );
      }
    }
  });
  return { id, score, questions: latest.size };
}
