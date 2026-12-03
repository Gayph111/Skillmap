import { recordTrace } from "./system-traces";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import { featureAllowed } from "./experiment-policy";
import { personalDesignSchema, validatePersonalDesign } from "./personal-design";
export const widgetSchema = z
  .object({
    id: z.string().uuid(),
    type: z.enum([
      "progress_chart",
      "review_queue",
      "goal_card",
      "learning_tools",
    ]),
    title: z.string().min(1).max(100),
    blocks: z
      .array(z.enum(["progress_chart", "review_queue", "goal_card"]))
      .max(3)
      .default([]),
  })
  .strict();
export const uiSchema = z
  .object({
    theme: z.enum(["light", "dark"]),
    palette: z.enum(["forest", "ocean", "violet"]),
    font: z.enum(["normal", "large", "xlarge"]),
    navigation: z.enum(["left", "top"]),
    focus: z.boolean(),
    density: z.enum(["comfortable", "minimal"]),
    interactivePreferred: z.boolean(),
    widgets: z.array(widgetSchema).max(6),
    design: personalDesignSchema.nullable().default(null),
  })
  .strict();
export type PersonalUI = z.infer<typeof uiSchema>;
export const defaultUI: PersonalUI = {
  theme: "light",
  palette: "forest",
  font: "normal",
  navigation: "left",
  focus: false,
  density: "comfortable",
  interactivePreferred: false,
  widgets: [],
  design: null,
};
export const uiPatchSchema = uiSchema.partial().strict();
export async function personalUI(db: DB, userId: string) {
  if (!(await featureAllowed(db, userId, "dynamicUI")))
    return { config: { ...defaultUI }, revision: 0, versionId: null };
  const state = await db.get(
    "SELECT s.revision,v.id,v.config FROM personal_ui_state s LEFT JOIN personal_ui_versions v ON v.id=s.version_id AND v.user_id=s.user_id WHERE s.user_id=?",
    [userId],
  );
  return {
    config: uiSchema.parse(json(state?.config, defaultUI)),
    revision: state?.revision || 0,
    versionId: state?.id || null,
  };
}
export async function changeUI(
  db: DB,
  userId: string,
  input: unknown,
  request: string,
  options: { preview?: boolean; revision?: number; restoreId?: string } = {},
) {
  const patch = uiPatchSchema.parse(input);
  return db.tx(async (tx) => {
    const before = await personalUI(tx, userId);
    if (options.revision !== undefined && options.revision !== before.revision)
      throw new HttpError(
        409,
        "Интерфейс уже изменён в другой вкладке. Обновите состояние.",
      );
    let config = uiSchema.parse({ ...before.config, ...patch });
    if (options.restoreId) {
      const target = await tx.get(
        "SELECT config,status FROM personal_ui_versions WHERE id=? AND user_id=?",
        [options.restoreId, userId],
      );
      if (!target || target.status !== "applied")
        throw new HttpError(404, "Версия интерфейса не найдена.");
      config = uiSchema.parse(json(target.config));
    }
    if(config.design)try{
      config={...config,...validatePersonalDesign({design:config.design,theme:config.theme,navigation:config.navigation,density:config.density})};
    }catch(e){throw new HttpError(400,e instanceof Error?e.message:"Некорректное оформление.");}
    await recordTrace(
      tx,
      "Personal Code Layer",
      "version",
      "completed",
      { preview: !!options.preview },
      { saved: true },
      0,
    );
    const id = randomUUID(),
      last = await tx.get(
        "SELECT MAX(version) AS n FROM personal_ui_versions WHERE user_id=?",
        [userId],
      );
    await tx.run(
      "INSERT INTO personal_ui_versions(id,user_id,version,previous_id,request,scope,config,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        userId,
        (last?.n || 0) + 1,
        before.versionId,
        request.slice(0, 2000),
        "personal",
        JSON.stringify(config),
        options.preview ? "preview" : "applied",
        Date.now(),
      ],
    );
    if (!options.preview)
      await tx.run(
        "INSERT INTO personal_ui_state(user_id,version_id,revision) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET version_id=excluded.version_id,revision=excluded.revision",
        [userId, id, before.revision + 1],
      );
    return {
      config,
      versionId: id,
      revision: options.preview ? before.revision : before.revision + 1,
      status: options.preview ? "preview" : "applied",
    };
  });
}
export async function rollbackUI(
  db: DB,
  userId: string,
  request = "Вернуть предыдущий дизайн",
) {
  const current = await personalUI(db, userId);
  const row = await db.get(
    "SELECT previous_id FROM personal_ui_versions WHERE id=? AND user_id=?",
    [current.versionId, userId],
  );
  if (!current.versionId)
    throw new HttpError(409, "Пока нет изменений для отмены.");
  return row?.previous_id
    ? changeUI(db, userId, {}, request, {
        restoreId: row.previous_id,
        revision: current.revision,
      })
    : changeUI(db, userId, defaultUI, request, { revision: current.revision });
}
export async function uiHistory(db: DB, userId: string) {
  return (
    await db.all(
      "SELECT id,version,previous_id,request,scope,status,created_at,config FROM personal_ui_versions WHERE user_id=? ORDER BY version DESC LIMIT 100",
      [userId],
    )
  ).map((v) => ({ ...v, config: uiSchema.parse(json(v.config)) }));
}
