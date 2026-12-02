import { test } from "node:test";
import assert from "node:assert/strict";
import { demoInteractive } from "../lib/demo-interactive";
import { validateInteractive } from "../lib/interactive-validation";
import { renderInteractive } from "../lib/interactive-runtime";
import {
  diagramDraftSchema,
  diagramGroundingIssues,
} from "../lib/diagram-quality";
import { diagramLayout } from "../lib/diagram-contract";
import { reasoningEffort } from "../lib/ai-settings";
const lesson = {
  title: "Кавычки и вычисления",
  content:
    "Кавычки задают текстовую строку. Числа без кавычек складываются перед выводом. Команда print показывает полученный результат.",
};
const component = () => demoInteractive({ lesson });
test("Generated interactive code supports non-equation topics, but rejects DOM/network APIs, unsafe HTML/CSS and unsupported grading", () => {
  const valid = validateInteractive(
    component(),
    lesson.content,
    "Исходный вопрос",
  );
  assert.match(valid.javascript, /update/);
  for (const patch of [
    { html: '<img src="https://example.test/secret">' },
    { html: '<button data-action="run" onclick="alert(1)" id="x">Go</button>' },
    {
      html: '<svg><circle id="x" fill="url(https://example.test)"></circle></svg><button data-action="x">Go</button>',
    },
    { css: "section{background:url(https://example.test/x)}" },
    { css: '@import "https://example.test/x";' },
    {
      javascript:
        'function update(event,state){fetch("https://example.test");return {state,patches:[]};}',
    },
    {
      javascript:
        'function update(event,state){return state.constructor("bad");}',
    },
    { javascript: "function update(event,state){return new Array(100);}" },
    {
      javascript:
        "async function update(event,state){return {state,patches:[]};}",
    },
    { initialState: "[]" },
    {
      check: {
        ...component().check,
        sourceQuote: "Цитаты не существует в материале урока.",
      },
    },
    {
      check: {
        ...component().check,
        kind: "number",
        options: [],
        answer: "5",
        calculation: "2+2",
      },
    },
  ])
    assert.throws(() =>
      validateInteractive({ ...component(), ...patch }, lesson.content),
    );
});
test("Generated game document excludes independent answer keys and starts a terminable Worker behind CSP", () => {
  const source = component();
  source.check.prompt = "INDEPENDENT_QUESTION_SECRET";
  source.check.answer = "INDEPENDENT_KEY_SECRET";
  source.check.options = ["INDEPENDENT_KEY_SECRET", "other"];
  const html = renderInteractive(source, "qa");
  assert.ok(!html.includes("INDEPENDENT_QUESTION_SECRET"));
  assert.ok(!html.includes("INDEPENDENT_KEY_SECRET"));
  assert.match(html, /worker-src blob:/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /new Worker/);
  assert.match(html, /terminate\(\)/);
  assert.match(html, /700/);
  assert.match(html, /textContent/);
  assert.ok(!html.includes("unsafe-eval"));
});
test("Long diagrams retain actual flow order, labels get room, and disconnected or unsupported nodes fail grounding", () => {
  const nodes = Array.from({ length: 8 }, (_, i) => ({
    id: "step" + i,
    label: "Шаг " + i,
    detail: "Подробное объяснение шага.",
  }));
  const d = diagramDraftSchema.parse({
    title: "Длинная схема",
    type: "flowchart",
    summary: "Правильная последовательность шагов.",
    nodes,
    edges: nodes
      .slice(1)
      .map((n, i) => ({
        from: nodes[i].id,
        to: n.id,
        label: "Затем следующий шаг",
      })),
    evidence: nodes.map((n) => ({
      nodeId: n.id,
      quote: "Кавычки задают текстовую строку.",
    })),
  });
  const layout = diagramLayout(d);
  assert.ok(layout.nodes.every((n, i) => !i || n.y > layout.nodes[i - 1].y));
  assert.ok(layout.edges.every((e) => e.points.length >= 2));
  assert.deepEqual(diagramGroundingIssues(d, lesson.content), []);
  assert.ok(
    diagramGroundingIssues({ ...d, evidence: [] }, lesson.content).length,
  );
  const disconnected = { ...d, edges: d.edges.slice(1) };
  assert.ok(
    diagramGroundingIssues(disconnected, lesson.content).some((i) =>
      /связан/.test(i),
    ),
  );
});
test("Visual and code generation default to substantive reasoning, while fast dialogue remains low", () => {
  for (const role of [
    "diagram",
    "interactive",
    "interactive_review",
    "diagram_review",
  ])
    assert.equal(reasoningEffort(role), "medium");
  assert.equal(reasoningEffort("tutor"), "low");
});
