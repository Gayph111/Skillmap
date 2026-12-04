import { test } from "node:test";
import assert from "node:assert/strict";
import { aiWithFallback, planCourse, rolePrompts } from "../lib/ai";
test("Provider failure falls back without requiring credentials or leaking provider errors", async () => {
  const keys = [
    "AI_PROVIDER",
    "AI_PROTOCOL",
    "AI_ALLOW_DEMO_FALLBACK",
    "AI_BASE_URL",
    "AI_MODEL",
  ];
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    AI_PROVIDER: "api",
    AI_PROTOCOL: "chat",
    AI_ALLOW_DEMO_FALLBACK: "true",
    AI_BASE_URL: "https://example.test/v1",
    AI_MODEL: "test-model",
  });
  const oldKey = process.env.AI_API_KEY;
  const oldFetch = globalThis.fetch;
  process.env.AI_API_KEY = "test-only-not-a-real-key";
  globalThis.fetch = async () =>
    new Response("temporarily unavailable", { status: 503 });
  try {
    const result = await aiWithFallback("tutor", {
      message: "Help me",
      course: { title: "Python" },
      lesson: {
        title: "Variables",
        content: "Variables bind names to values.",
      },
    });
    assert.equal(result.provider, "demo-fallback");
    assert.ok(result.content.includes("Variables"));
    assert.ok(!result.content.includes("test-only-not-a-real-key"));
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
  }
});
test("Malformed course JSON recovers to a valid curated course", async () => {
  const keys = [
    "AI_PROVIDER",
    "AI_PROTOCOL",
    "AI_ALLOW_DEMO_FALLBACK",
    "AI_BASE_URL",
    "AI_MODEL",
  ];
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    AI_PROVIDER: "api",
    AI_PROTOCOL: "chat",
    AI_ALLOW_DEMO_FALLBACK: "true",
    AI_BASE_URL: "https://example.test/v1",
    AI_MODEL: "test-model",
  });
  const oldKey = process.env.AI_API_KEY;
  const oldFetch = globalThis.fetch;
  process.env.AI_API_KEY = "test-only";
  globalThis.fetch = async () =>
    Response.json({
      choices: [{ message: { content: '{"title":"Incomplete"}' } }],
    });
  try {
    const planned = await planCourse({ goal: "Learn Blender" });
    assert.equal(planned.provider, "demo-fallback");
    assert.equal(planned.course.topics.length, 8);
    assert.ok(planned.course.topics.every((t) => t.body.length >= 100));
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
  }
});
test("Each AI role has a distinct scoped prompt", () => {
  const prompts = Object.values(rolePrompts);
  assert.equal(new Set(prompts).size, prompts.length);
  assert.match(rolePrompts.lesson_coaching, /Mistake: show an actual plausible mistaken action/);
  assert.match(rolePrompts.lesson_coaching, /Teach: ask the learner to justify a specific decision/);
});
