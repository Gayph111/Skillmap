import { microPrerequisites } from "../lib/study-service";
import { acknowledgeBridge } from "../lib/learning-consistency";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import {
  prepareExperience,
  studyAction,
  studyView,
  boardView,
  saveBoardCard,
  activeExercise,
} from "../lib/study-service";
import { accessibleLesson } from "../lib/service";
import { DemoAIProvider } from "../lib/ai";
import {
  claimCoachingStep,
  coachingStatus,
  prepareLessonCoaching,
  runCoachingStep,
} from "../lib/lesson-coaching";
import { GatewayError } from "../lib/ai-gateway";
import {
  ensureLessonConsistency,
  conceptsFor,
  lceHash,
  prepareExerciseGate,
} from "../lib/learning-consistency";

async function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  sqlite.exec(readFileSync("db/schema.sql", "utf8"));
  const db: DB = {
    all: async (s, p = []) => sqlite.prepare(s).all(...p),
    get: async (s, p = []) => sqlite.prepare(s).get(...p),
    run: async (s, p = []) => {
      sqlite.prepare(s).run(...p);
    },
    tx: async (fn) => {
      sqlite.exec("BEGIN");
      try {
        const r = await fn(db);
        sqlite.exec("COMMIT");
        return r;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  await migrate(db, false);
  for (const id of ["alice", "bob"])
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, `${id}@test.invalid`, id, "disabled", Date.now()],
    );
  await insertCourse(db, "python", demoCourses.python);
  const lesson = (await db.get("SELECT * FROM lessons WHERE id='python-l0'"))!;
  return { db, lesson, close: () => sqlite.close() };
}

test("Coaching resumes a saved draft after a timed-out review and publishes gradeable exercises", async () => {
  const f = await fixture();
  const provider = process.env.AI_PROVIDER;
  const complete = DemoAIProvider.prototype.complete;
  const fallback = process.env.AI_ALLOW_DEMO_FALLBACK;
  process.env.AI_PROVIDER = "demo";
  process.env.AI_ALLOW_DEMO_FALLBACK = "false";
  const mode = (prompt: string) => ({
    prompt, reference: "Сложение складывает числа, а print выводит результат.",
    rubric: ["Названо действие с числами", "Верно описан вывод результата"],
    hint: "Определите, какое действие выполняется до вывода.",
  });
  let generationCount = 0;
  let reviewCount = 0;
  try {
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "consistency_review" && input.kind === "lesson_coaching") {
        assert.equal(input.requestTimeoutMs, 120000);
        if (++reviewCount === 1) throw new GatewayError("timeout", 504, "Test timeout");
      }
      if (role !== "lesson_coaching") return complete.call(this, role, input);
      generationCount++;
      return JSON.stringify({
        walkthrough: {
          scenario: "Выводим общее число деталей из двух коробок.",
          steps: [
            { action: "Сложите 4 и 2 в скобках функции print.", result: "Арифметическое выражение даёт число 6." },
            { action: "Проверьте значение, которое получает print.", result: "В консоли появится число 6." },
          ],
        },
        mistake: mode("Новичок написал два вызова print и видит две строки вместо одной суммы. Что измените?"),
        teach: mode("Объясните напарнику, почему print получает результат выражения, а не само выражение."),
        apply: mode("В двух контейнерах 4 и 6 карандашей. Напишите команду для вывода общего количества."),
      });
    };
    const claims = await Promise.all([
      claimCoachingStep(f.db, "alice", f.lesson),
      claimCoachingStep(f.db, "bob", f.lesson),
    ]);
    const writer = claims.find((job) => job !== null);
    assert.ok(writer);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal((await coachingStatus(f.db, f.lesson)).status, "running");
    await runCoachingStep(f.db, "alice", f.lesson, writer);
    assert.equal(reviewCount, 0);
    assert.deepEqual(await coachingStatus(f.db, f.lesson), { status: "pending", phase: "checking" });
    const check = await claimCoachingStep(f.db, "alice", f.lesson);
    assert.ok(check);
    await runCoachingStep(f.db, "alice", f.lesson, check);
    assert.equal((await coachingStatus(f.db, f.lesson)).status, "retry");
    assert.equal(await claimCoachingStep(f.db, "bob", f.lesson), null);
    await f.db.run("UPDATE lce_checks SET created_at=0 WHERE id=?", [check.id]);
    const resume = await claimCoachingStep(f.db, "alice", f.lesson);
    assert.ok(resume);
    assert.equal(resume.phase, "checking");
    await runCoachingStep(f.db, "alice", f.lesson, resume);
    const ready = await coachingStatus(f.db, f.lesson);
    assert.equal(ready.status, "ready");
    const result = ready.coaching;
    assert.equal(reviewCount, 2);
    assert.equal(result.mistake.kind, "explain");
    assert.notEqual(result.mistake.prompt, result.teach.prompt);
    assert.equal("answer" in result.mistake, false);
    const rows = await f.db.all(
      "SELECT e.phase,e.answer,a.source_hash FROM exercises e JOIN exercise_alignment a ON a.exercise_id=e.id WHERE e.id IN (?,?,?)",
      [result.mistake.id,result.teach.id,result.apply.id],
    );
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.source_hash === lceHash(f.lesson.content) && row.answer.includes("print")));
    assert.equal(rows.filter((row) => row.phase === "lesson_transfer").length, 1);
    assert.equal((await prepareLessonCoaching(f.db, "bob", f.lesson)).mistake.id, result.mistake.id);
    assert.equal(generationCount, 1);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    if (provider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = provider;
    if (fallback === undefined) delete process.env.AI_ALLOW_DEMO_FALLBACK;
    else process.env.AI_ALLOW_DEMO_FALLBACK = fallback;
    f.close();
  }
});

test("A saved active lesson with a paraphrased citation resumes without an AI call", async () => {
  const f = await fixture();
  const provider = process.env.AI_PROVIDER;
  const complete = DemoAIProvider.prototype.complete;
  process.env.AI_PROVIDER = "demo";
  try {
    await prepareExperience(f.db, f.lesson, "alice");
    const stored = await f.db.get("SELECT config,provider FROM lesson_experiences WHERE lesson_id=?", [f.lesson.id]);
    const review = await f.db.get("SELECT id,report FROM lce_checks WHERE lesson_id=? AND kind='active' AND status='passed'", [f.lesson.id]);
    assert.ok(stored && review);
    const pack = JSON.parse(stored.config);
    const report = JSON.parse(review.report);
    const ref = report.assessments[0].theoryRefs[0];
    ref.quote = "Пересказ вместо точной цитаты из объяснения.";
    await f.db.run("UPDATE lce_checks SET status='rejected',report=? WHERE id=?", [JSON.stringify(report), review.id]);
    await f.db.run("UPDATE lesson_experiences SET provider='pending-review',config=? WHERE lesson_id=?", [
      JSON.stringify({
        draft: pack,
        registry: await conceptsFor(f.db, f.lesson.course_id),
        sourceExerciseId: "python-e0", source: stored.provider,
        awaitingReview: false, feedback: ["Нет подтверждённой ссылки на объяснение"], violations: [],
      }),
      f.lesson.id,
    ]);
    DemoAIProvider.prototype.complete = async () => { throw Error("No provider call should be needed"); };
    const recovered = await prepareExperience(f.db, f.lesson, "alice");
    assert.ok(recovered.experience);
    assert.equal("answerIndex" in recovered.experience.prediction, false);
    assert.equal((await f.db.get("SELECT status FROM lce_checks WHERE id=?", [review.id]))?.status, "passed");
    await microPrerequisites(f.db, "alice", f.lesson, "prediction");
  } finally {
    DemoAIProvider.prototype.complete = complete;
    if (provider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = provider;
    f.close();
  }
});

test("SQLite study state: persistent private notes, stale-write protection, checks without XP and locked lesson guard", async () => {
  const f = await fixture();
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  try {
    await prepareExperience(f.db, f.lesson, "alice");
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "stage",
      stage: 2,
    });
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "note",
      body: "Строки соединяются, числа складываются.",
      revision: 0,
    });
    await assert.rejects(
      studyAction(f.db, "alice", f.lesson.id, {
        action: "note",
        body: "overwritten",
        revision: 0,
      }),
      /другой вкладке/,
    );
    const own = await studyView(f.db, f.lesson, "alice"),
      other = await studyView(f.db, f.lesson, "bob");
    assert.equal(own.state.stage, 2);
    assert.match(own.note.body, /Строки/);
    assert.equal(other.note.body, "");
    const ix = own.experience!.prediction.options.indexOf("5");
    const checked = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "prediction",
      answer: ix,
    });
    assert.equal(checked.correct, true);
    assert.equal(
      (await f.db.get("SELECT xp FROM users WHERE id='alice'"))!.xp,
      0,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM lesson_progress"))!.n,
      0,
    );
    await assert.rejects(
      studyAction(f.db, "alice", "python-l1", { action: "stage", stage: 0 }),
      /prerequisite/,
    );
    await assert.rejects(
      studyAction(f.db, "alice", f.lesson.id, {
        action: "note",
        body: "x".repeat(6001),
        revision: 1,
      }),
    );
  } finally {
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});

test("Active repair retains rejected drafts privately, reviews actual teaching and binds hints to the aligned original exercise", async () => {
  const f = await fixture(),
    original = DemoAIProvider.prototype.complete;
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  let reject = true,
    generations = 0,
    activeReviews = 0,
    repairInput: any;
  try {
    await ensureLessonConsistency(f.db, "alice", f.lesson);
    // Historical questions remain in storage but must not ground new hints.
    await f.db.run(
      "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        "aaa-stale",
        f.lesson.id,
        "number",
        "Устаревшее несогласованное задание",
        "[]",
        "99",
        "Старая подсказка",
        "Старое объяснение",
        "[]",
        0.3,
      ],
    );
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "lesson") {
        generations++;
        assert.notEqual(input.exercise.id, "aaa-stale");
        if (generations > 1) {
          assert.ok(input.previousCandidate);
          assert.ok(
            input.feedback.includes("Исправьте только третью подсказку."),
          );
          repairInput = input;
        }
        const pack = JSON.parse(await original.call(this, role, input));
        pack.cards[0].text = "Определение из видимой ученику карточки.";
        pack.cards[0].example = "Конкретный разобранный пример карточки.";
        pack.steps[0].reveal = "Пошаговое объяснение, доступное ученику.";
        pack.prediction.explanation =
          "Скрытый ключ вопроса не является теорией.";
        return JSON.stringify(pack);
      }
      if (role === "consistency_review" && input.kind === "active") {
        activeReviews++;
        assert.notEqual(input.referenceExercise.id, "aaa-stale");
        assert.match(
          input.bundle.theory,
          /Определение из видимой ученику карточки/,
        );
        assert.match(input.bundle.theory, /Пошаговое объяснение/);
        assert.doesNotMatch(input.bundle.theory, /Скрытый ключ вопроса/);
        const report = JSON.parse(await original.call(this, role, input));
        if (reject) {
          report.approved = false;
          report.violations = [
            {
              code: "incorrect_content",
              target: "extra.hints",
              conceptIds: [],
              detail: "Исправьте только третью подсказку.",
            },
          ];
        }
        return JSON.stringify(report);
      }
      return original.call(this, role, input);
    };
    await assert.rejects(
      prepareExperience(f.db, f.lesson, "alice"),
      /Интерактивные задания/,
    );
    assert.equal(generations, 3);
    const pending = await studyView(f.db, f.lesson, "alice");
    assert.equal(pending.experience, null);
    assert.doesNotMatch(JSON.stringify(pending), /Исправьте только третью/);
    reject = false;
    const ready = await prepareExperience(f.db, f.lesson, "alice");
    assert.ok(ready.experience);
    assert.equal(generations, 4);
    assert.equal(
      repairInput.previousCandidate.cards[0].text,
      "Определение из видимой ученику карточки.",
    );
    const reviewsBefore = activeReviews;
    await microPrerequisites(f.db, "alice", f.lesson, "prediction");
    assert.equal(
      activeReviews,
      reviewsBefore,
      "Cached approval uses the same combined teaching source",
    );
    const ex = await activeExercise(f.db, "alice", f.lesson, "transfer");
    const alignment = await f.db.get(
      "SELECT source_hash FROM exercise_alignment WHERE exercise_id=?",
      [ex.id],
    );
    assert.equal(alignment!.source_hash, lceHash(f.lesson.content));
    await prepareExerciseGate(
      f.db,
      "alice",
      f.lesson,
      (await f.db.get("SELECT * FROM exercises WHERE id=?", [ex.id]))!,
    );
    assert.equal(activeReviews, reviewsBefore);
    assert.equal("answerIndex" in ready.experience!.prediction, false);
  } finally {
    DemoAIProvider.prototype.complete = original;
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});

test("Active repair registers a focused prerequisite only after its visible explanation passes review", async () => {
  const f = await fixture(),
    original = DemoAIProvider.prototype.complete;
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  let reviews = 0;
  const definition = "Исключение останавливает обычное выполнение программы.";
  const example = 'После throw "Стоп" следующая строка не выполняется.';
  try {
    DemoAIProvider.prototype.complete = async function (role, input) {
      const output = JSON.parse(await original.call(this, role, input));
      if (role === "lesson") {
        output.cards[0] = {
          title: "Синхронное исключение",
          text: definition,
          example,
        };
      }
      if (role === "consistency_review" && input.kind === "active") {
        assert.equal(
          await f.db.get(
            "SELECT id FROM course_concepts WHERE course_id='python' AND id='sync-exception'",
          ),
          undefined,
        );
        if (++reviews === 1) {
          output.additionalConcepts = [
            {
              id: "sync-exception",
              title: "Синхронное исключение",
              aliases: ["throw"],
              definition,
              simpleExplanation: definition,
              example,
              prerequisites: [],
              related: [],
              firstLessonId: f.lesson.id,
              criteria: ["Определяет остановку выполнения"],
              difficulty: 0.2,
            },
          ];
        } else {
          assert.ok(input.registry.some((c: any) => c.id === "sync-exception"));
          output.usage.push({
            conceptId: "sync-exception",
            mode: "introduced",
            quote: definition,
            exampleQuote: example,
          });
        }
      }
      return JSON.stringify(output);
    };
    await prepareExperience(f.db, f.lesson, "alice");
    assert.equal(reviews, 2);
    assert.ok(
      await f.db.get(
        "SELECT id FROM course_concepts WHERE course_id='python' AND id='sync-exception'",
      ),
    );
  } finally {
    DemoAIProvider.prototype.complete = original;
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});

test("SQLite board: backfills completed lessons once, respects owners and pinning, schedules recall from one day later", async () => {
  const f = await fixture();
  const oldProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "demo";
  try {
    await prepareExperience(f.db, f.lesson, "alice");
    const completed = Date.now() - 2 * 86400000;
    await f.db.run(
      "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
      ["alice", f.lesson.id, completed],
    );
    let board = await boardView(f.db, "alice");
    assert.equal(board.cards.length, 1);
    assert.equal(board.due, 1);
    assert.equal(board.cards[0].review_due_at, completed + 86400000);
    await saveBoardCard(f.db, "alice", f.lesson);
    assert.equal((await boardView(f.db, "alice")).cards.length, 1);
    assert.equal((await boardView(f.db, "bob")).cards.length, 0);
    await assert.rejects(
      studyAction(f.db, "bob", f.lesson.id, { action: "pin", pinned: true }),
      /Шпаргалка/,
    );
    await studyAction(f.db, "alice", f.lesson.id, {
      action: "pin",
      pinned: true,
    });
    assert.equal((await boardView(f.db, "alice")).cards[0].pinned, true);
    const pack = (await studyView(f.db, f.lesson, "alice")).experience!;
    const right = pack.recall.options.indexOf("5");
    const wrong = right === 0 ? 1 : 0;
    for (const b of (
      await microPrerequisites(f.db, "alice", f.lesson, "recall")
    ).bridges)
      await acknowledgeBridge(f.db, "alice", b.id);
    const failed = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "recall",
      answer: wrong,
    });
    assert.equal(failed.correct, false);
    assert.ok(failed.reviewDueAt < Date.now() + 11 * 60000);
    await f.db.run(
      "UPDATE board_cards SET review_due_at=? WHERE user_id='alice'",
      [Date.now() - 1],
    );
    const good = await studyAction(f.db, "alice", f.lesson.id, {
      action: "check",
      kind: "recall",
      answer: right,
    });
    assert.equal(good.correct, true);
    assert.ok(good.reviewDueAt > Date.now() + 86400000);
    assert.equal((await boardView(f.db, "alice")).due, 0);
    const exercise = await activeExercise(f.db, "alice", f.lesson, "transfer");
    assert.equal("answer" in exercise, false);
    assert.equal(
      (await f.db.get("SELECT user_id FROM exercises WHERE id=?", [
        exercise.id,
      ]))!.user_id,
      "alice",
    );
    const privateCourse = structuredClone(demoCourses.python);
    await insertCourse(f.db, "private", privateCourse, "alice");
    await assert.rejects(
      accessibleLesson(f.db, "private-l0", "bob"),
      /not found/,
    );
  } finally {
    if (oldProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = oldProvider;
    f.close();
  }
});
