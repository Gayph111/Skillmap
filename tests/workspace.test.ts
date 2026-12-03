import { prepareTestAnswer } from "./helpers/learning";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = process.env.TEST_URL || "http://127.0.0.1:3001";
async function call(path: string, body?: unknown, cookie = "", origin = base) {
  await prepareTestAnswer(base, path, body, cookie, origin);
  const response = await fetch(`${base}/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, data: await response.json() };
}
test("Root opens learning and account page offers login/password", async () => {
  const root = await fetch(base + "/", { redirect: "manual" });
  assert.equal(root.status, 307);
  assert.equal(root.headers.get("location"), "/dashboard");
  const auth = await fetch(base + "/auth");
  assert.equal(auth.status, 200);
  assert.match(await auth.text(), /Логин/);
});
test("Passwordless workspace persists progress, reuses the existing session and isolates browsers", async () => {
  const opened = await call("workspace", {});
  assert.equal(opened.response.status, 200);
  assert.equal(opened.data.user.name, "Ученик");
  const setCookie = opened.response.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=lax/i);
  assert.match(setCookie, /Max-Age=31536000/i);
  const cookie = setCookie.split(";")[0],
    id = opened.data.user.id;
  const initial = await call("dashboard", undefined, cookie);
  assert.equal(initial.data.courses.filter((c: any) => c.enrolled).length, 0);
  await call("courses/python/enroll", {}, cookie);
  assert.equal(
    (
      await call(
        "attempts",
        {
          exerciseId: "python-e0",
          requestId: randomUUID(),
          answer: "5",
          hints: 0,
          latency: 25,
          readTime: 65,
          confidence: 0.7,
        },
        cookie,
      )
    ).data.score,
    1,
  );
  const completion = await call(
    "complete",
    { lessonId: "python-l0", duration: 180 },
    cookie,
  );
  assert.equal(completion.response.status, 200);
  const reopened = await call("workspace", {}, cookie);
  assert.equal(reopened.data.user.id, id);
  assert.equal(reopened.data.user.xp, 50);
  assert.equal(
    reopened.response.headers.get("set-cookie")!.split(";")[0],
    cookie,
  );
  const restored = await call("dashboard", undefined, cookie);
  assert.equal(
    restored.data.courses.find((c: any) => c.id === "python").progress,
    10,
  );
  const other = await call("workspace", {});
  assert.notEqual(other.data.user.id, id);
  assert.equal(other.data.user.xp, 0);
  const otherCookie = other.response.headers.get("set-cookie")!.split(";")[0];
  const practice = await call(
    "practice",
    {
      lessonId: "python-l0",
      selection: "Переменная связывает имя и значение.",
    },
    cookie,
  );
  assert.equal(practice.response.status, 200);
  const foreignAttempt = await call(
    "attempts",
    {
      exerciseId: practice.data.id,
      requestId: randomUUID(),
      answer: "5",
      hints: 0,
      latency: 25,
      readTime: 65,
      confidence: 0.7,
    },
    otherCookie,
  );
  assert.equal(foreignAttempt.response.status, 404);
});
test("Automatic entry still rejects foreign writes and cannot select another user's profile", async () => {
  assert.equal(
    (await call("workspace", {}, "", "https://untrusted.example")).response
      .status,
    403,
  );
  assert.equal(
    (await call("workspace", { userId: "someone-else" })).response.status,
    400,
  );
  assert.equal((await call("dashboard")).response.status, 401);
});

test("A fresh device can sign in on its first request and owns a separate persistent session", async () => {
  const login = "device-" + randomUUID().slice(0, 8),
    password = randomUUID();
  const registered = await call("auth/register", { login, password });
  assert.equal(registered.response.status, 200);
  const firstCookie = registered.response.headers
    .get("set-cookie")!
    .split(";")[0];
  const first = await call("dashboard", undefined, firstCookie);
  const signedIn = await call("auth/login", { login, password });
  assert.equal(signedIn.response.status, 200);
  const secondCookie = signedIn.response.headers
    .get("set-cookie")!
    .split(";")[0];
  assert.notEqual(firstCookie, secondCookie);
  const second = await call("dashboard", undefined, secondCookie);
  assert.equal(second.response.status, 200);
  assert.equal(second.data.user.id, first.data.user.id);
  assert.equal(
    (await call("auth/logout", {}, firstCookie)).response.status,
    200,
  );
  assert.equal(
    (await call("dashboard", undefined, firstCookie)).response.status,
    401,
  );
  assert.equal(
    (await call("dashboard", undefined, secondCookie)).data.user.id,
    first.data.user.id,
  );
  assert.equal(
    (await call("auth/logout", {}, secondCookie)).response.status,
    200,
  );
});
