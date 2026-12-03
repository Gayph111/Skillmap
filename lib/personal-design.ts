import { z } from "zod";
import postcss from "postcss";
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
export const personalDesignSchema = z
  .object({
    name: z.string().min(2).max(100),
    background: color,
    surface: color,
    text: color,
    muted: color,
    primary: color,
    onPrimary: color,
    accent: color,
    border: color,
    radius: z.number().int().min(0).max(36),
    blur: z.number().int().min(0).max(40),
    surfaceOpacity: z.number().min(0.55).max(1),
    contentWidth: z.number().int().min(900).max(2200),
    fontFamily: z.enum(["system", "serif", "mono"]),
    css: z.string().max(18000),
  })
  .strict();
export type PersonalDesign = z.infer<typeof personalDesignSchema>;
export const designDraftSchema = z
  .object({
    design: personalDesignSchema,
    theme: z.enum(["light", "dark"]),
    navigation: z.enum(["left", "top"]),
    density: z.enum(["comfortable", "minimal"]),
  })
  .strict();
export function contrast(a: string, b: string) {
  const luminance = (s: string) => {
    const rgb = [1, 3, 5]
      .map((i) => parseInt(s.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function validatePersonalDesign(input: unknown) {
  const s = designDraftSchema.parse(input);
  if (
    contrast(s.design.text, s.design.background) < 4.5 ||
    contrast(s.design.text, s.design.surface) < 4.5 ||
    contrast(s.design.onPrimary, s.design.primary) < 4.5
  )
    throw Error("Текст и фон должны иметь контраст не менее 4.5:1.");
  const root = postcss.parse(s.design.css);
  let rules = 0,
    declarations = 0;
  root.walkAtRules((r) => {
    if (r.name !== "media" || !/^[a-z0-9\s():.\-]+$/i.test(r.params))
      throw Error("Допустимы только адаптивные @media.");
  });
  root.walkRules((r) => {
    if (
      ++rules > 100 ||
      !/^[a-z0-9_#.*:(),>+~\[\]="' \-\s]+$/i.test(r.selector)
    )
      throw Error("Недопустимый селектор оформления.");
    r.selector = r.selectors
      .map((selector) => {
        const clean = selector
          .trim()
          .replace(/^(?:html|body|:root|\.app-shell)(?=[\s.:#\[>]|$)/, "")
          .trim();
        return ".app-shell" + (clean ? " " + clean : "");
      })
      .join(",");
  });
  root.walkDecls((d) => {
    if (
      ++declarations > 700 ||
      (!/^(?:--[a-z-]+|-?[a-z][a-z-]*)$/i.test(d.prop) || /^(?:behavior|-moz-binding)$/i.test(d.prop)) ||
      /url\s*\(|expression|@|[\\<>]|\bfixed\b|(?:https?|javascript):/i.test(
        d.value,
      ) ||
      d.value.length > 600
    )
      throw Error("Недопустимое CSS-свойство оформления: " + d.prop);
  });
  return { ...s, design: { ...s.design, css: root.toString() } };
}
export const personalDesignPrompt = `You are DidApt's personal interface designer. Redesign the WHOLE existing Russian SkillMap app according to the user's request. This is NOT a game. Return the supplied schema with a coherent complete color system, typography, geometry and responsive CSS. Liquid Glass means translucent layered surfaces, backdrop-filter blur, subtle reflective borders, soft gradients and shadows, not just changing the palette. Make text readable: contrast >=4.5 for text against background and surface, and onPrimary against primary. The host applies tokens throughout the app. CSS can customize existing classes: .sidebar, .app-content, .workspace, .app-topbar, .home-simple, .home-heading, .next-lesson-card, .course-card, .lesson-content, .lesson-layout, .tutor-panel, .control-card, .personal-component, .personal-workspace, .personal-shelf, .personal-main-content, .typescript-playground, .button, .summary-card, .practice-card, nav, h1,h2,h3. Prefer flex/grid and responsive @media. Preserve access to courses, tutor, answers and settings. Do not hide core content or invent data. No URLs, external assets, imports, fixed positioning or executable code. Return only schema JSON. For repairs preserve correct parts of previousCandidate and correct every feedback item.`;
