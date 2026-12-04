import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule } from "typescript";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { DemoAIProvider } from "../lib/ai";
import { GatewayError } from "../lib/ai-gateway";
import {
  advanceGenerationJob,
  createGenerationJob,
  publishCurriculum,
  retryGenerationJob,
} from "../lib/generation-jobs";
import {
  registryErrors,
  buildRegistry,
  RegistryDraftReady,
  plannedConcepts,
  alignmentErrors,
  saveConcepts,
  conceptEvent,
  prepareExerciseGate,
  acknowledgeBridge,
  ensureLessonConsistency,
  ensureCourseConcepts,
  repairAndReview,
  glossaryView,
  lceHash,
} from "../lib/learning-consistency";
import type {
  CourseConcept,
  ConsistencyBundle,
  ConsistencyReview,
} from "../lib/lce-contracts";
import { topicCatalog, topicSupport } from "../lib/topic-support";
process.env.AI_PROVIDER = "demo";

test("A lesson repairs saved exercises and reviewer findings before publication", async () => {
  const f = await fixture();
  const original = DemoAIProvider.prototype.complete;
  try {
    await f.db.run("UPDATE course_concepts SET example='' WHERE course_id='course' AND id='variable'");
    await f.db.run(
      "INSERT INTO curriculum_versions(id,user_id,course_id,version,blueprint,verification,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ["test-version", "a", "course", 1, JSON.stringify({ intent: "Переменные" }), "{}", "published", Date.now()],
    );
    await f.db.run(
      "INSERT INTO lesson_plans(lesson_id,version_id,blueprint,updated_at) VALUES(?,?,?,?)",
      ["lesson0", "test-version", "{}", Date.now()],
    );
    let writers = 0, reviews = 0;
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "lesson_material") {
        writers++;
        if (writers === 2) assert.equal(input.repair.issues[0].path, "practice.0.answer");
        if (writers === 3) assert.match(input.reviewIssues[0].message, /пошаговый пример/);
        const exercise = {
          kind: "choice", prompt: "Какое значение хранит x после x = 7?",
          options: ["7", "0"], answer: writers === 1 ? "x=7" : "7",
          calculation: null, hint: "Прочитайте правую часть", explanation: "Семь — значение справа.",
          rubric: [],
        };
        return JSON.stringify({
          objective: "Прочитать простое присваивание",
          explanation: "Присваивание связывает имя переменной со значением справа от знака равенства. Например, после x = 4 у имени x есть значение 4. Когда программа обращается к имени x, она получает именно сохранённое значение, а не само имя.",
          examples: [{ title: "Имя и значение", problem: "Что даёт x = 4?", steps: ["Находим число справа", "Связываем x с числом 4"] }],
          misconceptions: ["Имя переменной отличается от её значения."],
          practice: [exercise, { ...exercise, prompt: "Что хранит y после y = 0?", answer: "0" }],
          criteria: ["Правильно извлечь значение из присваивания"],
        });
      }
      if (role === "consistency_review" && ++reviews === 1) return JSON.stringify({
        approved: false, usage: [], assessments: [], additionalConcepts: [],
        violations: [{ code: "missing_example", target: "examples", conceptIds: ["variable"], detail: "Добавьте пошаговый пример присваивания." }],
      });
      return original.call(this, role, input);
    };
    const job = await createGenerationJob(f.db, "a", "lesson", {}, "lesson0");
    let state = job;
    for (let i = 0; i < 6 && state.status === "pending"; i++)
      state = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(state.status, "completed");
    assert.equal(writers, 3);
    assert.equal(reviews, 2);
    assert.equal((await f.db.get("SELECT status FROM lesson_plans WHERE lesson_id='lesson0'"))?.status, "ready");
    const concept = await f.db.get("SELECT example FROM course_concepts WHERE course_id='course' AND id='variable'");
    assert.match(concept?.example, /x = 4/);
  } finally {
    DemoAIProvider.prototype.complete = original;
    f.close();
  }
});

test("A confirmed course opens after final review even when glossary examples are pending", async () => {
  const f = await fixture();
  const original = DemoAIProvider.prototype.complete;
  const title = "Основы линейных уравнений";
  try {
    const concepts = ["equation", "root", "check"].map((id, i) => ({
      id, title: ["Уравнение", "Корень", "Проверка"][i],
      description: ["Равенство с неизвестным", "Значение, обращающее уравнение в верное равенство", "Подстановка корня в исходное уравнение"][i],
      band: "core", prerequisites: [], related: [], criteria: ["Объяснить понятие"], difficulty: 0.2,
    }));
    const lesson = {
      id: "equations", title, kind: "theory", concepts: concepts.map((c) => c.id),
      prerequisites: [], objective: "Решать и проверять уравнения", criteria: ["Подставить корень"], minutes: 25, difficulty: 0.2,
    };
    const assessment = {
      lessons: [{ lessonId: lesson.id, format: "mixed", independentCheck: lesson.objective, rubric: lesson.criteria }],
      finalAssessment: { objectives: ["Решить уравнение", "Проверить корень"], rubric: ["Найден корень", "Приведена проверка"] },
    };
    const steps = [
      [0, "curriculum_intent", {
        domain: title, scope: title, scopeType: "targeted", objective: lesson.objective,
        startLevel: "Начальный", targetLevel: "Базовый", depth: "standard", audience: "Школьник",
        prerequisites: [], outcomes: assessment.finalAssessment.objectives, estimatedHours: 1,
      }],
      [1, "curriculum_architect", { domain: title, boundaries: [title], excluded: [], concepts }],
      [3, "curriculum_pedagogy", {
        title, description: "Практика решения уравнений", domain: title, estimatedHours: 1,
        modules: [{ id: "module", title, objective: lesson.objective, lessons: [lesson] }],
        checkpoints: [{ afterModule: "module", objective: lesson.objective, concepts: lesson.concepts }],
        finalProject: { description: lesson.objective, criteria: lesson.criteria },
      }],
      [4, "curriculum_final_assessment", assessment],
    ] as const;
    const job = await createGenerationJob(f.db, "a", "curriculum", { goal: title, intakeId: "test-intake" });
    for (const [ordinal, role, output] of steps)
      await f.db.run(
        "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        ["early-"+ordinal, job.id, ordinal, role, "fixture", JSON.stringify(output), "completed", 0, Date.now()],
      );
    await f.db.run("UPDATE generation_jobs SET stage=8 WHERE id=?", [job.id]);
    const calls: string[] = [];
    DemoAIProvider.prototype.complete = async (role) => {
      calls.push(role);
      return JSON.stringify({ verdict: "accept", issues: [], summary: "Программа согласована", expertReviewRequired: true });
    };
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).status, "pending");
    const ready = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(ready.status, "review");
    assert.deepEqual(calls, ["curriculum_verifier"]);
    const published = await publishCurriculum(f.db, "a", job.id);
    assert.ok("courseId" in published);
    const glossary = await glossaryView(f.db, "a", published.courseId);
    assert.equal(glossary.concepts.length, 3);
    assert.ok(glossary.concepts.every((entry) => entry.example === "" && entry.state === "NOT_INTRODUCED"));
  } finally {
    DemoAIProvider.prototype.complete = original;
    f.close();
  }
});
async function fixture() {
  const file = new DatabaseSync(":memory:");
  file.exec("PRAGMA foreign_keys=ON");
  file.exec(readFileSync("db/schema.sql", "utf8"));
  let depth = 0;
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
      if (depth) return fn(db);
      depth++;
      file.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(db);
        file.exec("COMMIT");
        return result;
      } catch (e) {
        file.exec("ROLLBACK");
        throw e;
      } finally {
        depth--;
      }
    },
  };
  await migrate(db, false);
  for (const id of ["a", "b"])
    await db.run(
      "INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)",
      [id, id + "@example.test", id, "disabled", Date.now()],
    );
  await db.run(
    "INSERT INTO courses(id,user_id,title,description,category,color,icon,hours,level,goal,provider,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      "course",
      "a",
      "Учебный курс",
      "Связанные уроки",
      "Обучение",
      "#fff",
      "math",
      1,
      "beginner",
      "Учиться последовательно",
      "test",
      Date.now(),
    ],
  );
  for (let i = 0; i < 2; i++) {
    await db.run(
      "INSERT INTO skills(id,course_id,title,description,position) VALUES(?,?,?,?,?)",
      ["skill" + i, "course", "Тема " + i, "Описание", i],
    );
    await db.run(
      "INSERT INTO lessons(id,course_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?)",
      [
        "lesson" + i,
        "course",
        "skill" + i,
        "Урок " + i,
        "Переменная хранит значение под именем. Например, x = 4 связывает имя x с числом 4.",
        10,
        i,
      ],
    );
  }
  const concepts: CourseConcept[] = [
    {
      id: "variable",
      title: "Переменная",
      aliases: ["имя значения"],
      definition: "Переменная связывает имя со значением.",
      simpleExplanation: "Имя помогает обратиться к сохранённому значению.",
      example: "В записи x = 4 имя x связано с числом 4.",
      prerequisites: [],
      related: [],
      firstLessonId: "lesson0",
      criteria: ["Объяснить связь имени и значения"],
      difficulty: 0.2,
    },
  ];
  await saveConcepts(db, "course", concepts);
  await db.run(
    "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?)",
    [
      "exercise",
      "lesson0",
      "number",
      "Чему равно x после x = 7?",
      "[]",
      "7",
      "Посмотрите на присваивание.",
      "Имя связано с числом 7.",
      "[]",
      0.3,
    ],
  );
  return {
    db,
    file,
    concepts,
    lesson: (await db.get("SELECT * FROM lessons WHERE id='lesson0'"))!,
    close() {
      file.close();
    },
  };
}
test("Registry rejects dangling prerequisites, cycles and foundations scheduled after a dependent concept", async () => {
  const f = await fixture();
  try {
    const base = f.concepts[0],
      lessons = [
        { id: "lesson0", position: 0 },
        { id: "lesson1", position: 1 },
      ];
    assert.deepEqual(registryErrors(f.concepts, lessons), []);
    assert.ok(
      registryErrors([{ ...base, prerequisites: ["missing"] }], lessons).length,
    );
    assert.ok(
      registryErrors(
        [
          { ...base, prerequisites: ["advanced"] },
          {
            ...base,
            id: "advanced",
            firstLessonId: "lesson1",
            prerequisites: [],
          },
        ],
        lessons,
      ).some((x) => x.includes("будущего")),
    );
    assert.ok(
      registryErrors(
        [
          { ...base, prerequisites: ["other"] },
          { ...base, id: "other", prerequisites: ["variable"] },
        ],
        lessons,
      ).some((x) => x.includes("Цикл")),
    );
  } finally {
    f.close();
  }
});
test("Theory references reject future, missing and merely mentioned knowledge in six different disciplines", () => {
  for (const [title, alias] of [
    ["Скорость", "v"],
    ["Переменная", "variable"],
    ["Исторический источник", "летопись"],
    ["Квадратное уравнение", "ax²+bx+c=0"],
    ["Past Simple", "прошедшее время"],
    ["Лирский язык", "mi"],
  ]) {
    const theory = `${title} объяснено простыми словами. Разобранный пример для понятия ${title}.`;
    const context: any = {
      currentLessonId: "now",
      registry: [
        {
          id: "current",
          title,
          aliases: [alias],
          placement: "current",
          prerequisites: [],
        },
        { id: "future", placement: "future", prerequisites: [] },
      ],
      priorTheory: [],
    };
    const bundle: ConsistencyBundle = {
      theory,
      exercises: [
        {
          id: "ex",
          kind: "text",
          prompt: "Примените правило",
          options: [],
          answerJson: '"ответ"',
          hint: "Объясните правило",
          explanation: "Применено правило",
          rubric: [],
          difficulty: 0.4,
        },
      ],
    };
    const report: ConsistencyReview = {
      approved: true,
      violations: [],
      additionalConcepts: [],
      usage: [
        {
          conceptId: "current",
          mode: "introduced",
          quote: theory.split(". ")[0],
          exampleQuote: theory.split(". ")[1],
        },
      ],
      assessments: [
        {
          exerciseId: "ex",
          objective: "Применить правило",
          requiredConcepts: ["current"],
          theoryRefs: [
            { conceptId: "current", lessonId: "now", quote: theory },
          ],
          criteria: ["Правило применено"],
        },
      ],
    };
    assert.deepEqual(alignmentErrors(report, context, bundle), []);
    assert.ok(
      alignmentErrors(
        {
          ...report,
          usage: [
            {
              ...report.usage[0],
              exampleQuote: "Такого примера в теории нет.",
            },
          ],
        },
        context,
        bundle,
      ).length,
    );
    assert.ok(
      alignmentErrors(
        {
          ...report,
          assessments: [
            { ...report.assessments[0], requiredConcepts: ["future"] },
          ],
        },
        context,
        bundle,
      ).some((s) => s.includes("будущ")),
    );
    assert.ok(
      alignmentErrors(
        { ...report, usage: [{ ...report.usage[0], mode: "preview" }] },
        context,
        bundle,
      ).some((s) => s.includes("упоминание")),
    );
    assert.ok(
      alignmentErrors(
        {
          ...report,
          assessments: [
            {
              ...report.assessments[0],
              theoryRefs: [
                {
                  conceptId: "current",
                  lessonId: "future-lesson",
                  quote: theory,
                },
              ],
            },
          ],
        },
        context,
        bundle,
      ).length,
    );
  }
});
test("Opening or reading a concept never grants mastery; repeated copies do not create independent evidence", async () => {
  const f = await fixture();
  try {
    await conceptEvent(f.db, "a", "course", "variable", "introduced", "view");
    let state = (await glossaryView(f.db, "a", "course")).concepts[0];
    assert.equal(state.state, "INTRODUCED");
    assert.equal(state.knowledge!.observations, 0);
    await conceptEvent(f.db, "a", "course", "variable", "explained", "read");
    assert.equal(
      (await glossaryView(f.db, "a", "course")).concepts[0].state,
      "EXPLAINED",
    );
    for (let i = 0; i < 3; i++)
      await conceptEvent(
        f.db,
        "a",
        "course",
        "variable",
        "attempt",
        "attempt" + i,
        {
          score: 1,
          hints: 0,
          assisted: false,
          exerciseId: i === 2 ? "new" : "same",
          kind: "number",
        },
      );
    state = (await glossaryView(f.db, "a", "course")).concepts[0];
    assert.equal(state.state, "MASTERED");
    assert.equal(state.knowledge!.observations, 3);
    await conceptEvent(f.db, "a", "course", "variable", "attempt", "attempt2", {
      score: 0,
      hints: 0,
      assisted: false,
      exerciseId: "new",
      kind: "number",
    });
    assert.equal(
      (await glossaryView(f.db, "a", "course")).concepts[0].knowledge!
        .observations,
      3,
    );
    await conceptEvent(f.db, "a", "course", "variable", "confused", "help");
    assert.equal(
      (await glossaryView(f.db, "a", "course")).concepts[0].state,
      "NEEDS_REVIEW",
    );
    assert.equal(
      (await glossaryView(f.db, "b", "course")).concepts[0].state,
      "NOT_INTRODUCED",
    );
  } finally {
    f.close();
  }
});
test("Missing prerequisites produce a persistent personal explanation; confirmed diagnosis bypasses explanation without declaring mastery", async () => {
  const f = await fixture();
  try {
    await ensureLessonConsistency(f.db, "a", f.lesson);
    const exercise = (await f.db.get(
      "SELECT * FROM exercises WHERE id='exercise'",
    ))!;
    const gate = await prepareExerciseGate(f.db, "a", f.lesson, exercise);
    assert.equal(gate.ready, false);
    assert.equal(gate.bridges.length, 1);
    await assert.rejects(acknowledgeBridge(f.db, "b", gate.bridges[0].id));
    await acknowledgeBridge(f.db, "a", gate.bridges[0].id);
    assert.equal(
      (await prepareExerciseGate(f.db, "a", f.lesson, exercise)).ready,
      true,
    );
    await conceptEvent(
      f.db,
      "b",
      "course",
      "variable",
      "diagnostic",
      "verified-question",
      { confirmed: true },
    );
    assert.equal(
      (await prepareExerciseGate(f.db, "b", f.lesson, exercise)).ready,
      true,
    );
    assert.equal(
      (await glossaryView(f.db, "b", "course")).concepts[0].state,
      "ASSESSED",
    );
    await f.db.run(
      "UPDATE concept_knowledge SET probability=0.15,observations=2 WHERE user_id='a'",
    );
    const weak = await prepareExerciseGate(f.db, "a", f.lesson, exercise);
    assert.equal(weak.ready, true);
    assert.ok(weak.guidance);
    assert.ok(weak.difficulty < exercise.difficulty);
  } finally {
    f.close();
  }
});
test("Separate semantic rejection triggers repair and a fresh review; a repeatedly rejected bundle is never published", async () => {
  const f = await fixture(),
    complete = DemoAIProvider.prototype.complete;
  let calls = 0;
  try {
    const original: ConsistencyBundle = {
      theory: f.lesson.content,
      exercises: [],
    };
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "consistency_review" && input.kind !== "registry") {
        calls++;
        const r = JSON.parse(await complete.call(this, role, input));
        if (calls === 1) {
          r.approved = false;
          r.violations = [
            {
              code: "unknown_term",
              target: "theory",
              conceptIds: ["variable"],
              detail: "В определении используется необъяснённый термин.",
            },
          ];
        }
        return JSON.stringify(r);
      }
      if (role === "consistency_repair")
        return JSON.stringify({
          ...input.candidate,
          theory:
            input.candidate.theory +
            " Дополнительное объяснение с новым примером.",
        });
      return complete.call(this, role, input);
    };
    const repaired = await repairAndReview(f.db, "a", f.lesson, original);
    assert.equal(calls, 2);
    assert.match(repaired.bundle.theory, /Дополнительное объяснение/);
    assert.equal(
      (await f.db.get("SELECT status FROM lce_checks WHERE id=?", [
        repaired.id,
      ]))!.status,
      "repaired",
    );
    assert.equal(
      (await f.db.get("SELECT content FROM lessons WHERE id=?", [f.lesson.id]))!
        .content,
      original.theory,
    );
    DemoAIProvider.prototype.complete = async function (role, input) {
      if (role === "consistency_review")
        return JSON.stringify({
          approved: false,
          violations: [
            {
              code: "incorrect_content",
              target: "theory",
              conceptIds: [],
              detail: "Проблема остаётся после исправления.",
            },
          ],
          usage: [],
          assessments: [],
          additionalConcepts: [],
        });
      return complete.call(this, role, input);
    };
    await assert.rejects(repairAndReview(f.db, "a", f.lesson, original));
    assert.equal(
      (await f.db.get("SELECT content FROM lessons WHERE id=?", [f.lesson.id]))!
        .content,
      original.theory,
    );
    assert.ok(
      Number(
        (await f.db.get(
          "SELECT COUNT(*) AS n FROM lce_checks WHERE status='rejected'",
        ))!.n,
      ) >= 4,
    );
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});
test("The catalogue contains full course programmes, keeps broad goals supported and does not list isolated variable/mate lessons", () => {
  assert.ok(topicCatalog.length >= 1000);
  assert.equal(
    new Set(topicCatalog.map((t) => t.title)).size,
    topicCatalog.length,
  );
  for (const goal of [
    "Python с нуля",
    "Хочу научиться шахматам",
    "Физка ОГЭ",
    "Анализ данных на Python",
    "Байесовская статистика",
  ])
    assert.equal(topicSupport(goal).status, "supported", goal);
  assert.ok(
    !topicCatalog.some((t) =>
      /^(переменные|мат в один ход|линейное уравнение)$/i.test(t.title),
    ),
  );
  assert.equal(topicSupport("Телепортация силой мысли").status, "unsupported");
});

test("Deleting a review actor retains shared verified material without sharing learner knowledge", async () => {
  const f = await fixture();
  try {
    await ensureLessonConsistency(f.db, "b", f.lesson);
    const check = (await f.db.get(
      "SELECT id FROM lce_checks WHERE user_id='b' AND kind='lesson' AND status='passed'",
    ))!;
    assert.ok(check);
    await f.db.run("DELETE FROM users WHERE id='b'");
    assert.equal(
      (await f.db.get("SELECT user_id FROM lce_checks WHERE id=?", [check.id]))!
        .user_id,
      null,
    );
    const gate = await prepareExerciseGate(
      f.db,
      "a",
      f.lesson,
      (await f.db.get("SELECT * FROM exercises WHERE id='exercise'"))!,
    );
    assert.equal(gate.ready, false);
    assert.ok(gate.bridges.length > 0);
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM exercise_alignment WHERE exercise_id='exercise'",
      ))!.n,
      1,
    );
  } finally {
    f.close();
  }
});

test("A legacy registry resumes checked parts across requests and never exposes a partial graph", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  try {
    await f.db.run("DELETE FROM course_concepts WHERE course_id='course'");
    for (let i = 2; i < 4; i++) {
      await f.db.run(
        "INSERT INTO skills(id,course_id,title,description,position) VALUES(?,?,?,?,?)",
        ["skill" + i, "course", "Раздел " + i, "Описание", i],
      );
      await f.db.run(
        "INSERT INTO lessons(id,course_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?)",
        [
          "lesson" + i,
          "course",
          "skill" + i,
          "Раздел " + i,
          "Правило помогает решить пример. Например, значение равно четырём.",
          5,
          i,
        ],
      );
    }
    await assert.rejects(
      ensureCourseConcepts(f.db, "a", "course", 1),
      (e: any) => e.status === 425,
    );
    assert.equal(
      (await f.db.get("SELECT COUNT(*) AS n FROM course_concepts"))!.n,
      0,
    );
    const completed = (await f.db.get(
      "SELECT COUNT(*) AS n FROM lce_checks WHERE kind='registry' AND status='passed'",
    ))!.n;
    assert.equal(completed, 1);
    DemoAIProvider.prototype.complete = async function (role, input) {
      const output = await complete.call(this, role, input);
      if (role !== "concept_registry" || !input.existingConcepts?.length)
        return output;
      const parsed = JSON.parse(output);
      parsed.concepts.unshift({
        ...input.existingConcepts[0],
        definition: "Неверная попытка перезаписи прежнего понятия",
      });
      return JSON.stringify(parsed);
    };
    const concepts = await ensureCourseConcepts(f.db, "a", "course", 1);
    assert.equal(concepts.length, 4);
    assert.ok(
      concepts.every((c) => !c.definition.includes("попытка перезаписи")),
    );
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM lce_checks WHERE kind='registry' AND status='passed'",
      ))!.n,
      2,
    );
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("Optional unplanned domain nodes do not crash registry placement; missing required foundations are rejected", () => {
  const nodes = [
    { id: "core", prerequisites: [], related: ["optional"] },
    { id: "optional", prerequisites: [], related: [] },
  ];
  assert.deepEqual(plannedConcepts(nodes, [{ id: "lesson", concepts: ["core"] }]), [
    { id: "core", prerequisites: [], related: [], firstLessonId: "lesson" },
  ]);
  assert.throws(
    () =>
      plannedConcepts(
        [{ ...nodes[0], prerequisites: ["optional"] }, nodes[1]],
        [{ id: "lesson", concepts: ["core"] }],
      ),
    /предварительного понятия/,
  );
});

test("Stage eight repairs plan order, resumes an exhausted assessment review, and checks each registry part", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  try {
    const subject = "Основы арифметики";
    const criteria = ["Решить пример"];
    const concepts = Array.from({ length: 11 }, (_, i) => ({
      id: `concept-${i}`,
      title: `Понятие ${i}`,
      description: `Описание понятия ${i}`,
      band: "core",
      prerequisites: i === 1 ? ["concept-0"] : [],
      related: i === 0 ? ["concept-10"] : [],
      difficulty: 0.3,
      criteria,
    }));
    const lessons = concepts.map((c, i) => ({
      id: `lesson-${i}`,
      title: c.title,
      kind: "theory",
      concepts: [c.id],
      prerequisites: [],
      objective: c.description,
      criteria,
      minutes: 5,
      difficulty: c.difficulty,
    }));
    const blueprint = {
      title: subject,
      description: "Практика арифметики",
      domain: subject,
      estimatedHours: 1,
      modules: [{ id: "module", title: subject, objective: subject, lessons }],
      checkpoints: [
        { afterModule: "module", objective: subject, concepts: ["concept-0"] },
      ],
      finalProject: { description: "Решить задачу", criteria },
    };
    const reversed = {
      ...blueprint,
      modules: [{ ...blueprint.modules[0], lessons: [...lessons].reverse() }],
    };
    const assessment = {
      lessons: lessons.map((l) => ({
        lessonId: l.id,
        format: "number",
        independentCheck: "Вычислить результат",
        rubric: criteria,
      })),
      finalAssessment: {
        objectives: ["Сложить числа", "Вычесть числа"],
        rubric: ["Сумма верна", "Разность верна"],
      },
    };
    const review = {
      verdict: "accept",
      issues: [],
      summary: "Проверено",
      expertReviewRequired: true,
    };
    const finalIssue = {
      severity: "major",
      target: "final-assessment",
      message: "Укажите критерий проверки сложения с переносом.",
    };
    const lessonIssue = {
      severity: "major",
      target: "lesson-9",
      message: "Укажите знак результата в критерии проверки.",
    };
    const correctedCriterion = "Сумма с переносом вычислена верно";
    const job = await createGenerationJob(f.db, "a", "curriculum", {
      goal: subject,
    });
    const intent = {
      domain: subject,
      scope: subject,
      scopeType: "targeted",
      objective: subject,
      startLevel: "Начальный",
      targetLevel: "Базовый",
      depth: "standard",
      audience: "Школьники",
      prerequisites: [],
      outcomes: assessment.finalAssessment.objectives,
      estimatedHours: 1,
    };
    const steps = {
      0: intent,
      1: { domain: subject, boundaries: [subject], excluded: [], concepts },
      3: blueprint,
      4: assessment,
      5: review,
      6: reversed,
      7: assessment,
    };
    for (const [ordinal, output] of Object.entries(steps))
      await f.db.run(
        "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        [
          `step-${ordinal}`,
          job.id,
          Number(ordinal),
          "fixture",
          "fixture",
          JSON.stringify(output),
          Number(ordinal) === 6 ? "skipped" : "completed",
          0,
          Date.now(),
        ],
      );
    await f.db.run("UPDATE generation_jobs SET stage=8 WHERE id=?", [job.id]);

    let curriculumReviews = 0;
    let registryGenerations = 0;
    let registryReviews = 0;
    let repairAssessment = false;
    let repairRegistry = false;
    let registryReviewSlow = false;
    const example = "Например, к 2 прибавляем 3: 2 + 3 = 5.";
    const registryViolation = {
      code: "missing_example",
      target: "example",
      conceptIds: ["concept-0"],
      detail: "Покажите действие и его результат на числах.",
    };
    DemoAIProvider.prototype.complete = async function (role, data) {
      if (role === "curriculum_verifier") {
        curriculumReviews++;
        const issues =
          data.structuralIssues.passed &&
          !data.assessment.finalAssessment.rubric.includes(correctedCriterion)
            ? [finalIssue, lessonIssue]
            : [];
        return JSON.stringify({
          ...review,
          verdict: issues.length ? "revise" : "accept",
          issues,
        });
      }
      if (role === "curriculum_refiner") {
        if (data.structuralIssues.passed) {
          assert.deepEqual(data.criticIssues.issues, [finalIssue, lessonIssue]);
        } else {
          assert.equal(data.blueprint.modules[0].lessons[0].id, "lesson-10");
          assert.ok(
            data.structuralIssues.errors.includes(
              "concept_prerequisite_order:concept-1:concept-0",
            ),
          );
        }
        return JSON.stringify(blueprint);
      }
      if (role === "curriculum_assessment") {
        const selected = new Set(data.lessons.map((l: { id: string }) => l.id));
        const checks = assessment.lessons.filter((a) => selected.has(a.lessonId));
        assert.deepEqual(data.previousAssessment.lessons, checks);
        assert.ok(!data.reviewIssues.some((i: { target: string }) => i.target === finalIssue.target));
        const revise = repairAssessment && data.reviewIssues.some(
          (i: { target: string }) => i.target === lessonIssue.target,
        );
        return JSON.stringify({
          lessons: checks.map((a) =>
            revise && a.lessonId === lessonIssue.target
              ? { ...a, rubric: ["Знак результата верен"] }
              : a,
          ),
        });
      }
      if (role === "curriculum_final_assessment") {
        assert.deepEqual(data.modules[0].lessons.map((l: { id: string }) => l.id), lessons.map((l) => l.id));
        const revise = repairAssessment && data.reviewIssues.some(
          (i: { target: string }) => i.target === finalIssue.target,
        );
        return JSON.stringify(revise
          ? { ...assessment.finalAssessment, rubric: [correctedCriterion, "Разность верна"] }
          : assessment.finalAssessment);
      }
      const output = await complete.call(this, role, data);
      if (role === "concept_registry") {
        registryGenerations++;
        const draft = JSON.parse(output);
        Object.assign(draft.concepts[0], {
          firstLessonId: "missing-lesson",
          prerequisites: ["unknown-concept"],
          related: [],
          example: "Выполните сложение.",
        });
        return JSON.stringify(draft);
      }
      if (role === "concept_registry_repair") {
        registryGenerations++;
        assert.deepEqual(data.items.map((item: { issues: unknown }) => item.issues), [[registryViolation]]);
        return JSON.stringify({
          concepts: [{
            id: "concept-0",
            definition: null,
            simpleExplanation: null,
            example: repairRegistry ? example : "Выполните сложение.",
          }],
        });
      }
      if (role === "consistency_review" && data.kind === "registry") {
        assert.ok(data.requestTimeoutMs > 45000);
        if (registryReviewSlow) throw new GatewayError("timeout", 504, "Review timed out");
        registryReviews++;
        if (data.registry.concepts[0].id === "concept-0") {
          assert.deepEqual(data.existingConcepts, []);
          assert.deepEqual(data.plannedConcepts.map((c: { id: string }) => c.id), ["concept-10"]);
          assert.equal(data.plannedConcepts[0].example, undefined);
          if (data.registry.concepts[0].example !== example)
            return JSON.stringify({
              ...JSON.parse(output),
              approved: false,
              violations: [registryViolation],
            });
        } else {
          assert.deepEqual(data.plannedConcepts, []);
          assert.equal(data.existingConcepts[0].example, example);
        }
      }
      return output;
    };

    const refine = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(refine.stage, 6);
    assert.equal(registryReviews, 0);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 8);
    const secondRefinement = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(secondRefinement.status, "pending");
    assert.equal(secondRefinement.stage, 6);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 8);
    const failed = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.stage, 8);
    assert.equal(failed.retryRefinement, true);
    assert.match(failed.errorCode, /Остались существенные замечания/);
    assert.equal(registryReviews, 0);
    await assert.rejects(retryGenerationJob(f.db, "b", job.id), /не найдено/);
    const retried = await retryGenerationJob(f.db, "a", job.id);
    assert.equal(retried.status, "pending");
    assert.equal(retried.stage, 6);
    repairAssessment = true;
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 7);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 8);
    const checkpoint = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(checkpoint.stage, 8);
    assert.equal(checkpoint.status, "pending");
    assert.equal(registryReviews, 0);
    const savedReviewCount = curriculumReviews;
    for (let attempt = 1; attempt <= 6; attempt++) {
      const draft = await advanceGenerationJob(f.db, "a", job.id);
      assert.equal(draft.stage, 8);
      assert.equal(draft.status, "pending");
      assert.equal(registryReviews, attempt - 1);
      const state = await advanceGenerationJob(f.db, "a", job.id);
      assert.equal(state.stage, 8);
      assert.equal(state.status, attempt < 6 ? "pending" : "failed");
      assert.equal(state.registryRepairing, attempt < 6);
      assert.deepEqual(state.registryIssues, [{ target: "Понятие 0", message: registryViolation.detail }]);
      assert.equal(registryReviews, attempt);
      if (attempt === 6) assert.match(state.errorCode, /Реестр понятий не прошёл проверку/);
    }
    assert.equal(curriculumReviews, savedReviewCount);
    const retryRegistry = await retryGenerationJob(f.db, "a", job.id);
    assert.equal(retryRegistry.stage, 8);
    assert.equal(retryRegistry.status, "pending");
    repairRegistry = true;
    const draft = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(draft.status, "pending");
    assert.equal(registryReviews, 6);
    const savedGenerations = registryGenerations;
    registryReviewSlow = true;
    for (let attempt = 0; attempt < 2; attempt++) {
      const timedOut = await advanceGenerationJob(f.db, "a", job.id);
      assert.equal(timedOut.status, "pending");
      assert.equal(timedOut.stage, 8);
      assert.equal(timedOut.errorCode, "timeout:consistency_review");
      assert.equal(registryGenerations, savedGenerations);
    }
    registryReviewSlow = false;
    const first = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(first.status, "pending");
    assert.equal(first.stage, 8);
    assert.equal(registryReviews, 7);
    assert.equal(registryGenerations, savedGenerations);
    assert.equal((await advanceGenerationJob(f.db, "a", job.id)).stage, 8);
    const result = await advanceGenerationJob(f.db, "a", job.id);
    assert.equal(result.status, "review");
    assert.equal(result.stage, 9);
    assert.equal(registryReviews, 8);
    assert.equal(curriculumReviews, savedReviewCount);
    const approvedAssessment = result.result.blueprint.assessment;
    assert.equal(approvedAssessment.finalAssessment.rubric[0], correctedCriterion);
    assert.deepEqual(approvedAssessment.lessons[9].rubric, ["Знак результата верен"]);
    const registry = result.result.blueprint.conceptRegistry;
    assert.equal(registry.length, 11);
    assert.deepEqual(registry[0].related, ["concept-10"]);
    assert.deepEqual(registry[0].prerequisites, []);
    assert.equal(registry[0].firstLessonId, "lesson-0");
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("The final rubric uses all 30 lessons and replaces a saved first-batch rubric", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  try {
    const goal = "Основы TypeScript";
    const objectives = ["Описать тип данных", "Реализовать учебный модуль"];
    const criteria = ["Проверить структуру данных"];
    const concepts = ["arrays", "objects", "modules"].map((id) => ({
      id, title: id, description: "Прикладное понятие", band: "core",
      prerequisites: [], related: [], difficulty: 0.3, criteria,
    }));
    const lessons = Array.from({ length: 30 }, (_, i) => ({
      id: `l${String(i + 1).padStart(2, "0")}`,
      title: `Практика TypeScript ${i + 1}`,
      objective: i === 29 ? "Подключить итоговый модуль" : "Описать входные данные",
      kind: "practice",
      prerequisites: [],
      concepts: [concepts[i % concepts.length].id],
      criteria, minutes: 20, difficulty: 0.3,
    }));
    const blueprint = {
      title: goal, description: "Вводный практический курс", domain: goal, estimatedHours: 10,
      modules: Array.from({ length: 3 }, (_, i) => ({
        id: `module-${i}`, title: `Раздел ${i + 1}`, objective: goal,
        lessons: lessons.slice(i * 10, (i + 1) * 10),
      })),
      checkpoints: [{ afterModule: "module-2", objective: goal, concepts: ["modules"] }],
      finalProject: { description: "Собрать типизированный проект", criteria },
    };
    const checks = lessons.map((l) => ({
      lessonId: l.id, format: "code", independentCheck: l.objective, rubric: criteria,
    }));
    const stale = {
      objectives,
      rubric: ["Курс не готов, представлены только l01–l08", "Программа компилируется"],
    };
    const corrected = {
      objectives,
      rubric: ["Входные данные описаны типами", "Итоговый модуль подключён и работает"],
    };
    const issue = {
      target: "assessment.finalAssessment.rubric[7]",
      severity: "major",
      message: "Уберите утверждение, что в плане только l01–l08.",
    };
    const intent = {
      domain: goal, scope: goal, scopeType: "targeted", objective: goal,
      startLevel: "Начальный", targetLevel: "Базовый", depth: "standard", audience: "Взрослые",
      prerequisites: [], outcomes: objectives, estimatedHours: 10,
    };
    const domain = { domain: goal, boundaries: [goal], excluded: [], concepts };
    let fullRequests = 0;
    DemoAIProvider.prototype.complete = async function (role, data) {
      if (role === "curriculum_final_assessment") {
        fullRequests++;
        const completePlan = data.modules.flatMap((m: { lessons: { id: string; check: string }[] }) => m.lessons);
        assert.deepEqual(completePlan.map((l: { id: string }) => l.id), lessons.map((l) => l.id));
        assert.equal(completePlan[29].check, "Подключить итоговый модуль");
        assert.ok(!JSON.stringify(data).includes(stale.rubric[0]));
        if (fullRequests === 2) assert.deepEqual(data.reviewIssues, [issue]);
        return JSON.stringify(corrected);
      }
      if (role === "curriculum_verifier") {
        assert.deepEqual(data.assessment.finalAssessment, corrected);
        return JSON.stringify({ verdict: "accept", issues: [], summary: "Проверено", expertReviewRequired: true });
      }
      throw new Error(`Unexpected generation: ${role}`);
    };
    for (const stage of [4, 8]) {
      const user = stage === 4 ? "a" : "b";
      const job = await createGenerationJob(f.db, user, "curriculum", { goal });
      const save = (ordinal: number, output: unknown, role = "fixture") => f.db.run(
        "INSERT INTO generation_steps(id,job_id,ordinal,role,input_hash,output,status,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        [`${job.id}-${ordinal}`, job.id, ordinal, role, "fixture", JSON.stringify(output), "completed", 0, Date.now()],
      );
      await save(0, intent);
      await save(1, domain);
      await save(3, blueprint);
      if (stage === 4) {
        for (let offset = 0; offset < checks.length; offset += 8)
          await save(1400 + offset / 8, {
            lessons: checks.slice(offset, offset + 8), finalAssessment: stale,
          });
        await f.db.run("UPDATE generation_jobs SET stage=4 WHERE id=?", [job.id]);
      } else {
        await save(6, blueprint);
        await save(7, { lessons: checks, finalAssessment: stale });
        await save(952, { verdict: "revise", issues: [issue], summary: "Исправить рубрику" });
        await f.db.run("UPDATE generation_jobs SET stage=8,status='failed',error_code=? WHERE id=?", [
          "Остались существенные замечания после двух проходов исправления. Требуется предметная проверка.",
          job.id,
        ]);
        assert.equal((await retryGenerationJob(f.db, user, job.id)).stage, 8);
      }
      const updated = await advanceGenerationJob(f.db, user, job.id);
      assert.equal(updated.stage, stage === 4 ? 5 : 8);
      const saved = await f.db.get(
        "SELECT role,output FROM generation_steps WHERE job_id=? AND ordinal=?",
        [job.id, stage === 4 ? 4 : 7],
      );
      assert.equal(saved?.role, "curriculum_final_assessment");
      const result = JSON.parse(saved?.output);
      assert.deepEqual(result.finalAssessment, corrected);
      assert.deepEqual(result.lessons, checks);
      if (stage === 8) {
        const verified = await advanceGenerationJob(f.db, user, job.id);
        assert.equal(verified.status, "pending");
        assert.equal(verified.stage, 8);
        assert.equal(verified.errorCode, null);
      }
    }
    assert.equal(fullRequests, 2);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("A saved TypeScript registry rejection repairs the JSON example without changing neighboring entries", async () => {
  const f = await fixture();
  const complete = DemoAIProvider.prototype.complete;
  try {
    const topic: CourseConcept = {
      id: "untrusted-data",
      title: "Непроверенные данные и границы типизации",
      aliases: ["unknown"],
      definition: "Проверяйте поля отдельно от обработки ошибки разбора.",
      simpleExplanation: "Сначала разберите JSON, затем проверьте форму значения.",
      example: "Используйте typeof, чтобы различить строки и числа.",
      firstLessonId: "l22",
      prerequisites: ["typeof"],
      related: [],
      criteria: ["Различить тип поля и синтаксическую ошибку"],
      difficulty: 0.3,
    };
    const neighbor: CourseConcept = {
      ...topic,
      id: "typeof",
      title: "Проверка типа через typeof",
      aliases: [],
      definition: "Оператор typeof возвращает строку с именем типа значения.",
      simpleExplanation: "typeof помогает различить строку и число.",
      example: "typeof 3 возвращает 'number'.",
      firstLessonId: "l12",
      prerequisites: [],
    };
    const course = { title: "Основы TypeScript" };
    const input = {
      course,
      selectedConcepts: [neighbor, topic],
      lessons: [
        { id: "l12", position: 11, title: "Сужение типов", concepts: [neighbor.id] },
        { id: "l22", position: 21, title: "Безопасная проверка JSON", concepts: [topic.id] },
      ],
    };
    const issue = {
      code: "missing_example",
      target: "example",
      conceptIds: [topic.title + "."],
      detail: "Добавьте в l22 проверку результата JSON.parse как unknown. Покажите три случая: верное имя, числовое поле name и невалидный JSON.",
    };
    const code = `function readName(source: string): string {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return "Ошибка разбора";
  }
  if (typeof value !== "object" || value === null ||
      !("name" in value) || typeof value.name !== "string") {
    return "Поле name должно быть строкой";
  }
  return value.name;
}
console.log(readName('{"name":"Ира"}')); // Ира
console.log(readName('{"name":3}')); // Поле name должно быть строкой
console.log(readName('{')); // Ошибка разбора`;
    const example = "```ts\n" + code + "\n```";
    const results: string[] = [];
    runInNewContext(transpileModule(code, {}).outputText, {
      console: { log: (value: string) => results.push(value) },
    });
    assert.deepEqual(results, ["Ира", "Поле name должно быть строкой", "Ошибка разбора"]);
    assert.ok(example.length > 400);

    const job = await createGenerationJob(f.db, "a", "curriculum", { goal: course.title });
    await f.db.run(
      "INSERT INTO lce_checks(id,user_id,job_id,target_id,kind,source_hash,status,report,candidate,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        "saved-json-review", "a", job.id, job.id, "registry", lceHash(input), "rejected",
        JSON.stringify({ approved: false, violations: [issue], structuralErrors: [] }),
        JSON.stringify({ concepts: [neighbor, topic] }), 0, Date.now(),
      ],
    );
    const roles: string[] = [];
    DemoAIProvider.prototype.complete = async function (role, data) {
      roles.push(role);
      if (role === "concept_registry_repair") {
        assert.deepEqual(data.items, [{ concept: topic, issues: [issue], exampleOnly: true }]);
        assert.deepEqual(data.lessons, [input.lessons[1]]);
        assert.deepEqual(data.prerequisites, [neighbor]);
        return JSON.stringify({ concepts: [{
          id: topic.id, example, definition: "Необязательная правка определения", simpleExplanation: null,
        }] });
      }
      assert.equal(role, "consistency_review");
      assert.deepEqual(data.registry.concepts, [neighbor, { ...topic, example }]);
      return complete.call(this, role, data);
    };
    await assert.rejects(buildRegistry(f.db, "a", input, job.id), RegistryDraftReady);
    assert.deepEqual(roles, ["concept_registry_repair"]);
    const result = await buildRegistry(f.db, "a", input, job.id);
    assert.deepEqual(roles, ["concept_registry_repair", "consistency_review"]);
    assert.deepEqual(result, [neighbor, { ...topic, example }]);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("A timed-out registry review resumes its persisted candidate without another generation", async () => {
  const f = await fixture(),
    complete = DemoAIProvider.prototype.complete;
  let generated = 0,
    fail = true;
  try {
    const lessons = await f.db.all(
        "SELECT id,title,position,content FROM lessons WHERE course_id='course' ORDER BY position",
      ),
      input = { course: { id: "course" }, lessons };
    DemoAIProvider.prototype.complete = async function (role, data) {
      if (role === "concept_registry") generated++;
      if (role === "consistency_review" && fail)
        throw Error("Temporary review timeout");
      return complete.call(this, role, data);
    };
    await assert.rejects(
      buildRegistry(f.db, "a", input),
      /Temporary review timeout/,
    );
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM lce_checks WHERE status='candidate'",
      ))!.n,
      1,
    );
    fail = false;
    const result = await buildRegistry(f.db, "a", input);
    assert.equal(result.length, 2);
    assert.deepEqual(await buildRegistry(f.db, "a", input), result);
    assert.equal(generated, 1);
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});

test("Semantic registry corrections resume automatically but stop after six rejected reviews", async () => {
  const f = await fixture(),
    complete = DemoAIProvider.prototype.complete;
  let reviews = 0;
  try {
    const lessons = await f.db.all(
        "SELECT id,title,position,content FROM lessons WHERE course_id='course' ORDER BY position",
      ),
      input = { course: { id: "course" }, lessons };
    DemoAIProvider.prototype.complete = async function (role, data) {
      if (role !== "consistency_review") return complete.call(this, role, data);
      reviews++;
      return JSON.stringify({
        approved: false,
        violations: [
          {
            code: "missing_example",
            target: "registry",
            conceptIds: [],
            detail: "Нужен содержательный пример применения.",
          },
        ],
        usage: [],
        assessments: [],
        additionalConcepts: [],
      });
    };
    await assert.rejects(
      buildRegistry(f.db, "a", input),
      (e: any) => e.status === 425,
    );
    await assert.rejects(
      buildRegistry(f.db, "a", input),
      (e: any) => e.status === 425,
    );
    await assert.rejects(
      buildRegistry(f.db, "a", input),
      (e: any) => e.status === 422,
    );
    assert.equal(reviews, 6);
    assert.equal(
      (await f.db.get(
        "SELECT COUNT(*) AS n FROM lce_checks WHERE status IN ('passed','repaired')",
      ))!.n,
      0,
    );
  } finally {
    DemoAIProvider.prototype.complete = complete;
    f.close();
  }
});
