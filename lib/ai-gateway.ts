import { AIContractError } from "./ai-contract";
import { createHash, randomUUID } from "node:crypto";
import { database, json, type DB } from "./db";
import { HttpError } from "./auth";
import { operationContext, withOperation } from "./operation-context";
import { recordTrace } from "./system-traces";
export class GatewayError extends HttpError {
  constructor(
    public code: string,
    status: number,
    message: string,
  ) {
    super(status, message);
  }
}
export const limit = (
  key: string,
  fallback: number,
  min = 1,
  max = 1000000,
) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && process.env[key]
    ? Math.max(min, Math.min(max, n))
    : fallback;
};
export function sanitizeAIInput(value: unknown): any {
  if (typeof value === "string")
    return value
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[контакт скрыт]")
      .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[секрет скрыт]")
      .replace(/(?:\+\d[\d ()-]{8,}\d)/g, "[телефон скрыт]");
  if (Array.isArray(value)) return value.map(sanitizeAIInput);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            ![
              "email",
              "login",
              "username",
              "name",
              "password",
              "password_hash",
              "apiKey",
              "api_key",
              "token",
              "userId",
              "user_id",
              "participantId",
            ].includes(key),
        )
        .map(([k, v]) => [k, sanitizeAIInput(v)]),
    );
  return value;
}
export function outputTokenLimit(role: string) {
  if (role === "interactive") return 10000;
  if (role === "diagram") return 5000;
  if (role === "interactive_review" || role === "diagram_review") return 2000;
  return role === "curriculum_pedagogy" || role === "curriculum_refiner"
    ? 7000
    : role === "curriculum_architect"
      ? 5000
      : role === "curriculum_assessment"
        ? 5000
        : role.startsWith("curriculum_")
          ? 2500
          : role === "planner"
            ? 10000
            : role === "lesson" || role === "lesson_material"
              ? 6500
              : 3000;
}
async function ledgerLock(db: DB) {
  if (process.env.DATABASE_URL?.startsWith("postgres"))
    await db.get("SELECT pg_advisory_xact_lock(735104)");
}
export async function persistentRateLimit(
  db: DB,
  key: string,
  max = 80,
  windowMs = 60000,
) {
  const window = Math.floor(Date.now() / windowMs) * windowMs;
  const row = await db.get(
    "INSERT INTO api_rate_windows(quota_key,window_start,total) VALUES(?,?,1) ON CONFLICT(quota_key,window_start) DO UPDATE SET total=api_rate_windows.total+1 RETURNING total",
    [createHash("sha256").update(key).digest("hex"), window],
  );
  if ((row?.total || 0) > max)
    throw new HttpError(429, "Слишком много запросов. Повторите через минуту.");
}
async function settle(db: DB, id: string, used: number) {
  const reservations = await db.all(
    "SELECT * FROM ai_budget_reservations WHERE metric_id=?",
    [id],
  );
  for (const r of reservations)
    await db.run(
      "UPDATE ai_budget_windows SET reserved_tokens=CASE WHEN reserved_tokens>=? THEN reserved_tokens-? ELSE 0 END,used_tokens=used_tokens+? WHERE scope_key=? AND day_key=?",
      [r.tokens, r.tokens, used, r.scope_key, r.day_key],
    );
  await db.run("DELETE FROM ai_budget_reservations WHERE metric_id=?", [id]);
}
// Every network call in the web application enters here with a server-established actor.
// Unscoped unit tests and explicit provider probes do not create learner records.
export async function throughAIGateway<
  T extends { content: string; provider: string },
>(
  role: string,
  input: unknown,
  jsonMode: boolean,
  execute: (safe: any) => Promise<T>,
  promptVersion = "",
  validateOutput?: (content: string) => void,
): Promise<T> {
  const parent = operationContext.getStore(),
    safe = sanitizeAIInput(input);
  if (!parent?.userId) {
    const result = await execute(safe);
    validateOutput?.(result.content);
    return result;
  }
  return withOperation(
    { inputTokens: undefined, outputTokens: undefined, model: undefined },
    async () => {
      const context = operationContext.getStore()!,
        db = await database(),
        started = Date.now(),
        id = randomUUID(),
        model =
          process.env["AI_MODEL_" + role.toUpperCase()] ||
          process.env.AI_MODEL ||
          null;
      const cacheable =
          jsonMode &&
          !["assistant", "evaluator", "research_report"].includes(role),
        cacheKey = createHash("sha256")
          .update(
            JSON.stringify([context.userId, model, role, safe, promptVersion]),
          )
          .digest("hex");
      if (cacheable) {
        const cached = await db.get(
          "SELECT output FROM ai_generation_cache WHERE cache_key=? AND user_id=? AND expires_at>?",
          [cacheKey, context.userId, Date.now()],
        );
        let usable = !!cached;
        if (cached && validateOutput)
          try {
            validateOutput(json(cached.output).content);
          } catch {
            usable = false;
            await db.run(
              "DELETE FROM ai_generation_cache WHERE cache_key=? AND user_id=?",
              [cacheKey, context.userId],
            );
          }
        if (cached && usable) {
          const result = json(cached.output);
          await db.run(
            "INSERT INTO ai_request_metrics(id,user_id,course_id,trace_id,role,model,provider,status,input_tokens,output_tokens,duration_ms,cache_hit,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              id,
              context.userId,
              context.courseId || null,
              context.traceId,
              role,
              model,
              result.provider,
              "completed",
              0,
              0,
              Date.now() - started,
              1,
              Date.now(),
            ],
          );
          await recordTrace(
            db,
            "AI Gateway",
            role,
            "cache",
            { cache: true },
            { completed: true },
            Date.now() - started,
          );
          return result;
        }
      }
      const reserved =
          4096 +
          Buffer.byteLength(JSON.stringify(safe), "utf8") +
          outputTokenLimit(role),
        day = new Date().toISOString().slice(0, 10),
        scopes = [
          { key: "account", cap: limit("AI_ACCOUNT_DAILY_TOKENS", 1000000) },
          {
            key: "user:" + context.userId,
            cap: limit("AI_USER_DAILY_TOKENS", 250000),
          },
          {
            key:
              context.budgetScope || context.courseId
                ? "course:" + (context.budgetScope || context.courseId)
                : "user-course:" + context.userId,
            cap: limit("AI_COURSE_DAILY_TOKENS", 500000),
          },
        ];
      await db.tx(async (tx) => {
        await ledgerLock(tx);
        const expired = await tx.all(
          "SELECT m.id,COALESCE(MAX(r.tokens),0) AS reserved FROM ai_request_metrics m LEFT JOIN ai_budget_reservations r ON r.metric_id=m.id WHERE m.status='running' AND m.lease_until<=? GROUP BY m.id",
          [Date.now()],
        );
        for (const e of expired) {
          await settle(tx, e.id, e.reserved);
          await tx.run(
            "UPDATE ai_request_metrics SET status='abandoned',error_code='lease_expired' WHERE id=?",
            [e.id],
          );
        }
        const active = await tx.get(
          "SELECT COUNT(*) AS n FROM ai_request_metrics WHERE status='running' AND lease_until>?",
          [Date.now()],
        );
        if ((active?.n || 0) >= limit("AI_MAX_CONCURRENT", 3, 1, 12))
          throw new GatewayError(
            "capacity",
            429,
            "Сейчас ИИ выполняет другие задания. Сохранённая задача продолжится при повторной попытке.",
          );
        for (const scope of scopes) {
          await tx.run(
            "INSERT INTO ai_budget_windows(scope_key,day_key) VALUES(?,?) ON CONFLICT(scope_key,day_key) DO NOTHING",
            [scope.key, day],
          );
          const r = await tx.get(
            "UPDATE ai_budget_windows SET requests=requests+1,reserved_tokens=reserved_tokens+? WHERE scope_key=? AND day_key=? AND used_tokens+reserved_tokens+?<=? AND requests<? RETURNING requests",
            [
              reserved,
              scope.key,
              day,
              reserved,
              scope.cap,
              limit("AI_DAILY_REQUESTS", 80),
            ],
          );
          if (!r)
            throw new GatewayError(
              "daily_budget",
              429,
              "Дневной лимит ИИ исчерпан. Данные и текущий этап сохранены.",
            );
        }
        await tx.run(
          "INSERT INTO ai_request_metrics(id,user_id,course_id,trace_id,role,model,provider,status,lease_until,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          [
            id,
            context.userId,
            context.courseId || null,
            context.traceId,
            role,
            model,
            process.env.AI_PROVIDER || "api",
            "running",
            Date.now() + 240000,
            Date.now(),
          ],
        );
        for (const scope of scopes)
          await tx.run(
            "INSERT INTO ai_budget_reservations(metric_id,scope_key,day_key,tokens) VALUES(?,?,?,?)",
            [id, scope.key, day, reserved],
          );
      });
      try {
        const result = await execute(safe);
        if (!result)
          throw new GatewayError("empty", 502, "ИИ не вернул результат.");
        validateOutput?.(result.content);
        if (jsonMode)
          try {
            JSON.parse(result.content);
          } catch {
            throw new GatewayError(
              "invalid_json",
              502,
              "ИИ вернул некорректный JSON. Этап не применён.",
            );
          }
        await db.tx(async (tx) => {
          await settle(
            tx,
            id,
            context.inputTokens !== undefined &&
              context.outputTokens !== undefined
              ? context.inputTokens + context.outputTokens
              : reserved,
          );
          await tx.run(
            "UPDATE ai_request_metrics SET status='completed',model=?,provider=?,input_tokens=?,output_tokens=?,duration_ms=?,lease_until=0 WHERE id=?",
            [
              context.model || model,
              result!.provider,
              context.inputTokens ?? null,
              context.outputTokens ?? null,
              Date.now() - started,
              id,
            ],
          );
          if (cacheable)
            await tx.run(
              "INSERT INTO ai_generation_cache(cache_key,user_id,output,expires_at) VALUES(?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET output=excluded.output,expires_at=excluded.expires_at",
              [
                cacheKey,
                context.userId,
                JSON.stringify(result),
                Date.now() + 86400000,
              ],
            );
          await recordTrace(
            tx,
            "AI Gateway",
            role,
            "completed",
            { cached: false },
            { completed: true, tokensKnown: context.inputTokens !== undefined },
            Date.now() - started,
          );
        });
        return result;
      } catch (e) {
        await db.tx(async (tx) => {
          await settle(
            tx,
            id,
            context.inputTokens !== undefined &&
              context.outputTokens !== undefined
              ? context.inputTokens + context.outputTokens
              : reserved,
          );
          await tx.run(
            "UPDATE ai_request_metrics SET status='failed',error_code=?,input_tokens=?,output_tokens=?,duration_ms=?,lease_until=0 WHERE id=?",
            [
              e instanceof GatewayError || e instanceof AIContractError
                ? e.code
                : "provider_error",
              context.inputTokens ?? null,
              context.outputTokens ?? null,
              Date.now() - started,
              id,
            ],
          );
          await recordTrace(
            tx,
            "AI Gateway",
            role,
            "failed",
            { cached: false },
            {
              error:
                e instanceof GatewayError || e instanceof AIContractError
                  ? e.code
                  : "provider_error",
            },
            Date.now() - started,
          );
        });
        throw e instanceof GatewayError || e instanceof AIContractError
          ? e
          : new GatewayError(
              "provider_error",
              503,
              "ИИ временно недоступен. Ваши данные сохранены.",
            );
      }
    },
  );
}
