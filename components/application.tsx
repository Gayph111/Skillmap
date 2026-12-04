"use client";
import { PersonalWorkspace } from "./personal-workspace";
import { KnowledgeGraph } from "./knowledge-graph";
import { CourseGlossary } from "./course-glossary";
import { LessonPreparation } from "./generation-progress";
import { useState, useEffect, useRef, useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Play,
  Network,
  LayoutDashboard,
  BookOpen,
  Compass,
  MessageCircle,
  BarChart3,
  User,
  Plus,
  Search,
  Command,
  Sun,
  Moon,
  Flame,
  Clock,
  ChevronRight,
  Sparkles,
  Check,
  ArrowUpRight,
  ArrowLeft,
  PanelLeftClose,
  PanelRightClose,
  Maximize2,
  Minimize2,
  Beaker,
  History,
  Target,
  Trophy,
  Zap,
  Calendar,
  Lightbulb,
  MoreHorizontal,
  ChevronDown,
  RotateCcw,
  X,
  CheckCircle2,
} from "lucide-react";
import {
  api,
  openWorkspace,
  RichText,
  SkillMap,
  Meter,
  CourseIcon,
  Sandbox,
} from "./ui";
import { Practice } from "./practice";
import { ActiveLesson } from "./active-lesson";
import { StudyBoard } from "./study-board";
import { DidaptPanel } from "./didapt-panel";
import { DidaptProgress } from "./didapt-progress";
import { Assessment } from "./assessment";
import { CreateCourse } from "./create-course";
import { Dashboard } from "./dashboard";
import { ru } from "@/lib/ru";
import { pathLabels } from "@/lib/learning-path-labels";
import { nextLearningSkill } from "@/lib/learning-navigation";
import { LessonDiagrams } from "./learning-diagram";
import { Tutor } from "./tutor";
import { PersonalRuntime, notifyPersonalChange } from "./personal-runtime";
import { DidaptControl } from "./didapt-control";
import { ArtifactFrame } from "./artifact-frame";
import {
  primitiveNames,
  type Course,
  type Skill,
  type Row,
  type Exercise,
} from "@/lib/types";
const nav = [
  { url: "/dashboard", title: "Главная", icon: LayoutDashboard },
  { url: "/courses", title: "Мои курсы", icon: BookOpen },
  { url: "/board", title: "Доска знаний", icon: Lightbulb },
  { url: "/tutor", title: "Наставник", icon: MessageCircle },
];
const secondary = [
  { url: "/didapt-control", title: "Центр DidApt", icon: Sparkles },
  { url: "/map", title: "Программа курса", icon: Network },
  { url: "/knowledge", title: "Граф знаний", icon: Network },
  { url: "/experiment", title: "Учебное исследование", icon: Beaker },
  { url: "/today", title: "План на сегодня", icon: Compass },
  { url: "/analytics", title: "Прогресс", icon: BarChart3 },
  { url: "/history", title: "История обучения", icon: History },
  { url: "/profile", title: "Настройки", icon: User },
];
function rememberCourse(id: string) {
  try {
    localStorage.setItem("skillmap-active-course", id);
  } catch {
    /* Account progress lives in the database. */
  }
}
export default function Application() {
  const pathname = usePathname(),
    query = useSearchParams();
  const route = pathname.split("/")[1] || "dashboard";
  const [me, setMe] = useState<Row | null>(null),
    [data, setData] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [palette, setPalette] = useState(false),
    [search, setSearch] = useState(""),
    [theme, setTheme] = useState("light"),
    [mobileNav, setMobileNav] = useState(false),
    [activeId, setActiveId] = useState("");
  async function refresh() {
    const m = await openWorkspace();
    if (m.requiresAccount) {
      location.replace(
        "/auth?next=" + encodeURIComponent(location.pathname + location.search),
      );
      return;
    }
    setMe(m);
    if (m.user) {
      const participation = await api("experiments/me");
      if (
        participation.participant?.status === "running" &&
        !["learning", "completed", "withdrawn"].includes(
          participation.participant.stage,
        )
      ) {
        location.replace("/experiment");
        return;
      }
      const dashboard = await api("dashboard");
      setData(dashboard);
      setTheme(dashboard.personalUI.config.theme);
    }
    setLoading(false);
  }
  useEffect(() => {
    const id =
      query.get("course") || (route === "course" ? pathname.split("/")[2] : "");
    if (id && data?.courses.some((c: Course) => c.id === id && c.enrolled)) {
      rememberCourse(id);
      setActiveId(id);
    }
  }, [pathname, query, data, route]);
  useEffect(() => {
    const update = () =>
      api("personal-ui")
        .then((ui) => {
          setData((previous) =>
            previous ? { ...previous, personalUI: ui } : previous,
          );
          setTheme(ui.config.theme);
        })
        .catch(() => {});
    const listener = () => {
      void update();
    };
    window.addEventListener("skillmap-ui-updated", listener);
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("skillmap-ui")
        : null;
    if (channel) channel.onmessage = listener;
    return () => {
      window.removeEventListener("skillmap-ui-updated", listener);
      channel?.close();
    };
  }, []);
  useEffect(() => {
    try {
      setActiveId(localStorage.getItem("skillmap-active-course") || "");
    } catch {
      /* Storage restrictions must not prevent account access. */
    }
    refresh().catch((e) => {
      if (/Войдите в аккаунт/.test(e.message)) {
        location.assign(
          "/auth?next=" +
            encodeURIComponent(location.pathname + location.search),
        );
        return;
      }
      setError(e.message);
      setLoading(false);
    });
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
      if (e.key === "Escape") {
        setPalette(false);
        setMobileNav(false);
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    const context = (document as any).modelContext;
    if (!context?.registerTool || !data) return;
    const lifecycle = new AbortController();
    for (const t of [
      {
        name: "list_learning_courses",
        title: "List learning courses",
        description: "Read the signed-in learner’s saved courses and progress.",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        execute: (input: any) => {
          if (Object.keys(input || {}).length)
            throw Error("No arguments expected.");
          return data.courses.map((c: Course) => ({
            id: c.id,
            title: c.title,
            progress: c.progress,
          }));
        },
      },
      {
        name: "start_course_creation",
        title: "Start course creation",
        description:
          "Open course creation and stage a learning goal without creating a course.",
        inputSchema: {
          type: "object",
          properties: {
            goal: { type: "string", minLength: 3, maxLength: 500 },
          },
          required: ["goal"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false },
        execute: (input: any) => {
          if (
            typeof input?.goal !== "string" ||
            input.goal.length < 3 ||
            input.goal.length > 500 ||
            Object.keys(input).some((k) => k !== "goal")
          )
            throw Error("Enter a valid goal.");
          location.href = "/create?goal=" + encodeURIComponent(input.goal);
          return { opened: true };
        },
      },
    ])
      Promise.resolve(
        context.registerTool(t, { signal: lifecycle.signal }),
      ).catch(() => {});
    return () => lifecycle.abort();
  }, [data]);
  function toggleTheme() {
    const next = data?.personalUI?.config.theme === "dark" ? "light" : "dark";
    api("personal-ui", {
      action: "update",
      patch: { theme: next },
      revision: data?.personalUI?.revision || 0,
    })
      .then(() => notifyPersonalChange())
      .catch((e) => setError(e.message));
  }
  const courses: Course[] = data?.courses || [];
  const requestedCourse =
    query.get("course") || (route === "course" ? pathname.split("/")[2] : "");
  const course = requestedCourse
    ? courses.find((c) => c.id === requestedCourse)
    : courses.find((c) => c.id === activeId && c.enrolled) ||
      courses.find((c) => c.enrolled);
  const next = (course && nextLearningSkill(course)) || course?.skills[0];
  const continueUrl = course
    ? `/course/${course.id}${next ? "?lesson=" + next.lesson_id : ""}`
    : "/create";
  const commands = [
    { title: "Спросить наставника", url: "/tutor", icon: MessageCircle },
    { title: "Открыть программу", url: "/map", icon: Network },
    { title: "Продолжить урок", url: continueUrl, icon: BookOpen },
    {
      title: "Начать практику",
      url: course ? continueUrl + "&practice=1" : "/create",
      icon: Target,
    },
    { title: "Повторить сложные темы", url: "/today", icon: Compass },
    { title: "Найти курс", url: "/courses", icon: Search },
    { title: "Создать курс", url: "/create", icon: Plus },
  ];
  if (loading)
    return (
      <div className="page-loading">
        <span className="spinner" /> Загружаем ваше обучение…
      </div>
    );
  if (error && !data)
    return (
      <div className="page-loading">
        <p className="error">{error}</p>
        <button
          className="button forest"
          onClick={() => {
            setLoading(true);
            setError("");
            refresh().catch((e) => {
              setError(e.message);
              setLoading(false);
            });
          }}
        >
          Попробовать снова
        </button>
      </div>
    );
  const title =
    route === "knowledge"
      ? "Граф знаний"
      : route === "dashboard"
        ? "Главная"
        : route === "map"
          ? "Программа курса"
          : route === "courses"
            ? "Мои курсы"
            : route === "board"
              ? "Доска знаний"
              : route === "today"
                ? "План на сегодня"
                : route === "tutor"
                  ? "Наставник"
                  : route === "analytics"
                    ? "Прогресс"
                    : route === "history"
                      ? "История обучения"
                      : route === "profile"
                        ? "Настройки обучения"
                        : route === "didapt-lab"
                          ? "Лаборатория Didapt"
                          : route === "create"
                            ? "Новый курс"
                            : route === "didapt-control"
                              ? "Центр DidApt"
                              : course?.title || "Урок";
  return (
    <div className={"app-shell " + (route === "course" ? "is-lesson" : "")}>
      <PersonalRuntime state={data?.personalUI} />
      <aside className={"sidebar " + (mobileNav ? "open" : "")}>
        <button
          className="mobile-close icon-button"
          aria-label="Закрыть меню"
          onClick={() => setMobileNav(false)}
        >
          <X size={20} />
        </button>
        <a className="brand" href="/dashboard">
          <Network />
          SkillMap<span>.ai</span>
        </a>
        <button
          className="sidebar-search"
          aria-label="Открыть поиск"
          onClick={() => setPalette(true)}
        >
          <Search size={16} />
          <span>Быстрый поиск</span>
          <kbd>⌘ K</kbd>
        </button>
        <div className="nav-label">ОБУЧЕНИЕ</div>
        <nav>
          {nav.map((n) => (
            <a
              href={n.url}
              className={route === n.url.slice(1) ? "active" : ""}
              key={n.url}
            >
              <n.icon size={18} />
              {n.title}
              {n.title === "Наставник" && (
                <Sparkles size={13} className="nav-spark" />
              )}
            </a>
          ))}
        </nav>
        <details className="sidebar-more">
          <summary>
            Ещё <ChevronDown size={14} />
          </summary>
          <nav>
            {secondary.map((n) => (
              <a
                href={n.url}
                className={route === n.url.slice(1) ? "active" : ""}
                key={n.url}
              >
                <n.icon size={18} />
                {n.title}
              </a>
            ))}
          </nav>
          {data?.researcher && (
            <a className="lab-link" href="/research">
              <Beaker size={15} />
              Research Lab
            </a>
          )}
          {me?.labEnabled && (
            <a className="lab-link" href="/didapt-lab">
              <Beaker size={15} />
              Лаборатория Didapt
            </a>
          )}
        </details>
        <div className="sidebar-bottom">
          {me?.user?.login ? (
            <button
              className="text-button"
              onClick={async () => {
                await api("auth/logout", {});
                location.assign("/auth");
              }}
            >
              Выйти · {me.user.login}
            </button>
          ) : (
            <a className="button quiet" href="/auth">
              Войти / сохранить аккаунт
            </a>
          )}
          <a className="sidebar-user" href="/profile">
            <span className="avatar">{me?.user?.name?.[0] || "A"}</span>
            <span>
              <strong>{me?.user?.name || "Ученик"}</strong>
              <small>
                Уровень {Math.floor((me?.user?.xp || 0) / 150) + 1} ·{" "}
                {me?.user?.xp || 0} XP
              </small>
            </span>
            <MoreHorizontal size={17} />
          </a>
        </div>
      </aside>
      <div className="app-content">
        <header className="app-topbar">
          <div>
            <button
              className="mobile-menu icon-button"
              aria-label="Открыть меню"
              aria-expanded={mobileNav}
              onClick={() => setMobileNav((v) => !v)}
            >
              <Network size={18} />
            </button>
            <span className="breadcrumb">
              Обучение <ChevronRight size={12} /> <strong>{title}</strong>
            </span>
          </div>
          <div className="topbar-actions">
            <span className="provider-badge">
              <Sparkles size={12} />
              {me?.provider === "codex"
                ? "Codex · ChatGPT"
                : me?.provider === "live"
                  ? "ИИ подключён"
                  : "Готовые материалы"}
            </span>
            <span className="streak-chip">
              <Flame size={16} />
              {me?.user?.streak || 0} дн. подряд
            </span>
            <button
              className="icon-button"
              aria-label="Переключить тему"
              onClick={toggleTheme}
            >
              {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
            <a className="avatar small" href="/profile">
              {me?.user?.name?.[0] || "A"}
            </a>
          </div>
        </header>
        <main className={"workspace route-" + route}>
          <PersonalWorkspace courseId={course?.id} route={route}>
          {["course", "map", "assessment", "knowledge"].includes(route) &&
            !course && (
              <div className="empty-state-card">
                <BookOpen size={32} />
                <h1>
                  {requestedCourse ? "Курс не найден" : "Сначала выберите курс"}
                </h1>
                <p>Создайте курс по своей цели или выберите готовый.</p>
                <a href="/create" className="button forest">
                  Создать курс
                </a>
                <a href="/courses" className="text-button">
                  Выбрать готовый
                </a>
              </div>
            )}
          {data?.experiment && (
            <a className="experiment-banner" href="/experiment">
              Вы проходите исследование · вернуться к этапам →
            </a>
          )}
          {route === "knowledge" && course && (
            <KnowledgeGraph courseId={course.id} />
          )}
          {route === "dashboard" && data && data.jobs?.length > 0 && (
            <div className="generation-resume">
              {data.jobs
                .filter((j: Row) => j.kind === "curriculum")
                .map((j: Row) => (
                  <a key={j.id} href={"/create?job=" + j.id}>
                    Продолжить создание курса · этап {j.stage + 1} →
                  </a>
                ))}
            </div>
          )}
          {route === "dashboard" && data && (
            <>
              <Dashboard
                data={data}
                course={course}
                continueUrl={continueUrl}
              />
            </>
          )}
          {route === "didapt-control" && data && (
            <DidaptControl data={data} courseId={course?.id} />
          )}
          {route === "tutor" && !course && <Tutor full />}
          {route === "courses" && <Courses courses={courses} />}
          {route === "board" && (
            <StudyBoard
              courses={courses}
              selectedCourse={query.get("course") || undefined}
            />
          )}
          {route === "assessment" && course && <Assessment course={course} />}{" "}
          {route === "map" && course && (
            <MapPage courses={courses} course={course} />
          )}
          {route === "course" && course && (
            <LessonPage
              course={course}
              lessonId={query.get("lesson") || next?.lesson_id}
              autoPractice={query.get("practice") === "1"}
              labEnabled={!!me?.labEnabled}
              refresh={refresh}
            />
          )}
          {route === "create" && (
            <CreateCourse
              initialGoal={query.get("goal") || ""}
              provider={me?.provider}
            />
          )}
          {route === "today" && data && <Today data={data} />}
          {route === "tutor" && course && (
            <div className="tutor-page">
              <div className="page-heading">
                <div className="eyebrow">ПОМОЩЬ В ОБУЧЕНИИ</div>
                <h1>Разберёмся вместе</h1>
                <p>
                  Выберите курс и задайте вопрос. Наставник учтёт тему и ваши
                  ответы.
                </p>
              </div>
              <select
                aria-label="Курс для обсуждения"
                value={course.id}
                onChange={(e) =>
                  (location.href = "/tutor?course=" + e.target.value)
                }
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <Tutor
                key={course.id}
                courseId={course.id}
                lessonId={next?.lesson_id}
                externalPrompt={query.get("prompt") || ""}
                full
              />
            </div>
          )}
          {route === "analytics" && data && (
            <>
              <DidaptProgress />
              <Analytics data={data.analytics} />
            </>
          )}
          {route === "history" && data && (
            <HistoryPage history={data.analytics.history} />
          )}
          {route === "profile" && <Profile refresh={refresh} />}
          {route === "didapt-lab" && (
            <Lab courses={courses} enabled={!!me?.labEnabled} />
          )}
          {![
            "dashboard",
            "didapt-control",
            "courses",
            "board",
            "map",
            "knowledge",
            "course",
            "create",
            "today",
            "tutor",
            "analytics",
            "history",
            "profile",
            "didapt-lab",
            "assessment",
          ].includes(route) && (
            <div className="empty">
              <h1>Страница не найдена</h1>
              <a href="/dashboard" className="button forest">
                На главную
              </a>
            </div>
          )}
        </PersonalWorkspace>
        </main>
      </div>
      {palette && (
        <div className="modal-overlay" onClick={() => setPalette(false)}>
          <div
            className="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Быстрый поиск"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="command-search">
              <Search size={19} />
              <input
                autoFocus
                placeholder="Найти действие или страницу…"
                aria-label="Поиск действий"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                className="icon-button"
                aria-label="Закрыть поиск"
                onClick={() => setPalette(false)}
              >
                <X size={16} />
              </button>
            </div>
            {commands
              .filter((c) =>
                c.title.toLowerCase().includes(search.toLowerCase()),
              )
              .map((c, i) => (
                <a key={c.title} href={c.url}>
                  <c.icon size={18} />
                  {c.title}
                  <kbd>↵</kbd>
                </a>
              ))}
            {!commands.some((c) =>
              c.title.toLowerCase().includes(search.toLowerCase()),
            ) && <p className="empty">Ничего не найдено</p>}
            <small>Tab — выбрать · Enter — открыть · Escape — закрыть</small>
          </div>
        </div>
      )}
    </div>
  );
}
function Heading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
function CourseCard({ course }: { course: Course }) {
  return (
    <a href={"/map?course=" + course.id} className="course-card">
      <div className="course-art" style={{ background: course.color }}>
        <CourseIcon name={course.icon} size={38} />
        <span className="art-orbit" />
        <span className="pill">{course.category}</span>
        <span className="art-node a" />
        <span className="art-node b" />
        <span className="art-node c" />
      </div>
      <div className="course-card-body">
        <h3>{course.title}</h3>
        <p>{course.description}</p>
        <div className="course-card-meta">
          <span>
            <Clock size={13} /> {course.hours} ч
          </span>
          <span>{course.skills.length} тем</span>
        </div>
        {course.enrolled && <Meter value={course.progress} label="Прогресс" />}
      </div>
    </a>
  );
}
function Courses({ courses }: { courses: Course[] }) {
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState(
      courses.some((c) => c.enrolled) ? "Мои курсы" : "Все курсы",
    );
  const filtered = courses.filter(
    (c) =>
      c.title.toLowerCase().includes(search.toLowerCase()) &&
      (filter !== "Мои курсы" || c.enrolled),
  );
  return (
    <>
      <Heading
        eyebrow="МОИ КУРСЫ"
        title="Выберите, что изучать"
        description="Продолжите свой курс или создайте новый по вашей цели."
      >
        <a className="button forest" href="/create">
          <Plus size={17} /> Создать курс
        </a>
      </Heading>
      <div className="collection-controls">
        <div className="tabs">
          {["Все курсы", "Мои курсы"].map((f) => (
            <button
              key={f}
              className={filter === f ? "active" : ""}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="search-input">
          <Search size={17} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Найти курс…"
            aria-label="Найти курс"
          />
        </div>
      </div>
      <div className="course-grid">
        {filtered.map((c) => (
          <CourseCard key={c.id} course={c} />
        ))}
      </div>
      {!filtered.length && (
        <div className="empty">
          <h3>Здесь пока нет курсов</h3>
          <p>Измените запрос или создайте курс по своей цели.</p>
          <a href="/create" className="button forest">
            Создать курс
          </a>
        </div>
      )}
    </>
  );
}
function MapPage({ courses, course }: { courses: Course[]; course: Course }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function start() {
    setBusy(true);
    try {
      await api(`courses/${course.id}/enroll`, {});
      rememberCourse(course.id);
      const s = nextLearningSkill(course) || course.skills[0];
      location.href = `/course/${course.id}?lesson=${s.lesson_id}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        eyebrow="ПРОГРАММА КУРСА"
        title={course.title}
        description={course.description}
      >
        <div className="heading-actions">
          <select
            aria-label="Выбрать курс"
            value={course.id}
            onChange={(e) => (location.href = "/map?course=" + e.target.value)}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <button className="button forest" onClick={start} disabled={busy}>
            {busy
              ? "Открываем…"
              : course.enrolled
                ? "Продолжить обучение"
                : "Начать этот курс"}
          </button>
        </div>
      </Heading>
      {course.personalPath && (
        <p className="path-banner">
          Личный маршрут: {pathLabels[course.personalPath.config.focus]} ·
          версия {course.personalPath.version}. Для изменения напишите
          наставнику «Больше практики» или «Сначала основы». Для отмены — «Верни
          предыдущий маршрут».
        </p>
      )}
      <div className="map-summary">
        <span>
          <Network size={16} />
          {course.skills.length} тем в программе
        </span>
        <span>
          <Clock size={16} />
          {course.hours} ч, в удобном темпе
        </span>
        <span>
          <Target size={16} />
          {course.progress}% пройдено
        </span>
        <span>
          <Sparkles size={16} />
          Уточняется по результатам практики
        </span>
      </div>
      <section className="full-map-card">
        <SkillMap
          course={course}
          onOpen={(s) =>
            (location.href = `/course/${course.id}?lesson=${s.lesson_id}`)
          }
        />
      </section>
      {error && <p className="error">{error}</p>}
      <div className="section-heading">
        <h2>Программа курса</h2>
        <a className="button quiet" href={"/assessment?course=" + course.id}>
          <Target size={15} /> Проверить знания
        </a>
      </div>
      <div className="syllabus-list">
        {course.skills.map((s, i) => (
          <button
            key={s.id}
            disabled={s.status === "Locked"}
            onClick={() =>
              (location.href = `/course/${course.id}?lesson=${s.lesson_id}`)
            }
          >
            <span>{String(i + 1).padStart(2, "0")}</span>
            <div>
              <h3>{s.title}</h3>
              <small>
                {course.lessons.find((l) => l.id === s.lesson_id)?.minutes} мин
                · {ru(s.status)}
              </small>
            </div>
            <Meter value={s.mastery} />
            <ChevronRight size={17} />
          </button>
        ))}
      </div>
    </>
  );
}
function LessonPage({
  course,
  lessonId,
  autoPractice,
  labEnabled,
  refresh,
}: {
  course: Course;
  lessonId?: string;
  autoPractice: boolean;
  labEnabled: boolean;
  refresh: () => Promise<void>;
}) {
  const [loaded, setLoaded] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [preparationMessage, setPreparationMessage] = useState(
      "Подготавливаем понятия и проверяем задания урока…",
    ),
    [busy, setBusy] = useState(false),
    [focus, setFocus] = useState(false),
    [outline, setOutline] = useState(false),
    [tutor, setTutor] = useState(false),
    [intervention, setIntervention] = useState<Row | null>(null),
    [exercise, setExercise] = useState<Exercise | null>(null),
    [passed, setPassed] = useState(false),
    [externalPrompt, setExternalPrompt] = useState(""),
    [selection, setSelection] = useState("");
  const [learningStage, setLearningStage] = useState(autoPractice ? 4 : 0);
  const [explanationRequest, setExplanationRequest] = useState(0);
  const started = useRef(Date.now());
  const reloadArtifacts = useCallback(async () => {
    if (!lessonId) return;
    const artifacts = await api(
      "artifacts?lesson=" + encodeURIComponent(lessonId),
    );
    setLoaded((previous) => (previous ? { ...previous, artifacts } : previous));
  }, [lessonId]);
  useEffect(() => {
    const update = () => {
      void reloadArtifacts().catch((e) => setError(e.message));
    };
    window.addEventListener("skillmap-artifacts-updated", update);
    return () =>
      window.removeEventListener("skillmap-artifacts-updated", update);
  }, [reloadArtifacts]);
  useEffect(() => {
    if (!lessonId) return;
    api("lessons/" + lessonId, undefined, setPreparationMessage)
      .then((d) => {
        setLoaded(d);
        setExercise(d.lesson.exercises[0]);
        setIntervention(
          d.interventions[0]
            ? {
                ...d.interventions[0],
                component: {
                  id: d.interventions[0].id,
                  config: d.interventions[0].config,
                },
              }
            : null,
        );
        setPassed(
          d.practicePassed ||
            !!d.course.lessons.find((l: Row) => l.id === lessonId)?.completed,
        );
        started.current = Date.now();
        if (autoPractice)
          setTimeout(
            () =>
              document
                .getElementById("practice")
                ?.scrollIntoView({ behavior: "smooth" }),
            500,
          );
      })
      .catch((e) => setError(e.message));
  }, [lessonId]);
  useEffect(() => {
    document.body.classList.toggle("focus-mode", focus);
    return () => document.body.classList.remove("focus-mode");
  }, [focus]);
  useEffect(() => {
    function select() {
      const s = window.getSelection();
      if (
        s &&
        s.toString().trim().length > 5 &&
        s.toString().length < 1500 &&
        s.anchorNode?.parentElement?.closest(".lesson-body")
      )
        setSelection(s.toString().trim());
    }
    document.addEventListener("mouseup", select);
    return () => document.removeEventListener("mouseup", select);
  }, []);
  async function practice(selectionText?: string) {
    if (!lessonId) return;
    setBusy(true);
    try {
      const e = await api("practice", {
        lessonId,
        ...(selectionText ? { selection: selectionText } : {}),
      });
      setExercise(e);
      setTimeout(
        () =>
          document
            .getElementById("practice")
            ?.scrollIntoView({ behavior: "smooth" }),
        50,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function complete() {
    setBusy(true);
    setError("");
    try {
      const updated = await api("complete", {
        lessonId,
        duration: Math.max(0, Math.floor((Date.now() - started.current) / 1000)),
      });
      const current = updated.lessons.findIndex((l: Row) => l.id === lessonId);
      const next = updated.lessons
        .slice(current + 1)
        .find(
          (l: Row) =>
            updated.skills.find((s: Row) => s.id === l.skill_id)?.status !==
            "Locked",
        );
      location.href = next
        ? `/course/${course.id}?lesson=${next.id}`
        : "/map?course=" + course.id;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  async function simulate() {
    setBusy(true);
    try {
      const response = await api("didapt/simulate", {
        skillId: loaded?.lesson.skill_id,
        problem: "misconception",
      });
      setIntervention(response);
      setTimeout(
        () =>
          document
            .getElementById("intervention")
            ?.scrollIntoView({ behavior: "smooth" }),
        100,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (error && !loaded)
    return (
      <div className="empty">
        <p className="error">{error}</p>
        <a href={"/map?course=" + course.id} className="button forest">
          К программе курса
        </a>
      </div>
    );
  if (loaded?.preparation && loaded.preparation.status !== "ready")
    return (
      <LessonPreparation
        lessonId={loaded.lesson.id}
        jobId={loaded.preparation.jobId}
      />
    );
  if (!loaded || !exercise)
    return (
      <div className="page-loading">
        <span className="spinner" /> {preparationMessage}
      </div>
    );
  const c = loaded.course as Course,
    l = loaded.lesson;
  const current = c.lessons.findIndex((k) => k.id === lessonId);
  return (
    <>
      <div className="lesson-toolbar">
        <a href={"/map?course=" + course.id} className="subtle-link">
          <ArrowLeft size={15} /> К программе курса
        </a>
        <div>
          <button
            className="button quiet"
            aria-label="Показать программу курса"
            onClick={() => setOutline((v) => !v)}
          >
            <PanelLeftClose size={17} /> Программа
          </button>
          <button className="button quiet" onClick={() => setFocus((v) => !v)}>
            {focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}{" "}
            {focus ? "Обычный вид" : "Сосредоточиться"}
          </button>
          <button
            className="button quiet"
            aria-label="Открыть наставника"
            onClick={() => setTutor((v) => !v)}
          >
            <PanelRightClose size={17} /> Наставник
          </button>
        </div>
      </div>
      <div
        className={
          "lesson-layout " +
          (!outline || focus ? "no-outline " : "") +
          (!tutor ? "no-tutor" : "")
        }
      >
        {outline && !focus && (
          <aside className="lesson-outline">
            <div className="eyebrow">ПРОГРАММА</div>
            <h3>{course.title}</h3>
            <Meter value={c.progress} label="Пройдено" />
            {c.skills.map((s, i) => (
              <a
                key={s.id}
                href={
                  s.status === "Locked"
                    ? undefined
                    : `/course/${course.id}?lesson=${s.lesson_id}`
                }
                aria-disabled={s.status === "Locked"}
                className={
                  (s.lesson_id === lessonId ? "active " : "") +
                  (s.status === "Locked" ? "locked" : "")
                }
              >
                <span>
                  {c.lessons.find((k) => k.id === s.lesson_id)?.completed ? (
                    <Check size={14} />
                  ) : (
                    i + 1
                  )}
                </span>
                <div>
                  {s.title}
                  <small>{ru(s.status)}</small>
                </div>
              </a>
            ))}
          </aside>
        )}
        <article className="lesson-content">
          {loaded.forecasts?.find((f: Row) => f.exerciseId === exercise.id) && (
            <details className="forecast-card">
              <summary>Прогноз перед заданием</summary>
              {(() => {
                const f = loaded.forecasts.find(
                  (f: Row) => f.exerciseId === exercise.id,
                );
                return (
                  <>
                    <p>
                      {f.probability === null
                        ? "Недостаточно данных"
                        : Math.round(f.probability * 100) +
                          "% — предварительная оценка успеха"}
                    </p>
                    <p>{f.reason}</p>
                    <small>
                      {f.model}. Наблюдений: {f.evidence.observations}. Это
                      предложение, переход к практике открыт.
                    </small>
                  </>
                );
              })()}
            </details>
          )}
          <div className="lesson-kicker">
            <span className="eyebrow">
              Урок {current + 1} из {c.lessons.length}
            </span>
            <span>
              <Clock size={14} /> {l.minutes} мин
            </span>
          </div>
          <h1>{l.title}</h1>
          {loaded.artifacts
            ?.filter((a: Row) => a.status === "active")
            .map((a: Row) => (
              <ArtifactFrame
                key={a.id}
                artifact={a}
                onChanged={() => {
                  void reloadArtifacts().catch((e) => setError(e.message));
                }}
                onResult={(result) => {
                  if (result.score >= 0.6) setPassed(true);
                  void refresh();
                }}
              />
            ))}
          <LessonDiagrams
            key={`diagrams-${l.id}`}
            lessonId={l.id}
            initial={loaded.diagrams}
            courseId={l.course_id}
          />
          {loaded.didaptAvailable && (
            <DidaptPanel
              key={`didapt-${l.id}`}
              lessonId={l.id}
              initial={loaded.didapt}
              onResult={(result) => {
                if (result.score >= 0.6) setPassed(true);
                refresh().catch(() => {});
              }}
            />
          )}
          <CourseGlossary
            courseId={l.course_id}
            lessonId={l.id}
            onHelp={(prompt) => {
              setExternalPrompt(prompt);
              setTutor(true);
            }}
          >
            <ActiveLesson
              key={l.id}
              lesson={l}
              edition={loaded.lessonEdition}
              explanationRequest={explanationRequest}
              study={{
                ...loaded.study,
                state: {
                  ...loaded.study?.state,
                  ...(autoPractice ? { stage: 4 } : {}),
                },
              }}
              exercise={exercise}
              alternatives={l.exercises}
              coachingEnabled={loaded.features?.adaptiveTasks !== false}
              started={started.current}
              passed={passed}
              onStage={setLearningStage}
              onResult={(result, countsForCompletion = true) => {
                if (countsForCompletion && result.score >= 0.6) setPassed(true);
                if (result.intervention) setIntervention(result.intervention);
                refresh().catch(() => {});
              }}
            />
          </CourseGlossary>
          {intervention && (
            <section id="intervention" className="intervention">
              <div className="didapt-label">
                <Sparkles size={19} />{" "}
                {intervention.source === "simulated"
                  ? "ДЕМОНСТРАЦИЯ DIDAPT"
                  : "ДОПОЛНИТЕЛЬНОЕ ОБЪЯСНЕНИЕ"}
              </div>
              <h3>{ru(intervention.action)}</h3>
              <p>{ru(intervention.problem)}</p>
              <details>
                <summary>Почему появилось это объяснение</summary>
                <p>{ru(intervention.rationale)}</p>
                <small>
                  Уверенность {Math.round(intervention.confidence * 100)}%
                </small>
              </details>
              {intervention.action === "Micro Lesson" && (
                <a className="button forest" href={"/map?course=" + course.id}>
                  Открыть дополнительный урок по основам
                </a>
              )}
              <Sandbox
                id={intervention.component.id}
                config={intervention.component.config}
              />
              <button className="button quiet" onClick={() => practice()}>
                <Target size={16} /> Решить самостоятельно
              </button>
            </section>
          )}
          <div className="lesson-bottom" hidden={learningStage < 4}>
            <button
              className="button quiet"
              onClick={() => {
                setTutor(true);
                setExternalPrompt("Помоги разобраться: " + l.title);
              }}
            >
              <Sparkles size={16} /> Спросить наставника
            </button>
            <button
              className="button quiet"
              onClick={() => practice()}
              disabled={busy}
            >
              <Target size={16} /> Ещё задание
            </button>
            <button
              className="button forest"
              onClick={complete}
              disabled={busy || !passed}
            >
              {busy
                ? "Сохраняем…"
                : current < c.lessons.length - 1
                  ? "Завершить и перейти дальше"
                  : "Завершить курс"}{" "}
              <Check size={16} />
            </button>
          </div>
          {!passed && learningStage >= 4 && (
            <p className="completion-note">
              Выполните задание, чтобы перейти к следующему уроку.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {false && labEnabled && (
            <button className="demo-trigger" disabled={busy} onClick={simulate}>
              <Beaker size={14} /> Смоделировать затруднение
            </button>
          )}
        </article>
        {tutor && (
          <Tutor
            courseId={course.id}
            lessonId={lessonId}
            externalPrompt={externalPrompt}
            onConsumed={() => setExternalPrompt("")}
            onPractice={() => practice()}
            onLessonEdited={(edition) => {
              if (edition.lessonId !== lessonId) return;
              setLoaded((current) => current?.lesson?.id === edition.lessonId
                ? { ...current, lessonEdition: edition }
                : current);
              setExplanationRequest((count) => count + 1);
            }}
            onOpenLessonEdition={() => setExplanationRequest((count) => count + 1)}
          />
        )}
      </div>
      {selection && (
        <div className="selection-tools">
          <span>{selection.slice(0, 55)}…</span>
          {[
            "Объясни",
            "Объясни проще",
            "Покажи пример",
            "Покажи на схеме",
            "Спросить наставника",
            "Дай задание",
          ].map((action) => (
            <button
              key={action}
              onClick={() => {
                setSelection("");
                if (action === "Дай задание") {
                  practice(selection);
                  return;
                }
                setTutor(true);
                setExternalPrompt(`${action}: ${selection}`);
              }}
            >
              {action}
            </button>
          ))}
          <button
            aria-label="Закрыть действия с фрагментом"
            onClick={() => setSelection("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </>
  );
}
function Today({ data }: { data: Row }) {
  return (
    <>
      <Heading
        eyebrow="ПЛАН НА СЕГОДНЯ"
        title="Ваш следующий шаг"
        description="Уроки и повторение с учётом того, что вы уже прошли."
      />
      <div className="today-page-grid">
        <section className="daily-plan">
          <div className="daily-plan-top">
            <Compass size={26} />
            <h2>Сегодня в плане</h2>
            <span>{data.plan.minutes} минут</span>
          </div>
          {data.plan.items.length ? (
            data.plan.items.map((i: Row, index: number) => (
              <a
                key={index}
                className="daily-task"
                href={`/course/${i.course_id}?lesson=${i.lesson_id}${i.kind !== "lesson" ? "&practice=1" : ""}`}
              >
                <span className="task-icon">
                  {i.kind === "review" ? (
                    <RotateCcw size={20} />
                  ) : (
                    <BookOpen size={20} />
                  )}
                </span>
                <div>
                  <span className="eyebrow">
                    {i.kind === "review"
                      ? "ПОВТОРЕНИЕ"
                      : i.kind === "practice"
                        ? "ПРАКТИКА"
                        : "НОВЫЙ УРОК"}
                  </span>
                  <h3>{i.title}</h3>
                  <p>
                    {i.kind === "review"
                      ? "Повторите тему, чтобы лучше её запомнить."
                      : i.kind === "practice"
                        ? "Попробуйте решить задание самостоятельно."
                        : "Перейдите к следующей теме курса."}
                  </p>
                </div>
                <span>{i.minutes} мин</span>
                <ChevronRight size={19} />
              </a>
            ))
          ) : (
            <div className="empty">
              <p>
                Уроки пройдены. Выберите тему для повторения или новый курс.
              </p>
              <a href="/courses" className="button forest">
                Открыть мои курсы
              </a>
            </div>
          )}
        </section>
        <aside className="reflection-card">
          <div className="didapt-label">
            <Sparkles size={18} /> КАК СОСТАВЛЕН ПЛАН
          </div>
          <h2>Повторение в нужный момент</h2>
          <p>
            Темы возвращаются к повторению через определённые интервалы. Новые
            уроки открываются после необходимых основ.
          </p>
          <p>
            Ответы и использование подсказок помогают выбрать дату следующего
            повторения.
          </p>
          <a href="/analytics" className="subtle-link">
            Посмотреть прогресс <ArrowUpRight size={16} />
          </a>
        </aside>
      </div>
      <div className="section-heading">
        <h2>Что стоит повторить</h2>
      </div>
      <div className="weak-skills">
        {data.analytics.skills
          .filter((s: Row) => s.mastery < 60)
          .map((s: Row) => (
            <div className="card" key={s.id}>
              <h3>{s.title}</h3>
              <Meter value={s.mastery} label="Освоение" />
              <a
                className="button quiet"
                href={
                  "/map?course=" +
                  data.courses.find((c: Course) =>
                    c.skills.some((k) => k.id === s.id),
                  )?.id
                }
              >
                Открыть в программе
              </a>
            </div>
          ))}
        {!data.analytics.skills.some((s: Row) => s.mastery < 60) && (
          <p className="muted">
            Выполните несколько заданий — здесь появятся темы для повторения.
          </p>
        )}
      </div>
    </>
  );
}
function Analytics({ data }: { data: Row }) {
  const max = Math.max(10, ...data.weekly.map((w: Row) => w.minutes));
  return (
    <>
      <Heading
        eyebrow="ВАШ ПРОГРЕСС"
        title="Как продвигается обучение"
        description="Прогресс по результатам практики и самостоятельных ответов."
      />
      <div className="analytics-metrics">
        {[
          {
            title: "Время обучения",
            value: data.totalMinutes + " мин",
            icon: Clock,
          },
          { title: "Освоение", value: data.mastery + "%", icon: Target },
          {
            title: "Оценка запоминания",
            value: data.retention + "%",
            icon: RotateCcw,
          },
          {
            title: "Точность ответов",
            value: data.accuracy + "%",
            icon: CheckCircle2,
          },
        ].map((s) => (
          <div className="card" key={s.title}>
            <s.icon size={20} />
            <small>{s.title}</small>
            <strong>{s.value}</strong>
          </div>
        ))}
      </div>
      <div className="analytics-grid">
        <section className="card">
          <div className="section-label">
            <h2>Обучение за неделю</h2>
            <span className="pill">Последние 7 дней</span>
          </div>
          <div className="activity-chart">
            {data.weekly.map((w: Row) => (
              <div key={w.date}>
                <span>{w.minutes} мин</span>
                <i
                  style={{
                    height: Math.max(3, (w.minutes / max) * 150) + "px",
                  }}
                />
                <small>{w.label}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <div className="section-label">
            <h2>Освоение тем</h2>
            <Network size={20} />
          </div>
          {data.skills.length ? (
            data.skills.slice(0, 7).map((s: Row) => (
              <div className="skill-mastery" key={s.id}>
                <Meter value={s.mastery} label={s.title} />
                <small>
                  Достоверность оценки: {Math.round(s.confidence * 100)}%
                </small>
              </div>
            ))
          ) : (
            <p className="empty">
              Выполните первое задание, чтобы увидеть оценку освоения.
            </p>
          )}
        </section>
      </div>
      <section className="card adaptation-summary">
        <Sparkles size={23} />
        <div>
          <h3>{data.history.length} дополнительных объяснений</h3>
          <p>
            {data.history.filter((h: Row) => h.after_metrics).length} измеренных
            результатов · {data.attempts} наблюдений по практике
          </p>
        </div>
        <a className="button quiet" href="/history">
          Открыть историю
        </a>
      </section>
    </>
  );
}
function HistoryPage({ history }: { history: Row[] }) {
  return (
    <>
      <Heading
        eyebrow="ИСТОРИЯ ОБУЧЕНИЯ"
        title="Как менялась ваша программа"
        description="Дополнительные объяснения и задания по результатам обучения."
      />
      {!history.length && (
        <div className="empty-state-card">
          <Sparkles size={35} />
          <h2>История пока пуста</h2>
          <p>
            Если в задании возникнут трудности, Didapt предложит дополнительное
            объяснение. Начните с урока.
          </p>
          <a className="button forest" href="/didapt-lab">
            Открыть лабораторию
          </a>
        </div>
      )}
      <div className="history-list">
        {history.map((h) => (
          <article className="history-card" key={h.id}>
            <div className="history-mark">
              <Sparkles size={18} />
            </div>
            <div className="history-body">
              <div className="section-label">
                <span className="pill">
                  {h.before_metrics.source === "simulated"
                    ? "Демонстрация"
                    : ru(h.action)}
                </span>
                <small className="muted">
                  {new Date(h.created_at).toLocaleString("ru-RU")}
                </small>
              </div>
              <h2>{h.skill_title}</h2>
              <p>
                <strong>Затруднение:</strong> {ru(h.problem)}
              </p>
              <p>
                <strong>Действие:</strong> {ru(h.action)}
              </p>
              <p>
                <strong>Причина:</strong> {ru(h.rationale)}
              </p>
              <div className="outcome-row">
                <div>
                  <small>Точность до</small>
                  <strong>
                    {Math.round(h.before_metrics.accuracy * 100)}%
                  </strong>
                </div>
                <span>→</span>
                <div>
                  <small>
                    {h.after_metrics ? "Точность после" : "Собираем результаты"}
                  </small>
                  <strong>
                    {h.after_metrics
                      ? Math.round(h.after_metrics.accuracy * 100) + "%"
                      : h.engine_version === 2
                        ? "Ждём самостоятельную проверку"
                        : "Ещё 3 задания"}
                  </strong>
                </div>
                {h.after_metrics && (
                  <div>
                    <small>Подсказок на ответ</small>
                    <strong>
                      {h.before_metrics.hints.toFixed(1)} →{" "}
                      {h.after_metrics.hints.toFixed(1)}
                    </strong>
                  </div>
                )}
              </div>
              <details>
                <summary>Открыть упражнение</summary>
                {h.engine_version === 2 ? (
                  <a
                    className="button quiet"
                    href={`/course/${h.course_id}?lesson=${h.lesson_id}`}
                  >
                    Вернуться в урок
                  </a>
                ) : (
                  h.component_id && (
                    <Sandbox id={h.component_id} config={h.config} />
                  )
                )}
              </details>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
function Profile({ refresh }: { refresh: () => Promise<void> }) {
  const [data, setData] = useState<Row | null>(null),
    [name, setName] = useState(""),
    [style, setStyle] = useState("visual"),
    [minutes, setMinutes] = useState(20),
    [timezone, setTimezone] = useState("Asia/Yakutsk"),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api("profile")
      .then((d) => {
        setData(d);
        setName(d.user.name);
        setStyle(d.profile.style);
        setMinutes(d.profile.minutes);
        setTimezone(d.profile.timezone);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await api("profile", { name, style, minutes, timezone });
      await refresh();
      setMessage("Настройки обучения сохранены.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!data) return <p className="empty">{error || "Загружаем профиль…"}</p>;
  return (
    <>
      <Heading eyebrow="ВАШЕ ОБУЧЕНИЕ" title="Настройки обучения" />
      <div className="profile-grid">
        <section className="card profile-summary">
          <span className="avatar large">{data.user.name[0]}</span>
          <h2>{data.user.name}</h2>
          <p className="muted">Ваш учебный профиль</p>
          <span className="pill">
            Уровень {Math.floor(data.user.xp / 150) + 1} · {data.user.xp} XP
          </span>
          <Meter
            value={((data.user.xp % 150) / 150) * 100}
            label="До следующего уровня"
          />
          <div className="profile-facts">
            <span>
              <Flame size={16} />
              {data.user.streak} дн. подряд
            </span>
            <span>
              <Clock size={16} />
              {data.analytics.totalMinutes} минут
            </span>
            <span>
              <Network size={16} />
              {data.analytics.skills.length} тем с практикой
            </span>
          </div>
          <p className="profile-save-note">
            <CheckCircle2 size={16} /> Прогресс сохраняется автоматически
          </p>
        </section>
        <form className="card profile-form" onSubmit={save}>
          <h2>Как вам удобно учиться</h2>
          <label>
            Ваше имя
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={70}
            />
          </label>
          <label>
            Предпочитаемый формат
            <select value={style} onChange={(e) => setStyle(e.target.value)}>
              <option value="visual">Схемы и примеры</option>
              <option value="practical">Практика и проекты</option>
              <option value="reading">Чтение и разбор</option>
            </select>
          </label>
          <label>
            Минут в день
            <input
              type="number"
              min={5}
              max={180}
              value={minutes}
              onChange={(e) => setMinutes(+e.target.value)}
              required
            />
          </label>
          <label>
            Часовой пояс
            <input
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              required
            />
          </label>
          <button className="button forest" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить настройки"}
          </button>
          {message && (
            <p className="success-message" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </form>
      </div>
      <div className="section-heading">
        <h2>Достижения</h2>
        <Trophy size={22} />
      </div>
      <div className="achievement-grid">
        {data.achievements.map((a: Row) => (
          <div
            className={"card achievement " + (a.earned_at ? "earned" : "")}
            key={a.id}
          >
            <Trophy size={28} />
            <h3>{a.title}</h3>
            <p>{a.description}</p>
            <span className="pill">
              {a.earned_at ? "Получено" : "В процессе"}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
function Lab({ courses, enabled }: { courses: Course[]; enabled: boolean }) {
  const [courseId, setCourseId] = useState(courses[0]?.id || ""),
    [skillId, setSkillId] = useState(courses[0]?.skills[0]?.id || ""),
    [problem, setProblem] = useState("misconception"),
    [level, setLevel] = useState("beginner"),
    [mistakes, setMistakes] = useState(
      "Повторяет одно и то же ошибочное предположение",
    ),
    [result, setResult] = useState<Row | null>(null),
    [versions, setVersions] = useState<Row[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [type, setType] = useState("VectorPlayground");
  const course = courses.find((c) => c.id === courseId);
  async function generate() {
    setBusy(true);
    setError("");
    try {
      const r = await api("lab", { skillId, problem, level, mistakes });
      setResult(r);
      setType(r.component.config.type);
      setVersions(await api("versions/" + r.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function revise() {
    if (!result) return;
    setBusy(true);
    try {
      const r = await api(`components/${result.component.id}/revise`, { type });
      setResult({ ...result, component: r });
      setVersions(await api("versions/" + result.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function rollback(v: Row) {
    if (!result) return;
    const r = await api(`components/${v.id}/rollback`, {});
    setResult({ ...result, component: r });
    setVersions(await api("versions/" + result.id));
  }
  if (!enabled)
    return (
      <div className="empty">
        <h2>Лаборатория Didapt отключена.</h2>
        <p>Демонстрационные инструменты доступны в настройках сервера.</p>
      </div>
    );
  return (
    <>
      <Heading
        eyebrow="ЛАБОРАТОРИЯ DIDAPT"
        title="Дополнительные упражнения"
        description="Выберите затруднение, чтобы посмотреть, какое объяснение предложит система."
      />
      <div className="lab-layout">
        <section className="card lab-controls">
          <h2>Контекст обучения</h2>
          <label>
            Курс
            <select
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setSkillId(
                  courses.find((c) => c.id === e.target.value)!.skills[0].id,
                );
              }}
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Тема
            <select
              value={skillId}
              onChange={(e) => setSkillId(e.target.value)}
            >
              {course?.skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Уровень ученика
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="beginner">С нуля</option>
              <option value="intermediate">Знаю основы</option>
              <option value="advanced">Продвинутый</option>
            </select>
          </label>
          <label>
            Ситуация
            <select
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
            >
              <option value="misconception">
                Повторяющиеся ошибки в понимании
              </option>
              <option value="hints">Верно, но с подсказками</option>
              <option value="easy">Быстрый самостоятельный ответ</option>
              <option value="slow">Долгое чтение и сомнения</option>
              <option value="forgetting">Забытая тема</option>
            </select>
          </label>
          <label>
            Предыдущие ошибки
            <textarea
              rows={3}
              value={mistakes}
              onChange={(e) => setMistakes(e.target.value)}
              maxLength={1000}
            />
          </label>
          <button
            className="button forest full-width"
            disabled={busy}
            onClick={generate}
          >
            <Sparkles size={16} />
            {busy ? "Готовим объяснение…" : "Создать объяснение"}
          </button>
          <p className="demo-note">
            Демонстрация не влияет на освоение и опыт. Результат сохраняется с
            отметкой «Демонстрация».
          </p>
          {error && <p className="error">{error}</p>}
        </section>
        <section className="lab-result">
          {!result ? (
            <div className="empty-state-card">
              <Beaker size={38} />
              <h2>Попробуйте другое объяснение</h2>
              <p>Выберите тему и ситуацию, чтобы увидеть работу Didapt.</p>
              <div className="pipeline-preview">
                Наблюдение → Оценка → Выбор → Создание → Проверка → Результат
              </div>
            </div>
          ) : (
            <>
              <div className="card decision-card">
                <div className="section-label">
                  <span className="didapt-label">
                    <Sparkles size={18} /> {ru(result.action)}
                  </span>
                  <span className="pill">
                    {Math.round(result.confidence * 100)}% уверенности
                  </span>
                </div>
                <h2>{ru(result.problem)}</h2>
                <p>{ru(result.rationale)}</p>
                <div className="decision-stats">
                  <div>
                    <small>Ожидаемая польза</small>
                    <strong>
                      {Math.round(result.decision.benefit * 100)}%
                    </strong>
                  </div>
                  <div>
                    <small>Цена отвлечения</small>
                    <strong>{Math.round(result.decision.cost * 100)}%</strong>
                  </div>
                  <div>
                    <small>Оценка действия</small>
                    <strong>{result.decision.score.toFixed(2)}</strong>
                  </div>
                </div>
                <details>
                  <summary>Варианты действий</summary>
                  <table>
                    <thead>
                      <tr>
                        <th>Действие</th>
                        <th>Польза</th>
                        <th>Оценка</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.decision.candidates.map((c: Row) => (
                        <tr key={ru(c.action)}>
                          <td>{ru(c.action)}</td>
                          <td>{c.benefit.toFixed(2)}</td>
                          <td>{c.score.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </div>
              <Sandbox
                key={result.component.id}
                id={result.component.id}
                config={result.component.config}
              />
              <section className="card version-controls">
                <div className="section-label">
                  <h3>Настройки упражнения</h3>
                  <span className="pill">
                    Версия {versions.find((v) => v.active)?.version || 1}
                  </span>
                </div>
                <label>
                  Другой формат
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    {primitiveNames.map((p) => (
                      <option key={p} value={p}>
                        {ru(p)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="button quiet"
                  onClick={revise}
                  disabled={busy}
                >
                  Создать новую версию
                </button>
                <div className="version-list">
                  {versions.map((v) => (
                    <button
                      key={v.id}
                      className="pill"
                      disabled={!!v.active}
                      onClick={() => rollback(v)}
                    >
                      v{v.version} · {v.active ? "Активна" : "Восстановить"}
                    </button>
                  ))}
                </div>
                <small className="muted">
                  Проверенная конфигурация · изолированное упражнение ·
                  восстановление версии
                </small>
              </section>
            </>
          )}
        </section>
      </div>
    </>
  );
}
