import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
export interface OperationContext {
  traceId: string;
  userId?: string;
  courseId?: string;
  budgetScope?: string;
  experimentId?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
}
export const operationContext = new AsyncLocalStorage<OperationContext>();
export function withOperation<T>(
  context: Partial<OperationContext>,
  work: () => Promise<T>,
) {
  return operationContext.run(
    {
      ...operationContext.getStore(),
      traceId:
        context.traceId || operationContext.getStore()?.traceId || randomUUID(),
      ...context,
    },
    work,
  );
}
export function setActor(userId: string) {
  const context = operationContext.getStore();
  if (context) context.userId = userId;
}
export function reportAIUsage(
  model: string,
  inputTokens?: number,
  outputTokens?: number,
) {
  const context = operationContext.getStore();
  if (context) {
    context.model = model;
    context.inputTokens = inputTokens;
    context.outputTokens = outputTokens;
  }
}

export function setTrace(traceId: string) {
  const context = operationContext.getStore();
  if (context) context.traceId = traceId;
}
