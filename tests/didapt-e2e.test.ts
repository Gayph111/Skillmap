import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = process.env.DIDAPT_E2E_URL || "http://127.0.0.1:3002";
test(
  "HTTP E2E: two sign-transfer errors -> owned balance -> new independent control -> measured profile -> persistent refusal",
  { skip: process.env.RUN_DIDAPT_E2E !== "1" },
  async () => {
    let cookie = "";
    async function call(path: string, body?: unknown, own = cookie) {
      const r = await fetch(base + "/api/" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Origin: base,
          "Content-Type": "application/json",
          ...(own ? { Cookie: own } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await r.json();
      assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(data)}`);
      return { r, data };
    }
    const open = await call("workspace", {});
    cookie = open.r.headers.get("set-cookie")!.split(";")[0];
    await call("didapt-v2/preferences", {
      enabled: true,
      allowAI: false,
      retentionDays: 30,
      consent: true,
    });
    await call("courses/algebra/enroll", {});
    const attempt = async (id: string, answer: unknown, hints = 0) =>
      call("attempts", {
        exerciseId: id,
        requestId: randomUUID(),
        answer,
        hints,
        latency: 30,
        readTime: 50,
        confidence: 0.6,
      });
    for (const [i, answer] of [14, "3/4", 7].entries()) {
      await attempt(`algebra-e${i}`, answer);
      await call("complete", { lessonId: `algebra-l${i}`, duration: 120 });
    }
    await call("didapt-v2/session", { lessonId: "algebra-l3" });
    const first = (await attempt("algebra-e3", 7)).data;
    assert.equal(first.score, 0);
    assert.equal(first.didapt, null);
    const second = (await attempt("algebra-e3", 7)).data;
    assert.equal(second.score, 0);
    assert.equal(second.didapt.type, "balance_equation_game");
    const id = second.didapt.id;
    const accepted = (
      await call(`didapt-v2/adaptations/${id}`, { action: "accept" })
    ).data;
    assert.equal(accepted.config.equation.a, 2);
    assert.equal(accepted.config.equation.b, 3);
    assert.equal(accepted.config.equation.c, 11);
    assert.equal(accepted.config.validation, undefined);
    const other = await call("workspace", {}, "");
    const otherCookie = other.r.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (await call("didapt-v2", undefined, otherCookie)).data.adaptations.length,
      0,
    );
    const forbidden = await fetch(`${base}/api/didapt-v2/adaptations/${id}`, {
      method: "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/json",
        Cookie: otherCookie,
      },
      body: JSON.stringify({ action: "accept" }),
    });
    assert.equal(forbidden.status, 404);
    const game = (
      await call(`didapt-v2/adaptations/${id}`, {
        action: "exercise",
        phase: "activity",
      })
    ).data;
    await attempt(game.id, 4);
    assert.equal(
      (await call("lessons/algebra-l3")).data.practicePassed,
      false,
      "Assisted game must not unlock the next lesson",
    );
    const control = (
      await call(`didapt-v2/adaptations/${id}`, {
        action: "exercise",
        phase: "control",
      })
    ).data;
    assert.notEqual(control.prompt, game.prompt);
    assert.ok(control.prompt.includes("16"));
    const result = (await attempt(control.id, 6)).data;
    assert.equal(result.score, 1);
    assert.equal(result.outcome.after.independent, true);
    let overview = (await call("didapt-v2")).data;
    const skill = overview.skills.find((s: any) => s.id === "algebra-s3");
    assert.equal(skill.errors.sign_transfer, 2);
    assert.equal(skill.observations, 4);
    assert.equal(
      overview.adaptations.find((a: any) => a.id === id).status,
      "measured",
    );
    assert.equal(
      overview.events.filter(
        (e: any) =>
          e.event_type === "answer_submitted" && e.skill_id === "algebra-s3",
      ).length,
      4,
    );
    const manual = (
      await call("didapt-v2/manual", {
        lessonId: "algebra-l3",
        format: "flashcards",
      })
    ).data;
    await call(`didapt-v2/adaptations/${manual.id}`, { action: "dismiss" });
    assert.equal((await call("lessons/algebra-l3")).data.didapt, null);
    console.log(
      JSON.stringify({
        scenario: "didapt-v2",
        profile: open.data.user.id,
        balance: id,
        controlQuestion: control.prompt,
        score: result.score,
        observations: skill.observations,
      }),
    );
  },
);
