import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialModel,
  updateModel,
  decide,
  retention,
  measureOutcome,
  day,
} from "../lib/didapt";
import {
  validateComponent,
  componentFor,
  renderSandbox,
  bindNumericCheck,
} from "../lib/code-engine";
import { primitiveNames, type Observation } from "../lib/types";
test("AI component changes retain the verified numeric exercise check", () => {
  const config = {
    type: "VectorPlayground" as const,
    title: "Vector length",
    instructions: "Explore the components.",
    items: [{ label: "Length", value: "Use the hypotenuse." }],
    parameters: { x: 3, y: 4, speed: 1 },
    question: "Which route measures length, and what is it?",
    answer: "The hypotenuse, 5 units.",
  };
  const checked = bindNumericCheck(config, {
    kind: "number",
    prompt: "What is the length of vector (3,4)? Enter a number.",
    answer: 5,
  });
  assert.equal(checked.answer, "5");
  assert.ok(checked.question?.includes("(3,4)"));
  assert.deepEqual(checked.items, config.items);
});
const observe = (overrides: Partial<Observation> = {}): Observation => ({
  correct: 1,
  latency: 25,
  readTime: 70,
  hints: 0,
  attempts: 1,
  confidence: 0.7,
  difficulty: 0.5,
  errorType: "none",
  timestamp: Date.now(),
  ...overrides,
});
test("One mistake does not trigger an interruption", () => {
  const m = updateModel(
    initialModel(),
    observe({ correct: 0, errorType: "conceptual" }),
  );
  assert.equal(decide(m).severity, "none");
});
test("Three repeated errors diagnose the weakest prerequisite", () => {
  let m = initialModel();
  for (let i = 0; i < 3; i++)
    m = updateModel(m, observe({ correct: 0, errorType: "conceptual" }));
  const d = decide(m, [
    { id: "fractions", mastery: 21 },
    { id: "numbers", mastery: 80 },
  ]);
  assert.equal(d.action, "Micro Lesson");
  assert.equal(d.prerequisite, "fractions");
  assert.ok(d.score > 0.45);
});
test("Correctness with hints causes a transfer check", () => {
  let m = initialModel();
  for (let i = 0; i < 3; i++) m = updateModel(m, observe({ hints: 3 }));
  assert.equal(decide(m).action, "Reverse Question");
});
test("Fast independent success produces a challenge", () => {
  let m = initialModel();
  for (let i = 0; i < 3; i++) m = updateModel(m, observe({ latency: 6 }));
  assert.equal(decide(m).action, "Challenge");
});
test("Cooldown prevents repeated interruptions", () => {
  let m = initialModel();
  for (let i = 0; i < 4; i++) m = updateModel(m, observe({ correct: 0 }));
  assert.equal(decide(m, [], Date.now(), Date.now() - 1000).severity, "none");
});
test("Hints reduce mastery and a single completion cannot prove mastery", () => {
  let independent = initialModel(),
    assisted = initialModel();
  for (let i = 0; i < 8; i++) {
    independent = updateModel(independent, observe());
    assisted = updateModel(assisted, observe({ hints: 3 }));
  }
  assert.ok(independent.mastery > assisted.mastery + 15);
  assert.ok(updateModel(initialModel(), observe()).mastery < 75);
});
test("Retention decays and a failed recall shortens the interval", () => {
  let m = initialModel();
  for (let i = 0; i < 6; i++) m = updateModel(m, observe());
  assert.ok(retention(m, Date.now() + 20 * day) < retention(m));
  assert.equal(updateModel(m, observe({ correct: 0 })).interval, 1);
});
test("Ineffective formats lose estimated benefit after repeated measured outcomes", () => {
  let m = initialModel();
  for (let i = 0; i < 4; i++) m = updateModel(m, observe({ correct: 0 }));
  const before = decide(m).benefit;
  for (let i = 0; i < 3; i++)
    measureOutcome(
      m,
      "Visual Explanation",
      { accuracy: 0.8, hints: 0 },
      { accuracy: 0.2, hints: 2 },
    );
  const d = decide(m);
  assert.ok(d.action !== "Visual Explanation" || d.benefit < before);
});
test("Component API rejects unknown fields, network and executable content", () => {
  const d = decide(initialModel());
  const c = componentFor("vectors", d);
  assert.throws(() => validateComponent({ ...c, code: "alert(1)" }));
  assert.throws(() =>
    validateComponent({ ...c, instructions: "https://untrusted.example" }),
  );
  assert.throws(() =>
    validateComponent({ ...c, instructions: "<script>alert(1)</script>" }),
  );
  assert.throws(() =>
    validateComponent({ ...c, parameters: { x: 999, y: 0, speed: 1 } }),
  );
});
test("Every primitive produces a bounded isolated document", () => {
  const base = componentFor("vectors", decide(initialModel()));
  for (const type of primitiveNames) {
    const html = renderSandbox({ ...base, type });
    assert.ok(html.includes("connect-src 'none'"));
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(!html.includes("fetch("));
    assert.ok(!html.includes("eval("));
    assert.ok(html.length < 90000);
  }
});
test("Escaping prevents config from closing the script element", () => {
  const c = componentFor("variables", decide(initialModel()));
  const html = renderSandbox({ ...c, title: "Example </script><img src=x>" });
  assert.ok(!html.includes("Example </script>"));
  assert.ok(html.includes("\\u003c"));
});
