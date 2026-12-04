"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Pin,
  Search,
  StickyNote,
  RotateCcw,
  NotebookPen,
  X,
} from "lucide-react";
import { api } from "./ui";
import {
  SummaryCards,
  MicroCheck,
  NoteEditor,
  SourceRecall,
} from "./active-lesson";
import type { Course, Row } from "@/lib/types";
export function StudyBoard({
  courses,
  selectedCourse,
}: {
  courses: Course[];
  selectedCourse?: string;
}) {
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [course, setCourse] = useState(selectedCourse || ""),
    [search, setSearch] = useState(""),
    [tab, setTab] = useState("cards"),
    [review, setReview] = useState<Row | null>(null),
    [study, setStudy] = useState<Row | null>(null),
    [busy, setBusy] = useState(false);
  async function refresh() {
    setData(await api("board"));
  }
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (review && reviewDialog.current && !reviewDialog.current.open)
      reviewDialog.current.showModal();
  }, [review]);
  async function pin(card: Row) {
    try {
      await api(`lessons/${card.lesson_id}/study`, {
        action: "pin",
        pinned: !card.pinned,
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function repeat(card: Row) {
    setReview(card);
    setStudy(null);
    setBusy(true);
    setError("");
    try {
      setStudy(await api(`lessons/${card.lesson_id}/experience`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const matches = (c: Row) =>
    (!course || c.course_id === course) &&
    (!search.trim() ||
      `${c.title} ${c.course_title} ${c.note || c.body || ""} ${JSON.stringify(c.summary || [])}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()));
  const cards: Row[] = data?.cards.filter(matches) || [],
    notes: Row[] = data?.notes.filter(matches) || [];
  return (
    <div className="study-board">
      <div className="board-heading">
        <div className="eyebrow">ВАША ПАМЯТЬ КУРСА</div>
        <h1>Доска знаний</h1>
        <p>
          Короткие шпаргалки из пройденных уроков и ваши собственные объяснения.
        </p>
      </div>
      {data && data.due > 0 && (
        <div className="board-review-banner">
          <RotateCcw size={25} />
          <div>
            <strong>Тем для повторения: {data.due}</strong>
            <p>Сначала ответьте по памяти, затем загляните в конспект.</p>
          </div>
          <button
            className="button forest"
            disabled={busy}
            onClick={() =>
              repeat(data.cards.find((c: Row) => c.review_due_at <= Date.now()))
            }
          >
            Повторить за минуту <ArrowRight size={16} />
          </button>
        </div>
      )}
      <div className="board-tools">
        <div className="board-tabs" role="group" aria-label="Содержимое доски">
          <button
            className={tab === "cards" ? "active" : ""}
            onClick={() => setTab("cards")}
          >
            <StickyNote size={16} /> Шпаргалки{" "}
            <span>{data?.cards.length || 0}</span>
          </button>
          <button
            className={tab === "notes" ? "active" : ""}
            onClick={() => setTab("notes")}
          >
            <NotebookPen size={16} /> Мои заметки{" "}
            <span>{data?.notes.length || 0}</span>
          </button>
        </div>
        <label className="board-search">
          <Search size={16} />
          <input
            aria-label="Поиск по доске"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Найти тему или правило…"
          />
        </label>
        <select
          aria-label="Курс на доске"
          value={course}
          onChange={(e) => setCourse(e.target.value)}
        >
          <option value="">Все курсы</option>
          {courses
            .filter(
              (c) =>
                c.enrolled ||
                data?.cards.some((b: Row) => b.course_id === c.id),
            )
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
        </select>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
          <button
            className="button quiet"
            onClick={() => {
              setError("");
              if (review) repeat(review);
              else refresh().catch((e) => setError(e.message));
            }}
          >
            Попробовать снова
          </button>
        </div>
      )}
      {!data && !error && (
        <p role="status" className="page-loading">
          <span className="spinner" /> Собираем вашу доску…
        </p>
      )}
      {data && !(tab === "cards" ? cards : notes).length && (
        <div className="board-empty">
          <StickyNote size={36} />
          <h2>
            {search || course
              ? "Пока ничего не найдено"
              : tab === "cards"
                ? "Первый урок — первая шпаргалка"
                : "Сохраните мысль, которая помогла"}
          </h2>
          <p>
            {search || course
              ? "Попробуйте другой запрос или выберите все курсы."
              : tab === "cards"
                ? "Завершите урок: главное из темы автоматически сохранится здесь."
                : "В уроке откройте «Моя заметка» и запишите правило своим языком. Заметки сохраняются и до завершения урока."}
          </p>
          <a className="button forest" href="/dashboard">
            К обучению <ArrowRight size={16} />
          </a>
        </div>
      )}
      {tab === "cards" ? (
        <div className="knowledge-grid">
          {cards.map((card) => (
            <article className="knowledge-card" key={card.lesson_id}>
              <div className="knowledge-card-top">
                <small>{card.course_title}</small>
                <button
                  className={card.pinned ? "pinned" : ""}
                  aria-label={
                    card.pinned ? "Открепить шпаргалку" : "Закрепить шпаргалку"
                  }
                  aria-pressed={card.pinned}
                  onClick={() => pin(card)}
                >
                  <Pin size={17} />
                </button>
              </div>
              <h2>{card.title}</h2>
              <SummaryCards cards={card.summary} />
              {card.note && (
                <details className="board-personal-note">
                  <summary>
                    <NotebookPen size={15} /> Моя заметка к теме
                  </summary>
                  <p>{card.note}</p>
                </details>
              )}
              <div className="knowledge-card-footer">
                <button
                  className="text-button"
                  onClick={() => repeat(card)}
                  disabled={busy}
                >
                  <RotateCcw size={15} />{" "}
                  {card.review_due_at <= Date.now()
                    ? "Пора повторить"
                    : "Проверить себя"}
                </button>
                <a href={`/course/${card.course_id}?lesson=${card.lesson_id}`}>
                  Открыть урок <ArrowRight size={15} />
                </a>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="personal-notes-list">
          {notes.map((note) => (
            <article className="knowledge-card" key={note.lesson_id}>
              <small>{note.course_title}</small>
              <h2>{note.title}</h2>
              <NoteEditor
                lessonId={note.lesson_id}
                initial={note}
                onSaved={() => {
                  refresh().catch((e) => setError(e.message));
                }}
              />
              <a
                className="text-button"
                href={`/course/${note.course_id}?lesson=${note.lesson_id}`}
              >
                Вернуться к теме <ArrowRight size={15} />
              </a>
            </article>
          ))}
        </div>
      )}
      {review && (
        <div className="review-overlay">
          <dialog
            ref={reviewDialog}
            className="review-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="recall-title"
            onCancel={() => setReview(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setReview(null);
            }}
          >
            <button
              autoFocus
              className="review-close"
              aria-label="Закрыть повторение"
              onClick={() => setReview(null)}
            >
              <X size={22} />
            </button>
            <span className="eyebrow">МИНУТА ПО ПАМЯТИ</span>
            <h2 id="recall-title">{review.title}</h2>
            {!study?.experience && (
              <SourceRecall
                key={review.lesson_id}
                prompt="Что вы помните об этой теме? Назовите правило и приведите пример."
                cards={review.summary}
              />
            )}
            {study?.experience && (
              <>
                <MicroCheck
                  key={review.lesson_id}
                  lessonId={review.lesson_id}
                  kind="recall"
                  question={study.experience.recall}
                  onChecked={() => {
                    refresh().catch(() => {});
                  }}
                />
                <details className="recall-answer">
                  <summary>Заглянуть в шпаргалку</summary>
                  <SummaryCards cards={study.experience.cards} />
                </details>
                <button
                  className="button quiet"
                  onClick={() => {
                    const next = data?.cards.find(
                      (c: Row) =>
                        c.lesson_id !== review.lesson_id &&
                        c.review_due_at <= Date.now(),
                    );
                    if (next) repeat(next);
                    else setReview(null);
                  }}
                >
                  {data?.cards.some(
                    (c: Row) =>
                      c.lesson_id !== review.lesson_id &&
                      c.review_due_at <= Date.now(),
                  )
                    ? "Следующая тема"
                    : "Готово"}
                </button>
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
                <button className="button quiet" onClick={() => repeat(review)}>
                  Повторить загрузку
                </button>
              </p>
            )}
          </dialog>
        </div>
      )}
    </div>
  );
}
