"use client";
import { useCallback, useEffect, useState } from "react";
import { api, openWorkspace, RichText } from "./ui";
import { ConsistencyInspector } from "./consistency-inspector";
import type { Row } from "@/lib/types";
const featureLabels: Record<string, string> = {
  neuralProfile: "Учебный профиль",
  knowledgeGraph: "Граф знаний",
  predictiveEngine: "Прогноз затруднений",
  strategyEngine: "Выбор стратегии",
  adaptiveTasks: "Адаптивные задания",
  generatedMinigames: "Генерируемые компоненты",
  dynamicUI: "Персональный интерфейс",
  spacedRepetition: "Интервальное повторение",
};
const modules = [
  "Curriculum Engine",
  "Event Collector",
  "Neural Profile",
  "Knowledge Graph",
  "Predictive Engine",
  "Strategy Engine",
  "AI Gateway",
  "AI Generator",
  "AI Assistant",
  "Verification Engine",
  "Personal Code Layer",
  "Assessment Engine",
];
const phaseNames: Record<string, string> = {
  draft: "Черновик",
  running: "Идёт",
  closed: "Закрыт",
  pre: "Входной тест",
  learning: "Обучение",
  post: "Итоговый тест",
  survey: "Опрос",
  completed: "Завершено",
  withdrawn: "Выбыл",
  control: "Контроль",
  experimental: "DidApt",
};
const number = (n: unknown) =>
  typeof n === "number"
    ? n.toLocaleString("ru-RU", { maximumFractionDigits: 2 })
    : "Нет данных";
export function ResearchLab() {
  const [ready, setReady] = useState(false);
  const [inspector, setInspector] = useState("");
  const [consistencyCourse,setConsistencyCourse]=useState("");
  const [lab, setLab] = useState<Row | null>(null),
    [sessions, setSessions] = useState<Row[]>([]),
    [courses, setCourses] = useState<Row[]>([]),
    [selected, setSelected] = useState(""),
    [analysis, setAnalysis] = useState<Row | null>(null),
    [tab, setTab] = useState("sessions"),
    [engineModule, setModule] = useState(""),
    [trace, setTrace] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [code, setCode] = useState(""),
    [creating, setCreating] = useState(false),
    [courseId, setCourseId] = useState(""),
    [lessons, setLessons] = useState<string[]>([]),
    [forms, setForms] = useState('{"pre":[],"post":[]}'),
    [features, setFeatures] = useState(
      Object.fromEntries(Object.keys(featureLabels).map((k) => [k, true])),
    ),
    [reviewed, setReviewed] = useState(false),
    [title, setTitle] = useState("Сравнение обучения с DidApt"),
    [hypothesis, setHypothesis] = useState(""),
    [recruitment, setRecruitment] = useState(""),
    [consentText, setConsentText] = useState(""),
    [duration, setDuration] = useState(40),
    [retention, setRetention] = useState(90);
  const course = courses.find((c) => c.id === courseId);
  const refresh = useCallback(async () => {
    const result = await api(
      "research?" +
        new URLSearchParams({
          ...(selected ? { experiment: selected } : {}),
          ...(engineModule ? { module: engineModule } : {}),
          ...(trace ? { trace } : {}),
          ...(consistencyCourse?{course:consistencyCourse}:{}),
          ...(selected && inspector ? { participant: inspector } : {}),
        }),
    );
    setLab(result);
    setSessions((await api("experiments")).experiments);
    if (selected)
      setAnalysis(await api("experiments/" + selected + "/analytics"));
    setError("");
  }, [selected, engineModule, trace, inspector,consistencyCourse]);
  useEffect(() => {
    openWorkspace()
      .then(async () => {
        setReady(true);
        const dashboard = await api("dashboard");
        setCourses(
          dashboard.courses.filter(
            (c: Row) => c.provider !== "experiment-snapshot",
          ),
        );
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!ready) return;
    refresh().catch((e) => setError(e.message));
    const timer = setInterval(
      () => refresh().catch((e) => setError(e.message)),
      5000,
    );
    return () => clearInterval(timer);
  }, [ready, refresh]);
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function prepareForms() {
    if (!courseId) return;
    const result = await api(
      "research/forms?course=" + encodeURIComponent(courseId),
    );
    setForms(JSON.stringify(result.forms, null, 2));
    if (!result.complete)
      setError(
        "В курсе недостаточно разных закрытых вопросов по одним навыкам. Дополните две формы вручную и проверьте их сопоставимость.",
      );
  }
  async function png() {
    if (!selected) return;
    const response = await fetch(
      "/api/experiments/" + selected + "/export?format=svg",
    );
    if (!response.ok) throw Error("Не удалось получить диаграмму.");
    const blob = await response.blob(),
      url = URL.createObjectURL(blob),
      img = new Image();
    try {
      await new Promise<void>((ok, fail) => {
        img.onload = () => ok();
        img.onerror = () => fail(Error("Не удалось отрисовать диаграмму."));
        img.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = 1440;
      canvas.height = 1020;
      canvas.getContext("2d")!.drawImage(img, 0, 0, 1440, 1020);
      const a = document.createElement("a");
      a.download = "skillmap-results.png";
      a.href = canvas.toDataURL("image/png");
      a.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (error && !lab)
    return (
      <div className="research-page">
        <header>
          <a className="brand" href="/">
            SkillMap.ai
          </a>
        </header>
        <main>
          <h1>Research Lab</h1>
          <p role="alert" className="error">
            {error}
          </p>
          <p>
            Доступ назначает владелец проекта. Учебные данные участников
            доступны только организатору соответствующей сессии.
          </p>
          <a className="button" href="/">
            Вернуться к обучению
          </a>
        </main>
      </div>
    );
  return (
    <div className="research-page">
      <header>
        <a className="brand" href="/">
          SkillMap<span>.ai</span>
        </a>
        <span className="pill">Research Lab · защищённый раздел</span>
        <a href="/">К обучению →</a>
      </header>
      <main>
        <div className="section-heading">
          <div>
            <p className="eyebrow">DidApt Engine</p>
            <h1>Исследовательская лаборатория</h1>
            <p>
              Наблюдаемые события, зафиксированные условия и результаты
              участников.
            </p>
          </div>
          <a className="button" href="/experiment">
            Вход участника
          </a>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <nav className="research-tabs">
          {[
            ["sessions", "Эксперименты"],
            ["engine", "Работа движка"],
            ["curriculum", "Программы и версии"],
            ["consistency", "Целостность обучения"],
          ].map(([key, title]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
            >
              {title}
            </button>
          ))}
        </nav>
        {tab === "consistency" && (
          <ConsistencyInspector data={lab?.consistency} onCourse={setConsistencyCourse}/>
        )}
        {tab === "sessions" && (
          <>
            <div className="section-heading">
              <label>
                Сессия
                <select
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setCode("");
                    setAnalysis(null);
                  }}
                >
                  <option value="">Выберите сессию</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} · {phaseNames[s.status]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button forest"
                onClick={() => setCreating(!creating)}
              >
                Создать эксперимент
              </button>
            </div>
            {creating && (
              <section className="panel research-form">
                <h2>Зафиксировать протокол</h2>
                <p>
                  После создания программа, тесты и параметры групп не
                  редактируются. Для изменений создайте новую сессию.
                </p>
                <label>
                  Название
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Исходный курс
                  <select
                    value={courseId}
                    onChange={(e) => {
                      setCourseId(e.target.value);
                      setLessons([]);
                    }}
                  >
                    <option value="">Выберите курс</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                {course && (
                  <fieldset>
                    <legend>Назначенные уроки</legend>
                    {course.lessons.map((l: Row) => (
                      <label className="check-line" key={l.id}>
                        <input
                          type="checkbox"
                          checked={lessons.includes(l.id)}
                          onChange={(e) =>
                            setLessons(
                              e.target.checked
                                ? [...lessons, l.id]
                                : lessons.filter((id) => id !== l.id),
                            )
                          }
                        />
                        {l.title}
                      </label>
                    ))}
                  </fieldset>
                )}
                <label>
                  Гипотеза
                  <textarea
                    value={hypothesis}
                    onChange={(e) => setHypothesis(e.target.value)}
                    placeholder="Какой результат вы проверяете и у какой группы?"
                  />
                </label>
                <label>
                  Набор и условия сравнения
                  <textarea
                    value={recruitment}
                    onChange={(e) => setRecruitment(e.target.value)}
                    placeholder="Кто участвует, как обеспечены одинаковое время и условия?"
                  />
                </label>
                <label>
                  Условия информированного согласия
                  <textarea
                    value={consentText}
                    onChange={(e) => setConsentText(e.target.value)}
                    placeholder="Организатор и контакт, цель, какие данные собираются, внешний ИИ-провайдер, порядок согласия для несовершеннолетних, отказ и удаление данных."
                  />
                </label>
                <div className="research-two">
                  <label>
                    Продолжительность, мин
                    <input
                      type="number"
                      min="5"
                      max="600"
                      value={duration}
                      onChange={(e) => setDuration(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Хранение, дней
                    <input
                      type="number"
                      min="7"
                      max="365"
                      value={retention}
                      onChange={(e) => setRetention(Number(e.target.value))}
                    />
                  </label>
                </div>
                <fieldset>
                  <legend>Функции экспериментальной группы</legend>
                  <p>
                    В контрольной группе все перечисленные функции выключены
                    сервером.
                  </p>
                  {Object.entries(featureLabels).map(([key, label]) => (
                    <label className="check-line" key={key}>
                      <input
                        type="checkbox"
                        checked={features[key]}
                        onChange={(e) =>
                          setFeatures({ ...features, [key]: e.target.checked })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <details open>
                  <summary>Две независимые тестовые формы</summary>
                  <p>
                    Равное количество вопросов и вес навыков. Для итогового
                    теста нужны другие задачи. Только закрытые ответы choice,
                    number или text; ключи остаются на сервере.
                  </p>
                  <button
                    className="text-button"
                    onClick={() => act(prepareForms)}
                    disabled={!courseId}
                  >
                    Предложить вопросы из курса
                  </button>
                  <label>
                    Формы JSON
                    <textarea
                      className="code-editor"
                      rows={14}
                      value={forms}
                      onChange={(e) => setForms(e.target.value)}
                    />
                  </label>
                </details>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                  />
                  Я проверил материалы, правильность ключей, сопоставимость
                  тестов, процедуру согласия и условия обработки данных внешним
                  ИИ-провайдером.
                </label>
                <button
                  className="button forest"
                  disabled={busy || !reviewed || !courseId || !lessons.length}
                  onClick={() =>
                    act(async () => {
                      const result = await api("experiments", {
                        title,
                        courseId,
                        lessonIds: lessons,
                        features,
                        forms: JSON.parse(forms),
                        protocol: {
                          hypothesis,
                          recruitment,
                          durationMinutes: duration,
                          consentText,
                          retentionDays: retention,
                          teacherReviewed: true,
                          consentProcedureReviewed: true,
                          processorReviewed: true,
                        },
                      });
                      setSelected(result.id);
                      setCode(result.joinCode);
                      setCreating(false);
                    })
                  }
                >
                  Сохранить черновик сессии
                </button>
              </section>
            )}
            {selected && (
              <section className="panel">
                <div className="section-heading">
                  <h2>Управление сессией</h2>
                  <span>
                    {phaseNames[
                      sessions.find((s) => s.id === selected)?.status
                    ] || ""}
                  </span>
                </div>
                {code && (
                  <p className="join-code">
                    Код подключения: <strong>{code}</strong>
                    <br />
                    <a
                      href={"/experiment?code=" + encodeURIComponent(code)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Открыть страницу подключения ↗
                    </a>
                  </p>
                )}
                <div className="action-row">
                  {sessions.find((s) => s.id === selected)?.status ===
                    "draft" && (
                    <button
                      className="button forest"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          api("experiments/" + selected, { action: "start" }),
                        )
                      }
                    >
                      Запустить сессию
                    </button>
                  )}
                  {sessions.find((s) => s.id === selected)?.status ===
                    "running" && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          api("experiments/" + selected, { action: "close" }),
                        )
                      }
                    >
                      Закрыть приём и прохождение
                    </button>
                  )}
                  {sessions.find((s) => s.id === selected)?.status !==
                    "closed" && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        act(async () =>
                          setCode(
                            (
                              await api("experiments/" + selected, {
                                action: "rotate-code",
                              })
                            ).joinCode,
                          ),
                        )
                      }
                    >
                      Выпустить новый код
                    </button>
                  )}
                </div>
              </section>
            )}
            {analysis && (
              <>
                <section className="research-metrics">
                  {["control", "experimental"].map((g) => {
                    const s = analysis.groups[g];
                    return (
                      <article className="panel" key={g}>
                        <span>{phaseNames[g]}</span>
                        <h2>{s.n} участников</h2>
                        <p>
                          Завершили {s.completed} · парные тесты {s.paired}
                        </p>
                        <dl>
                          <dt>Входной / итоговый</dt>
                          <dd>
                            {number(s.pre.mean)}% / {number(s.post.mean)}%
                          </dd>
                          <dt>Средний прирост</dt>
                          <dd>{number(s.gain.mean)} п.п.</dd>
                          <dt>Медиана / SD прироста</dt>
                          <dd>
                            {number(s.gain.median)} / {number(s.gain.sd)}
                          </dd>
                          <dt>Без входного / итогового</dt>
                          <dd>
                            {s.missingPre} / {s.missingPost}
                          </dd>
                          <dt>Выбыли</dt>
                          <dd>{s.withdrawn}</dd>
                          <dt>Новых задач решено</dt>
                          <dd>{s.newTasksSolved}</dd>
                          <dt>Повторные ошибки / подсказки</dt>
                          <dd>
                            {s.repeatedErrors} / {s.hints}
                          </dd>
                          <dt>Активное время обучения, среднее</dt>
                          <dd>{number(s.meanLearningActiveSeconds)} сек</dd>
                          <dt>Удовлетворённость</dt>
                          <dd>{number(s.satisfaction.mean)} / 5</dd>
                        </dl>
                      </article>
                    );
                  })}
                </section>
                <section className="panel">
                  <h2>
                    Разность приростов: {number(analysis.comparison.effectPP)}{" "}
                    п.п.
                  </h2>
                  <p>
                    95% интервал:{" "}
                    {analysis.comparison.ci95?.map(number).join(" … ") ||
                      "недостаточно данных"}
                    . Hedges g: {number(analysis.comparison.hedgesG)}
                  </p>
                  <p>{analysis.comparison.method}</p>
                  <img
                    className="research-chart"
                    src={"/api/experiments/" + selected + "/export?format=svg"}
                    alt="Средний прирост в обеих группах"
                  />
                  <div className="action-row">
                    {["csv", "json", "xlsx", "svg", "report"].map((f) => (
                      <a
                        className="button"
                        key={f}
                        href={
                          "/api/experiments/" + selected + "/export?format=" + f
                        }
                      >
                        {f === "report" ? "Отчёт" : f.toUpperCase()}
                      </a>
                    ))}
                    <button className="button" onClick={() => act(png)}>
                      PNG
                    </button>
                  </div>
                  <ul>
                    {analysis.limitations.map((s: string) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </section>
                <section className="panel table-scroll">
                  <h2>Все участники</h2>
                  <table>
                    <thead>
                      <tr>
                        {[
                          "Участник",
                          "Группа",
                          "Этап",
                          "Входной %",
                          "Итоговый %",
                          "Прирост, п.п.",
                        ].map((s) => (
                          <th key={s}>{s}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.rows.map((r: Row) => (
                        <tr key={r.alias}>
                          <td>{r.alias}</td>
                          <td>{phaseNames[r.group]}</td>
                          <td>{phaseNames[r.stage]}</td>
                          <td>{number(r.pre)}</td>
                          <td>{number(r.post)}</td>
                          <td>{number(r.gain)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </>
            )}
          </>
        )}
        {tab === "engine" && lab && (
          <>
            <div className="research-two">
              <label>
                Учебная сессия
                <select
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">Мои операции</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Модуль
                <select
                  value={engineModule}
                  onChange={(e) => setModule(e.target.value)}
                >
                  <option value="">Все модули</option>
                  {modules.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label>
                Общий trace_id
                <input
                  value={trace}
                  onChange={(e) => setTrace(e.target.value)}
                  placeholder="ID цепочки операций"
                />
              </label>
            </div>
            <div className="architecture-grid">
              {modules.map((m) => {
                const last = lab.events.find((e: Row) => e.module === m);
                return (
                  <button
                    key={m}
                    className={"panel " + (last ? "observed" : "")}
                    onClick={() => setModule(engineModule === m ? "" : m)}
                  >
                    <strong>{m}</strong>
                    <small>
                      {last
                        ? last.operation + " · " + last.status
                        : "Нет событий в выборке"}
                    </small>
                    {last && (
                      <time>
                        {new Date(last.created_at).toLocaleTimeString("ru-RU")}
                      </time>
                    )}
                  </button>
                );
              })}
            </div>
            <section className="research-metrics">
              {[
                ["Запросы ИИ", lab.metrics.requests],
                ["Ошибки запросов", lab.metrics.failed],
                ["Попадания в кэш", lab.metrics.cacheHits],
                [
                  "Токены вход / выход",
                  number(lab.metrics.inputTokens) +
                    " / " +
                    number(lab.metrics.outputTokens),
                ],
                ["Средний ответ ИИ, мс", lab.metrics.meanDurationMs],
                [
                  "Brier / прогнозов",
                  number(lab.metrics.brier) +
                    " / " +
                    lab.metrics.predictionCount,
                ],
              ].map(([label, value]) => (
                <article className="panel" key={label}>
                  <span>{label}</span>
                  <h2>{typeof value === "string" ? value : number(value)}</h2>
                </article>
              ))}
            </section>
            <section className="panel">
              <h2>История учебных оценок</h2>
              {!lab.profiles?.length ? (
                <p>Нет наблюдений в выбранной экспериментальной сессии.</p>
              ) : (
                lab.profiles.map((p: Row, i: number) => (
                  <p key={i}>
                    {p.alias} · {p.title}: {Math.round(p.prior * 100)}% →{" "}
                    {Math.round(p.probability * 100)}% ·{" "}
                    {new Date(p.created_at).toLocaleTimeString("ru-RU")}
                  </p>
                ))
              )}
              <p className="muted">
                Это состояния BKT до и после ответа, а не проценты доказанного
                прироста знаний.
              </p>
            </section>
            <section className="panel">
              <h2>Журнал реальных операций</h2>
              <p>
                Обновление каждые 5 секунд. Показаны последние 200 записей в
                выбранном периоде. Сырые запросы к ИИ и личные данные скрыты.
              </p>
              {lab.events.length === 0 && (
                <p>
                  Пока нет событий. Выполните учебное действие или выберите
                  другую сессию.
                </p>
              )}
              {lab.events.map((e: Row) => (
                <details className="trace-row" key={e.id}>
                  <summary>
                    <time>
                      {new Date(e.created_at).toLocaleTimeString("ru-RU")}
                    </time>
                    <strong>{e.module}</strong>
                    <span>
                      {e.operation} · {e.status}
                    </span>
                    <small>{e.duration_ms} мс</small>
                  </summary>
                  <button
                    className="text-button"
                    onClick={() => setTrace(e.trace_id)}
                  >
                    Цепочка {e.trace_id}
                  </button>
                  <pre>
                    {JSON.stringify(
                      { input: e.input, output: e.output },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              ))}
            </section>
          </>
        )}
        {tab === "curriculum" && lab && (
          <>
            <section className="panel">
              <h2>Сохранённые генерации</h2>
              {lab.jobs.length === 0 && <p>Созданий курса пока нет.</p>}
              {lab.jobs.map((j: Row) => (
                <div className="experiment-lesson" key={j.id}>
                  <span>
                    {j.kind === "curriculum"
                      ? "Программа курса"
                      : "Материал урока"}{" "}
                    · этап {j.stage} · {j.status}
                    {j.error_code && " · " + j.error_code}
                  </span>
                  <a href={"/create?job=" + j.id}>Открыть этапы →</a>
                </div>
              ))}
            </section>
            <section className="panel">
              <h2>Эволюция интерфейса</h2>
              {selected && (
                <label>
                  Владелец персонального слоя
                  <select
                    value={inspector}
                    onChange={(e) => setInspector(e.target.value)}
                  >
                    <option value="">Мой профиль</option>
                    {analysis?.rows.map((r: Row) => (
                      <option key={r.alias} value={r.alias}>
                        {r.alias}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <p>
                Базовый интерфейс → сохранённые персональные версии. Ниже
                показаны параметры реальных изменений.
              </p>
              {lab.versions.map((v: Row, i: number) => (
                <details key={v.id}>
                  <summary>
                    Версия {v.version} · {v.status} · {v.scope}
                  </summary>
                  <pre>{JSON.stringify(v.config, null, 2)}</pre>
                  {lab.versions[i + 1] && (
                    <p>
                      Изменены:{" "}
                      {Object.keys(v.config)
                        .filter(
                          (k) =>
                            JSON.stringify(v.config[k]) !==
                            JSON.stringify(lab.versions[i + 1].config[k]),
                        )
                        .join(", ") || "нет различий"}
                    </p>
                  )}
                </details>
              ))}
            </section>
            <section className="panel">
              <h2>Сгенерированные программные компоненты</h2>
              {lab.artifacts.length === 0 && (
                <p>Пока нет сохранённых компонентов.</p>
              )}
              {lab.artifacts.map((a: Row) => (
                <details key={a.id}>
                  <summary>
                    Версия {a.version} · {a.status}
                  </summary>
                  <pre>{JSON.stringify(a.validation, null, 2)}</pre>
                  <details>
                    <summary>Сохранённые HTML, CSS и JavaScript</summary>
                    <pre>{JSON.stringify(a.config, null, 2)}</pre>
                  </details>
                  {["preview", "active"].includes(a.status) && (
                    <iframe
                      title="Изолированный предпросмотр"
                      sandbox="allow-scripts"
                      referrerPolicy="no-referrer"
                      src={
                        "/api/research/artifact/" +
                        a.id +
                        (selected
                          ? "?experiment=" + encodeURIComponent(selected)
                          : "")
                      }
                    />
                  )}
                </details>
              ))}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
