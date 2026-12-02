import { z } from "zod";
import { graphlib, layout as layoutGraph } from "@dagrejs/dagre";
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
  requestedModel?: string;
  reviewed?: boolean;
};
export function diagramLines(text: string, limit = 25) {
  const words = text
      .split(/\s+/)
      .flatMap((w) => w.match(new RegExp(`.{1,${limit}}`, "gu")) || []),
    out: string[] = [];
  for (const word of words) {
    const last = out.length - 1;
    if (last >= 0 && out[last].length + word.length + 1 <= limit)
      out[last] += " " + word;
    else out.push(word);
  }
  return out.length ? out : [""];
}
export function diagramLayout(
  diagram: LearningDiagramData,
  direction: "TB" | "LR" = "TB",
) {
  const graph = new graphlib.Graph({ multigraph: true });
  graph.setGraph({
    rankdir: direction,
    nodesep: 36,
    ranksep: 66,
    edgesep: 24,
    marginx: 24,
    marginy: 24,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const n of diagram.nodes)
    graph.setNode(n.id, {
      width: 224,
      height: Math.max(78, diagramLines(n.label).length * 19 + 34),
    });
  diagram.edges.forEach((e, i) =>
    graph.setEdge(
      e.from,
      e.to,
      {
        width: e.label ? 148 : 0,
        height: e.label ? diagramLines(e.label, 22).length * 15 + 14 : 0,
        labelpos: "c",
      },
      String(i),
    ),
  );
  layoutGraph(graph);
  return {
    width: Math.ceil(graph.graph().width || 300),
    height: Math.ceil(graph.graph().height || 200),
    nodes: diagram.nodes.map((n) => {
      const p = graph.node(n.id);
      return {
        ...n,
        x: p.x - p.width / 2,
        y: p.y - p.height / 2,
        width: p.width,
        height: p.height,
      };
    }),
    edges: diagram.edges.map((e, i) => ({
      ...e,
      ...graph.edge(e.from, e.to, String(i)),
    })),
  };
}
