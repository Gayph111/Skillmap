import { activeParticipant, effectiveFeatures } from "./experiment-policy";
import { operationContext } from "./operation-context";
import { recordTrace } from "./system-traces";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
export const engineEnabled = () => process.env.DIDAPT_V2_ENABLED === "true";
export const eventTypes = [
  "lesson_opened",
  "task_shown",
  "answer_submitted",
  "hint_requested",
  "activity_completed",
  "adaptation_shown",
  "adaptation_accepted",
  "adaptation_dismissed",
  "delayed_review_completed",
] as const;
export const clientEventSchema = z
  .object({
    event_id: z.string().uuid(),
    session_id: z.string().uuid(),
    event_type: z.enum([
      "lesson_opened",
      "task_shown",
      "hint_requested",
      "adaptation_shown",
      "adaptation_accepted",
      "adaptation_dismissed",
    ]),
    activity_id: z.string().max(100).optional(),
    adaptation_id: z.string().uuid().optional(),
    hint_count: z.number().int().min(0).max(10).optional(),
    duration_seconds: z.number().min(0).max(7200).optional(),
  })
  .strict();
export async function preferences(db: DB, userId: string) {
  const participant = await activeParticipant(db, userId);
  const features = participant ? await effectiveFeatures(db, userId) : null;
  const row = await db.get("SELECT * FROM didapt_preferences WHERE user_id=?", [
    userId,
  ]);
  return {
    enabled:
      engineEnabled() &&
      (participant ? features!.strategyEngine : row?.enabled === 1),
    allowAI: participant ? features!.strategyEngine : row?.allow_ai === 1,
    retentionDays: row?.retention_days || 90,
    available: engineEnabled(),
    consentVersion: row?.consent_version || null,
  };
}
export async function sessionFor(db: DB, userId: string, lessonId: string) {
  const old = await db.get(
    "SELECT * FROM didapt_sessions WHERE user_id=? AND lesson_id=? AND last_at>? ORDER BY last_at DESC LIMIT 1",
    [userId, lessonId, Date.now() - 1800000],
  );
  if (old) return old.id as string;
  const id = randomUUID();
  await db.run(
    "INSERT INTO didapt_sessions(id,user_id,lesson_id,started_at,last_at) VALUES(?,?,?,?,?)",
    [id, userId, lessonId, Date.now(), Date.now()],
  );
  return id;
}
export async function writeEvent(
  db: DB,
  userId: string,
  lesson: Row,
  input: Row,
  server = false,
) {
  if (
    !(await preferences(db, userId)).enabled &&
    !(await activeParticipant(db, userId))
  )
    return { ignored: true };
  const session = await db.get(
    "SELECT * FROM didapt_sessions WHERE id=? AND user_id=? AND lesson_id=?",
    [input.session_id, userId, lesson.id],
  );
  if (!session) throw new HttpError(404, "Учебная сессия не найдена.");
  if (!eventTypes.includes(input.event_type))
    throw new HttpError(400, "Неизвестное событие.");
  if (
    !server &&
    [
      "answer_submitted",
      "activity_completed",
      "delayed_review_completed",
    ].includes(input.event_type)
  )
    throw new HttpError(400, "Результат подтверждает сервер.");
  if (input.activity_id) {
    const ex = await db.get(
      "SELECT id FROM exercises WHERE id=? AND lesson_id=? AND (user_id IS NULL OR user_id=?)",
      [input.activity_id, lesson.id, userId],
    );
    if (!ex) throw new HttpError(404, "Задание не найдено.");
  }
  if (input.adaptation_id) {
    const ad = await db.get(
      "SELECT id FROM didapt_interventions WHERE id=? AND user_id=? AND skill_id=?",
      [input.adaptation_id, userId, lesson.skill_id],
    );
    if (!ad) throw new HttpError(404, "Адаптация не найдена.");
  }
  const payload = { ...input };
  delete payload.timestamp;
  const hash = createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .digest("hex");
  const prior = await db.get(
    "SELECT user_id,payload_hash FROM learning_events WHERE event_id=?",
    [input.event_id],
  );
  if (prior) {
    if (prior.user_id !== userId || prior.payload_hash !== hash)
      throw new HttpError(409, "ID события уже использован с другими данными.");
    return { duplicate: true };
  }
  await db.run(
    "INSERT INTO learning_events(event_id,user_id,session_id,timestamp,lesson_id,skill_id,event_type,attempt_id,verified_outcome,duration_seconds,hint_count,activity_id,adaptation_id,payload_hash,participant_id,trace_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      input.event_id,
      userId,
      session.id,
      Date.now(),
      lesson.id,
      lesson.skill_id,
      input.event_type,
      input.attempt_id || null,
      server ? (input.verified_outcome ?? null) : null,
      input.duration_seconds ?? null,
      input.hint_count || 0,
      input.activity_id || null,
      input.adaptation_id || null,
      hash,
      (await activeParticipant(db, userId))?.id || null,
      operationContext.getStore()?.traceId || null,
    ],
  );
  await db.run("UPDATE didapt_sessions SET last_at=? WHERE id=?", [
    Date.now(),
    session.id,
  ]);
  await recordTrace(
    db,
    "Event Collector",
    input.event_type,
    "completed",
    { lessonId: lesson.id, server },
    { saved: true },
    0,
  );
  return { saved: true };
}
export async function serverEvent(
  db: DB,
  userId: string,
  lesson: Row,
  type: string,
  fields: Row = {},
) {
  if (
    !(await preferences(db, userId)).enabled &&
    !(await activeParticipant(db, userId))
  )
    return;
  const session =
    fields.session_id || (await sessionFor(db, userId, lesson.id));
  return writeEvent(
    db,
    userId,
    lesson,
    {
      event_id: randomUUID(),
      session_id: session,
      event_type: type,
      ...fields,
    },
    true,
  );
}
export async function cleanupTelemetry(db: DB, userId: string) {
  const days = (await preferences(db, userId)).retentionDays;
  await db.run(
    "DELETE FROM learning_events WHERE user_id=? AND timestamp<? AND participant_id IS NULL",
    [userId, Date.now() - days * 86400000],
  );
  await db.run(
    "DELETE FROM didapt_generation_log WHERE user_id=? AND created_at<?",
    [userId, Date.now() - days * 86400000],
  );
  await db.run(
    "DELETE FROM didapt_sessions WHERE user_id=? AND last_at<? AND id NOT IN (SELECT session_id FROM learning_events WHERE user_id=?)",
    [userId, Date.now() - days * 86400000, userId],
  );
  await db.run("DELETE FROM didapt_generation_cache WHERE created_at<?", [
    Date.now() - 7 * 86400000,
  ]);
}
