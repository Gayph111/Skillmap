"use client";
import { useEffect, useRef, useState } from "react";
import { api, openWorkspace } from "./ui";
import type { Row } from "@/lib/types";
export function ExperimentPage() {
  const [view, setView] = useState<Row | null>(null),
    [code, setCode] = useState(""),
    [info, setInfo] = useState<Row | null>(null),
    [consent, setConsent] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [survey, setSurvey] = useState({ satisfaction: 3, clarity: 3, effort: 3 });
  const submission = useRef(""),
    started = useRef(0),
    active = useRef<Record<string, number>>({}),
    focused = useRef("");
  async function refresh() {
    setView(await api("experiments/me"));
    submission.current = crypto.randomUUID();
    setAnswers({});
    started.current = Date.now();
    active.current = {};
    focused.current = "";
  }
  useEffect(() => {
    const q = new URLSearchParams(location.search).get("code");
    if (q) setCode(q);
    openWorkspace()
      .then(refresh)
      .catch((e) => setError(e.message));
    const timer = setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        focused.current
      )
        active.current[focused.current] =
          (active.current[focused.current] || 0) + 1000;
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const p = view?.participant,
    form = view?.form;
  return (
    <div className="research-page participant-page">
      <header>
        <a className="brand" href="/">
          SkillMap<span>.ai</span>
        </a>
        <span className="pill">Учебное исследование</span>
      </header>
      <main>
        <h1>{p?.title || "Присоединиться к занятию"}</h1>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!view && <p>Загружаем ваш этап…</p>}
        {view && !p && (
          <section className="panel">
            <p>
              Введите код, полученный у преподавателя. Имя и контакты не нужны:
              вы получите обозначение участника.
            </p>
            <label>
              Код сессии
              <input
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setInfo(null);
                  setConsent(false);
                }}
              />
            </label>
            <button
              className="button forest"
              disabled={busy || !code}
              onClick={() =>
                act(async () =>
                  setInfo(
                    await api(
                      "experiments/join-info?code=" + encodeURIComponent(code),
                    ),
                  ),
                )
              }
            >
              Посмотреть условия
            </button>
            {info && (
              <div>
                <h2>{info.title}</h2>
                <p className="consent-text">{info.consentText}</p>
                <p>
                  До {info.durationMinutes} минут. Заявленный организатором срок
                  хранения: {info.retentionDays} дней. Можно выйти из
                  исследования. Группа назначается случайно.
                </p>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  Я ознакомился с условиями и согласен участвовать;
                  предусмотренные преподавателем согласования получены.
                </label>
                <button
                  className="button forest"
                  disabled={busy || !consent}
                  onClick={() =>
                    act(async () => {
                      await api("experiments/join", {
                        code,
                        consent: true,
                        consentVersion: info.version,
                      });
                      await refresh();
                    })
                  }
                >
                  Начать
                </button>
              </div>
            )}
          </section>
        )}
        {p && (
          <>
            <ol className="experiment-steps">
              {[
                ["pre", "Входной тест"],
                ["learning", "Обучение"],
                ["post", "Итоговый тест"],
                ["survey", "Опрос"],
                ["completed", "Готово"],
              ].map(([key, title]) => (
                <li
                  key={key}
                  aria-current={p.stage === key ? "step" : undefined}
                >
                  {title}
                </li>
              ))}
            </ol>
            <p className="muted">
              Ваше обозначение: {p.alias}.{" "}
              {p.status !== "running" ? "Сессия закрыта преподавателем." : ""}
            </p>
            {form && (
              <section className="panel">
                <h2>
                  {p.stage === "pre"
                    ? "Что вы уже знаете?"
                    : "Проверим, что получилось освоить"}
                </h2>
                <p>
                  Отвечайте самостоятельно. После отправки результат
                  фиксируется. Ответы и подсказки во время теста скрыты.
                </p>
                {form.map((item: Row, i: number) => (
                  <fieldset
                    key={item.id}
                    onFocus={() => {
                      focused.current = item.id;
                    }}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node))
                        focused.current = "";
                    }}
                  >
                    <legend>
                      {i + 1}. {item.prompt}
                    </legend>
                    {item.kind === "choice" ? (
                      item.options.map((o: string) => (
                        <label className="check-line" key={o}>
                          <input
                            type="radio"
                            name={item.id}
                            checked={answers[item.id] === o}
                            onChange={() =>
                              setAnswers({ ...answers, [item.id]: o })
                            }
                          />
                          {o}
                        </label>
                      ))
                    ) : (
                      <input
                        aria-label={"Ответ на вопрос " + (i + 1)}
                        value={answers[item.id] || ""}
                        onChange={(e) =>
                          setAnswers({ ...answers, [item.id]: e.target.value })
                        }
                      />
                    )}
                  </fieldset>
                ))}
                <button
                  className="button forest"
                  disabled={
                    busy || form.some((i: Row) => !answers[i.id]?.trim())
                  }
                  onClick={() =>
                    act(async () => {
                      await api("experiments/me", {
                        action: "submit",
                        phase: p.stage,
                        submissionId: submission.current,
                        formHash: view.formHash,
                        answers: form.map((i: Row) => ({
                          id: i.id,
                          value: answers[i.id],
                          activeMs: Math.min(
                            active.current[i.id] || 0,
                            Date.now() - started.current,
                          ),
                        })),
                      });
                      await refresh();
                    })
                  }
                >
                  Отправить ответы
                </button>
              </section>
            )}
            {p.stage === "learning" && p.status === "running" && (
              <section className="panel">
                <h2>Ваша программа</h2>
                <p>
                  Пройдите назначенные уроки в своём темпе. Затем вернитесь к
                  итоговому тесту.
                </p>
                {p.lessons.map((l: Row) => (
                  <a
                    className="experiment-lesson"
                    key={l.id}
                    href={
                      "/course/" +
                      p.courseId +
                      "?lesson=" +
                      encodeURIComponent(l.id)
                    }
                  >
                    <span>
                      {l.completed_at ? "✓" : "○"} {l.title}
                    </span>
                    <span>Открыть →</span>
                  </a>
                ))}
                <button
                  className="button forest"
                  disabled={busy || p.lessons.some((l: Row) => !l.completed_at)}
                  onClick={() =>
                    act(async () => {
                      await api("experiments/me", {
                        action: "finish-learning",
                      });
                      await refresh();
                    })
                  }
                >
                  Перейти к итоговому тесту
                </button>
                <button className="text-button" onClick={() => act(refresh)}>
                  Обновить прогресс
                </button>
              </section>
            )}
            {p.stage === "survey" && p.status === "running" && (
              <section className="panel">
                <h2>Как прошло занятие?</h2>
                {(
                  [
                    ["satisfaction", "Насколько вы довольны занятием?"],
                    ["clarity", "Насколько понятными были объяснения?"],
                    ["effort", "Насколько трудным было занятие?"],
                  ] as const
                ).map(([key, title]) => (
                  <label key={key}>
                    {title}
                    <select
                      value={survey[key]}
                      onChange={(e) =>
                        setSurvey({ ...survey, [key]: Number(e.target.value) })
                      }
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n} —{" "}
                          {n === 1
                            ? "очень низко"
                            : n === 5
                              ? "очень высоко"
                              : "средняя оценка"}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <button
                  className="button forest"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await api("experiments/me", {
                        action: "survey",
                        ...survey,
                      });
                      await refresh();
                    })
                  }
                >
                  Завершить участие
                </button>
              </section>
            )}
            {p.stage === "completed" && (
              <section className="panel">
                <h2>Спасибо за участие</h2>
                <p>
                  Ваши ответы сохранены. Преподаватель проанализирует результаты
                  обеих групп вместе с пропусками и ограничениями исследования.
                </p>
                <a className="button forest" href="/">
                  Продолжить обучение
                </a>
              </section>
            )}
            {p.stage === "withdrawn" && (
              <p>
                Вы вышли из исследования. Уже полученные результаты учтены как
                незавершённое участие согласно условиям согласия.
              </p>
            )}
            {!["completed", "withdrawn"].includes(p.stage) && (
              <details>
                <summary>Прекратить участие</summary>
                <p>
                  Дальнейшее прохождение остановится. Если нужно удалить ранее
                  собранные данные, обратитесь к организатору по условиям
                  согласия.
                </p>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await api("experiments/me", { action: "withdraw" });
                      await refresh();
                    })
                  }
                >
                  Выйти из исследования
                </button>
              </details>
            )}
          </>
        )}
      </main>
    </div>
  );
}
