import { test } from "node:test";
import assert from "node:assert/strict";
import { aiWithFallback, planCourse, rolePrompts } from "../lib/ai";
test("Provider failure falls back without requiring credentials or leaking provider errors", async () => {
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
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
  }
});
test("Malformed course JSON recovers to a valid curated course", async () => {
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
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
  }
});
test("Each AI role has a distinct scoped prompt", () => {
  assert.equal(Object.keys(rolePrompts).length, 20);
  assert.equal(new Set(Object.values(rolePrompts)).size, 20);
});
