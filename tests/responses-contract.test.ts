import { test } from "node:test";
import assert from "node:assert/strict";
import { CompatibleAIProvider } from "../lib/ai";
import { GatewayError } from "../lib/ai-gateway";
async function mocked(
  run: (requests: any[]) => Promise<void>,
  rejectSchema = false,
) {
  const keys = [
      "AI_API_KEY",
      "AI_BASE_URL",
      "AI_MODEL",
      "AI_PROTOCOL",
      "AI_STRUCTURED_OUTPUT",
    ],
    before = Object.fromEntries(keys.map((k) => [k, process.env[k]])),
    oldFetch = globalThis.fetch,
    requests: any[] = [];
  Object.assign(process.env, {
    AI_API_KEY: "test-placeholder-only",
    AI_BASE_URL: "https://example.test/v1",
    AI_MODEL: "test-model",
    AI_PROTOCOL: "responses",
    AI_STRUCTURED_OUTPUT: "auto",
  });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    if (body.text?.format?.type === "json_object" && !/json/i.test(body.input))
      return Response.json(
        {
          error: {
            message: "Response input messages must contain the word 'json'",
            type: "invalid_request_error",
          },
        },
        { status: 502 },
      );
    if (rejectSchema && requests.length === 1)
      return Response.json(
        {
          error: {
            message: "Unsupported json_schema format",
            type: "invalid_request_error",
          },
        },
        { status: 400 },
      );
    return Response.json({
      id: "resp_test",
      object: "response",
      created_at: 0,
      status: "completed",
      model: "test-model",
      output: [
        {
          id: "msg_test",
          type: "message",
          role: "assistant",
          content: [
            { type: "output_text", text: '{"ok":true}', annotations: [] },
          ],
        },
      ],
    });
  };
  try {
    await run(requests);
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
}
test("Responses JSON object requests contain an explicit JSON instruction in input", () =>
  mocked(async (requests) => {
    const result = await new CompatibleAIProvider().complete(
      "lesson",
      { lesson: { title: "Переменные", content: "Связь имени и значения" } },
      true,
    );
    assert.deepEqual(JSON.parse(result), { ok: true });
    assert.equal(requests[0].text.format.type, "json_object");
    assert.match(requests[0].input, /json/i);
  }));
test("Descriptive schema text is not sent as a JSON Schema object", () =>
  mocked(async (requests) => {
    await new CompatibleAIProvider().complete(
      "planner",
      { schema: "Course: title and topics", goal: "Python" },
      true,
    );
    assert.equal(requests[0].text.format.type, "json_object");
    assert.match(requests[0].input, /json/i);
  }));
test("Native JSON Schema rejection falls back to a valid JSON object request", () =>
  mocked(async (requests) => {
    const schema = {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
      additionalProperties: false,
    };
    await new CompatibleAIProvider().complete("lesson", { schema }, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].text.format.type, "json_schema");
    assert.equal(requests[1].text.format.type, "json_object");
    assert.match(requests[1].input, /json/i);
  }, true));
test("An upstream 504 is reported as an AI timeout", () =>
  mocked(async () => {
    globalThis.fetch = async () => Response.json({ error: { message: "Gateway Timeout" } }, { status: 504 });
    await assert.rejects(
      new CompatibleAIProvider().complete("curriculum_verifier", {}, true),
      (error: unknown) => error instanceof GatewayError && error.code === "timeout",
    );
  }));
