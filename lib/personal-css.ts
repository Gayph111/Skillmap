import { createHash } from "node:crypto";
import postcss from "postcss";

const unsafeValue =
  /url\s*\(|(?:-webkit-)?image-set\s*\(|expression|@|[\\<>]|(?:https?|javascript):|\/\//i;
const safeSelector = /^[a-z0-9_#.*:(),>+~\[\]="'|^$& \-\s]+$/i;
// Test top-level combinators only: '+' inside :nth-child(2n+1) is harmless.
function compoundEnd(selector: string, start = 0) {
  let depth = 0,
    quote = "";
  for (let i = start; i < selector.length; i++) {
    const c = selector[i];
    if (quote) {
      if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (!depth && /[\s>+~]/.test(c)) return i;
  }
  return selector.length;
}
function privateSelector(selector: string): string {
  const clean = selector.trim();
  if (!clean) return ".app-shell";
  const root = clean.match(/^(html|body|:root|\.app-shell)(?=[\s.:#\[>+~]|$)/);
  if (!root) return ".app-shell " + clean;
  const end = compoundEnd(clean, root[0].length),
    compound = clean.slice(0, end),
    rest = clean.slice(end).trimStart();
  if (/^[+~]/.test(rest))
    throw Error("Оформление не должно выходить за область личного интерфейса.");
  if (root[0] === "html" && compound !== "html")
    return compound + " " + privateSelector(rest);
  const suffix = compound.slice(root[0].length);
  if (/^(?:html|body|:root|\.app-shell)(?=[\s.:#\[>]|$)/.test(rest))
    return privateSelector(rest);
  return ".app-shell" + suffix + (rest ? " " + rest : "");
}
export function scopePersonalCSS(input: string) {
  const root = postcss.parse(input),
    prefix =
      "didapt-" +
      createHash("sha256").update(input).digest("hex").slice(0, 12) +
      "-";
  const animationNames = new Map<string, string>();
  let rules = 0,
    declarations = 0;
  root.walkAtRules((rule) => {
    const name = rule.name.toLowerCase();
    if (["keyframes", "-webkit-keyframes"].includes(name)) {
      if (!/^[a-z_][a-z0-9_-]{0,100}$/i.test(rule.params))
        throw Error("У анимации должно быть короткое имя.");
      const old = rule.params,
        scoped = old.startsWith("didapt-") ? old : prefix + old;
      animationNames.set(old, scoped);
      rule.params = scoped;
      return;
    }
    if (!["media", "supports", "container", "layer"].includes(name))
      throw Error(
        "Используйте @media, @supports, @container, @layer или @keyframes; загрузка внешнего CSS не поддерживается.",
      );
    if (
      rule.params.length > 1000 ||
      unsafeValue.test(rule.params) ||
      /[;{}]/.test(rule.params)
    )
      throw Error("Некорректное условие CSS.");
    if (name === "layer") {
      if (rule.params && !/^[a-z_][a-z0-9_.\-,\s]*$/i.test(rule.params))
        throw Error("Некорректное имя CSS-слоя.");
      rule.params = postcss.list
        .comma(rule.params)
        .map((n) => (n.startsWith("didapt-") ? n : prefix + n))
        .join(", ");
    }
  });
  root.walkRules((rule) => {
    if (++rules > 150 || rule.selector.length > 1500)
      throw Error("Слишком сложное оформление.");
    if (
      rule.parent?.type === "atrule" &&
      /keyframes$/i.test(rule.parent.name)
    ) {
      if (
        !postcss.list
          .comma(rule.selector)
          .every(
            (v) =>
              /^(?:from|to)$/.test(v) ||
              (/^\d+(?:\.\d+)?%$/.test(v) && parseFloat(v) <= 100),
          )
      )
        throw Error("Некорректный шаг анимации.");
      return;
    }
    if (!safeSelector.test(rule.selector))
      throw Error("Некорректный CSS-селектор.");
    let parent: import("postcss").Node | undefined = rule.parent;
    let nested = false;
    while (parent) {
      if (parent.type === "rule") {
        nested = true;
        break;
      }
      parent = parent.parent;
    }
    if (nested) {
      for (const selector of rule.selectors)
        if (
          selector.trim().startsWith("&") &&
          /^[+~]/.test(
            selector.trim().slice(compoundEnd(selector.trim(), 1)).trimStart(),
          )
        )
          throw Error(
            "Вложенный стиль должен оставаться внутри личного интерфейса.",
          );
    } else rule.selector = rule.selectors.map(privateSelector).join(", ");
  });
  root.walkDecls((declaration) => {
    if (
      ++declarations > 900 ||
      !/^(?:--[a-z_][a-z0-9_-]*|-?[a-z][a-z-]*)$/i.test(declaration.prop) ||
      /^(?:behavior|-moz-binding)$/i.test(declaration.prop) ||
      unsafeValue.test(declaration.value) ||
      declaration.value.length > 1200
    )
      throw Error("Недопустимое CSS-свойство: " + declaration.prop);
    if (
      declaration.prop.toLowerCase() === "z-index" &&
      !/^(?:auto|-?\d{1,6})$/i.test(declaration.value.trim())
    )
      throw Error(
        "z-index должен быть auto или целым числом не больше 999999.",
      );
    if (
      /^(?:-webkit-)?animation(?:-name)?$/.test(declaration.prop) ||
      declaration.prop.startsWith("--")
    ) {
      declaration.value = declaration.value.replace(
        /"[^"]*"|'[^']*'|[a-z_][a-z0-9_-]*/gi,
        (word, offset) => {
          const quoted = word.startsWith('"') || word.startsWith("'");
          const name = quoted ? word.slice(1, -1) : word;
          const next = declaration.value
            .slice(offset + word.length)
            .trimStart();
          const replacement = next.startsWith("(")
            ? undefined
            : animationNames.get(name);
          return replacement
            ? quoted
              ? word[0] + replacement + word[0]
              : replacement
            : word;
        },
      );
    }
  });
  return root.toString();
}
