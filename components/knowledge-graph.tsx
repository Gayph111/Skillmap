"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./ui";
import type { Row } from "@/lib/types";
export function KnowledgeGraph({ courseId }: { courseId: string }) {
  const [data, setData] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [selected, setSelected] = useState(""),
    [camera, setCamera] = useState({ x: 30, y: 30, scale: 1 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(
    null,
  );
  useEffect(() => {
    api("knowledge-graph?course=" + encodeURIComponent(courseId))
      .then(setData)
      .catch((e) => setError(e.message));
  }, [courseId]);
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>(),
      levels = new Map<string, number>(),
      counts = new Map<number, number>();
    function level(id: string, path = new Set<string>()): number {
      if (levels.has(id)) return levels.get(id)!;
      if (path.has(id)) return 0;
      path.add(id);
      const node = data?.nodes.find((n: Row) => n.id === id),
        v = Math.min(
          15,
          Math.max(
            -1,
            ...(node?.prerequisites || []).map((p: string) =>
              level(p, new Set(path)),
            ),
          ) + 1,
        );
      levels.set(id, v);
      return v;
    }
    for (const n of data?.nodes || []) {
      const l = level(n.id),
        row = counts.get(l) || 0;
      counts.set(l, row + 1);
      map.set(n.id, { x: l * 235, y: row * 105 });
    }
    return map;
  }, [data]);
  const node = data?.nodes.find((n: Row) => n.id === selected),
    names: Record<string, string> = {
      unknown: "Недостаточно данных",
      mastered: "Уверенно решаете",
      gap: "Возможный пробел",
      learning: "В процессе",
      prerequisite: "Сначала проверить основу",
    };
  return (
    <section className="knowledge-view">
      <div className="section-heading">
        <div>
          <h1>Граф знаний</h1>
          <p>
            Связи показывают, на какие знания опирается новая тема. Оценки
            основаны на ваших ответах.
          </p>
        </div>
        <div className="graph-controls">
          <button
            aria-label="Уменьшить"
            onClick={() =>
              setCamera({
                ...camera,
                scale: Math.max(0.25, camera.scale - 0.15),
              })
            }
          >
            −
          </button>
          <button onClick={() => setCamera({ x: 30, y: 30, scale: 1 })}>
            Сброс
          </button>
          <button
            aria-label="Увеличить"
            onClick={() =>
              setCamera({ ...camera, scale: Math.min(2, camera.scale + 0.15) })
            }
          >
            +
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <p className="muted">{data.estimate}</p>
          <div className="graph-layout">
            <svg
              className="knowledge-canvas"
              aria-label="Интерактивный граф знаний"
              viewBox="0 0 760 550"
              preserveAspectRatio="xMinYMin meet"
              onPointerDown={(e) => {
                if ((e.target as Element).closest("[data-node]")) return;
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  cx: camera.x,
                  cy: camera.y,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (drag.current)
                  setCamera((c) => ({
                    ...c,
                    x:
                      drag.current!.cx +
                      ((e.clientX - drag.current!.x) * 760) /
                        e.currentTarget.clientWidth,
                    y:
                      drag.current!.cy +
                      ((e.clientY - drag.current!.y) * 760) /
                        e.currentTarget.clientWidth,
                  }));
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
            >
              <defs>
                <marker
                  id="kg-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0L10 5L0 10" fill="#9995b5" />
                </marker>
              </defs>
              <g
                transform={
                  "translate(" +
                  camera.x +
                  "," +
                  camera.y +
                  ") scale(" +
                  camera.scale +
                  ")"
                }
              >
                {data.nodes.flatMap((n: Row) =>
                  n.prerequisites.map((id: string) => {
                    const a = positions.get(id),
                      b = positions.get(n.id);
                    return a && b ? (
                      <path
                        key={id + "-" + n.id}
                        d={
                          "M" +
                          (a.x + 190) +
                          " " +
                          (a.y + 35) +
                          "C" +
                          (a.x + 215) +
                          " " +
                          (a.y + 35) +
                          "," +
                          (b.x - 25) +
                          " " +
                          (b.y + 35) +
                          "," +
                          b.x +
                          " " +
                          (b.y + 35)
                        }
                        stroke="#aaa6bf"
                        fill="none"
                        markerEnd="url(#kg-arrow)"
                      />
                    ) : null;
                  }),
                )}
                {data.nodes.map((n: Row) => {
                  const pos = positions.get(n.id)!;
                  return (
                    <g
                      data-node
                      key={n.id}
                      transform={"translate(" + pos.x + "," + pos.y + ")"}
                      tabIndex={0}
                      role="button"
                      aria-label={n.title + ", " + names[n.status]}
                      onClick={() => setSelected(n.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ")
                          setSelected(n.id);
                      }}
                    >
                      <rect
                        width="190"
                        height="75"
                        rx="12"
                        className={
                          "graph-node " +
                          n.status +
                          (n.id === selected ? " selected" : "")
                        }
                      />
                      <text x="12" y="25">
                        {n.title.length > 23
                          ? n.title.slice(0, 22) + "…"
                          : n.title}
                      </text>
                      <text x="12" y="49" className="graph-node-caption">
                        {n.observations} наблюд.{" "}
                        {n.probability !== null
                          ? "· " + Math.round(n.probability * 100) + "%"
                          : ""}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
            <aside className="panel graph-details">
              {node ? (
                <>
                  <h2>{node.title}</h2>
                  <p>{node.description}</p>
                  <strong>{names[node.status]}</strong>
                  <p>
                    {node.confidence} · {node.observations} наблюдений
                  </p>
                  <p>Сложность по плану: {node.difficulty.toFixed(2)}</p>
                  <h3>Критерии</h3>
                  <ul>
                    {node.criteria.map((c: string) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                  {node.gapCandidates.length > 0 && (
                    <>
                      <h3>Что проверить в основе</h3>
                      {node.gapCandidates.map((n: Row) => (
                        <button
                          className="text-button"
                          key={n.id}
                          onClick={() => setSelected(n.id)}
                        >
                          {n.title}
                        </button>
                      ))}
                    </>
                  )}
                  <h3>Зависимости</h3>
                  {node.prerequisites.map((id: string) => (
                    <button
                      className="text-button"
                      key={id}
                      onClick={() => setSelected(id)}
                    >
                      {data.nodes.find((n: Row) => n.id === id)?.title}
                    </button>
                  ))}
                  {node.related.length > 0 && (
                    <>
                      <h3>Связанные понятия</h3>
                      {node.related.map((id: string) => (
                        <button
                          className="text-button"
                          key={id}
                          onClick={() => setSelected(id)}
                        >
                          {data.nodes.find((n: Row) => n.id === id)?.title}
                        </button>
                      ))}
                    </>
                  )}
                </>
              ) : (
                <>
                  <h2>Выберите тему</h2>
                  <p>
                    Перемещайте граф за свободную область. Откройте узел, чтобы
                    увидеть критерии и возможные пробелы в предварительных
                    знаниях.
                  </p>
                </>
              )}
            </aside>
          </div>
          {!data.validation.passed && (
            <p className="error">
              В структуре графа обнаружены ошибки. Требуется проверка программы.
            </p>
          )}
        </>
      )}
    </section>
  );
}
