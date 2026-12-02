import { HttpError } from "./auth";
export function generationBudget(duration = 230000) {
  const end = Date.now() + duration;
  return (cap = 90000) => {
    const remaining = end - Date.now();
    if (remaining < 4000)
      throw new HttpError(
        504,
        "Подготовка заняла слишком долго. Сохранённые материалы доступны; повторите запрос позже.",
      );
    return Math.min(cap, remaining);
  };
}
