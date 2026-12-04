"use client";
import { useState, useEffect, useRef } from "react";
import {
  Network,
  Check,
  Lock,
  Play,
  Plus,
  Minus,
  Maximize2,
  RotateCcw,
  Sparkles,
  Code2,
  Gamepad2,
  Box,
  Languages,
  Sigma,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { Skill, Course, Row } from "@/lib/types";
import { ru } from "@/lib/ru";
import { TermText } from "./course-glossary";
export class RequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}
export async function api(
  path: string,
  body?: any,
  onProgress?: (message: string) => void,
) {
  // 425 is emitted only after a checked registry part is persisted. Reads resume it safely.
  for (let part = 0; part < 100; part++) {
    const r = await fetch("/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      keepalive: path === "personal-components" && body?.action === "save",
      cache: "no-store",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch((error: unknown) => {
      if (r.status === 504)
        throw new RequestError("Сервер не успел ответить. Сохранённая работа доступна.", 504);
      throw error;
    });
    if (r.status === 425 && body === undefined) {
      onProgress?.(data.error);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    if (!r.ok) throw new RequestError(data.error || "Не удалось выполнить запрос.", r.status);
    return data;
  }
  throw Error(
    "Словарь сохранён частично. Откройте урок ещё раз, чтобы продолжить подготовку.",
  );
}
let workspaceRequest: Promise<Row> | null = null;
export function openWorkspace(): Promise<Row> {
  // React's mount replay and simultaneous refreshes share one session creation.
  if (!workspaceRequest)
    workspaceRequest = api("workspace", {}).finally(() => {
      workspaceRequest = null;
    });
  return workspaceRequest;
}
export function RichText({ children }: { children: string }) {
  return (
    <div className="rich-text">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          p: ({ children }) => (
            <p>
              <TermText>{children}</TermText>
            </p>
          ),
          li: ({ children }) => (
            <li>
              <TermText>{children}</TermText>
            </li>
          ),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          img: ({ alt }) => (
            <span className="pill">Иллюстрация: {alt || "иллюстрация"}</span>
          ),
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}
export function CourseIcon({
  name,
  size = 20,
}: {
  name: string;
  size?: number;
}) {
  const Icon =
    name === "game"
      ? Gamepad2
      : name === "box"
        ? Box
        : name === "math"
          ? Sigma
          : name === "language"
            ? Languages
            : Code2;
  return <Icon size={size} />;
}
export function Meter({ value, label }: { value: number; label?: string }) {
  return (
    <div className="meter-wrap">
      {label && (
        <div className="meter-label">
          <span>{label}</span>
          <strong>{Math.round(value)}%</strong>
        </div>
      )}
      <div
        className="meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={label || "Прогресс"}
      >
        <i style={{ width: Math.max(0, Math.min(100, value)) + "%" }} />
      </div>
    </div>
  );
}
export function SkillMap({
  course,
  onOpen,
  compact = false,
}: {
  course: Course;
  onOpen: (s: Skill) => void;
  compact?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [selected, setSelected] = useState<Skill | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    ox: number;
    oy: number;
    moving: boolean;
  } | null>(null);
  const points = course.skills.map((s, i) => {
    const cols = 5,
      row = Math.floor(i / cols),
      col = i % cols;
    return {
      x: 110 + (row % 2 ? 4 - col : col) * 200,
      y: row * 185 + 115 + (col % 2 ? 30 : 0),
    };
  });
  const height = Math.max(
    compact ? 340 : 420,
    Math.ceil(course.skills.length / 5) * 185 + 70,
  );
  function click(s: Skill) {
    if (drag.current?.moving) return;
    setSelected(s);
  }
  return (
    <div className={"skill-map " + (compact ? "compact" : "")}>
      <div className="map-toolbar">
        <span>
          <Network size={14} /> {course.skills.length} тем в программе
        </span>
        <div>
          <button
            className="icon-button"
            aria-label="Уменьшить"
            onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
          >
            <Minus size={15} />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            className="icon-button"
            aria-label="Увеличить"
            onClick={() => setZoom((z) => Math.min(2, z + 0.15))}
          >
            <Plus size={15} />
          </button>
          <button
            className="icon-button"
            aria-label="Сбросить масштаб"
            onClick={() => {
              setZoom(1);
              setOffset({ x: 0, y: 0 });
            }}
          >
            <Maximize2 size={15} />
          </button>
        </div>
      </div>
      <div
        className="map-viewport"
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[data-node]")) return;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            ox: offset.x,
            oy: offset.y,
            moving: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current || !e.buttons) return;
          const dx = e.clientX - drag.current.x,
            dy = e.clientY - drag.current.y;
          drag.current.moving = Math.abs(dx) + Math.abs(dy) > 5;
          setOffset({ x: drag.current.ox + dx, y: drag.current.oy + dy });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <svg
          className="map-svg"
          viewBox={`0 0 1040 ${height}`}
          style={{
            transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom})`,
          }}
          aria-label={`Learning map for ${course.title}`}
        >
          <defs>
            <marker
              id="end"
              markerWidth="6"
              markerHeight="6"
              refX="5"
              refY="3"
              orient="auto"
            >
              <path d="M0 0L6 3L0 6" fill="var(--border)" />
            </marker>
          </defs>
          {course.skills.flatMap((s, i) =>
            s.dependencies.map((dep) => {
              const j = course.skills.findIndex((k) => k.id === dep);
              if (j < 0) return null;
              const a = points[j],
                b = points[i];
              return (
                <path
                  key={s.id + dep}
                  d={`M ${a.x} ${a.y} C ${a.x + (b.x - a.x) / 2} ${a.y}, ${a.x + (b.x - a.x) / 2} ${b.y}, ${b.x} ${b.y}`}
                  className={
                    "map-edge " + (s.status !== "Locked" ? "unlocked" : "")
                  }
                />
              );
            }),
          )}
          {course.skills.map((s, i) => {
            const p = points[i],
              active = ["Available", "Learning"].includes(s.status),
              done = ["Mastered", "Practice", "Needs Review"].includes(
                s.status,
              );
            const words = s.title.split(" ");
            const lines =
              words.length > 3
                ? [
                    words.slice(0, Math.ceil(words.length / 2)).join(" "),
                    words.slice(Math.ceil(words.length / 2)).join(" "),
                  ]
                : [s.title];
            return (
              <g
                key={s.id}
                data-node="true"
                className={
                  "map-node " +
                  s.status.toLowerCase().replace(/ /g, "-") +
                  (selected?.id === s.id ? " selected" : "")
                }
                role="button"
                tabIndex={0}
                aria-label={`${s.title}: ${ru(s.status)}, освоение ${s.mastery}%`}
                onClick={() => click(s)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    click(s);
                  }
                }}
                style={{ transform: `translate(${p.x}px,${p.y}px)` }}
              >
                <circle className="node-halo" r={active ? 36 : 29} />
                <circle className="node-body" r={s.importance > 1 ? 25 : 22} />
                {done ? (
                  <Check x={-10} y={-10} size={20} />
                ) : active ? (
                  <Play x={-8} y={-9} size={18} />
                ) : (
                  <Lock x={-8} y={-9} size={17} />
                )}
                <text y="53" textAnchor="middle" className="node-title">
                  {lines.map((l, j) => (
                    <tspan key={j} x="0" dy={j ? 18 : 0}>
                      {l}
                    </tspan>
                  ))}
                </text>
                <text
                  y={lines.length > 1 ? 93 : 77}
                  textAnchor="middle"
                  className="node-status"
                >
                  {s.status === "Available"
                    ? "Следующий шаг"
                    : s.status === "Locked"
                      ? `${i + 1 < 10 ? "0" : ""}${i + 1} · Откроется позже`
                      : `${s.mastery}% освоено`}
                </text>
                {active && (
                  <text y="-48" textAnchor="middle" className="node-next">
                    НАЧНИТЕ ЗДЕСЬ
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="map-footer">
        <span>
          <span className="legend-dot mastered" /> Есть практика
        </span>
        <span>
          <span className="legend-dot available" /> Можно начать
        </span>
        <span>
          <span className="legend-dot locked" /> Откроется позже
        </span>
        <span className="map-note">Перемещайте карту · выберите тему</span>
      </div>
      {selected && (
        <div className="node-detail">
          <button
            className="close-button"
            aria-label="Закрыть сведения о теме"
            onClick={() => setSelected(null)}
          >
            ×
          </button>
          <span className="pill">{ru(selected.status)}</span>
          <h3>{selected.title}</h3>
          <p className="muted">{selected.description}</p>
          <Meter value={selected.mastery} label="Освоение" />
          <small className="muted">
            Сначала изучите:{" "}
            {selected.dependencies
              .map((d) => course.skills.find((s) => s.id === d)?.title)
              .join(", ") || "Можно начинать с нуля"}
          </small>
          <button
            className="button forest"
            disabled={selected.status === "Locked"}
            onClick={() => onOpen(selected)}
          >
            {selected.status === "Locked"
              ? "Сначала завершите предыдущую тему"
              : doneLabel(selected.status)}
          </button>
        </div>
      )}
    </div>
  );
}
const doneLabel = (status: string) =>
  ["Mastered", "Practice", "Needs Review"].includes(status)
    ? "Повторить тему"
    : "Открыть урок";
export function Sandbox({
  id,
  config,
  onError,
}: {
  id: string;
  config?: Row;
  onError?: () => void;
}) {
  const [status, setStatus] = useState("loading");
  const [activeId, setActiveId] = useState(id);
  const [activeConfig, setActiveConfig] = useState(config);
  const repaired = useRef(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    setStatus("loading");
    const timer = setTimeout(() => {
      setStatus((s) => {
        if (s === "loading") {
          recover();
          return "timeout";
        }
        return s;
      });
    }, 8000);
    function message(e: MessageEvent) {
      if (
        e.source !== frame.current?.contentWindow ||
        e.data?.source !== "skillmap-sandbox"
      )
        return;
      if (e.data.type === "ready") {
        setStatus("ready");
        api(`components/${activeId}/render-status`, { status: "ready" }).catch(
          () => {},
        );
      } else if (e.data.type === "error") {
        setStatus("error");
        api(`components/${activeId}/render-status`, { status: "error" }).catch(
          () => {},
        );
        onError?.();
        recover();
      }
    }
    async function recover() {
      if (repaired.current) return;
      repaired.current = true;
      try {
        const r = await api("components/" + activeId + "/repair", {});
        setActiveId(r.id);
        setActiveConfig(r.config);
        setStatus("loading");
      } catch {
        setStatus("error");
      }
    }
    window.addEventListener("message", message);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", message);
    };
  }, [activeId]);
  return (
    <div className="sandbox">
      <iframe
        ref={frame}
        key={activeId}
        src={`/api/components/${activeId}/preview`}
        title={activeConfig?.title || "Интерактивное упражнение"}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
      />
      {status === "loading" && (
        <div className="sandbox-status">
          <span className="spinner" /> Загружаем упражнение…
        </div>
      )}
      {["timeout", "error"].includes(status) && (
        <div className="error">
          Не удалось загрузить упражнение.{" "}
          <button
            className="button quiet"
            onClick={() => {
              setStatus("loading");
              if (frame.current)
                frame.current.src = `/api/components/${activeId}/preview?retry=${Date.now()}`;
            }}
          >
            Попробовать снова
          </button>
        </div>
      )}
      <div className="sandbox-foot">
        <span>Учебное упражнение</span>
        <span>
          {ru(activeConfig?.type || "")} ·{" "}
          {status === "ready" ? "Готово" : "Загрузка"}
        </span>
      </div>
    </div>
  );
}
