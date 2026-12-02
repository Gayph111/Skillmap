import type { DB } from "./db";
import { json } from "./db";
import type { LearnerState } from "./types";
import { bktParameters, updateBKT } from "./bkt";
export async function hydrateBKT(
  db: DB,
  userId: string,
  skillId: string,
  model: LearnerState,
) {
  if (model.bkt) return model;
  const reset = await db.get(
    "SELECT reset_after FROM didapt_preferences WHERE user_id=?",
    [userId],
  );
  const rows = await db.all(
    "SELECT id,signals,created_at FROM exercise_attempts WHERE user_id=? AND skill_id=? AND created_at>=? ORDER BY created_at,id",
    [userId, skillId, reset?.reset_after || 0],
  );
  let probability = bktParameters().initial,
    count = 0;
  for (const row of rows) {
    const o = json(row.signals),
      p = bktParameters(o.taskKind);
    const next = updateBKT(
      probability,
      o.correct >= 0.6,
      o.hints || o.assisted ? { ...p, guess: Math.max(p.guess, 0.45) } : p,
    );
    await saveBKT(
      db,
      userId,
      skillId,
      row.id,
      probability,
      next,
      row.created_at,
    );
    probability = next.probability;
    model.bkt = { ...next, observations: ++count };
  }
  return model;
}
export async function saveBKT(
  db: DB,
  userId: string,
  skillId: string,
  attemptId: string,
  prior: number,
  state: { posterior: number; probability: number; parameters: unknown },
  time = Date.now(),
) {
  await db.run(
    "INSERT INTO bkt_history(attempt_id,user_id,skill_id,prior,posterior,probability,parameters,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(attempt_id) DO NOTHING",
    [
      attemptId,
      userId,
      skillId,
      prior,
      state.posterior,
      state.probability,
      JSON.stringify(state.parameters),
      time,
    ],
  );
}
