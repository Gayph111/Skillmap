import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { operationContext } from "./operation-context";
export async function recordTrace(
  db: DB,
  module: string,
  operation: string,
  status: string,
  input: Record<string, string | number | boolean | null>,
  output: Record<string, string | number | boolean | null>,
  durationMs = 0,
  context = operationContext.getStore(),
) {
  if (!context?.userId) return;
  await db.run(
    "INSERT INTO system_traces(id,trace_id,user_id,experiment_id,module,operation,status,input_summary,output_summary,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    [
      randomUUID(),
      context.traceId,
      context.userId,
      context.experimentId || null,
      module,
      operation,
      status,
      JSON.stringify(input),
      JSON.stringify(output),
      Math.max(0, Math.round(durationMs)),
      Date.now(),
    ],
  );
}
