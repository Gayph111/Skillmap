import families from "./topic-catalog.json";
export const topicCatalog = families.flatMap((f) => [
  {
    id: f.id,
    title: f.title,
    family: f.title,
    aliases: [f.title, ...f.aliases],
    broad: true,
  },
  ...f.topics.map((title, i) => ({
    id: `${f.id}-${i}`,
    title,
    family: f.title,
    aliases: [title, `${f.title} ${title}`],
    broad: false,
  })),
]);
export type TopicSupport = {
  status: "supported" | "exploratory" | "unsupported";
  label: string;
  description: string;
  matches: { id: string; title: string; family: string }[];
  catalogSize: number;
};
const normalized = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/физка/g, "физика")
    .replace(/питон/g, "python")
    .replace(/джаваскрипт/g, "javascript")
    .replace(/тайпскрипт/g, "typescript")
    .replace(/[^a-zа-я0-9+.#]+/g, " ")
    .trim();
const noise = new Set(
  "хочу изучить изучать научиться научи меня обучение курс основы основа базовый базовые подготовка подготовиться к для по на с со нуля огэ егэ класс классе класса год лет за месяц экзамен экзамену языке".split(
    " ",
  ),
);
const words = (s: string) =>
  normalized(s)
    .split(" ")
    .filter((w) => w && !noise.has(w) && !/^\d+$/.test(w))
    .map((w) =>
      w.length > 6
        ? w.replace(
            /(иями|ами|ого|ому|ыми|ая|ые|ый|ий|ой|ам|ах|ов|ия|ию|ии|ию|ы|а|у|е)$/,
            "",
          )
        : w,
    );
export function topicSupport(goal: string): TopicSupport {
  const text = normalized(goal),
    tokens = words(goal),
    base = { catalogSize: topicCatalog.length, matches: [] };
  const theory =
    /теори|истори|принцип|модел|физик|математик|безопасност|анализ|критик/.test(
      text,
    );
  if (
    (/телепортац|телекинез|вечн[а-я]* двигател|читать мысли|дышать под водой без/.test(
      text,
    ) &&
      !theory) ||
    /взломать|украсть пароль|изготовить бомб|обойти антивирус/.test(text) ||
    (!theory &&
      /лечить (себя|людей)|назначать лекарств|проводить операци|научиться (плавать|водить|летать|делать сальто)/.test(
        text,
      ))
  )
    return {
      ...base,
      status: "unsupported",
      label: "Эту цель нельзя освоить только на сайте",
      description:
        "Для этой цели нельзя дать достоверный учебный результат в онлайн-тренажёре. Уточните теоретическую часть или выберите обучение с квалифицированным наставником.",
    };
  const matches = topicCatalog
    .map((t) => ({
      t,
      score: Math.max(
        ...t.aliases.map((alias) => {
          const a = words(alias),
            exact = normalized(alias);
          if (!a.length || !tokens.length) return 0;
          if(t.broad && tokens.length>a.length+1)return 0;
          if (text === exact) return 100 + a.length;
          if ((" " + text + " ").includes(" " + exact + " "))
            return 75 + a.length;
          const covered = a.filter((w) => tokens.includes(w)).length;
          return covered === a.length && (t.broad || a.length/tokens.length>=0.65) ? 50 + a.length / tokens.length : 0;
        }),
      ),
    }))
    .filter((x) => x.score >= 50)
    .sort((a, b) => b.score - a.score || Number(a.t.broad) - Number(b.t.broad))
    .slice(0, 3)
    .map((x) => ({ id: x.t.id, title: x.t.title, family: x.t.family }));
  return matches.length
    ? {
        ...base,
        matches,
        status: "supported",
        label: "Направление есть в каталоге курсов",
        description:
          "В каталоге есть полноценное направление обучения: программа будет состоять из связанных уроков, объяснений и практики. Содержание курса дополнительно проходит автоматическую проверку; наличие в каталоге не заменяет предметную экспертизу.",
      }
    : {
        ...base,
        status: "exploratory",
        label: "Новое направление — обучение возможно",
        description:
          "Точного совпадения в каталоге пока нет. ИИ сначала уточнит цель и составит программу. Если материал нельзя надёжно проверить, курс потребует дополнительной проверки.",
      };
}
