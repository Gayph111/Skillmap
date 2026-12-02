"use client";
import { useState, useEffect } from "react";
import { Lightbulb, Check, RotateCcw } from "lucide-react";
import { api, RichText } from "./ui";
import { Practice } from "./practice";
import { emitLearningEvent, startDidaptLesson } from "./didapt-events";
import { formats, type AdaptationFormat } from "@/lib/didapt-spec";
import type { Exercise, Row } from "@/lib/types";
export const formatLabel: Record<AdaptationFormat, string> = {
  interactive_diagram: "Схема с пояснениями",
  drag_and_drop_matching: "Найдите пары",
  balance_equation_game: "Математический баланс",
  timeline_sort: "Расставьте по порядку",
  quiz: "Короткая проверка",
  step_by_step_tutor: "Разбор по шагам",
  flashcards: "Карточки для повторения",
};
export function DidaptPanel({
  lessonId,
  initial,
  onResult,
}: {
  lessonId: string;
  initial: Row | null;
  onResult: (r: Row) => void;
}) {
  const [ad, setAd] = useState<Row | null>(initial),
    [source, setSource] = useState({ available: true, canAuthorize: false }),
    [sourceConsent, setSourceConsent] = useState(false),
    [enabled, setEnabled] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [exercise, setExercise] = useState<Exercise | null>(null),
    [phase, setPhase] = useState("activity"),
    [format, setFormat] = useState<AdaptationFormat>("step_by_step_tutor");
  useEffect(() => {
    let live = true;
    startDidaptLesson(lessonId)
      .then((r) => {
        if (live) {
          setEnabled(r.enabled);
          setSource({
            available: r.sourceAvailable !== false,
            canAuthorize: !!r.canAuthorizeSource,
          });
          setAd(r.adaptation);
        }
      })
      .catch(() => {});
    const listen = (e: Event) => {
      setAd((e as CustomEvent).detail);
      setExercise(null);
    };
    window.addEventListener("skillmap-didapt", listen);
    return () => {
      live = false;
      window.removeEventListener("skillmap-didapt", listen);
    };
  }, [lessonId]);
  useEffect(() => {
    if (ad?.id)
      void emitLearningEvent(lessonId, "adaptation_shown", {
        adaptation_id: ad.id,
      });
  }, [ad?.id]);
  async function act(action: string) {
    if (!ad) return;
    setBusy(true);
    setError("");
    try {
      const r = await api(`didapt-v2/adaptations/${ad.id}`, { action });
      if (action === "dismiss") {
        setAd(null);
        setExercise(null);
      } else setAd(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openExercise(nextPhase: "activity" | "control") {
    if (!ad) return;
    setBusy(true);
    setError("");
    try {
      setExercise(
        await api(`didapt-v2/adaptations/${ad.id}`, {
          action: "exercise",
          phase: nextPhase,
        }),
      );
      setPhase(nextPhase);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function manual() {
    setBusy(true);
    setError("");
    try {
      setAd(await api("didapt-v2/manual", { lessonId, format }));
      setExercise(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function authorize() {
    setBusy(true);
    setError("");
    try {
      await api("didapt-v2/authorize-source", { lessonId, confirm: true });
      setSource({ available: true, canAuthorize: false });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!enabled)
    return (
      <div className="didapt-optin">
        <Lightbulb size={19} />
        <p>
          Хотите, чтобы сайт предлагал другой способ объяснения при трудностях?{" "}
          <a href="/analytics">Настроить персонализацию</a>
        </p>
      </div>
    );
  return (
    <section
      id="didapt-adaptation"
      className="didapt-panel"
      aria-label="Персональное объяснение"
    >
      {!source.available && source.canAuthorize && (
        <div className="brief-note">
          <div>
            <p>
              Чтобы Дидапт использовал этот ИИ-урок, разрешите личную адаптацию
              по его материалу. Это разрешение не означает проверки темы
              специалистом.
            </p>
            <label>
              <input
                type="checkbox"
                checked={sourceConsent}
                onChange={(e) => setSourceConsent(e.target.checked)}
              />{" "}
              Разрешаю использовать материал для личного тренажёра
            </label>
            <button
              className="button quiet"
              disabled={!sourceConsent || busy}
              onClick={authorize}
            >
              Разрешить адаптацию
            </button>
          </div>
        </div>
      )}
      {ad ? (
        <>
          <div className="didapt-panel-head">
            <Lightbulb size={22} />
            <div>
              <small>DIDAPT · ПРЕДЛОЖЕНИЕ ПО ВАШЕЙ ПРАКТИКЕ</small>
              <h2>
                {formatLabel[(ad.type || ad.action) as AdaptationFormat] ||
                  "Другой способ разобраться"}
              </h2>
            </div>
          </div>
          <p className="didapt-reason">{ad.reason || ad.rationale}</p>
          <div className="didapt-actions">
            {!ad.config && (
              <button
                className="button forest"
                disabled={busy}
                onClick={() => act("accept")}
              >
                {busy
                  ? "Готовим по материалу урока…"
                  : "Попробовать этот способ"}
              </button>
            )}
            <button
              className="button quiet"
              disabled={busy}
              onClick={() => act("dismiss")}
            >
              Вернуться к обычному уроку
            </button>
          </div>
          {ad.config && (
            <>
              <p className="didapt-provenance">
                {ad.validation?.status === "validated"
                  ? "Инструкция подготовлена ИИ по учебному источнику; ответ проверяется правилом."
                  : ad.validation?.status === "cache"
                    ? "Сохранённая проверенная спецификация."
                    : "Используем авторскую инструкцию и проверенное задание."}
              </p>
              <p>
                <strong>{ad.config.learning_objective}</strong>
              </p>
              <RichText>{ad.config.instructions}</RichText>
              {ad.config.component_type === "balance_equation_game" &&
                ad.config.equation && (
                  <BalanceGame key={ad.id} equation={ad.config.equation} />
                )}
              <AdaptiveMaterial spec={ad.config} />
              {!exercise && (
                <button
                  className="button forest"
                  disabled={busy}
                  onClick={() =>
                    openExercise(
                      ad.status === "practiced" ? "control" : "activity",
                    )
                  }
                >
                  {ad.status === "practiced"
                    ? ad.config.equation
                      ? "Самостоятельная проверка без подсказки"
                      : "Повторить правило на исходном задании"
                    : "Проверить себя после разбора"}
                </button>
              )}
              {exercise && (
                <div className="didapt-checked">
                  <h3>
                    {phase === "control"
                      ? ad.config.equation
                        ? "Новое задание — решите самостоятельно"
                        : "Повторная практика исходного задания"
                      : "Проверьте результат разбора"}
                  </h3>
                  {phase === "control" && (
                    <p>
                      {ad.config.equation
                        ? "Для оценки переноса знаний решите без открытия подсказок."
                        : "Для этого формата пока нет отдельного проверенного контрольного задания. Повторный ответ не считается независимым переносом и не используется для оценки эффективности адаптации. Независимая практика доступна в основном уроке."}
                    </p>
                  )}
                  <Practice
                    key={exercise.id}
                    exercise={exercise}
                    lessonStarted={Date.now()}
                    onResult={(r) => {
                      if (phase === "activity" && r.score >= 0.6) {
                        setAd({ ...ad, status: "practiced" });
                        setExercise(null);
                      }
                      if (phase === "control" && r.outcome) {
                        setAd({
                          ...ad,
                          status: "measured",
                          after: r.outcome?.after,
                        });
                        onResult(r);
                      } else if (phase === "control") {
                        if (ad.config.equation) onResult(r);
                        setError(
                          ad.config.equation
                            ? "Ответ сохранён. Для самостоятельной контрольной оценки нужна первая попытка без подсказок; повторный ответ не считается новой независимой проверкой."
                            : "Повторная практика сохранена. Эффективность формата по этому ответу не оценивается.",
                        );
                      }
                    }}
                  />
                </div>
              )}
              {ad.after && (
                <p role="status" className="didapt-measured">
                  Контрольная проверка записана. Одна попытка показывает
                  результат этого задания, а не доказанную эффективность
                  формата.
                </p>
              )}
              <details>
                <summary>Учебные источники и версия</summary>
                <p>
                  Версия спецификации: {ad.config.schema_version}. Компонент:{" "}
                  {ad.componentId}. Ответ привязан к проверяемому заданию.
                </p>
                {ad.validation?.sources?.map((s: Row) => (
                  <p key={s.id}>
                    {s.title} · {s.origin}
                  </p>
                ))}
              </details>
            </>
          )}
        </>
      ) : (
        <p>
          Можно выбрать другой способ разбора. Обычный урок остаётся доступен.
        </p>
      )}
      <details className="didapt-manual">
        <summary>Выбрать формат самостоятельно</summary>
        <div className="didapt-actions">
          <select
            aria-label="Формат персонального объяснения"
            value={format}
            onChange={(e) => setFormat(e.target.value as AdaptationFormat)}
          >
            {formats.map((f) => (
              <option key={f} value={f}>
                {formatLabel[f]}
              </option>
            ))}
          </select>
          <button className="button quiet" disabled={busy} onClick={manual}>
            Выбрать
          </button>
        </div>
        <p>
          Совместимость формата проверяется по заданию. Например, баланс нужен
          уравнению, а пары — заданию на сопоставление.
        </p>
      </details>
      {error && (
        <p role="alert" className="error">
          {error} Обычная практика доступна выше.
        </p>
      )}
    </section>
  );
}
function BalanceGame({
  equation,
}: {
  equation: { a: number; b: number; c: number };
}) {
  const [step, setStep] = useState(0),
    [amount, setAmount] = useState(""),
    [message, setMessage] = useState("");
  const { a, b, c } = equation;
  function apply() {
    const n = Number(amount.replace(",", "."));
    if (!amount.trim() || !Number.isFinite(n)) return;
    if ((step === 0 && n === -b) || (step === 1 && n === a)) {
      setStep(step + 1);
      setMessage("Равенство сохранено: действие выполнено с обеих сторон.");
      setAmount("");
    } else
      setMessage(
        step === 0
          ? `Одинаковое прибавление сохраняет равенство, но чтобы убрать ${b}, нужно прибавить противоположное число.`
          : "Чтобы коэффициент при x стал 1, разделите обе части на этот коэффициент.",
      );
  }
  return (
    <div className="balance-game">
      <h3>Сохраните равновесие</h3>
      <div className="balance-panels">
        <div>
          <small>ЛЕВАЯ ЧАСТЬ</small>
          <strong>
            {step === 0
              ? `${a === 1 ? "" : a}x ${b < 0 ? "−" : "+"} ${Math.abs(b)}`
              : step === 1
                ? `${a === 1 ? "" : a}x`
                : "x"}
          </strong>
        </div>
        <span>=</span>
        <div>
          <small>ПРАВАЯ ЧАСТЬ</small>
          <strong>{step === 0 ? c : step === 1 ? c - b : (c - b) / a}</strong>
        </div>
      </div>
      {step < 2 ? (
        <>
          <label>
            {step === 0
              ? "Какое число прибавить к обеим частям?"
              : "На какое число разделить обе части?"}
            <input
              aria-label="Одинаковое действие с обеими частями"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") apply();
              }}
            />
          </label>
          <button className="button forest" onClick={apply}>
            Применить к обеим частям
          </button>
        </>
      ) : (
        <p>
          <Check size={18} /> Получилось! Теперь проверьте себя, а затем решите
          новое уравнение.
        </p>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <button
        className="button quiet"
        onClick={() => {
          setStep(0);
          setMessage("");
          setAmount("");
        }}
      >
        <RotateCcw size={16} /> Начать разбор заново
      </button>
    </div>
  );
}
function AdaptiveMaterial({ spec }: { spec: Row }) {
  const [index, setIndex] = useState(0),
    [revealed, setRevealed] = useState(false);
  if (spec.component_type === "flashcards")
    return (
      <div className="didapt-flashcard">
        <small>
          Карточка {index + 1} из {spec.items.length}
        </small>
        <h3>{spec.items[index].label}</h3>
        <button className="button quiet" onClick={() => setRevealed(!revealed)}>
          {revealed ? "Скрыть пояснение" : "Вспомнить и открыть"}
        </button>
        {revealed && <RichText>{spec.items[index].value}</RichText>}
        <button
          className="button quiet"
          onClick={() => {
            setIndex((index + 1) % spec.items.length);
            setRevealed(false);
          }}
        >
          Следующая карточка
        </button>
      </div>
    );
  if (spec.component_type === "interactive_diagram")
    return (
      <div className="didapt-diagram">
        <div role="group" aria-label="Узлы учебной схемы">
          {spec.items.map((s: Row, i: number) => (
            <button
              className="button quiet"
              key={i}
              aria-pressed={index === i}
              onClick={() => setIndex(i)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="diagram-explanation" role="status">
          <RichText>{spec.items[index].value}</RichText>
        </div>
      </div>
    );
  return (
    <div className="didapt-steps">
      {spec.items.map((s: Row, i: number) => (
        <details key={i}>
          <summary>{s.label}</summary>
          <RichText>{s.value}</RichText>
        </details>
      ))}
    </div>
  );
}
