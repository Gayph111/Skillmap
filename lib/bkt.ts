export interface BKTParameters {
  initial: number;
  transition: number;
  guess: number;
  slip: number;
}
export interface BKTState {
  probability: number;
  posterior: number;
  observations: number;
  parameters: BKTParameters;
}
export function bktParameters(kind?: string): BKTParameters {
  const n = (name: string, value: number, max: number) => {
    const typed =
      kind && /^[a-z_]{1,20}$/i.test(kind)
        ? process.env[name + "_" + kind.toUpperCase()]
        : undefined;
    const selected = typed || process.env[name];
    const v = Number(selected);
    return selected && Number.isFinite(v)
      ? Math.max(0.001, Math.min(max, v))
      : value;
  };
  return {
    initial: n("BKT_INITIAL", 0.1, 0.95),
    transition: n("BKT_TRANSITION", 0.12, 0.5),
    guess: n("BKT_GUESS", 0.2, 0.49),
    slip: n("BKT_SLIP", 0.1, 0.49),
  };
}
export function updateBKT(
  previous: number,
  correct: boolean,
  p = bktParameters(),
): BKTState {
  if (
    [previous, ...Object.values(p)].some(
      (v) => !Number.isFinite(v) || v < 0 || v > 1,
    ) ||
    p.guess + p.slip >= 1
  )
    throw Error("Invalid BKT parameters");
  const numerator = previous * (correct ? 1 - p.slip : p.slip);
  const denominator =
    numerator + (1 - previous) * (correct ? p.guess : 1 - p.guess);
  const posterior = denominator ? numerator / denominator : previous;
  return {
    posterior,
    probability: posterior + (1 - posterior) * p.transition,
    observations: 1,
    parameters: p,
  };
}
export function traceBKT(
  history: { correct: number; hints?: number; assisted?: boolean }[],
  p = bktParameters(),
) {
  let state: BKTState = {
    probability: p.initial,
    posterior: p.initial,
    observations: 0,
    parameters: p,
  };
  for (const o of history) {
    const params =
      o.hints || o.assisted ? { ...p, guess: Math.max(p.guess, 0.45) } : p;
    const next = updateBKT(state.probability, o.correct >= 0.6, params);
    state = { ...next, observations: state.observations + 1 };
  }
  return state;
}
