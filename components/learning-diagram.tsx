"use client";
import { useEffect, useId, useState } from "react";
import {
  diagramLayout,
  type LearningDiagramData,
  type SavedDiagram,
} from "@/lib/diagram-contract";
import { RichText } from "./ui";
function lines(text: string) {
  const words = text
      .split(/\s+/)
      .flatMap((word) => word.match(/.{1,23}/gu) || []),
    out: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).length > 23 && current) {
      out.push(current);
      current = word;
    } else current += (current ? " " : "") + word;
  }
  if (current) out.push(current);
  return out
    .slice(0, 3)
    .map((s, i) => (i === 2 && out.length > 3 ? s.slice(0, 21) + "…" : s));
}
export function LearningDiagram({
  diagram,
  compact = false,
}: {
  diagram: LearningDiagramData;
  compact?: boolean;
}) {
  const [selected, setSelected] = useState(diagram.nodes[0].id),
    marker = useId().replace(/:/g, ""),
    layout = diagramLayout(diagram),
    node = diagram.nodes.find((n) => n.id === selected) || diagram.nodes[0];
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
      <div className="diagram-canvas">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{
            minWidth: compact
              ? Math.min(layout.width, 480)
              : Math.min(layout.width, 640),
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
          {diagram.edges.map((edge, i) => {
            const a = layout.nodes.find((n) => n.id === edge.from)!,
              b = layout.nodes.find((n) => n.id === edge.to)!,
              x1 = a.x + 210,
              y1 = a.y + 42,
              x2 = b.x,
              y2 = b.y + 42;
            return (
              <g className="diagram-edge" key={i}>
                <path
                  d={`M${x1} ${y1} C${x1 + 50} ${y1},${x2 - 50} ${y2},${x2 - 7} ${y2}`}
                  markerEnd={`url(#${marker})`}
                />
                {edge.label && (
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 10}
                    textAnchor="middle"
                  >
                    <title>{edge.label}</title>
                    {edge.label.length > 19
                      ? edge.label.slice(0, 18) + "…"
                      : edge.label}
                  </text>
                )}
              </g>
            );
          })}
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
              <rect width="210" height="84" rx="13" />
              <text
                x="105"
                y={42 - (lines(n.label).length - 1) * 9}
                textAnchor="middle"
              >
                {lines(n.label).map((line, i) => (
                  <tspan key={i} x="105" dy={i ? 18 : 0}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <div className="diagram-detail" aria-live="polite">
        <strong>{node.label}</strong>
        <RichText>{node.detail}</RichText>
        {diagram.edges
          .filter((edge) => edge.from === node.id || edge.to === node.id)
          .map((edge, i) => (
            <p key={i} className="diagram-relation">
              {diagram.nodes.find((n) => n.id === edge.from)?.label}
              {" → "}
              {diagram.nodes.find((n) => n.id === edge.to)?.label}
              {edge.label && <span>: {edge.label}</span>}
            </p>
          ))}
      </div>
      <small>
        Нажмите на блок, чтобы раскрыть пояснение. Схема основана на материале
        текущего урока.
      </small>
    </figure>
  );
}
export function LessonDiagrams({
  lessonId,
  initial = [],
}: {
  lessonId: string;
  initial?: SavedDiagram[];
}) {
  const [diagrams, setDiagrams] = useState(initial);
  useEffect(() => {
    setDiagrams(initial);
  }, [lessonId, initial]);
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
