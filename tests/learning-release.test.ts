import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { database } from "../lib/db";
import { registerAccount, signInAccount } from "../lib/accounts";
import { newUser, passwordMatches } from "../lib/auth";
import { topicCatalog, topicSupport } from "../lib/topic-support";
import {
  AIContractError,
  parseModelJSON,
  validateAIContract,
} from "../lib/ai-contract";
import { curriculumReviewSchema } from "../lib/curriculum-contracts";
import { throughAIGateway } from "../lib/ai-gateway";
import { withOperation } from "../lib/operation-context";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import { courseView, enroll } from "../lib/service";
import { DidaptEngine, localIntent } from "../lib/didapt-engine";
import { buildDailyPlan } from "../lib/planning";
import { personalPath } from "../lib/learning-path";
import { personalUI } from "../lib/personal-ui";
process.env.SQLITE_PATH = resolve(".task-work/release-" + randomUUID() + ".db");
delete process.env.DATABASE_URL;
process.env.RUN_MIGRATIONS = "true";
process.env.AI_PROVIDER = "demo";
process.env.DIDAPT_V2_ENABLED = "true";
test("1316 course catalogue programmes distinguish supported, exploratory and unsupported goals", () => {
  assert.equal(topicCatalog.length, 1316);
  assert.equal(new Set(topicCatalog.map((t) => t.id)).size, 1316);
  for (const goal of [
    "Физка ОГЭ",
    "Хочу изучить Python с нуля",
    "Математика ОГЭ",
    "Русский язык",
    "Шахматы для начинающих",
  ])
    assert.equal(topicSupport(goal).status, "supported", goal);
  assert.equal(
    topicSupport("Разработка нарратива для моей игры").status,
    "exploratory",
  );
  assert.equal(topicSupport("Научиться телепортации").status, "unsupported");
  assert.equal(topicSupport("Создать вечный двигатель").status, "unsupported");
  assert.notEqual(
    topicSupport("История идей вечного двигателя").status,
    "unsupported",
  );
  assert.equal(
    topicSupport("Физика загадочной материи XZ_991").status,
    "exploratory",
  );
});
test("Valid 526-character review survives; malformed fields retain specific repair issues", () => {
  const review = {
    verdict: "expert_review",
    issues: [],
    summary: "я".repeat(526),
    expertReviewRequired: true,
  };
  assert.equal(
    validateAIContract(JSON.stringify(review), curriculumReviewSchema).summary
      .length,
    526,
  );
  assert.deepEqual(parseModelJSON('```json\n{"x":1}\n```'), { x: 1 });
  assert.throws(
    () => validateAIContract('{"x":"bad"}', z.object({ x: z.number() })),
    (e: unknown) => e instanceof AIContractError && e.issues[0].path === "x",
  );
});
test("Login upgrade preserves private progress, hashes passwords and rejects duplicate/wrong login", async () => {
  const db = await database(),
    id = await newUser(
      db,
      "learner-" + randomUUID() + "@skillmap.local",
      "Ученик",
      "previous-password",
    );
  await db.run("UPDATE users SET xp=50 WHERE id=?", [id]);
  const existing = await db.get("SELECT * FROM users WHERE id=?", [id]),
    account = await registerAccount(
      db,
      { login: "New.Learner", password: "long-test-password" },
      existing!,
    );
  assert.equal(account.id, id);
  assert.equal(account.upgraded, true);
  assert.equal(
    await signInAccount(db, {
      login: "NEW.LEARNER",
      password: "long-test-password",
    }),
    id,
  );
  const saved = (await db.get("SELECT * FROM users WHERE id=?", [id]))!;
  assert.equal(saved.xp, 50);
  assert.equal(saved.login, "new.learner");
  assert.notEqual(saved.password_hash, "long-test-password");
  assert.ok(passwordMatches("long-test-password", saved.password_hash));
  await assert.rejects(
    registerAccount(db, { login: "NEW.LEARNER", password: "some-password" }),
  );
  await assert.rejects(
    signInAccount(db, { login: "new.learner", password: "wrong" }),
  );
});
test("Registry generation and review retries bypass the raw response cache", async () => {
  const db = await database();
  const userId = await newUser(
    db,
    randomUUID() + "@example.invalid",
    "Тест",
    "test-password",
  );
  for (const role of ["concept_registry", "concept_registry_repair", "consistency_review"]) {
    let attempts = 0;
    const request = () =>
      withOperation({ userId }, () =>
        throughAIGateway(role, { kind: "registry" }, true, async () => ({
          content: JSON.stringify({ attempt: ++attempts }),
          provider: "fixture",
        })),
      );
    const first = await request();
    const second = await request();
    assert.equal(attempts, 2);
    assert.notEqual(first.content, second.content);
  }
});

test("Invalid AI contracts are not cached; a valid retry is cached and isolated", async () => {
  const db = await database(),
    id = await newUser(
      db,
      randomUUID() + "@example.invalid",
      "Тест",
      "test-password",
    );
  let calls = 0;
  const input = { test: randomUUID() },
    schema = z.object({ value: z.number() });
  const run = () =>
    withOperation({ userId: id, traceId: randomUUID() }, () =>
      throughAIGateway(
        "curriculum_critic",
        input,
        true,
        async () => ({
          content: JSON.stringify({ value: ++calls === 1 ? "bad" : 7 }),
          provider: "test-provider",
        }),
        "release-test",
        (s) => {
          validateAIContract(s, schema);
        },
      ),
    );
  await assert.rejects(run, AIContractError);
  assert.equal(
    (await db.get(
      "SELECT COUNT(*) AS n FROM ai_generation_cache WHERE user_id=?",
      [id],
    ))!.n,
    0,
  );
  assert.equal(JSON.parse((await run()).content).value, 7);
  assert.equal(JSON.parse((await run()).content).value, 7);
  assert.equal(calls, 2);
});
test("Didapt changes real personal route/daily practice and design, persists and rolls back per user", async () => {
  const db = await database(),
    a = await newUser(
      db,
      randomUUID() + "@example.invalid",
      "Тест А",
      "test-password",
    ),
    b = await newUser(
      db,
      randomUUID() + "@example.invalid",
      "Тест Б",
      "test-password",
    );
  await insertCourse(db, "release-algebra", demoCourses.algebra);
  await enroll(db, a, "release-algebra");
  const context = {
    courseId: "release-algebra",
    request: "Сделай больше практики в курсе",
  };
  const result = await DidaptEngine.execute(
    db,
    a,
    { tool: "update_learning_path", goal: context.request },
    context,
  );
  assert.equal(result.status, "applied");
  assert.equal(
    (await courseView(db, "release-algebra", a)).personalPath.config.focus,
    "practice",
  );
  assert.equal(await personalPath(db, b, "release-algebra"), null);
  const daily = await buildDailyPlan(db, a);
  assert.ok(daily.items.some((i) => i.kind === "practice" && i.minutes > 5));
  await DidaptEngine.execute(
    db,
    a,
    { tool: "update_theme", patch: { theme: "dark", navigation: "top" } },
    { ...context, request: "Тёмная тема и меню сверху" },
  );
  assert.equal((await personalUI(db, a)).config.theme, "dark");
  assert.equal((await personalUI(db, b)).config.theme, "light");
  await DidaptEngine.execute(
    db,
    a,
    { tool: "rollback_personal_patch" },
    { ...context, request: "Верни интерфейс" },
  );
  assert.equal((await personalUI(db, a)).config.theme, "light");
  await DidaptEngine.execute(
    db,
    a,
    { tool: "rollback_learning_path" },
    { ...context, request: "Верни маршрут" },
  );
  assert.equal(
    (await personalPath(db, a, "release-algebra"))!.config.focus,
    "balanced",
  );
  assert.equal(
    localIntent("Больше практики")!.operations[0].tool,
    "update_learning_path",
  );
  assert.equal(
    localIntent("Сделай больше практики в курсе")!.operations[0].tool,
    "update_learning_path",
  );
});
