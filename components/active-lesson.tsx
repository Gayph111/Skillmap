"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Lightbulb,
  NotebookPen,
  StickyNote,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { api, RequestError, RichText } from "./ui";
import { Practice, type PracticeExercise } from "./practice";
import { LearningLab } from "./learning-labs";
import type { Exercise, Row } from "@/lib/types";
import type { CoachingStatus } from "@/lib/lesson-coaching";
import type { LessonEdition } from "@/lib/lesson-edition-contract";
import { quickCards, relevantCards, sourceStudy } from "@/lib/learning-experience";
import { PrerequisiteGate } from "./course-glossary";
import type {
  LabKind,
  publicExperience,
  QuickCard,
} from "@/lib/learning-experience";
type Pack = ReturnType<typeof publicExperience>;
const requests = new Map<string, Promise<Row>>();
function loadExperience(lessonId: string): Promise<Row> {
  let request = requests.get(lessonId);
  if (!request) {
    request = api(`lessons/${lessonId}/experience`, {});
    requests.set(lessonId, request);
    request.finally(() => requests.delete(lessonId)).catch(() => {});
  }
  return request;
}
export function SourceRecall({ prompt, cards, explanation }: {
  prompt: string;
  cards?: QuickCard[];
  explanation?: string;
}) {
  return (
    <div className="source-challenge">
      <label>
        {prompt}
        <textarea rows={2} placeholder="Ответьте своими словами" />
      </label>
      <details>
        <summary>Сверить своё объяснение</summary>
        {explanation && <RichText>{explanation}</RichText>}
        {cards && <SummaryCards cards={cards} />}
      </details>
    </div>
  );
}
export function SummaryCards({ cards }: { cards: QuickCard[] }) {
  return (
    <div className="summary-cards">
      {cards.map((c, i) => (
        <section className="summary-card" key={i}>
          <span className="summary-number">0{i + 1}</span>
          <h3>{c.title}</h3>
          <RichText>{c.text}</RichText>
          {c.example && (
            <div className="summary-example">
              <small>НА ПРИМЕРЕ</small>
              <RichText>{c.example}</RichText>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
export function NoteEditor({
  lessonId,
  initial,
  onSaved,
}: {
  lessonId: string;
  initial: Row;
  onSaved?: () => void;
}) {
  const [body, setBody] = useState(initial.body || ""),
    [saved, setSaved] = useState(initial.body || ""),
    [revision, setRevision] = useState(initial.revision || 0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dirty = body !== saved;
  useEffect(() => {
    const protect = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const r = await api(`lessons/${lessonId}/study`, {
        action: "note",
        body,
        revision,
      });
      setRevision(r.revision);
      setSaved(r.body);
      setBody(r.body);
      onSaved?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="note-editor">
      <label htmlFor={`note-${lessonId}`}>Объясните себе своими словами</label>
      <textarea
        id={`note-${lessonId}`}
        maxLength={6000}
        rows={5}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Что я понял? Где запутался? Какой пример помог?"
      />
      <div className="note-save">
        <span role="status">
          {dirty
            ? "Есть несохранённые изменения"
            : revision
              ? "Заметка сохранена"
              : "Здесь можно записать свой пример"}
        </span>
        <button
          className="button forest"
          onClick={save}
          disabled={busy || !dirty}
        >
          {busy ? "Сохраняем…" : "Сохранить заметку"}
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

export function MicroCheck(props: Parameters<typeof CheckedMicroCheck>[0]) {
  return (
    <PrerequisiteGate lessonId={props.lessonId} micro={props.kind}>
      <CheckedMicroCheck {...props} />
    </PrerequisiteGate>
  );
}
function CheckedMicroCheck({
  lessonId,
  kind,
  question,
  previous,
  onChecked,
}: {
  lessonId: string;
  kind: "prediction" | "mistake" | "recall";
  question: { question: string; options: string[] };
  previous?: Row;
  onChecked?: (r: Row) => void;
}) {
  const [answer, setAnswer] = useState<number | null>(null),
    [feedback, setFeedback] = useState<Row | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function check() {
    setBusy(true);
    setError("");
    try {
      const r = await api(`lessons/${lessonId}/study`, {
        action: "check",
        kind,
        answer,
      });
      setFeedback(r);
      onChecked?.(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="micro-check">
      <h3>{question.question}</h3>
      {previous?.correct && !feedback && (
        <p className="small-passed">
          <Check size={14} /> Вы уже справились. Можно проверить себя ещё раз.
        </p>
      )}
      <div className="micro-options">
        {question.options.map((option, i) => (
          <label
            key={i}
            className={
              (answer === i ? "selected " : "") +
              (feedback && answer === i
                ? feedback.correct
                  ? "correct"
                  : "incorrect"
                : "")
            }
          >
            <input
              type="radio"
              name={`${lessonId}-${kind}`}
              checked={answer === i}
              onChange={() => {
                setAnswer(i);
                setFeedback(null);
              }}
            />
            <span className="option-letter">
              {String.fromCharCode(А_CODE + i)}
            </span>
            <RichText>{option}</RichText>
          </label>
        ))}
      </div>
      <button
        className="button forest"
        disabled={answer === null || busy}
        onClick={check}
      >
        {busy
          ? "Проверяем…"
          : kind === "prediction"
            ? "Проверить предположение"
            : "Проверить выбор"}
      </button>
      {feedback && (
        <div
          className={"micro-feedback " + (feedback.correct ? "correct" : "")}
          role="status"
        >
          <strong>
            {feedback.correct
              ? "Верно. Вот почему:"
              : "Здесь легко запутаться. Разберём:"}
          </strong>
          <RichText>{feedback.explanation}</RichText>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
const А_CODE = 1040;
const phases = [
  "Попробуйте",
  "Разберитесь",
  "Найдите ошибку",
  "Объясните",
  "Решите",
  "Итог",
];

export function ActiveLesson({
  lesson,
  study: initial,
  edition,
  explanationRequest,
  exercise,
  alternatives,
  coachingEnabled,
  started,
  onResult,
  onStage,
  passed,
}: {
  lesson: Row;
  study: Row;
  edition?: LessonEdition | null;
  explanationRequest: number;
  exercise: Exercise;
  alternatives: Exercise[];
  coachingEnabled: boolean;
  started: number;
  onResult: (r: Row, countsForCompletion?: boolean) => void;
  onStage: (stage: number) => void;
  passed: boolean;
}) {
  const [study, setStudy] = useState(initial),
    [stage, setStage] = useState(() =>
      edition && typeof window !== "undefined" && window.location.hash === "#lesson-explanation"
        ? 1
        : initial.state?.stage || 0,
    ),
    [preparing, setPreparing] = useState(false),
    [questionsError, setQuestionsError] = useState(false),
    [error, setError] = useState(""),
    [panel, setPanel] = useState<"brief" | "note" | "">(""),
    [revealed, setRevealed] = useState(0),
    [stepThought, setStepThought] = useState(""),
    [coaching, setCoaching] = useState<Extract<CoachingStatus, { status: "ready" }>["coaching"] | null>(
      coachingEnabled ? initial.coaching || null : null,
    ),
    [coachingProgress, setCoachingProgress] = useState(""),
    [coachingError, setCoachingError] = useState(""),
    [coachingRetryCount, setCoachingRetryCount] = useState(0),
    [transfer, setTransfer] = useState<PracticeExercise | null>(null),
    [exerciseBusy, setExerciseBusy] = useState(false),
    [wrong, setWrong] = useState(false);
  const queue = useRef(Promise.resolve());
  const lastExercise = useRef(exercise.id);
  const pack = study.experience as Pack | null;
  async function prepare() {
    setPreparing(true);
    setQuestionsError(false);
    try {
      setStudy(await loadExperience(lesson.id));
    } catch {
      setQuestionsError(true);
    } finally {
      setPreparing(false);
    }
  }
  useEffect(() => {
    onStage(stage);
  }, [lesson.id]);
  useEffect(() => {
    if (!edition || !explanationRequest) return;
    setStage(1);
    onStage(1);
    const frame = requestAnimationFrame(() =>
      document.getElementById("lesson-explanation")?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [edition, explanationRequest, onStage]);
  function go(next: number) {
    setStage(next);
    setWrong(false);
    onStage(next);
    setError("");
    queue.current = queue.current
      .catch(() => {})
      .then(async () => {
        await api(`lessons/${lesson.id}/study`, {
          action: "stage",
          stage: next,
        });
      })
      .catch((e) => setError(e.message));
    document
      .getElementById("active-learning")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function extra() {
    setExerciseBusy(true);
    setError("");
    try {
      setTransfer(await api("practice", { lessonId: lesson.id, mode: "transfer" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExerciseBusy(false);
    }
  }
  const needsCoaching = coachingEnabled && stage >= 1 && stage <= 3 && !coaching;
  const manualCoachingRetry = useRef(false);
  function retryCoaching() {
    manualCoachingRetry.current = true;
    setCoachingRetryCount((count) => count + 1);
  }
  useEffect(() => {
    if (!needsCoaching) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let connectionErrors = 0;
    const endpoint = "lessons/" + lesson.id + "/coaching";
    setCoachingError("");
    setCoachingProgress("Готовим задания по этому уроку.");

    async function poll(start: boolean) {
      try {
        const job: CoachingStatus = await api(endpoint, start
          ? { background: true, retry: manualCoachingRetry.current }
          : undefined);
        if (cancelled) return;
        if (start) manualCoachingRetry.current = false;
        connectionErrors = 0;
        if (job.status === "ready") {
          setCoaching(job.coaching);
          return;
        }
        if (job.status === "failed") {
          setCoachingError(job.message);
          return;
        }
        setCoachingProgress(job.status === "retry"
          ? "Ещё раз запускаем подготовку. Готовые этапы сохранены."
          : job.phase === "checking"
            ? "Черновик готов. Проверяем задания и ответы."
            : "Готовим задания по этому уроку.");
        timer = setTimeout(
          () => void poll(job.status === "pending" || job.status === "retry"),
          job.status === "pending" ? 350 : job.status === "retry"
            ? Math.min(8000, Math.max(1000, (job.retryAt || Date.now()) - Date.now()))
            : 4000,
        );
      } catch (error) {
        if (cancelled) return;
        const blocked = error instanceof RequestError && error.status < 500 && error.status !== 429;
        if (!blocked && ++connectionErrors <= 3) {
          timer = setTimeout(() => void poll(start), 3000 * connectionErrors);
          return;
        }
        setCoachingError(blocked ? error.message :
          "Не удалось получить статус заданий. Продолжите подготовку или перейдите к основной практике.");
      }
    }

    void poll(true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [needsCoaching, lesson.id, coachingRetryCount]);
  useEffect(() => {
    if (lastExercise.current !== exercise.id) {
      lastExercise.current = exercise.id;
      setTransfer(null);
      setWrong(false);
      go(4);
    }
  }, [exercise.id]);
  const cards = edition ? quickCards(edition.body) : (pack?.cards || study.cards) as QuickCard[];
  const source = sourceStudy(lesson.content);
  const sourceSteps = source.steps.map((reveal, i) => ({
    task: i === 0 ? "С чего начать?" : "Какой следующий шаг?",
    reveal,
  }));
  const steps = pack?.steps || sourceSteps;
  const alternate = alternatives.find((candidate) => candidate.id !== exercise.id);
  const coachedTask = stage === 2 ? coaching?.mistake : coaching?.teach;
  return (
    <div className="active-learning" id="active-learning">
      <details className="lesson-criteria">
        <summary>Цель и критерии освоения</summary>
        <p>
          {pack?.outcome ||
            "Применить правило текущей темы к самостоятельному заданию."}
        </p>
        <p>
          Объясните ключевую идею своими словами и решите независимое задание
          без показа ответа. Прочтение и выполнение тренажёра с помощью сами по
          себе не завершают урок. При ошибке разберите шаги, затем проверьте
          себя на новой задаче.
        </p>
      </details>
      <div className="lesson-utility">
        <span>
          <Sparkles size={14} /> Учимся через действия
        </span>
        <div>
          <button
            className={panel === "brief" ? "active" : ""}
            aria-expanded={panel === "brief"}
            onClick={() => setPanel(panel === "brief" ? "" : "brief")}
          >
            <StickyNote size={16} /> Краткий конспект
          </button>
          <button
            className={panel === "note" ? "active" : ""}
            aria-expanded={panel === "note"}
            onClick={() => setPanel(panel === "note" ? "" : "note")}
          >
            <NotebookPen size={16} /> Моя заметка
          </button>
        </div>
      </div>
      <div hidden={panel !== "brief"} className="lesson-note-panel">
        <h2>Главное за минуту</h2>
        <SummaryCards cards={cards} />
      </div>
      <div hidden={panel !== "note"} className="lesson-note-panel">
        <h2>Моя заметка</h2>
        <NoteEditor lessonId={lesson.id} initial={initial.note} />
      </div>
      <nav className="learning-path" aria-label="Шаги урока">
        {phases.map((label, i) => (
          <button
            key={label}
            aria-current={stage === i ? "step" : undefined}
            className={stage === i ? "active" : ""}
            onClick={() => go(i)}
          >
            <span>{i + 1}</span>
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <div className="experience-error" role="alert">
          <p>{error}</p>
        </div>
      )}
      <section className="active-stage">
        {stage === 0 && (
          <>
            <div className="activity-heading">
              <span className="eyebrow">01 / МАЛЕНЬКАЯ МИССИЯ</span>
              <h2>Проверьте свою догадку</h2>
              {pack?.mission && (
                <p className="mission-description">{pack.mission}</p>
              )}
              <p>
                {pack?.outcome ||
                  "Измените условия, предположите результат и проверьте себя."}
              </p>
            </div>
            <LearningLab kind={study.lab as LabKind} />
            {pack && (
              <MicroCheck
                lessonId={lesson.id}
                kind="prediction"
                question={pack.prediction}
                previous={study.state?.prediction}
              />
            )}
            {!pack && study.lab === "steps" && (
              <div className="source-challenge">
                <RichText>{source.problem || exercise.prompt}</RichText>
                <button className="button quiet" onClick={() => go(source.steps.length ? 1 : 4)}>
                  {source.steps.length ? "Проверить догадку по шагам" : "Попробовать решить"} <ArrowRight size={16} />
                </button>
              </div>
            )}
          </>
        )}
        {stage === 1 && (
          <>
            <div className="activity-heading">
              <span className="eyebrow">02 / ТОЛЬКО НУЖНОЕ</span>
              <h2>{edition ? "Ваше объяснение урока" : "Поймите правило на примере"}</h2>
              {!edition && <p>Короткая идея → конкретный пример → ваш следующий шаг.</p>}
            </div>
            {edition ? (
              <div id="lesson-explanation" className="lesson-body">
                <RichText>{edition.body}</RichText>
              </div>
            ) : (
              <>
                  {coaching ? (
                    <div className="guided-steps">
                      <h3>Практический разбор</h3>
                      <RichText>{coaching.walkthrough.scenario}</RichText>
                      {coaching.walkthrough.steps.map((step, index) => (
                        <div className="guided-step" key={index}>
                          <span className="step-badge">{index + 1}</span>
                          <div>
                            <RichText>{step.action}</RichText>
                            <details>
                              <summary>Как проверить результат</summary>
                              <RichText>{step.result}</RichText>
                            </details>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : <SummaryCards cards={cards} />}
                  {!coaching && steps.length > 0 && (
                    <div className="guided-steps">
                      <h3>Разберите решение по шагам</h3>
                      {!pack && source.problem && <RichText>{source.problem}</RichText>}
                      {steps.map(
                        (s, i) =>
                          i <= revealed && (
                            <div key={i} className="guided-step">
                              <span className="step-badge">{i + 1}</span>
                              <div>
                                <h4>{s.task}</h4>
                                {i === revealed && (
                                  <>
                                    <textarea
                                      aria-label={`Ваш ход для шага ${i + 1}`}
                                      rows={2}
                                      value={stepThought}
                                      onChange={(e) => setStepThought(e.target.value)}
                                      placeholder="Как бы вы поступили? Можно сначала подумать вслух."
                                    />
                                    <button
                                      className="button quiet"
                                      onClick={() => {
                                        setRevealed(i + 1);
                                        setStepThought("");
                                      }}
                                    >
                                      Показать этот шаг
                                    </button>
                                  </>
                                )}
                                {i < revealed && <RichText>{s.reveal}</RichText>}
                              </div>
                            </div>
                          ),
                      )}
                    </div>
                  )}
                  <details className="full-theory">
                    <summary>Открыть полное объяснение темы</summary>
                    <div className="lesson-body">
                      <RichText>{lesson.content}</RichText>
                    </div>
                  </details>
              </>
            )}
          </>
        )}
        {(stage === 2 || stage === 3) && (
          <>
            <div className="activity-heading">
              <h2>{stage === 2 ? "Найдите причину ошибки" : "Обоснуйте решение"}</h2>
              {coachingEnabled && <p>ИИ проверит ответ по критериям и объяснит, что получилось и что исправить.</p>}
            </div>
            {coachedTask ? (
              <Practice
                key={coachedTask.id}
                exercise={coachedTask}
                lessonStarted={started}
                onResult={(result) => onResult(result, false)}
              />
            ) : coachingError ? (
              <div>
                <p role="status">{coachingError}</p>
                <button className="button quiet" onClick={retryCoaching}>Продолжить подготовку</button>
              </div>
            ) : coachingEnabled ? (
              <p role="status">{coachingProgress || "Готовим задания по этому уроку."}</p>
            ) : null}
            {!coachedTask && (
              <button className="button quiet" onClick={() => go(4)}>К основной практике</button>
            )}
          </>
        )}
        {stage === 4 && (
          <>
            <div className="activity-heading">
              <span className="eyebrow">05 / ТЕПЕРЬ САМОСТОЯТЕЛЬНО</span>
              <h2>Примените то, что узнали</h2>
              <p>
                Подсказки открываются постепенно: направление, способ, первый
                шаг.
              </p>
            </div>
            <Practice
              key={(transfer || exercise).id}
              exercise={transfer || exercise}
              hintSteps={!transfer ? pack?.hints : undefined}
              lessonStarted={started}
              onResult={(r) => {
                onResult(r);
                setWrong(r.score < 0.6);
              }}
            />
            {wrong && (
              <div className="alternative-view">
                <Lightbulb size={20} />
                <div>
                  <h3>Сменим способ объяснения</h3>
                  <LearningLab kind={study.lab as LabKind} />
                  <SummaryCards
                    cards={relevantCards(
                      cards,
                      exercise.prompt + " " + (pack?.hints.join(" ") || ""),
                    )}
                  />
                  <button className="button quiet" onClick={() => go(1)}>
                    Разобрать пример по шагам
                  </button>
                </div>
              </div>
            )}
            {(coaching || pack || alternate || transfer) && (
              <button
                className="button quiet transfer-button"
                disabled={exerciseBusy}
                onClick={() =>
                  transfer ? setTransfer(null) : coaching ? setTransfer(coaching.apply) :
                    alternate ? setTransfer(alternate) : extra()
                }
              >
                <RotateCcw size={16} />
                {exerciseBusy
                  ? "Открываем…"
                  : transfer
                    ? "Вернуться к основной задаче"
                    : "Проверить себя в новой задаче"}
              </button>
            )}
          </>
        )}
        {stage === 5 && (
          <>
            <div className="activity-heading">
              <span className="eyebrow">06 / ЗАБЕРИТЕ С СОБОЙ</span>
              <h2>
                {passed
                  ? "Задача решена. Закрепим главное"
                  : "Что важно унести из урока"}
              </h2>
              <p>
                {pack?.outcome ||
                  "Вернитесь к правилу и проверьте, можете ли применить его самостоятельно."}
              </p>
            </div>
            <SummaryCards cards={cards} />
            <div className="board-promise">
              <StickyNote size={22} />
              <p>
                После завершения урока эта шпаргалка автоматически появится на{" "}
                <a href="/board">вашей доске</a>. На следующий день — короткая
                проверка по памяти.
              </p>
            </div>
            {!passed && (
              <button className="button forest" onClick={() => go(4)}>
                Перейти к самостоятельной задаче <ArrowRight size={16} />
              </button>
            )}
          </>
        )}
      </section>
      {stage === 1 && !edition && needsCoaching && (coachingError ? (
        <div>
          <p role="status">{coachingError}</p>
          <button className="button quiet" onClick={retryCoaching}>Продолжить подготовку</button>
        </div>
      ) : (
        <p role="status" className="muted">{coachingProgress}</p>
      ))}
      {!pack && (
        <div className="experience-status">
          {preparing ? (
            <p role="status">Готовим новые вопросы. Можно продолжать урок.</p>
          ) : (
            <>
              {questionsError && <p role="status">Новые вопросы ещё не прошли подготовку. Текущий урок доступен.</p>}
              <button className="button quiet" onClick={prepare}>
                {questionsError ? "Продолжить подготовку вопросов" : "Подготовить новые вопросы с ИИ"}
              </button>
            </>
          )}
        </div>
      )}
      {stage < 5 && (
        <div className="stage-next">
          <span>{stage + 1} из 6 шагов</span>
          <button className="button forest" onClick={() => go(stage + 1)}>
            {
              [
                "Разобраться в правиле",
                "Найти ошибку",
                "Попробовать объяснить",
                "Решить самостоятельно",
                "Посмотреть итог",
              ][stage]
            }{" "}
            <ArrowRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
