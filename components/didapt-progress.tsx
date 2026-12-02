"use client";
import { useState, useEffect } from "react";
import { api } from "./ui";
import type { Row } from "@/lib/types";
import { formatLabel } from "./didapt-panel";
import type { AdaptationFormat } from "@/lib/didapt-spec";
import { RealProgressChart } from "./personal-runtime";
export function DidaptProgress() {
  const [data, setData] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [enabled, setEnabled] = useState(false),
    [ai, setAI] = useState(false),
    [consent, setConsent] = useState(false),
    [days, setDays] = useState(90),
    [erase, setErase] = useState(false),
    [attemptId, setAttemptId] = useState("");
  async function refresh() {
    const r = await api("didapt-v2");
    setData(r);
    setEnabled(r.preferences.enabled);
    setAI(r.preferences.allowAI);
    setDays(r.preferences.retentionDays);
    setConsent(!!r.preferences.consentVersion);
  }
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("didapt-v2/preferences", {
        enabled,
        allowAI: ai,
        retentionDays: days,
        consent,
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      const r = await api("didapt-v2/erase", { confirm: true });
      setError(r.retained);
      setErase(false);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function recheck() {
    setBusy(true);
    setError("");
    try {
      const r = await api("didapt-v2/rescore", { attemptId });
      setError(
        r.changed
          ? "Оценка исправлена, профиль пересчитан по истории. XP не изменялся."
          : "Оценка подтверждена действующим правилом.",
      );
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "skillmap-learning-profile.json";
    a.click();
    URL.revokeObjectURL(url);
  }
  if (!data)
    return <p role="status">{error || "Загружаем учебный профиль…"}</p>;
  return (
    <section className="didapt-progress">
      <div className="section-heading">
        <h2>Мой учебный профиль</h2>
        <button className="button quiet" onClick={download}>
          Скачать мои данные
        </button>
      </div>
      <p>
        Оценка относится к конкретному навыку и может меняться. Это не
        характеристика интеллекта, здоровья или «типа мозга».
      </p>
      <details
        className="didapt-settings"
        open={!data.preferences.consentVersion}
      >
        <summary>Настройки персонализации и учебные данные</summary>
        <p>
          При включении сохраняются открытия урока и задания, запросы подсказок,
          проверенные ответы, принятие или отказ от объяснения и отложенные
          проверки. Курсор, экран и биометрия не собираются. Основные ответы и
          прогресс курса сохраняются независимо от этих настроек.
        </p>
        <p>
          Для ИИ передаются только учебный источник, цель и параметры задания.
          Имя, почта, идентификатор ученика и его полный ответ в генерацию
          адаптации не отправляются.
        </p>
        {!data.preferences.available && (
          <p>
            Новый механизм выключен конфигурацией сервера (DIDAPT_V2_ENABLED).
          </p>
        )}
        <label>
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />{" "}
          Я ознакомился с описанием этих учебных данных
        </label>
        <label>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={!data.preferences.available}
          />{" "}
          Предлагать персональные объяснения по результатам практики
        </label>
        <label>
          <input
            type="checkbox"
            checked={ai}
            onChange={(e) => setAI(e.target.checked)}
          />{" "}
          Разрешить ИИ готовить инструкции из утверждённых учебных источников
        </label>
        <label>
          Срок хранения подробных событий
          <select value={days} onChange={(e) => setDays(+e.target.value)}>
            <option value={30}>30 дней</option>
            <option value={90}>90 дней</option>
          </select>
        </label>
        <p>
          Агрегаты навыков и история адаптаций сохраняются до сброса профиля.
          Просмотр ниже показывает до 300 последних событий и 50 адаптаций.
        </p>
        <button className="button forest" disabled={busy} onClick={save}>
          {busy ? "Сохраняем…" : "Сохранить настройки"}
        </button>
      </details>
      <div className="didapt-skill-grid">
        {data.skills.map((s: Row) => (
          <article key={s.id}>
            <h3>{s.title}</h3>
            <p className="bkt-status">{s.status}</p>
            <p>
              <strong>Вычисленные оценки</strong>
            </p>
            <div className="didapt-score">
              {Math.round(s.mastery_score * 100)}%{" "}
              <small>текущая оценка освоения</small>
            </div>
            <progress max={1} value={s.mastery_score} />
            {s.bkt && (
              <details className="bkt-details">
                <summary>Вероятностная модель знаний · BKT</summary>
                <p>
                  Вычисленная вероятность освоения:{" "}
                  {Math.round(s.bkt.probability * 100)}%. Она зависит от
                  допущений модели и не равна измеренной уверенности в знаниях.
                </p>
                <p>
                  P(L₀)={s.bkt.parameters.initial}; P(T)=
                  {s.bkt.parameters.transition}; P(G)={s.bkt.parameters.guess};
                  P(S)={s.bkt.parameters.slip}. Параметры пока общие и не
                  откалиброваны на данных платформы. Для ответов с помощью
                  используется повышенное предположение об угадывании.
                </p>
                <RealProgressChart
                  points={s.bktHistory.map((h: Row) => ({
                    date: h.created_at,
                    score: h.probability,
                  }))}
                  kind="bkt"
                />
              </details>
            )}
            <p>
              Наблюдений: {s.observations} · Полнота данных (эвристика):{" "}
              {Math.round(s.confidence * 100)}%
            </p>
            <p>
              {s.observations < 5
                ? "Недостаточно данных для устойчивого вывода."
                : "Оценка по проверенным учебным попыткам; возможна ошибка."}
            </p>
            <p>
              <strong>Фактические наблюдения. </strong>
              Последние ответы:{" "}
              {s.accuracy === null
                ? "нет данных"
                : `${Math.round(s.accuracy * 100)}%`}{" "}
              · С подсказками:{" "}
              {s.hintRate === null
                ? "нет данных"
                : `${Math.round(s.hintRate * 100)}%`}
            </p>
            <p>
              Самостоятельных верных в последних попытках:{" "}
              {s.independentCorrect}
            </p>
            <p>
              Отложенных проверок: {s.delayedChecks} · Контрольных курса:{" "}
              {s.assessmentChecks}
            </p>
            {Object.keys(s.errors).length > 0 && (
              <p>
                Наблюдаемые ошибки:{" "}
                {Object.entries(s.errors)
                  .map(
                    ([k, n]) =>
                      `${k === "sign_transfer" ? "смена знака при переносе" : k === "equation_operation" ? "действия в уравнении" : k === "conceptual" ? "применение понятия" : k === "procedural" ? "порядок действий" : k}: ${n}`,
                  )
                  .join("; ")}
              </p>
            )}
          </article>
        ))}
      </div>
      {!data.skills.length && (
        <p className="didapt-empty">
          Профиль появится после проверенной практики. Само открытие страницы не
          доказывает освоение.
        </p>
      )}
      <h3>Последние адаптации и контрольные результаты</h3>
      <p>
        Причины предложений — рабочие гипотезы. Они опираются на проверенные
        попытки и не описывают постоянные особенности человека.
      </p>
      <div className="didapt-history">
        {data.adaptations.map((a: Row) => (
          <article key={a.id}>
            <strong>
              {a.title} ·{" "}
              {formatLabel[a.action as AdaptationFormat] || a.action}
            </strong>
            <p>{a.rationale}</p>
            <details>
              <summary>Почему DidApt принял это решение?</summary>
              <p>
                Наблюдений в исходном окне: {a.before?.count || 0}. Проверенная
                доля верных ответов в нём:{" "}
                {Math.round((a.before?.accuracy || 0) * 100)}%. Запуск:{" "}
                {a.trigger_attempt === "manual"
                  ? "ваш запрос"
                  : a.trigger_attempt === "explicit-interactive-preference"
                    ? "ваше предпочтение интерактивного формата"
                    : "проверенная учебная попытка"}
                .
              </p>
              <p>
                Предложение формата — гипотеза. Её проверяем отдельным заданием;
                повтор исходного ответа в сравнение не входит. Для устойчивого
                выбора метода нужны повторные сопоставимые независимые проверки
                по этому же навыку.
              </p>
              {a.before?.strategyContext && (
                <p>
                  Контекст сравнения: {a.before.strategyContext}. Оценка BKT и
                  сложность входят в этот контекст; время и клики не являются
                  мерой эффективности.
                </p>
              )}
            </details>
            <p>
              Статус:{" "}
              {(
                {
                  offered: "предложено",
                  accepted: "открыто",
                  practiced: "тренажёр выполнен",
                  measured: "контроль записан",
                  dismissed: "отказ",
                  disabled: "выключено",
                  unavailable: "нет утверждённого источника",
                  corrected: "оценка исправлена; требуется новая проверка",
                } as Record<string, string>
              )[a.status] || a.status}
            </p>
            <p>
              До: {a.before.count} наблюдений,{" "}
              {Math.round(a.before.accuracy * 100)}% верных. После:{" "}
              {a.after
                ? `${a.after.count} контрольная попытка, ${Math.round(a.after.accuracy * 100)}%`
                : "ещё не измерено"}
              .
            </p>
            {a.after && (
              <small>
                Сравнение описательное; причинный эффект этим не доказан.
              </small>
            )}
          </article>
        ))}
      </div>
      <details>
        <summary>Журнал событий и повторная проверка оценки</summary>
        <p>
          Выберите свою попытку, если оценка кажется неверной. Закрытый ответ
          повторно проверяется действующим правилом; при изменении оценки
          профиль пересчитывается по сохранённой истории.
        </p>
        <select
          aria-label="Попытка для повторной проверки"
          value={attemptId}
          onChange={(e) => setAttemptId(e.target.value)}
        >
          <option value="">Выберите попытку</option>
          {data.events
            .filter((e: Row) => e.event_type === "answer_submitted")
            .map((e: Row) => (
              <option key={e.event_id} value={e.attempt_id}>
                {e.skill_id} · {Math.round((e.verified_outcome || 0) * 100)}% ·{" "}
                {new Date(e.timestamp).toLocaleString("ru-RU")}
              </option>
            ))}
        </select>
        <button
          className="button quiet"
          disabled={busy || !attemptId}
          onClick={recheck}
        >
          Перепроверить
        </button>
        <div className="didapt-event-log">
          {data.events.map((e: Row) => (
            <p key={e.event_id}>
              {new Date(e.timestamp).toLocaleString("ru-RU")} · {e.event_type}
              {e.verified_outcome !== null
                ? ` · ${Math.round(e.verified_outcome * 100)}%`
                : ""}
            </p>
          ))}
        </div>
      </details>
      <details>
        <summary>Сбросить адаптивный профиль</summary>
        <p>
          Удалятся подробные учебные события, оценки навыков и адаптации. Курсы,
          личные заметки и завершённые уроки останутся. Основная история ответов
          курса сохраняется; для её удаления нужен отдельный экспорт/удаление
          аккаунта.
        </p>
        <label>
          <input
            type="checkbox"
            checked={erase}
            onChange={(e) => setErase(e.target.checked)}
          />{" "}
          Подтверждаю сброс адаптивного профиля
        </label>
        <button
          className="button quiet"
          disabled={!erase || busy}
          onClick={remove}
        >
          Сбросить и выключить персонализацию
        </button>
      </details>
      {error && (
        <p role="status" className="didapt-message">
          {error}
        </p>
      )}
    </section>
  );
}
