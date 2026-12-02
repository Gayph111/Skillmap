"use client";
import { useEffect, useState } from "react";
import { api, SkillMap } from "./ui";
import { DidaptProgress } from "./didapt-progress";
import { Tutor } from "./tutor";
import { notifyPersonalChange, RealProgressChart } from "./personal-runtime";
import type { Row, Course } from "@/lib/types";
import { ArtifactFrame } from "./artifact-frame";
export function DidaptControl({
  data,
  courseId,
}: {
  data: Row;
  courseId?: string;
}) {
  const [ui, setUI] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<Row | null>(null),
    [code, setCode] = useState(""),
    [incoming, setIncoming] = useState("");
  const [artifacts, setArtifacts] = useState<Row[]>([]);
  const [erase, setErase] = useState(false);
  async function download() {
    setError("");
    try {
      const data = await api("personal-data"),
        url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], {
            type: "application/json",
          }),
        ),
        a = document.createElement("a");
      a.href = url;
      a.download = "skillmap-personal-runtime.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const [selected, setSelected] = useState(courseId || "");
  useEffect(() => {
    if (courseId) setSelected(courseId);
  }, [courseId]);
  const course =
    data.courses.find((c: Course) => c.id === selected && c.enrolled) ||
    data.courses.find((c: Course) => c.enrolled);
  async function load() {
    setUI(await api("personal-ui"));
    setArtifacts(await api("artifacts"));
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
    const listener = () => load().catch((e) => setError(e.message));
    window.addEventListener("skillmap-ui-updated", listener);
    window.addEventListener("skillmap-artifacts-updated", listener);
    return () => {
      window.removeEventListener("skillmap-ui-updated", listener);
      window.removeEventListener("skillmap-artifacts-updated", listener);
    };
  }, []);
  async function action(input: Row) {
    setBusy(true);
    setError("");
    try {
      await api("personal-ui", input);
      notifyPersonalChange();
      await load();
      setPreview(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function device(create: boolean) {
    setBusy(true);
    setError("");
    try {
      if (create) {
        setCode((await api("device/code", {})).code);
      } else {
        await api("device/redeem", { code: incoming.trim() });
        location.href = "/didapt-control";
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="didapt-control">
      <div className="page-heading">
        <div className="eyebrow">ПЕРСОНАЛЬНОЕ ОБУЧЕНИЕ И ИНТЕРФЕЙС</div>
        <h1>Центр DidApt</h1>
        <p>
          Управляйте личным дизайном, тренажёрами, учебными данными и историей
          изменений.
        </p>
      </div>
      <section className="control-card">
        <h2>Попросите обычными словами</h2>
        {course && (
          <label className="control-context">
            Курс для учебных запросов
            <select
              value={course.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {data.courses
                .filter((c: Course) => c.enrolled)
                .map((c: Course) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
            </select>
          </label>
        )}
        <Tutor
          full
          hideLegacy
          courseId={course?.id}
          lessonId={course?.lessons.find((l: Row) => !l.completed)?.id}
        />
      </section>
      {ui && (
        <section className="control-card">
          <h2>Ваш интерфейс</h2>
          <div className="personal-settings-grid">
            {[
              {
                key: "theme",
                label: "Тема",
                options: [
                  ["light", "Светлая"],
                  ["dark", "Тёмная"],
                ],
              },
              {
                key: "palette",
                label: "Палитра",
                options: [
                  ["forest", "Лес"],
                  ["ocean", "Океан"],
                  ["violet", "Фиолетовая"],
                ],
              },
              {
                key: "font",
                label: "Размер текста",
                options: [
                  ["normal", "Обычный"],
                  ["large", "Крупный"],
                  ["xlarge", "Очень крупный"],
                ],
              },
              {
                key: "navigation",
                label: "Навигация",
                options: [
                  ["left", "Слева"],
                  ["top", "Сверху"],
                ],
              },
              {
                key: "density",
                label: "Плотность",
                options: [
                  ["comfortable", "Комфортная"],
                  ["minimal", "Минимальная"],
                ],
              },
            ].map((setting) => (
              <label key={setting.key}>
                {setting.label}
                <select
                  value={ui.config[setting.key]}
                  disabled={busy}
                  onChange={(e) =>
                    action({
                      action: "update",
                      patch: { [setting.key]: e.target.value },
                      revision: ui.revision,
                    })
                  }
                >
                  {setting.options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label className="personal-checkbox">
            <input
              type="checkbox"
              checked={ui.config.focus}
              disabled={busy}
              onChange={(e) =>
                action({
                  action: "update",
                  patch: { focus: e.target.checked },
                  revision: ui.revision,
                })
              }
            />{" "}
            Скрывать отвлекающие элементы во время урока
          </label>
          <div className="personal-actions">
            <button
              className="button quiet"
              disabled={busy || !ui.versionId}
              onClick={() => action({ action: "rollback" })}
            >
              Предыдущий дизайн
            </button>
            <button
              className="button quiet"
              disabled={busy}
              onClick={() => action({ action: "reset" })}
            >
              Стандартный интерфейс
            </button>
          </div>
          <h3>Личные виджеты</h3>
          {ui.config.widgets.length ? (
            ui.config.widgets.map((w: Row) => (
              <div className="widget-row" key={w.id}>
                <span>{w.title}</span>
                <button
                  className="button quiet"
                  disabled={busy}
                  onClick={() =>
                    action({
                      action: "update",
                      revision: ui.revision,
                      patch: {
                        widgets: ui.config.widgets.filter(
                          (v: Row) => v.id !== w.id,
                        ),
                      },
                    })
                  }
                >
                  Убрать виджет
                </button>
              </div>
            ))
          ) : (
            <p>
              Пока нет виджетов. Попросите наставника добавить график прогресса
              на главную.
            </p>
          )}
          <h3>История версий</h3>
          <div className="personal-history">
            {ui.history.map((v: Row) => (
              <article key={v.id}>
                <div>
                  <strong>{v.request}</strong>
                  <p>
                    {new Date(v.created_at).toLocaleString("ru-RU")} ·{" "}
                    {v.status === "preview"
                      ? "Предпросмотр"
                      : v.id === ui.versionId
                        ? "Текущая версия"
                        : "Сохранённая версия"}
                  </p>
                </div>
                <button className="button quiet" onClick={() => setPreview(v)}>
                  Посмотреть
                </button>
                {v.status === "applied" && v.id !== ui.versionId && (
                  <button
                    className="button quiet"
                    disabled={busy}
                    onClick={() =>
                      action({
                        action: "restore",
                        versionId: v.id,
                        revision: ui.revision,
                      })
                    }
                  >
                    Восстановить
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {preview && ui && (
        <section
          className="control-card personal-preview"
          data-theme={preview.config.theme}
        >
          <h2>Предварительный просмотр</h2>
          <p>
            Палитра: {preview.config.palette}. Навигация:{" "}
            {preview.config.navigation === "left" ? "слева" : "сверху"}. Размер
            текста: {preview.config.font}.
          </p>
          <div
            className="preview-lesson"
            style={{
              fontSize:
                preview.config.font === "xlarge"
                  ? 22
                  : preview.config.font === "large"
                    ? 19
                    : 16,
            }}
          >
            <h3>Пример учебного пространства</h3>
            <p>Короткое объяснение, один следующий шаг и практика.</p>
            {preview.config.widgets.map((w: Row) => (
              <div key={w.id}>
                <h4>{w.title}</h4>
                <RealProgressChart
                  points={data.analytics.masteryGrowth || []}
                />
              </div>
            ))}
          </div>
          <div className="personal-actions">
            {preview.status === "preview" && (
              <button
                className="button forest"
                disabled={busy}
                onClick={() =>
                  action({
                    action: "apply-preview",
                    versionId: preview.id,
                    revision: ui.revision,
                  })
                }
              >
                Применить эту версию
              </button>
            )}
            <button className="button quiet" onClick={() => setPreview(null)}>
              Закрыть просмотр
            </button>
          </div>
        </section>
      )}
      {course && (
        <section className="control-card">
          <h2>Навыки и зависимости</h2>
          <SkillMap
            course={course}
            onOpen={(s) =>
              (location.href = `/course/${course.id}?lesson=${s.lesson_id}`)
            }
          />
        </section>
      )}
      <section className="control-card">
        <h2>Ваши тренажёры и компоненты</h2>
        <p>
          Здесь появляются собственные компоненты после генерации и проверки.
          Включение подтверждаете вы; основной урок доступен при любом
          результате проверки.
        </p>
        {artifacts.length ? (
          artifacts.map((a) => (
            <ArtifactFrame
              key={a.id}
              artifact={a}
              onChanged={() => load().catch((e) => setError(e.message))}
            />
          ))
        ) : (
          <p className="personal-empty">
            Компонентов пока нет. Откройте урок и попросите DidApt создать для
            него уникальную мини-игру.
          </p>
        )}
      </section>
      <DidaptProgress />
      <details className="control-card">
        <summary>Личные оформления, компоненты и переписка</summary>
        <p>
          Можно скачать свои версии, исходные спецификации компонентов и
          сообщения ассистента. Удаление ниже вернёт стандартное оформление,
          удалит собственные компоненты и переписку; курсы и результаты практики
          сохранятся.
        </p>
        <div className="personal-actions">
          <button className="button quiet" onClick={download}>
            Скачать личные изменения
          </button>
          <button className="button quiet" onClick={() => setErase(!erase)}>
            Удалить личные изменения
          </button>
        </div>
        {erase && (
          <div>
            <p>
              Удалить историю оформления, компоненты и сообщения без возможности
              восстановления?
            </p>
            <button
              className="button forest"
              disabled={busy}
              onClick={() =>
                action({ action: "erase", confirm: true }).then(() =>
                  setErase(false),
                )
              }
            >
              Подтвердить удаление
            </button>
          </div>
        )}
      </details>
      <details className="control-card">
        <summary>Открыть мой профиль на другом устройстве</summary>
        <p>
          Код связывает другой браузер с вашим профилем на этом же сервере.
          Действует пять минут и используется один раз. Передавайте его только
          своему устройству. Отдельная копия сайта с другой базой не
          синхронизируется сама.
        </p>
        <button
          className="button quiet"
          disabled={busy}
          onClick={() => device(true)}
        >
          Создать код подключения
        </button>
        {code && <output className="device-code">{code}</output>}
        <label>
          Код с другого устройства
          <input
            aria-label="Код подключения профиля"
            value={incoming}
            onChange={(e) => setIncoming(e.target.value)}
            autoComplete="off"
          />
        </label>
        <button
          className="button forest"
          disabled={busy || incoming.trim().length !== 16}
          onClick={() => device(false)}
        >
          Подключить этот браузер
        </button>
      </details>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
