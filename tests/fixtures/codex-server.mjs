// Protocol-only fixture. It never contacts OpenAI or reads authentication files.
import { createInterface } from "node:readline";
const mode = process.argv[2];
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const reply = (id, result) => send({ id, result });
function finish(text = "A real transport response.") {
  send({
    method: "item/completed",
    params: {
      threadId: "fixture-thread",
      item: { type: "agentMessage", text: JSON.stringify({ text }) },
    },
  });
  send({
    method: "turn/completed",
    params: {
      threadId: "fixture-thread",
      turn: { status: "completed", error: null },
    },
  });
}
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === 200) {
    finish(m.error ? "tool request rejected" : "unsafe tool request accepted");
    return;
  }
  if (m.method === "initialize") reply(m.id, {});
  if (m.method === "account/read")
    reply(m.id, {
      account:
        mode === "signed-out" ? null : { type: "chatgpt", planType: "plus" },
    });
  if (m.method === "model/list")
    reply(m.id, { data: [{ model: "account-default", isDefault: true }] });
  if (m.method === "config/read")
    reply(m.id, { config: { mcp_servers: { fixture: { enabled: true } } } });
  if (m.method === "thread/start") {
    const p = m.params;
    if (
      !p.ephemeral ||
      p.environments.length ||
      p.runtimeWorkspaceRoots.length ||
      p.sandbox !== "read-only" ||
      p.config["mcp_servers.fixture.enabled"] !== false ||
      p.config["features.shell_tool"] !== false ||
      p.config["features.plugins"] !== false ||
      p.config["model_providers.skillmap_http.supports_websockets"] !== false ||
      p.modelProvider !== "skillmap_http"
    ) {
      send({
        id: m.id,
        error: { code: -1, message: "Unsafe client configuration" },
      });
    } else reply(m.id, { thread: { id: "fixture-thread" } });
  }
  if (m.method === "turn/start") {
    if (m.params.environments?.length !== 0) {
      send({
        id: m.id,
        error: { code: -1, message: "Environment access must be disabled" },
      });
      return;
    }
    reply(m.id, { turn: { id: "fixture-turn" } });
    if (mode === "rate-limit") {
      send({
        method: "error",
        params: {
          threadId: "fixture-thread",
          turnId: "fixture-turn",
          willRetry: false,
          error: {
            codexErrorInfo: "usageLimitExceeded",
            message: "sensitive-internal-fixture-error",
          },
        },
      });
      return;
    }
    if (mode === "direct-schema") {
      const valid =
        m.params.outputSchema.required.includes("score") &&
        m.params.outputSchema.properties.correctParts.type === "string";
      send({
        method: "item/completed",
        params: {
          threadId: "fixture-thread",
          item: {
            type: "agentMessage",
            text: JSON.stringify({
              score: valid ? 1 : 0,
              correctParts: "Correct reasoning.",
              mistakes: "",
              cause: "",
              nextStep: "Try a new example.",
              errorType: "none",
            }),
          },
        },
      });
      send({
        method: "turn/completed",
        params: {
          threadId: "fixture-thread",
          turn: { status: "completed", error: null },
        },
      });
      return;
    }
    if (mode === "timeout") return;
    if (mode === "failed") {
      send({
        method: "turn/completed",
        params: {
          threadId: "fixture-thread",
          turn: {
            status: "failed",
            error: { message: "sensitive-internal-fixture-error" },
          },
        },
      });
    } else if (mode === "approval") {
      send({
        id: 200,
        method: "item/fileChange/requestApproval",
        params: { threadId: "fixture-thread" },
      });
    } else if (mode === "bad-json") finish("not valid JSON");
    else
      finish(
        mode === "json"
          ? JSON.stringify({
              approved: true,
              reason: "Matches the teaching contract.",
            })
          : "A real transport response.",
      );
  }
});
