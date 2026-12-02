import { database } from "../lib/db";
import { contentHash } from "../lib/didapt-rag";
async function main() {
  const [lessonId, confirmation] = process.argv.slice(2);
  if (!lessonId || confirmation !== "--reviewed")
    throw Error(
      "После содержательной проверки материала: node --env-file=.env.local --import tsx scripts/approve-learning-source.ts LESSON_ID --reviewed",
    );
  const db = await database(),
    lesson = await db.get("SELECT * FROM lessons WHERE id=?", [lessonId]);
  if (!lesson) throw Error("Урок не найден.");
  await db.run(
    "INSERT INTO approved_learning_sources(id,skill_id,lesson_id,title,content,source_hash,origin,approved_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,source_hash=excluded.source_hash,approved_at=excluded.approved_at",
    [
      `lesson:${lesson.id}`,
      lesson.skill_id,
      lesson.id,
      lesson.title,
      lesson.content,
      contentHash(lesson.content),
      "Материал урока, проверенный владельцем локального проекта",
      Date.now(),
    ],
  );
  console.log(
    JSON.stringify({
      lessonId: lesson.id,
      title: lesson.title,
      approved: true,
    }),
  );
}
main().catch((e) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
