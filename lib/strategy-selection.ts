import type { DB } from "./db";
import type { LearnerState, Exercise } from "./types";
import { equationOf, type AdaptationFormat } from "./didapt-spec";
export function strategyContext(model: LearnerState, ex: Exercise) {
  return [
    ex.kind,
    ex.difficulty < 0.4 ? "easy" : ex.difficulty < 0.7 ? "medium" : "hard",
    !model.bkt || model.bkt.observations < 5
      ? "unknown"
      : model.bkt.probability < 0.4
        ? "foundation"
        : model.bkt.probability < 0.75
          ? "developing"
          : "secure",
  ].join(":");
}
export async function chooseStrategy(
  db: DB,
  userId: string,
  skillId: string,
  model: LearnerState,
  ex: Exercise,
  fallback: AdaptationFormat,
) {
  const context = strategyContext(model, ex);
  const rows = await db.all(
    "SELECT format,COUNT(*) AS n,AVG(reward) AS mean FROM strategy_trials WHERE user_id=? AND skill_id=? AND context_key=? GROUP BY format",
    [userId, skillId, context],
  );
  const compatible: AdaptationFormat[] = equationOf(ex)
    ? [
        "balance_equation_game",
        "interactive_diagram",
        "step_by_step_tutor",
        "flashcards",
      ]
    : ["step_by_step_tutor", "interactive_diagram", "flashcards"];
  const measured = rows.filter(
      (r) => compatible.includes(r.format) && r.n >= 3,
    ),
    total = rows.reduce((n, r) => n + Number(r.n), 0);
  if (total < 6 || measured.length < 2)
    return {
      type: fallback,
      context,
      reason:
        "Для сравнения методов в этом контексте недостаточно независимых проверок.",
    };
  // Bounded deterministic exploration: at most one alternative per ten completed comparisons.
  if (total % 10 === 0) {
    const least = [...compatible].sort(
      (a, b) =>
        (rows.find((r) => r.format === a)?.n || 0) -
        (rows.find((r) => r.format === b)?.n || 0),
    )[0];
    return {
      type: least,
      context,
      reason:
        "Проверяем альтернативу: это одна исследовательская попытка на десять завершённых сравнений по этому навыку и сходной сложности.",
    };
  }
  const best = measured.sort((a, b) => b.mean - a.mean)[0];
  return {
    type: best.format as AdaptationFormat,
    context,
    reason:
      "Выбран формат с лучшим средним результатом независимых проверок в этом навыке, диапазоне сложности и исходной оценке знаний. Сравнение наблюдательное; причинный эффект не установлен.",
  };
}
