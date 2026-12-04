import { randomInt } from "node:crypto";
import { z } from "zod";
import { AIContractError } from "./ai-contract";
import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import { aiWithFallback } from "./ai";
import { generationBudget } from "./generation-budget";
import { parseExpressionAt } from "acorn";
import { questionsFor, type IntakeConfig, type Question } from "./intake";
import {
  diagnosticDraftSchema,
  diagnosticReviewSchema,
  storedDiagnosticSchema,
  type DiagnosticQuestion,
} from "./diagnostic-contract";
export class DiagnosticValidationError extends HttpError {
  constructor(public issues: string[]) {
    super(
      422,
      "Вопросы входного теста не прошли проверку. Попробуйте подготовить тест ещё раз.",
    );
  }
}
function arithmeticValue(text: string) {
  const source = text.replace(/−/g, "-").replace(/,/g, ".").trim();
  if (source.length > 250 || !/^[0-9.eE()+*/\s-]+$/.test(source))
    throw Error("Expected literal arithmetic");
  const root = parseExpressionAt(source, 0, {
    ecmaVersion: "latest",
    preserveParens: true,
  });
  if (root.end !== source.length) throw Error("Trailing input");
  let nodes = 0;
  function value(node: any, depth = 0): number {
    if (++nodes > 80 || depth > 12) throw Error("Arithmetic too complex");
    if (node.type === "ParenthesizedExpression")
      return value(node.expression, depth + 1);
    if (
      node.type === "Literal" &&
      typeof node.value === "number" &&
      Number.isFinite(node.value)
    )
      return node.value;
    if (node.type === "UnaryExpression" && ["+", "-"].includes(node.operator))
      return (node.operator === "-" ? -1 : 1) * value(node.argument, depth + 1);
    if (
      node.type !== "BinaryExpression" ||
      !["+", "-", "*", "/"].includes(node.operator)
    )
      throw Error("Unsupported arithmetic");
    const a = value(node.left, depth + 1),
      b = value(node.right, depth + 1);
    return node.operator === "+"
      ? a + b
      : node.operator === "-"
        ? a - b
        : node.operator === "*"
          ? a * b
          : a / b;
  }
  const result = value(root);
  if (!Number.isFinite(result)) throw Error("Non-finite answer");
  return result;
}
const normalized = (s: string) =>
  s.normalize("NFKC").toLocaleLowerCase("ru").replace(/\s+/g, " ").trim();
export function diagnosticIssues(
  questions: DiagnosticQuestion[],
  previousQuestions: string[] = [],
) {
  const issues: string[] = [],
    ids = new Set<string>(),
    stems = new Set<string>(),
    previous = new Set(previousQuestions.map(normalized));
  for (const q of questions) {
    if (ids.has(q.id)) issues.push("Повтор идентификатора: " + q.id);
    ids.add(q.id);
    const stem = normalized(q.prompt);
    if (stems.has(stem) || previous.has(stem))
      issues.push("Повтор уже заданного вопроса: " + q.id);
    stems.add(stem);
    if (new Set(q.options.map(normalized)).size !== 4)
      issues.push("Неуникальные варианты: " + q.id);
    if (q.calculation) {
      const literal = (s: string) =>
        /^[0-9.eE()+*/\s-]+$/.test(s.replace(/−/g, "-").replace(/,/g, "."));
      const evaluate = arithmeticValue;
      try {
        const option = q.options[q.correct];
        if (!literal(q.calculation.expression) || !literal(option))
          throw Error();
        const actual = evaluate(q.calculation.expression),
          answer = evaluate(option);
        const close = (a: number, b: number) =>
          a === b ||
          Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
        if (
          !Number.isFinite(actual) ||
          !Number.isFinite(answer) ||
          !close(actual, q.calculation.result) ||
          !close(actual, answer)
        )
          throw Error();
      } catch {
        issues.push("Числовой ответ не прошёл независимый расчёт: " + q.id);
      }
    }
  }
  if (new Set(questions.map((q) => q.area)).size < 3)
    issues.push("Нужно проверить минимум три содержательные области цели.");
  if (new Set(questions.map((q) => q.difficulty)).size < 2)
    issues.push("Нужны вопросы разной сложности.");
  return issues;
}
export function shuffledDiagnostic(questions: DiagnosticQuestion[]) {
  return questions.map((q) => {
    const indexed = q.options.map((value, index) => ({ value, index }));
    for (let i = indexed.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
    }
    return {
      ...q,
      options: indexed.map((x) => x.value),
      correct: indexed.findIndex((x) => x.index === q.correct),
    };
  });
}
export function storedQuestions(config: Record<string, any>): Question[] {
  if (config.diagnosticSkipped === true) return [];
  if (config.diagnostic !== undefined)
    return storedDiagnosticSchema.parse(config.diagnostic).questions;
  // Only intakes created before AI diagnostics retain their original legacy keys.
  return questionsFor(config.goal);
}
export async function generateDiagnostic(
  db: DB,
  userId: string,
  config: IntakeConfig,
  variationId: string,
) {
  const rows = await db.all(
    "SELECT config FROM course_intakes WHERE user_id=? ORDER BY created_at DESC LIMIT 6",
    [userId],
  );
  const previousQuestions = rows.flatMap((row) => {
    const saved = json(row.config);
    return storedQuestions(saved).map((q) => q.prompt);
  });
  const remaining = generationBudget();
  let feedback: string[] = [],
    previousCandidate: unknown = null;
  for (let pass = 0; pass < 3; pass++) {
    let phase = "generation";
    try {
      const generated = await aiWithFallback(
        "diagnostic",
        {
          config,
          variationId,
          previousQuestions,
          feedback,
          previousCandidate,
          requestTimeoutMs: remaining(),
          schema: z.toJSONSchema(diagnosticDraftSchema),
        },
        true,
        diagnosticDraftSchema,
      );
      if (
        generated.provider.startsWith("demo") &&
        process.env.AI_PROVIDER !== "demo"
      )
        throw new HttpError(
          503,
          "ИИ не смог подготовить входной тест. Повторите попытку; шаблонный тест не подставлялся.",
        );
      const draft = diagnosticDraftSchema.parse(JSON.parse(generated.content));
      previousCandidate = draft;
      feedback = diagnosticIssues(
        draft.questions,
        process.env.AI_PROVIDER === "demo" ? [] : previousQuestions,
      );
      if (feedback.length) continue;
      phase = "review";
      const reviewed = await aiWithFallback(
        "diagnostic_review",
        {
          config,
          diagnostic: draft,
          previousQuestions,
          requestTimeoutMs: remaining(60000),
          schema: z.toJSONSchema(diagnosticReviewSchema),
        },
        true,
        diagnosticReviewSchema,
      );
      if (
        reviewed.provider.startsWith("demo") &&
        process.env.AI_PROVIDER !== "demo"
      )
        throw new HttpError(
          503,
          "Независимая проверка теста недоступна. Тест не опубликован.",
        );
      const review = diagnosticReviewSchema.parse(JSON.parse(reviewed.content));
      feedback = review.issues;
      if (review.approved && !feedback.length)
        return storedDiagnosticSchema.parse({
          ...draft,
          questions: shuffledDiagnostic(draft.questions),
          version: 1,
          provider: generated.provider,
          reviewProvider: reviewed.provider,
          createdAt: Date.now(),
        });
      if (!feedback.length)
        feedback = [
          "Проверяющий не подтвердил корректность теста. Перепроверьте формулировки и ответы.",
        ];
    } catch (error) {
      if (!(error instanceof AIContractError)) throw error;
      if (phase === "generation") previousCandidate = error.candidate;
      feedback = error.issues.map((i) => `${phase}: ${i.path}: ${i.message}`);
    }
  }
  throw new DiagnosticValidationError(feedback);
}
