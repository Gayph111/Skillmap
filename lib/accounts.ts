import { z } from "zod";
import { randomUUID } from "node:crypto";
import { type DB } from "./db";
import { HttpError, passwordHash, passwordMatches, newUser } from "./auth";
import type { Row } from "./types";
export const normalizeLogin = (value: string) =>
  value.normalize("NFKC").trim().toLocaleLowerCase("ru");
const login = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(
    /^[a-zа-яё0-9._-]+$/i,
    "Используйте буквы, цифры, точку, дефис или подчёркивание.",
  );
export function isRegistered(user: Row | null | undefined) {
  return (
    !!user &&
    (!!user.login || (!!user.email && !user.email.endsWith("@skillmap.local")))
  );
}
const registerSchema = z.union([
  z
    .object({
      login,
      password: z.string().min(8).max(200),
      name: z.string().trim().min(2).max(70).optional(),
    })
    .strict(),
  z
    .object({
      email: z.string().email().max(200),
      password: z.string().min(8).max(200),
      name: z.string().trim().min(2).max(70),
    })
    .strict(),
]);
const signInSchema = z.union([
  z
    .object({
      login: z.string().trim().min(3).max(200),
      password: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      email: z.string().email().max(200),
      password: z.string().min(1).max(200),
    })
    .strict(),
]);
export async function registerAccount(
  db: DB,
  raw: unknown,
  existing: Row | null = null,
) {
  const a = registerSchema.parse(raw),
    username = "login" in a ? normalizeLogin(a.login) : null,
    email = "email" in a ? a.email.toLowerCase() : null;
  try {
    return await db.tx(async (tx) => {
      if (
        (username &&
          (await tx.get("SELECT id FROM users WHERE login=?", [username]))) ||
        (email && (await tx.get("SELECT id FROM users WHERE email=?", [email])))
      )
        throw new HttpError(409, "Этот логин уже занят.");
      if (existing && !isRegistered(existing)) {
        await tx.run(
          "UPDATE users SET login=?,email=?,password_hash=?,name=? WHERE id=?",
          [
            username,
            email || existing.email,
            passwordHash(a.password),
            a.name || username || existing.name,
            existing.id,
          ],
        );
        await tx.run("DELETE FROM sessions WHERE user_id=?", [existing.id]);
        return { id: existing.id, upgraded: true };
      }
      const id = await newUser(
        tx,
        email || "account-" + randomUUID() + "@skillmap.local",
        a.name || username!,
        a.password,
      );
      if (username)
        await tx.run("UPDATE users SET login=? WHERE id=?", [username, id]);
      return { id, upgraded: false };
    });
  } catch (e) {
    if (
      (e as any).code === "23505" ||
      String((e as any).code).includes("CONSTRAINT")
    )
      throw new HttpError(409, "Этот логин уже занят.");
    throw e;
  }
}
export async function signInAccount(db: DB, raw: unknown) {
  const a = signInSchema.parse(raw),
    identifier = normalizeLogin("login" in a ? a.login : a.email);
  const user = await db.get(
    "SELECT id,password_hash FROM users WHERE login=? OR LOWER(email)=?",
    [identifier, identifier],
  );
  if (!user || !passwordMatches(a.password, user.password_hash))
    throw new HttpError(401, "Логин или пароль неверны.");
  return user.id as string;
}
