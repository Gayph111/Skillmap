import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assistantPlanSchema,
  normalizedAssistantPlan,
  localIntent,
} from "../lib/didapt-engine";
import { diagramSchema, diagramLayout } from "../lib/diagram-contract";
import { evaluateOpen } from "../lib/ai";
import { AIContractError } from "../lib/ai-contract";
const graph = {
  title: "Путь зависимостей",
  type: "flowchart" as const,
  summary: "Окружение хранит библиотеки, файл хранит список.",
  nodes: [
    {
      id: "environment",
      label: ".venv",
      detail: "Изолированное окружение с установленными библиотеками.",
    },
    {
      id: "requirements",
      label: "requirements.txt",
      detail: "Список библиотек и их зафиксированных версий.",
    },
  ],
  edges: [
    {
      from: "environment",
      to: "requirements",
      label: "pip freeze записывает список",
    },
  ],
};
test("Visual and Didapt requests execute a diagram tool, without treating quoted text or a definition as a command", () => {
  for (const message of [
    "Покажи схему",
    "Сделай блок-схему",
    "Теперь схему",
    "Используй Дидапт",
    "Объясни наглядно",
  ])
    assert.equal(
      localIntent(message)?.operations[0]?.tool,
      "create_diagram",
      message,
    );
  assert.equal(localIntent("Что такое схема?"), null);
  assert.equal(localIntent("Не рисуй схему")?.operations.length, 0);
  assert.equal(localIntent("Объясни фразу «сделай схему»"), null);
  assert.notEqual(
    localIntent("Хочу карточки через Дидапт")?.operations[0]?.tool,
    "create_diagram",
  );
  assert.equal(
    localIntent("Сделай тёмную тему через Дидапт")?.operations[0]?.tool,
    "apply_personal_patch",
  );
});
test("Wire contract accepts every supported format and rejects invented tool formats before execution", () => {
  for (const format of [
    "interactive_diagram",
    "drag_and_drop_matching",
    "timeline_sort",
    "balance_equation_game",
    "quiz",
    "step_by_step_tutor",
    "flashcards",
  ]) {
    const raw = {
      operations: [
        { tool: "adapt_lesson", format, patch: null, goal: null, title: null },
      ],
    };
    assert.equal(
      normalizedAssistantPlan(assistantPlanSchema.parse(raw)).operations[0]
        .format,
      format,
    );
  }
  assert.equal(
    assistantPlanSchema.safeParse({
      operations: [
        {
          tool: "adapt_lesson",
          format: "diagram",
          patch: null,
          goal: null,
          title: null,
        },
      ],
    }).success,
    false,
  );
});
test("Diagram requires existing node references and yields bounded renderable coordinates", () => {
  assert.equal(diagramSchema.parse(graph).nodes.length, 2);
  const layout = diagramLayout(graph);
  assert.ok(layout.width <= 1040);
  assert.ok(layout.nodes.every((n) => n.x >= 0 && n.y >= 0));
  assert.equal(
    diagramSchema.safeParse({
      ...graph,
      edges: [{ from: "missing", to: "requirements", label: "wrong" }],
    }).success,
    false,
  );
  assert.equal(
    diagramSchema.safeParse({
      ...graph,
      nodes: [graph.nodes[0], graph.nodes[0]],
    }).success,
    false,
  );
});
test("Open answer grading uses native structured output, and invalid AI feedback is an AI error", async () => {
  const keys = [
      "AI_PROVIDER",
      "AI_API_KEY",
      "AI_BASE_URL",
      "AI_MODEL",
      "AI_PROTOCOL",
      "AI_STRUCTURED_OUTPUT",
      "AI_ALLOW_DEMO_FALLBACK",
    ],
    before = Object.fromEntries(keys.map((k) => [k, process.env[k]])),
    oldFetch = globalThis.fetch;
  let invalid = false;
  Object.assign(process.env, {
    AI_PROVIDER: "api",
    AI_API_KEY: "test-placeholder-only",
    AI_BASE_URL: "https://example.test/v1",
    AI_MODEL: "test-model",
    AI_PROTOCOL: "responses",
    AI_STRUCTURED_OUTPUT: "auto",
    AI_ALLOW_DEMO_FALLBACK: "false",
  });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.text.format.type, "json_schema");
    assert.equal(
      body.text.format.schema.properties.correctParts.type,
      "string",
    );
    const feedback = {
      score: invalid ? "good" : 1,
      correctParts: "Верно объяснена изоляция.",
      mistakes: "",
      cause: "",
      nextStep: "Приведите свой пример.",
      errorType: "none",
    };
    return Response.json({
      id: "resp_test",
      object: "response",
      created_at: 0,
      status: "completed",
      model: "test-model",
      output: [
        {
          id: "msg_test",
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: JSON.stringify(feedback),
              annotations: [],
            },
          ],
        },
      ],
    });
  };
  try {
    const exercise = {
      id: "fixture",
      kind: "explain",
      prompt: "Зачем изолировать зависимости?",
      answer: "",
      rubric: ["Разные версии у проектов", "Пакеты изолированы"],
      options: [],
      hint: "Вспомните версии",
      explanation: "У каждого проекта свои пакеты.",
    } as any;
    const result = await evaluateOpen(
      exercise,
      "Разным проектам нужны разные версии библиотек.",
    );
    assert.equal(result.score, 1);
    assert.equal(result.provider, "live");
    invalid = true;
    await assert.rejects(evaluateOpen(exercise, "Ответ"), AIContractError);
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});
