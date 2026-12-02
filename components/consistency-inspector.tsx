"use client";
import { useState } from "react";
import type { Row } from "@/lib/types";
export function ConsistencyInspector({ data,onCourse }: { data: Row;onCourse?:(id:string)=>void }) {
  const [query, setQuery] = useState("");
  if (!data) return <p>Проверок пока нет.</p>;
  return (
    <section className="consistency-inspector">
      <h2>Learning Consistency Inspector</h2>
      <label>Курс<select aria-label="Курс для проверки целостности" value={data.courseId||""} onChange={e=>onCourse?.(e.target.value)}>{data.courses.map((c:Row)=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <p>
        Понятия, зависимости и соответствие практики объяснённой теории.
        Показаны сохранённые результаты реальных операций.
      </p>
      <div className="research-metrics">
        {Object.entries({
          Проверок: data.metrics.checks,
          Нарушений: data.metrics.violations,
          Исправлений: data.metrics.repaired,
          Отклонений: data.metrics.rejected,
          "Согласованных заданий": data.metrics.alignedExercises,
          "Среднее время, мс": Math.round(data.metrics.meanDurationMs),
        }).map(([k, v]) => (
          <article key={k}>
            <strong>{v as number}</strong>
            <p>{k}</p>
          </article>
        ))}
      </div>
      <label>
        Найти понятие
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="inspector-concepts">
        {data.registry.concepts
          .filter((c: Row) =>
            [c.title, ...c.aliases]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase()),
          )
          .map((c: Row) => (
            <details key={c.id}>
              <summary>
                {c.title} · {c.state}
              </summary>
              <p>{c.definition}</p>
              <p>{c.simpleExplanation}</p>
              <pre>{c.example}</pre>
              <p>
                Предварительные понятия:{" "}
                {c.prerequisites
                  .map(
                    (id: string) =>
                      data.registry.concepts.find((x: Row) => x.id === id)
                        ?.title || id,
                  )
                  .join(", ") || "не требуются"}
              </p>
              <p>Критерии: {c.criteria.join("; ")}</p>
              <p>
                Урок первого объяснения:{" "}
                <a href={`/course/${data.courseId}?lesson=${c.firstLessonId}`}>
                  открыть
                </a>
              </p>
              {c.exercises.map((e: Row) => (
                <p key={e.id}>
                  Задание: {e.objective}
                  <br />
                  {e.theoryRefs.map((r: Row) => r.quote).join(" · ")}
                </p>
              ))}
            </details>
          ))}
      </div>
      <details>
        <summary>
          Граф предварительных знаний · {data.registry.edges.length} связей
        </summary>
        <ul>
          {data.registry.edges.map((e: Row, i: number) => (
            <li key={i}>
              {data.registry.concepts.find((c: Row) => c.id === e.from)?.title}{" "}
              → {data.registry.concepts.find((c: Row) => c.id === e.to)?.title}
            </li>
          ))}
        </ul>
      </details>
      <h3>Нарушения и результаты проверок</h3>
      {!data.checks.length && <p>Пока нет сохранённых проверок.</p>}
      {data.checks.map((c: Row) => (
        <details key={c.id}>
          <summary>
            {c.kind} · {c.status} · {c.duration_ms} мс
          </summary>
          {[
            ...(c.report.violations || []).map((v: Row) => v.detail),
            ...(c.report.structuralErrors || []),
          ].map((s: string, i: number) => (
            <p key={i}>{s}</p>
          ))}
          {c.report.assessments?.map((a: Row) => (
            <p key={a.exerciseId}>
              {a.objective}: {a.requiredConcepts.join(", ")}
            </p>
          ))}
        </details>
      ))}
      <h3>Дополнительные объяснения DidApt</h3>
      {data.bridges.map((b: Row) => (
        <details key={b.id}>
          <summary>
            {b.body.title} · {b.status}
          </summary>
          <p>{b.body.explanation}</p>
          <pre>{b.body.example}</pre>
        </details>
      ))}
    </section>
  );
}
