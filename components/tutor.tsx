"use client";
import { LearningDiagram } from "./learning-diagram";
import { ArtifactFrame } from "./artifact-frame";
import { useState, useEffect, useRef } from "react";
import { Sparkles, Send, MessageCircle, Plus } from "lucide-react";
import { api, RichText } from "./ui";
import type { Row } from "@/lib/types";
import type { LessonEdition } from "@/lib/lesson-edition-contract";
import { notifyPersonalChange } from "./personal-runtime";
export function Tutor({
  courseId,
  lessonId,
  full = false,
  hideLegacy = false,
  externalPrompt,
  onConsumed,
  onPractice,
  onLessonEdited,
  onOpenLessonEdition,
}: {
  courseId?: string;
  lessonId?: string;
  full?: boolean;
  hideLegacy?: boolean;
  externalPrompt?: string;
  onConsumed?: () => void;
  onPractice?: () => void;
  onLessonEdited?: (edition: LessonEdition) => void;
  onOpenLessonEdition?: () => void;
}) {
  const [messages, setMessages] = useState<Row[]>([]),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [busyLabel, setBusyLabel] = useState("Готовим объяснение…"),
    [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const requestId = useRef<string | null>(null);
  const requestMessage = useRef("");
  const [showLegacy, setShowLegacy] = useState(false);
  const shown = messages.filter((m) => !hideLegacy || showLegacy || !m.legacy);
  useEffect(() => {
    let cancelled = false;
    setMessages([]);
    api(
      "assistant" + (courseId ? "?course=" + encodeURIComponent(courseId) : ""),
    )
      .then((history: Row[]) => {
        if (cancelled) return;
        setMessages((current) => {
          const ids = new Set(history.map((m) => m.id));
          return [...history, ...current.filter((m) => !ids.has(m.id))];
        });
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);
  useEffect(() => {
    if (externalPrompt) {
      setText(externalPrompt);
      onConsumed?.();
    }
  }, [externalPrompt]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages, busy]);
  async function send(message = text) {
    if (!message.trim() || busy) return;
    setBusy(true);
    setBusyLabel(
      /дизайн|оформлен|liquid.?glass|плейграунд|playground|редактор|компонент|виджет|таймер|калькулятор/i.test(message)
        ? "DidApt готовит персональное изменение и сохраняет его в аккаунте…"
        : /игр|симуляц|тренаж/i.test(message)
        ? "Создаём игру и проверяем логику. Это может занять несколько минут…"
        : /схем|диаграм|наглядн/i.test(message)
          ? "Строим схему и проверяем смысл связей…"
          : "Готовим ответ и выполняем запрос…",
    );
    setError("");
    setText("");
    const temporary = {
      id: crypto.randomUUID(),
      role: "user",
      content: message,
    };
    setMessages((m) => [...m, temporary]);
    try {
      if (requestMessage.current !== message) {
        requestId.current = null;
        requestMessage.current = message;
      }
      requestId.current ||= crypto.randomUUID();
      const reply = await api("assistant", {
        courseId,
        lessonId,
        message,
        requestId: requestId.current,
      });
      setMessages((m) => [...m.filter((item) => item.id !== reply.id), reply]);
      for (const action of reply.actions || [])
        if (action.diagram)
          window.dispatchEvent(
            new CustomEvent("skillmap-diagram-created", {
              detail: action.diagram,
            }),
          );
      requestId.current = null;
      const edited = reply.actions?.find((a: Row) => a.status === "applied" && a.lessonEdition);
      if (edited) onLessonEdited?.(edited.lessonEdition);
      if (reply.actions?.some((a: Row) => a.status === "applied" && !a.lessonEdition))
        notifyPersonalChange();
      if (reply.actions?.some((a: Row) => a.artifact))
        window.dispatchEvent(new Event("skillmap-artifacts-updated"));
      const created = reply.actions?.find((a: Row) => a.adaptation);
      if (created) {
        window.dispatchEvent(
          new CustomEvent("skillmap-didapt", { detail: created.adaptation }),
        );
      }
    } catch (e) {
      setError((e as Error).message);
      setText(message);
      setMessages((m) => m.filter((x) => x.id !== temporary.id));
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className={"tutor-panel " + (full ? "full" : "")}>
      <div className="tutor-heading">
        <span className="tutor-avatar">
          <Sparkles size={18} />
        </span>
        <div>
          <h3>Ваш наставник</h3>
          <small>Объясню тему и передам изменения DidApt</small>
        </div>
        <span className="pill">DidApt</span>
      </div>
      <div className="chat-body">
        {hideLegacy && messages.some((m) => m.legacy) && (
          <button
            className="button quiet"
            onClick={() => setShowLegacy(!showLegacy)}
          >
            {showLegacy
              ? "Скрыть прежнюю переписку"
              : "Открыть переписку предыдущей версии наставника"}
          </button>
        )}
        {!shown.length && (
          <div className="tutor-welcome">
            <MessageCircle size={26} />
            <h3>Что разберём или изменим?</h3>
            <p>
              Спросите об уроке, попросите пример или расскажите, что не
              получается.
            </p>
            <div className="tutor-prompts">
              {[
                "Объясни простыми словами",
                "Приведи понятный пример",
                "Не получается. Помоги разобраться",
                "Сделай тёмную тему и увеличь текст",
                "Покажи схему через Дидапт",
                "Измени оформление на Liquid Glass",
                "Добавь слева TypeScript Playground",
                "Добавь личный блокнот под уроком",
                "Создай мини-игру по теме урока",
                "Что умеет DidApt?",
              ].map((p) => (
                <button key={p} onClick={() => send(p)}>
                  {p}
                </button>
              ))}
              {onPractice && (
                <button onClick={onPractice}>Дай задание по теме</button>
              )}
            </div>
          </div>
        )}
        {shown.map((m, messageIndex) => (
          <div key={m.id} className={"chat-message " + m.role}>
            <span className="message-label">
              {m.role === "user"
                ? "Вы"
                : m.legacy
                  ? "Наставник · сохранённый разбор до обновления"
                  : "Наставник SkillMap"}
            </span>
            <RichText>{m.content}</RichText>
            {m.actions?.some((action:Row)=>action.status==="failed")&&<button className="button quiet" disabled={busy} onClick={()=>{const original=shown.slice(0,messageIndex).reverse().find(item=>item.role==="user");if(original)void send(original.content);}}>Повторить запрос</button>}
            {m.actions?.map((a: Row, i: number) => (
              <div className="assistant-action" key={i}>
                <span>
                  {a.lessonEdition ? "Объяснение урока обновлено" : a.status === "failed"
                    ? "Не выполнено"
                    : a.status === "preview"
                      ? "Готово к просмотру"
                      : a.status === "staged"
                        ? "Требуется следующий шаг"
                        : a.status === "needs_setup"
                          ? "Нужна настройка"
                          : "Результат сохранён"}
                </span>
                {a.diagram && <LearningDiagram diagram={a.diagram} compact />}
                {a.artifact && (
                  <ArtifactFrame
                    artifact={a.artifact}
                    onChanged={() =>
                      api(
                        "artifacts?lesson=" +
                          encodeURIComponent(lessonId || ""),
                      )
                        .then((items) => {
                          const updated = items.find(
                            (x: Row) => x.id === a.artifact.id,
                          );
                          if (updated)
                            setMessages((list) =>
                              list.map((item) =>
                                item.id === m.id
                                  ? {
                                      ...item,
                                      actions: item.actions.map(
                                        (v: Row, j: number) =>
                                          j === i
                                            ? { ...v, artifact: updated }
                                            : v,
                                      ),
                                    }
                                  : item,
                              ),
                            );
                        })
                        .catch((e) => setError(e.message))
                    }
                  />
                )}
                {a.url && (
                  <a className="button quiet" href={a.url} onClick={(event) => {
                    if (a.lessonEdition?.lessonId !== lessonId || !onOpenLessonEdition ||
                        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                    event.preventDefault();
                    onOpenLessonEdition();
                  }}>
                    {a.lessonEdition ? "Открыть изменённый разбор" : "Открыть результат"}
                  </a>
                )}
                {a.status === "preview" && a.ui && (
                  <button
                    className="button forest"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await api("personal-ui", {
                          action: "apply-preview",
                          versionId: a.ui.versionId,
                          revision: a.ui.revision,
                        });
                        notifyPersonalChange();
                        setMessages((list) =>
                          list.map((item) =>
                            item.id === m.id
                              ? {
                                  ...item,
                                  actions: item.actions.map(
                                    (v: Row, j: number) =>
                                      j === i ? { ...v, status: "applied" } : v,
                                  ),
                                }
                              : item,
                          ),
                        );
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Применить после просмотра
                  </button>
                )}
                {a.status === "preview" && (
                  <a href="/didapt-control">Посмотреть в центре DidApt</a>
                )}
              </div>
            ))}
          </div>
        ))}
        {busy && (
          <div className="thinking">
            <span />
            <span />
            <span /> {busyLabel}
          </div>
        )}
        <div ref={end} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Сообщение наставнику"
          placeholder="Задайте вопрос или попросите изменить урок…"
          rows={2}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button
          type="submit"
          className="icon-button"
          aria-label="Отправить"
          disabled={busy || !text.trim()}
        >
          <Send size={17} />
        </button>
      </form>
      <div className="tutor-foot">
        Наставник помнит переписку по этому курсу.
      </div>
    </aside>
  );
}
