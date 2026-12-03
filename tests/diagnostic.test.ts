import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diagnosticIssues,
  generateDiagnostic,
  shuffledDiagnostic,
  storedQuestions,
} from "../lib/diagnostic";
import {
  diagnosticDraftSchema,
  diagnosticPrompts,
  type DiagnosticQuestion,
} from "../lib/diagnostic-contract";
import { publicQuestions, diagnose, diagnosticNext } from "../lib/intake";
import type { DB } from "../lib/db";
const config = {
  goal: "Шахматы для начинающих",
  intent: "basics" as const,
  level: "beginner" as const,
  minutes: 20,
  target: "Играть самостоятельные партии",
  deadline: "",
};
export const draft = {
  questions: [
    [
      "rook",
      "Фигуры",
      "Как ходит ладья в шахматах, если путь свободен?",
      [
        "По горизонтали и вертикали",
        "Только по диагонали",
        "Как конь",
        "Только на одно поле",
      ],
      0,
      2,
    ],
    [
      "bishop",
      "Фигуры",
      "Какое направление движения доступно слону в шахматах?",
      ["По диагонали", "По горизонтали", "Только вперёд", "Как конь"],
      0,
      1,
    ],
    [
      "knight",
      "Фигуры",
      "Какая шахматная фигура может перепрыгивать через другие фигуры?",
      ["Конь", "Ладья", "Слон", "Ферзь"],
      0,
      1,
    ],
    [
      "check",
      "Безопасность короля",
      "Можно ли сделать ход, после которого свой король остаётся под шахом?",
      ["Нет", "Да, всегда", "Да, если взять пешку", "Да, если ходит конь"],
      0,
      2,
    ],
    [
      "castle",
      "Безопасность короля",
      "Можно ли выполнить рокировку, когда король находится под шахом?",
      ["Нет", "Да, всегда", "Только длинную", "Только короткую"],
      0,
      3,
    ],
    [
      "pawn",
      "Правила ходов",
      "Какую фигуру нельзя выбрать при превращении пешки на последней горизонтали?",
      ["Короля", "Ферзя", "Ладью", "Коня"],
      0,
      3,
    ],
  ].map(([id, area, prompt, options, correct, difficulty]) => ({
    id,
    area,
    prompt,
    options,
    correct,
    difficulty,
    concepts: [area],
    explanation: "Это правило шахмат, применяемое в указанной ситуации.",
    calculation: null,
  })) as DiagnosticQuestion[],
};
const db: DB = {
  async all() {
    return [];
  },
  async get() {
    return undefined;
  },
  async run() {
    throw Error("No draft may be published here");
  },
  async tx(fn) {
    return fn(db);
  },
};
async function withMock(
  fn: (requests: any[]) => Promise<void>,
  respond: (role: string, input: any, count: number) => any,
) {
  const keys = [
      "AI_PROVIDER",
      "AI_PROTOCOL",
      "AI_ALLOW_DEMO_FALLBACK",
      "AI_API_KEY",
      "AI_BASE_URL",
      "AI_MODEL",
      "AI_MODEL_DIAGNOSTIC",
      "AI_MODEL_DIAGNOSTIC_REVIEW",
    ],
    old = Object.fromEntries(keys.map((k) => [k, process.env[k]])),
    fetch = globalThis.fetch,
    requests: any[] = [];
  Object.assign(process.env, {
    AI_PROVIDER: "api",
    AI_PROTOCOL: "chat",
    AI_ALLOW_DEMO_FALLBACK: "false",
    AI_API_KEY: "test-only",
    AI_BASE_URL: "https://diagnostic.test/v1",
    AI_MODEL: "test",
    AI_MODEL_DIAGNOSTIC: "generator",
    AI_MODEL_DIAGNOSTIC_REVIEW: "reviewer",
  });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)),
      role = body.messages[0].content.includes(
        diagnosticPrompts.diagnostic_review,
      )
        ? "review"
        : "generate",
      input = JSON.parse(body.messages[1].content);
    requests.push({ role, input, model: body.model });
    const result = respond(
      role,
      input,
      requests.filter((r) => r.role === role).length,
    );
    return Response.json({
      choices: [
        {
          message: {
            content:
              typeof result === "string" ? result : JSON.stringify(result),
          },
        },
      ],
    });
  };
  try {
    await fn(requests);
  } finally {
    globalThis.fetch = fetch;
    for (const k of keys) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  }
}
test("A topic outside legacy banks receives AI questions with a separate review and keeps keys private", async () => {
  await withMock(
    async (requests) => {
      const bank = await generateDiagnostic(db, "owner", config, "attempt-a");
      assert.equal(bank.questions.length, 6);
      assert.deepEqual(
        requests.map((r) => r.model),
        ["generator", "reviewer"],
      );
      assert.equal(requests[0].input.config.goal, config.goal);
      assert.equal(requests[0].input.variationId, "attempt-a");
      for (const q of bank.questions) {
        const original = draft.questions.find((x) => x.id === q.id)!;
        assert.equal(q.options[q.correct], original.options[original.correct]);
      }
      const visible = publicQuestions(config.goal, bank.questions);
      for (const q of visible)
        assert.deepEqual(Object.keys(q).sort(), [
          "area",
          "id",
          "options",
          "prompt",
        ]);
      assert.equal(
        storedQuestions({ goal: config.goal, diagnostic: bank }).length,
        6,
      );
      const answers = Object.fromEntries(
        bank.questions.map((q) => [q.id, q.correct]),
      );
      assert.equal(
        diagnose(config.goal, answers, false, "beginner", bank.questions).score,
        6,
      );
      assert.throws(() =>
        diagnose(config.goal, { forged: 0 }, false, "beginner", bank.questions),
      );
    },
    (role) => (role === "review" ? { approved: true, issues: [] } : draft),
  );
});
test("Recent questions and malformed drafts are repaired before independent review", async () => {
  let generations = 0;
  await withMock(
    async (requests) => {
      const saved = {
        ...draft,
        version: 1,
        provider: "live",
        reviewProvider: "live",
        createdAt: Date.now(),
      };
      const historical = {
        ...db,
        async all() {
          return [{ config: JSON.stringify({ ...config, diagnostic: saved }) }];
        },
      };
      const bank = await generateDiagnostic(
        historical,
        "owner",
        config,
        "attempt-new",
      );
      assert.equal(bank.questions.length, 6);
      assert.ok(
        requests[1].input.feedback.some((x: string) => x.includes("Повтор")),
      );
      assert.equal(requests[0].input.previousQuestions.length, 6);
      assert.equal(requests.filter((r) => r.role === "generate").length, 2);
    },
    (role) =>
      role === "review"
        ? { approved: true, issues: [] }
        : ++generations === 1
          ? draft
          : {
              questions: draft.questions.map((q) => ({
                ...q,
                prompt: "В новой учебной позиции: " + q.prompt,
              })),
            },
  );
  await withMock(
    async (requests) => {
      await generateDiagnostic(db, "owner", config, "malformed");
      assert.equal(requests.filter((r) => r.role === "generate").length, 2);
      assert.ok(requests[1].input.feedback.length);
    },
    (role, _input, n) =>
      role === "review"
        ? { approved: true, issues: [] }
        : n === 1
          ? { questions: [] }
          : draft,
  );
});
test("Rejected diagnostics never publish and numerical keys are independently checked", async () => {
  await withMock(
    async (requests) => {
      await assert.rejects(
        generateDiagnostic(db, "owner", config, "rejected"),
        (e: any) => e.status === 422,
      );
      assert.equal(requests.filter((r) => r.role === "review").length, 3);
    },
    (role) =>
      role === "review"
        ? { approved: false, issues: ["Неоднозначный правильный ответ"] }
        : draft,
  );
  const numeric = structuredClone(draft.questions);
  numeric[0] = {
    ...numeric[0],
    options: ["2", "3", "4", "5"],
    calculation: { expression: "1+1", result: 3 },
  };
  assert.ok(diagnosticIssues(numeric).some((x) => x.includes("расчёт")));
  numeric[0].calculation!.result = 2;
  assert.deepEqual(diagnosticIssues(numeric), []);
  const shuffled = shuffledDiagnostic(numeric);
  assert.equal(shuffled[0].options[shuffled[0].correct], "2");
  numeric[0] = {
    ...numeric[0],
    options: ["0", "1e-9", "2e-9", "3e-9"],
    calculation: { expression: "1e-9", result: 1e-9 },
  };
  assert.ok(diagnosticIssues(numeric).some((x) => x.includes("расчёт")));
  numeric[0].correct = 1;
  assert.deepEqual(diagnosticIssues(numeric), []);
  numeric[0] = {
    ...numeric[0],
    correct: 0,
    options: ["8", "7", "6", "5"],
    calculation: { expression: "(2*(3+1))", result: 8 },
  };
  assert.deepEqual(diagnosticIssues(numeric), []);
  numeric[0].calculation = { expression: "e()", result: 8 };
  assert.ok(diagnosticIssues(numeric).some((x) => x.includes("расчёт")));
});
test("Question routing uses the saved generated difficulty and never returns answered IDs", () => {
  const bank = diagnosticDraftSchema.parse(draft).questions;
  const hard = diagnosticNext(config.goal, { rook: 0 }, "rook", bank),
    easy = diagnosticNext(config.goal, { rook: null }, "rook", bank);
  assert.equal(hard.difficulty, 3);
  assert.equal(easy.difficulty, 1);
  assert.notEqual(hard.nextId, "rook");
  assert.throws(() => diagnosticNext(config.goal, {}, "rook", bank));
});

test("A live-provider outage cannot silently publish the old fixed demo bank", async () => {
  await withMock(
    async () => {
      process.env.AI_ALLOW_DEMO_FALLBACK = "true";
      await assert.rejects(
        generateDiagnostic(
          db,
          "owner",
          { ...config, goal: "Физика ОГЭ", intent: "exam" },
          "outage",
        ),
        (e: any) => e.status === 503 && e.message.includes("не подставлялся"),
      );
    },
    () => {
      throw Error("Provider unavailable");
    },
  );
});
