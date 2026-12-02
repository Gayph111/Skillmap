"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./ui";
import type { Row } from "@/lib/types";
import type { Exercise } from "@/lib/types";
import { Practice } from "./practice";
export function ArtifactFrame({
  artifact,
  onChanged,
  onResult,
}: {
  artifact: Row;
  onChanged?: () => void;
  onResult?: (r: Row) => void;
}) {
  const [running, setRunning] = useState(false),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState(""),
    [busy, setBusy] = useState(false);
  const [assessment, setAssessment] = useState<Exercise | null>(null),
    extended = artifact.runtime === "interactive-v1";
  const frame = useRef<HTMLIFrameElement>(null),
    pending = useRef(false),
    seen = useRef(new Set<string>());
  useEffect(() => {
    if (!running) return;
    const timeout = setTimeout(() => {
      setRunning(false);
      setFeedback(
        "Сеанс завершён через две минуты. Можно открыть компонент заново.",
      );
    }, 120000);
    const message = async (e: MessageEvent) => {
      if (
        e.source !== frame.current?.contentWindow ||
        e.origin !== "null" ||
        e.data?.source !== "skillmap-artifact" ||
        e.data.id !== artifact.id
      )
        return;
      if (
        e.data.type === "checked" &&
        artifact.status === "active" &&
        !pending.current
      ) {
        const { x, y, answer } = e.data;
        if (
          ![x, y, answer].every(Number.isFinite) ||
          Math.abs(x) > 50 ||
          Math.abs(y) > 50
        )
          return;
        const key = JSON.stringify([x, y, answer]);
        if (seen.current.has(key)) return;
        pending.current = true;
        try {
          const result = await api(`artifacts/${artifact.id}`, {
            action: "check",
            x,
            y,
            answer,
            requestId: crypto.randomUUID(),
          });
          seen.current.add(key);
          setFeedback(
            result.score >= 0.6
              ? "Проверенный результат тренажёра сохранён в учебном профиле."
              : "Ответ проверен и сохранён. Разберите правило и попробуйте снова.",
          );
        } catch (err) {
          setError((err as Error).message);
        } finally {
          pending.current = false;
        }
      }
    };
    window.addEventListener("message", message);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("message", message);
    };
  }, [running, artifact.id, artifact.status]);
  async function action(value: string) {
    setBusy(true);
    setError("");
    try {
      await api(`artifacts/${artifact.id}`, { action: value });
      setRunning(false);
      onChanged?.();
      window.dispatchEvent(new Event("skillmap-artifacts-updated"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="artifact-card">
      <h3>{artifact.title}</h3>
      <p>
        {artifact.status === "preview"
          ? "Новая мини-игра готова. Попробуйте её и добавьте в свой урок."
          : artifact.status === "active"
            ? extended
              ? "Игра сохранена в уроке. После неё проверьте понимание новым заданием."
              : "Собственный компонент включён. Ответ проверяет сервер."
            : "Компонент выключен или не прошёл проверку."}
      </p>
      <div className="personal-actions">
        {["preview", "active"].includes(artifact.status) && (
          <button className="button quiet" onClick={() => setRunning(!running)}>
            {running ? "Закрыть игру" : "Запустить мини-игру"}
          </button>
        )}
        {["preview", "paused"].includes(artifact.status) && (
          <button
            className="button forest"
            disabled={busy}
            onClick={() => action("activate")}
          >
            Добавить в урок
          </button>
        )}
        {artifact.status === "active" && (
          <button
            className="button quiet"
            disabled={busy}
            onClick={() => action("pause")}
          >
            Выключить компонент
          </button>
        )}
      </div>
      {running && (
        <iframe
          ref={frame}
          title={artifact.title}
          src={`/api/artifacts/${artifact.id}/render`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
        />
      )}
      {extended && artifact.status === "active" && (
        <button
          className="button forest"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              setAssessment(
                await api(`artifacts/${artifact.id}`, { action: "assessment" }),
              );
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Проверить понимание новым заданием
        </button>
      )}
      {assessment && (
        <Practice
          key={assessment.id}
          exercise={assessment}
          lessonStarted={Date.now()}
          onResult={(r) => {
            setFeedback(
              r.score >= 0.6
                ? "Понимание проверено отдельным заданием."
                : "Разберите обратную связь и попробуйте ещё раз.",
            );
            onResult?.(r);
          }}
        />
      )}
      {feedback && <p role="status">{feedback}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
