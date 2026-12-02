const labels: Record<string, string> = {
  Locked: "Откроется позже",
  Available: "Можно начать",
  Learning: "Изучаете",
  Practice: "Есть практика",
  Mastered: "Освоено",
  "Needs Review": "Пора повторить",
  choice: "Один вариант",
  multi: "Несколько вариантов",
  number: "Числовой ответ",
  text: "Короткий ответ",
  formula: "Формула",
  matching: "Соответствия",
  ordering: "Порядок действий",
  dragdrop: "Расставьте по порядку",
  code: "Код",
  open: "Развёрнутый ответ",
  explain: "Объяснение",
  problem: "Задача",
  project: "Проект",
  "Micro Lesson": "Дополнительный урок",
  "Visual Explanation": "Наглядное объяснение",
  "Interactive Simulation": "Интерактивный пример",
  "Simpler Explanation": "Простое объяснение",
  "Practice Exercise": "Дополнительная практика",
  "Spaced Review": "Повторение",
  Continue: "Продолжить",
  Quiz: "Тест",
  Flashcards: "Карточки",
  MatchingGame: "Соответствия",
  OrderingGame: "Порядок действий",
  Timeline: "Линия времени",
  Diagram: "Схема",
  Graph: "График",
  CoordinatePlane: "Координатная плоскость",
  VectorPlayground: "Векторы",
  CodeEditor: "Редактор кода",
  CodeExecutionResult: "Результат кода",
  DragDrop: "Перетаскивание",
  InteractiveTable: "Таблица",
  SimulationControls: "Параметры модели",
  MemoryGame: "Тренировка памяти",
  FillBlank: "Заполнить пропуск",
  ConceptCards: "Карточки понятий",
  StepVisualizer: "Решение по шагам",
  Comparison: "Сравнение",
  FormulaPlayground: "Формулы",
  beginner: "С нуля",
  intermediate: "Знаю основы",
  advanced: "Продвинутый",
  visual: "Схемы и примеры",
  practical: "Практика",
  reading: "Чтение",
  Beginner: "С нуля",
  Development: "Программирование",
  Creative: "Творчество",
  Mathematics: "Математика",
  Languages: "Языки",
  "Reverse Question": "Объясните решение",
  Challenge: "Задание посложнее",
  "Alternative Explanation": "Другое объяснение",
  "Spaced Repetition": "Повторение",
  Analogy: "Понятная аналогия",
  "Interactive Exercise": "Интерактивное задание",
  none: "Без изменений",
  "Repeated conceptual mistakes suggest a missing foundation.":
    "Повторяющиеся ошибки указывают на пробел в основах.",
  "Repeated errors suggest the current explanation is not connecting.":
    "Повторяющиеся ошибки показывают, что стоит попробовать другое объяснение.",
  "Correctness depends on hints; independent recall needs checking.":
    "Ответы верны с подсказками. Стоит проверить самостоятельное решение.",
  "Fast, independent answers suggest the current difficulty is too low.":
    "Самостоятельные ответы даются легко. Можно попробовать задание сложнее.",
  "Sustained hesitation suggests cognitive overload.":
    "Долгие затруднения могут указывать на перегрузку.",
  "Previously understood material is becoming difficult to recall.":
    "Пройденную тему стало труднее вспомнить.",
  "A short sequence of errors merits a gentle visual hint.":
    "Несколько ошибок подряд: попробуйте наглядную подсказку.",
  "Learning is progressing steadily.": "Обучение идёт последовательно.",
};
export const ru = (value: string) =>
  /^\d+ recent observations support this intervention\./.test(value)
    ? "Последние ответы указывают, что дополнительное объяснение может помочь."
    : labels[value] || value;
export function russianError(message: string, status = 500) {
  if (/[а-яё]/i.test(message)) return message;
  const errors: Record<string, string> = {
    "Course not found.": "Курс не найден.",
    "Lesson not found.": "Урок не найден.",
    "Exercise not found.": "Задание не найден.",
    "Finish the prerequisite lesson first.":
      "Сначала завершите предыдущий урок.",
    "Sign in to keep your learning progress.":
      "Войдите, чтобы сохранить прогресс обучения.",
    "Invalid email or password.": "Неверная почта или пароль.",
    "Email is already registered.": "Эта почта уже зарегистрирована.",
    "Pass a practice check before completing this lesson.":
      "Выполните задание перед завершением урока.",
  };
  return (
    errors[message] ||
    (status === 401
      ? "Войдите в аккаунт или проверьте почту и пароль."
      : status === 403
        ? "Это действие недоступно для вашего аккаунта."
        : status === 404
          ? "Не удалось найти запрошенные данные."
          : status === 409
            ? "Не удалось выполнить действие. Проверьте, завершён ли предыдущий шаг."
            : status === 429
              ? "Слишком много запросов. Попробуйте немного позже."
              : status === 400
                ? "Проверьте введённые данные."
                : "Не удалось выполнить запрос. Попробуйте ещё раз.")
  );
}
