import {prepareTestAnswer} from "./helpers/learning";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  countAtoms,
  labFor,
  experienceSchema,
  publicExperience,
} from "../lib/learning-experience";
import { DemoAIProvider } from "../lib/ai";
import { demoCourses } from "../lib/content";
const base = process.env.TEST_URL || "http://127.0.0.1:3001";
async function call(path: string, body?: unknown, cookie = "") {
  await prepareTestAnswer(base,path,body,cookie);
  const response = await fetch(`${base}/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Origin: base,
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, data: await response.json() };
}
async function workspace() {
  const r = await call("workspace", {});
  return r.response.headers.get("set-cookie")!.split(";")[0];
}
test("Atom model handles coefficients, subscripts, parentheses and rejects malformed or unbounded formulas", () => {
  assert.deepEqual(countAtoms("Ca(OH)₂", 3), { Ca: 3, O: 6, H: 6 });
  assert.deepEqual(countAtoms("Al₂(SO₄)₃", 2), { Al: 4, S: 6, O: 24 });
  assert.deepEqual(countAtoms("H₂O"), { H: 2, O: 1 });
  for (const f of ["Ca(OH2", "2H2O", "H0", "()", "H2O)", "<script>", "H999"])
    assert.equal(countAtoms(f), null, f);
  assert.equal(countAtoms("H2O", 1000000), null);
});
test("Labs are selected by actual subject and lesson content, without assigning physics experiments to unrelated courses", () => {
  const lesson = {
    title: "Индексы и коэффициенты",
    content: "Подсчёт атомов",
    position: 0,
  };
  assert.equal(
    labFor(lesson, { title: "Химия 9 класс", goal: "Химия" }),
    "atoms",
  );
  assert.equal(labFor(lesson, { title: "Алгебра", goal: "Алгебра" }), "steps");
  assert.equal(
    labFor(
      { ...lesson, title: "Закон Ома" },
      { title: "Физика ОГЭ", goal: "ОГЭ" },
    ),
    "circuit",
  );
});
test("Active checks hide keys and validate impossible question configurations", async () => {
  const seed = demoCourses.python.topics[0];
  const pack = experienceSchema.parse(
    JSON.parse(
      await new DemoAIProvider().complete("lesson", {
        lesson: { title: seed.title },
        sourceCards: [],
        exercise: { ...seed, prompt: seed.prompt, rubric: [] },
      }),
    ),
  );
  const visible = publicExperience(pack);
  assert.equal("answerIndex" in visible.prediction, false);
  assert.equal("explanation" in visible.mistake, false);
  assert.equal("transfer" in visible, false);
  assert.equal("rubric" in visible.teachBack, false);
  assert.equal(
    experienceSchema.safeParse({
      ...pack,
      recall: { ...pack.recall, answerIndex: 3, options: ["a", "b"] },
    }).success,
    false,
  );
  assert.equal(
    experienceSchema.safeParse({
      ...pack,
      transfer: { ...pack.transfer, kind: "number", answer: "Infinity" },
    }).success,
    false,
  );
});
test("Active lesson preparation is cached, checked on server and cannot grant completion through prediction alone", async () => {
  const cookie = await workspace();
  await call("courses/python/enroll", {}, cookie);
  const first = await call("lessons/python-l0/experience", {}, cookie);
  assert.equal(first.response.status, 200);
  assert.equal(first.data.lab, "python");
  assert.equal(first.data.experience.prediction.answerIndex, undefined);
  const again = await call("lessons/python-l0/experience", {}, cookie);
  assert.deepEqual(again.data.experience, first.data.experience);
  const options = first.data.experience.prediction.options;
  const checked = await call(
    "lessons/python-l0/study",
    { action: "check", kind: "prediction", answer: 0 },
    cookie,
  );
  assert.equal(checked.data.correct, checked.data.answerIndex === 0);
  assert.ok(checked.data.explanation.length > 5);
  const corrected = await call(
    "lessons/python-l0/study",
    { action: "check", kind: "prediction", answer: checked.data.answerIndex },
    cookie,
  );
  assert.equal(corrected.data.correct, true);
  assert.equal(
    (await call("complete", { lessonId: "python-l0", duration: 60 }, cookie))
      .response.status,
    409,
  );
  assert.equal((await call("board", undefined, cookie)).data.cards.length, 0);
  assert.equal(
    (await call("lessons/python-l1/experience", {}, cookie)).response.status,
    409,
  );
});
test("Notes and stage survive reload, reject stale edits, stay private; board appears once after real practice", async () => {
  const cookie = await workspace(),
    other = await workspace();
  await call("courses/python/enroll", {}, cookie);
  await call("lessons/python-l0/experience", {}, cookie);
  const body = "Кавычки — текст. Без кавычек числа можно складывать.";
  assert.equal(
    (
      await call(
        "lessons/python-l0/study",
        { action: "note", body, revision: 0 },
        cookie,
      )
    ).data.revision,
    1,
  );
  assert.equal(
    (
      await call(
        "lessons/python-l0/study",
        { action: "note", body: "stale overwrite", revision: 0 },
        cookie,
      )
    ).response.status,
    409,
  );
  await call("lessons/python-l0/study", { action: "stage", stage: 2 }, cookie);
  const loaded = (await call("lessons/python-l0", undefined, cookie)).data;
  assert.equal(loaded.study.note.body, body);
  assert.equal(loaded.study.state.stage, 2);
  assert.equal(
    (await call("lessons/python-l0", undefined, other)).data.study.note.body,
    "",
  );
  assert.equal((await call("board", undefined, other)).data.notes.length, 0);
  const attempt = await call(
    "attempts",
    {
      exerciseId: "python-e0",
      requestId: randomUUID(),
      answer: "5",
      hints: 0,
      confidence: 0.7,
      latency: 30,
      readTime: 60,
    },
    cookie,
  );
  assert.equal(attempt.data.score, 1);
  await call("complete", { lessonId: "python-l0", duration: 180 }, cookie);
  const board = (await call("board", undefined, cookie)).data;
  assert.equal(board.cards.length, 1);
  assert.equal(board.notes[0].body, body);
  assert.equal(board.cards[0].note, body);
  assert.ok(
    board.cards[0].summary.length >= 3 && board.cards[0].summary.length <= 5,
  );
  assert.ok(board.cards[0].review_due_at > Date.now() + 23 * 3600000);
  await call("complete", { lessonId: "python-l0", duration: 180 }, cookie);
  assert.equal((await call("board", undefined, cookie)).data.cards.length, 1);
  assert.equal(
    (
      await call(
        "lessons/python-l0/study",
        { action: "pin", pinned: true },
        other,
      )
    ).response.status,
    404,
  );
  assert.equal(
    (
      await call(
        "lessons/python-l0/study",
        { action: "pin", pinned: true },
        cookie,
      )
    ).data.pinned,
    true,
  );
  const teach = (
    await call("practice", { lessonId: "python-l0", mode: "teach" }, cookie)
  ).data;
  assert.equal(teach.kind, "explain");
  assert.equal(teach.answer, undefined);
  const foreign = await call(
    "attempts",
    {
      exerciseId: teach.id,
      requestId: randomUUID(),
      answer: "anything",
      hints: 0,
      confidence: 0.5,
      latency: 10,
      readTime: 10,
    },
    other,
  );
  assert.equal(foreign.response.status, 404);
  const transfer = (
    await call("practice", { lessonId: "python-l0", mode: "transfer" }, cookie)
  ).data;
  assert.equal(transfer.answer, undefined);
  assert.notEqual(transfer.id, "python-e0");
});
