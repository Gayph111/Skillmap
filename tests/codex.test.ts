import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { CodexConnection, CodexError } from "../lib/codex-client";
import { aiProvider, aiWithFallback } from "../lib/ai";
import { codexOutputSchemas } from "../lib/ai-output";

function fixture(mode: string, timeout = 2000) {
  let child: ChildProcessWithoutNullStreams;
  const connection = new CodexConnection(
    process.cwd(),
    timeout,
    (_binary, _args, options) => {
      child = spawn(
        process.execPath,
        [path.resolve("tests/fixtures/codex-server.mjs"), mode],
        { ...options, stdio: ["pipe", "pipe", "pipe"] },
      );
      return child;
    },
  );
  return { connection, stopped: () => child.killed };
}
test("Codex transport uses managed ChatGPT auth, ephemeral restricted threads and structured output", async () => {
  const { connection, stopped } = fixture("json");
  try {
    const result = await connection.complete(
      "Review the concept.",
      { topic: "Vectors" },
      true,
      "review",
    );
    assert.equal(JSON.parse(result).approved, true);
  } finally {
    connection.close();
  }
  assert.equal(stopped(), true);
});
test("Codex transport rejects tool and permission requests", async () => {
  const { connection } = fixture("approval");
  try {
    assert.equal(
      await connection.complete("Explain.", {}, false, "tutor"),
      "tool request rejected",
    );
  } finally {
    connection.close();
  }
});
test("Codex evaluation sends the role schema and preserves typed assessment fields", async () => {
  const { connection } = fixture("direct-schema");
  try {
    const result = JSON.parse(
      await connection.complete(
        "Evaluate.",
        {},
        true,
        "evaluator",
        codexOutputSchemas.evaluator,
      ),
    );
    assert.equal(result.score, 1);
    assert.equal(typeof result.correctParts, "string");
  } finally {
    connection.close();
  }
});
test("A signed-out Codex account cannot silently produce a demo answer", async () => {
  const { connection } = fixture("signed-out");
  try {
    await assert.rejects(
      connection.complete("Explain.", {}, false, "tutor"),
      (e: Error) => e instanceof CodexError && e.code === "login-required",
    );
  } finally {
    connection.close();
  }
});
test("Failed turns and invalid JSON are rejected without exposing internal errors", async () => {
  for (const mode of ["failed", "bad-json"]) {
    const { connection } = fixture(mode);
    try {
      await assert.rejects(
        connection.complete("Return JSON.", {}, true, "review"),
        (e: Error) =>
          e instanceof CodexError && !e.message.includes("sensitive-internal"),
      );
    } finally {
      connection.close();
    }
  }
});
test("A stalled Codex turn times out and its process is stopped", async () => {
  const { connection, stopped } = fixture("timeout", 500);
  try {
    await assert.rejects(
      connection.complete("Explain.", {}, false, "tutor"),
      (e: Error) => e instanceof CodexError && e.code === "timeout",
    );
  } finally {
    connection.close();
  }
  assert.equal(stopped(), true);
});
test("A non-retryable usage error is returned immediately with a safe message", async () => {
  const { connection } = fixture("rate-limit");
  try {
    await assert.rejects(
      connection.complete("Explain.", {}, false, "tutor"),
      (e: Error) =>
        e instanceof CodexError &&
        e.code === "rate-limit" &&
        !e.message.includes("sensitive-internal"),
    );
  } finally {
    connection.close();
  }
});
test("Explicit Codex mode selects the account provider and fails instead of falling back", async () => {
  const old = {
    provider: process.env.AI_PROVIDER,
    bin: process.env.CODEX_BIN,
    fallback: process.env.AI_ALLOW_DEMO_FALLBACK,
  };
  process.env.AI_PROVIDER = "codex";
  process.env.AI_ALLOW_DEMO_FALLBACK = "false";
  process.env.CODEX_BIN = path.resolve("missing-codex-test-binary.exe");
  try {
    assert.equal(aiProvider().name, "codex");
    await assert.rejects(
      aiWithFallback("tutor", { message: "Explain variables." }),
      (e: Error) => e instanceof CodexError,
    );
  } finally {
    for (const [key, value] of [
      ["AI_PROVIDER", old.provider],
      ["CODEX_BIN", old.bin],
      ["AI_ALLOW_DEMO_FALLBACK", old.fallback],
    ]) {
      if (value === undefined) delete process.env[key!];
      else process.env[key!] = value;
    }
  }
});
