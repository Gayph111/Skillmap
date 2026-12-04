"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./ui";
import type { Row } from "@/lib/types";
const stages = [
  "Анализ цели",
  "Карта предмета",
  "Предметная проверка",
  "Модули и последовательность",
  "План самостоятельной проверки",
  "Критика программы",
  "Исправление структуры",
  "Уточнение проверочных заданий",
  "Итоговая проверка и реестр понятий",
];
const timeoutPhases: Record<string, string> = {
  curriculum_final_assessment: "при подготовке итоговой рубрики",
  curriculum_verifier: "при итоговой проверке программы",
  concept_registry: "при подготовке реестра понятий",
  consistency_review: "при проверке определений реестра",
};
function timedOut(code: unknown) {
  return (
    typeof code === "string" && (code === "timeout" || code.startsWith("timeout:"))
  );
}
export function GenerationProgress({
  jobId,
  onComplete,
  onCancel,
}: {
  jobId: string;
  onComplete: (id: string) => void;
  onCancel?: () => void;
}) {
  const [job, setJob] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    finished = useRef(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    async function read() {
      for (let attempt = 0; active && attempt < 3; attempt++) {
        try {
          const current = await api("generation/" + jobId);
          if (active) { setJob(current); setError(""); }
          return;
        } catch {
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
        }
      }
      if (active) setError("Не удалось получить состояние. Готовые части сохранены.");
    }
    void read();
    return () => { active = false; };
  }, [jobId, reload]);
  useEffect(() => {
    if (!job) return;
    if (job.status === "completed" && !finished.current) {
      finished.current = true;
      onComplete(job.courseId || job.lessonId);
      return;
    }
    if (!["pending", "running"].includes(job.status)) return;
    const pendingJob = job;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!live) return;
      if (pending.current) {
        timer = setTimeout(poll, 4000);
        return;
      }
      pending.current = true;
      try {
        const next =
          pendingJob.status === "pending" || pendingJob.leaseUntil < Date.now()
            ? await api("generation/" + jobId, { action: "start" })
            : await api("generation/" + jobId);
        if (live) {
          setJob(next);
          setError("");
        }
      } catch (e) {
        if (live) {
          const current = await api("generation/" + jobId).catch(() => null);
          if (!live) return;
          if (current) {
            setJob(current);
            setError("");
          } else {
            setError((e as Error).message);
            timer = setTimeout(poll, 4000);
          }
        }
      } finally {
        pending.current = false;
      }
    }
    timer = setTimeout(
      poll,
      job.status === "running" ? 2800 :
        job.errorCode === "capacity" || job.errorCode === "provider_error" || timedOut(job.errorCode) ? 4500 : 250,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [job, jobId, onComplete]);
  async function action(action: string) {
    setBusy(true);
    setError("");
    try {
      const result = await api("generation/" + jobId, { action });
      if (action === "publish") {
        if (result.pending) {
          setJob(await api("generation/" + jobId));
          return;
        }
        finished.current = true;
        onComplete(result.courseId);
      } else if (action === "cancel") onCancel?.();
      else setJob(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!job)
    return <div>
      <p role="status">{error || "Открываем сохранённое задание…"}</p>
      {error && <button className="button quiet" onClick={() => {
        setError("");
        setReload((value) => value + 1);
      }}>Повторить подключение</button>}
    </div>;
  const blueprint = job.result?.blueprint,
    plan = blueprint?.plan,
    timeout = timedOut(job.errorCode),
    reviewedSteps = job.steps.filter(
      (s: Row) => s.output?.issues || s.output?.review,
    );
  if (job.retryRefinement) reviewedSteps.reverse();
  return (
    <section className="generation-workspace generation-progress">
      <div className="eyebrow">
        {job.kind === "curriculum" ? "ПОДГОТОВКА КУРСА" : "ПОДГОТОВКА УРОКА"}
      </div>
      <h1>
        {job.status === "review"
          ? "Проверьте программу перед началом"
          : job.status === "failed"
            ? "Этап не прошёл проверку"
            : "Готовим обучение по этапам"}
      </h1>
      <p>
        Каждый завершённый этап сохраняется на сервере. Эту страницу можно
        перезагрузить. Подготовка продолжится, когда вы вернётесь к заданию.
      </p>
      <progress max={job.totalStages} value={job.stage} />
      {job.steps.some((s: Row) => s.role === "concept_registry") && (
        <p>
          В реестре подготовлено понятий:{" "}
          {job.steps
            .filter((s: Row) => s.role === "concept_registry")
            .reduce(
              (n: number, s: Row) => n + (s.output?.concepts?.length || 0),
              0,
            )}
          . Подробные уроки будут опираться на этот реестр.
        </p>
      )}
      <p role="status">
        Готово этапов: {job.stage} из {job.totalStages}
        {job.status === "running" ? " · текущий запрос выполняется" : ""}
      </p>
      {[4, 7].includes(job.stage) && (
        <p className="muted">
          Проверки готовятся небольшими частями. Сохранено для{" "}
          {job.steps
            .filter(
              (s: Row) =>
                s.ordinal >= 1000 + job.stage * 100 &&
                s.ordinal < 1100 + job.stage * 100,
            )
            .reduce(
              (n: number, s: Row) => n + (s.output?.lessons?.length || 0),
              0,
            )}{" "}
          уроков.
        </p>
      )}
      <details className="generation-stages">
        <summary>Что уже выполнено</summary>
        {(job.kind === "curriculum"
          ? stages
          : ["Учебный материал и упражнения", "Проверка материала"]
        ).map((s, i) => (
          <div key={s}>
            <span>{s}</span>
            <strong>
              {i < job.stage && job.steps.some((step: Row) => step.ordinal === i)
                ? "Сохранено"
                : i === job.stage && job.status === "running"
                  ? "В работе"
                  : "Ожидает"}
            </strong>
          </div>
        ))}
      </details>
      {job.registryRepairing && <p role="status">{job.errorCode}</p>}
      {timeout && (
        <p
          className={job.status === "failed" ? "error" : "muted"}
          role={job.status === "failed" ? "alert" : "status"}
        >
          ИИ не успел ответить{" "}
          {timeoutPhases[job.errorCode.split(":")[1]] || "на текущем этапе"}.
          {job.status === "failed"
            ? " Завершённые части сохранены."
            : " Продолжаем с сохранённой работы."}
        </p>
      )}
      {job.errorCode && !job.registryRepairing && !timeout && (
        <p className={job.status === "failed" ? "error" : "muted"} role={job.status === "failed" ? "alert" : "status"}>
          {job.errorCode === "capacity"
            ? "Ожидаем свободный запрос к ИИ."
            : job.errorCode === "daily_budget"
              ? "Дневной лимит ИИ исчерпан; завершённые этапы сохранены."
              : ["provider_error", "empty_response"].includes(job.errorCode)
                ? (job.status === "failed"
                  ? "Провайдер ИИ не ответил. Продолжите с сохранённого этапа."
                  : "Связь с ИИ прервалась. Автоматически повторяем текущий шаг.")
                : job.errorCode === "schema_validation_failed"
                  ? (job.status === "failed"
                    ? "Последний шаг не прошёл проверку. Готовые части сохранены."
                    : "Исправляем замечания к текущему шагу.")
                  : job.errorCode}
        </p>
      )}
      {job.registryIssues?.length > 0 && (
        <details open={job.status === "failed" || undefined}>
          <summary>Замечания к реестру понятий</summary>
          <ul>
            {job.registryIssues.map((issue: Row, index: number) => (
              <li key={index}>
                {issue.target && <strong>{issue.target}. </strong>}
                {issue.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {reviewedSteps.length > 0 && (
        <details open={job.retryRefinement || undefined}>
          <summary>Замечания и исправления проверки</summary>
          {reviewedSteps.map((s: Row) => (
            <div key={s.ordinal}>
              <h3>{s.role}</h3>
              <p>{(s.output.review || s.output).summary}</p>
              <ul>
                {(s.output.review || s.output).issues?.map(
                  (i: Row, index: number) => (
                    <li key={index}>
                      {i.target}: {i.message}
                    </li>
                  ),
                )}
              </ul>
              {s.output.changes && (
                <p>
                  Дополнено: {s.output.changes.additions}; исправлено:{" "}
                  {s.output.changes.corrections}; удалено:{" "}
                  {s.output.changes.remove} понятий.
                </p>
              )}
            </div>
          ))}
        </details>
      )}
      {plan && (
        <div className="curriculum-review">
          <h2>{plan.title}</h2>
          <p>{plan.description}</p>
          <p>
            {plan.modules.length} модулей ·{" "}
            {plan.modules.reduce(
              (n: number, m: Row) => n + m.lessons.length,
              0,
            )}{" "}
            уроков · ориентировочно {plan.estimatedHours} часов
          </p>
          <p className="lesson-criteria">
            Это сгенерированная программа с программной и модельной проверкой.
            Она не имеет статуса официальной программы и требует предметной
            проверки перед педагогическим экспериментом.
          </p>
          {plan.modules.map((m: Row) => (
            <details key={m.id}>
              <summary>
                {m.title} · {m.lessons.length} уроков
              </summary>
              <p>{m.objective}</p>
              <ol>
                {m.lessons.map((l: Row) => (
                  <li key={l.id}>
                    <strong>{l.title}</strong>
                    <p>{l.objective}</p>
                    <small>
                      {l.minutes} мин · {l.criteria.join("; ")}
                    </small>
                  </li>
                ))}
              </ol>
            </details>
          ))}
          <h3>Итоговая работа</h3>
          <p>{plan.finalProject.description}</p>
          <button
            className="button forest"
            disabled={busy}
            onClick={() => action("publish")}
          >
            Подтвердить программу и открыть курс
          </button>
        </div>
      )}
      {job.validationIssues?.length > 0 && (
        <details>
          <summary>Что нужно исправить в ответе ИИ</summary>
          <ul>
            {job.validationIssues.map((i: Row, n: number) => (
              <li key={n}>
                {i.path}: {i.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {job.status === "failed" && (
        <button
          className="button forest"
          disabled={busy}
          onClick={() => action("retry")}
        >
          {job.retryRefinement
            ? "Исправить по замечаниям"
            : "Повторить текущий этап"}
        </button>
      )}
      {!["completed", "cancelled"].includes(job.status) && (
        <button
          className="button quiet"
          disabled={busy}
          onClick={() => action("cancel")}
        >
          Отменить создание
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function LessonPreparation({
  lessonId,
  jobId,
}: {
  lessonId: string;
  jobId?: string;
}) {
  const [job, setJob] = useState(jobId || ""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  if (job)
    return (
      <GenerationProgress
        jobId={job}
        onComplete={() => location.reload()}
        onCancel={() => setJob("")}
      />
    );
  return (
    <section className="empty-state-card">
      <h1>Структура урока готова</h1>
      <p>
        Подготовим объяснение, разобранные примеры, практику и проверку по
        утверждённому плану этого урока.
      </p>
      <button
        className="button forest"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const next = await api("generation", { kind: "lesson", lessonId });
            setJob(next.id);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Создаём задание…" : "Подготовить материал урока"}
      </button>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
