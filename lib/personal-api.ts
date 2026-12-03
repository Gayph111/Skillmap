import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import { HttpError } from "./auth";
import {
  personalUI,
  changeUI,
  rollbackUI,
  defaultUI,
  uiHistory,
  uiPatchSchema,
} from "./personal-ui";
export async function personalPost(db: DB, userId: string, input: unknown) {
  const a = z
    .discriminatedUnion("action", [
      z
        .object({
          action: z.literal("update"),
          patch: uiPatchSchema,
          revision: z.number().int().min(0),
          preview: z.boolean().default(false),
        })
        .strict(),
      z.object({ action: z.literal("rollback") }).strict(),
      z.object({ action: z.literal("reset") }).strict(),
      z
        .object({
          action: z.literal("restore"),
          versionId: z.string().uuid(),
          revision: z.number().int().min(0),
        })
        .strict(),
      z
        .object({
          action: z.literal("apply-preview"),
          versionId: z.string().uuid(),
          revision: z.number().int().min(0),
        })
        .strict(),
      z
        .object({ action: z.literal("erase"), confirm: z.literal(true) })
        .strict(),
    ])
    .parse(input);
  if (a.action === "erase") {
    await db.tx(async (tx) => {
      for (const table of [
        "personal_ui_state",
        "personal_ui_versions",
        "personal_artifacts",
        "personal_components",
        "assistant_messages",
        "assistant_operations",
        "device_link_codes",
      ])
        await tx.run("DELETE FROM " + table + " WHERE user_id=?", [userId]);
    });
    return { erased: true };
  }
  if (a.action === "update")
    return changeUI(db, userId, a.patch, "Настройки в центре DidApt", {
      revision: a.revision,
      preview: a.preview,
    });
  if (a.action === "reset")
    return changeUI(db, userId, defaultUI, "Стандартный интерфейс");
  if (a.action === "rollback") return rollbackUI(db, userId);
  if (a.action === "restore")
    return changeUI(db, userId, {}, "Восстановление версии", {
      restoreId: a.versionId,
      revision: a.revision,
    });
  const row = await db.get(
    "SELECT * FROM personal_ui_versions WHERE id=? AND user_id=? AND status='preview'",
    [a.versionId, userId],
  );
  if (!row) throw new HttpError(404, "Предпросмотр не найден.");
  const current = await personalUI(db, userId);
  if (current.versionId !== row.previous_id)
    throw new HttpError(
      409,
      "Интерфейс изменился после предпросмотра. Создайте новый вариант.",
    );
  return changeUI(db, userId, json(row.config), row.request, {
    revision: a.revision,
  });
}
export async function exportPersonalData(db: DB, userId: string) {
  return {
    interface: await personalUI(db, userId),
    versions: await db.all(
      "SELECT id,version,previous_id,request,scope,status,created_at,config FROM personal_ui_versions WHERE user_id=? ORDER BY version",
      [userId],
    ),
    components: await db.all(
      "SELECT id,lesson_id,request,config,status,version,validation,created_at FROM personal_artifacts WHERE user_id=? ORDER BY created_at",
      [userId],
    ),
    tools: await db.all("SELECT id,course_id,title,kind,placement,config,state,revision,active,request,created_at,updated_at FROM personal_components WHERE user_id=? ORDER BY created_at",[userId]),
    assistant: await db.all(
      "SELECT id,scope,role,content,actions,created_at FROM assistant_messages WHERE user_id=? ORDER BY created_at",
      [userId],
    ),
  };
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export async function makeDeviceCode(db: DB, userId: string) {
  const code = randomBytes(8).toString("hex").toUpperCase();
  await db.run(
    "DELETE FROM device_link_codes WHERE user_id=? OR expires_at<?",
    [userId, Date.now()],
  );
  await db.run(
    "INSERT INTO device_link_codes(code_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)",
    [digest(code), userId, Date.now() + 300000, Date.now()],
  );
  return { code, expiresIn: 300 };
}
export async function redeemDeviceCode(db: DB, input: unknown) {
  const { code } = z
    .object({
      code: z
        .string()
        .trim()
        .regex(/^[A-Fa-f0-9]{16}$/),
    })
    .strict()
    .parse(input);
  return db.tx(async (tx) => {
    const row = await tx.get(
      "SELECT user_id FROM device_link_codes WHERE code_hash=? AND expires_at>?",
      [digest(code.toUpperCase()), Date.now()],
    );
    if (!row)
      throw new HttpError(400, "Код недействителен или уже использован.");
    await tx.run("DELETE FROM device_link_codes WHERE code_hash=?", [
      digest(code.toUpperCase()),
    ]);
    return row.user_id as string;
  });
}
