"use client";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { api, RichText } from "./ui";
import type { Row } from "@/lib/types";
const GlossaryContext = createContext<{
  concepts: Row[];
  open: (c: Row) => void;
} | null>(null);
const names: Record<string, string> = {
  NOT_INTRODUCED: "Ещё не объяснялось",
  INTRODUCED: "Представлено",
  EXPLAINED: "Объяснение доступно",
  PRACTICED: "Есть практика",
  ASSESSED: "Есть проверка",
  MASTERED: "Есть достаточные результаты",
  NEEDS_REVIEW: "Нужно повторить",
};
export function TermText({ children }: { children: ReactNode }) {
  const context = useContext(GlossaryContext);
  if (!context?.concepts.length) return children;
  const aliases = new Map<string, Row>();
  for (const c of context.concepts)
    for (const alias of [c.title, ...c.aliases])
      if (alias.length >= 3) aliases.set(alias.toLowerCase(), c);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    "(?<![\\p{L}\\p{N}_])(" +
      [...aliases.keys()]
        .sort((a, b) => b.length - a.length)
        .map(escape)
        .join("|") +
      ")(?![\\p{L}\\p{N}_])",
    "giu",
  );
  function render(value: ReactNode): ReactNode {
    return Children.map(value, (node) => {
      if (typeof node === "string")
        return node.split(pattern).map((part, i) => {
          const concept = aliases.get(part.toLowerCase());
          return concept ? (
            <button
              type="button"
              className="concept-term"
              key={i}
              onClick={() => context!.open(concept)}
              aria-label={`Объяснить понятие: ${part}`}
            >
              {part}
            </button>
          ) : (
            part
          );
        });
      if (
        isValidElement<{ children?: ReactNode }>(node) &&
        !["a", "button", "code", "pre"].includes(String(node.type))
      )
        return cloneElement(
          node as ReactElement<{ children?: ReactNode }>,
          {},
          render(node.props.children),
        );
      return node;
    });
  }
  return render(children);
}
export function CourseGlossary({
  courseId,
  lessonId,
  onHelp,
  children,
}: {
  courseId: string;
  lessonId: string;
  onHelp: (prompt: string) => void;
  children: ReactNode;
}) {
  const [concepts, setConcepts] = useState<Row[]>([]),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState<Row | null>(null),
    [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      api("learning-consistency?course=" + encodeURIComponent(courseId))
        .then((r) => {
          if (!cancelled) setConcepts(r.concepts);
        })
        .catch((e) => {
          if (!cancelled) setError(e.message);
        });
    void refresh();
    window.addEventListener("skillmap-knowledge-updated", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("skillmap-knowledge-updated", refresh);
    };
  }, [courseId, lessonId]);
  useEffect(() => {
    if (selected) dialog.current?.showModal();
    else dialog.current?.close();
  }, [selected]);
  function open(c: Row) {
    setSelected(c);
    api("learning-consistency", {
      action: "explain",
      courseId,
      lessonId,
      conceptId: c.id,
    })
      .then((r) => {
        setConcepts((items) =>
          items.map((item) =>
            item.id === c.id ? { ...item, state: r.state } : item,
          ),
        );
        setSelected((previous) =>
          previous?.id === c.id ? { ...previous, state: r.state } : previous,
        );
      })
      .catch((e) => setError(e.message));
  }
  return (
    <GlossaryContext.Provider value={{ concepts, open }}>
      <details className="course-glossary">
        <summary>Словарь курса · {concepts.length} понятий</summary>
        <label>
          Найти термин
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Название, сокращение или формула"
          />
        </label>
        <div className="glossary-list">
          {concepts
            .filter((c) =>
              [c.title, ...c.aliases]
                .join(" ")
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((c) => (
              <button type="button" key={c.id} onClick={() => open(c)}>
                <strong>{c.title}</strong>
                <small>{names[c.state] || c.state}</small>
              </button>
            ))}
        </div>
        {!concepts.length && (
          <p>Словарь появится после подготовки понятий курса.</p>
        )}
      </details>
      {children}
      <dialog
        ref={dialog}
        className="concept-dialog"
        onCancel={() => setSelected(null)}
      >
        {selected && (
          <>
            <header>
              <h2>{selected.title}</h2>
              <button
                className="button quiet"
                onClick={() => setSelected(null)}
              >
                Закрыть
              </button>
            </header>
            <RichText>{selected.definition}</RichText>
            {selected.simpleExplanation !== selected.definition && <RichText>{selected.simpleExplanation}</RichText>}
            {selected.example ? (
              <section className="concept-example">
                <strong>Разобранный пример</strong>
                <RichText>{selected.example}</RichText>
              </section>
            ) : <p className="muted">Пример появится после подготовки урока по этой теме.</p>}
            <p>{names[selected.state]}</p>
            <small>Открытие объяснения не означает освоение понятия.</small>
            <div className="personal-actions">
              {selected.related
                .map((id: string) => concepts.find((c) => c.id === id))
                .filter(Boolean)
                .map((c: Row) => (
                  <button
                    className="button quiet"
                    key={c.id}
                    onClick={() => open(c)}
                  >
                    {c.title}
                  </button>
                ))}
            </div>
            <a href={`/course/${courseId}?lesson=${selected.firstLessonId}`}>
              Урок первого объяснения
            </a>
            <div className="personal-actions">
              <button
                className="button forest"
                onClick={async () => {
                  try {
                    const r = await api("learning-consistency", {
                      action: "confused",
                      courseId,
                      lessonId,
                      conceptId: selected.id,
                    });
                    setSelected(null);
                    onHelp(r.prompt);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Пока непонятно — помочь разобраться
              </button>
              <button
                className="button quiet"
                onClick={() => setSelected(null)}
              >
                Вернуться к уроку
              </button>
            </div>
          </>
        )}
      </dialog>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </GlossaryContext.Provider>
  );
}
export function PrerequisiteGate({
  exerciseId,
  lessonId,
  micro,
  children,
  render,
}: {
  exerciseId?: string;
  lessonId?: string;
  micro?: string;
  children?: ReactNode;
  render?: (gate: Row) => ReactNode;
}) {
  const [gate, setGate] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setGate(null);
    api(
      "learning-consistency?" +
        (exerciseId
          ? "exercise=" + encodeURIComponent(exerciseId)
          : new URLSearchParams({
              lesson: lessonId || "",
              micro: micro || "",
            }).toString()),
    )
      .then((r) => {
        if (!cancelled) setGate(r);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [exerciseId, lessonId, micro, revision]);
  if (error)
    return (
      <section className="knowledge-bridge">
        <p role="alert">{error}</p>
        <button
          className="button quiet"
          onClick={() => {
            setError("");
            setRevision((v) => v + 1);
          }}
        >
          Повторить подготовку
        </button>
      </section>
    );
  if (!gate)
    return <p role="status">Проверяем, что для задания всё объяснено…</p>;
  if (!gate.ready)
    return (
      <section className="knowledge-bridge">
        <h3>Перед заданием — короткое объяснение</h3>
        <p>
          Эти понятия понадобятся в решении. Разберите пример, затем вернёмся к
          заданию.
        </p>
        {gate.bridges.map((b: Row) => (
          <section key={b.id}>
            <h4>{b.body.title}</h4>
            <RichText>{b.body.explanation}</RichText>
            <div className="concept-example">
              <RichText>{b.body.example}</RichText>
            </div>
          </section>
        ))}
        <button
          className="button forest"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              for (const b of gate.bridges)
                await api("learning-consistency", {
                  action: "ack",
                  bridgeId: b.id,
                });
              window.dispatchEvent(new Event("skillmap-knowledge-updated"));
              setRevision((v) => v + 1);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Возвращаемся…" : "Разобрал пример — перейти к заданию"}
        </button>
      </section>
    );
  return (
    <>
      {gate.guidance && <p className="knowledge-bridge">{gate.guidance}</p>}
      {render ? render(gate) : children}
    </>
  );
}
