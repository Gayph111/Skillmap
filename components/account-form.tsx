"use client";
import { useState } from "react";
import { api } from "./ui";
export function AccountForm() {
  const [mode, setMode] = useState<"login" | "register">("register"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api("auth/" + mode, {
        login: String(fields.get("login") || ""),
        password: String(fields.get("password") || ""),
      });
      const next = new URLSearchParams(location.search).get("next");
      location.assign(
        next && next.startsWith("/") && !next.startsWith("//")
          ? next
          : "/dashboard",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="account-page">
      <a className="brand" href="/">
        SkillMap.ai
      </a>
      <section className="account-card">
        <p className="eyebrow">ВАШЕ ОБУЧЕНИЕ</p>
        <h1>
          {mode === "register" ? "Сохраните свой прогресс" : "С возвращением"}
        </h1>
        <p>
          {mode === "register"
            ? "Создайте логин и пароль. Курсы, заметки и настройки текущего гостевого профиля сохранятся."
            : "Войдите, чтобы продолжить обучение на любом устройстве."}
        </p>
        <div className="tabs">
          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => {
              setMode("register");
              setError("");
            }}
          >
            Регистрация
          </button>
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => {
              setMode("login");
              setError("");
            }}
          >
            Вход
          </button>
        </div>
        <form onSubmit={submit}>
          <label htmlFor="account-login">Логин</label>
          <input
            id="account-login"
            name="login"
            autoComplete="username"
            required
            minLength={3}
            maxLength={mode === "register" ? 32 : 200}
            placeholder="Например, alex2026"
          />
          <label htmlFor="account-password">Пароль</label>
          <input
            id="account-password"
            name="password"
            type="password"
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
            required
            minLength={mode === "register" ? 8 : 1}
            maxLength={200}
            placeholder={
              mode === "register" ? "Не менее 8 символов" : "Ваш пароль"
            }
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button forest full-width"
            type="submit"
            disabled={busy}
          >
            {busy
              ? "Сохраняем…"
              : mode === "register"
                ? "Создать аккаунт"
                : "Войти"}
          </button>
        </form>
        <a className="text-button" href="/dashboard">
          Вернуться к обучению
        </a>
      </section>
    </main>
  );
}
