import { randomUUID, randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { type DB, json } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import { accessibleCourse } from "./service";
import { featureAllowed } from "./experiment-policy";
import { aiWithFallback } from "./ai";
import { generationBudget } from "./generation-budget";
import { changeUI, personalUI } from "./personal-ui";
import { designDraftSchema, validatePersonalDesign } from "./personal-design";
import {
  personalComponentDraftSchema,
  personalReviewSchema,
} from "./personal-component-contract";
import { validatePersonalComponent } from "./interactive-validation";
import { renderPersonalComponent } from "./interactive-runtime";
export const placements = ["left", "right", "inline", "dashboard"] as const;
export function requestedPlacement(
  request: string,
): (typeof placements)[number] {
  return /слева|лев[а-я]* (?:панел|сторон)|left/i.test(request)
    ? "left"
    : /справа|прав[а-я]* (?:панел|сторон)|right/i.test(request)
      ? "right"
      : /главн|dashboard/i.test(request)
        ? "dashboard"
        : "inline";
}
const publicComponent = (r: Row) => ({
  id: r.id,
  title: r.title,
  kind: r.kind,
  placement: r.placement,
  courseId: r.course_id,
  active: !!r.active,
  revision: r.revision,
  state: json(r.state),
  configVersion: createHash("sha256")
    .update(r.config)
    .digest("hex")
    .slice(0, 16),
  config:
    r.kind === "typescript"
      ? json(r.config)
      : { instructions: json(r.config).instructions },
  canRollback: !!r.previous_config,
});
export async function personalComponents(
  db: DB,
  userId: string,
  courseId?: string,
) {
  if (courseId) await accessibleCourse(db, courseId, userId);
  if (!(await featureAllowed(db, userId, "dynamicUI"))) return [];
  return (
    await db.all(
      "SELECT * FROM personal_components WHERE user_id=? AND (course_id IS NULL OR course_id=?) ORDER BY created_at",
      [userId, courseId || null],
    )
  ).map(publicComponent);
}
async function owned(db: DB, userId: string, id: string) {
  const row = await db.get(
    "SELECT * FROM personal_components WHERE id=? AND user_id=?",
    [id, userId],
  );
  if (!row) throw new HttpError(404, "Личный инструмент не найден.");
  if (!(await featureAllowed(db, userId, "dynamicUI")))
    throw new HttpError(
      403,
      "Персональный интерфейс отключён протоколом группы.",
    );
  return row;
}
export async function personalComponentRender(
  db: DB,
  userId: string,
  id: string,
) {
  const row = await owned(db, userId, id);
  if (!row.active) throw new HttpError(409, "Инструмент скрыт.");
  const token = randomBytes(18).toString("hex"),
    config = json(row.config);
  if (row.kind === "typescript") {
    const { playgroundDocument } = await import("./typescript-playground");
    return { html: playgroundDocument(token), token, revision: row.revision };
  }
  return {
    html: renderPersonalComponent(
      config,
      id,
      json(row.state),
      token,
      config.tickMs,
    ),
    token,
    revision: row.revision,
  };
}
export async function compilePersonalPlayground(
  db: DB,
  userId: string,
  id: string,
  input: unknown,
) {
  const row = await owned(db, userId, id);
  if (row.kind !== "typescript")
    throw new HttpError(400, "Этот инструмент не является редактором кода.");
  const { compilePlayground } = await import("./typescript-playground");
  return compilePlayground(input);
}
export async function configurePersonalComponent(db:DB,userId:string,request:string,options:{courseId?:string;title?:string}={}) {
  const items=await personalComponents(db,userId,options.courseId),text=request.toLowerCase();
  const selected=items.find(c=>options.title&&c.title.toLowerCase()===options.title.toLowerCase())
    ||items.find(c=>text.includes(c.title.toLowerCase()))
    ||items.find(c=>c.kind==="typescript"&&/typescript|javascript|плейграунд|playground|редактор/.test(text))
    ||items.find(c=>/замет|блокнот/.test(c.title.toLowerCase())&&/замет|блокнот/.test(text))
    ||(items.length===1?items[0]:undefined);
  if(!selected)throw new HttpError(409,items.length?"Уточните название инструмента: "+items.map(c=>c.title).join(", "):"Личных инструментов пока нет.");
  if(/отмени|откат|предыдущ.*верси/.test(text))return personalComponentPost(db,userId,{action:"rollback",id:selected.id,revision:selected.revision});
  const hide=/убери|убрать|скрой|скрыть|удали|удалить|выключи|отключи/.test(text),show=/верни|покажи|включи|восстанови/.test(text);
  return personalComponentPost(db,userId,{action:"configure",id:selected.id,revision:selected.revision,...(hide||show?{active:!hide}:{}),...(/слева|справа|left|right|главн|под (?:урок|контент)/i.test(text)?{placement:requestedPlacement(text)}:{})});
}
export async function personalComponentPost(
  db: DB,
  userId: string,
  input: unknown,
) {
  const a = z
    .discriminatedUnion("action", [
      z
        .object({
          action: z.literal("save"),
          id: z.string().uuid(),
          revision: z.number().int().min(0),
          state: z.record(z.string(), z.unknown()),
        })
        .strict(),
      z
        .object({
          action: z.literal("configure"),
          id: z.string().uuid(),
          revision: z.number().int().min(0),
          active: z.boolean().optional(),
          placement: z.enum(placements).optional(),
        })
        .strict(),
      z
        .object({
          action: z.literal("rollback"),
          id: z.string().uuid(),
          revision: z.number().int().min(0),
        })
        .strict(),
    ])
    .parse(input);
  if (a.action === "save" && JSON.stringify(a.state).length > 32000)
    throw new HttpError(400, "Слишком большой черновик инструмента.");
  return db.tx(async (tx) => {
    await owned(tx, userId, a.id);
    const row = (await tx.get(
      "SELECT * FROM personal_components WHERE id=? AND user_id=?" +
        (process.env.DATABASE_URL?.startsWith("postgres") ? " FOR UPDATE" : ""),
      [a.id, userId],
    ))!;
    if (row.revision !== a.revision)
      throw new HttpError(
        409,
        "Инструмент изменён в другой вкладке. Обновите его перед сохранением.",
      );
    if (a.action === "save")
      await tx.run(
        "UPDATE personal_components SET state=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=?",
        [JSON.stringify(a.state), Date.now(), a.id, userId],
      );
    else if (a.action === "configure")
      await tx.run(
        "UPDATE personal_components SET active=?,placement=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=?",
        [
          a.active === undefined ? row.active : a.active ? 1 : 0,
          a.placement || row.placement,
          Date.now(),
          a.id,
          userId,
        ],
      );
    else {
      const previous = json(row.previous_config);
      if (!row.previous_config)
        throw new HttpError(409, "У инструмента пока нет предыдущей версии.");
      await tx.run(
        "UPDATE personal_components SET title=?,placement=?,config=?,previous_config=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=?",
        [
          previous.title,
          previous.placement,
          JSON.stringify(previous.config),
          JSON.stringify({
            title: row.title,
            placement: row.placement,
            config: json(row.config),
          }),
          Date.now(),
          a.id,
          userId,
        ],
      );
    }
    return publicComponent(
      (await tx.get(
        "SELECT * FROM personal_components WHERE id=? AND user_id=?",
        [a.id, userId],
      ))!,
    );
  });
}
export async function redesignPersonalInterface(
  db: DB,
  userId: string,
  request: string,
) {
  const current = await personalUI(db, userId),
    remaining = generationBudget();
  let previousCandidate: unknown = null,
    feedback: string[] = [];
  for (let pass = 0; pass < 3; pass++)
    try {
      const result = await aiWithFallback(
        "personal_design",
        {
          request,
          current: current.config,
          previousCandidate,
          feedback,
          requestTimeoutMs: remaining(),
          schema: z.toJSONSchema(designDraftSchema),
        },
        true,
        designDraftSchema,
      );
      previousCandidate = JSON.parse(result.content);
      const candidate = validatePersonalDesign(previousCandidate);
      const review = await aiWithFallback(
        "personal_component_review",
        {
          kind: "design",
          request,
          candidate,
          requestTimeoutMs: remaining(),
          schema: z.toJSONSchema(personalReviewSchema),
        },
        true,
        personalReviewSchema,
      );
      const verdict = personalReviewSchema.parse(JSON.parse(review.content));
      feedback = verdict.issues;
      if (!verdict.approved || feedback.length) continue;
      return changeUI(db, userId, candidate, request, {
        revision: current.revision,
      });
    } catch (e) {
      if (e instanceof HttpError && e.status !== 422) throw e;
      feedback = [e instanceof Error ? e.message : "Исправьте оформление."];
    }
  throw new HttpError(
    422,
    "DidApt не смог завершить новое оформление. Прежний дизайн сохранён. Повторите запрос — движок подготовит исправленный вариант.",
  );
}
export async function createPersonalComponent(
  db: DB,
  userId: string,
  request: string,
  options: { courseId?: string; lessonId?: string; title?: string } = {},
) {
  if (!(await featureAllowed(db, userId, "dynamicUI")))
    throw new HttpError(
      403,
      "Персональный интерфейс отключён протоколом группы.",
    );
  if (options.courseId) await accessibleCourse(db, options.courseId, userId);
  const items = await personalComponents(db, userId, options.courseId);
  const native =
    /(?:typescript|тайпскрипт|тайп.?скрипт|javascript|джаваскрипт|плейграунд|playground|редактор.{0,30}код)/i.test(
      request,
    ) && !/викторин|мини.?игр/i.test(request);
  const kind = native ? "typescript" : "generated";
  const editing = /измени|переделай|обнови|перенеси|исправь|доработай/i.test(
    request,
  );
  const target =
    items.find(
      (c) =>
        options.title && c.title.toLowerCase() === options.title.toLowerCase(),
    ) ||
    (native
      ? items.find((c) => c.kind === "typescript")
      : editing && items.length === 1
        ? items[0]
        : undefined);
  if (editing && !target && items.length > 1)
    throw new HttpError(
      409,
      "Уточните название инструмента: " + items.map((c) => c.title).join(", "),
    );
  const previous = target ? await owned(db, userId, target.id) : null;
  let config: Row, title: string;
  if (native) {
    config = {
      language: "typescript",
      initialCode:
        'const message: string = "Привет, SkillMap!";\nconsole.log(message);',
    };
    title = options.title || "TypeScript Playground";
  } else {
    const remaining = generationBudget();
    let feedback: string[] = [],
      previousCandidate: unknown = previous ? json(previous.config) : null;
    let accepted: Row | undefined;
    for (let pass = 0; pass < 3; pass++)
      try {
        const result = await aiWithFallback(
          "personal_component",
          {
            request,
            previousCandidate,
            feedback,
            requestTimeoutMs: remaining(),
            schema: z.toJSONSchema(personalComponentDraftSchema),
          },
          true,
          personalComponentDraftSchema,
        );
        previousCandidate = personalComponentDraftSchema.parse(
          JSON.parse(result.content),
        );
        const draft = previousCandidate as z.infer<
          typeof personalComponentDraftSchema
        >;
        const candidate = {
          ...validatePersonalComponent(draft),
          tickMs: draft.tickMs,
        };
        const review = await aiWithFallback(
          "personal_component_review",
          {
            kind: "component",
            request,
            candidate,
            requestTimeoutMs: remaining(),
            schema: z.toJSONSchema(personalReviewSchema),
          },
          true,
          personalReviewSchema,
        );
        const verdict = personalReviewSchema.parse(JSON.parse(review.content));
        feedback = verdict.issues;
        if (!verdict.approved || feedback.length) continue;
        accepted = candidate;
        break;
      } catch (e) {
        if (e instanceof HttpError && e.status !== 422) throw e;
        feedback = [e instanceof Error ? e.message : "Исправьте инструмент."];
      }
    if (!accepted)
      throw new HttpError(
        422,
        "DidApt не завершил проверку инструмента: " +
          feedback.join(" ").slice(0, 400),
      );
    config = accepted;
    title = config.title;
  }
  const placement = /слева|справа|left|right|главн|под (?:урок|контент)/i.test(
    request,
  )
    ? requestedPlacement(request)
    : target?.placement || "inline";
  const id = previous?.id || randomUUID(),
    now = Date.now();
  await db.tx(async (tx) => {
    if (previous)
      await tx.run(
        "UPDATE personal_components SET title=?,kind=?,placement=?,config=?,previous_config=?,active=1,revision=revision+1,updated_at=? WHERE id=? AND user_id=?",
        [
          title,
          kind,
          placement,
          JSON.stringify(config),
          JSON.stringify({
            title: previous.title,
            placement: previous.placement,
            config: json(previous.config),
          }),
          now,
          id,
          userId,
        ],
      );
    else
      await tx.run(
        "INSERT INTO personal_components(id,user_id,course_id,title,kind,placement,config,state,active,request,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          id,
          userId,
          options.courseId || null,
          title,
          kind,
          placement,
          JSON.stringify(config),
          JSON.stringify(
            native
              ? { code: config.initialCode }
              : JSON.parse(config.initialState),
          ),
          1,
          request.slice(0, 4000),
          now,
          now,
        ],
      );
  });
  return publicComponent(await owned(db, userId, id));
}
