import { z } from "zod";

const line = z.string().min(1).max(500);
const question = z
  .object({
    question: line,
    options: z.array(line).min(2).max(4),
    answerIndex: z.number().int().min(0).max(3),
    explanation: z.string().min(5).max(900),
  })
  .strict()
  .refine(
    (q) =>
      q.answerIndex < q.options.length &&
      new Set(q.options).size === q.options.length,
    "Invalid options",
  );
export const experienceSchema = z
  .object({
    mission: line,
    outcome: line,
    cards: z
      .array(
        z
          .object({
            title: z.string().min(1).max(90),
            text: z.string().min(5).max(450),
            example: line,
          })
          .strict(),
      )
      .min(3)
      .max(5),
    steps: z
      .array(
        z.object({ task: line, reveal: z.string().min(5).max(650) }).strict(),
      )
      .min(2)
      .max(5),
    prediction: question,
    mistake: question,
    recall: question,
    hints: z.array(line).length(3),
    teachBack: z
      .object({ prompt: line, rubric: z.array(line).min(2).max(4) })
      .strict(),
    transfer: z
      .object({
        prompt: line,
        kind: z.enum(["number", "choice"]),
        options: z.array(line).max(4),
        answer: z.string().min(1).max(400),
        hint: line,
        explanation: z.string().min(5).max(900),
      })
      .strict(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (
      p.transfer.kind === "choice" &&
      (p.transfer.options.length < 2 ||
        !p.transfer.options.includes(p.transfer.answer))
    )
      ctx.addIssue({
        code: "custom",
        message: "Transfer answer must be one option",
      });
    if (
      p.transfer.kind === "number" &&
      (!p.transfer.answer.trim() ||
        !Number.isFinite(Number(p.transfer.answer.replace(",", "."))))
    )
      ctx.addIssue({
        code: "custom",
        message: "Transfer number must be finite",
      });
  });
export type LearningExperience = z.infer<typeof experienceSchema>;
export type QuickCard = LearningExperience["cards"][number];
export type LabKind = "atoms" | "circuit" | "motion" | "python" | "steps";
export function relevantCards(cards: QuickCard[], question: string) {
  const stems = [
    ...new Set(
      (question.toLowerCase().match(/[\p{L}]{4,}/gu) || []).map((w) =>
        w.slice(0, 5),
      ),
    ),
  ].filter(
    (w) =>
      !["прави", "приме", "можно", "нужно", "ответ", "какой", "котор"].includes(
        w,
      ),
  );
  const score = (card: QuickCard) =>
    stems.reduce(
      (n, w) =>
        n +
        (`${card.title} ${card.text} ${card.example}`.toLowerCase().includes(w)
          ? 1
          : 0),
      0,
    );
  return [...cards].sort((a, b) => score(b) - score(a)).slice(0, 2);
}
export function labFor(
  lesson: { title: string; content: string; position: number },
  course: { title: string; goal: string },
): LabKind {
  const subject = `${course.title} ${course.goal}`.toLowerCase();
  const topic =
    `${lesson.title} ${lesson.content.slice(0, 2200)}`.toLowerCase();
  if (
    /хими/.test(subject) &&
    /атом|индекс|коэффициент|химическ.{0,20}формул/.test(topic)
  )
    return "atoms";
  if (
    /физик/.test(subject) &&
    /закон ома|сила тока|сопротивлен|электрическ.{0,12}цеп/.test(topic)
  )
    return "circuit";
  if (
    /физик/.test(subject) &&
    /равномерн.{0,20}движ|скорост|путь и время/.test(topic)
  )
    return "motion";
  if (/python|питон|пайтон/.test(subject) && lesson.position === 0)
    return "python";
  return "steps";
}

// A bounded chemical formula parser, shared by the visual model and server tests.
// It counts formula units, not molecules (important for ionic compounds).
export function countAtoms(
  formula: string,
  coefficient = 1,
): Record<string, number> | null {
  const normalized = formula.replace(/[₀-₉]/g, (c) =>
    String("₀₁₂₃₄₅₆₇₈₉".indexOf(c)),
  );
  if (
    !Number.isInteger(coefficient) ||
    coefficient < 1 ||
    coefficient > 6 ||
    normalized.length > 60
  )
    return null;
  const tokens = normalized.match(/[A-Z][a-z]?|\d+|[()]/g);
  if (!tokens || tokens.join("") !== normalized) return null;
  let i = 0;
  function group(depth: number): Record<string, number> | null {
    if (depth > 4) return null;
    const counts: Record<string, number> = {};
    while (i < tokens!.length && tokens![i] !== ")") {
      let part: Record<string, number>;
      const token = tokens![i++];
      if (token === "(") {
        const inner = group(depth + 1);
        if (!inner || tokens![i++] !== ")") return null;
        part = inner;
      } else if (/^[A-Z][a-z]?$/.test(token)) part = { [token]: 1 };
      else return null;
      const n = /^\d+$/.test(tokens![i] || "") ? Number(tokens![i++]) : 1;
      if (n < 1 || n > 12) return null;
      for (const [element, count] of Object.entries(part))
        counts[element] = (counts[element] || 0) + count * n;
    }
    return Object.keys(counts).length ? counts : null;
  }
  const counts = group(0);
  if (!counts || i !== tokens.length) return null;
  for (const element of Object.keys(counts)) counts[element] *= coefficient;
  if (Object.values(counts).reduce((a, b) => a + b, 0) > 180) return null;
  return counts;
}

export function quickCards(content: string): QuickCard[] {
  // Used while the AI activities are preparing, and to backfill old completed lessons.
  // Extract source passages without inventing subject-specific explanations.
  const blocks = content
    .split(/\n\s*\n/)
    .filter((b) => b.trim() && !b.trim().startsWith("```"));
  const cards: QuickCard[] = [];
  let heading = "Главная идея";
  for (const block of blocks) {
    const lines = block.trim().split("\n");
    if (/^#{1,4}\s/.test(lines[0]))
      heading = lines.shift()!.replace(/^#+\s*/, "");
    const text = lines
      .join(" ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .trim();
    if (text.length < 15) continue;
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
    let short = "";
    for (const sentence of sentences) {
      if ((short + sentence).length > 450) break;
      short += sentence;
    }
    if (!short.trim()) continue;
    cards.push({
      title: heading.slice(0, 90),
      text: short.trim(),
      example: "",
    });
    heading = "Запомните";
    if (cards.length === 4) break;
  }
  return cards.length
    ? cards
    : [
        {
          title: "Кратко по теме",
          text: "Откройте разбор урока: исходный материал доступен ниже.",
          example: "",
        },
      ];
}

export function publicExperience(pack: LearningExperience) {
  const hide = ({
    answerIndex,
    explanation,
    ...q
  }: LearningExperience["prediction"]) => q;
  const { transfer, teachBack, ...rest } = pack;
  return {
    ...rest,
    prediction: hide(pack.prediction),
    mistake: hide(pack.mistake),
    recall: hide(pack.recall),
    teachBack: { prompt: teachBack.prompt },
  };
}

export function sourceStudy(content: string) {
  const sections = content.split(/^#{1,4}\s+/m).slice(1);
  const mistakes = sections.find((part) =>
    /^(?:частые|типичные|распространённые|распространенные) ошибки\s*$/i.test(part.split("\n")[0].trim()),
  )?.split("\n").slice(1).join("\n").trim();
  for (const section of sections) {
    const lines = section.trim().split("\n");
    const first = lines.findIndex((line) => /^\s*1[.)]\s+/.test(line));
    if (first < 2) continue;
    const steps = lines.slice(first).join("\n").trim()
      .split(/^\s*\d+[.)]\s+/m).filter((line) => line.trim())
      .map((line) => line.trim());
    if (steps.length >= 2 && steps.length <= 8)
      return { title: lines[0].trim(), problem: lines.slice(1, first).join("\n").trim(), steps, mistakes };
  }
  return { mistakes, steps: [] };
}
