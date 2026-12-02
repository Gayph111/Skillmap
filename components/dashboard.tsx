"use client";
import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  MessageCircle,
  Plus,
  Target,
} from "lucide-react";
import { Meter } from "./ui";
import type { Course, Row } from "@/lib/types";
import { nextLearningSkill } from "@/lib/learning-navigation";
import { PersonalWidgets } from "./personal-runtime";
export function Dashboard({
  data,
  course,
  continueUrl,
}: {
  data: Row;
  course?: Course;
  continueUrl: string;
}) {
  const [goal, setGoal] = useState("");
  const enrolled: Course[] = data.courses.filter((c: Course) => c.enrolled);
  const active = course?.enrolled ? course : undefined;
  const next = active && nextLearningSkill(active);
  return (
    <div className="home-simple">
      <div className="home-heading">
        <div className="eyebrow">ВАШЕ ОБУЧЕНИЕ</div>
        <h1>
          {active
            ? data.user.name === "Ученик"
              ? "Продолжим обучение?"
              : `Продолжим, ${data.user.name.split(" ")[0]}?`
            : "Чему хотите научиться?"}
        </h1>
        <p>
          {active
            ? "Один урок за раз. Следующий шаг уже здесь."
            : "Расскажите о цели — вместе выберем, с чего начать."}
        </p>
      </div>
      <PersonalWidgets data={data} />
      {active ? (
        <>
          <section className="next-lesson-card">
            <div className="next-course-row">
              <span className="pill">Ваш текущий курс</span>
              {enrolled.length > 1 && (
                <label>
                  Сменить курс
                  <select
                    aria-label="Текущий курс"
                    value={active.id}
                    onChange={(e) => {
                      localStorage.setItem(
                        "skillmap-active-course",
                        e.target.value,
                      );
                      location.href = "/dashboard?course=" + e.target.value;
                    }}
                  >
                    {enrolled.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <h2>{active.title}</h2>
            <p className="muted">Ваша цель: {active.goal}</p>
            <Meter value={active.progress} label="Пройдено" />
            <div className="next-lesson-box">
              <BookOpen size={25} />
              <div>
                <small>{next ? "СЛЕДУЮЩИЙ УРОК" : "КУРС ПРОЙДЕН"}</small>
                <h3>{next?.title || "Повторить и закрепить знания"}</h3>
                <span>
                  <Clock size={14} />
                  {active.lessons.find((l) => l.id === next?.lesson_id)
                    ?.minutes || 10}{" "}
                  мин
                </span>
              </div>
            </div>
            <a className="button forest" href={continueUrl}>
              {next ? "Продолжить урок" : "Повторить курс"}
              <ArrowRight size={18} />
            </a>
            <a className="text-button" href={"/map?course=" + active.id}>
              Посмотреть программу курса
            </a>
          </section>
          <a className="home-board-link" href="/board">
            <BookOpen size={23} />
            <div>
              <strong>
                {data.board?.due
                  ? `Тем для повторения: ${data.board.due}`
                  : "Ваша доска знаний"}
              </strong>
              <p>
                {data.board?.due
                  ? "Короткая проверка по памяти — за минуту"
                  : data.board?.cards
                    ? "Шпаргалки из пройденных уроков и ваши заметки"
                    : "Завершите урок — шпаргалка сохранится автоматически"}
              </p>
            </div>
            <ArrowRight size={17} />
          </a>
          <div className="home-shortcuts">
            <a href={"/tutor?course=" + active.id}>
              <MessageCircle size={22} />
              <div>
                <strong>Нужна помощь?</strong>
                <p>Разберите вопрос с наставником</p>
              </div>
              <ArrowRight size={17} />
            </a>
            <a href="/create">
              <Plus size={22} />
              <div>
                <strong>Новая цель</strong>
                <p>Создайте ещё один курс</p>
              </div>
              <ArrowRight size={17} />
            </a>
          </div>
          <details className="home-progress">
            <summary>Мой прогресс</summary>
            <div>
              <span>
                <CheckCircle2 size={20} />
                {active.lessons.filter((l) => l.completed).length} из{" "}
                {active.lessons.length} уроков
              </span>
              <a href="/analytics">
                Подробнее об обучении
                <ArrowRight size={14} />
              </a>
            </div>
          </details>
        </>
      ) : (
        <section className="welcome-start">
          <div className="welcome-icon">
            <Target size={30} />
          </div>
          <h2>Начните со своей цели</h2>
          <p>
            Например, подготовиться к ОГЭ по физике или освоить Python. Сначала
            уточним задачу и проверим знания.
          </p>
          <form action="/create">
            <label className="sr-only" htmlFor="home-goal">
              Что хотите изучить?
            </label>
            <input
              id="home-goal"
              name="goal"
              onInput={(e) => setGoal(e.currentTarget.value)}
              placeholder="Что хотите изучить?"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              required
              minLength={3}
              maxLength={500}
            />
            <button className="button forest" type="submit">
              Начать
              <ArrowRight size={17} />
            </button>
          </form>
          <div className="goal-suggestions">
            {["Физика ОГЭ", "Математика ОГЭ", "Python с нуля"].map((g) => (
              <button className="pill" key={g} onClick={() => setGoal(g)}>
                {g}
              </button>
            ))}
          </div>
          <ol className="welcome-steps">
            <li>
              <span>1</span>
              <strong>Уточним цель</strong>
            </li>
            <li>
              <span>2</span>
              <strong>Проверим основы</strong>
            </li>
            <li>
              <span>3</span>
              <strong>Вы подтвердите курс</strong>
            </li>
          </ol>
          <a className="subtle-link" href="/courses">
            Посмотреть готовые курсы
            <ArrowRight size={15} />
          </a>
        </section>
      )}
    </div>
  );
}
