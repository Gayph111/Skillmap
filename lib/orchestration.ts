import { z } from "zod";
import { aiProvider, aiWithFallback } from "./ai";
import type { Decision, LearnerState, Row } from "./types";
const explanationSchema = z
  .object({
    problem: z.string().min(5).max(1000),
    rationale: z.string().min(5).max(2000),
  })
  .strict();
export async function explainDecision(
  decision: Decision,
  model: LearnerState,
  context: Row,
): Promise<Decision> {
  if (aiProvider().name === "demo" || decision.severity === "none")
    return decision;
  const result = await aiWithFallback(
    "didapt",
    {
      decision,
      observations: model.recent,
      formatMemory: model.formatMemory,
      context,
      output:
        "Return JSON {problem,rationale}. Keep the computed action, confidence and thresholds unchanged. Explain only the observable evidence and pedagogical action, never internal reasoning.",
    },
    true,
  );
  try {
    const e = explanationSchema.parse(JSON.parse(result.content));
    return { ...decision, problem: e.problem, rationale: e.rationale };
  } catch {
    return decision;
  }
}
export async function diagnoseGraph(prerequisites: Row[], model: LearnerState) {
  const weakest = [...prerequisites].sort((a, b) => a.mastery - b.mastery)[0];
  return {
    prerequisite: weakest?.id,
    confidence: Math.min(0.95, model.confidence + 0.1),
    evidence: weakest
      ? `${weakest.title || weakest.id} has lower demonstrated mastery (${weakest.mastery}%).`
      : "No prerequisite gap is currently supported.",
  };
}
