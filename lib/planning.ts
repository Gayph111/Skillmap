import { featureAllowed, activeParticipant } from "./experiment-policy";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { courseView } from "./service";
export async function buildDailyPlan(db: DB, userId: string) {
  const participant = await activeParticipant(db, userId);
  const profile = await db.get("SELECT * FROM profiles WHERE user_id=?", [
    userId,
  ]);
  const zone = profile?.timezone || "Asia/Yakutsk";
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(
    Date.now(),
  );
  const budget = profile?.minutes || 20;
  const reviews = (await featureAllowed(db, userId, "spacedRepetition"))
    ? await db.all(
        "SELECT s.title,s.id AS skill_id,l.id AS lesson_id,s.course_id FROM review_schedules r JOIN skills s ON s.id=r.skill_id JOIN lessons l ON l.skill_id=s.id WHERE r.user_id=? AND r.due_at<=? ORDER BY r.due_at LIMIT 4",
        [userId, Date.now()],
      )
    : [];
  const courses = participant
    ? [{ course_id: participant.course_id }]
    : await db.all(
        "SELECT course_id FROM user_courses WHERE user_id=? ORDER BY enrolled_at DESC",
        [userId],
      );
  const items: any[] = [];
  let used = 0;
  for (const r of reviews.filter(
    (r) => !participant || r.course_id === participant.course_id,
  )) {
    if (used + 4 > budget) break;
    items.push({
      ...r,
      kind: "review",
      title: `Повторение: ${r.title}`,
      minutes: 4,
    });
    used += 4;
  }
  for (const c of courses) {
    const view = await courseView(db, c.course_id, userId);
    const next = view.skills.find(
      (s: any) =>
        s.status !== "Locked" &&
        view.lessons.some((l: any) => l.id === s.lesson_id && !l.completed),
    );
    if (!next) continue;
    const lesson = view.lessons.find((l: any) => l.id === next.lesson_id);
    const focus = view.personalPath?.config.focus;
    const time =
      focus === "short_steps"
        ? Math.min(5, lesson?.minutes || 8)
        : lesson?.minutes || 8;
    if (used && used + time > budget) break;
    items.push({
      kind: "lesson",
      title: next.title,
      minutes: time,
      lesson_id: next.lesson_id,
      course_id: c.course_id,
      skill_id: next.id,
    });
    used += time;
    const practiceTime =
      focus === "practice" ? Math.min(10, Math.max(3, budget - used)) : 5;
    if (used + practiceTime <= budget) {
      items.push({
        kind: "practice",
        title: `Практика: ${next.title}`,
        minutes: practiceTime,
        lesson_id: next.lesson_id,
        course_id: c.course_id,
        skill_id: next.id,
      });
      used += practiceTime;
    }
    if (used >= budget - 3) break;
  }
  const remaining = await db.get(
    "SELECT COUNT(*) AS n FROM lessons l JOIN user_courses uc ON uc.course_id=l.course_id LEFT JOIN lesson_progress lp ON lp.lesson_id=l.id AND lp.user_id=? JOIN skills s ON s.id=l.skill_id WHERE uc.user_id=? AND lp.lesson_id IS NULL AND (s.user_id IS NULL OR s.user_id=?)",
    [userId, userId, userId],
  );
  let deadlinePace = null;
  if (profile?.deadline) {
    const deadline = new Date(profile.deadline + "T23:59:59Z").getTime();
    if (Number.isFinite(deadline)) {
      const days = Math.max(1, Math.ceil((deadline - Date.now()) / 86400000));
      deadlinePace = {
        daysRemaining: days,
        suggestedMinutes: Math.ceil((Number(remaining?.n || 0) * 8) / days),
        pastDeadline: deadline < Date.now(),
      };
    }
  }
  await db.run(
    "INSERT INTO daily_plans(id,user_id,date,items) VALUES(?,?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET items=excluded.items",
    [randomUUID(), userId, date, JSON.stringify(items)],
  );
  return { date, minutes: used, budget, items, deadlinePace };
}
