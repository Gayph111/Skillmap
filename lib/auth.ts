import {
  scryptSync,
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
import { database, type DB } from "./db";
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function passwordMatches(password: string, stored: string) {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const supplied = scryptSync(password, salt, 64);
  const expected = Buffer.from(key, "hex");
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}
export async function currentUser() {
  const token = (await cookies()).get("skillmap_session")?.value;
  if (!token) return null;
  const db = await database();
  const user = await db.get(
    "SELECT u.id,u.email,u.login,u.name,u.xp,u.streak,u.created_at,u.last_active FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?",
    [hash(token), Date.now()],
  );
  return user || null;
}
export async function requireUser() {
  const user = await currentUser();
  if (!user)
    throw new HttpError(401, "Sign in to keep your learning progress.");
  if (
    process.env.REQUIRE_ACCOUNT === "true" &&
    !user.login &&
    user.email.endsWith("@skillmap.local")
  )
    throw new HttpError(401, "Войдите в аккаунт, чтобы продолжить обучение.");
  return user;
}
const learningSessionSeconds = 365 * 86400;
async function setSessionCookie(token: string, maxAge: number) {
  (await cookies()).set("skillmap_session", token, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true" || process.env.VERCEL === "1",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}
export async function createSession(userId: string, maxAge = 30 * 86400) {
  const token = randomBytes(32).toString("hex");
  const db = await database();
  await db.tx(async (tx) => {
    await tx.run("DELETE FROM sessions WHERE expires_at<?", [Date.now()]);
    await tx.run(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
      [hash(token), userId, Date.now() + maxAge * 1000],
    );
  });
  await setSessionCookie(token, maxAge);
}
// An anonymous learning profile has the same private ownership boundaries as a
// registered learner. Existing sessions are reused, never replaced by a shared user.
export async function openLearningWorkspace() {
  const existing = await currentUser();
  const db = await database();
  if (existing) {
    const token = (await cookies()).get("skillmap_session")!.value;
    await db.tx((tx) =>
      tx.run("UPDATE sessions SET expires_at=? WHERE token_hash=?", [
        Date.now() + learningSessionSeconds * 1000,
        hash(token),
      ]),
    );
    await setSessionCookie(token, learningSessionSeconds);
    return existing;
  }
  const id = randomUUID();
  await db.tx(async (tx) => {
    await tx.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, `learner-${id}@skillmap.local`, "Ученик", "disabled", Date.now()],
    );
    await tx.run("INSERT INTO profiles(user_id) VALUES(?)", [id]);
  });
  await createSession(id, learningSessionSeconds);
  return (await db.get(
    "SELECT id,email,login,name,xp,streak,created_at,last_active FROM users WHERE id=?",
    [id],
  ))!;
}
export async function logout() {
  const jar = await cookies();
  const token = jar.get("skillmap_session")?.value;
  if (token) {
    const db = await database();
    await db.tx((tx) =>
      tx.run("DELETE FROM sessions WHERE token_hash=?", [hash(token)]),
    );
  }
  jar.delete("skillmap_session");
}
export async function newUser(
  db: DB,
  email: string,
  name: string,
  password: string,
) {
  const id = randomUUID();
  await db.run(
    "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
    [id, email, name, passwordHash(password), Date.now()],
  );
  await db.run("INSERT INTO profiles(user_id) VALUES(?)", [id]);
  return id;
}
const rates = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, max = 40) {
  const now = Date.now();
  const r = rates.get(key);
  if (r && r.reset > now) {
    r.count++;
    if (r.count > max)
      throw new HttpError(
        429,
        "A little too many requests. Please try again in a minute.",
      );
  } else rates.set(key, { count: 1, reset: now + 60000 });
  if (rates.size > 10000)
    for (const [k, v] of rates) if (v.reset < now) rates.delete(k);
}
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (
    origin &&
    origin !==
      (process.env.APP_ORIGIN ||
        new URL(request.url).protocol +
          "//" +
          (request.headers.get("host") || new URL(request.url).host))
  )
    throw new HttpError(
      403,
      "This request must come from your SkillMap workspace.",
    );
  if (request.headers.get("sec-fetch-site") === "cross-site")
    throw new HttpError(403, "Cross-site writes are blocked.");
}
