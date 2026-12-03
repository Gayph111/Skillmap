import { test } from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import { scopePersonalCSS } from "../lib/personal-css";
test("A generated design supports modern CSS rather than requiring a fixed theme preset", () => {
  const css = `@layer tokens,components; @layer components {
    :root{--surface-1:#ffffffcc;--motion:reveal 600ms ease}
    @supports ((backdrop-filter:blur(20px)) or (-webkit-backdrop-filter:blur(20px))) {
      .lesson-content{backdrop-filter:blur(20px);animation:reveal 600ms ease; &:hover {outline:2px solid #185a72}}
    }
    @container lesson (min-width:40rem){.personal-component{grid-template-columns:1fr 1fr}}
    @media(prefers-reduced-motion:reduce){.lesson-content{animation:none}}
    @keyframes reveal{from{opacity:0;transform:translateY(12px)}50%{opacity:.7}100%{opacity:1;transform:translateY(0)}}
  }`;
  const scoped = scopePersonalCSS(css);
  assert.match(scoped, /@supports/);
  assert.match(scoped, /@container/);
  assert.match(scoped, /\.app-shell \.lesson-content/);
  assert.match(scoped, /@keyframes didapt-[a-f0-9]+-reveal/);
  assert.match(scoped, /animation:didapt-[a-f0-9]+-reveal/);
  assert.doesNotMatch(scoped, /\.app-shell from|\.app-shell 50%/);
  const parsed = postcss.parse(scoped),
    names: string[] = [];
  parsed.walkAtRules("keyframes", (r) => {
    names.push(r.params);
  });
  assert.equal(names.length, 1);
  assert.match(scoped, new RegExp("--motion:" + names[0]));
  assert.equal(
    scopePersonalCSS(scoped),
    scoped,
    "Saving an already validated design does not break names or duplicate its scope",
  );
});
test("Personal CSS preserves root conditions and keeps styles and assets inside the user's interface", () => {
  assert.equal(
    scopePersonalCSS('html[data-theme="dark"] .sidebar{color:#fff}'),
    'html[data-theme="dark"] .app-shell .sidebar{color:#fff}',
  );
  assert.equal(
    scopePersonalCSS(".app-shell:hover{color:#000}"),
    ".app-shell:hover{color:#000}",
  );
  for (const css of [
    '@import "https://example.test/x.css";',
    ".sidebar{background:url(//example.test/x)}",
    '.sidebar{background:image-set("//example.test/x" 1x)}',
    ".app-shell + .personal-recovery{display:none}",
    ".app-shell:hover ~ *{display:none}",
    ".app-shell{& + .personal-recovery{display:none}}",
    "@font-face{font-family:external;src:url(//example.test/font)}",
  ])
    assert.throws(() => scopePersonalCSS(css), css);
});
