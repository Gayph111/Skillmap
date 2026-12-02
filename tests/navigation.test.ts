import { test } from "node:test";
import assert from "node:assert/strict";
import { nextLearningSkill } from "../lib/learning-navigation";
import type { Course } from "../lib/types";
test("Continue resumes an unfinished practiced lesson instead of returning to a completed one", () => {
  const course = {
    lessons: [
      { id: "one", completed: true },
      { id: "two", completed: false },
      { id: "three", completed: false },
    ],
    skills: [
      { id: "s1", lesson_id: "one", status: "Needs Review" },
      { id: "s2", lesson_id: "two", status: "Practice" },
      { id: "s3", lesson_id: "three", status: "Locked" },
    ],
  } as Pick<Course, "lessons" | "skills">;
  assert.equal(nextLearningSkill(course)?.lesson_id, "two");
  course.lessons[1].completed = true;
  assert.equal(nextLearningSkill(course), undefined);
  course.skills[2].status = "Available";
  assert.equal(nextLearningSkill(course)?.lesson_id, "three");
  course.lessons[2].completed = true;
  assert.equal(nextLearningSkill(course), undefined);
});
