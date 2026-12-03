"use client";
import { createPortal } from "react-dom";
import { api } from "./ui";
import { useEffect } from "react";
import type { Row } from "@/lib/types";
export function notifyPersonalChange() {
  window.dispatchEvent(new Event("skillmap-ui-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("skillmap-ui");
    channel.postMessage("changed");
    channel.close();
  }
}
export function PersonalRuntime({ state }: { state?: Row }) {
  useEffect(() => {
    if (!state?.config) return;
    const c = state.config,
      root = document.documentElement;
    root.dataset.theme = c.theme;
    root.dataset.palette = c.palette;
    root.dataset.font = c.font;
    root.dataset.navigation = c.navigation;
    root.dataset.personalFocus = String(c.focus);
    root.dataset.density = c.density;
    root.dataset.interactivePreferred = String(c.interactivePreferred);
    const design = c.design;
    root.dataset.personalDesign = String(!!design);
    const properties = [
      "--bg",
      "--surface",
      "--text",
      "--muted",
      "--forest",
      "--accent",
      "--border",
      "--mint",
      "--soft",
      "--personal-on-primary",
      "--personal-radius",
      "--personal-blur",
      "--personal-width",
      "--personal-font",
    ];
    if (design) {
      const values = [
        design.background,
        design.surface +
          Math.round(design.surfaceOpacity * 255)
            .toString(16)
            .padStart(2, "0"),
        design.text,
        design.muted,
        design.primary,
        design.accent,
        design.border,
        design.accent + "22",
        design.surface + "88",
        design.onPrimary,
        design.radius + "px",
        design.blur + "px",
        design.contentWidth + "px",
        design.fontFamily === "mono"
          ? "ui-monospace,Consolas,monospace"
          : design.fontFamily === "serif"
            ? "Georgia,serif"
            : "Inter,system-ui,Segoe UI,sans-serif",
      ];
      properties.forEach((key, i) => root.style.setProperty(key, values[i]));
    } else properties.forEach((key) => root.style.removeProperty(key));
    return () => {
      properties.forEach((key) => root.style.removeProperty(key));
      delete root.dataset.personalDesign;
    };
  }, [state]);
  return (
    <>
      {state?.config.design && <style>{state.config.design.css}</style>}
      {state?.config.design &&
        typeof document !== "undefined" &&
        createPortal(
          <button
            className="personal-recovery"
            onClick={() =>
              void api("personal-ui", { action: "rollback" }).then(
                notifyPersonalChange,
              )
            }
          >
            Вернуть оформление
          </button>,
          document.body,
        )}
    </>
  );
}
export function RealProgressChart({
  points,
  kind = "outcomes",
}: {
  points: Row[];
  kind?: "outcomes" | "bkt";
}) {
  if (!points.length)
    return (
      <p className="personal-empty">
        График появится после проверенных ответов.
      </p>
    );
  const width = 400,
    height = 120,
    p = 12,
    path = points
      .map(
        (v, i) =>
          `${p + (width - 2 * p) * (i / Math.max(1, points.length - 1))},${height - p - (height - 2 * p) * v.score}`,
      )
      .join(" ");
  return (
    <figure className="real-progress-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={
          kind === "bkt"
            ? "История вычисленной вероятности BKT"
            : `Последние ${points.length} проверенных ответов, результат от 0 до 100 процентов`
        }
      >
        <path
          d={`M${p} ${p} V${height - p} H${width - p}`}
          stroke="var(--border)"
          fill="none"
        />
        <polyline
          points={path}
          fill="none"
          stroke="var(--forest)"
          strokeWidth="3"
        />
        {points.map((v, i) => (
          <circle
            key={i}
            cx={p + ((width - 2 * p) * i) / Math.max(1, points.length - 1)}
            cy={height - p - (height - 2 * p) * v.score}
            r="3"
            fill="var(--forest)"
          />
        ))}
      </svg>
      <figcaption>
        {kind === "bkt"
          ? "Вычисленная вероятность BKT по истории попыток, 0–100%."
          : "Результаты проверенных ответов, 0–100%. Это не график интеллекта или доказательство эффекта метода."}
      </figcaption>
      <details>
        <summary>Посмотреть значения</summary>
        {points.map((v, i) => (
          <p key={i}>
            {new Date(v.date).toLocaleDateString("ru-RU")}:{" "}
            {Math.round(v.score * 100)}%
          </p>
        ))}
      </details>
    </figure>
  );
}
export function PersonalWidgets({ data }: { data: Row }) {
  const widgets = data.personalUI?.config.widgets || [];
  const course = data.courses.find((c: Row) => c.enrolled);
  return (
    <div className="personal-widgets">
      {widgets.map((w: Row) => (
        <section className="personal-widget" key={w.id}>
          <h2>{w.title}</h2>
          {(w.type === "progress_chart" ||
            w.blocks.includes("progress_chart")) && (
            <RealProgressChart points={data.analytics.masteryGrowth || []} />
          )}{" "}
          {(w.type === "review_queue" || w.blocks.includes("review_queue")) && (
            <p>
              Тем для повторения: {data.board?.due || 0}.{" "}
              <a href="/board">Открыть доску знаний</a>
            </p>
          )}
          {(w.type === "goal_card" || w.blocks.includes("goal_card")) && (
            <p>
              {course
                ? `Ваша цель: ${course.goal}`
                : "Учебная цель пока не выбрана."}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
