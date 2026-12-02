import { recordTrace } from "./system-traces";
import { featureAllowed } from "./experiment-policy";
import { z } from "zod";
import { randomUUID, randomBytes } from "node:crypto";
import type { DB } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { aiWithFallback, aiProvider } from "./ai";
import { retrieveApproved } from "./didapt-rag";
import { preferences } from "./learning-events";
const sourceSchema = z
  .object({
    title: z.string().min(1).max(100),
    html: z.string().min(1).max(4000),
    css: z.string().max(3000),
    javascript: z.string().min(10).max(1000),
    x: z.number().min(-50).max(50),
    y: z.number().min(-50).max(50),
  })
  .strict();
export function expressionValue(expression: string, x: number, y: number) {
  const tokens = expression.match(/\d+(?:\.\d+)?|[xy()+*/%\-]/g) || [];
  if (tokens.join("") !== expression.replace(/\s/g, "") || tokens.length > 80)
    throw Error("Only bounded arithmetic is allowed");
  let at = 0;
  function atom(depth: number): number {
    if (depth > 12) throw Error("Expression too deep");
    const token = tokens[at++];
    if (token === "(") {
      const n = sum(depth + 1);
      if (tokens[at++] !== ")") throw Error("Unclosed expression");
      return n;
    }
    if (token === "-") return -atom(depth + 1);
    if (token === "+") return atom(depth + 1);
    if (token === "x") return x;
    if (token === "y") return y;
    if (!/^\d/.test(token || "")) throw Error("Unsupported expression");
    return Number(token);
  }
  function product(depth: number) {
    let n = atom(depth);
    while (["*", "/", "%"].includes(tokens[at])) {
      const op = tokens[at++],
        b = atom(depth);
      n = op === "*" ? n * b : op === "/" ? n / b : n % b;
    }
    return n;
  }
  function sum(depth: number) {
    let n = product(depth);
    while (["+", "-"].includes(tokens[at])) {
      const op = tokens[at++],
        b = product(depth);
      n = op === "+" ? n + b : n - b;
    }
    return n;
  }
  const result = sum(0);
  if (
    at !== tokens.length ||
    !Number.isFinite(result) ||
    Math.abs(result) > 1e9
  )
    throw Error("Invalid arithmetic result");
  return result;
}
export function validateArtifact(input: unknown, expected: number) {
  const s = sourceSchema.parse(input);
  if (/[<>]/.test(s.html.replace(/<\/?(?:h3|p|div|span|strong|em)>/gi, "")))
    throw Error("HTML outside the allowed static subset");
  if (
    /@|url\s*\(|expression|position|animation|transition|content\s*:|<|>|\\/i.test(
      s.css,
    )
  )
    throw Error("CSS outside safe subset");
  const rules = s.css.match(/[^{}]+\{[^{}]*\}/g) || [];
  if (rules.join("").replace(/\s/g, "") !== s.css.replace(/\s/g, ""))
    throw Error("Invalid CSS");
  const properties = new Set([
    "color",
    "background",
    "background-color",
    "border",
    "border-radius",
    "padding",
    "margin",
    "font-size",
    "font-weight",
    "text-align",
    "line-height",
    "display",
    "gap",
  ]);
  for (const rule of rules) {
    const [selector, body] = rule.split("{");
    if (
      !/^\s*(?:h3|p|div|span|strong|em)(?:\s*,\s*(?:h3|p|div|span|strong|em))*\s*$/i.test(
        selector,
      )
    )
      throw Error("Invalid selector");
    for (const decl of body
      .replace("}", "")
      .split(";")
      .filter((t) => t.trim())) {
      const [key, value, ...extra] = decl.split(":");
      if (
        !properties.has(key.trim()) ||
        extra.length ||
        !value ||
        !/^[a-z0-9#.,%() \-]+$/i.test(value) ||
        [
          ...value
            .replace(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi, "")
            .matchAll(/\d+(?:\.\d+)?/g),
        ].some((m) => Number(m[0]) > 1000)
      )
        throw Error("Invalid CSS property");
    }
  }
  const match = s.javascript.match(
    /^\s*function\s+calculate\s*\(\s*x\s*,\s*y\s*\)\s*\{\s*return\s+([^;{}]+);?\s*\}\s*$/,
  );
  if (!match)
    throw Error("JavaScript must be a bounded pure calculate(x,y) expression");
  const value = expressionValue(match[1], s.x, s.y);
  if (Math.abs(value - expected) > 1e-6)
    throw Error("Custom component does not match the checked reference case");
  return { ...s, expression: match[1] };
}
export async function generateArtifact(
  db: DB,
  userId: string,
  lesson: Row,
  ad: Row,
  request: string,
) {
  if (!(await preferences(db, userId)).allowAI)
    throw new HttpError(
      409,
      "Разрешите ИИ готовить персональные компоненты в настройках учебных данных.",
    );
  if (aiProvider().name === "demo")
    throw new HttpError(
      409,
      "Для собственного программного компонента нужен подключённый ИИ. Готовый тренажёр уже доступен.",
    );
  const sources = await retrieveApproved(db, lesson);
  if (!sources.length) throw new HttpError(409, "Нет утверждённого источника.");
  const spec = ad.config;
  if (!spec.equation)
    throw new HttpError(
      409,
      "Собственные вычислительные компоненты пока поддерживаются для проверенных линейных уравнений.",
    );
  const { a, b, c } = spec.equation,
    expected = (c - b) / a;
  const id = randomUUID();
  await db.tx(async (tx) => {
    const count = await tx.get(
      "SELECT COUNT(*) AS n FROM personal_artifacts WHERE user_id=? AND created_at>?",
      [userId, Date.now() - 86400000],
    );
    if ((count?.n || 0) >= 4)
      throw new HttpError(
        429,
        "Дневной лимит собственных компонентов исчерпан.",
      );
    const previous = await tx.get(
      "SELECT id,version FROM personal_artifacts WHERE user_id=? AND lesson_id=? ORDER BY created_at DESC LIMIT 1",
      [userId, lesson.id],
    );
    await tx.run(
      "INSERT INTO personal_artifacts(id,user_id,lesson_id,adaptation_id,request,config,status,version,validation,created_at,previous_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        lesson.id,
        ad.id,
        request.slice(0, 2000),
        "{}",
        "generating",
        (previous?.version || 0) + 1,
        "{}",
        Date.now(),
        previous?.id || null,
      ],
    );
  });
  try {
    const result = await aiWithFallback(
      "artifact",
      {
        request,
        topic: lesson.title,
        sources: sources.map((s) => ({
          title: s.title,
          text: s.content.slice(0, 2500),
        })),
        contract: {
          equation: spec.equation,
          referenceAnswer: expected,
          format:
            "Only static h3,p,div,span,strong,em with NO attributes; small CSS; JavaScript exactly function calculate(x,y){ return arithmetic_expression; }. Expression supports numbers,x,y,+,-,*,/,%,parentheses only. Use x as right side and y as constant b; coefficient a is a checked literal. For ax+b=c, calculate(x,y)=(x-y)/a. x=c,y=b. No loops, browser APIs, functions, arrays, eval, network. Return title,html,css,javascript,x,y.",
        },
      },
      true,
    );
    if (result.provider.startsWith("demo"))
      throw Error("Generated code requires a live provider");
    const config = validateArtifact(JSON.parse(result.content), expected);
    for (const [x, y] of [
      [0, 0],
      [a, 0],
      [a + b, b],
      [c + a * 2, b + 1],
    ])
      if (
        Math.abs(expressionValue(config.expression, x, y) - (x - y) / a) > 1e-6
      )
        throw Error("Reference probe failed");
    await db.run(
      "UPDATE personal_artifacts SET config=?,status='preview',validation=? WHERE id=? AND user_id=?",
      [
        JSON.stringify(config),
        JSON.stringify({
          syntax: "bounded",
          reference: "checked",
          isolation: "opaque-iframe-csp",
          provider: result.provider,
          sourceIds: sources.map((s) => s.id),
        }),
        id,
        userId,
      ],
    );
    await recordTrace(
      db,
      "Verification Engine",
      "generated_code",
      "completed",
      { bounded: true },
      { checked: true },
      0,
    );
    await recordTrace(
      db,
      "Personal Code Layer",
      "artifact_preview",
      "completed",
      { version: 1 },
      { persisted: true },
      0,
    );
    return { id, title: config.title, status: "preview" };
  } catch {
    await db.run(
      "UPDATE personal_artifacts SET status='blocked',validation=? WHERE id=?",
      [
        JSON.stringify({
          reason:
            "Generation or validation failed; source code was not activated",
        }),
        id,
      ],
    );
    throw new HttpError(
      409,
      "Собственный компонент не прошёл проверку и не включён. Проверенный тренажёр в уроке продолжает работать.",
    );
  }
}
export function renderArtifact(config: Row, id: string) {
  const { expression, ...source } = config;
  const checked = validateArtifact(
      source,
      expressionValue(expression, config.x, config.y),
    ),
    nonce = randomBytes(16).toString("base64");
  const literal = JSON.stringify({ id, x: checked.x, y: checked.y }).replace(
    /</g,
    "\\u003c",
  );
  const runtime =
    "const state=" +
    literal +
    ";" +
    checked.javascript +
    ";document.getElementById('x').value=state.x;document.getElementById('y').value=state.y;document.getElementById('check').onclick=()=>{const x=Number(document.getElementById('x').value),y=Number(document.getElementById('y').value),guess=Number(document.getElementById('guess').value);if(!document.getElementById('guess').value.trim()||![x,y,guess].every(Number.isFinite)||Math.abs(x)>50||Math.abs(y)>50)return;const result=calculate(x,y);document.getElementById('out').textContent=Number.isFinite(result)?'Модель дала '+result+'; '+(Math.abs(result-guess)<.000001?'прогноз совпал.':'сравните результат с прогнозом.'):'Для этих параметров нет конечного результата.';window.parent.postMessage({source:'skillmap-artifact',id:state.id,type:'checked',x,y,answer:guess},'*')};window.parent.postMessage({source:'skillmap-artifact',id:state.id,type:'ready'},'*');";
  return (
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' +
    nonce +
    "'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; img-src 'none'; worker-src 'none'\"><style>body{font:16px/1.6 system-ui;padding:20px;color:#183d31;background:#f2f7ed}input,button{font:inherit;padding:10px;border:1px solid #aac1aa;border-radius:7px;max-width:100%;box-sizing:border-box}label{display:block;margin:12px 0}output{display:block;padding:15px;background:white;border-radius:10px}" +
    checked.css +
    "</style></head><body>" +
    checked.html +
    '<label>x <input id="x" type="number" min="-50" max="50"></label><label>y <input id="y" type="number" min="-50" max="50"></label><label>Ваш прогноз <input id="guess" type="number"></label><button id="check">Проверить прогноз</button><output id="out" aria-live="polite"></output><script nonce="' +
    nonce +
    '">' +
    runtime +
    "</script></body></html>"
  );
}
