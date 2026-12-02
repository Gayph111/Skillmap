"use client";
import { useEffect, useId, useRef, useState } from "react";
import {
  diagramLayout,
  diagramLines,
  type LearningDiagramData,
  type SavedDiagram,
} from "@/lib/diagram-contract";
import { RichText, api } from "./ui";
export function LearningDiagram({
  diagram,
  compact = false,
  allowExpand = true,
}: {
  diagram: LearningDiagramData;
  compact?: boolean;
  allowExpand?: boolean;
}) {
  const [selected, setSelected] = useState(diagram.nodes[0].id),
    [expanded, setExpanded] = useState(false),
    [direction, setDirection] = useState<"TB" | "LR">("TB"),
    [zoom, setZoom] = useState(1);
  const dialog = useRef<HTMLDialogElement>(null),
    canvas = useRef<HTMLDivElement>(null),
    marker = useId().replace(/:/g, ""),
    layout = diagramLayout(diagram, direction),
    node = diagram.nodes.find((n) => n.id === selected) || diagram.nodes[0];
  const [canvasWidth, setCanvasWidth] = useState(640);
  const [fitHeight, setFitHeight] = useState(480);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => {
      setCanvasWidth(element.clientWidth);
      setFitHeight(compact ? 240 : Math.min(560, window.innerHeight * 0.48));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [compact]);
  const fit = Math.min(
    canvasWidth / layout.width,
    fitHeight / layout.height,
    1.25,
  );
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
    else dialog.current?.close();
  }, [expanded]);
  return (
    <figure
      className={"learning-diagram " + (compact ? "compact" : "")}
      aria-label={diagram.title}
    >
      <figcaption>
        <small>DIDAPT · СХЕМА ПО УРОКУ</small>
        <h3>{diagram.title}</h3>
        <p>{diagram.summary}</p>
      </figcaption>
      <div className="diagram-toolbar">
        {allowExpand && (
          <button className="button quiet" onClick={() => setExpanded(true)}>
            Развернуть схему
          </button>
        )}
        {!compact && (
          <>
            <button
              className="button quiet"
              onClick={() => {
                setDirection((d) => (d === "TB" ? "LR" : "TB"));
                setZoom(1);
              }}
            >
              {direction === "TB"
                ? "Расположить горизонтально"
                : "Расположить вертикально"}
            </button>
            <button
              className="button quiet"
              aria-label="Уменьшить схему"
              onClick={() => setZoom((z) => Math.max(0.7, z - 0.2))}
            >
              −
            </button>
            <button className="button quiet" onClick={() => setZoom(1)}>
              Вписать
            </button>
            <button
              className="button quiet"
              aria-label="Увеличить схему"
              onClick={() => setZoom((z) => Math.min(2, z + 0.2))}
            >
              +
            </button>
          </>
        )}
      </div>
      <div className="diagram-canvas" ref={canvas}>
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{
            width: layout.width * fit * zoom,
            height: layout.height * fit * zoom,
            marginInline: "auto",
          }}
          aria-label={diagram.title}
          role="group"
        >
          <defs>
            <marker
              id={marker}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>
          {layout.edges.map((e, i) => (
            <g className="diagram-edge" key={i}>
              <path
                d={(e.points || [])
                  .map(
                    (p: { x: number; y: number }, j: number) =>
                      `${j ? "L" : "M"}${p.x},${p.y}`,
                  )
                  .join(" ")}
                markerEnd={`url(#${marker})`}
              />
              {e.label && (
                <g transform={`translate(${e.x || 0},${e.y || 0})`}>
                  <rect
                    x={-78}
                    y={-diagramLines(e.label, 22).length * 7.5 - 5}
                    width="156"
                    height={diagramLines(e.label, 22).length * 15 + 10}
                    rx="5"
                  />
                  <text
                    textAnchor="middle"
                    y={-(diagramLines(e.label, 22).length - 1) * 7.5 + 4}
                  >
                    {diagramLines(e.label, 22).map((line, j) => (
                      <tspan key={j} x="0" dy={j ? 15 : 0}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </g>
              )}
            </g>
          ))}
          {layout.nodes.map((n) => (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={n.label}
              aria-pressed={node.id === n.id}
              className={"diagram-node " + (node.id === n.id ? "selected" : "")}
              transform={`translate(${n.x},${n.y})`}
              onClick={() => setSelected(n.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelected(n.id);
                }
              }}
            >
              <title>{n.label}</title>
              <rect width={n.width} height={n.height} rx="13" />
              <text
                x={n.width / 2}
                y={n.height / 2 - (diagramLines(n.label).length - 1) * 9.5 + 4}
                textAnchor="middle"
              >
                {diagramLines(n.label).map((line, i) => (
                  <tspan key={i} x={n.width / 2} dy={i ? 19 : 0}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          ))}
        </svg>
      </div>
      {!compact && (
        <div className="diagram-detail" aria-live="polite">
          <strong>{node.label}</strong>
          <RichText>{node.detail}</RichText>
          {diagram.edges
            .filter((e) => e.from === node.id || e.to === node.id)
            .map((e, i) => (
              <p key={i} className="diagram-relation">
                {diagram.nodes.find((n) => n.id === e.from)?.label}
                {" → "}
                {diagram.nodes.find((n) => n.id === e.to)?.label}
                {e.label && <span>: {e.label}</span>}
              </p>
            ))}
        </div>
      )}
      <small>
        {compact
          ? "Откройте крупную схему, чтобы изучить блоки и связи."
          : "Нажмите на блок для пояснения. Подписи связей показаны полностью."}
      </small>
      {allowExpand && (
        <dialog
          ref={dialog}
          className="diagram-dialog"
          onCancel={() => setExpanded(false)}
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
        >
          <header>
            <strong>Схема урока</strong>
            <button className="button quiet" onClick={() => setExpanded(false)}>
              Закрыть
            </button>
          </header>
          {expanded && (
            <LearningDiagram diagram={diagram} allowExpand={false} />
          )}
        </dialog>
      )}
    </figure>
  );
}
export function LessonDiagrams({
  lessonId,
  courseId,
  initial = [],
}: {
  lessonId: string;
  courseId?: string;
  initial?: SavedDiagram[];
}) {
  const [diagrams, setDiagrams] = useState(initial);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => setDiagrams(initial), [lessonId, initial]);
  useEffect(() => {
    const update = (event: Event) => {
      const d = (event as CustomEvent<SavedDiagram>).detail;
      if (d?.lessonId === lessonId)
        setDiagrams((items) =>
          [d, ...items.filter((x) => x.id !== d.id)].slice(0, 6),
        );
    };
    window.addEventListener("skillmap-diagram-created", update);
    return () => window.removeEventListener("skillmap-diagram-created", update);
  }, [lessonId]);
  if (!diagrams.length) return null;
  return (
    <section id="didapt-diagrams" className="lesson-diagrams">
      <button
        className="button quiet"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const reply = await api("assistant", {
              lessonId,
              courseId,
              message:
                "Перестрой схему «" +
                diagrams[0].title +
                "» по текущему уроку. Проверь смысл и направление каждой связи.",
              requestId: crypto.randomUUID(),
            });
            const action = reply.actions?.find((a: any) => a.diagram);
            if (!action)
              throw Error(reply.content || "Не удалось пересоздать схему.");
            window.dispatchEvent(
              new CustomEvent("skillmap-diagram-created", {
                detail: action.diagram,
              }),
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Проверяем понятия и связи…" : "Пересоздать схему по уроку"}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <LearningDiagram diagram={diagrams[0]} />
      {diagrams.length > 1 && (
        <details>
          <summary>Предыдущие схемы · {diagrams.length - 1}</summary>
          {diagrams.slice(1).map((d) => (
            <LearningDiagram key={d.id} diagram={d} />
          ))}
        </details>
      )}
    </section>
  );
}
