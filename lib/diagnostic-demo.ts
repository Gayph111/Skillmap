import { HttpError } from "./auth";
import { questionsFor, subjectOf, type IntakeConfig } from "./intake";
import type { DiagnosticQuestion } from "./diagnostic-contract";
// Fixtures exclusively for explicit Demo/test mode; never a production fallback.
export function demoDiagnostic(config: IntakeConfig) {
  const bank = structuredClone(questionsFor(config.goal));
  if (/blender|блендер/i.test(config.goal)) {
    const fixtures = [
      [
        "axis",
        "Сцена и координаты",
        "Какая ось в стандартной системе координат Blender направлена вверх?",
        ["Z", "X", "Y", "Все оси одновременно"],
        "Вертикальное направление задаётся осью Z.",
      ],
      [
        "move",
        "Преобразования",
        "Какая клавиша запускает перемещение выбранного объекта в стандартной раскладке Blender?",
        ["G", "R", "S", "F12"],
        "Клавиша G запускает перемещение выбранного объекта.",
      ],
      [
        "rotate",
        "Преобразования",
        "Какая клавиша запускает поворот выбранного объекта в стандартной раскладке Blender?",
        ["R", "G", "S", "F12"],
        "Клавиша R запускает операцию поворота.",
      ],
      [
        "scale",
        "Преобразования",
        "Какая клавиша запускает масштабирование выбранного объекта в стандартной раскладке Blender?",
        ["S", "G", "R", "F12"],
        "Клавиша S запускает изменение масштаба объекта.",
      ],
      [
        "edit",
        "Редактирование модели",
        "Какой режим Blender позволяет редактировать отдельные вершины сетки?",
        [
          "Edit Mode",
          "Object Mode",
          "Просмотр результата рендера",
          "Просмотрщик видео",
        ],
        "В Edit Mode редактируются элементы сетки: вершины, рёбра и грани.",
      ],
      [
        "vertex",
        "Редактирование модели",
        "Что представляет собой вершина полигональной сетки в Blender?",
        [
          "Точку в пространстве",
          "Всю сцену",
          "Источника света",
          "Материал объекта",
        ],
        "Вершина задаёт точку сетки; рёбра соединяют вершины, а грани образуют поверхности.",
      ],
    ];
    bank.push(
      ...(fixtures.map(([id, area, prompt, options, explanation]) => ({
        id,
        area,
        prompt,
        options,
        correct: 0,
        explanation,
      })) as typeof bank),
    );
  }

  const extras: Record<
    string,
    {
      id: string;
      area: string;
      prompt: string;
      options: string[];
      correct: number;
      explanation: string;
    }[]
  > = {
    physics: [
      {
        id: "reflection",
        area: "Оптика",
        prompt:
          "Луч падает на зеркало под углом 30° к нормали. Каков угол отражения к нормали?",
        options: ["30", "60", "90", "0"],
        correct: 0,
        explanation:
          "Угол отражения равен углу падения относительно нормали: 30°.",
      },
    ],
    math: [
      {
        id: "probability",
        area: "Вероятность",
        prompt:
          "Игральный кубик симметричен. Какова вероятность выпадения одного заданного числа?",
        options: ["1/6", "1/3", "1/2", "1"],
        correct: 0,
        explanation:
          "Из шести равновероятных исходов подходит один, поэтому вероятность 1/6.",
      },
    ],
    python: [
      {
        id: "length",
        area: "Коллекции",
        prompt:
          "Какой результат выдаст Python при выполнении print(len([2, 4, 6]))?",
        options: ["3", "2", "6", "Ошибка"],
        correct: 0,
        explanation:
          "len возвращает число элементов списка. Здесь три элемента.",
      },
      {
        id: "dictionary",
        area: "Словари",
        prompt:
          'Какое значение выдаст Python при выполнении print({"x": 4}["x"])?',
        options: ["4", "x", "1", "Ошибка"],
        correct: 0,
        explanation:
          "Обращение по существующему ключу x возвращает связанное с ним число 4.",
      },
    ],
    english: [
      {
        id: "article",
        area: "Артикли",
        prompt: "Choose an article: I ate ___ apple after lunch.",
        options: ["an", "a", "the only", "some"],
        correct: 0,
        explanation:
          "Перед исчисляемым apple в единственном числе со значением одного неопределённого предмета используется an.",
      },
      {
        id: "plural",
        area: "Множественное число",
        prompt: "Choose the correct plural form of the noun child.",
        options: ["children", "childs", "childes", "child"],
        correct: 0,
        explanation:
          "У существительного child неправильная форма множественного числа — children.",
      },
    ],
  };
  bank.push(...(extras[subjectOf(config.goal)] || []));
  if (bank.length !== 6)
    throw new HttpError(
      503,
      "Для этой цели нужен подключённый ИИ для генерации диагностики.",
    );
  return {
    questions: bank.map((q, i): DiagnosticQuestion => ({
      ...q,
      concepts: [q.area],
      difficulty: [2, 1, 2, 3, 1, 3][i],
      calculation: null,
    })),
  };
}
