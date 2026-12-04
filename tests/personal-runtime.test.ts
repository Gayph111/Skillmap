import {
  diagramsForLesson,
  createLearningDiagram,
} from "../lib/learning-diagram";
import { DemoAIProvider } from "../lib/ai";
import { generateInteractive } from "../lib/interactive-generator";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { DB } from "../lib/db";
import { json } from "../lib/db";
import { migrate } from "../lib/migrations";
import {
  personalUI,
  changeUI,
  rollbackUI,
  uiHistory,
} from "../lib/personal-ui";
import {
  personalPost,
  makeDeviceCode,
  redeemDeviceCode,
} from "../lib/personal-api";
import { assistantChat, assistantHistory } from "../lib/assistant-service";
import { lessonEdition } from "../lib/lesson-edition";
import { ensureLessonConsistency } from "../lib/learning-consistency";
import { updateBKT, traceBKT } from "../lib/bkt";
import {
  validateArtifact,
  expressionValue,
  renderArtifact,
  generateArtifact,
} from "../lib/artifact-runtime";
import { artifactHTML, artifactPost } from "../lib/artifact-api";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import { initialModel, updateModel } from "../lib/didapt";
import { proposeAdaptation, prepareAdaptation } from "../lib/didapt-runtime";
import { parseExercise } from "../lib/service";
import {
  createAdaptiveExercises,
  adaptiveOutcome,
} from "../lib/didapt-runtime";
import { hydrateBKT } from "../lib/bkt-storage";
import { didaptPost, didaptOverview } from "../lib/didapt-api";
import { diagnosticNext, makeBrief } from "../lib/intake";
import { chooseStrategy, strategyContext } from "../lib/strategy-selection";
process.env.DIDAPT_V2_ENABLED = "true";
process.env.AI_PROVIDER = "demo";
async function fixture() {
  const file = new DatabaseSync(":memory:");
  file.exec("PRAGMA foreign_keys=ON");
  file.exec(readFileSync("db/schema.sql", "utf8"));
  const db: DB = {
    async all(s, p = []) {
      return file.prepare(s).all(...p) as any;
    },
    async get(s, p = []) {
      return file.prepare(s).get(...p) as any;
    },
    async run(s, p = []) {
      file.prepare(s).run(...p);
    },
    async tx(fn) {
      file.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(db);
        file.exec("COMMIT");
        return result;
      } catch (e) {
        file.exec("ROLLBACK");
        throw e;
      }
    },
  };
  await migrate(db, false);
  await migrate(db, false);
  for (const id of ["a", "b"])
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, id + "@test.invalid", id, "disabled", Date.now()],
    );
  await insertCourse(db, "algebra", demoCourses.algebra);
  for (let i = 0; i < 3; i++)
    await db.run(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
      ["a", "algebra-l" + i, Date.now()],
    );
  await didaptPost(db, "a", ["didapt-v2", "preferences"], {
    enabled: true,
    allowAI: false,
    consent: true,
    retentionDays: 30,
  });
  return { db, close: () => file.close() };
}
test("BKT uses Bayesian posterior then learning transition, handles boundaries and assisted evidence", () => {
  const p = { initial: 0.1, transition: 0.12, guess: 0.2, slip: 0.1 };
  const correct = updateBKT(0.1, true, p);
  assert.ok(Math.abs(correct.posterior - 1 / 3) < 1e-12);
  assert.ok(Math.abs(correct.probability - (1 / 3 + (2 / 3) * 0.12)) < 1e-12);
  const wrong = updateBKT(0.1, false, p);
  assert.ok(Math.abs(wrong.posterior - 0.01 / 0.73) < 1e-12);
  assert.equal(updateBKT(1, true, p).probability, 1);
  assert.equal(updateBKT(0, true, p).probability, 0.12);
  assert.throws(() => updateBKT(NaN, true, p));
  assert.throws(() => expressionValue("x/0", 1, 2));
  assert.ok(
    traceBKT([{ correct: 1, hints: 2 }], p).probability < correct.probability,
  );
  let model = initialModel();
  for (let i = 0; i < 25; i++)
    model = updateModel(model, {
      correct: i % 2,
      latency: 30,
      hints: 0,
      attempts: 1,
      readTime: 0,
      confidence: 0.6,
      difficulty: 0.5,
      errorType: "none",
      timestamp: Date.now(),
    });
  assert.equal(model.bkt?.observations, 25);
  assert.equal(model.recent.length, 10);
});
test("Personal UI versions persist, isolate owners and enforce stale-preview and rollback checks", async () => {
  const f = await fixture();
  try {
    const first = await changeUI(
      f.db,
      "a",
      { palette: "ocean", navigation: "top" },
      "Изменить палитру и навигацию",
      { revision: 0 },
    );
    assert.equal((await personalUI(f.db, "a")).config.palette, "ocean");
    assert.equal((await personalUI(f.db, "b")).config.palette, "forest");
    await assert.rejects(
      changeUI(f.db, "a", { theme: "dark" }, "stale", { revision: 0 }),
    );
    const preview = await changeUI(f.db, "a", { font: "large" }, "preview", {
      preview: true,
    });
    assert.equal((await personalUI(f.db, "a")).config.font, "normal");
    await assert.rejects(
      personalPost(f.db, "b", {
        action: "apply-preview",
        versionId: preview.versionId,
        revision: 0,
      }),
    );
    await personalPost(f.db, "a", {
      action: "apply-preview",
      versionId: preview.versionId,
      revision: first.revision,
    });
    assert.equal((await personalUI(f.db, "a")).config.font, "large");
    await rollbackUI(f.db, "a");
    assert.equal((await personalUI(f.db, "a")).config.font, "normal");
    assert.equal((await uiHistory(f.db, "a")).length, 4);
    await assert.rejects(
      personalPost(f.db, "b", {
        action: "restore",
        versionId: first.versionId,
        revision: 0,
      }),
    );
    const stale = await changeUI(f.db, "a", { theme: "dark" }, "preview", {
      preview: true,
    });
    await changeUI(f.db, "a", { theme: "light" }, "new");
    await assert.rejects(
      personalPost(f.db, "a", {
        action: "apply-preview",
        versionId: stale.versionId,
        revision: 4,
      }),
    );
    await personalPost(f.db, "a", { action: "reset" });
    assert.equal((await personalUI(f.db, "a")).config.navigation, "left");
  } finally {
    f.close();
  }
});
test("Assistant executes real tools once, previews complex widgets, explains the registry, and never claims failed actions", async () => {
  const f = await fixture();
  try {
    const input = {
      message: "Сделай тёмную фиолетовую тему и перенеси навигацию сверху",
      requestId: randomUUID(),
    };
    const result = await assistantChat(f.db, "a", input);
    assert.equal(result.actions[0].status, "applied");
    assert.equal((await personalUI(f.db, "a")).config.navigation, "top");
    assert.equal((await assistantChat(f.db, "a", input)).id, result.id);
    assert.equal((await uiHistory(f.db, "a")).length, 1);
    assert.equal((await assistantHistory(f.db, "a")).length, 2);
    await assert.rejects(assistantChat(f.db, "b", input));
    const widget = await assistantChat(f.db, "a", {
      message: "Добавь на главную график моего прогресса",
      requestId: randomUUID(),
    });
    assert.equal(widget.actions[0].status, "preview");
    assert.equal((await personalUI(f.db, "a")).config.widgets.length, 0);
    const facts = await assistantChat(f.db, "a", {
      message: "Что умеет DidApt?",
    });
    assert.equal(facts.provider, "platform-registry");
    assert.match(facts.content, /TypeScript Playground/);
    assert.equal(facts.actions.length, 0);
    const failed = await assistantChat(f.db, "b", {
      message: "Создай уникальную мини-игру",
    });
    assert.equal(failed.actions[0].status, "failed");
    assert.match(failed.content, /Выберите курс/);
    const rolled = await assistantChat(f.db, "a", {
      message: "Верни предыдущий дизайн",
    });
    assert.equal(rolled.actions[0].status, "applied");
    assert.equal((await personalUI(f.db, "a")).config.theme, "light");
    assert.equal((await assistantHistory(f.db, "b")).length, 2);
  } finally {
    f.close();
  }
});
test("A mentor rewrite appears as the owner's actual lesson edition and failed drafts remain private", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  const body = "## Коротко о дробях\n\nЧислитель показывает число взятых частей, а знаменатель — сколько одинаковых частей составляет целое.";
  const lesson = (await f.db.get("SELECT * FROM lessons WHERE id='algebra-l0'"))!;
  const request = {
    courseId: lesson.course_id,
    lessonId: lesson.id,
    message: "Перепиши теорию урока простыми словами",
    requestId: randomUUID(),
  };
  let reject = false;
  try {
    await ensureLessonConsistency(f.db, "a", lesson);
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "personal_lesson") {
        assert.equal(input.previousEdition, reject ? body : null);
        return JSON.stringify({ body: reject ? body + "\n\nНепроверенный абзац из второй попытки." : body });
      }
      if (role === "personal_lesson_review")
        return JSON.stringify({ approved: !reject, issues: reject ? ["Нужно исправить объяснение."] : [] });
      return complete.call(this, role, input);
    };
    const applied = await assistantChat(f.db, "a", request);
    assert.equal(applied.actions[0].tool, "adapt_lesson");
    assert.equal(applied.actions[0].status, "applied");
    assert.equal(applied.actions[0].lessonEdition.body, body);
    assert.deepEqual(await lessonEdition(f.db, "a", lesson), applied.actions[0].lessonEdition);
    assert.equal(await lessonEdition(f.db, "b", lesson), null);
    assert.equal((await f.db.get("SELECT content FROM lessons WHERE id=?", [lesson.id]))?.content, lesson.content);
    assert.equal((await assistantChat(f.db, "a", request)).id, applied.id);
    reject = true;
    const failed = await assistantChat(f.db, "a", { ...request, requestId: randomUUID() });
    assert.equal(failed.actions[0].status, "failed");
    assert.equal(failed.actions[0].lessonEdition, undefined);
    assert.equal((await lessonEdition(f.db, "a", lesson))?.body, body);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("Device link codes are one-use, expire and never expose the browser session token", async () => {
  const f = await fixture();
  try {
    const code = await makeDeviceCode(f.db, "a");
    assert.equal(code.code.length, 16);
    assert.equal(await redeemDeviceCode(f.db, { code: code.code }), "a");
    await assert.rejects(redeemDeviceCode(f.db, { code: code.code }));
    const expired = await makeDeviceCode(f.db, "b");
    await f.db.run("UPDATE device_link_codes SET expires_at=0");
    await assert.rejects(redeemDeviceCode(f.db, { code: expired.code }));
  } finally {
    f.close();
  }
});
const source = {
  title: "Баланс",
  html: "<h3>Измените правую часть</h3><p>Для 2x+y=c разделите разность c−y на 2.</p>",
  css: "p { color:#183d31; padding:10px; }",
  javascript: "function calculate(x,y){ return (x-y)/2; }",
  x: 11,
  y: 3,
};
test("Generated HTML/CSS/JavaScript validator blocks executable markup, network, loops and resource abuse", () => {
  const config = validateArtifact(source, 4);
  assert.doesNotThrow(() =>
    validateArtifact(
      { ...source, css: "p{color:#152940;border:1px solid #124779}" },
      4,
    ),
  );
  assert.equal(expressionValue(config.expression, 16, 4), 6);
  for (const patch of [
    { html: "<img src=x onerror=alert(1)>" },
    { html: '<div onclick="x()">x</div>' },
    { html: "<script>alert(1)</script>" },
    { javascript: "function calculate(x,y){ while(true){} }" },
    { javascript: "function calculate(x,y){ return fetch(x); }" },
    { javascript: "function calculate(x,y){ return window.parent; }" },
    { css: "p{background:url(https://evil.test)}" },
    { css: "p{font-size:999999px}" },
    { javascript: "function calculate(x,y){ return 3; }" },
  ])
    assert.throws(() => validateArtifact({ ...source, ...patch }, 4));
  const html = renderArtifact(config, randomUUID());
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /worker-src 'none'/);
  assert.ok(!html.includes("allow-same-origin"));
  assert.throws(() =>
    expressionValue("(".repeat(15) + "x" + ")".repeat(15), 1, 0),
  );
});
test("Real generation contract stores preview, blocks invalid source, and preserves ordinary lessons on AI failure", async () => {
  const f = await fixture(),
    oldFetch = globalThis.fetch,
    oldKey = process.env.AI_API_KEY;
  try {
    await didaptPost(f.db, "a", ["didapt-v2", "preferences"], {
      enabled: true,
      allowAI: true,
      consent: true,
      retentionDays: 30,
    });
    const lesson = (await f.db.get(
        "SELECT * FROM lessons WHERE id='algebra-l3'",
      ))!,
      ex = parseExercise(
        (await f.db.get("SELECT * FROM exercises WHERE id='algebra-e3'"))!,
      );
    const ad = await proposeAdaptation(
      f.db,
      "a",
      lesson,
      ex,
      initialModel(),
      "manual",
      "balance_equation_game",
    );
    const prepared = (await prepareAdaptation(f.db, "a", ad!.id))!;
    process.env.AI_PROVIDER = "auto";
    process.env.AI_API_KEY = "test-only";
    globalThis.fetch = async () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(source) } }],
      });
    const artifact = await generateArtifact(
      f.db,
      "a",
      lesson,
      prepared,
      "Создай уникальную мини-игру",
    );
    assert.equal(artifact.status, "preview");
    assert.match(await artifactHTML(f.db, "a", artifact.id), /calculate/);
    await assert.rejects(artifactHTML(f.db, "b", artifact.id));
    await artifactPost(f.db, "a", artifact.id, { action: "activate" });
    await artifactPost(f.db, "a", artifact.id, { action: "pause" });
    await assert.rejects(artifactHTML(f.db, "a", artifact.id));
    globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                ...source,
                javascript: "while(true){}",
              }),
            },
          },
        ],
      });
    await assert.rejects(generateArtifact(f.db, "a", lesson, prepared, "bad"));
    const bad = (await f.db.get(
      "SELECT id FROM personal_artifacts WHERE status='blocked'",
    ))!;
    await assert.rejects(
      artifactPost(f.db, "a", bad.id, { action: "activate" }),
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM lessons"))!.n,
      demoCourses.algebra.topics.length,
    );
    globalThis.fetch = async () => {
      throw Error("offline");
    };
    await assert.rejects(
      generateArtifact(f.db, "a", lesson, prepared, "offline"),
    );
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM personal_artifacts WHERE status='active'",
      ))!.n,
      0,
    );
  } finally {
    globalThis.fetch = oldFetch;
    process.env.AI_PROVIDER = "demo";
    if (oldKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = oldKey;
    f.close();
  }
});
test("Adaptive diagnostic routes toward harder/easier unanswered questions and preserves requested depth", () => {
  const harder = diagnosticNext("Физика ОГЭ", { speed: 0 }, "speed"),
    easier = diagnosticNext("Физика ОГЭ", { force: null }, "force");
  assert.equal(harder.difficulty, 2);
  assert.equal(easier.difficulty, 2);
  assert.notEqual(harder.nextId, "speed");
  assert.throws(() => diagnosticNext("Физика ОГЭ", { wrong: 0 }, "speed"));
  assert.equal(
    makeBrief({
      goal: "Физика ОГЭ",
      intent: "exam",
      level: "beginner",
      target: "понимать физику",
      minutes: 20,
      deadline: "",
      depth: "deep",
    }).depth,
    "deep",
  );
});
test("Strategy selection waits for comparable independent evidence, isolates skills/users, and bounds exploration", async () => {
  const f = await fixture();
  try {
    const ex = parseExercise(
        (await f.db.get("SELECT * FROM exercises WHERE id='algebra-e3'"))!,
      ),
      lesson = (await f.db.get("SELECT * FROM lessons WHERE id='algebra-l3'"))!,
      model = initialModel(),
      context = strategyContext(model, ex);
    assert.equal(
      (
        await chooseStrategy(
          f.db,
          "a",
          lesson.skill_id,
          model,
          ex,
          "balance_equation_game",
        )
      ).type,
      "balance_equation_game",
    );
    for (let i = 0; i < 10; i++) {
      const ad = await proposeAdaptation(
        f.db,
        "a",
        lesson,
        ex,
        model,
        "manual",
        "balance_equation_game",
      );
      await f.db.run(
        "INSERT INTO strategy_trials(adaptation_id,user_id,skill_id,format,context_key,reward,created_at) VALUES(?,?,?,?,?,?,?)",
        [
          ad!.id,
          "a",
          lesson.skill_id,
          i % 2 ? "step_by_step_tutor" : "balance_equation_game",
          context,
          i % 2 ? -0.1 : 0.4,
          Date.now(),
        ],
      );
      if (i === 5)
        assert.equal(
          (
            await chooseStrategy(
              f.db,
              "a",
              lesson.skill_id,
              model,
              ex,
              "step_by_step_tutor",
            )
          ).type,
          "balance_equation_game",
        );
    }
    assert.match(
      (
        await chooseStrategy(
          f.db,
          "a",
          lesson.skill_id,
          model,
          ex,
          "balance_equation_game",
        )
      ).reason,
      /исследовательская/,
    );
    assert.match(
      (
        await chooseStrategy(
          f.db,
          "b",
          lesson.skill_id,
          model,
          ex,
          "flashcards",
        )
      ).reason,
      /недостаточно/,
    );
    assert.match(
      (await chooseStrategy(f.db, "a", "algebra-s2", model, ex, "flashcards"))
        .reason,
      /недостаточно/,
    );
  } finally {
    f.close();
  }
});
test("Repeating a non-equation question is assisted practice, never independent format-effect evidence", async () => {
  const f = await fixture();
  try {
    const lesson = (await f.db.get(
        "SELECT * FROM lessons WHERE id='algebra-l0'",
      ))!,
      ex = parseExercise(
        (await f.db.get("SELECT * FROM exercises WHERE id='algebra-e0'"))!,
      );
    const ad = (await proposeAdaptation(
      f.db,
      "a",
      lesson,
      ex,
      initialModel(),
      "manual",
      "step_by_step_tutor",
    ))!;
    await prepareAdaptation(f.db, "a", ad.id);
    const stored = (await f.db.get(
      "SELECT config FROM generated_learning_components WHERE intervention_id=?",
      [ad.id],
    ))!;
    const ids = await createAdaptiveExercises(
        f.db,
        "a",
        (await f.db.get("SELECT * FROM didapt_interventions WHERE id=?", [
          ad.id,
        ]))!,
        json(stored.config),
      ),
      control = (await f.db.get("SELECT * FROM exercises WHERE id=?", [
        ids.control,
      ]))!;
    assert.equal(control.phase, "control_repeat");
    assert.equal(
      await adaptiveOutcome(
        f.db,
        "a",
        lesson,
        control,
        { correct: 1, hints: 0, attempts: 1 },
        initialModel(),
      ),
      null,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM strategy_trials"))!.n,
      0,
    );
  } finally {
    f.close();
  }
});
test("Reset removes BKT history and prevents retained pre-reset course answers from resurrecting the adaptive profile", async () => {
  const f = await fixture();
  try {
    const id = randomUUID();
    await f.db.run(
      "INSERT INTO exercise_attempts(id,user_id,exercise_id,skill_id,answer,score,feedback,signals,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        "a",
        "algebra-e0",
        "algebra-s0",
        "14",
        1,
        "{}",
        JSON.stringify({ correct: 1, hints: 0 }),
        Date.now() - 10000,
      ],
    );
    assert.equal(
      (await hydrateBKT(f.db, "a", "algebra-s0", initialModel())).bkt
        ?.observations,
      1,
    );
    await didaptPost(f.db, "a", ["didapt-v2", "erase"], { confirm: true });
    assert.equal(
      (await hydrateBKT(f.db, "a", "algebra-s0", initialModel())).bkt,
      undefined,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM bkt_history"))!.n,
      0,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM exercise_attempts"))!.n,
      1,
    );
  } finally {
    f.close();
  }
});

test("Explicit Didapt diagram is drawn, saved, idempotent and isolated from other learners", async () => {
  const f = await fixture();
  try {
    const request = {
      requestId: randomUUID(),
      courseId: "algebra",
      lessonId: "algebra-l0",
      message: "Сделай схему через Дидапт",
    };
    const result = await assistantChat(f.db, "a", request);
    assert.equal(result.actions[0].tool, "create_diagram");
    assert.equal(result.actions[0].status, "created");
    assert.ok(result.actions[0].diagram.nodes.length >= 2);
    assert.ok(result.actions[0].diagram.edges.length > 0);
    assert.equal((await assistantChat(f.db, "a", request)).id, result.id);
    const lesson = (await f.db.get("SELECT * FROM lessons WHERE id=?", [
      "algebra-l0",
    ]))!;
    assert.equal((await diagramsForLesson(f.db, "a", lesson)).length, 1);
    assert.equal((await diagramsForLesson(f.db, "b", lesson)).length, 0);
    await f.db.run("UPDATE lessons SET content=? WHERE id=?", [
      lesson.content + " Исправление источника.",
      lesson.id,
    ]);
    assert.equal(
      (
        await diagramsForLesson(f.db, "a", {
          ...lesson,
          content: lesson.content + " Исправление источника.",
        })
      ).length,
      0,
    );
  } finally {
    f.close();
  }
});

test("Diagram repair distinguishes reviewer corrections from source evidence and preserves the candidate for another bounded attempt", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  let diagrams = 0,
    reviews = 0;
  try {
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "diagram_review") {
        reviews++;
        return JSON.stringify(
          reviews === 1
            ? {
                approved: false,
                issues: [
                  "Исправьте направление связи; цитируйте только исходный материал.",
                ],
              }
            : { approved: true, issues: [] },
        );
      }
      const output = await complete.call(this, role, input);
      if (role !== "diagram") return output;
      diagrams++;
      assert.ok(
        input.sourceExcerpts.every((quote: string) =>
          input.lesson.content.includes(quote),
        ),
      );
      if (diagrams > 1) assert.ok(input.previousDraft);
      if (diagrams === 2) {
        const draft = JSON.parse(output);
        draft.evidence[0].quote =
          "Это замечание проверяющего, а не цитата из урока.";
        return JSON.stringify(draft);
      }
      if (diagrams === 3)
        assert.match(input.feedback.join(" "), /точная цитата/);
      return output;
    };
    const diagram = await createLearningDiagram(
      f.db,
      "a",
      "algebra-l0",
      "Покажи схему",
    );
    assert.equal(diagram.reviewed, true);
    assert.equal(diagrams, 3);
    assert.equal(reviews, 2);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("Custom games work outside equations, keep grading keys out of the sandbox, persist versions and enforce ownership/source revision", async () => {
  const f = await fixture();
  try {
    await insertCourse(f.db, "english", demoCourses.english);
    const reply = await assistantChat(f.db, "a", {
      courseId: "english",
      lessonId: "english-l0",
      message: "Создай мини-игру по английскому языку",
    });
    const game = reply.actions[0].artifact;
    assert.equal(game.runtime, "interactive-v1");
    assert.equal(game.status, "preview");
    const saved = (await f.db.get(
        "SELECT * FROM personal_artifacts WHERE id=?",
        [game.id],
      ))!,
      config = json(saved.config);
    const html = await artifactHTML(f.db, "a", game.id);
    assert.match(html, /new Worker/);
    assert.ok(!html.includes(config.check.prompt));
    await assert.rejects(artifactHTML(f.db, "b", game.id));
    await assert.rejects(
      artifactPost(f.db, "a", game.id, { action: "assessment" }),
    );
    await artifactPost(f.db, "a", game.id, { action: "activate" });
    const history = await assistantHistory(f.db, "a", "english");
    assert.equal(
      history.find((m) => m.id === reply.id)!.actions[0].artifact.status,
      "active",
    );
    const check = await artifactPost(f.db, "a", game.id, {
      action: "assessment",
    });
    assert.equal("answer" in check, false);
    assert.equal(check.lesson_id, "english-l0");
    assert.equal(check.options.length, 2);
    assert.equal(
      (await artifactPost(f.db, "a", game.id, { action: "assessment" })).id,
      check.id,
    );
    await assert.rejects(
      artifactPost(f.db, "a", game.id, {
        action: "check",
        x: 1,
        y: 2,
        answer: 3,
        requestId: randomUUID(),
      }),
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM exercise_attempts"))!.n,
      0,
    );
    const next = await generateInteractive(
      f.db,
      "a",
      "english-l0",
      "Создай другую игру по английскому",
    );
    await artifactPost(f.db, "a", next.id, { action: "activate" });
    assert.equal(
      (await f.db.get("SELECT status FROM personal_artifacts WHERE id=?", [
        game.id,
      ]))!.status,
      "paused",
    );
    await f.db.run(
      "UPDATE lessons SET content=content||' Новая версия.' WHERE id='english-l0'",
    );
    await assert.rejects(artifactHTML(f.db, "a", next.id));
  } finally {
    f.close();
  }
});
