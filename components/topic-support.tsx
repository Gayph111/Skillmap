"use client";
import { useState } from "react";
import { topicCatalog, topicSupport } from "@/lib/topic-support";
export function TopicSupport({
  goal,
  onSelect,
}: {
  goal: string;
  onSelect: (topic: string) => void;
}) {
  const [search, setSearch] = useState(""),
    [page, setPage] = useState(0);
  const support = topicSupport(goal),
    filtered = topicCatalog.filter((t) =>
      (t.title + " " + t.family + " " + t.aliases.join(" "))
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  return (
    <div className="topic-support">
      {goal.trim().length >= 3 && (
        <div role="status" className={"topic-status " + support.status}>
          <strong>
            {support.status === "supported"
              ? "✓ "
              : support.status === "unsupported"
                ? "! "
                : "◇ "}
            {support.label}
          </strong>
          <p>{support.description}</p>
          {support.matches.length > 0 && (
            <small>
              Совпадение: {support.matches.map((t) => t.title).join(", ")}
            </small>
          )}
        </div>
      )}
      <details>
        <summary>Посмотреть каталог · {topicCatalog.length} тем</summary>
        <label>
          Найти тему
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Например, проценты или Python"
          />
        </label>
        <div className="topic-list">
          {filtered.slice(page * 20, (page + 1) * 20).map((t) => (
            <button
              type="button"
              className="pill"
              key={t.id}
              onClick={() => onSelect(t.title)}
            >
              {t.title}
              <small>{t.family}</small>
            </button>
          ))}
        </div>
        <p className="muted">
          Найдено: {filtered.length}. Каталог описывает темы и форматы
          упражнений, а не гарантирует результат обучения.
        </p>
        <div className="wizard-actions">
          <button
            type="button"
            className="button quiet"
            disabled={!page}
            onClick={() => setPage((p) => p - 1)}
          >
            Назад
          </button>
          <button
            type="button"
            className="button quiet"
            disabled={(page + 1) * 20 >= filtered.length}
            onClick={() => setPage((p) => p + 1)}
          >
            Ещё темы
          </button>
        </div>
      </details>
    </div>
  );
}
