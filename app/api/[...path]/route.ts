import { generateDiagnostic, storedQuestions } from "@/lib/diagnostic";
import { diagramsForLesson } from "@/lib/learning-diagram";
import { topicSupport } from "@/lib/topic-support";
import { registerAccount, signInAccount, isRegistered } from "@/lib/accounts";
import { knowledgeGraph, forecastExercises } from "@/lib/knowledge-engine";
import {
  researchRole,
  enforceExperimentPolicy,
  activeParticipant,
  effectiveFeatures,
} from "@/lib/experiment-policy";
import {
  createExperiment,
  researchExperiments,
  researcherExperiment,
  researcherAction,
  joinInfo,
  joinExperiment,
  participantView,
  participantAction,
} from "@/lib/experiments";
import {
  experimentAnalytics,
  exportResearch,
  researchLab,
} from "@/lib/research";
import {
  createGenerationJob,
  generationJobView,
  advanceGenerationJob,
  retryGenerationJob,
  publishCurriculum,
  cancelGenerationJob,
} from "@/lib/generation-jobs";
import {
  withOperation,
  setActor,
  operationContext,
} from "@/lib/operation-context";
import { persistentRateLimit } from "@/lib/ai-gateway";
import { personalUI, uiHistory } from "@/lib/personal-ui";
import {
  personalPost,
  exportPersonalData,
  makeDeviceCode,
  redeemDeviceCode,
} from "@/lib/personal-api";
import { assistantChat, assistantHistory } from "@/lib/assistant-service";
import {personalComponents,personalComponentRender,personalComponentPost,compilePersonalPlayground} from "@/lib/personal-components";
import { artifactsView, artifactHTML, artifactPost } from "@/lib/artifact-api";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  intakeSchema,
  makeBrief,
  publicQuestions,
  diagnose,
  diagnosticNext,
} from "@/lib/intake";
import { russianError } from "@/lib/ru";
import { database, json, withDatabaseRequest } from "@/lib/db";
import { saveAssessment } from "@/lib/assessment-service";
import {
  ensureLessonConsistency,
  alignedExercises,
  prepareExerciseGate,
  acknowledgeBridge,
  conceptsFor,
  glossaryView,
  conceptEvent,
  consistencyInspector,
} from "@/lib/learning-consistency";
import { buildDailyPlan } from "@/lib/planning";
import { didaptOverview, didaptPost } from "@/lib/didapt-api";
import { latestAdaptation } from "@/lib/didapt-runtime";
import { publicSpec } from "@/lib/didapt-spec";
import { engineEnabled, preferences, serverEvent } from "@/lib/learning-events";
import {
  studyView,
  prepareExperience,
  studyAction,
  boardView,
  saveBoardCard,
  activeExercise,
} from "@/lib/study-service";
import { repairComponent } from "@/lib/repair";
import { ensureSeed, insertCourse } from "@/lib/seed";
import {
  requireUser,
  currentUser,
  newUser,
  createSession,
  passwordMatches,
  logout,
  checkOrigin,
  rateLimit,
  HttpError,
  openLearningWorkspace,
} from "@/lib/auth";
import {
  accessibleCourse,
  accessibleLesson,
  requireUnlocked,
  courseView,
  publicExercise,
  parseExercise,
  enroll,
  attempt,
  dailyPlan,
  analytics,
  createIntervention,
} from "@/lib/service";
import { initialModel, updateModel, decide } from "@/lib/didapt";
import { aiWithFallback, planCourse, aiProvider } from "@/lib/ai";
import { CodexError } from "@/lib/codex-client";
import {
  generateComponent,
  renderSandbox,
  validateComponent,
  instructionsFor,
  bindNumericCheck,
} from "@/lib/code-engine";
import type { LearnerState } from "@/lib/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
type Context = { params: Promise<{ path: string[] }> };
const respond = (data: any, status = 200) =>
  NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
function failure(error: unknown) {
  if (error instanceof CodexError)
    return respond(
      {
        error: /[а-яё]/i.test(error.message)
          ? error.message
          : (
              {
                "rate-limit":
                  "Лимит Codex исчерпан. Дождитесь его обновления в ChatGPT.",
                busy: "ИИ уже обрабатывает другие запросы. Попробуйте через минуту.",
                "not-installed":
                  "Не удалось запустить Codex. Проверьте установку приложения.",
                "not-authenticated": "Войдите в ChatGPT в приложении Codex.",
                timeout: "ИИ не успел ответить. Попробуйте ещё раз.",
              } as Record<string, string>
            )[error.code] || "ИИ временно недоступен. Попробуйте ещё раз.",
        code: error.code,
      },
      error.code === "busy" || error.code === "rate-limit" ? 429 : 503,
    );
  if (error instanceof HttpError)
    return respond(
      { error: russianError(error.message, error.status) },
      error.status,
    );
  if (error instanceof z.ZodError) {
    console.warn(
      "Invalid request fields",
      error.issues.map((i) => ({ path: i.path, code: i.code })),
    );
    return respond(
      {
        error: "Проверьте заполнение полей.",
        details: error.issues.map((i) => ({
          field: i.path.join("."),
          message: "Проверьте значение поля.",
        })),
      },
      400,
    );
  }
  const reference = operationContext.getStore()?.traceId || randomUUID();
  const code = (error as { code?: unknown })?.code;
  const transient =
    (typeof code === "string" &&
      /^(08|53|57|ECONN|ETIMEDOUT|EPIPE)/.test(code)) ||
    (error instanceof Error &&
      /connection.*(?:terminated|closed|timeout|error)|timeout.*connect|query read timeout|fetch failed/i.test(
        error.message,
      ));
  console.error("SkillMap API error", {
    type: error instanceof Error ? error.name : "unknown",
    code:
      typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : null,
    reference,
    frames:
      error instanceof Error
        ? error.stack
            ?.split("\n")
            .filter((line) => /^\s*at /.test(line))
            .slice(0, 5)
        : [],
  });
  return respond(
    {
      error: transient
        ? "Не удалось подключиться к базе. Повторите запрос — сервер попробует подключиться заново."
        : "Не удалось выполнить запрос. Попробуйте ещё раз.",
      reference,
    },
    transient ? 503 : 500,
  );
}
function checkCodexHost(request: Request) {
  if (process.env.AI_PROVIDER !== "codex") return;
  const host = new URL("http://" + (request.headers.get("host") || "invalid"))
    .hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host))
    throw new HttpError(
      403,
      "The personal Codex connection is available only on this computer.",
    );
}
async function getRoute(request: Request, context: Context) {
  try {
    checkCodexHost(request);
    await ensureSeed();
    const p = (await context.params).path;
    const db = await database();
    if (p[0] === "health")
      return respond({
        status: "ok",
        database: process.env.DATABASE_URL?.startsWith("postgres")
          ? "postgresql"
          : "sqlite",
        ai: aiProvider().name,
      });
    if (p[0] === "me")
      return respond({
        user: await currentUser(),
        provider: aiProvider().name,
        demoEnabled:
          process.env.ALLOW_DEMO_AUTH === "true" ||
          process.env.NODE_ENV !== "production",
        labEnabled:
          process.env.ALLOW_DEMO_TOOLS === "true" ||
          process.env.NODE_ENV !== "production",
      });
    const user = await requireUser();
    setActor(user.id);
    await enforceExperimentPolicy(db, user.id, p, false);
    if (p[0] === "experiments") {
      if (p[1] === "join-info")
        return respond(
          await joinInfo(
            db,
            new URL(request.url).searchParams.get("code") || "",
          ),
        );
      if (p[1] === "me") return respond(await participantView(db, user.id));
      if (!p[1])
        return respond({ experiments: await researchExperiments(db, user.id) });
      if (p[2] === "analytics")
        return respond(
          await experimentAnalytics(db, user.id, z.string().uuid().parse(p[1])),
        );
      if (p[2] === "export") {
        const data = await exportResearch(
          await experimentAnalytics(db, user.id, z.string().uuid().parse(p[1])),
          new URL(request.url).searchParams.get("format") || "json",
        );
        return new Response(data.body as BodyInit, {
          headers: {
            "Content-Type": data.type,
            "Content-Disposition":
              "attachment; filename=skillmap-results." + data.extension,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      return respond(
        await researcherExperiment(db, user.id, z.string().uuid().parse(p[1])),
      );
    }
    if (p[0] === "research" && p[1] === "artifact" && p[2]) {
      const { requireResearcher } = await import("@/lib/experiment-policy");
      await requireResearcher(db, user.id);
      const exp = new URL(request.url).searchParams.get("experiment");
      const artifact = await db.get(
        "SELECT a.* FROM personal_artifacts a WHERE a.id=? AND (a.user_id=? OR EXISTS(SELECT 1 FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id JOIN lessons l ON l.course_id=e.course_id WHERE e.id=? AND e.owner_id=? AND p.user_id=a.user_id AND l.id=a.lesson_id))",
        [z.string().uuid().parse(p[2]), user.id, exp || "", user.id],
      );
      if (!artifact || !["preview", "active"].includes(artifact.status))
        throw new HttpError(404, "Компонент не найден.");
      return new Response(
        await artifactHTML(db, artifact.user_id, artifact.id),
        {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "frame-ancestors 'self'",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    if (p[0] === "research" && p[1] === "forms") {
      const { requireResearcher } = await import("@/lib/experiment-policy");
      await requireResearcher(db, user.id);
      const c = await accessibleCourse(
        db,
        new URL(request.url).searchParams.get("course") || "",
        user.id,
      );
      const rows = await db.all(
        "SELECT e.*,l.skill_id,l.title FROM exercises e JOIN lessons l ON l.id=e.lesson_id WHERE l.course_id=? AND e.user_id IS NULL AND e.phase IS NULL AND e.kind IN ('choice','number','text') ORDER BY l.position,e.id",
        [c.id],
      );
      const pre: any[] = [],
        post: any[] = [];
      for (const skill of [...new Set(rows.map((r) => r.skill_id))]) {
        const candidates = rows.filter((r) => r.skill_id === skill);
        if (candidates.length >= 2) {
          for (const [form, index] of [
            [pre, 0],
            [post, 1],
          ] as const) {
            const r = candidates[index];
            form.push({
              id: "q" + form.length,
              skill: r.title,
              prompt: r.prompt,
              kind: r.kind,
              options: json(r.options, []),
              answer: json(r.answer),
              isTransfer: index === 1,
            });
          }
        }
      }
      return respond({ forms: { pre, post }, complete: pre.length >= 2 });
    }
    if (p[0] === "research")
      return respond(
        await researchLab(db, user.id, new URL(request.url).searchParams),
      );
    if (p[0] === "generation" && !p[1])
      return respond({
        jobs: await db.all(
          "SELECT id,kind,status,stage,course_id,updated_at FROM generation_jobs WHERE user_id=? AND status IN ('pending','running','failed','review') ORDER BY updated_at DESC LIMIT 20",
          [user.id],
        ),
      });
    if(p[0]==="personal-components") {
      if(p[1]&&p[2]==="render")return respond(await personalComponentRender(db,user.id,z.string().uuid().parse(p[1])));
      return respond(await personalComponents(db,user.id,new URL(request.url).searchParams.get("course")||undefined));
    }
    if (p[0] === "artifacts") {
      if (p[1] && p[2] === "render")
        return new Response(
          await artifactHTML(db, user.id, z.string().uuid().parse(p[1])),
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "frame-ancestors 'self'",
            },
          },
        );
      return respond(
        await artifactsView(
          db,
          user.id,
          new URL(request.url).searchParams.get("lesson") || undefined,
        ),
      );
    }
    if (p[0] === "generation" && p[1])
      return respond(
        await generationJobView(db, user.id, z.string().uuid().parse(p[1])),
      );
    if (p[0] === "didapt-v2") return respond(await didaptOverview(db, user.id));
    if (p[0] === "board") return respond(await boardView(db, user.id));
    if (p[0] === "dashboard") {
      const participant = await activeParticipant(db, user.id);
      const cs = participant
        ? await db.all("SELECT id FROM courses WHERE id=?", [
            participant.course_id,
          ])
        : await db.all(
            "SELECT c.id FROM courses c LEFT JOIN user_courses uc ON uc.course_id=c.id AND uc.user_id=? WHERE c.user_id IS NULL OR c.user_id=? OR EXISTS(SELECT 1 FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE e.course_id=c.id AND p.user_id=? AND p.stage<>'withdrawn') ORDER BY COALESCE(uc.enrolled_at,0) DESC,c.created_at DESC",
            [user.id, user.id, user.id],
          );
      const courses = await Promise.all(
        cs.map((c) => courseView(db, c.id, user.id)),
      );
      const board = await boardView(db, user.id);
      return respond({
        user,
        researcher: await researchRole(db, user.id),
        experiment: await activeParticipant(db, user.id),
        features: await effectiveFeatures(db, user.id),
        jobs: await db.all(
          "SELECT id,kind,status,stage FROM generation_jobs WHERE user_id=? AND status IN ('pending','running','review','failed') ORDER BY updated_at DESC LIMIT 5",
          [user.id],
        ),
        personalUI: await personalUI(db, user.id),
        courses,
        board: { cards: board.cards.length, due: board.due },
        plan: await db.tx((tx) => buildDailyPlan(tx, user.id)),
        analytics: await analytics(db, user.id),
        profile: await db.get("SELECT * FROM profiles WHERE user_id=?", [
          user.id,
        ]),
      });
    }
    if (p[0] === "courses") {
      if (p[1]) return respond(await courseView(db, p[1], user.id));
      const participant = await activeParticipant(db, user.id);
      const cs = participant
        ? await db.all("SELECT id FROM courses WHERE id=?", [
            participant.course_id,
          ])
        : await db.all(
            "SELECT id FROM courses WHERE user_id IS NULL OR user_id=?",
            [user.id],
          );
      return respond(
        await Promise.all(cs.map((c) => courseView(db, c.id, user.id))),
      );
    }
    if (p[0] === "learning-consistency") {
      const params = new URL(request.url).searchParams;
      if (params.get("micro")) {
        const lesson = await accessibleLesson(
          db,
          params.get("lesson") || "",
          user.id,
        );
        await requireUnlocked(db, lesson, user.id);
        const { microPrerequisites } = await import("@/lib/study-service");
        return respond(
          await microPrerequisites(
            db,
            user.id,
            lesson,
            z
              .enum(["prediction", "mistake", "recall"])
              .parse(params.get("micro")),
          ),
        );
      }
      if (params.get("exercise")) {
        const exercise = await db.get(
          "SELECT * FROM exercises WHERE id=? AND (user_id IS NULL OR user_id=?)",
          [params.get("exercise"), user.id],
        );
        if (!exercise) throw new HttpError(404, "Задание не найдено.");
        const lesson = await accessibleLesson(db, exercise.lesson_id, user.id);
        await requireUnlocked(db, lesson, user.id);
        await ensureLessonConsistency(db, user.id, lesson);
        if (
          !exercise.user_id &&
          exercise.phase == null &&
          !(await alignedExercises(db, lesson, [exercise])).length
        ) {
          const candidates = await db.all(
            "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id",
            [lesson.id],
          );
          const replacement = (
            await alignedExercises(db, lesson, candidates)
          )[0];
          if (replacement)
            return respond({
              ...(await prepareExerciseGate(db, user.id, lesson, replacement)),
              replacementExercise: publicExercise(replacement),
            });
        }
        return respond(
          await prepareExerciseGate(db, user.id, lesson, exercise),
        );
      }
      const courseId = params.get("course") || "";
      await accessibleCourse(db, courseId, user.id);
      return respond(await glossaryView(db, user.id, courseId));
    }
    if (p[0] === "lessons" && p[1]) {
      const lesson = await accessibleLesson(db, p[1], user.id);
      const course = await requireUnlocked(db, lesson, user.id);
      await ensureLessonConsistency(db, user.id, lesson);
      const exercises = await alignedExercises(
        db,
        lesson,
        await db.all(
          "SELECT * FROM exercises WHERE lesson_id=? AND (user_id IS NULL OR user_id=?) AND adaptation_id IS NULL AND phase IS NULL ORDER BY CASE WHEN user_id IS NULL THEN 0 ELSE 1 END,id",
          [lesson.id, user.id],
        ),
      );
      const components = await db.all(
        "SELECT g.*,di.action,di.problem,di.rationale,di.confidence,di.before_metrics FROM generated_learning_components g JOIN didapt_interventions di ON di.id=g.intervention_id WHERE di.user_id=? AND di.skill_id=? AND g.active=1 AND di.engine_version=1 ORDER BY g.created_at DESC LIMIT 1",
        [user.id, lesson.skill_id],
      );
      const practicePassed = !!(await db.get(
        "SELECT a.id FROM exercise_attempts a JOIN exercises e ON e.id=a.exercise_id WHERE a.user_id=? AND e.lesson_id=? AND a.score>=0.6 AND (e.phase IS NULL OR e.phase='control') AND (e.id NOT LIKE 'active-%' OR e.id LIKE 'active-transfer-%')",
        [user.id, lesson.id],
      ));
      const preparation = await db.get(
        "SELECT blueprint,status FROM lesson_plans WHERE lesson_id=?",
        [lesson.id],
      );
      const preparingJob =
        preparation?.status !== "ready"
          ? await db.get(
              "SELECT id FROM generation_jobs WHERE user_id=? AND lesson_id=? AND status IN ('pending','running','failed') ORDER BY created_at DESC LIMIT 1",
              [user.id, lesson.id],
            )
          : null;
      return respond({
        preparation: preparation
          ? {
              status: preparation.status,
              plan: json(preparation.blueprint),
              jobId: preparingJob?.id,
            }
          : null,
        forecasts: await forecastExercises(db, user.id, lesson, exercises),
        features: await effectiveFeatures(db, user.id),
        practicePassed,
        didapt: await latestAdaptation(db, user.id, lesson.id),
        didaptAvailable: engineEnabled(),
        artifacts: await artifactsView(db, user.id, lesson.id),
        lesson: { ...lesson, exercises: exercises.map(publicExercise) },
        study: await studyView(db, lesson, user.id),
        diagrams: await diagramsForLesson(db, user.id, lesson),
        course,
        interventions: components.map((c) => ({
          ...c,
          config: json(c.config),
          validation: json(c.validation),
          source: json(c.before_metrics).source,
        })),
      });
    }
    if (p[0] === "knowledge-graph")
      return respond(
        await knowledgeGraph(
          db,
          user.id,
          z
            .string()
            .max(100)
            .parse(new URL(request.url).searchParams.get("course")),
        ),
      );
    if (p[0] === "analytics") return respond(await analytics(db, user.id));
    if (p[0] === "profile")
      return respond({
        user,
        profile: await db.get("SELECT * FROM profiles WHERE user_id=?", [
          user.id,
        ]),
        analytics: await analytics(db, user.id),
        achievements: await db.all(
          "SELECT a.*,ua.earned_at FROM achievements a LEFT JOIN user_achievements ua ON ua.achievement_id=a.id AND ua.user_id=?",
          [user.id],
        ),
      });
    if (p[0] === "assistant" || p[0] === "tutor")
      return respond(
        await assistantHistory(
          db,
          user.id,
          new URL(request.url).searchParams.get("course") || undefined,
        ),
      );
    if (p[0] === "personal-data")
      return respond(await exportPersonalData(db, user.id));
    if (p[0] === "personal-ui")
      return respond({
        ...(await personalUI(db, user.id)),
        history: await uiHistory(db, user.id),
      });
    if (p[0] === "components" && p[1]) {
      const c = await db.get(
        "SELECT * FROM generated_learning_components WHERE id=? AND user_id=?",
        [p[1], user.id],
      );
      if (!c) throw new HttpError(404, "Component not found.");
      if (p[2] === "preview" && json(c.config).schema_version === "2.0")
        throw new HttpError(
          409,
          "Эта версия упражнения открывается внутри урока, без iframe.",
        );
      if (p[2] === "preview")
        return new Response(renderSandbox(json(c.config)), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "frame-ancestors 'self'",
          },
        });
      return respond({
        ...c,
        config:
          json(c.config).schema_version === "2.0"
            ? publicSpec(json(c.config))
            : json(c.config),
        validation: json(c.validation),
      });
    }
    if (p[0] === "versions" && p[1])
      return respond(
        (
          await db.all(
            "SELECT * FROM generated_learning_components WHERE intervention_id=? AND user_id=? ORDER BY version DESC",
            [p[1], user.id],
          )
        ).map((c) => ({
          ...c,
          config:
            json(c.config).schema_version === "2.0"
              ? publicSpec(json(c.config))
              : json(c.config),
          validation: json(c.validation),
          source: json(c.before_metrics).source,
        })),
      );
    throw new HttpError(404, "Endpoint not found.");
  } catch (e) {
    return failure(e);
  }
}
async function postRoute(request: Request, context: Context) {
  try {
    checkCodexHost(request);
    checkOrigin(request);
    const p = (await context.params).path;
    const input: any = await limitedJSON(request);
    // A first visit can open the account screen without waking the database.
    if (p[0] === "workspace" && process.env.REQUIRE_ACCOUNT === "true") {
      z.object({}).strict().parse(input);
      if (!isRegistered(await currentUser()))
        return respond({ user: null, requiresAccount: true });
    }
    await ensureSeed();
    const db = await database();
    if (p[0] === "workspace") {
      await persistentRateLimit(
        db,
        "workspace:" + (request.headers.get("x-forwarded-for") || "local"),
        80,
      );
      z.object({}).strict().parse(input);
      rateLimit(
        `workspace:${request.headers.get("x-forwarded-for") || "local"}`,
        80,
      );
      return respond({
        user: await openLearningWorkspace(),
        provider: aiProvider().name,
        labEnabled:
          process.env.ALLOW_DEMO_TOOLS === "true" ||
          process.env.NODE_ENV !== "production",
      });
    }
    if (p[0] === "auth") {
      await persistentRateLimit(
        db,
        "auth:" + (request.headers.get("x-forwarded-for") || "local"),
        15,
      );
      rateLimit(
        `auth:${request.headers.get("x-forwarded-for") || "local"}`,
        15,
      );
      if (p[1] === "logout") {
        await logout();
        return respond({ ok: true });
      }
      if (p[1] === "demo") {
        if (
          process.env.ALLOW_DEMO_AUTH !== "true" &&
          process.env.NODE_ENV === "production"
        )
          throw new HttpError(
            403,
            "Demo sign-in is disabled. Create an account.",
          );
        let id: string;
        const existing = await currentUser();
        if (existing) id = existing.id;
        else
          id = await db.tx((tx) =>
            newUser(
              tx,
              `demo-${randomUUID()}@skillmap.local`,
              "Alex",
              randomUUID(),
            ),
          );
        await createSession(id);
        return respond({ ok: true });
      }
      if (p[1] === "register") {
        const result = await registerAccount(db, input, await currentUser());
        await createSession(result.id);
        return respond({ ok: true, upgraded: result.upgraded });
      }
      if (p[1] === "login") {
        await createSession(await signInAccount(db, input));
        return respond({ ok: true });
      }
      throw new HttpError(404, "Действие входа не найдено.");
    }
    if (p[0] === "device" && p[1] === "redeem") {
      rateLimit(
        `device:${request.headers.get("x-forwarded-for") || "local"}`,
        5,
      );
      const linked = await redeemDeviceCode(db, input);
      await createSession(linked);
      return respond({ linked: true });
    }
    const user = await requireUser();
    setActor(user.id);
    await persistentRateLimit(db, "write:" + user.id, 100);
    await enforceExperimentPolicy(db, user.id, p, true, input);
    if (p[0] === "experiments") {
      if (p[1] === "join")
        return respond(await joinExperiment(db, user.id, input));
      if (p[1] === "me")
        return respond(await participantAction(db, user.id, input));
      if (!p[1])
        return respond(await createExperiment(db, user.id, input), 201);
      return respond(
        await researcherAction(
          db,
          user.id,
          z.string().uuid().parse(p[1]),
          input,
        ),
      );
    }
    rateLimit(`user:${user.id}`, 80);
    if(p[0]==="personal-components") {
      if(p[1]&&p[2]==="compile")return respond(await compilePersonalPlayground(db,user.id,z.string().uuid().parse(p[1]),input));
      return respond(await personalComponentPost(db,user.id,input));
    }
    if (p[0] === "artifacts" && p[1])
      return respond(
        await artifactPost(db, user.id, z.string().uuid().parse(p[1]), input),
      );
    if (p[0] === "generation") {
      if (!p[1]) {
        const a = z
          .object({ kind: z.enum(["lesson"]), lessonId: z.string().max(100) })
          .strict()
          .parse(input);
        const lesson = await accessibleLesson(db, a.lessonId, user.id);
        const c = await accessibleCourse(db, lesson.course_id, user.id);
        if (c.user_id !== user.id)
          throw new HttpError(
            403,
            "Базовый материал общего курса готовит владелец.",
          );
        const ready = await db.get(
          "SELECT status FROM lesson_plans WHERE lesson_id=?",
          [lesson.id],
        );
        if (ready?.status === "ready")
          throw new HttpError(
            409,
            "Материал уже подготовлен. Новую версию курса создавайте отдельно.",
          );
        return respond(
          await createGenerationJob(db, user.id, "lesson", {}, lesson.id),
        );
      }
      const id = z.string().uuid().parse(p[1]),
        a = z
          .object({ action: z.enum(["advance", "publish", "cancel", "retry"]) })
          .strict()
          .parse(input);
      if (a.action === "advance")
        return respond(await advanceGenerationJob(db, user.id, id));
      if (a.action === "publish")
        return respond(await publishCurriculum(db, user.id, id));
      if (a.action === "cancel")
        return respond(await cancelGenerationJob(db, user.id, id));
      return respond(await retryGenerationJob(db, user.id, id));
    }
    if (p[0] === "learning-consistency") {
      const a = z
        .object({
          action: z.enum(["ack", "explain", "confused"]),
          bridgeId: z.string().optional(),
          courseId: z.string().optional(),
          lessonId: z.string().optional(),
          conceptId: z.string().optional(),
        })
        .strict()
        .parse(input);
      if (a.action === "ack")
        return respond(await acknowledgeBridge(db, user.id, a.bridgeId || ""));
      const lesson = await accessibleLesson(db, a.lessonId || "", user.id);
      await requireUnlocked(db, lesson, user.id);
      if (a.courseId !== lesson.course_id)
        throw new HttpError(400, "Понятие относится к другому курсу.");
      const concept = (await conceptsFor(db, lesson.course_id)).find(
        (c) => c.id === a.conceptId,
      );
      if (!concept) throw new HttpError(404, "Понятие не найдено.");
      await db.tx((tx) =>
        conceptEvent(
          tx,
          user.id,
          lesson.course_id,
          concept.id,
          a.action === "confused" ? "confused" : "explained",
          crypto.randomUUID(),
          { lessonId: lesson.id },
        ),
      );
      if (a.action === "confused") {
        const id = crypto.randomUUID(),
          body = {
            title: concept.title,
            definition: concept.definition,
            explanation: concept.simpleExplanation,
            example: concept.example,
          };
        await db.run(
          "INSERT INTO knowledge_bridges(id,user_id,course_id,concept_id,lesson_id,body,status,created_at) VALUES(?,?,?,?,?,?,?,?)",
          [
            id,
            user.id,
            lesson.course_id,
            concept.id,
            lesson.id,
            JSON.stringify(body),
            "offered",
            Date.now(),
          ],
        );
        return respond({
          bridge: { id, body },
          lessonId: lesson.id,
          prompt: `Разбери понятие «${concept.title}» простыми словами с новым примером. Помоги вернуться к текущему уроку.`,
        });
      }
      const state = await db.get(
        "SELECT state FROM concept_knowledge WHERE user_id=? AND course_id=? AND concept_id=?",
        [user.id, lesson.course_id, concept.id],
      );
      return respond({ state: state?.state || "EXPLAINED" });
    }
    if (p[0] === "didapt-v2")
      return respond(await didaptPost(db, user.id, p, input));
    if (p[0] === "lessons" && p[1] && p[2] === "experience") {
      z.object({}).strict().parse(input);
      const lesson = await accessibleLesson(db, p[1], user.id);
      await requireUnlocked(db, lesson, user.id);
      return respond(await prepareExperience(db, lesson, user.id));
    }
    if (p[0] === "lessons" && p[1] && p[2] === "study")
      return respond(await studyAction(db, user.id, p[1], input));
    if (p[0] === "intake") {
      if (p[1] && p[2] === "next") {
        const row = await db.get(
          "SELECT config,state FROM course_intakes WHERE id=? AND user_id=?",
          [p[1], user.id],
        );
        if (!row) throw new HttpError(404, "Диагностика не найдена.");
        const a = z
          .object({
            answers: z.record(z.string(), z.number().int().nullable()),
            lastId: z.string().max(100),
          })
          .strict()
          .parse(input);
        if (row.state !== "draft")
          throw new HttpError(409, "Диагностика уже завершена.");
        try {
          return respond(
            diagnosticNext(
              json(row.config).goal,
              a.answers,
              a.lastId,
              storedQuestions(json(row.config)),
            ),
          );
        } catch (error) {
          throw new HttpError(400, (error as Error).message);
        }
      }
      if (!p[1]) {
        const config = intakeSchema.parse(input);
        const support = topicSupport(config.goal);
        if (support.status === "unsupported")
          throw new HttpError(422, support.description);
        let brief;
        try {
          brief = makeBrief(config);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        const id = randomUUID();
        const diagnostic = await generateDiagnostic(db, user.id, config, id);
        await db.tx((tx) =>
          tx.run(
            "INSERT INTO course_intakes(id,user_id,config,created_at) VALUES(?,?,?,?)",
            [
              id,
              user.id,
              JSON.stringify({ ...config, diagnostic }),
              Date.now(),
            ],
          ),
        );
        return respond(
          {
            id,
            brief,
            support,
            questions: publicQuestions(config.goal, diagnostic.questions),
            diagnostic: { generated: true, count: diagnostic.questions.length },
          },
          201,
        );
      }
      return respond(
        await db.tx(async (tx) => {
          const intake = await tx.get(
            "SELECT * FROM course_intakes WHERE id=? AND user_id=?" +
              (process.env.DATABASE_URL?.startsWith("postgres")
                ? " FOR UPDATE"
                : ""),
            [p[1], user.id],
          );
          if (!intake) throw new HttpError(404, "Подготовка курса не найдена.");
          if (intake.state.startsWith("generating") || intake.course_id)
            throw new HttpError(
              409,
              "Этот план уже используется для создания курса.",
            );
          const submission = z
            .object({
              answers: z.record(z.string(), z.number().int().nullable()),
              skipped: z.boolean().default(false),
            })
            .parse(input);
          const savedConfig = json(intake.config);
          const config = intakeSchema.parse(savedConfig);
          const submissionKey = JSON.stringify({
            skipped: submission.skipped,
            answers: Object.fromEntries(
              Object.entries(submission.answers).sort(([a], [b]) =>
                a.localeCompare(b),
              ),
            ),
          });
          if (intake.state === "ready") {
            if (savedConfig.diagnosticSubmission !== submissionKey)
              throw new HttpError(
                409,
                "Диагностика уже завершена. Для нового результата подготовьте новый тест.",
              );
            return {
              id: intake.id,
              brief: makeBrief(config),
              diagnosis: json(intake.diagnosis),
            };
          }
          let diagnosis;
          try {
            diagnosis = diagnose(
              config.goal,
              submission.answers,
              submission.skipped,
              config.level,
              storedQuestions(savedConfig),
            );
          } catch (e) {
            throw new HttpError(400, (e as Error).message);
          }
          await tx.run(
            "UPDATE course_intakes SET diagnosis=?,config=?,state='ready' WHERE id=?",
            [
              JSON.stringify(diagnosis),
              JSON.stringify({
                ...savedConfig,
                diagnosticSubmission: submissionKey,
              }),
              intake.id,
            ],
          );
          return { id: intake.id, brief: makeBrief(config), diagnosis };
        }),
      );
    }
    if (p[0] === "courses") {
      if (p[1] && p[2] === "enroll") {
        await db.tx((tx) => enroll(tx, user.id, p[1]));
        return respond(await courseView(db, p[1], user.id));
      }
      const confirmed = z
        .object({ intakeId: z.string().uuid(), confirmed: z.literal(true) })
        .strict()
        .parse(input);
      const existingGeneration = await db.get(
        "SELECT id FROM generation_jobs WHERE user_id=? AND kind='curriculum' AND input LIKE ? AND status IN ('pending','running','review','failed') ORDER BY created_at DESC LIMIT 1",
        [user.id, '%"intakeId":"' + confirmed.intakeId + '"%'],
      );
      if (existingGeneration)
        return respond({ generationJob: existingGeneration.id }, 202);
      const intake = await db.tx(async (tx) => {
        const row = await tx.get(
          "SELECT * FROM course_intakes WHERE id=? AND user_id=?",
          [confirmed.intakeId, user.id],
        );
        if (!row) throw new HttpError(404, "Подготовка курса не найдена.");
        if (row.course_id) return row;
        if (
          (row.state !== "ready" &&
            !(
              row.state.startsWith("generating:") &&
              Date.now() - Number(row.state.split(":")[1]) > 300000
            )) ||
          !row.diagnosis
        )
          throw new HttpError(
            409,
            "Сначала пройдите диагностику и подтвердите программу. Если курс уже создаётся, дождитесь результата.",
          );
        if (Date.now() - row.created_at > 86400000)
          throw new HttpError(
            409,
            "Подтвердите цель заново: этому плану больше суток.",
          );
        await tx.run("UPDATE course_intakes SET state=? WHERE id=?", [
          "generating:" + Date.now(),
          row.id,
        ]);
        return row;
      });
      if (intake.course_id)
        return respond(await courseView(db, intake.course_id, user.id));
      const baseConfig = intakeSchema.parse(json(intake.config));
      const diagnosis = json(intake.diagnosis);
      const config = {
        ...baseConfig,
        goal: makeBrief(baseConfig).goal,
        style: "practical",
        level: diagnosis.level,
        reason: baseConfig.target,
        brief: makeBrief(baseConfig),
        diagnosis,
        language: "ru",
      };
      if (
        aiProvider().name !== "demo" &&
        process.env.CURRICULUM_V3_ENABLED !== "false"
      ) {
        const job = await createGenerationJob(db, user.id, "curriculum", {
          ...config,
          intakeId: intake.id,
        });
        return respond({ generationJob: job.id }, 202);
      }
      let planned;
      try {
        planned = await planCourse(config);
      } catch (e) {
        await db.tx((tx) =>
          tx.run("UPDATE course_intakes SET state='ready' WHERE id=?", [
            intake.id,
          ]),
        );
        throw e;
      }
      const id = randomUUID();
      try {
        await db.tx(async (tx) => {
          await insertCourse(
            tx,
            id,
            planned.course,
            user.id,
            planned.provider,
            config.goal,
          );
          await enroll(tx, user.id, id);
          await tx.run(
            "UPDATE course_intakes SET state='complete',course_id=? WHERE id=?",
            [id, intake.id],
          );
          await tx.run(
            "UPDATE profiles SET level=?,style=?,minutes=?,goal=?,deadline=? WHERE user_id=?",
            [
              config.level,
              config.style,
              config.minutes,
              config.goal,
              config.deadline || null,
              user.id,
            ],
          );
          await tx.run(
            "INSERT INTO analytics_events(id,user_id,event,data,created_at) VALUES(?,?,?,?,?)",
            [
              randomUUID(),
              user.id,
              "course_generated",
              JSON.stringify({ courseId: id, provider: planned.provider }),
              Date.now(),
            ],
          );
        });
      } catch (e) {
        await db.tx((tx) =>
          tx.run(
            "UPDATE course_intakes SET state='ready' WHERE id=? AND course_id IS NULL",
            [intake.id],
          ),
        );
        throw e;
      }
      return respond(await courseView(db, id, user.id), 201);
    }
    if (p[0] === "attempts") {
      const a = z
        .object({
          exerciseId: z.string().max(100),
          requestId: z.string().uuid(),
          answer: z.union([
            z.string().max(20000),
            z.number(),
            z.array(z.string().max(500)).max(20),
          ]),
          hints: z.number().int().min(0).max(10),
          latency: z.number().min(0).max(10000),
          readTime: z.number().min(0).max(10000),
          confidence: z.number().min(0).max(1),
        })
        .parse(input);
      return respond(await attempt(user.id, a));
    }
    if (p[0] === "complete") {
      const a = z
        .object({
          lessonId: z.string().max(100),
          duration: z.number().min(0).max(7200),
        })
        .parse(input);
      const lesson = await accessibleLesson(db, a.lessonId, user.id);
      await requireUnlocked(db, lesson, user.id);
      const passed = await db.get(
        "SELECT a.id FROM exercise_attempts a JOIN exercises e ON e.id=a.exercise_id WHERE a.user_id=? AND e.lesson_id=? AND a.score>=0.6 AND (e.phase IS NULL OR e.phase='control') AND (e.id NOT LIKE 'active-%' OR e.id LIKE 'active-transfer-%')",
        [user.id, lesson.id],
      );
      if (!passed)
        throw new HttpError(409, "Complete a practice check before moving on.");
      await db.tx(async (tx) => {
        await enroll(tx, user.id, lesson.course_id);
        const existing = await tx.get(
          "SELECT lesson_id FROM lesson_progress WHERE user_id=? AND lesson_id=?",
          [user.id, lesson.id],
        );
        if (!existing) {
          await tx.run(
            "INSERT INTO lesson_progress(user_id,lesson_id,completed_at) VALUES(?,?,?)",
            [user.id, lesson.id, Date.now()],
          );
          await serverEvent(tx, user.id, lesson, "activity_completed", {
            duration_seconds: Math.min(a.duration, 1800),
          });
          const profile = await tx.get(
            "SELECT timezone FROM profiles WHERE user_id=?",
            [user.id],
          );
          const fmt = new Intl.DateTimeFormat("en-CA", {
            timeZone: profile?.timezone || "Asia/Yakutsk",
          });
          const today = fmt.format(Date.now()),
            yesterday = fmt.format(Date.now() - 86400000);
          const u = await tx.get(
            "SELECT last_active,streak FROM users WHERE id=?",
            [user.id],
          );
          const streak =
            u?.last_active === today
              ? u.streak
              : u?.last_active === yesterday
                ? u.streak + 1
                : 1;
          await tx.run(
            "UPDATE users SET xp=xp+30,streak=?,last_active=? WHERE id=?",
            [streak, today, user.id],
          );
          await tx.run(
            "INSERT INTO learning_sessions(id,user_id,lesson_id,duration,created_at) VALUES(?,?,?,?,?)",
            [
              randomUUID(),
              user.id,
              lesson.id,
              Math.min(a.duration, 1800),
              Date.now(),
            ],
          );
          const count = await tx.get(
            "SELECT COUNT(*) AS n FROM lesson_progress WHERE user_id=?",
            [user.id],
          );
          const awards = await tx.all(
            "SELECT id FROM achievements WHERE threshold<=?",
            [count?.n],
          );
          for (const award of awards)
            await tx.run(
              "INSERT INTO user_achievements(user_id,achievement_id,earned_at) VALUES(?,?,?) ON CONFLICT(user_id,achievement_id) DO NOTHING",
              [user.id, award.id, Date.now()],
            );
        }
        await saveBoardCard(
          tx,
          user.id,
          lesson,
          existing
            ? (await tx.get(
                "SELECT completed_at FROM lesson_progress WHERE user_id=? AND lesson_id=?",
                [user.id, lesson.id],
              ))!.completed_at
            : Date.now(),
        );
      });
      return respond(await courseView(db, lesson.course_id, user.id));
    }
    if (p[0] === "practice") {
      const a = z
        .object({
          lessonId: z.string().max(100),
          selection: z.string().min(5).max(1500).optional(),
          mode: z.enum(["teach", "transfer"]).optional(),
        })
        .parse(input);
      const lesson = await accessibleLesson(db, a.lessonId, user.id);
      await requireUnlocked(db, lesson, user.id);
      if (a.mode)
        return respond(await activeExercise(db, user.id, lesson, a.mode));
      const original = await db.get(
        "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id",
        [lesson.id],
      );
      if (!original) throw new HttpError(404, "No exercise found.");
      const ex = parseExercise(original),
        id = randomUUID();
      let generated = ex;
      const num = 2 + Math.floor(Math.random() * 15),
        num2 = 2 + Math.floor(Math.random() * 12);
      if (lesson.course_id === "python" && lesson.position === 0)
        generated = {
          ...ex,
          kind: "number",
          prompt: `Что выведет print(${num} + ${num2})?`,
          options: [],
          answer: num + num2,
          hint: "Сначала выполните сложение чисел внутри скобок.",
          explanation: `${num} + ${num2} = ${num + num2}.`,
        };
      else if (lesson.course_id === "python" && lesson.position === 1)
        generated = {
          ...ex,
          kind: "number",
          prompt: `minutes = ${num}; minutes = minutes + ${num2}. Чему теперь равно minutes?`,
          options: [],
          answer: num + num2,
          hint: "Сначала вычисляется правая часть, затем сохраняется новое значение.",
          explanation: `Новое значение равно ${num + num2}.`,
        };
      else if (lesson.course_id === "algebra" && lesson.position === 3)
        generated = {
          ...ex,
          kind: "number",
          prompt: `Решите уравнение 2x + ${num} = ${num + num2 * 2}.`,
          options: [],
          answer: num2,
          hint: `Вычтите ${num} из обеих частей, затем разделите на 2.`,
          explanation: `2x = ${num2 * 2}, поэтому x = ${num2}.`,
        };
      else
        generated = {
          ...ex,
          kind: "explain",
          prompt: `Объясните тему «${lesson.title}» своими словами. Приведите свой пример и объясните, почему правило работает.`,
          options: [],
          answer: "concept transfer",
          rubric: [
            "Правило объяснено верно",
            "Есть конкретный пример",
            "Есть объяснение результата",
          ],
          hint: "Назовите правило, примените к своему примеру и объясните результат.",
          explanation: ex.explanation,
        };
      if (a.selection)
        generated = {
          ...ex,
          kind: "explain",
          prompt:
            "Объясните идею из фрагмента на новом примере: " + a.selection,
          options: [],
          answer: "concept transfer",
          rubric: ["Пример соответствует идее", "Объяснена причина результата"],
          hint: "Назовите идею, приведите свой пример и объясните, как получили результат.",
          explanation: a.selection,
        };
      await db.tx((tx) =>
        tx.run(
          "INSERT INTO exercises(id,lesson_id,kind,prompt,options,answer,hint,explanation,rubric,difficulty,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          [
            id,
            lesson.id,
            generated.kind,
            generated.prompt,
            JSON.stringify(generated.options),
            JSON.stringify(generated.answer),
            generated.hint,
            generated.explanation,
            JSON.stringify(generated.rubric),
            Math.min(0.95, ex.difficulty + 0.1),
            user.id,
          ],
        ),
      );
      return respond(
        publicExercise({
          ...generated,
          id,
          options: JSON.stringify(generated.options),
          answer: JSON.stringify(generated.answer),
          rubric: JSON.stringify(generated.rubric),
        }),
      );
    }
    if (p[0] === "assistant" || p[0] === "tutor")
      return respond(await assistantChat(db, user.id, input));
    if (p[0] === "personal-ui")
      return respond(await personalPost(db, user.id, input));
    if (p[0] === "device" && p[1] === "code") {
      z.object({}).strict().parse(input);
      return respond(await makeDeviceCode(db, user.id));
    }
    if (p[0] === "lab" || p[0] === "didapt") {
      if (
        process.env.ALLOW_DEMO_TOOLS !== "true" &&
        process.env.NODE_ENV === "production"
      )
        throw new HttpError(403, "Didapt demonstration tools are disabled.");
      const a = z
        .object({
          skillId: z.string().max(100),
          problem: z
            .enum(["misconception", "hints", "easy", "slow", "forgetting"])
            .default("misconception"),
          level: z
            .enum(["beginner", "intermediate", "advanced"])
            .default("beginner"),
          mistakes: z.string().max(1000).default(""),
        })
        .parse(input);
      const skill = await db.get("SELECT * FROM skills WHERE id=?", [
        a.skillId,
      ]);
      if (!skill) throw new HttpError(404, "Skill not found.");
      await accessibleCourse(db, skill.course_id, user.id);
      if (skill.user_id && skill.user_id !== user.id)
        throw new HttpError(404, "Skill not found.");
      let model = initialModel();
      for (let i = 0; i < 4; i++)
        model = updateModel(model, {
          correct: a.problem === "easy" || a.problem === "hints" ? 1 : 0,
          latency: a.problem === "slow" ? 100 : a.problem === "easy" ? 6 : 25,
          readTime: a.problem === "slow" ? 300 : 70,
          hints: a.problem === "hints" ? 3 : 0,
          attempts: i + 1,
          confidence: 0.4,
          difficulty: a.level === "advanced" ? 0.9 : 0.5,
          errorType: "conceptual",
          timestamp: Date.now(),
        });
      if (a.problem === "forgetting") {
        model.lastReview = Date.now() - 10 * 86400000;
        model.recent = model.recent.slice(-1);
      }
      const decision = decide(model, []);
      if (a.mistakes)
        decision.rationale +=
          " Reported pattern: " + a.mistakes.slice(0, 160) + ".";
      decision.rationale +=
        " Demonstration signals are simulated; they do not update your mastery.";
      const result = await db.tx((tx) =>
        createIntervention(tx, user.id, skill, decision, model, "simulated"),
      );
      return respond({ ...result, learner: model, inputSummary: a });
    }
    if (p[0] === "components" && p[1]) {
      const c = await db.get(
        "SELECT * FROM generated_learning_components WHERE id=? AND user_id=?",
        [p[1], user.id],
      );
      if (!c) throw new HttpError(404, "Component not found.");
      if (p[2] === "repair")
        return respond(await repairComponent(db, user.id, c));
      if (p[2] === "render-status") {
        const a = z.object({ status: z.enum(["ready", "error"]) }).parse(input);
        const v = json(c.validation);
        v.browserRender = a.status;
        await db.tx((tx) =>
          tx.run(
            "UPDATE generated_learning_components SET validation=? WHERE id=?",
            [JSON.stringify(v), c.id],
          ),
        );
        return respond({ ok: true });
      }
      if (p[2] === "revise") {
        const a = z
          .object({
            type: z.enum([
              "Quiz",
              "Flashcards",
              "MatchingGame",
              "OrderingGame",
              "Timeline",
              "Diagram",
              "Graph",
              "CoordinatePlane",
              "VectorPlayground",
              "CodeEditor",
              "CodeExecutionResult",
              "DragDrop",
              "InteractiveTable",
              "SimulationControls",
              "MemoryGame",
              "FillBlank",
              "ConceptCards",
              "StepVisualizer",
              "Comparison",
              "FormulaPlayground",
            ]),
          })
          .parse(input);
        let config = validateComponent({
          ...json(c.config),
          type: a.type,
          instructions: instructionsFor(a.type),
        });
        const numeric = await db.get(
          "SELECT e.* FROM didapt_interventions d JOIN lessons l ON l.skill_id=d.skill_id JOIN exercises e ON e.lesson_id=l.id WHERE d.id=? AND e.kind='number' AND (e.user_id IS NULL OR e.user_id=?) ORDER BY CASE WHEN e.user_id IS NULL THEN 0 ELSE 1 END,e.id LIMIT 1",
          [c.intervention_id, user.id],
        );
        config = bindNumericCheck(
          config,
          numeric ? parseExercise(numeric) : undefined,
        );
        const id = randomUUID();
        await db.tx(async (tx) => {
          const last = await tx.get(
            "SELECT MAX(version) AS v FROM generated_learning_components WHERE intervention_id=?",
            [c.intervention_id],
          );
          await tx.run(
            "UPDATE generated_learning_components SET active=0 WHERE intervention_id=?",
            [c.intervention_id],
          );
          await tx.run(
            "INSERT INTO generated_learning_components(id,user_id,intervention_id,version,config,validation,created_at) VALUES(?,?,?,?,?,?,?)",
            [
              id,
              user.id,
              c.intervention_id,
              Number(last?.v || 0) + 1,
              JSON.stringify(config),
              JSON.stringify({
                static: "passed",
                security: "passed",
                render: "awaiting browser handshake",
                didaptReview: "reused validated primitive",
              }),
              Date.now(),
            ],
          );
        });
        return respond({ id, config });
      }
      if (p[2] === "rollback") {
        await db.tx(async (tx) => {
          await tx.run(
            "UPDATE generated_learning_components SET active=0 WHERE intervention_id=?",
            [c.intervention_id],
          );
          await tx.run(
            "UPDATE generated_learning_components SET active=1 WHERE id=?",
            [c.id],
          );
        });
        return respond({ id: c.id, config: json(c.config) });
      }
    }
    if (p[0] === "assessment" && p[1])
      return respond(await saveAssessment(db, user.id, p[1], input));
    if (p[0] === "profile") {
      const a = z
        .object({
          name: z.string().min(2).max(70),
          style: z.enum(["visual", "practical", "reading"]),
          minutes: z.number().int().min(5).max(180),
          timezone: z.string().max(80),
        })
        .parse(input);
      try {
        new Intl.DateTimeFormat("en", { timeZone: a.timezone });
      } catch {
        throw new HttpError(
          400,
          "Please use a valid timezone, such as Asia/Yakutsk.",
        );
      }
      await db.tx(async (tx) => {
        await tx.run("UPDATE users SET name=? WHERE id=?", [a.name, user.id]);
        await tx.run(
          "UPDATE profiles SET style=?,minutes=?,timezone=? WHERE user_id=?",
          [a.style, a.minutes, a.timezone, user.id],
        );
      });
      return respond({ ok: true });
    }
    throw new HttpError(404, "Endpoint not found.");
  } catch (e) {
    return failure(e);
  }
}

async function limitedJSON(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return {};
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > 524288) {
      await reader.cancel();
      throw new HttpError(413, "Запрос слишком большой.");
    }
    chunks.push(next.value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Некорректный JSON запроса.");
  }
}
export async function GET(request: Request, context: Context) {
  return withOperation({}, () =>
    withDatabaseRequest(() => getRoute(request, context)),
  );
}
export async function POST(request: Request, context: Context) {
  return withOperation({}, () =>
    withDatabaseRequest(() => postRoute(request, context)),
  );
}
