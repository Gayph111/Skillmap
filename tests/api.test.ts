import {prepareTestAnswer} from "./helpers/learning";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = process.env.TEST_URL || "http://127.0.0.1:3001";
async function request(path: string, body?: any, cookie = "", origin = base) {
  await prepareTestAnswer(base,path,body,cookie,origin);
  const response = await fetch(base + "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined
        ? {}
        : { "Content-Type": "application/json", Origin: origin }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: any;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { response, data };
}
test("Full learning flow, security boundaries, adaptation and rollback", async () => {
  const unauth = await request("dashboard");
  assert.equal(unauth.response.status, 401);
  const foreign = await request(
    "auth/demo",
    {},
    "",
    "https://untrusted.example",
  );
  assert.equal(foreign.response.status, 403);
  const email = `qa-${randomUUID()}@example.test`;
  const register = await request("auth/register", {
    email,
    password: "SkillMap-test-pass",
    name: "QA Learner",
  });
  assert.equal(register.response.status, 200);
  const cookie = register.response.headers.get("set-cookie")!.split(";")[0];
  const dashboard = await request("dashboard", undefined, cookie);
  assert.equal(dashboard.data.courses.length, 5);
  assert.equal(dashboard.data.courses.filter((c: any) => c.enrolled).length, 0);
  assert.equal(dashboard.data.plan.items.length, 0);
  await request("courses/python/enroll", {}, cookie);
  const python = dashboard.data.courses.find((c: any) => c.id === "python");
  assert.equal(python.skills[0].status, "Available");
  assert.equal(python.skills[1].status, "Locked");
  assert.equal("answer" in python.lessons[0].exercises[0], false);
  assert.equal(
    (await request("lessons/python-l1", undefined, cookie)).response.status,
    409,
  );
  assert.equal(
    (
      await request(
        "complete",
        { lessonId: "python-l0", duration: 180 },
        cookie,
      )
    ).response.status,
    409,
  );
  const input = {
    exerciseId: "python-e0",
    requestId: randomUUID(),
    answer: "5",
    hints: 0,
    latency: 25,
    readTime: 60,
    confidence: 0.7,
  };
  const result = await request("attempts", input, cookie);
  assert.equal(result.data.score, 1);
  assert.ok(result.data.mastery < 75);
  const again = await request("attempts", input, cookie);
  assert.equal(again.data.xp, result.data.xp);
  assert.equal(
    (await request("analytics", undefined, cookie)).data.attempts,
    1,
  );
  const completion = await request(
    "complete",
    { lessonId: "python-l0", duration: 180.645 },
    cookie,
  );
  assert.equal(completion.data.progress, 10);
  assert.equal(completion.data.skills[1].status, "Available");
  await request("complete", { lessonId: "python-l0", duration: 180 }, cookie);
  assert.equal((await request("me", undefined, cookie)).data.user.xp, 50);
  let adaptive: any;
  for (let i = 0; i < 3; i++) {
    adaptive = await request(
      "attempts",
      {
        exerciseId: "python-e1",
        requestId: randomUUID(),
        answer: ['"5"'],
        hints: 0,
        latency: 25,
        readTime: 80,
        confidence: 0.8,
      },
      cookie,
    );
  }
  assert.equal(adaptive.data.intervention.action, "Micro Lesson");
  const second = await request("auth/demo", {});
  const secondCookie = second.response.headers.get("set-cookie")!.split(";")[0];
  const secondMap = (await request("courses/python", undefined, secondCookie))
    .data;
  assert.equal(secondMap.skills.length, 10);
  assert.equal(secondMap.skills[0].status, "Available");
  assert.equal(secondMap.skills[1].dependencies.length, 1);
  const privatePractice = await request(
    "practice",
    {
      lessonId: "python-l0",
      selection: "A variable connects a name to a value.",
    },
    cookie,
  );
  assert.equal(privatePractice.response.status, 200);
  assert.equal(
    (
      await request("lessons/python-l0", undefined, secondCookie)
    ).data.lesson.exercises.some(
      (exercise: any) => exercise.id === privatePractice.data.id,
    ),
    false,
  );
  assert.equal(
    (
      await request(
        "attempts",
        {
          ...input,
          exerciseId: privatePractice.data.id,
          requestId: randomUUID(),
        },
        secondCookie,
      )
    ).response.status,
    404,
  );
  const lab = await request(
    "lab",
    {
      skillId: "unity-s3",
      problem: "misconception",
      level: "beginner",
      mistakes: "Wrong vector length",
    },
    cookie,
  );
  assert.equal(lab.response.status, 200);
  assert.equal(lab.data.component.config.type, "VectorPlayground");
  const id = lab.data.component.id;
  const preview = await fetch(base + "/api/components/" + id + "/preview", {
    headers: { Cookie: cookie },
  });
  assert.equal(preview.status, 200);
  assert.ok((await preview.text()).includes("connect-src 'none'"));
  assert.equal(
    (await request("components/" + id, undefined, secondCookie)).response
      .status,
    404,
  );
  const revised = await request(
    "components/" + id + "/revise",
    { type: "Flashcards" },
    cookie,
  );
  assert.equal(revised.response.status, 200);
  assert.ok(revised.data.config.instructions.includes("Вспомните"));
  assert.equal(revised.data.config.instructions.includes("sliders"), false);
  await request("components/" + id + "/rollback", {}, cookie);
  const versions = (await request("versions/" + lab.data.id, undefined, cookie))
    .data;
  assert.equal(versions.length, 2);
  assert.equal(versions.find((v: any) => v.active).id, id);
  const chat = await request(
    "tutor",
    {
      courseId: "python",
      lessonId: "python-l0",
      message: "I do not understand variables.",
    },
    cookie,
  );
  assert.equal(chat.response.status, 200);
  assert.ok(chat.data.content.length > 100);
  assert.equal(
    (await request("tutor?course=python", undefined, cookie)).data.length,
    2,
  );
  assert.equal(
    (await request("courses", { goal: "Физка ОГЭ" }, cookie)).response.status,
    400,
  );
  const intake = await request(
    "intake",
    {
      goal: "Learn Blender",
      intent: "basics",
      target: "Сделать простую сцену",
      level: "beginner",
      minutes: 20,
    },
    cookie,
  );
  assert.equal(intake.response.status, 201);
  const withoutTest = await request("intake", {
    goal: "Learn Blender",
    intent: "basics",
    target: "Сделать простую сцену",
    level: "intermediate",
    minutes: 20,
    skipDiagnostic: true,
  }, cookie);
  assert.equal(withoutTest.response.status, 201);
  assert.deepEqual(withoutTest.data.questions, []);
  assert.equal(withoutTest.data.diagnosis.basis, "self-report");
  assert.equal(withoutTest.data.diagnosis.level, "intermediate");
  assert.equal(
    (
      await request(
        "courses",
        { intakeId: intake.data.id, confirmed: true },
        cookie,
      )
    ).response.status,
    409,
  );
  assert.equal(
    (
      await request(
        "intake/" + intake.data.id,
        { answers: {}, skipped: true },
        secondCookie,
      )
    ).response.status,
    404,
  );
  await request(
    "intake/" + intake.data.id,
    { answers: {}, skipped: true },
    cookie,
  );
  assert.equal(
    (
      await request(
        "courses",
        { intakeId: intake.data.id, confirmed: false },
        cookie,
      )
    ).response.status,
    400,
  );
  assert.equal(
    (
      await request(
        "courses",
        { intakeId: intake.data.id, confirmed: true, goal: "Физика" },
        cookie,
      )
    ).response.status,
    400,
  );
  const generated = await request(
    "courses",
    { intakeId: intake.data.id, confirmed: true },
    cookie,
  );
  const repeated = await request(
    "courses",
    { intakeId: intake.data.id, confirmed: true },
    cookie,
  );
  assert.equal(repeated.data.id, generated.data.id);
  assert.equal(generated.response.status, 201);
  assert.equal(generated.data.skills.length, 8);
  assert.equal(
    (await request("courses/" + generated.data.id, undefined, secondCookie))
      .response.status,
    404,
  );
  await request("auth/logout", {}, cookie);
  assert.equal(
    (await request("dashboard", undefined, cookie)).response.status,
    401,
  );
  assert.equal(
    (await request("auth/login", { email, password: "wrong-password" }))
      .response.status,
    401,
  );
  const login = await request("auth/login", {
    email,
    password: "SkillMap-test-pass",
  });
  assert.equal(login.response.status, 200);
  const restoredCookie = login.response.headers
    .get("set-cookie")!
    .split(";")[0];
  assert.equal(
    (await request("me", undefined, restoredCookie)).data.user.xp,
    50,
  );
  await request("auth/logout", {}, restoredCookie);
});
