import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeGoal,
  makeBrief,
  diagnose,
  questionsFor,
  publicQuestions,
  assertCourseMatchesBrief,
} from "../lib/intake";
import { demoCourses } from "../lib/content";
import { DemoAIProvider } from "../lib/ai";
const config = {
  goal: "Физка ОГЭ",
  intent: "exam" as const,
  target: "Подготовиться на 4",
  level: "beginner" as const,
  minutes: 20,
  deadline: "",
};
test("Typos preserve the exam goal; a project cannot replace exam preparation", () => {
  assert.equal(normalizeGoal(config.goal), "Физика ОГЭ");
  const brief = makeBrief(config);
  assert.equal(brief.title, "Подготовка к ОГЭ по физике");
  assert.equal(brief.originalGoal, "Физка ОГЭ");
  assert.throws(() => makeBrief({ ...config, intent: "project" }));
  assert.throws(() =>
    assertCourseMatchesBrief(
      { ...demoCourses.python, title: "Физика с нуля: подставка для телефона" },
      brief,
    ),
  );
  assert.throws(() =>
    assertCourseMatchesBrief(
      { ...demoCourses.python, title: "Физика ОГЭ: подставка для телефона" },
      brief,
    ),
  );
});
test("Placement uses server answers, reports gaps, never invents advanced mastery", () => {
  const questions = questionsFor(config.goal);
  assert.equal(questions.length, 5);
  assert.ok(
    publicQuestions(config.goal).every(
      (q) => !("correct" in q) && !("explanation" in q),
    ),
  );
  const answers = Object.fromEntries(questions.map((q) => [q.id, q.correct]));
  const result = diagnose(config.goal, answers, false, "advanced");
  assert.equal(result.score, 5);
  assert.equal(result.level, "intermediate");
  answers.speed = 2;
  assert.deepEqual(
    diagnose(config.goal, answers, false, "beginner").weakAreas,
    ["Механика"],
  );
  assert.throws(() => diagnose(config.goal, {}, false, "beginner"));
  assert.throws(() =>
    diagnose(config.goal, { ...answers, speed: 99 }, false, "beginner"),
  );
  assert.throws(() =>
    diagnose(config.goal, { ...answers, forged: 0 }, false, "beginner"),
  );
  const skipped = diagnose(config.goal, {}, true, "advanced");
  assert.equal(skipped.basis, "self-report");
  assert.equal(skipped.total, 0);
  assert.equal(skipped.level, "advanced");
});
test("Demo does not substitute an arbitrary course for an exam or unknown subject", async () => {
  const demo = new DemoAIProvider();
  await assert.rejects(() => demo.complete("planner", { goal: "Физика ОГЭ" }));
  await assert.rejects(() => demo.complete("planner", { goal: "Рисование" }));
});
test("Russian starter courses preserve closed-answer consistency and code semantics", () => {
  for (const course of Object.values(demoCourses)) {
    assert.match(course.title, /[а-яё]/i);
    for (const topic of course.topics) {
      assert.match(topic.body, /[а-яё]/i);
      if (topic.kind === "choice")
        assert.ok(topic.options?.includes(topic.answer));
      if (topic.kind === "multi" || topic.kind === "ordering")
        assert.ok(
          topic.answer.every((a: string) => topic.options?.includes(a)),
        );
    }
  }
  assert.equal(demoCourses.python.topics[8].answer, "print(sum([10, 20, 30]))");
});
