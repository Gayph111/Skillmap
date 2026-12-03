import { test } from "node:test";
import assert from "node:assert/strict";
import { demoDiagnostic } from "../lib/diagnostic-demo";
const base = process.env.TEST_URL || "http://127.0.0.1:3002";
test("HTTP: saved AI-test keys survive another intake, stay private and cannot be changed after viewing explanations", async () => {
  async function call(path: string, body?: unknown, cookie = "") {
    const r = await fetch(base + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { r, data: await r.json() };
  }
  const first = await call("workspace", {}),
    other = await call("workspace", {}),
    cookie = first.r.headers.get("set-cookie")!.split(";")[0],
    foreign = other.r.headers.get("set-cookie")!.split(";")[0];
  const config = {
    goal: "Python с нуля",
    intent: "basics" as const,
    level: "beginner" as const,
    target: "Писать небольшие программы",
    minutes: 20,
    deadline: "",
  };
  const intake = await call("intake", config, cookie);
  assert.equal(intake.r.status, 201);
  assert.equal(intake.data.questions.length, 6);
  assert.equal(intake.data.diagnostic.generated, true);
  for (const q of intake.data.questions)
    assert.deepEqual(Object.keys(q).sort(), [
      "area",
      "id",
      "options",
      "prompt",
    ]);
  const truth = demoDiagnostic(config).questions,
    answers = Object.fromEntries(
      intake.data.questions.map((q: any) => [
        q.id,
        q.options.indexOf(
          truth.find((x) => x.id === q.id)!.options[
            truth.find((x) => x.id === q.id)!.correct
          ],
        ),
      ]),
    );
  const firstQ = intake.data.questions[0];
  const next = await call(
    "intake/" + intake.data.id + "/next",
    { answers: { [firstQ.id]: answers[firstQ.id] }, lastId: firstQ.id },
    cookie,
  );
  assert.equal(next.r.status, 200);
  assert.equal(next.data.difficulty, 3);
  assert.equal(
    (
      await call(
        "intake/" + intake.data.id + "/next",
        { answers: { [firstQ.id]: 0 }, lastId: firstQ.id },
        foreign,
      )
    ).r.status,
    404,
  );
  assert.equal(
    (
      await call(
        "intake/" + intake.data.id,
        { answers: {}, skipped: false },
        cookie,
      )
    ).r.status,
    400,
  );
  assert.equal(
    (await call("intake", { ...config, goal: "Математика с нуля" }, cookie)).r
      .status,
    201,
  );
  const finished = await call(
    "intake/" + intake.data.id,
    { answers, skipped: false },
    cookie,
  );
  assert.equal(finished.r.status, 200);
  assert.equal(finished.data.diagnosis.score, 6);
  assert.equal(finished.data.diagnosis.basis, "diagnostic");
  const repeated = await call(
    "intake/" + intake.data.id,
    { answers, skipped: false },
    cookie,
  );
  assert.equal(repeated.r.status, 200);
  assert.deepEqual(repeated.data.diagnosis, finished.data.diagnosis);
  const modified = { ...answers, [firstQ.id]: (answers[firstQ.id] + 1) % 4 };
  assert.equal(
    (
      await call(
        "intake/" + intake.data.id,
        { answers: modified, skipped: false },
        cookie,
      )
    ).r.status,
    409,
  );
  assert.equal(
    (
      await call(
        "intake/" + intake.data.id,
        { answers, skipped: false },
        foreign,
      )
    ).r.status,
    404,
  );
});
