"use client";
import { useState, useEffect, useRef } from "react";
import {
  Lightbulb,
  CheckCircle2,
  RotateCcw,
  GripVertical,
  Play,
} from "lucide-react";
import { api, RichText } from "./ui";
import type { Exercise, Row } from "@/lib/types";
import { ru } from "@/lib/ru";
import { useActivityClock } from "./activity-clock";
import { emitLearningEvent, announceAdaptation } from "./didapt-events";
import { PrerequisiteGate } from "./course-glossary";
export type PracticeExercise = Omit<Exercise, "answer" | "rubric"> & { matchingValues?: string[] };
export function Practice(props: Parameters<typeof CheckedPractice>[0]) {
  return (
    <PrerequisiteGate key={props.exercise.id} exerciseId={props.exercise.id} render={gate=><CheckedPractice key={gate.replacementExercise?.id||props.exercise.id} {...props} exercise={gate.replacementExercise||props.exercise}/>}/>
  );
}
function CheckedPractice({
  exercise,
  onResult,
  lessonStarted,
  hintSteps,
}: {
  exercise: PracticeExercise;
  onResult: (r: Row) => void;
  lessonStarted: number;
  hintSteps?: string[];
}) {
  const [answer, setAnswer] = useState<any>("");
  const [hints, setHints] = useState(0);
  const [confidence, setConfidence] = useState(0.6);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const started = useRef(Date.now());
  const requestId = useRef<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const activeSeconds = useActivityClock(exercise.id, card);
  const [output, setOutput] = useState("");
  useEffect(() => {
    void emitLearningEvent(exercise.lesson_id, "task_shown", {
      activity_id: exercise.id,
    });
    setAnswer(
      ["ordering", "dragdrop"].includes(exercise.kind)
        ? [...exercise.options].reverse()
        : exercise.kind === "matching"
          ? exercise.options.map(() => "")
          : exercise.kind === "multi"
            ? []
            : "",
    );
    setHints(0);
    setFeedback(null);
    setError("");
    setOutput("");
    started.current = Date.now();
    requestId.current = null;
  }, [exercise.id]);
  useEffect(() => {
    let seen = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!seen && entries.some((e) => e.isIntersecting)) {
          started.current = Date.now();
          seen = true;
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    const target = card.current;
    if (target) observer.observe(target);
    return () => observer.disconnect();
  }, [exercise.id]);
  async function submit() {
    setBusy(true);
    setError("");
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try {
      const result = await api("attempts", {
        exerciseId: exercise.id,
        requestId: requestId.current,
        answer,
        hints,
        confidence,
        latency: activeSeconds(),
        readTime: 0,
      });
      setFeedback(result);
      activeSeconds.reset();
      announceAdaptation(result.didapt);
      onResult(result);
      requestId.current = null;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function reorder(i: number, delta: number) {
    const a = [...answer],
      j = i + delta;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    setAnswer(a);
  }
  const open = ["open", "explain", "project", "problem"].includes(
    exercise.kind,
  );
  const values = exercise.matchingValues || exercise.options;
  const steps = hintSteps?.length
    ? hintSteps
    : [
        "Выделите, что дано и что требуется найти.",
        exercise.hint,
        "Примените правило к одному шагу. Затем проверьте единицы, порядок действий или смысл результата.",
      ];
  return (
    <div
      ref={card}
      className="practice-card"
      id={
        exercise.id.startsWith("didapt-")
          ? `practice-${exercise.id}`
          : "practice"
      }
    >
      <div className="section-label">
        <span className="eyebrow">ПРАКТИКА</span>
        <span className="pill">
          {exercise.kind === "code"
            ? "Проверка кода"
            : exercise.kind === "explain"
              ? "Объясните своими словами"
              : exercise.kind === "project"
                ? "Итоговый проект"
                : ru(exercise.kind)}
        </span>
      </div>
      <h3>{exercise.prompt}</h3>
      {exercise.kind === "choice" && (
        <div className="answer-options">
          {exercise.options.map((o) => (
            <label key={o} className={answer === o ? "chosen" : ""}>
              <input
                type="radio"
                name={exercise.id}
                checked={answer === o}
                onChange={() => {
                  setAnswer(o);
                  requestId.current = null;
                }}
              />
              {o}
            </label>
          ))}
        </div>
      )}
      {exercise.kind === "multi" && (
        <div className="answer-options">
          {exercise.options.map((o) => (
            <label key={o} className={answer.includes(o) ? "chosen" : ""}>
              <input
                type="checkbox"
                checked={answer.includes(o)}
                onChange={() => {
                  setAnswer(
                    answer.includes(o)
                      ? answer.filter((v: string) => v !== o)
                      : [...answer, o],
                  );
                  requestId.current = null;
                }}
              />
              {o}
            </label>
          ))}
        </div>
      )}
      {["number", "text", "formula"].includes(exercise.kind) && (
        <input
          aria-label="Ваш ответ"
          type={exercise.kind === "number" ? "number" : "text"}
          value={answer}
          placeholder="Введите ответ…"
          onChange={(e) => {
            setAnswer(e.target.value);
            requestId.current = null;
          }}
        />
      )}
      {open && (
        <textarea
          rows={exercise.kind === "project" ? 9 : 5}
          aria-label="Ваше объяснение"
          value={answer}
          placeholder="Объясните ход решения и приведите пример…"
          onChange={(e) => {
            setAnswer(e.target.value);
            requestId.current = null;
          }}
        />
      )}
      {exercise.kind === "code" && (
        <>
          <textarea
            className="code-input"
            rows={6}
            aria-label="Ваш код на Python"
            value={answer}
            placeholder="print(sum([10, 20, 30]))"
            onChange={(e) => {
              setAnswer(e.target.value);
              requestId.current = null;
            }}
          />
          <button
            className="button quiet"
            onClick={() => {
              const m = String(answer)
                .trim()
                .match(/^print\(sum\(\[([\d,\s-]+)\]\)\)$/);
              if (m) {
                const nums = m[1].split(",").map(Number);
                setOutput(
                  nums.every(Number.isFinite)
                    ? String(nums.reduce((s, v) => s + v, 0))
                    : "Некорректный список чисел.",
                );
              } else {
                const n = String(answer)
                  .trim()
                  .match(/^print\((\d+)\s*([+*-])\s*(\d+)\)$/);
                setOutput(
                  n
                    ? String(
                        n[2] === "+"
                          ? +n[1] + +n[3]
                          : n[2] === "-"
                            ? +n[1] - +n[3]
                            : +n[1] * +n[3],
                      )
                    : "Здесь можно выполнить print(sum([числа])) и print с операциями +, −, *. Для полной программы используйте среду Python.",
                );
              }
            }}
          >
            <Play size={14} /> Выполнить пример
          </button>
          {output && <pre className="code-output">{output}</pre>}
        </>
      )}
      {exercise.kind === "matching" && (
        <div className="matching">
          <p className="matching-help">
            Перетащите ответ к понятию или выберите соответствие в списке с
            клавиатуры.
          </p>
          <div className="matching-bank" aria-label="Ответы для сопоставления">
            {[...values].sort().map((v: string) => (
              <span
                key={v}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", v)}
              >
                {v}
              </span>
            ))}
          </div>
          {exercise.options.map((o, i) => (
            <label
              key={o}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const v = e.dataTransfer.getData("text/plain");
                if (values.includes(v)) {
                  const next = [...answer];
                  next[i] = v;
                  setAnswer(next);
                  requestId.current = null;
                }
              }}
            >
              <span>{o}</span>
              <select
                aria-label={`Найти соответствие: ${o}`}
                value={answer[i] || ""}
                onChange={(e) => {
                  const a = [...answer];
                  a[i] = e.target.value;
                  setAnswer(a);
                }}
              >
                <option value="">Выберите соответствие</option>
                {[...values].sort().map((v: string) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {["ordering", "dragdrop"].includes(exercise.kind) && (
        <div className="ordering">
          {Array.isArray(answer) &&
            answer.map((o: string, i: number) => (
              <div
                key={o}
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("text/plain", String(i))
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const a = [...answer],
                    from = Number(e.dataTransfer.getData("text/plain"));
                  if (!Number.isInteger(from) || from < 0 || from >= a.length)
                    return;
                  const v = a.splice(from, 1)[0];
                  a.splice(i, 0, v);
                  setAnswer(a);
                }}
              >
                <GripVertical size={16} />
                <span>{o}</span>
                <button
                  aria-label={`Переместить ${o} выше`}
                  onClick={() => reorder(i, -1)}
                >
                  ↑
                </button>
                <button
                  aria-label={`Переместить ${o} ниже`}
                  onClick={() => reorder(i, 1)}
                >
                  ↓
                </button>
              </div>
            ))}
        </div>
      )}
      <details className="practice-confidence">
        <summary>Насколько уверен в ответе</summary>
        <div className="confidence-row">
          <label>
            Насколько вы уверены в ответе?{" "}
            <select
              value={confidence}
              onChange={(e) => setConfidence(+e.target.value)}
            >
              <option value={0.25}>Пока сомневаюсь</option>
              <option value={0.6}>Скорее уверен</option>
              <option value={0.95}>Могу объяснить решение</option>
            </select>
          </label>
        </div>
      </details>
      <div className="practice-actions">
        <button
          className="button forest"
          disabled={
            busy ||
            (!Array.isArray(answer) && !String(answer).trim()) ||
            (Array.isArray(answer) && !answer.length)
          }
          onClick={submit}
        >
          {busy ? "Проверяем ответ…" : "Проверить ответ"}
        </button>
        <button
          className="button quiet"
          disabled={hints >= steps.length}
          onClick={() => {
            void emitLearningEvent(exercise.lesson_id, "hint_requested", {
              activity_id: exercise.id,
              hint_count: Math.min(steps.length, hints + 1),
            });
            setHints((h) => Math.min(steps.length, h + 1));
          }}
        >
          <Lightbulb size={16} />{" "}
          {hints >= steps.length
            ? "Все подсказки открыты"
            : hints
              ? "Следующая подсказка"
              : "Нужен первый шаг?"}
        </button>
      </div>
      {hints > 0 && (
        <div className="hint">
          <Lightbulb size={17} />
          <div>
            {steps.slice(0, hints).map((step, i) => (
              <p key={i}>
                <strong>
                  {["Направление", "Способ", "Проверьте шаг"][i]}:
                </strong>{" "}
                {step}
              </p>
            ))}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {feedback && (
        <div
          className={"feedback " + (feedback.score >= 0.6 ? "success" : "")}
          role="status"
        >
          <div className="feedback-head">
            <CheckCircle2 size={20} />
            <strong>
              {feedback.score >= 0.99
                ? "Верно!"
                : feedback.score >= 0.6
                  ? "Хорошее начало"
                  : "Разберём ошибку"}
            </strong>
            <span>{Math.round(feedback.score * 100)}%</span>
          </div>
          <p>{feedback.correctParts}</p>
          {feedback.mistakes && (
            <p>
              <strong>Что исправить:</strong> {feedback.mistakes}
            </p>
          )}
          {feedback.cause && (
            <p>
              <strong>Почему:</strong> {feedback.cause}
            </p>
          )}
          <p>
            <strong>Следующий шаг:</strong> {feedback.nextStep}
          </p>
          <div className="feedback-meta">
            {feedback.didapt && (
              <a href="#didapt-adaptation">
                Didapt предлагает другой способ разбора
              </a>
            )}
            <span>Освоение {feedback.mastery}%</span>
            <span>+{feedback.xp} XP</span>
            <span>
              {feedback.provider === "deterministic"
                ? "Проверка по правилу"
                : feedback.provider === "live" || feedback.provider === "codex"
                  ? "Оценка ИИ"
                  : "Проверка по критериям"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
