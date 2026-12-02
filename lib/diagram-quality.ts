import { z } from "zod";
import { diagramSchema } from "./diagram-contract";
export const diagramDraftSchema = diagramSchema.safeExtend({
  evidence: z
    .array(
      z
        .object({ nodeId: z.string(), quote: z.string().min(8).max(500) })
        .strict(),
    )
    .min(2)
    .max(10),
});
export const diagramReviewSchema = z
  .object({
    approved: z.boolean(),
    issues: z.array(z.string().min(3).max(400)).max(8),
  })
  .strict();
const normalized = (s: string) =>
  s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
export function diagramGroundingIssues(
  d: z.infer<typeof diagramDraftSchema>,
  source: string,
) {
  const text = normalized(source),
    issues: string[] = [];
  for (const n of d.nodes) {
    const quotes = d.evidence.filter((e) => e.nodeId === n.id);
    if (!quotes.some((e) => text.includes(normalized(e.quote))))
      issues.push(`Для блока ${n.id} нужна точная цитата из материала.`);
    if (!d.edges.some((e) => e.from === n.id || e.to === n.id))
      issues.push(`Блок ${n.id} не связан со схемой.`);
  }
  const reached = new Set([d.nodes[0].id]);
  for (let i = 0; i < d.nodes.length; i++)
    for (const e of d.edges) {
      if (reached.has(e.from)) reached.add(e.to);
      if (reached.has(e.to)) reached.add(e.from);
    }
  if (reached.size !== d.nodes.length)
    issues.push("Схема распалась на несвязанные части.");
  return issues;
}
