import { parseFragment, serialize } from "parse5";
import { parse } from "acorn";
import postcss from "postcss";
import {
  interactiveSchema,
  interactiveStructureSchema,
  type InteractiveSource,
} from "./interactive-contract";
import { expressionValue } from "./artifact-runtime";
const tags = new Set(
  "section textarea div p h2 h3 h4 span strong em small button label input select option output ul ol li table thead tbody tr th td svg g rect circle line path polyline polygon text".split(
    " ",
  ),
);
const attributes = new Set(
  "rows cols maxlength readonly checked id class type value min max step placeholder for aria-label role data-action data-value draggable disabled viewBox viewbox width height x y x1 y1 x2 y2 cx cy r d points fill stroke stroke-width text-anchor".split(
    " ",
  ),
);
const cssProperties = new Set(
  "color background background-color border border-color border-width border-style border-radius padding padding-top padding-bottom padding-left padding-right margin margin-top margin-bottom margin-left margin-right font font-family font-size font-weight font-style line-height text-align text-decoration display gap row-gap column-gap grid-template-columns grid-template-rows grid-column grid-row flex flex-wrap flex-direction align-items align-content align-self justify-content justify-items justify-self width height min-width max-width min-height max-height box-sizing overflow overflow-x overflow-y opacity cursor position top bottom left right transform transform-origin box-shadow white-space word-break overflow-wrap vertical-align fill stroke stroke-width".split(
    " ",
  ),
);
const forbidden = new Set(
  "window document self globalThis parent top location navigator fetch XMLHttpRequest WebSocket EventSource Worker SharedWorker importScripts postMessage close eval Function constructor prototype __proto__ process require module exports setTimeout setInterval requestAnimationFrame Atomics SharedArrayBuffer WebAssembly indexedDB caches".split(
    " ",
  ),
);
for (const property of "letter-spacing text-transform outline outline-color outline-width outline-offset list-style list-style-type user-select touch-action aspect-ratio flex-grow flex-shrink flex-basis border-top border-bottom border-left border-right border-top-color border-bottom-color".split(
  " ",
))
  cssProperties.add(property);
const normalize = (s: string) =>
  s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
export function validatePersonalComponent(
  input: unknown,
  requireControls = false,
) {
  const s = interactiveStructureSchema.strip().parse(input),
    fragment = parseFragment(s.html),
    ids = new Set<string>();
  let nodes = 0,
    controls = 0;
  function visit(n: any, depth = 0) {
    if (++nodes > 350 || depth > 18) throw Error("Слишком сложная разметка");
    if (n.nodeName === "#text" || n.nodeName === "#comment") return;
    if (n.tagName) {
      if (!tags.has(n.tagName))
        throw Error("Недопустимый HTML-тег: " + n.tagName);
      for (const a of n.attrs) {
        if (a.namespace || !attributes.has(a.name) || a.value.length > 2000)
          throw Error("Недопустимый HTML-атрибут: " + a.name);
        if (a.name === "id") {
          if (!/^[a-z][a-z0-9_-]{0,39}$/.test(a.value) || ids.has(a.value))
            throw Error("ID элементов должны быть уникальны");
          ids.add(a.value);
        }
        if (
          a.name === "type" &&
          !["button", "range", "number", "text", "radio", "checkbox"].includes(
            a.value,
          )
        )
          throw Error("Недопустимый тип поля");
        if (
          ["fill", "stroke"].includes(a.name) &&
          !/^(?:none|currentColor|#[a-f0-9]{3,8}|[a-z]{1,20})$/i.test(a.value)
        )
          throw Error("Недопустимый цвет");
      }
      if (["button", "input", "select", "textarea"].includes(n.tagName)) {
        controls++;
        if (!n.attrs.some((a: any) => a.name === "data-action"))
          throw Error("У элемента управления нет действия");
      }
    }
    for (const c of n.childNodes || []) visit(c, depth + 1);
  }
  visit(fragment);
  if (!ids.size || (requireControls && !controls))
    throw Error("В компоненте нет работающих элементов управления");
  if ([...ids].some((id) => id.startsWith("host-") || id === "game-root"))
    throw Error("Зарезервированный ID элемента");
  const css = postcss.parse(s.css);
  css.walkAtRules((r) => {
    if (r.name !== "media" || !/^[a-z0-9\s():.\-]+$/i.test(r.params))
      throw Error("Недопустимое CSS-правило");
  });
  css.walkRules((r) => {
    if (
      !/^[a-z0-9_#.*:(),>+~\[\]="' \-\s]+$/i.test(r.selector) ||
      /#host-|#game-root/.test(r.selector)
    )
      throw Error("Недопустимый CSS-селектор");
  });
  css.walkDecls((d) => {
    if (
      !cssProperties.has(d.prop) ||
      /url\s*\(|expression|@|[\\<>]/i.test(d.value) ||
      /\bfixed\b/i.test(d.value) ||
      d.value.length > 400
    )
      throw Error("Недопустимое CSS-свойство: " + d.prop);
  });
  const ast: any = parse(s.javascript, { ecmaVersion: 2022 });
  if (
    ast.body.length !== 1 ||
    ast.body[0].type !== "FunctionDeclaration" ||
    ast.body[0].id?.name !== "update" ||
    ast.body[0].async ||
    ast.body[0].generator ||
    ast.body[0].params.length !== 2 ||
    ast.body[0].params.some(
      (p: any, i: number) =>
        p.type !== "Identifier" || p.name !== ["event", "state"][i],
    )
  )
    throw Error("Нужна функция update(event,state)");
  let count = 0;
  function check(n: any, depth = 0) {
    if (!n || typeof n !== "object") return;
    if (depth > 65 || ++count > 6000) throw Error("Слишком сложная программа");
    if (n.type === "Identifier" && forbidden.has(n.name))
      throw Error("Недопустимый API: " + n.name);
    if (
      [
        "ImportExpression",
        "ImportDeclaration",
        "ExportNamedDeclaration",
        "NewExpression",
        "WithStatement",
        "AwaitExpression",
        "YieldExpression",
      ].includes(n.type)
    )
      throw Error("Недопустимая операция программы");
    if (
      n.type === "Literal" &&
      ((typeof n.value === "number" && Math.abs(n.value) > 1000000) ||
        n.regex ||
        n.bigint ||
        ["constructor", "prototype", "__proto__"].includes(n.value))
    )
      throw Error("Недопустимая константа");
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach((x) => check(x, depth + 1));
      else if (v && typeof v === "object") check(v, depth + 1);
    }
  }
  check(ast);
  const state = JSON.parse(s.initialState);
  if (!state || Array.isArray(state) || typeof state !== "object")
    throw Error("Начальное состояние должно быть объектом");
  return { ...s, html: serialize(fragment) };
}
export function validateInteractive(
  input: unknown,
  source?: string,
  originalPrompt?: string,
): InteractiveSource {
  const s = interactiveSchema.parse(input);
  const structure = validatePersonalComponent(
    interactiveStructureSchema.strip().parse(s),
    true,
  );
  const c = s.check;
  if (
    c.kind === "choice" &&
    (c.options.length < 2 ||
      new Set(c.options).size !== c.options.length ||
      !c.options.includes(c.answer))
  )
    throw Error("Некорректная независимая проверка");
  if (c.kind !== "choice" && c.options.length)
    throw Error("Лишние варианты независимой проверки");
  if (
    c.kind === "number" &&
    (!c.calculation ||
      /[a-z]/i.test(c.calculation) ||
      !Number.isFinite(Number(c.answer)) ||
      Math.abs(expressionValue(c.calculation, 0, 0) - Number(c.answer)) > 1e-6)
  )
    throw Error("Расчёт независимого ответа не совпал");
  if (source && !normalize(source).includes(normalize(c.sourceQuote)))
    throw Error("Правило проверки не подтверждено цитатой из урока");
  if (originalPrompt && normalize(c.prompt) === normalize(originalPrompt))
    throw Error("Контрольный вопрос должен отличаться от исходного");
  return { ...s, html: structure.html };
}
export function scopeInteractiveCSS(css: string) {
  const root = postcss.parse(css);
  root.walkRules((r) => {
    r.selector = r.selectors
      .map((selector) => {
        const relative = selector
          .trim()
          .replace(/^(?:body|html|:root)(?=[\s.:#\[>]|$)/, "")
          .trim();
        return "#game-root" + (relative ? " " + relative : "");
      })
      .join(",");
  });
  return root.toString();
}
