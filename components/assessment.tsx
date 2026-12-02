"use client";
import { useState } from "react";
import { Target, CheckCircle2, Sparkles } from "lucide-react";
import type { Course, Exercise, Row } from "@/lib/types";
import { api, Meter } from "./ui";
import { Practice } from "./practice";
export function Assessment({ course }: { course: Course }) {
  const skills = course.skills.filter((s) => s.status !== "Locked");
  const questions = course.lessons
    .filter((l) => skills.some((s) => s.id === l.skill_id))
    .map((l) => l.exercises[0])
    .filter(Boolean);
  const [index, setIndex] = useState(0),
    [scores, setScores] = useState<Record<string, number>>({}),
    [attemptIds, setAttemptIds] = useState<string[]>([]),
    [result, setResult] = useState<Row | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const started = useState(Date.now())[0];
  async function finish() {
    setBusy(true);
    try {
      const r = await api("assessment/" + course.id, { attemptIds });
      setResult(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="assessment-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ПРОВЕРКА ЗНАНИЙ</div>
          <h1>Проверьте, что запомнили</h1>
          <p>
            {course.title} · {questions.length} заданий по открытым темам
          </p>
        </div>
        <a className="button quiet" href={"/map?course=" + course.id}>
          К программе курса
        </a>
      </div>
      {result ? (
        <div className="empty-state-card">
          <CheckCircle2 size={38} />
          <h2>{Math.round(result.score * 100)}% в этой проверке</h2>
          <p>
            {result.questions} ответов сохранено. Разберите ошибки и повторите
            темы, которые вызывают трудности.
          </p>
          <a className="button forest" href="/analytics">
            Посмотреть прогресс
          </a>
        </div>
      ) : questions.length ? (
        <section className="card">
          <Meter
            value={(index / questions.length) * 100}
            label={`Вопрос ${index + 1} из ${questions.length}`}
          />
          <Practice
            key={questions[index].id}
            exercise={questions[index] as Exercise}
            lessonStarted={started}
            onResult={(r) => {
              setScores((s) => ({ ...s, [questions[index].id]: r.score }));
              setAttemptIds((ids) => [
                ...ids.filter((id) => id !== r.attemptId),
                r.attemptId,
              ]);
            }}
          />
          <div className="lesson-bottom">
            <button
              className="button quiet"
              disabled={index === 0}
              onClick={() => setIndex((i) => i - 1)}
            >
              Назад
            </button>
            <button
              className="button forest"
              disabled={scores[questions[index].id] === undefined || busy}
              onClick={() =>
                index < questions.length - 1 ? setIndex((i) => i + 1) : finish()
              }
            >
              {busy
                ? "Сохраняем результат…"
                : index < questions.length - 1
                  ? "Следующий вопрос"
                  : "Завершить проверку"}
            </button>
          </div>
        </section>
      ) : (
        <div className="empty">
          Откройте первый урок, чтобы начать проверку знаний.
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
