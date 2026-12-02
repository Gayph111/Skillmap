"use client";
import { api } from "./ui";
const sessions = new Map<string, Promise<any>>();
const shown = new Set<string>();
export function startDidaptLesson(lessonId: string) {
  const request = api("didapt-v2/session", { lessonId });
  sessions.set(lessonId, request);
  request
    .then((r) => {
      if (r.enabled) return emitLearningEvent(lessonId, "lesson_opened");
    })
    .catch(() => {});
  return request;
}
export async function emitLearningEvent(
  lessonId: string,
  type: string,
  extra: Record<string, unknown> = {},
) {
  try {
    const session = await sessions.get(lessonId);
    if (!session?.enabled) return;
    const key = `${session.sessionId}:${type}:${extra.activity_id || extra.adaptation_id || ""}`;
    if (["lesson_opened", "task_shown", "adaptation_shown"].includes(type)) {
      if (shown.has(key)) return;
      shown.add(key);
    }
    const event = {
      event_id: crypto.randomUUID(),
      session_id: session.sessionId,
      event_type: type,
      ...extra,
    };
    try {
      await api("didapt-v2/events", event);
    } catch {
      if (["lesson_opened", "task_shown", "adaptation_shown"].includes(type))
        shown.delete(key);
    }
  } catch {}
}
export function announceAdaptation(value: any) {
  if (value)
    window.dispatchEvent(new CustomEvent("skillmap-didapt", { detail: value }));
}
