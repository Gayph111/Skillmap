import { z } from "zod";
import type { Exercise, LearnerState } from "./types";
import { didaptConfig } from "./didapt";
export const formats = [
  "interactive_diagram",
  "drag_and_drop_matching",
  "balance_equation_game",
  "timeline_sort",
  "quiz",
  "step_by_step_tutor",
  "flashcards",
] as const;
export type AdaptationFormat = (typeof formats)[number];
export const specSchema = z
  .object({
    schema_version: z.literal("2.0"),
    component_type: z.enum(formats),
    skill_id: z.string().min(1).max(100),
    learning_objective: z.string().min(5).max(300),
    title: z.string().min(1).max(100),
    instructions: z.string().min(5).max(1200),
    source_ids: z.array(z.string().max(150)).min(1).max(4),
    hints: z.array(z.string().min(1).max(500)).min(1).max(3),
    items: z
      .array(
        z
          .object({ label: z.string().max(200), value: z.string().max(700) })
          .strict(),
      )
      .min(1)
      .max(8),
    question: z.string().min(5).max(2500),
    options: z.array(z.string().max(500)).max(15),
    equation: z
      .object({
        a: z.number().int().min(1).max(12),
        b: z.number().int().min(-50).max(50),
        c: z.number().int().min(-100).max(100),
      })
      .strict()
      .nullable(),
    validation: z
      .object({
        type: z.enum(["numeric_exact", "text_exact", "ordered_exact"]),
        expected: z.union([
          z.number().finite(),
          z.string().max(500),
          z.array(z.string().max(500)).max(15),
        ]),
      })
      .strict(),
    max_duration_seconds: z.number().int().min(30).max(600),
  })
  .strict();
export type AdaptiveSpec = z.infer<typeof specSchema>;
export function equationOf(ex: Pick<Exercise, "prompt" | "answer" | "kind">) {
  const match = ex.prompt
    .replace(/−/g, "-")
    .match(/(?:(\d+)\s*)?x\s*([+-])\s*(\d+)\s*=\s*(-?\d+)/i);
  if (!match || ex.kind !== "number") return null;
  const a = Number(match[1] || 1),
    b = Number(match[3]) * (match[2] === "-" ? -1 : 1),
    c = Number(match[4]);
  if (
    a < 1 ||
    a > 12 ||
    Math.abs(b) > 50 ||
    Math.abs(c) > 100 ||
    Math.abs((c - b) / a - Number(ex.answer)) > 1e-6
  )
    return null;
  return { a, b, c };
}
export function boundValidation(
  ex: Exercise,
): AdaptiveSpec["validation"] | null {
  if (ex.kind === "number" && Number.isFinite(Number(ex.answer)))
    return { type: "numeric_exact", expected: Number(ex.answer) };
  if (
    ["choice", "text", "formula"].includes(ex.kind) &&
    typeof ex.answer === "string" &&
    ex.answer.length <= 500
  )
    return { type: "text_exact", expected: ex.answer };
  if (
    ["matching", "ordering", "dragdrop"].includes(ex.kind) &&
    Array.isArray(ex.answer)
  )
    return { type: "ordered_exact", expected: ex.answer };
  return null;
}
export function validateAdaptiveSpec(
  input: unknown,
  ex: Exercise,
  skillId: string,
  sourceIds: string[],
) {
  const c = specSchema.parse(input);
  if (
    c.skill_id !== skillId ||
    c.question !== ex.prompt ||
    JSON.stringify(c.validation) !== JSON.stringify(boundValidation(ex))
  )
    throw Error("Unbound answer or skill");
  if (c.source_ids.some((s) => !sourceIds.includes(s)))
    throw Error("Unapproved source");
  if (
    /<\/?[a-z]|javascript:|on\w+\s*=|https?:\/\/|process\.env|\beval\s*\(|\brequire\s*\(/i.test(
      JSON.stringify(c),
    )
  )
    throw Error("Unsafe generated material");
  if (
    c.component_type === "balance_equation_game" &&
    JSON.stringify(c.equation) !== JSON.stringify(equationOf(ex))
  )
    throw Error("Invalid balance");
  if (c.component_type === "balance_equation_game" && !c.equation)
    throw Error("Missing balance");
  if (c.component_type === "drag_and_drop_matching" && ex.kind !== "matching")
    throw Error("No checked pairs");
  if (
    c.component_type === "timeline_sort" &&
    !["ordering", "dragdrop"].includes(ex.kind)
  )
    throw Error("No checked ordering");
  if (c.options.join("\0") !== ex.options.join("\0"))
    throw Error("Unbound options");
  return c;
}
export function publicSpec(spec: AdaptiveSpec) {
  const { validation, ...rest } = spec;
  return rest;
}
export function gradeAdaptive(spec: AdaptiveSpec, answer: unknown) {
  const normalize = (x: unknown) =>
    String(x).trim().toLowerCase().replace(/\s+/g, " ");
  if (spec.validation.type === "numeric_exact")
    return (
      String(answer).trim() !== "" &&
      Number.isFinite(Number(String(answer).replace(",", "."))) &&
      Math.abs(
        Number(String(answer).replace(",", ".")) -
          Number(spec.validation.expected),
      ) < 1e-6
    );
  if (spec.validation.type === "ordered_exact")
    return (
      Array.isArray(answer) &&
      Array.isArray(spec.validation.expected) &&
      answer.length === spec.validation.expected.length &&
      spec.validation.expected.every(
        (v, i) => normalize(v) === normalize(answer[i]),
      )
    );
  return (
    typeof answer === "string" &&
    normalize(answer) === normalize(spec.validation.expected)
  );
}
export function planAdaptation(
  model: LearnerState,
  ex: Exercise,
  lastAt = 0,
  now = Date.now(),
  manual?: AdaptationFormat,
) {
  if (lastAt && now - lastAt < didaptConfig().cooldownMs && !manual)
    return null;
  const recent = model.recent.slice(-didaptConfig().errors),
    wrong =
      recent.length >= didaptConfig().errors &&
      recent.every((o) => o.correct < 0.6);
  if (
    !manual &&
    (!wrong ||
      model.recent.slice(-4).filter((o) => o.correct > 0.8 && !o.hints)
        .length >= 2)
  )
    return null;
  if (!boundValidation(ex)) return null;
  let type =
    manual ||
    (equationOf(ex)
      ? "balance_equation_game"
      : ex.kind === "matching"
        ? "drag_and_drop_matching"
        : ["ordering", "dragdrop"].includes(ex.kind)
          ? "timeline_sort"
          : "step_by_step_tutor");
  const memory = model.formatMemory[type];
  if (!manual && memory?.count >= 2 && memory.benefit / memory.count < 0)
    type =
      type === "interactive_diagram" ? "flashcards" : "interactive_diagram";
  if (type === "balance_equation_game" && !equationOf(ex)) return null;
  if (
    (type === "drag_and_drop_matching" && ex.kind !== "matching") ||
    (type === "timeline_sort" && !["ordering", "dragdrop"].includes(ex.kind))
  )
    return null;
  return {
    type,
    reason: manual
      ? "Вы выбрали другой способ разбора."
      : `${recent.length} последних проверенных ответов по этому навыку содержат ошибки. Предлагаем наглядно разобрать правило${memory?.count >= 2 && memory.benefit < 0 ? " в другом формате: в прошлых контрольных попытках улучшения пока не видно" : ""}. Это предположение, а не точный диагноз.`,
  };
}
