import { randomUUID } from "node:crypto";
import { database, type DB } from "./db";
import { demoCourses, originalDemoCourses, type CourseSeed } from "./content";
import { componentFor, instructionsFor, bindNumericCheck } from "./code-engine";
import { primitiveNames, type LearningComponent } from "./types";
import { json } from "./db";
async function localizeLegacyComponents(db: DB) {
  if (
    await db.get("SELECT version FROM schema_migrations WHERE version=?", [6])
  )
    return;
  const rows = await db.all(
    "SELECT g.id,g.config,di.action,l.id AS lesson_id,l.title,l.content FROM generated_learning_components g JOIN didapt_interventions di ON di.id=g.intervention_id JOIN lessons l ON l.skill_id=di.skill_id",
  );
  for (const row of rows) {
    const old = json(row.config);
    if (
      !String(old.title).startsWith("A different way to understand ") ||
      !primitiveNames.includes(old.type)
    )
      continue;
    const e = await db.get(
      "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
      [row.lesson_id],
    );
    const exercise = e
      ? {
          ...e,
          prompt: e.prompt,
          answer: json(e.answer),
          options: json(e.options, []),
          explanation: e.explanation,
        }
      : undefined;
    const config = componentFor(
      row.title,
      {
        action: row.action,
        problem: "",
        rationale: "",
        confidence: 0,
        benefit: 0,
        cost: 0,
        score: 0,
        severity: "none",
        candidates: [],
      },
      { content: row.content },
      exercise,
    );
    config.type = old.type as LearningComponent["type"];
    config.instructions = instructionsFor(config.type);
    await db.run(
      "UPDATE generated_learning_components SET config=? WHERE id=?",
      [JSON.stringify(bindNumericCheck(config, exercise)), row.id],
    );
  }
  await db.run(
    "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
    [6, Date.now()],
  );
}
async function localizeSavedCourses(db: DB) {
  if (
    await db.get("SELECT version FROM schema_migrations WHERE version=?", [4])
  )
    return;
  for (const [key, data] of Object.entries(demoCourses)) {
    const old = originalDemoCourses[key as keyof typeof originalDemoCourses];
    const copies = await db.all(
      "SELECT id FROM courses WHERE id=? OR (provider IN ('demo','demo-fallback') AND title=?)",
      [key, old.title],
    );
    for (const copy of copies) {
      await db.run(
        "UPDATE courses SET title=?,description=?,category=? WHERE id=?",
        [data.title, data.description, data.category, copy.id],
      );
      for (let i = 0; i < data.topics.length; i++) {
        const t = data.topics[i];
        await db.run("UPDATE skills SET title=?,description=? WHERE id=?", [
          t.title,
          t.body.replace(/[#`]/g, "").slice(0, 180),
          `${copy.id}-s${i}`,
        ]);
        await db.run("UPDATE lessons SET title=?,content=? WHERE id=?", [
          t.title,
          t.body,
          `${copy.id}-l${i}`,
        ]);
        await db.run(
          "UPDATE exercises SET prompt=?,options=?,answer=?,hint=?,explanation=?,rubric=? WHERE id=?",
          [
            t.prompt,
            JSON.stringify(t.options || []),
            JSON.stringify(t.answer),
            t.hint,
            t.explanation,
            JSON.stringify(t.rubric || []),
            `${copy.id}-e${i}`,
          ],
        );
      }
      await db.run("UPDATE tests SET title=? WHERE course_id=?", [
        "Проверка знаний по курсу",
        copy.id,
      ]);
      await db.run(
        "UPDATE course_modules SET title=CASE WHEN position=0 THEN 'Основы' ELSE 'Разбор и практика' END WHERE course_id=?",
        [copy.id],
      );
    }
  }
  await db.run(
    "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
    [4, Date.now()],
  );
}
export async function insertCourse(
  db: DB,
  id: string,
  data: CourseSeed,
  userId: string | null = null,
  provider = "demo",
  goal = data.title,
) {
  await db.run(
    "INSERT INTO courses(id,user_id,title,description,category,color,icon,hours,level,goal,provider,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      id,
      userId,
      data.title,
      data.description,
      data.category,
      data.color,
      data.icon,
      data.hours,
      "Beginner",
      goal,
      provider,
      Date.now(),
    ],
  );
  for (let i = 0; i < data.topics.length; i++) {
    const t = data.topics[i],
      skill = `${id}-s${i}`,
      moduleId = `${id}-m${Math.floor(i / 3)}`,
      lesson = `${id}-l${i}`;
    if (i % 3 === 0)
      await db.run(
        "INSERT INTO course_modules(id,course_id,title,position) VALUES(?,?,?,?)",
        [
          moduleId,
          id,
          i === 0
            ? "Основы"
            : i >= data.topics.length - 3
              ? "Закрепление"
              : "Разбор и практика",
          Math.floor(i / 3),
        ],
      );
    await db.run(
      "INSERT INTO skills(id,course_id,user_id,title,description,position,importance) VALUES(?,?,?,?,?,?,?)",
      [
        skill,
        id,
        null,
        t.title,
        t.body.replace(/[#`]/g, "").slice(0, 180),
        i,
        i === data.topics.length - 1 ? 2 : 1,
      ],
    );
    if (i > 0)
      await db.run(
        "INSERT INTO skill_dependencies(skill_id,prerequisite_id) VALUES(?,?)",
        [skill, `${id}-s${i - 1}`],
      );
    await db.run(
      "INSERT INTO lessons(id,course_id,module_id,skill_id,title,content,minutes,position) VALUES(?,?,?,?,?,?,?,?)",
      [
        lesson,
        id,
        moduleId,
        skill,
        t.title,
        t.body,
        i === data.topics.length - 1 ? 20 : 7 + (i % 3),
        i,
      ],
    );
    await db.run(
      "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        `${id}-e${i}`,
        lesson,
        t.kind || "choice",
        t.prompt,
        JSON.stringify(t.options || []),
        JSON.stringify(t.answer),
        t.hint,
        t.explanation,
        JSON.stringify(t.rubric || []),
        Math.min(0.9, 0.3 + i * 0.065),
      ],
    );
  }
  await db.run("INSERT INTO tests(id,course_id,title) VALUES(?,?,?)", [
    `${id}-test`,
    id,
    "Проверка знаний по курсу",
  ]);
  return id;
}
let seedPromise: Promise<void> | undefined;
export async function ensureSeed() {
  if (
    process.env.AUTO_SEED === "false" ||
    (process.env.VERCEL === "1" && process.env.AUTO_SEED !== "true")
  )
    return;
  if (!seedPromise)
    seedPromise = (async () => {
      const db = await database();
      await db.tx(async (tx) => {
        if (process.env.DATABASE_URL?.startsWith("postgres"))
          await tx.get("SELECT pg_advisory_xact_lock(735101)");
        for (const [id, c] of Object.entries(demoCourses))
          if (!(await tx.get("SELECT id FROM courses WHERE id=?", [id])))
            await insertCourse(tx, id, c);
        for (const a of [
          {
            id: "first-step",
            title: "Первый шаг",
            description: "Завершите первый урок.",
            threshold: 1,
          },
          {
            id: "five-lessons",
            title: "Продолжайте учиться",
            description: "Завершите пять уроков.",
            threshold: 5,
          },
          {
            id: "pathfinder",
            title: "Исследователь",
            description: "Завершите десять уроков.",
            threshold: 10,
          },
        ])
          await tx.run(
            "INSERT INTO achievements(id,title,description,threshold) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description",
            [a.id, a.title, a.description, a.threshold],
          );
        await localizeSavedCourses(tx);
        if (
          !(await tx.get(
            "SELECT version FROM schema_migrations WHERE version=?",
            [5],
          ))
        ) {
          const englishCopies = await tx.all(
            "SELECT id FROM courses WHERE id='english' OR (provider IN ('demo','demo-fallback') AND title=?)",
            [demoCourses.english.title],
          );
          for (const copy of englishCopies)
            for (const i of [6, 7])
              await tx.run("UPDATE exercises SET rubric=? WHERE id=?", [
                JSON.stringify(demoCourses.english.topics[i].rubric),
                `${copy.id}-e${i}`,
              ]);
          await tx.run(
            "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)",
            [5, Date.now()],
          );
        }
        await localizeLegacyComponents(tx);
      });
    })();
  await seedPromise;
}
