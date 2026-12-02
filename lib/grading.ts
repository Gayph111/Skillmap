import type { Exercise } from "./types";
import { evaluateOpen } from "./ai";
export const normalize = (x: any) =>
  String(x).trim().toLowerCase().replace(/\s+/g, " ").replace(/[“”]/g, '"');
export async function grade(ex: Exercise, answer: any) {
  if (["open", "explain", "project", "problem"].includes(ex.kind))
    return evaluateOpen(ex, answer);
  let score = 0;
  if (ex.kind === "number") {
    const num = Number(String(answer).replace(",", "."));
    score =
      String(answer).trim() &&
      Number.isFinite(num) &&
      Math.abs(num - Number(ex.answer)) < 0.0001
        ? 1
        : 0;
  } else if (ex.kind === "multi") {
    const a = new Set(Array.isArray(answer) ? answer : []),
      expected = new Set(ex.answer);
    score = Math.max(
      0,
      ([...a].filter((x) => expected.has(x)).length -
        [...a].filter((x) => !expected.has(x)).length) /
        Math.max(1, expected.size),
    );
  } else if (["matching", "ordering", "dragdrop"].includes(ex.kind)) {
    score = Array.isArray(answer)
      ? ex.answer.reduce(
          (s: number, v: any, i: number) =>
            s + (normalize(v) === normalize(answer[i]) ? 1 : 0),
          0,
        ) / ex.answer.length
      : 0;
  } else if (ex.kind === "code") {
    const clean = normalize(answer).replace(/\s/g, "").replace(/'/g, '"');
    score =
      clean === normalize(ex.answer).replace(/\s/g, "").replace(/'/g, '"')
        ? 1
        : 0;
  } else if (ex.kind === "formula") {
    score =
      normalize(answer).replace(/\s/g, "") ===
      normalize(ex.answer).replace(/\s/g, "")
        ? 1
        : 0;
  } else score = normalize(answer) === normalize(ex.answer) ? 1 : 0;
  return {
    score,
    correctParts:
      score >= 0.99
        ? "Ответ верный."
        : score > 0
          ? "Часть ответа верна."
          : "В ответе есть ошибка. Разберём её по шагам.",
    mistakes: score >= 0.99 ? "" : ex.explanation,
    cause: score >= 0.99 ? "" : ex.hint,
    nextStep:
      score >= 0.99
        ? "Попробуйте ещё один пример самостоятельно и переходите дальше."
        : "Воспользуйтесь подсказкой и попробуйте ещё раз.",
    errorType: score < 0.6 ? ("conceptual" as const) : ("none" as const),
    provider: "deterministic",
  };
}
