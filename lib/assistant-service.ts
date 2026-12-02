import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import type { Row } from "./types";
import { json } from "./db";
import {
  DidaptEngine,
  assistantActions,
  platformFacts,
  assistantInputHash,
} from "./didapt-engine";
import { HttpError } from "./auth";
import { accessibleCourse } from "./service";
import { aiWithFallback } from "./ai";
import { artifactsView } from "./artifact-api";
export async function assistantHistory(
  db: DB,
  userId: string,
  courseId?: string,
) {
  if (courseId) await accessibleCourse(db, courseId, userId);
  const saved = await db.all(
    "SELECT id,role,content,actions,created_at FROM assistant_messages WHERE user_id=? AND scope=? ORDER BY created_at DESC LIMIT 50",
    [userId, courseId || "workspace"],
  );
  const legacy = courseId
    ? await db.all(
        "SELECT m.id,m.role,m.content,m.created_at FROM messages m JOIN chats c ON c.id=m.chat_id WHERE c.user_id=? AND c.course_id=? ORDER BY m.created_at DESC LIMIT 50",
        [userId, courseId],
      )
    : [];
  const messages = saved.map((m): Row => ({
    ...m,
    actions: json(m.actions, []),
  }));
  if (messages.some((m) => m.actions.some((a: Row) => a.artifact))) {
    const current = new Map(
      (await artifactsView(db, userId)).map((a) => [a.id, a]),
    );
    for (const message of messages)
      message.actions = message.actions.map((a: Row) =>
        a.artifact
          ? {
              ...a,
              artifact: current.get(a.artifact.id) || {
                ...a.artifact,
                status: "unavailable",
              },
            }
          : a,
      );
  }
  return [
    ...legacy.map((m): Row => ({ ...m, actions: [], legacy: true })),
    ...messages,
  ]
    .sort((a, b) => a.created_at - b.created_at)
    .slice(-50);
}
export async function assistantChat(db: DB, userId: string, input: unknown) {
  const a = z
    .object({
      message: z.string().trim().min(1).max(4000),
      requestId: z.string().uuid().optional(),
      courseId: z.string().max(100).optional(),
      lessonId: z.string().max(100).optional(),
    })
    .strict()
    .parse(input);
  const context = await DidaptEngine.context(
    db,
    userId,
    a.courseId,
    a.lessonId,
  );
  const requestId = a.requestId || randomUUID();
  const recentHistory = await assistantHistory(db, userId, a.courseId);
  let reply = await assistantActions(db, userId, {
    ...a,
    requestId,
    history: recentHistory,
  });
  if (!reply) {
    if (
      /(что|как|умеешь|возможност).*(didapt|didapt|дидапт|нейропрофил|платформ|умеешь)/i.test(
        a.message,
      )
    )
      reply = {
        id: randomUUID(),
        role: "assistant",
        content:
          "Я могу объяснить тему с учётом переписки и выполнить действия через DidApt. В открытом уроке напишите «Покажи схему»: появятся блоки со связями и пояснениями. Или попросите «Создай мини-игру по теме урока» — подготовлю личный интерактивный компонент с собственной логикой, предпросмотром и отдельным контрольным заданием. Его можно добавить в урок или выключить. Схемы и игры сохраняются в аккаунте. Также можно изменить тему, размер текста и навигацию, показать ошибки или начать новый курс через диагностику. Автоматические предложения по результатам практики включаются отдельно в «Прогрессе». Версии личного дизайна доступны в центре DidApt.",
        provider: "platform-registry",
        actions: [],
        created_at: Date.now(),
      };
    else if (
      /измени|поменяй|настрой|перенеси|создай|сгенерируй|добавь|убери|увеличь|сделай/i.test(
        a.message,
      )
    )
      reply = {
        id: randomUUID(),
        role: "assistant",
        content:
          "Не удалось подобрать инструмент для этого действия. Я могу показать схему текущего урока, изменить тему, палитру, текст и навигацию, подготовить виджет прогресса, открыть диагностику нового курса или создать персональный тренажёр. Уточните, какой результат хотите получить.",
        provider: "platform-registry",
        actions: [],
        created_at: Date.now(),
      };
    else {
      const history = recentHistory;
      const result = await aiWithFallback("tutor", {
        message: a.message,
        platform: platformFacts,
        didapt: {
          ui: context.ui.config,
          skills: context.profile.skills,
          preferences: context.profile.preferences,
          adaptations: context.profile.adaptations.map((v: any) => ({
            title: v.title,
            status: v.status,
            reason: v.rationale,
          })),
        },
        course: context.course || {
          title: "SkillMap",
          goal: "Выбор учебной цели",
        },
        lesson: context.lesson,
        weak: context.profile.skills.filter(
          (s: any) => s.mastery_score < 0.5 && s.observations >= 2,
        ),
        history: history
          .slice(-12)
          .map((m) => ({ role: m.role, content: m.content })),
        constraints:
          "No tools executed in this reply. Never claim any site change, course creation or exercise creation. Explain how to request a supported action if needed.",
      });
      reply = {
        id: randomUUID(),
        role: "assistant",
        content: result.content,
        provider: result.provider,
        actions: [],
        created_at: Date.now(),
      };
    }
  }
  await db.tx(async (tx) => {
    const operation = await tx.get(
      "SELECT * FROM assistant_operations WHERE request_id=?",
      [requestId],
    );
    if (operation) {
      if (
        operation.user_id !== userId ||
        operation.input_hash !== assistantInputHash({ ...a, requestId })
      )
        throw new HttpError(409, "ID сообщения уже использован.");
      reply = json(operation.result);
      if (reply.pending) throw new HttpError(409, "Сообщение ещё выполняется.");
    } else
      await tx.run(
        "INSERT INTO assistant_operations(request_id,user_id,input_hash,result,created_at) VALUES(?,?,?,?,?)",
        [
          requestId,
          userId,
          assistantInputHash({ ...a, requestId }),
          JSON.stringify(reply),
          Date.now(),
        ],
      );
    if (
      await tx.get(
        "SELECT id FROM assistant_messages WHERE id=? AND user_id=?",
        [reply.id, userId],
      )
    )
      return;
    for (const m of [
      {
        id: randomUUID(),
        role: "user",
        content: a.message,
        actions: [],
        created_at: reply.created_at - 1,
      },
      reply,
    ])
      await tx.run(
        "INSERT INTO assistant_messages(id,user_id,scope,role,content,actions,created_at) VALUES(?,?,?,?,?,?,?)",
        [
          m.id,
          userId,
          a.courseId || "workspace",
          m.role,
          m.content,
          JSON.stringify(m.actions || []),
          m.created_at,
        ],
      );
  });
  return reply;
}
