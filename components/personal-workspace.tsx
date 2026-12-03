"use client";
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { Play, Square, Trash2, X, Code2, RotateCcw } from "lucide-react";
import { api } from "./ui";
import type { Row } from "@/lib/types";
import { notifyPersonalChange } from "./personal-runtime";

function usePrivateSave(component: Row) {
  const [status, setStatus] = useState("Сохранено в аккаунте"),
    [error, setError] = useState("");
  const revision = useRef(component.revision),
    pending = useRef<Row | null>(null),
    saving = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    alive = useRef(true);
  const inFlight = useRef<Promise<void> | null>(null);
  const flush = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    if (inFlight.current) {
      await inFlight.current;
      return;
    }
    const work = async () => {
      saving.current = true;
      try {
        while (pending.current) {
          const state = pending.current;
          pending.current = null;
          try {
            const result = await api("personal-components", {
              action: "save",
              id: component.id,
              revision: revision.current,
              state,
            });
            revision.current = result.revision;
          } catch (e) {
            if (!pending.current) pending.current = state;
            throw e;
          }
        }
        if (alive.current) {
          setStatus("Сохранено в аккаунте");
          setError("");
        }
      } catch (e) {
        if (alive.current) {
          setStatus("Не сохранено");
          setError((e as Error).message);
        }
        throw e;
      } finally {
        saving.current = false;
      }
    };
    inFlight.current = work();
    try {
      await inFlight.current;
    } finally {
      inFlight.current = null;
    }
  }, [component.id]);
  const save = useCallback(
    (state: Row) => {
      pending.current = state;
      setStatus("Сохраняем…");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush().catch(() => {}), 700);
    },
    [flush],
  );
  useEffect(() => {
    alive.current = true;
    const saveNow = () => {
      void flush().catch(() => {});
    };
    window.addEventListener("pagehide", saveNow);
    return () => {
      alive.current = false;
      window.removeEventListener("pagehide", saveNow);
      if (timer.current) clearTimeout(timer.current);
      saveNow();
    };
  }, [flush]);
  return { save, flush, revision, status, error };
}
function TypeScriptPlayground({
  component,
  save,
}: {
  component: Row;
  save: (s: Row) => void;
}) {
  const [code, setCode] = useState(
      component.state.code ?? component.config.initialCode,
    ),
    [output, setOutput] = useState<Row[]>([]),
    [diagnostics, setDiagnostics] = useState<Row[]>([]),
    [running, setRunning] = useState(false),
    [runtime, setRuntime] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null),
    runId = useRef(0);
  useEffect(() => {
    let cancelled = false;
    api(`personal-components/${component.id}/render`)
      .then((r) => {
        if (!cancelled) setRuntime(r);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [component.id]);
  useEffect(() => {
    if (!runtime) return;
    const listener = (e: MessageEvent) => {
      if (
        e.source !== frame.current?.contentWindow ||
        e.data?.token !== runtime.token ||
        e.data?.type !== "didapt-playground"
      )
        return;
      if (e.data.kind === "ready") setReady(true);
      if (e.data.kind === "output" && typeof e.data.text === "string")
        setOutput((lines) =>
          lines.length < 150
            ? [
                ...lines,
                { text: e.data.text.slice(0, 4000), level: e.data.level },
              ]
            : lines,
        );
      if (e.data.kind === "done") setRunning(false);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [runtime]);
  async function run() {
    if (!ready || running) return;
    const id = ++runId.current;
    setRunning(true);
    setOutput([]);
    setDiagnostics([]);
    setError("");
    try {
      const result = await api(`personal-components/${component.id}/compile`, {
        code,
      });
      if (id !== runId.current) return;
      setDiagnostics(result.diagnostics);
      frame.current?.contentWindow?.postMessage(
        { action: "run", token: runtime!.token, code: result.javascript },
        "*",
      );
    } catch (e) {
      setError((e as Error).message);
      setRunning(false);
    }
  }
  function stop() {
    runId.current++;
    frame.current?.contentWindow?.postMessage(
      { action: "stop", token: runtime?.token },
      "*",
    );
    setRunning(false);
  }
  return (
    <div className="typescript-playground">
      <label htmlFor={`code-${component.id}`} className="sr-only">
        Код TypeScript
      </label>
      <textarea
        id={`code-${component.id}`}
        aria-label="Код TypeScript"
        spellCheck={false}
        value={code}
        maxLength={20000}
        onChange={(e) => {
          setCode(e.target.value);
          save({ code: e.target.value });
        }}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            e.preventDefault();
            const start = e.currentTarget.selectionStart,
              end = e.currentTarget.selectionEnd;
            const next = code.slice(0, start) + "  " + code.slice(end);
            setCode(next);
            save({ code: next });
            const el = e.currentTarget;
            requestAnimationFrame(() => {
              el.selectionStart = el.selectionEnd = start + 2;
            });
          }
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            void run();
          }
        }}
      />
      <div className="playground-toolbar">
        <button
          className="button forest"
          disabled={!ready || running}
          onClick={() => void run()}
        >
          <Play size={15} />
          Запустить
        </button>
        {running && (
          <button className="button quiet" onClick={stop}>
            <Square size={14} />
            Стоп
          </button>
        )}
        <button
          className="button quiet"
          onClick={() => {
            stop();
            setCode("");
            save({ code: "" });
            setOutput([]);
            setDiagnostics([]);
          }}
        >
          <Trash2 size={14} />
          Очистить
        </button>
      </div>
      <small>
        TypeScript → JavaScript · Ctrl+Enter. Браузерный код, без npm-модулей.
        Один запуск — до 3 секунд.
      </small>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      <section className="playground-diagnostics" aria-label="Проверка типов">
        <strong>Проверка типов</strong>
        {running && !diagnostics.length ? (
          <p role="status">Проверяем и запускаем…</p>
        ) : diagnostics.length ? (
          diagnostics.map((d, i) => (
            <p key={i} className="type-error">
              {d.line ? `Строка ${d.line}:${d.column} · ` : ""}TS{d.code}:{" "}
              {d.message}
            </p>
          ))
        ) : (
          <p>
            {output.length
              ? "Ошибок типов не найдено."
              : "Результат появится после запуска."}
          </p>
        )}
      </section>
      <section className="playground-output" aria-label="Вывод console.log">
        <strong>Вывод программы</strong>
        <pre aria-live="polite">
          {output.length
            ? output.map((line, i) => (
                <span className={line.level} key={i}>
                  {line.text + "\n"}
                </span>
              ))
            : "Пока пусто"}
        </pre>
      </section>
      {runtime && (
        <iframe
          ref={frame}
          title="Изолированное выполнение TypeScript"
          sandbox="allow-scripts"
          srcDoc={runtime.html}
          className="playground-sandbox"
        />
      )}
    </div>
  );
}
function GeneratedComponent({
  component,
  save,
}: {
  component: Row;
  save: (s: Row) => void;
}) {
  const [runtime, setRuntime] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [height, setHeight] = useState(360);
  const frame = useRef<HTMLIFrameElement>(null),
    last = useRef(JSON.stringify(component.state));
  useEffect(() => {
    let cancelled = false;
    api(`personal-components/${component.id}/render`)
      .then((r) => {
        if (!cancelled) setRuntime(r);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [component.id]);
  useEffect(() => {
    if (!runtime) return;
    const listener = (e: MessageEvent) => {
      if (
        e.source !== frame.current?.contentWindow ||
        e.data?.type !== "didapt-component-state" ||
        e.data?.token !== runtime.token ||
        e.data?.id !== component.id
      )
        return;
      const state = e.data.state;
      if (!state || Array.isArray(state) || typeof state !== "object") return;
      const serialized = JSON.stringify(state);
      if (serialized.length > 32000) return;
      if (serialized !== last.current) {
        last.current = serialized;
        save(state);
      }
      if (Number.isFinite(e.data.height))
        setHeight(Math.max(220, Math.min(900, e.data.height)));
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [component.id, runtime, save]);
  return (
    <>
      {component.config.instructions && (
        <p className="personal-instructions">{component.config.instructions}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {runtime && (
        <iframe
          ref={frame}
          title={component.title}
          sandbox="allow-scripts"
          srcDoc={runtime.html}
          style={{ height }}
        />
      )}
    </>
  );
}
function PersonalComponent({
  component,
  onChange,
}: {
  component: Row;
  onChange: () => void;
}) {
  const saver = usePrivateSave(component),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function configure(patch: Row) {
    setBusy(true);
    setError("");
    try {
      await saver.flush();
      await api("personal-components", {
        id: component.id,
        revision: saver.revision.current,
        ...patch,
      });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="personal-component" aria-label={component.title}>
      <header>
        <h2>
          <Code2 size={16} />
          {component.title}
        </h2>
        <button
          aria-label={`Скрыть ${component.title}`}
          title="Скрыть инструмент"
          disabled={busy}
          onClick={() => void configure({ action: "configure", active: false })}
        >
          <X size={17} />
        </button>
      </header>
      <div className="personal-component-body">
        {component.kind === "typescript" ? (
          <TypeScriptPlayground component={component} save={saver.save} />
        ) : (
          <GeneratedComponent component={component} save={saver.save} />
        )}
      </div>
      <footer>
        <span role="status">{saver.status}</span>
        <select
          aria-label={`Расположение ${component.title}`}
          value={component.placement}
          disabled={busy}
          onChange={(e) =>
            void configure({ action: "configure", placement: e.target.value })
          }
        >
          <option value="left">Слева</option>
          <option value="right">Справа</option>
          <option value="inline">Под контентом</option>
          <option value="dashboard">На главной</option>
        </select>
        {component.canRollback && (
          <button
            title="Вернуть предыдущую версию инструмента"
            aria-label="Вернуть версию инструмента"
            onClick={() => void configure({ action: "rollback" })}
          >
            <RotateCcw size={15} />
          </button>
        )}
      </footer>
      {(saver.error || error) && (
        <p role="alert" className="error-message">
          {saver.error || error}
        </p>
      )}
    </section>
  );
}
export function PersonalWorkspace({
  children,
  courseId,
  route,
}: {
  children: ReactNode;
  courseId?: string;
  route: string;
}) {
  const [items, setItems] = useState<Row[]>([]),
    [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      setItems(
        await api(
          "personal-components" +
            (courseId ? "?course=" + encodeURIComponent(courseId) : ""),
        ),
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [courseId]);
  useEffect(() => {
    setItems([]);
    void refresh();
    const listener = () => void refresh();
    window.addEventListener("skillmap-ui-updated", listener);
    return () => window.removeEventListener("skillmap-ui-updated", listener);
  }, [refresh]);
  const active = items.filter(
    (c) => c.active && (c.placement !== "dashboard" || route === "dashboard"),
  );
  const render = (placement: string) =>
    active
      .filter((c) => c.placement === placement)
      .map((c) => (
        <PersonalComponent
          key={c.id + ":" + c.configVersion}
          component={c}
          onChange={() => {
            void refresh();
            notifyPersonalChange();
          }}
        />
      ));
  const left = active.some((c) => c.placement === "left"),
    right = active.some((c) => c.placement === "right");
  return (
    <>
      <div
        className={`personal-workspace${left ? " has-left" : ""}${right ? " has-right" : ""}`}
      >
        {left && (
          <aside
            className="personal-shelf left"
            aria-label="Личные инструменты слева"
          >
            {render("left")}
          </aside>
        )}
        <div className="personal-main-content">
          {children}
          <div className="personal-inline-tools">
            {render("inline")}
            {render("dashboard")}
          </div>
        </div>
        {right && (
          <aside
            className="personal-shelf right"
            aria-label="Личные инструменты справа"
          >
            {render("right")}
          </aside>
        )}
      </div>
      {items.some((c) => !c.active) && (
        <details className="hidden-personal-tools">
          <summary>
            Скрытые инструменты ({items.filter((c) => !c.active).length})
          </summary>
          {items
            .filter((c) => !c.active)
            .map((c) => (
              <button
                className="button quiet"
                key={c.id}
                onClick={() =>
                  void api("personal-components", {
                    action: "configure",
                    id: c.id,
                    revision: c.revision,
                    active: true,
                  })
                    .then(refresh)
                    .catch((e) => setError(e.message))
                }
              >
                Вернуть {c.title}
              </button>
            ))}
        </details>
      )}
      {error && (
        <p className="error-message" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
