import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parse } from "acorn";
import type { DB } from "../lib/db";
import { migrate } from "../lib/migrations";
import { insertCourse } from "../lib/seed";
import { demoCourses } from "../lib/content";
import { DemoAIProvider } from "../lib/ai";
import { DidaptEngine, localIntent } from "../lib/didapt-engine";
import {
  createPersonalComponent,
  personalComponents,
  personalComponentPost,
  personalComponentRender,
  compilePersonalPlayground,
  redesignPersonalInterface,
} from "../lib/personal-components";
import { personalUI, changeUI, rollbackUI } from "../lib/personal-ui";
import {
  compilePlayground,
  playgroundDocument,
} from "../lib/typescript-playground";
process.env.AI_PROVIDER = "demo";
async function fixture() {
  const file = new DatabaseSync(":memory:");
  file.exec("PRAGMA foreign_keys=ON");
  file.exec(readFileSync("db/schema.sql", "utf8"));
  let depth = 0;
  const db: DB = {
    async all(q, p = []) {
      return file.prepare(q).all(...p) as any;
    },
    async get(q, p = []) {
      return file.prepare(q).get(...p) as any;
    },
    async run(q, p = []) {
      file.prepare(q).run(...p);
    },
    async tx(fn) {
      if (depth) return fn(db);
      depth++;
      file.exec("BEGIN IMMEDIATE");
      try {
        const r = await fn(db);
        file.exec("COMMIT");
        return r;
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
      [id, id + "@test.invalid", id, "disabled", Date.now()],
    );
  await insertCourse(db, "python", demoCourses.python);
  return { db, close: () => file.close() };
}
test("DidApt routes real editor and Liquid Glass requests independently from games", () => {
  for (const message of [
    "Измени дизайн сайта добавив liquid glass",
    "Измени дизайн сайта добавив liquid glass Didapt используй",
  ])
    assert.equal(
      localIntent(message)!.operations[0].tool,
      "redesign_interface",
    );
  for (const message of [
    "Слева от основного контента курса где пустое место закинь мне мини плейграунд где я смогу код на typescript писать",
    "Создать персональный боковой UI-компонент «TypeScript Playground» слева от основного контента курса. Возможности: редактор TypeScript, кнопки Запустить и Очистить, вывод console.log, проверка ошибок типов.",
    "Добавь личный блокнот под уроком",
    "Создай виджет для списка дел",
  ])
    assert.equal(
      localIntent(message)!.operations[0].tool,
      "create_personal_component",
      message,
    );
  assert.equal(
    localIntent("Создай мини-игру по теме урока")!.operations[0].tool,
    "generate_minigame",
  );
  assert.deepEqual(
    localIntent(
      "Измени дизайн на Liquid Glass и добавь редактор TypeScript слева",
    )!.operations.map((o) => o.tool),
    ["redesign_interface", "create_personal_component"],
  );
});
test("TypeScript compilation reports actual semantic errors and emits runnable JavaScript without executing it on the server", () => {
  const valid = compilePlayground({
    code: "const n:number=3;console.log(n+2);",
  });
  assert.deepEqual(valid.diagnostics, []);
  const output: unknown[] = [];
  runInNewContext(
    valid.javascript,
    { console: { log: (v: unknown) => output.push(v) } },
    { timeout: 100 },
  );
  assert.deepEqual(output, [5]);
  const invalid = compilePlayground({
    code: 'let total:number="12";console.log(total);',
  });
  assert.ok(invalid.diagnostics.some((d) => d.code === 2322 && d.line === 1));
  assert.doesNotMatch(invalid.javascript, /:number/);
  const restricted = compilePlayground({
    code: 'import secret from "../../.env.local";console.log(secret);',
  });
  assert.ok(restricted.diagnostics.some((d) => d.code === 2307));
  const doc = playgroundDocument("unit-test");
  parse(
    doc.slice(
      doc.indexOf(">", doc.indexOf("<script")) + 1,
      doc.lastIndexOf("</script>"),
    ),
    { ecmaVersion: 2022 },
  );
  assert.match(doc, /connect-src 'none'/);
  assert.match(doc, /worker-src blob:/);
  assert.match(doc, /terminate\(\)/);
  assert.ok(!doc.includes("unsafe-eval"));
});
test("DidApt adds a private course-side playground, preserves code across reads and protects owner/revision boundaries", async () => {
  const f = await fixture();
  try {
    const result = await DidaptEngine.execute(
      f.db,
      "a",
      { tool: "create_personal_component" },
      {
        courseId: "python",
        request: "Создай слева TypeScript Playground с сохранением кода",
      },
    );
    assert.equal(result.status, "applied");
    const c = result.component;
    assert.ok(c);
    assert.equal(c.kind, "typescript");
    assert.equal(c.placement, "left");
    assert.equal((await personalComponents(f.db, "b", "python")).length, 0);
    const saved = await personalComponentPost(f.db, "a", {
      action: "save",
      id: c.id,
      revision: c.revision,
      state: { code: "const x:number=42;console.log(x);" },
    });
    assert.equal(
      (await personalComponents(f.db, "a", "python"))[0].state.code,
      "const x:number=42;console.log(x);",
    );
    await assert.rejects(
      personalComponentPost(f.db, "a", {
        action: "save",
        id: c.id,
        revision: c.revision,
        state: { code: "stale" },
      }),
      /другой вкладке/,
    );
    await assert.rejects(personalComponentRender(f.db, "b", c.id), /не найден/);
    await assert.rejects(
      compilePersonalPlayground(f.db, "b", c.id, { code: "1+1" }),
      /не найден/,
    );
    await assert.rejects(
      personalComponentPost(f.db, "b", {
        action: "configure",
        id: c.id,
        revision: 0,
        active: false,
      }),
      /не найден/,
    );
    const compiled = await compilePersonalPlayground(f.db, "a", c.id, {
      code: 'const n:number="bad";',
    });
    assert.ok(compiled.diagnostics.some((d) => d.code === 2322));
    const moved = await createPersonalComponent(
      f.db,
      "a",
      "Перенеси TypeScript Playground справа",
      { courseId: "python" },
    );
    assert.equal(moved.id, c.id);
    assert.equal(moved.placement, "right");
    assert.equal(moved.state.code, saved.state.code);
    const rollback = await personalComponentPost(f.db, "a", {
      action: "rollback",
      id: c.id,
      revision: moved.revision,
    });
    assert.equal(rollback.placement, "left");
    assert.equal(rollback.state.code, saved.state.code);
    const operation=localIntent("Убери TypeScript Playground")!.operations[0];
    assert.equal(operation.tool,"configure_personal_component");
    const hiddenResult=await DidaptEngine.execute(f.db,"a",operation,{courseId:"python",request:"Убери TypeScript Playground"});
    const hidden=hiddenResult.component!;
    await assert.rejects(personalComponentRender(f.db, "a", c.id), /скрыт/);
    assert.equal(hidden.active, false);
    assert.equal((await f.db.get("SELECT xp FROM users WHERE id='a'"))!.xp, 0);
  } finally {
    f.close();
  }
});
test("Personal utility generation has no game/quiz requirement and persists edited state privately", async () => {
  const f = await fixture();
  try {
    const c = await createPersonalComponent(
      f.db,
      "a",
      "Добавь личный блокнот",
      { courseId: "python" },
    );
    assert.equal(c.kind, "generated");
    const row = await f.db.get(
      "SELECT config FROM personal_components WHERE id=?",
      [c.id],
    );
    assert.equal("check" in JSON.parse(row!.config), false);
    const saved = await personalComponentPost(f.db, "a", {
      action: "save",
      id: c.id,
      revision: c.revision,
      state: { note: "Моя заметка только для меня" },
    });
    const rendered = await personalComponentRender(f.db, "a", c.id);
    assert.match(rendered.html, /Моя заметка только для меня/);
    assert.match(rendered.html, /didapt-component-state/);
    assert.equal(saved.state.note, "Моя заметка только для меня");
    assert.equal((await personalComponents(f.db, "b", "python")).length, 0);
  } finally {
    f.close();
  }
});
test("A full personal redesign is scoped, versioned and reversible, and direct API patches cannot introduce remote CSS", async () => {
  const f = await fixture();
  try {
    const current = await personalUI(f.db, "a");
    assert.equal(current.config.design, null);
    const applied = await redesignPersonalInterface(
      f.db,
      "a",
      "Измени дизайн на Liquid Glass",
    );
    assert.equal(applied.status, "applied");
    assert.equal(applied.config.design!.blur, 22);
    assert.match(applied.config.design!.css, /\.app-shell \.sidebar/);
    assert.equal((await personalUI(f.db, "b")).config.design, null);
    await assert.rejects(
      changeUI(
        f.db,
        "a",
        {
          design: {
            ...applied.config.design,
            css: ".sidebar{background:url(https://example.test/steal)}",
          },
        },
        "Unsafe",
      ),
      /Недопустимое CSS/,
    );
    await rollbackUI(f.db, "a");
    assert.equal((await personalUI(f.db, "a")).config.design, null);
  } finally {
    f.close();
  }
});
test("Rejected utility drafts are repaired with the previous source rather than replaced by a mini-game", async () => {
  const f = await fixture(),
    original = DemoAIProvider.prototype.complete;
  let calls = 0;
  try {
    DemoAIProvider.prototype.complete = async function (role, input) {
      const text = await original.call(this, role, input);
      if (role !== "personal_component") return text;
      calls++;
      if (calls === 1) {
        const candidate = JSON.parse(text);
        candidate.css = "textarea{background:url(https://example.test)}";
        return JSON.stringify(candidate);
      }
      assert.ok(input.previousCandidate);
      assert.match(input.feedback.join(" "), /CSS/);
      return text;
    };
    await createPersonalComponent(f.db, "a", "Создай блокнот");
    assert.equal(calls, 2);
  } finally {
    DemoAIProvider.prototype.complete = original;
    f.close();
  }
});
