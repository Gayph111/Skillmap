import { z } from "zod";
import type { CourseSeed } from "./content";

export const intakeSchema = z.object({
  goal: z.string().trim().min(3).max(500),
  intent: z.enum(["exam", "basics", "deepen", "project"]),
  level: z.enum(["beginner", "intermediate", "advanced"]),
  minutes: z.number().int().min(5).max(180),
  deadline: z.string().max(30).default(""),
  target: z.string().trim().min(2).max(200),
  depth: z.enum(["overview", "standard", "deep"]).optional(),
  presentation: z.enum(["text", "cards"]).optional(),
});
export type IntakeConfig = z.infer<typeof intakeSchema>;
export interface Question {
  id: string;
  area: string;
  prompt: string;
  options: string[];
  correct: number;
  explanation: string;
  difficulty?: number;
  concepts?: string[];
}
const q = (
  id: string,
  area: string,
  prompt: string,
  options: string[],
  correct: number,
  explanation: string,
): Question => ({ id, area, prompt, options, correct, explanation });
const banks: Record<string, Question[]> = {
  physics: [
    q(
      "speed",
      "Механика",
      "Велосипедист проехал 120 м за 20 с. Какова его средняя скорость?",
      ["6 м/с", "100 м/с", "2400 м/с", "0,17 м/с"],
      0,
      "Средняя скорость v = s / t = 120 / 20 = 6 м/с.",
    ),
    q(
      "force",
      "Силы",
      "На тело массой 2 кг действует равнодействующая сила 6 Н. Чему равно ускорение?",
      ["12 м/с²", "3 м/с²", "8 м/с²", "0 м/с²"],
      1,
      "По второму закону Ньютона a = F / m = 6 / 2 = 3 м/с².",
    ),
    q(
      "heat",
      "Тепловые явления",
      "Воду нагревают без кипения. Масса и удельная теплоёмкость постоянны. Если изменение температуры увеличить вдвое, количество теплоты…",
      [
        "Не изменится",
        "Уменьшится вдвое",
        "Увеличится вдвое",
        "Увеличится вчетверо",
      ],
      2,
      "Q = cmΔT: при постоянных c и m количество теплоты пропорционально изменению температуры.",
    ),
    q(
      "current",
      "Электричество",
      "Напряжение на резисторе 6 В, сопротивление 3 Ом. Какова сила тока?",
      ["18 А", "0,5 А", "9 А", "2 А"],
      3,
      "По закону Ома I = U / R = 6 / 3 = 2 А.",
    ),
    q(
      "measurement",
      "Измерения",
      "Между отметками 10 и 20 мл на шкале мензурки пять равных интервалов. Какова цена деления?",
      ["5 мл", "2 мл", "10 мл", "50 мл"],
      1,
      "Цена деления — разность подписанных значений, делённая на число интервалов: (20 − 10) / 5 = 2 мл.",
    ),
  ],
  math: [
    q(
      "linear",
      "Уравнения",
      "Решите уравнение: 3x + 6 = 15.",
      ["x = 7", "x = 3", "x = 9", "x = −3"],
      1,
      "Вычтем 6 из обеих частей и разделим на 3: x = 3.",
    ),
    q(
      "fraction",
      "Дроби",
      "Чему равно 1/2 + 1/3?",
      ["2/5", "1/6", "5/6", "2/6"],
      2,
      "Общий знаменатель 6: 3/6 + 2/6 = 5/6.",
    ),
    q(
      "percent",
      "Проценты",
      "Цена 800 ₽ снизилась на 25%. Какова новая цена?",
      ["600 ₽", "775 ₽", "200 ₽", "1000 ₽"],
      0,
      "25% от 800 — это 200. Новая цена 800 − 200 = 600 ₽.",
    ),
    q(
      "graph",
      "Функции",
      "Для функции y = 2x − 1 найдите y при x = 3.",
      ["6", "7", "5", "3"],
      2,
      "Подставляем x = 3: y = 2 × 3 − 1 = 5.",
    ),
    q(
      "geometry",
      "Геометрия",
      "Катеты прямоугольного треугольника равны 3 и 4. Чему равна гипотенуза?",
      ["7", "12", "25", "5"],
      3,
      "По теореме Пифагора c = √(3² + 4²) = 5.",
    ),
  ],
  python: [
    q(
      "expression",
      "Выражения",
      "Что выведет Python: print(2 + 3 * 2)?",
      ["10", "8", "232", "Ошибка"],
      1,
      "Умножение выполняется раньше сложения: 2 + 6 = 8.",
    ),
    q(
      "types",
      "Типы данных",
      'Что получится после выполнения "2" + "3"?',
      ["5", '"23"', "6", "Ошибка"],
      1,
      "Для строк оператор + соединяет текст.",
    ),
    q(
      "loop",
      "Циклы",
      "Сколько раз выполнится тело цикла for i in range(3)?",
      ["2", "4", "3", "1"],
      2,
      "range(3) даёт значения 0, 1, 2 — три итерации.",
    ),
    q(
      "function",
      "Функции",
      "Для чего используется return внутри функции?",
      [
        "Вернуть результат вызывающему коду",
        "Всегда вывести текст на экран",
        "Создать цикл",
        "Импортировать модуль",
      ],
      0,
      "return завершает вызов функции и передаёт значение вызывающему коду.",
    ),
  ],
  english: [
    q(
      "present",
      "Времена",
      "Выберите вариант: She ___ to school every day.",
      ["go", "goes", "going", "gone"],
      1,
      "В Present Simple с she глагол получает окончание -s.",
    ),
    q(
      "past",
      "Прошедшее время",
      "Выберите вариант: Yesterday I ___ a book.",
      ["buy", "buyed", "bought", "buying"],
      2,
      "Прошедшая форма неправильного глагола buy — bought.",
    ),
    q(
      "condition",
      "Условные предложения",
      "Выберите вариант: If I had more time, I ___ travel more.",
      ["will", "would", "can", "am"],
      1,
      "Во втором условном предложении используется would + инфинитив.",
    ),
    q(
      "meaning",
      "Понимание текста",
      'Что означает фраза "I have been working here for two years"?',
      [
        "Я работал здесь два года и ушёл",
        "Я начну работать через два года",
        "Я работаю здесь уже два года",
        "Я работаю здесь дважды в год",
      ],
      2,
      "Действие началось в прошлом и продолжается сейчас.",
    ),
  ],
};
export const intentLabels = {
  exam: "Подготовиться к экзамену",
  basics: "Разобраться с основами",
  deepen: "Углубить знания",
  project: "Сделать конкретный проект",
};
export const levelLabels = {
  beginner: "С нуля",
  intermediate: "Знаю основы",
  advanced: "Уже уверенно решаю задачи",
};
export function normalizeGoal(goal: string) {
  return goal
    .trim()
    .replace(/физка/gi, "Физика")
    .replace(/огэ/gi, "ОГЭ")
    .replace(/егэ/gi, "ЕГЭ")
    .replace(/\s+/g, " ");
}
export function subjectOf(goal: string) {
  const g = normalizeGoal(goal).toLowerCase();
  if (/физик|physics/.test(g)) return "physics";
  if (/математ|алгебр|геометр|algebra|math/.test(g)) return "math";
  if (/python|питон|пайтон/.test(g)) return "python";
  if (/англий|english/.test(g)) return "english";
  return "other";
}
export function makeBrief(config: IntakeConfig) {
  const goal = normalizeGoal(config.goal);
  const exam = /ОГЭ/.test(goal) ? "ОГЭ" : /ЕГЭ/.test(goal) ? "ЕГЭ" : null;
  if (exam && config.intent !== "exam")
    throw Error(
      `В запросе указан ${exam}. Выберите подготовку к экзамену или измените запрос.`,
    );
  if (config.intent === "exam" && !exam)
    throw Error("Укажите в цели название экзамена, например ОГЭ по физике.");
  const subject = subjectOf(goal);
  const title =
    exam && subject === "physics"
      ? `Подготовка к ${exam} по физике`
      : exam && subject === "math"
        ? `Подготовка к ${exam} по математике`
        : goal;
  const outline =
    subject === "physics" && config.intent === "exam"
      ? [
          "Единицы, измерения и чтение графиков",
          "Механика: движение, силы, энергия",
          "Тепловые явления",
          "Электричество, магнетизм и оптика",
          "Эксперимент и смешанная практика к экзамену",
        ]
      : subject === "math" && config.intent === "exam"
        ? [
            "Вычисления, дроби и проценты",
            "Уравнения и неравенства",
            "Функции и графики",
            "Геометрия",
            "Вероятность и смешанная экзаменационная практика",
          ]
        : [
            "Базовые понятия и необходимые основы",
            "Разбор примеров по вашей цели",
            "Самостоятельная практика",
            config.intent === "project"
              ? `Проект: ${config.target}`
              : `Проверка результата: ${config.target}`,
          ];
  return {
    originalGoal: config.goal,
    goal,
    title,
    subject,
    exam,
    intent: config.intent,
    target: config.target,
    depth: config.depth || "standard",
    depthInstruction:
      config.depth === "deep"
        ? "Дайте дополнительные подтемы, задания на перенос и итоговую самостоятельную работу."
        : config.depth === "overview"
          ? "Сосредоточьтесь на основных понятиях и короткой проверке каждого; не выдавайте обзор за полное освоение."
          : "Разберите основы, примеры и самостоятельную практику каждого навыка.",
    presentation: config.presentation || "cards",
    outline,
  };
}
export function questionsFor(goal: string) {
  return banks[subjectOf(goal)] || [];
}
export function publicQuestions(
  goal: string,
  questions: Question[] = questionsFor(goal),
) {
  // Allowlist: neither keys, calculations nor explanations leave the server before submission.
  return questions.map(({ id, area, prompt, options }) => ({
    id,
    area,
    prompt,
    options,
  }));
}
export function diagnosticNext(
  goal: string,
  answers: Record<string, number | null>,
  lastId: string,
  questions: Question[] = questionsFor(goal),
) {
  const bank = questions,
    last = bank.find((q) => q.id === lastId);
  if (
    !last ||
    !(lastId in answers) ||
    Object.keys(answers).some((id) => !bank.some((q) => q.id === id))
  )
    throw Error("Неизвестный вопрос диагностики.");
  for (const q of bank)
    if (
      answers[q.id] !== undefined &&
      answers[q.id] !== null &&
      (!Number.isInteger(answers[q.id]) ||
        answers[q.id]! < 0 ||
        answers[q.id]! >= q.options.length)
    )
      throw Error("Неверный вариант ответа.");
  const difficulty: Record<string, number> = {
    speed: 1,
    measurement: 1,
    force: 3,
    heat: 2,
    current: 2,
    linear: 2,
    fraction: 1,
    percent: 2,
    graph: 2,
    geometry: 3,
    expression: 1,
    types: 1,
    loop: 2,
    function: 3,
  };
  const difficultyOf = (q: Question) => q.difficulty || difficulty[q.id] || 2;
  const target =
    answers[lastId] === last.correct
      ? Math.min(3, difficultyOf(last) + 1)
      : Math.max(1, difficultyOf(last) - 1);
  const next = bank
    .filter((q) => !(q.id in answers))
    .sort(
      (a, b) =>
        Math.abs(difficultyOf(a) - target) - Math.abs(difficultyOf(b) - target),
    )[0];
  return {
    nextId: next?.id || null,
    difficulty: next ? difficultyOf(next) : null,
    basis:
      "Порядок вопросов уточняется по ответам; короткий тест не доказывает уровень освоения.",
  };
}
export function diagnose(
  goal: string,
  answers: Record<string, number | null>,
  skipped: boolean,
  selfLevel: IntakeConfig["level"],
  questions: Question[] = questionsFor(goal),
) {
  if (Object.keys(answers).some((id) => !questions.some((q) => q.id === id)))
    throw Error("В диагностике есть неизвестный вопрос.");
  if (!skipped && questions.some((q) => !(q.id in answers)))
    throw Error("Ответьте на каждый вопрос или выберите «Не знаю».");
  if (
    questions.some(
      (q) =>
        answers[q.id] != null &&
        (!Number.isInteger(answers[q.id]) ||
          answers[q.id]! < 0 ||
          answers[q.id]! >= q.options.length),
    )
  )
    throw Error("Некорректный вариант ответа.");
  const details = skipped
    ? []
    : questions.map((q) => ({
        id: q.id,
        area: q.area,
        prompt: q.prompt,
        concepts: q.concepts || [q.area],
        correct: answers[q.id] === q.correct,
        unknown: answers[q.id] === null,
        explanation: q.explanation,
      }));
  const score = details.filter((d) => d.correct).length;
  // A short screen identifies gaps; it does not prove advanced mastery or predict exam marks.
  const level =
    skipped || !questions.length
      ? selfLevel
      : questions.filter((q) => q.difficulty === 3).length >= 2 &&
          questions
            .filter((q) => q.difficulty === 3)
            .every((q) => answers[q.id] === q.correct) &&
          score / questions.length >= 0.85
        ? "advanced"
        : score / questions.length >= 0.6
          ? "intermediate"
          : "beginner";
  return {
    score,
    total: skipped ? 0 : questions.length,
    skipped,
    level,
    basis: skipped || !questions.length ? "self-report" : "diagnostic",
    details,
    weakAreas: [
      ...new Set(details.filter((d) => !d.correct).map((d) => d.area)),
    ],
  };
}
export function assertCourseMatchesBrief(
  course: Pick<CourseSeed, "title" | "description"> & {
    topics: { title: string; prompt: string }[];
  },
  brief: Pick<ReturnType<typeof makeBrief>, "subject" | "exam">,
) {
  const heading = `${course.title} ${course.description}`.toLowerCase();
  if (brief.exam && !heading.includes(brief.exam.toLowerCase()))
    throw Error("Курс потерял указанную цель экзамена.");
  const all = `${heading} ${course.topics.map((t) => `${t.title} ${t.prompt}`).join(" ")}`;
  const subject = brief.subject;
  const patterns: Record<string, RegExp> = {
    physics: /физик|механик|physics/i,
    math: /математ|алгебр|геометр|math/i,
    python: /python|питон|пайтон/i,
    english: /англий|english/i,
  };
  if (patterns[subject] && !patterns[subject].test(heading))
    throw Error("Предмет курса не совпал с подтверждённой целью.");
  if (brief.exam && subject === "physics") {
    const coverage = [
      /механик|скорост|сил[аы]|движен/i,
      /тепл|температур/i,
      /электр|ток|магнит/i,
      /измер|эксперимент|график/i,
    ];
    if (coverage.some((p) => !p.test(all)))
      throw Error(
        "Курс по физике не охватывает основные разделы подготовки к экзамену.",
      );
    if (/подставк.{0,30}телефон/.test(heading))
      throw Error("Проект не может заменять подготовку к экзамену.");
  }
}
