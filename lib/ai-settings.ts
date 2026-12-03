export function requestedModel(role: string) {
  return (
    process.env["AI_MODEL_" + role.toUpperCase()] || process.env.AI_MODEL || ""
  );
}
export function reasoningEffort(role: string): "low" | "medium" | "high" {
  const configured =
    process.env["AI_REASONING_" + role.toUpperCase()] ||
    process.env.AI_REASONING_EFFORT;
  if (configured === "low" || configured === "medium" || configured === "high")
    return configured;
  return [
    "diagnostic_review",
    "personal_design",
    "personal_component",
    "personal_component_review",
    "concept_registry",
    "concept_registry_repair",
    "consistency_review",
    "consistency_repair",
    "diagram",
    "diagram_review",
    "interactive",
    "interactive_review",
    "adaptation",
  ].includes(role)
    ? "medium"
    : "low";
}
