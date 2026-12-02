import { z } from "zod";
import { HttpError } from "./auth";
export type ContractIssue = { path: string; code: string; message: string };
export class AIContractError extends HttpError {
  readonly code = "schema_validation_failed";
  constructor(
    public candidate: unknown,
    public issues: ContractIssue[],
  ) {
    super(
      422,
      "Ответ ИИ не соответствует структуре этапа. Сохранённые этапы не потеряны.",
    );
  }
}
export function parseModelJSON(content: string): any {
  const clean = content
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, "$1")
    .trim();
  try {
    return JSON.parse(clean);
  } catch {
    throw new AIContractError(content.slice(0, 60000), [
      {
        path: "ответ",
        code: "invalid_json",
        message: "Нужен корректный JSON без пояснений вокруг него.",
      },
    ]);
  }
}
export function validateAIContract<T extends z.ZodType>(
  content: string,
  schema: T,
): z.output<T> {
  const candidate = parseModelJSON(content),
    result = schema.safeParse(candidate);
  if (!result.success)
    throw new AIContractError(
      candidate,
      result.error.issues.map((i) => ({
        path: i.path.join(".") || "ответ",
        code: i.code,
        message:
          (
            {
              too_big: "Значение превышает допустимый объём.",
              too_small: "Поле пустое или недостаточно полное.",
              invalid_type: "Неверный тип значения.",
              invalid_value: "Значение не входит в допустимые варианты.",
              unrecognized_keys: "Обнаружены лишние поля.",
            } as Record<string, string>
          )[i.code] || "Проверьте структуру поля.",
      })),
    );
  return result.data;
}
