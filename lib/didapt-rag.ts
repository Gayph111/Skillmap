import { createHash } from "node:crypto";
import type { DB } from "./db";
import type { Row } from "./types";
import { demoCourses } from "./content";
export const contentHash = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export async function retrieveApproved(db: DB, lesson: Row) {
  // Only the shipped, authored material is implicitly approved. AI courses are not.
  const seed = demoCourses[lesson.course_id as keyof typeof demoCourses];
  const topic = seed?.topics[lesson.position];
  if (topic && topic.body === lesson.content)
    await db.run(
      "INSERT INTO approved_learning_sources(id,skill_id,lesson_id,title,content,source_hash,origin,approved_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        `lesson:${lesson.id}`,
        lesson.skill_id,
        lesson.id,
        lesson.title,
        lesson.content,
        contentHash(lesson.content),
        "Встроенный авторский материал SkillMap",
        Date.now(),
      ],
    );
  const sources = await db.all(
    "SELECT * FROM approved_learning_sources WHERE skill_id=? AND lesson_id=? ORDER BY approved_at DESC LIMIT 4",
    [lesson.skill_id, lesson.id],
  );
  return sources.filter(
    (s) =>
      s.source_hash === contentHash(s.content) &&
      s.source_hash === contentHash(lesson.content),
  );
}
