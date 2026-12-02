import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = process.env.TEST_URL || "http://127.0.0.1:3002";
test("HTTP: assistant changes persist across sessions, isolate two accounts, preview, roll back and export owned data", async () => {
  async function request(
    path: string,
    body?: unknown,
    cookie = "",
    expected = 200,
  ) {
    const r = await fetch(base + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, expected, path + ": " + JSON.stringify(data));
    return { r, data };
  }
  const a = await request("workspace", {}),
    b = await request("workspace", {}),
    cookieA = a.r.headers.get("set-cookie")!.split(";")[0],
    cookieB = b.r.headers.get("set-cookie")!.split(";")[0];
  const message = {
    message: "Сделай фиолетовую тёмную палитру и перенеси навигацию сверху",
    requestId: randomUUID(),
  };
  const changed = (await request("assistant", message, cookieA)).data;
  assert.equal(changed.actions[0].status, "applied");
  assert.equal(
    (await request("assistant", message, cookieA)).data.id,
    changed.id,
  );
  const saved = (await request("personal-ui", undefined, cookieA)).data;
  assert.equal(saved.config.palette, "violet");
  assert.equal(saved.config.navigation, "top");
  assert.equal(saved.config.theme, "dark");
  assert.equal(
    (await request("personal-ui", undefined, cookieB)).data.config.palette,
    "forest",
  );
  const preview = (
    await request(
      "assistant",
      {
        message: "Добавь на главную график моего прогресса",
        requestId: randomUUID(),
      },
      cookieA,
    )
  ).data.actions[0].ui;
  assert.equal(
    (await request("personal-ui", undefined, cookieA)).data.config.widgets
      .length,
    0,
  );
  await request(
    "personal-ui",
    {
      action: "apply-preview",
      versionId: preview.versionId,
      revision: preview.revision,
    },
    cookieB,
    404,
  );
  await request(
    "personal-ui",
    {
      action: "apply-preview",
      versionId: preview.versionId,
      revision: preview.revision,
    },
    cookieA,
  );
  assert.equal(
    (await request("personal-ui", undefined, cookieA)).data.config.widgets
      .length,
    1,
  );
  const code = (await request("device/code", {}, cookieA)).data.code,
    linked = await request("device/redeem", { code }),
    linkedCookie = linked.r.headers.get("set-cookie")!.split(";")[0];
  assert.equal(
    (await request("personal-ui", undefined, linkedCookie)).data.config.palette,
    "violet",
  );
  await request("device/redeem", { code }, "", 400);
  await request(
    "assistant",
    { message: "Верни предыдущий дизайн", requestId: randomUUID() },
    linkedCookie,
  );
  assert.equal(
    (await request("personal-ui", undefined, cookieA)).data.config.widgets
      .length,
    0,
  );
  const facts = (
    await request(
      "assistant",
      { message: "Что умеет DidApt?", requestId: randomUUID() },
      cookieA,
    )
  ).data;
  assert.equal(facts.provider, "platform-registry");
  const own = (await request("personal-data", undefined, cookieA)).data,
    foreign = (await request("personal-data", undefined, cookieB)).data;
  assert.ok(own.versions.length >= 3);
  assert.equal(foreign.versions.length, 0);
  assert.equal(foreign.assistant.length, 0);
  await request("personal-ui", { action: "erase", confirm: true }, cookieA);
  assert.equal(
    (await request("personal-ui", undefined, cookieA)).data.history.length,
    0,
  );
  assert.equal(
    (await request("personal-data", undefined, cookieA)).data.assistant.length,
    0,
  );
});
