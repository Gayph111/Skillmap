"use client";
import { useState, useEffect } from "react";
import { TopicSupport } from "./topic-support";
import { GenerationProgress } from "./generation-progress";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Sparkles,
  Target,
} from "lucide-react";
import { api, Meter } from "./ui";
import {
  intentLabels,
  levelLabels,
  normalizeGoal,
  type IntakeConfig,
} from "@/lib/intake";
import type { Row } from "@/lib/types";

export function CreateCourse({
  initialGoal,
  provider,
}: {
  initialGoal: string;
  provider: string;
}) {
  const [job, setJob] = useState("");

  useEffect(() => {
    const saved = new URLSearchParams(location.search).get("job");
    if (saved) setJob(saved);
  }, []);
  const [step, setStep] = useState(0),
    [goal, setGoal] = useState(initialGoal),
    [intent, setIntent] = useState<IntakeConfig["intent"] | "">(
      /огэ|егэ/i.test(initialGoal) ? "exam" : "basics",
    ),
    [level, setLevel] = useState<IntakeConfig["level"]>("beginner"),
    [target, setTarget] = useState(
      "Понимать материал и применять знания на практике",
    ),
    [minutes, setMinutes] = useState(20),
    [deadline, setDeadline] = useState("");
  const [depth, setDepth] = useState<IntakeConfig["depth"]>("standard"),
    [presentation, setPresentation] =
      useState<IntakeConfig["presentation"]>("cards");
  const [intake, setIntake] = useState<Row | null>(null),
    [answers, setAnswers] = useState<Record<string, number | null>>({}),
    [index, setIndex] = useState(0),
    [result, setResult] = useState<Row | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [generating, setGenerating] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setGoal(initialGoal);
    if (/огэ|егэ/i.test(initialGoal)) setIntent("exam");
  }, [initialGoal]);
  const questions = intake?.questions || [],
    question = questions[index];
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [step, index]);
  async function prepare(e: React.FormEvent) {
    e.preventDefault();
    const skipDiagnostic = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "skip";
    const submittedGoal = normalizeGoal(
      String(
        new FormData(e.currentTarget as HTMLFormElement).get("goal") || goal,
      ),
    );
    setGoal(submittedGoal);
    setError("");
    setBusy(true);
    try {
      const next = await api("intake", {
        goal: submittedGoal,
        intent,
        level,
        target,
        minutes,
        deadline,
        depth,
        presentation,
        skipDiagnostic,
      });
      setIntake(next);
      setAnswers({});
      setIndex(0);
      setResult(skipDiagnostic ? next : null);
      setConfirmed(false);
      setStep(skipDiagnostic ? 2 : 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function finish(skipped = false) {
    setBusy(true);
    setError("");
    try {
      const next = await api(`intake/${intake!.id}`, { answers, skipped });
      setResult(next);
      setConfirmed(false);
      setStep(2);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function nextQuestion() {
    setBusy(true);
    setError("");
    try {
      const next = await api(`intake/${intake!.id}/next`, {
        answers,
        lastId: question.id,
      });
      if (next.nextId) {
        const nextIndex = questions.findIndex((q: Row) => q.id === next.nextId);
        setIndex(nextIndex);
      } else await finish();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    setBusy(true);
    setGenerating(true);
    setError("");
    try {
      const course = await api("courses", {
        intakeId: intake!.id,
        confirmed: true,
      });
      if (course.generationJob) {
        history.replaceState(
          null,
          "",
          "/create?job=" + encodeURIComponent(course.generationJob),
        );
        setJob(course.generationJob);
        setGenerating(false);
        return;
      }
      localStorage.setItem("skillmap-active-course", course.id);
      location.href = `/course/${course.id}?lesson=${course.lessons[0].id}&welcome=1`;
    } catch (e) {
      setError((e as Error).message);
      setGenerating(false);
      setBusy(false);
    }
  }
  if (job)
    return (
      <GenerationProgress
        jobId={job}
        onComplete={(id) => {
          localStorage.setItem("skillmap-active-course", id);
          location.href = "/course/" + id;
        }}
        onCancel={() => {
          history.replaceState(null, "", "/create");
          setJob("");
          setGenerating(false);
          setBusy(false);
        }}
      />
    );
  if (generating)
    return (
      <div className="intake-shell generation" role="status" aria-live="polite">
        <span className="spinner" />
        <h1>Создаём ваш курс</h1>
        <p>{intake?.brief.title}</p>
        <p className="muted">
          Открываем подготовку программы с учётом вашей цели и уровня.
        </p>
        <div className="brief-note">
          <CheckCircle2 size={20} />
          <span>Цель подтверждена. Программа будет на русском языке.</span>
        </div>
      </div>
    );
  return (
    <div className={`intake-shell step-${step}`}>
      <a href="/dashboard" className="subtle-link">
        <ArrowLeft size={15} /> На главную
      </a>
      <div className="intake-heading">
        <div className="eyebrow">ВАШ КУРС</div>
        <h1>
          {
            [
              "С чего начнём?",
              "Найдём вашу точку старта",
              "Проверьте программу",
            ][step]
          }
        </h1>
        <p>
          {
            [
              "Сначала уточним, чего вы хотите достичь. Курс появится после вашего подтверждения.",
              "Это не оценка. Ответы помогут выбрать объяснения и темы для повторения.",
              "Курс будет создан только по этой цели. Если что-то не так, вернитесь и исправьте.",
            ][step]
          }
        </p>
      </div>
      <ol className="intake-steps" aria-label="Этапы создания курса">
        {["Цель", "Диагностика", "Программа"].map((label, i) => (
          <li
            key={label}
            aria-current={step === i ? "step" : undefined}
            className={i <= step ? "active" : ""}
          >
            <span>{i < step ? <Check size={14} /> : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <section className="intake-card">
        {step === 0 && (
          <form onSubmit={prepare}>
            <label htmlFor="learning-goal">Что хотите изучить?</label>
            <textarea
              id="learning-goal"
              name="goal"
              onInput={(e) => {
                setGoal(e.currentTarget.value);
                if (/огэ|егэ/i.test(e.currentTarget.value)) setIntent("exam");
              }}
              autoFocus
              value={goal}
              onChange={(e) => {
                setGoal(e.target.value);
                if (/огэ|егэ/i.test(e.target.value)) setIntent("exam");
              }}
              placeholder="Например, физика ОГЭ или Python с нуля"
              rows={2}
              minLength={3}
              maxLength={500}
              required
            />
            <TopicSupport
              goal={goal}
              onSelect={(g) => {
                setGoal(g);
                setIntent("basics");
              }}
            />
            <div className="goal-suggestions">
              {["Физика ОГЭ", "Математика ОГЭ", "Python с нуля"].map((g) => (
                <button
                  type="button"
                  className="pill"
                  key={g}
                  onClick={() => {
                    setGoal(g);
                    setIntent(g.includes("ОГЭ") ? "exam" : "basics");
                  }}
                >
                  {g}
                </button>
              ))}
            </div>
            <fieldset className="intake-fieldset">
              <legend>Зачем вам это?</legend>
              <div className="intent-grid">
                {Object.entries(intentLabels).map(([value, label]) => (
                  <label
                    className={
                      "intent-option " + (intent === value ? "selected" : "")
                    }
                    key={value}
                  >
                    <input
                      type="radio"
                      name="intent"
                      value={value}
                      checked={intent === value}
                      onChange={() =>
                        setIntent(value as IntakeConfig["intent"])
                      }
                      required
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            {intent && (
              <div className="brief-note">
                <Target size={18} />
                <span>
                  Понимаем цель так:{" "}
                  <strong>{normalizeGoal(goal) || "Укажите предмет"}</strong> ·{" "}
                  {intentLabels[intent]}
                </span>
              </div>
            )}
            <label htmlFor="target">Какой результат хотите получить?</label>
            <input
              id="target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder={
                intent === "exam"
                  ? "Например, уверенно сдать ОГЭ на 4"
                  : "Например, понимать основы и решать задачи самостоятельно"
              }
              minLength={2}
              maxLength={200}
              required
            />
            <details className="intake-extra">
              <summary>Темп и точка старта · {minutes} мин в день</summary>
              <label>
                Глубина изучения
                <select
                  value={depth}
                  onChange={(e) =>
                    setDepth(e.target.value as IntakeConfig["depth"])
                  }
                >
                  <option value="overview">Обзор и основные идеи</option>
                  <option value="standard">
                    Понимание и самостоятельная практика
                  </option>
                  <option value="deep">
                    Подробно, с переносом на новые задачи
                  </option>
                </select>
              </label>
              <label>
                Как показать объяснение в начале
                <select
                  value={presentation}
                  onChange={(e) =>
                    setPresentation(
                      e.target.value as IntakeConfig["presentation"],
                    )
                  }
                >
                  <option value="cards">Короткие карточки с примерами</option>
                  <option value="text">Связное объяснение</option>
                </select>
              </label>
              <p className="muted">
                Это ваше предпочтение, а не определение «типа ученика».
                Эффективность уточняется по независимой практике.
              </p>
              <div className="intake-two">
                <label>
                  Что уже знаете?
                  <select
                    value={level}
                    onChange={(e) =>
                      setLevel(e.target.value as IntakeConfig["level"])
                    }
                  >
                    {Object.entries(levelLabels).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Сколько времени в день?
                  <select
                    value={minutes}
                    onChange={(e) => setMinutes(+e.target.value)}
                  >
                    {[10, 15, 20, 30, 45, 60].map((n) => (
                      <option key={n} value={n}>
                        {n} мин
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
            <details className="intake-extra">
              <summary>Указать срок подготовки</summary>
              <label>
                К какой дате?
                <input
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                />
              </label>
            </details>
            <button
              type="submit"
              className="button forest full-width"
              disabled={
                busy ||
                !intent ||
                goal.trim().length < 3 ||
                target.trim().length < 2
              }
            >
              {busy
                ? "ИИ готовит и проверяет 6 вопросов…"
                : "Далее: проверить знания"}
              <ArrowRight size={17} />
            </button>
            <button type="submit" value="skip" className="button quiet full-width"
              disabled={busy || !intent || goal.trim().length < 3 || target.trim().length < 2}
            >
              Продолжить без теста
            </button>
          </form>
        )}
        {step === 1 && (
          <>
            <div className="diagnostic-context">
              <Target size={17} />
              {intake?.brief.title}
            </div>
            {questions.length ? (
              <>
                <Meter
                  value={
                    (Object.keys(answers).filter((id) => id !== question.id)
                      .length /
                      questions.length) *
                    100
                  }
                  label={`Пройдено вопросов: ${Object.keys(answers).filter((id) => id !== question.id).length} из ${questions.length}`}
                />
                <span className="eyebrow">{question.area}</span>
                <h2
                  className={"diagnostic-question presentation-" + presentation}
                >
                  {question.prompt}
                </h2>
                <div
                  className="diagnostic-options"
                  role="radiogroup"
                  aria-label="Ответ на вопрос"
                >
                  {[...question.options, "Не знаю / пока не помню"].map(
                    (option: string, i: number) => {
                      const value = i === question.options.length ? null : i;
                      return (
                        <label
                          key={option}
                          className={
                            "diagnostic-option " +
                            (question.id in answers &&
                            answers[question.id] === value
                              ? "selected"
                              : "")
                          }
                        >
                          <input
                            type="radio"
                            name={question.id}
                            checked={
                              question.id in answers &&
                              answers[question.id] === value
                            }
                            onChange={() =>
                              setAnswers((a) => ({
                                ...a,
                                [question.id]: value,
                              }))
                            }
                          />
                          <span>{option}</span>
                        </label>
                      );
                    },
                  )}
                </div>
                <div className="wizard-actions">
                  <button
                    className="button quiet"
                    disabled={busy}
                    onClick={() => setStep(0)}
                  >
                    <ArrowLeft size={15} />
                    Назад
                  </button>
                  <button
                    className="button forest"
                    disabled={busy || !(question.id in answers)}
                    onClick={nextQuestion}
                  >
                    {busy
                      ? "Проверяем…"
                      : Object.keys(answers).length < questions.length
                        ? "Следующий вопрос"
                        : "Посмотреть результат"}
                    <ArrowRight size={16} />
                  </button>
                </div>
                <p className="muted diagnostic-caption">
                  6 вопросов, подготовленных ИИ под вашу цель. Следующий вопрос
                  подбирается по сложности с учётом ответа. Это предварительная
                  диагностика, а не полный экзаменационный вариант.
                </p>
              </>
            ) : (
              <div className="diagnostic-self">
                <Sparkles size={26} />
                <h2>Начнём с вашей самооценки</h2>
                <p>
                  Вопросы не подготовлены. Вернитесь к цели, чтобы создать тест,
                  или начните по самооценке «{levelLabels[level]}». Первые
                  задания в курсе помогут уточнить уровень.
                </p>
                <button
                  className="button forest"
                  onClick={() => finish(true)}
                  disabled={busy}
                >
                  Перейти к программе
                  <ArrowRight size={16} />
                </button>
              </div>
            )}
            {questions.length > 0 && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => finish(true)}
              >
                Пропустить тест и начать с моей самооценки
              </button>
            )}
          </>
        )}
        {step === 2 && result && (
          <>
            <div className="plan-title">
              <CheckCircle2 size={26} />
              <div>
                <span className="eyebrow">ПОДТВЕРЖДЁННАЯ ЦЕЛЬ</span>
                <h2>{result.brief.title}</h2>
              </div>
            </div>
            <p className="muted">Вы написали: «{result.brief.originalGoal}»</p>
            <div className="diagnostic-result">
              <strong>
                {result.diagnosis.basis === "diagnostic"
                  ? `Верно ${result.diagnosis.score} из ${result.diagnosis.total}`
                  : "Диагностика пропущена · уровень по самооценке"}
              </strong>
              <p>
                Предварительная точка старта:{" "}
                {levelLabels[result.diagnosis.level as IntakeConfig["level"]]}.{" "}
                {result.diagnosis.weakAreas.length
                  ? `Уделим больше внимания: ${result.diagnosis.weakAreas.join(", ")}.`
                  : result.diagnosis.total
                    ? "Проверенные темы знакомы — закрепим их практикой."
                    : "Начнём осторожно и уточним уровень в практике."}
              </p>
              <small>
                Короткая диагностика не предсказывает оценку на экзамене.
              </small>
            </div>
            {result.diagnosis.details.length > 0 && (
              <details className="intake-extra">
                <summary>Разобрать ответы</summary>
                {result.diagnosis.details.map((d: Row) => (
                  <div className="diagnostic-detail" key={d.id || d.area}>
                    <strong>
                      {d.correct ? "✓" : "○"} {d.area}
                      {d.unknown ? " · не знаю" : ""}
                    </strong>
                    {d.prompt && <p>{d.prompt}</p>}
                    <p>{d.explanation}</p>
                  </div>
                ))}
              </details>
            )}
            <h3>Что войдёт в программу</h3>
            <ol className="plan-outline">
              {result.brief.outline.map((t: string) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
            <div className="plan-meta">
              <span>
                <Clock size={15} />
                {minutes} мин в день
              </span>
              {deadline && (
                <span>
                  До{" "}
                  {new Date(deadline + "T12:00:00").toLocaleDateString("ru-RU")}
                </span>
              )}
              <span>На русском языке</span>
            </div>
            <p>
              <strong>Ваш результат:</strong> {result.brief.target}
            </p>
            {result.brief.exam && (
              <p className="muted">
                Учебная программа для подготовки. Актуальные официальные
                варианты и требования:{" "}
                <a
                  href={`https://fipi.ru/${result.brief.exam === "ЕГЭ" ? "ege" : "oge"}/demoversii-specifikacii-kodifikatory`}
                  target="_blank"
                  rel="noreferrer"
                >
                  ФИПИ
                </a>
                .
              </p>
            )}
            {provider === "demo" && (
              <p className="hint">
                Сейчас доступны готовые курсы. Для экзамена или новой темы
                понадобится подключённый ИИ; другой предмет вместо вашей цели не
                создаётся.
              </p>
            )}
            <label className="confirm-plan">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>Да, это моя цель. Создать курс по этой программе.</span>
            </label>
            <div className="wizard-actions">
              <button
                className="button quiet"
                onClick={() => {
                  setStep(0);
                  setConfirmed(false);
                }}
              >
                <ArrowLeft size={15} />
                Изменить цель
              </button>
              <button
                className="button forest"
                disabled={!confirmed || busy}
                onClick={generate}
              >
                Создать мой курс
                <Sparkles size={16} />
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
