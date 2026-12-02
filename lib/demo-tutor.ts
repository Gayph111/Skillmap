import type { Row } from "./types";
export function demoTutor(input: Row) {
  const text = String(input.message || "");
  const russian = true;
  const title = input.lesson?.title || input.course?.title || "your next idea";
  const low = title.toLowerCase();
  const confused =
    /не понял|не понимаю|confus|do not understand|don't understand|stuck|объясн|simplif/i.test(
      text,
    );
  const last = input.lastMistake;
  const analogy = /variable|types|перемен/.test(low)
    ? {
        en: "Think of labelled drawers: the name is the label, the value is what is stored inside. Assignment replaces the contents; printing only reads them.",
        ru: "Представь подписанные ящики: имя переменной — это подпись, значение — содержимое. Присваивание заменяет содержимое, а print только читает его.",
      }
    : /fraction|дроб/.test(low)
      ? {
          en: "Imagine equal-sized pieces of a whole. The denominator chooses the piece size, the numerator counts pieces. Convert to the same size before adding.",
          ru: "Представь одинаковые части целого. Знаменатель задаёт размер части, числитель считает части. Перед сложением приведи их к одному размеру.",
        }
      : /vector|coord/.test(low)
        ? {
            en: "A vector is an arrow with horizontal and vertical movement. For (3,4), the arrow moves 3 units right and 4 up. Its length is 5, not 7.",
            ru: "Вектор — стрелка с горизонтальным и вертикальным перемещением. (3,4) означает 3 вправо и 4 вверх. Длина равна 5, а не сумме 7.",
          }
        : {
            en: "Trace one small example. Identify the input, the rule that changes it and the result. Change one input and predict how the result changes.",
            ru: "Разбери один маленький пример: исходные данные, правило преобразования и результат. Измени один параметр и предскажи, как изменится результат.",
          };
  const lesson = input.lesson?.content?.slice(0, 1500) || "";
  if (russian)
    return `Разберём **${title}** по одному шагу.\n\n${confused ? "Где именно теряется связь: в значении терминов, в логике шагов или в самостоятельном применении? Выбери один пункт — так мы найдём фундаментальную проблему." : "Начни с маленького примера и объясни, почему он работает."}\n\n${analogy.ru}\n\n${last ? `В последней попытке стоит разобрать: ${last}\n\n` : ""}${lesson}\n\n*Это Demo AI: он использует материалы курса и историю обучения. Для свободных вопросов по любой теме подключи реальную модель.*`;
  return `**${title}**\n\n${confused ? "Let’s locate the missing connection. Is the difficult part **what the terms mean**, **why the steps work**, or **applying the idea yourself**? Choose one and we will work on that foundation." : "Start with one small example, then predict how a change in its input affects its result."}\n\n${analogy.en}\n\n${last ? `In your last attempt, the key issue was: ${last}\n\n` : ""}${lesson}\n\n*Demo tutor uses course material and learning history. A live AI provider supports unrestricted questions.*`;
}
