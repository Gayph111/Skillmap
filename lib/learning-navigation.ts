import type { Course } from "./types";
export function nextLearningSkill(course: Pick<Course, "lessons" | "skills">) {
  const lesson = course.lessons.find(
    (l) =>
      !l.completed &&
      course.skills.some((s) => s.lesson_id === l.id && s.status !== "Locked"),
  );
  return lesson
    ? course.skills.find((s) => s.lesson_id === lesson.id)
    : undefined;
}
