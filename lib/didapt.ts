import type { LearnerState, Observation, Decision } from "./types";
import { bktParameters, updateBKT, traceBKT } from "./bkt";
export const day = 86400000;
export function didaptConfig() {
  const value = (key: string, fallback: number, min: number, max: number) => {
    const n = Number(process.env[key]);
    return process.env[key] && Number.isFinite(n)
      ? Math.max(min, Math.min(max, n))
      : fallback;
  };
  return {
    hintPenalty: value("DIDAPT_HINT_PENALTY", 0.32, 0, 1),
    retryPenalty: value("DIDAPT_RETRY_PENALTY", 0.13, 0, 1),
    errors: Math.round(value("DIDAPT_ERROR_THRESHOLD", 2, 2, 5)),
    cooldownMs: value("DIDAPT_COOLDOWN_SECONDS", 180, 30, 3600) * 1000,
  };
}
export function initialModel(): LearnerState {
  return {
    alpha: 1,
    beta: 2,
    mastery: 0,
    confidence: 0,
    observations: 0,
    recent: [],
    lastReview: 0,
    interval: 1,
    ease: 2.3,
    formatMemory: {},
  };
}
export function updateModel(
  previous: LearnerState,
  o: Observation,
): LearnerState {
  const m = structuredClone(previous);
  const bktBefore = previous.bkt || traceBKT(previous.recent);
  const params = bktParameters(o.taskKind);
  const nextBKT = updateBKT(
    bktBefore.probability,
    o.correct >= 0.6,
    o.hints || o.assisted
      ? { ...params, guess: Math.max(0.45, params.guess) }
      : params,
  );
  m.bkt = { ...nextBKT, observations: bktBefore.observations + 1 };
  const independence =
    (o.assisted ? 0.7 : 1) /
    (1 +
      didaptConfig().hintPenalty * o.hints +
      didaptConfig().retryPenalty * Math.max(0, o.attempts - 1));
  const fastGuess =
    o.latency > 0 && o.latency < 3 && o.correct < 0.8 ? 0.55 : 1;
  const calibrated = o.correct > 0.8 && o.confidence < 0.25 ? 0.85 : 1;
  const weight = (0.7 + 0.65 * o.difficulty) * fastGuess * calibrated;
  m.alpha += o.correct * independence * weight;
  m.beta += (1 - o.correct * independence) * weight;
  m.observations++;
  m.recent = [...m.recent, o].slice(-10);
  m.attempts = (m.attempts || 0) + 1;
  m.accuracy = m.recent.reduce((n, x) => n + x.correct, 0) / m.recent.length;
  m.hintRate = m.recent.filter((x) => x.hints > 0).length / m.recent.length;
  m.independentCorrect = m.recent.filter(
    (x) => x.correct >= 0.8 && !x.hints && x.attempts === 1 && !x.assisted,
  ).length;
  m.errorCounts = { ...m.errorCounts };
  if (o.correct < 0.6)
    m.errorCounts[o.errorType] = (m.errorCounts[o.errorType] || 0) + 1;
  if (
    o.correct >= 0.8 &&
    !o.hints &&
    !o.assisted &&
    o.latency >= 3 &&
    o.latency <= 600
  )
    m.baselineSeconds = m.baselineSeconds
      ? m.baselineSeconds * 0.8 + o.latency * 0.2
      : o.latency;
  if (o.evidence === "delayed") m.delayedChecks = (m.delayedChecks || 0) + 1;
  if (o.evidence === "assessment")
    m.assessmentChecks = (m.assessmentChecks || 0) + 1;
  m.effectiveObservations =
    (previous.effectiveObservations ?? previous.observations) + independence;
  m.confidence = Math.min(0.96, 1 - Math.exp(-m.effectiveObservations / 6));
  const evidence = (m.alpha / (m.alpha + m.beta)) * 100;
  m.mastery = Math.round(
    Math.min(100, evidence * Math.min(1, 0.55 + m.observations * 0.075)),
  );
  m.lastReview = o.timestamp;
  const quality = Math.round(o.correct * 5) - Math.min(2, o.hints);
  m.ease = Math.max(
    1.3,
    m.ease + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02),
  );
  m.interval =
    quality < 3 ? 1 : m.interval === 1 ? 3 : Math.min(90, m.interval * m.ease);
  return m;
}
export function retention(m: LearnerState, now = Date.now()) {
  if (!m.lastReview) return 0;
  return Math.round(
    m.mastery *
      Math.exp(
        -Math.max(0, now - m.lastReview) / (day * Math.max(1, m.interval) * 3),
      ),
  );
}
export function decide(
  m: LearnerState,
  prerequisites: { id: string; mastery: number }[] = [],
  now = Date.now(),
  lastIntervention = 0,
): Decision {
  const recent = m.recent.slice(-4);
  const n = recent.length;
  const wrong = recent.filter((x) => x.correct < 0.6).length;
  const hints = recent.reduce((s, x) => s + x.hints, 0) / Math.max(1, n);
  const slow = recent.filter(
    (x) =>
      m.baselineSeconds &&
      x.latency > m.baselineSeconds * 2.5 &&
      x.correct < 0.6 &&
      x.hints > 0,
  ).length;
  const fast = recent.filter(
    (x) =>
      x.correct > 0.95 &&
      x.latency > 0 &&
      x.latency < 12 &&
      x.hints === 0 &&
      !x.assisted,
  ).length;
  const repeated = recent.filter((x) => x.errorType === "conceptual").length;
  const weak = [...prerequisites].sort((a, b) => a.mastery - b.mastery)[0];
  const forgetting =
    m.lastReview > 0 && now - m.lastReview > day * Math.max(1, m.interval);
  let probability = 0.12,
    problem = "Learning is progressing steadily.",
    action = "none",
    prerequisite: string | undefined;
  if (n >= 3 && wrong >= 3) {
    probability = 0.93;
    problem =
      repeated >= 2
        ? "Repeated conceptual mistakes suggest a missing foundation."
        : "Repeated errors suggest the current explanation is not connecting.";
    action = weak && weak.mastery < 45 ? "Micro Lesson" : "Visual Explanation";
    prerequisite = weak?.mastery < 45 ? weak.id : undefined;
  } else if (n >= 2 && hints >= 1.5) {
    probability = 0.79;
    problem =
      "Correctness depends on hints; independent recall needs checking.";
    action = "Reverse Question";
  } else if (n >= 3 && fast >= 3) {
    probability = 0.87;
    problem =
      "Fast, independent answers suggest the current difficulty is too low.";
    action = "Challenge";
  } else if (n >= 2 && slow >= 2) {
    probability = 0.76;
    problem =
      "Repeated errors with hints and slower work than your usual pace suggest trying another explanation.";
    action = "Alternative Explanation";
  } else if (forgetting && wrong > 0) {
    probability = 0.86;
    problem = "Previously understood material is becoming difficult to recall.";
    action = "Spaced Repetition";
  } else if (n >= 2 && wrong >= 2) {
    probability = 0.67;
    problem = "A short sequence of errors merits a gentle visual hint.";
    action = "Analogy";
  }
  const baseBenefit =
    action === "Micro Lesson"
      ? 0.91
      : action === "Visual Explanation"
        ? 0.86
        : action === "Challenge"
          ? 0.74
          : action === "none"
            ? 0
            : 0.72;
  const candidates = (
    action === "none"
      ? ["none"]
      : [action, "Interactive Exercise", "Alternative Explanation"]
  )
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((a, i) => {
      const memory = m.formatMemory[a];
      const adjustment =
        memory && memory.count >= 2
          ? Math.max(-0.3, Math.min(0.2, (memory.benefit / memory.count) * 0.4))
          : 0;
      const benefit = Math.max(
        0.1,
        Math.min(0.99, baseBenefit - i * 0.11 + adjustment),
      );
      const cost =
        (a === "Micro Lesson" ? 0.23 : 0.13) +
        (lastIntervention && now - lastIntervention < 120000 ? 0.7 : 0);
      return { action: a, benefit, cost, score: probability * benefit - cost };
    })
    .sort((a, b) => b.score - a.score);
  const chosen = candidates[0];
  const score = chosen.score;
  const severity: Decision["severity"] =
    probability >= 0.85 && score > 0.45
      ? "full"
      : probability >= 0.65 && score > 0.3
        ? "gentle"
        : "none";
  return {
    action: severity === "none" ? "none" : chosen.action,
    problem,
    rationale:
      severity === "none"
        ? "Continue without interrupting; evidence or expected benefit is insufficient."
        : `${n} recent observations support this intervention. Expected learning benefit exceeds its interruption cost.`,
    confidence: probability,
    benefit: chosen.benefit,
    cost: chosen.cost,
    score,
    prerequisite,
    severity,
    candidates,
  };
}
export function metrics(observations: Observation[]) {
  return {
    accuracy: observations.length
      ? observations.reduce((s, x) => s + x.correct, 0) / observations.length
      : 0,
    hints: observations.length
      ? observations.reduce((s, x) => s + x.hints, 0) / observations.length
      : 0,
    count: observations.length,
  };
}
export function measureOutcome(
  m: LearnerState,
  action: string,
  before: { accuracy: number; hints: number },
  after: { accuracy: number; hints: number },
) {
  const benefit =
    after.accuracy - before.accuracy + 0.12 * (before.hints - after.hints);
  const memory = m.formatMemory[action] || { benefit: 0, count: 0 };
  m.formatMemory[action] = {
    benefit: memory.benefit + benefit,
    count: memory.count + 1,
  };
  return benefit;
}
