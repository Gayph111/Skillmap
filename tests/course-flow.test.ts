import {prepareTestAnswer} from "./helpers/learning";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { demoCourses } from "../lib/content";
const base = process.env.TEST_URL || "http://127.0.0.1:3001";
test("All ten Python lessons, every exercise format, saved assessment and measured intervention", async () => {
  let cookie = "";
  async function call(path: string, body?: any) {
    await prepareTestAnswer(base,path,body,cookie);
    const r = await fetch(base + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(data)}`);
    return { r, data };
  }
  const auth = await call("auth/demo", {});
  cookie = auth.r.headers.get("set-cookie")!.split(";")[0];
  await call("courses/python/enroll", {});
  const answers: any[] = [
    "5",
    ["2 + 3", 'int("2") + 3'],
    "True",
    5,
    ["10", "3", "30"],
    demoCourses.python.topics[5].answer,
    "minutes",
    "Обрабатывайте конкретный ожидаемый тип: ошибка ввода. Дефект программы должен оставаться заметным, потому что общий перехват его скрывает.",
    "print(sum([10, 20, 30]))",
    "sessions = []\ndef summarize(sessions):\n    total = 0\n    average = 0\n    # пустой список перед делением.\n    # тест обычных данных и цели 20 минут.",
  ];
  const attemptIds: string[] = [];
  for (let i = 0; i < 10; i++) {
    const lesson = await call("lessons/python-l" + i);
    assert.equal(lesson.data.lesson.exercises[0].id, "python-e" + i);
    const r = await call("attempts", {
      exerciseId: "python-e" + i,
      requestId: randomUUID(),
      answer: answers[i],
      hints: 0,
      latency: 25,
      readTime: 65,
      confidence: 0.7,
    });
    assert.ok(r.data.score >= 0.6, `Exercise ${i} score: ${r.data.score}`);
    attemptIds.push(r.data.attemptId);
    assert.equal(
      (await call("lessons/python-l" + i)).data.practicePassed,
      true,
    );
    await call("complete", { lessonId: "python-l" + i, duration: 420 });
  }
  const course = (await call("courses/python")).data;
  assert.equal(course.progress, 100);
  assert.ok(course.skills.every((s: any) => s.status !== "Locked"));
  const assessment = (await call("assessment/python", { attemptIds })).data;
  assert.equal(assessment.questions, 10);
  assert.ok(assessment.score > 0.9);
  const lab = (
    await call("lab", {
      skillId: "python-s0",
      problem: "misconception",
      level: "beginner",
      mistakes: "Confuses strings and numbers",
    })
  ).data;
  for (let i = 0; i < 3; i++) {
    const p = (await call("practice", { lessonId: "python-l0" })).data;
    const nums = p.prompt.match(/\d+/g).map(Number);
    await call("attempts", {
      exerciseId: p.id,
      requestId: randomUUID(),
      answer: nums[0] + nums[1],
      hints: 0,
      latency: 25,
      readTime: 65,
      confidence: 0.8,
    });
  }
  const history = (await call("analytics")).data.history;
  const measured = history.find((h: any) => h.id === lab.id);
  assert.ok(measured.after_metrics);
  assert.equal(measured.after_metrics.accuracy, 1);
  assert.equal(measured.before_metrics.source, "simulated");
  const repaired = (
    await call("components/" + lab.component.id + "/repair", {})
  ).data;
  assert.equal(repaired.config.type, "ConceptCards");
  const versions = (await call("versions/" + lab.id)).data;
  assert.equal(versions.length, 2);
  assert.equal(versions.find((v: any) => v.active).id, repaired.id);
  const selected = (
    await call("practice", {
      lessonId: "python-l0",
      selection:
        "Quotation marks mean that characters are a string rather than a variable name.",
    })
  ).data;
  assert.ok(selected.prompt.includes("Quotation marks"));
  assert.equal(selected.kind, "explain");
});
