import { z } from "zod";
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);
export const diagramSchema = z
  .object({
    title: z.string().min(3).max(100),
    type: z.enum(["concept_map", "flowchart"]),
    summary: z.string().min(5).max(450),
    nodes: z
      .array(
        z
          .object({
            id,
            label: z.string().min(1).max(90),
            detail: z.string().min(5).max(700),
          })
          .strict(),
      )
      .min(2)
      .max(10),
    edges: z
      .array(z.object({ from: id, to: id, label: z.string().max(70) }).strict())
      .min(1)
      .max(16),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = new Set(d.nodes.map((n) => n.id));
    if (ids.size !== d.nodes.length)
      ctx.addIssue({ code: "custom", message: "Duplicate diagram node" });
    if (
      d.edges.some((e) => !ids.has(e.from) || !ids.has(e.to) || e.from === e.to)
    )
      ctx.addIssue({ code: "custom", message: "Invalid diagram connection" });
    if (
      new Set(d.edges.map((e) => e.from + ">" + e.to)).size !== d.edges.length
    )
      ctx.addIssue({ code: "custom", message: "Duplicate diagram connection" });
  });
export type LearningDiagramData = z.infer<typeof diagramSchema>;
export type SavedDiagram = LearningDiagramData & {
  id: string;
  lessonId: string;
  sourceHash: string;
  provider: string;
};
export function diagramLayout(diagram: LearningDiagramData) {
  const rank = new Map(diagram.nodes.map((n) => [n.id, 0])),
    indegree = new Map(
      diagram.nodes.map((n) => [
        n.id,
        diagram.edges.filter((e) => e.to === n.id).length,
      ]),
    );
  const queue = diagram.nodes
    .filter((n) => !indegree.get(n.id))
    .map((n) => n.id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift()!;
    visited++;
    for (const edge of diagram.edges.filter((e) => e.from === id)) {
      rank.set(edge.to, Math.max(rank.get(edge.to)!, rank.get(id)! + 1));
      indegree.set(edge.to, indegree.get(edge.to)! - 1);
      if (!indegree.get(edge.to)) queue.push(edge.to);
    }
  }
  if (visited !== diagram.nodes.length || Math.max(...rank.values()) > 3)
    diagram.nodes.forEach((n, i) => rank.set(n.id, i % 3));
  const columns = Math.max(2, Math.max(...rank.values()) + 1),
    rows = Math.max(
      ...Array.from(
        { length: columns },
        (_, c) => diagram.nodes.filter((n) => rank.get(n.id) === c).length,
      ),
    );
  return {
    width: columns * 260,
    height: Math.max(230, rows * 130 + 60),
    nodes: diagram.nodes.map((n) => ({
      ...n,
      x: 25 + rank.get(n.id)! * 260,
      y:
        35 +
        diagram.nodes
          .filter((p) => rank.get(p.id) === rank.get(n.id))
          .findIndex((p) => p.id === n.id) *
          130,
    })),
  };
}
