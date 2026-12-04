import { createLearningDiagram } from "./learning-diagram";
import { editLesson, lessonEdition } from "./lesson-edition";
import { generateInteractive } from "./interactive-generator";
import { formats } from "./didapt-spec";
import { changeLearningPath, pathLabels } from "./learning-path";
import { featureAllowed, activeParticipant } from "./experiment-policy";
import { knowledgeGraph } from "./knowledge-engine";
import { recordTrace } from "./system-traces";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import type { Row } from "./types";
import { HttpError } from "./auth";
import {
  courseView,
  accessibleLesson,
  requireUnlocked,
  parseExercise,
  publicExercise,
} from "./service";
import { didaptOverview } from "./didapt-api";
import {
  personalUI,
  changeUI,
  rollbackUI,
  uiPatchSchema,
  defaultUI,
} from "./personal-ui";
import { initialModel } from "./didapt";
import {
  proposeAdaptation,
  prepareAdaptation,
  createAdaptiveExercises,
} from "./didapt-runtime";
import { equationOf } from "./didapt-spec";
import { aiWithFallback, aiProvider } from "./ai";
import { createPersonalComponent, redesignPersonalInterface, personalComponents, configurePersonalComponent } from "./personal-components";
export const toolNames = [
  "get_user_learning_profile",
  "get_learning_profile",
  "get_current_course",
  "get_knowledge_graph",
  "analyze_learning_errors",
  "create_curriculum",
  "update_learning_path",
  "rollback_learning_path",
  "generate_simulation",
  "get_current_lesson",
  "create_learning_path",
  "generate_exercise",
  "generate_minigame",
  "adapt_lesson",
  "create_diagram",
  "update_theme",
  "update_layout",
  "create_ui_component",
  "create_personal_component",
  "configure_personal_component",
  "redesign_interface",
  "apply_personal_patch",
  "rollback_personal_patch",
  "get_adaptation_history",
] as const;
export const operationSchema = z
  .object({
    tool: z.enum(toolNames),
    patch: uiPatchSchema.optional(),
    goal: z.string().min(3).max(500).optional(),
    format: z.enum(formats).optional(),
    title: z.string().max(100).optional(),
  })
  .strict();
export const planSchema = z
  .object({ operations: z.array(operationSchema).max(4) })
  .strict();
const wirePatchSchema = z
  .object({
    theme: z.enum(["light", "dark"]).nullable(),
    palette: z.enum(["forest", "ocean", "violet"]).nullable(),
    font: z.enum(["normal", "large", "xlarge"]).nullable(),
    navigation: z.enum(["left", "top"]).nullable(),
    focus: z.boolean().nullable(),
    density: z.enum(["comfortable", "minimal"]).nullable(),
    interactivePreferred: z.boolean().nullable(),
  })
  .strict();
export const assistantPlanSchema = z
  .object({
    operations: z
      .array(
        z
          .object({
            tool: z.enum(toolNames),
            patch: wirePatchSchema.nullable(),
            goal: z.string().min(3).max(500).nullable(),
            format: z.enum(formats).nullable(),
            title: z.string().max(100).nullable(),
          })
          .strict(),
      )
      .max(4),
  })
  .strict();
export function normalizedAssistantPlan(
  raw: z.infer<typeof assistantPlanSchema>,
) {
  return planSchema.parse({
    operations: raw.operations.map((op) =>
      Object.fromEntries(
        Object.entries({
          ...op,
          patch: op.patch
            ? Object.fromEntries(
                Object.entries(op.patch).filter(([, v]) => v !== null),
              )
            : null,
        }).filter(([, v]) => v !== null),
      ),
    ),
  });
}
export const assistantInputHash = (input: Row) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(input).filter(([key]) => key !== "history"),
        ),
      ),
    )
    .digest("hex");
export const platformFacts = {
  name: "SkillMap AI",
  engine:
    "DidApt: учебный профиль, проверенные попытки, предложения адаптации, утверждённые источники, проверяемые React-тренажёры",
  ui: "DidApt создаёт персональное оформление всего сайта, включая Liquid Glass, цвета, типографику, геометрию и адаптивные CSS. Добавляет рабочие инструменты в левую/правую панель, под контент или на главную: редактор TypeScript с настоящей проверкой типов и изолированным запуском, а также генерируемые блоки с собственной логикой. Наставник передаёт запрос; исполнение и сохранение выполняет DidApt только для владельца. Есть версии, скрытие и отмена.",
  lessonEdits: "DidApt переписывает и сохраняет личное объяснение урока: меняет порядок разбора, упрощает теорию и добавляет примеры. Этот текст появляется на шаге «Разберитесь». Тренажёры и проверка ответов работают отдельно.",
  capabilities: toolNames,
  limits: [
    "Новый курс требует уточнения цели, диагностики и подтверждения программы.",
    "Публичное исполнение произвольного JavaScript в главной странице запрещено.",
    "Адаптация требует включённой персонализации и утверждённого источника.",
    "Нейропрофиль не медицинская характеристика; BKT — настраиваемая модель с неопределённостью.",
    "Нельзя утверждать, что действие выполнено, без успешного результата инструмента.",
  ],
};
export const DidaptEngine = {
  async context(db: DB, userId: string, courseId?: string, lessonId?: string) {
    const course = courseId ? await courseView(db, courseId, userId) : null;
    const lesson = lessonId
      ? await accessibleLesson(db, lessonId, userId)
      : course?.lessons.find((l: Row) => !l.completed) || null;
    if (lesson && course && lesson.course_id !== course.id)
      throw new HttpError(400, "Урок не относится к выбранному курсу.");
    const profile = await didaptOverview(db, userId);
    const edition = lesson?.content?.trim() ? await lessonEdition(db, userId, lesson) : null;
    return {
      platform: platformFacts,
      ui: await personalUI(db, userId),
      components: await personalComponents(db,userId,courseId),
      course: course
        ? {
            id: course.id,
            title: course.title,
            goal: course.goal,
            progress: course.progress,
            skills: course.skills.map((s: Row) => ({
              id: s.id,
              title: s.title,
              status: s.status,
              mastery: s.mastery,
              dependencies: s.dependencies,
            })),
          }
        : null,
      lesson: lesson
        ? {
            id: lesson.id,
            title: lesson.title,
            skill_id: lesson.skill_id,
            course_id: lesson.course_id,
            content: (edition?.body || lesson.content).slice(0, 6000),
          }
        : null,
      profile: {
        preferences: profile.preferences,
        skills: profile.skills,
        adaptations: profile.adaptations.slice(0, 8),
      },
    };
  },
  async execute(
    db: DB,
    userId: string,
    operation: unknown,
    context: {
      courseId?: string;
      lessonId?: string;
      request: string;
      history?: Row[];
    },
  ) {
    const op = operationSchema.parse(operation);
    const needed =
      op.tool.includes("patch") ||
      ["update_theme", "update_layout", "create_ui_component", "create_personal_component", "configure_personal_component", "redesign_interface"].includes(op.tool)
        ? "dynamicUI"
        : op.tool === "generate_minigame" || op.tool === "generate_simulation"
          ? "generatedMinigames"
          : ["generate_exercise", "create_diagram", "adapt_lesson"].includes(op.tool)
            ? "adaptiveTasks"
            : null;
    if (needed && !(await featureAllowed(db, userId, needed)))
      throw new HttpError(403, "Инструмент отключён протоколом группы.");
    if (
      [
        "create_curriculum",
        "update_learning_path",
        "rollback_learning_path",
        "create_learning_path",
      ].includes(op.tool) &&
      (await activeParticipant(db, userId))
    )
      throw new HttpError(403, "Программа эксперимента зафиксирована.");
    await recordTrace(
      db,
      "AI Assistant",
      op.tool,
      "started",
      { authorized: true },
      { started: true },
      0,
    );
    if(op.tool==="redesign_interface") {
      const state=await redesignPersonalInterface(db,userId,op.goal||context.request);
      return {tool:op.tool,status:"applied",ui:state,summary:`DidApt применил оформление «${state.config.design?.name}» ко всему вашему интерфейсу. Оно сохранено только в вашем аккаунте; предыдущую версию можно вернуть.`};
    }
    if(op.tool==="configure_personal_component") {
      const component=await configurePersonalComponent(db,userId,context.request,{courseId:context.courseId,title:op.title});
      return {tool:op.tool,status:"applied",component,summary:`DidApt ${component.active?"обновил размещение и настройки":"скрыл"} «${component.title}». Сохранённые данные инструмента остаются в вашем аккаунте.`};
    }
    if(op.tool==="create_personal_component" || (op.tool==="create_ui_component"&&!/график|прогресс/i.test(context.request))) {
      const component=await createPersonalComponent(db,userId,context.request,{courseId:context.courseId,lessonId:context.lessonId,title:op.title});
      return {tool:op.tool,status:"applied",component,summary:`DidApt ${component.canRollback?"обновил":"добавил"} «${component.title}» ${component.placement==="left"?"слева от контента":component.placement==="right"?"справа от контента":component.placement==="dashboard"?"на главной странице":"под основным контентом"}. Инструмент и его данные сохраняются только в вашем аккаунте.`};
    }
    if (
      ["update_theme", "update_layout", "apply_personal_patch"].includes(
        op.tool,
      )
    ) {
      if (!op.patch || !Object.keys(op.patch).length)
        throw new HttpError(400, "Не указано изменение интерфейса.");
      const state = await changeUI(db, userId, op.patch, context.request, {
        preview: !!op.patch.widgets,
      });
      return {
        tool: op.tool,
        status: state.status,
        ui: state,
        summary:
          state.status === "preview"
            ? "Подготовлен предварительный просмотр. Примените его после проверки."
            : "Личные настройки интерфейса сохранены и применены.",
      };
    }
    if (op.tool === "rollback_personal_patch")
      return {
        tool: op.tool,
        status: "applied",
        ui: await rollbackUI(db, userId, context.request),
        summary: "Восстановлен предыдущий персональный интерфейс.",
      };
    if (op.tool === "create_ui_component") {
      const current = await personalUI(db, userId);
      if (current.config.widgets.length >= 6)
        throw new HttpError(
          409,
          "На главной уже шесть виджетов. Удалите один в центре управления.",
        );
      const state = await changeUI(
        db,
        userId,
        {
          widgets: [
            ...current.config.widgets,
            {
              id: randomUUID(),
              type: "learning_tools",
              title: op.title || "Мои инструменты обучения",
              blocks: ["progress_chart", "review_queue", "goal_card"],
            },
          ],
        },
        context.request,
        { preview: true },
      );
      return {
        tool: op.tool,
        status: "preview",
        ui: state,
        summary:
          "Создан составной виджет из графика реальных ответов, цели и очереди повторения. Проверьте и примените предпросмотр.",
      };
    }
    if (
      op.tool === "update_learning_path" ||
      op.tool === "rollback_learning_path"
    ) {
      if (!context.courseId)
        throw new HttpError(409, "Откройте курс, который нужно изменить.");
      const path = await changeLearningPath(
        db,
        userId,
        context.courseId,
        op.goal || context.request,
        op.tool === "rollback_learning_path" ? "rollback" : "change",
      );
      return {
        tool: op.tool,
        status: "applied",
        path,
        url: "/course/" + context.courseId,
        summary: `Личный маршрут сохранён: ${pathLabels[path!.config.focus]}. Версия ${path!.version}. Порядок уроков учитывает зависимости; изменение можно отменить.`,
      };
    }
    if (["create_learning_path", "create_curriculum"].includes(op.tool))
      return {
        tool: op.tool,
        status: "staged",
        url: "/create?goal=" + encodeURIComponent(op.goal || context.request),
        summary:
          "Подготовлена цель новой программы. Следующий шаг — диагностика и подтверждение программы; курс ещё не создан.",
      };
    const state = await this.context(
      db,
      userId,
      context.courseId,
      context.lessonId,
    );
    if (op.tool === "create_diagram") {
      if (!state.lesson)
        throw new HttpError(409, "Откройте урок, для которого нужна схема.");
      const diagram = await createLearningDiagram(
        db,
        userId,
        state.lesson.id,
        op.goal || context.request,
        context.history,
      );
      return {
        tool: op.tool,
        status: "created",
        diagram,
        url: `/course/${state.lesson.course_id}?lesson=${state.lesson.id}#didapt-diagrams`,
        summary:
          "Схема готова. Нажмите на блоки, чтобы раскрыть пояснения. Она сохранена в чате и текущем уроке.",
      };
    }
    if (["generate_minigame", "generate_simulation"].includes(op.tool)) {
      if (!state.lesson)
        throw new HttpError(
          409,
          "Выберите курс и урок, чтобы создать учебное задание.",
        );
      const artifact = await generateInteractive(
        db,
        userId,
        state.lesson.id,
        op.goal || context.request,
        context.history,
      );
      return {
        tool: op.tool,
        status: "preview",
        artifact,
        url: `/course/${state.lesson.course_id}?lesson=${state.lesson.id}`,
        summary:
          "Создана личная интерактивная игра с собственными оформлением и логикой. Запустите предпросмотр и включите её в урок. После игры доступна отдельная проверка понимания.",
      };
    }
    if (["get_user_learning_profile", "get_learning_profile"].includes(op.tool))
      return {
        tool: op.tool,
        status: "read",
        data: state.profile,
        summary: `В профиле ${state.profile.skills.length} навыков. Для навыка с менее чем пятью наблюдениями оценка предварительная.`,
      };
    if (op.tool === "get_current_course")
      return {
        tool: op.tool,
        status: "read",
        data: state.course,
        summary: state.course
          ? "Открыта текущая программа курса."
          : "Курс пока не выбран.",
      };
    if (op.tool === "get_knowledge_graph") {
      if (!context.courseId) throw new HttpError(409, "Выберите курс.");
      return {
        tool: op.tool,
        status: "read",
        data: await knowledgeGraph(db, userId, context.courseId),
        summary: "Граф построен по программе и проверенным ответам.",
      };
    }
    if (op.tool === "analyze_learning_errors") {
      const rows = await db.all(
        "SELECT skill_id,signals FROM exercise_attempts WHERE user_id=? AND score<0.6 ORDER BY created_at DESC LIMIT 50",
        [userId],
      );
      return {
        tool: op.tool,
        status: "read",
        data: rows.map((r) => ({
          skillId: r.skill_id,
          errorType: json(r.signals).errorType,
        })),
        summary: "Показаны типы ошибок в последних проверенных попытках.",
      };
    }
    if (op.tool === "get_current_lesson")
      return {
        tool: op.tool,
        status: "read",
        data: state.lesson,
        summary: state.lesson
          ? `Текущий урок: ${state.lesson.title}.`
          : "Текущий урок пока не выбран.",
      };
    if (op.tool === "get_adaptation_history")
      return {
        tool: op.tool,
        status: "read",
        data: state.profile.adaptations,
        summary: `В последней выборке ${state.profile.adaptations.length} адаптаций. История и причины доступны в центре DidApt.`,
      };
    if (!state.lesson)
      throw new HttpError(
        409,
        "Выберите курс и урок, чтобы создать учебное задание.",
      );
    const lesson = await accessibleLesson(db, state.lesson.id, userId);
    await requireUnlocked(db, lesson, userId);
    if (op.tool === "adapt_lesson" && !op.format) {
      const edition = await editLesson(db, userId, lesson, context.request);
      return {
        tool: op.tool,
        status: "applied",
        lessonEdition: edition,
        url: "/course/" + lesson.course_id + "?lesson=" + encodeURIComponent(lesson.id) + "#lesson-explanation",
        summary: "DidApt сохранил изменённое объяснение в вашем уроке. Откройте шаг «Разберитесь», чтобы его прочитать.",
      };
    }
    const raw = await db.get(
      "SELECT * FROM exercises WHERE lesson_id=? AND user_id IS NULL AND phase IS NULL ORDER BY id LIMIT 1",
      [lesson.id],
    );
    if (!raw) throw new HttpError(404, "У урока нет проверяемого задания.");
    const ex = parseExercise(raw),
      model = json(
        (
          await db.get(
            "SELECT model FROM user_skills WHERE user_id=? AND skill_id=?",
            [userId, lesson.skill_id],
          )
        )?.model,
        initialModel(),
      );
    const format =
      op.format ||
      (equationOf(ex) ? "balance_equation_game" : "step_by_step_tutor");
    const ad = await db.tx((tx) =>
      proposeAdaptation(tx, userId, lesson, ex, model, "manual", format),
    );
    if (!ad)
      throw new HttpError(
        409,
        "Включите персонализацию в разделе «Прогресс» или выберите совместимый формат.",
      );
    const prepared = await prepareAdaptation(db, userId, ad.id);
    if (!prepared?.config)
      throw new HttpError(
        409,
        "Тренажёр не прошёл подготовку. Обычный урок доступен.",
      );
    return {
      tool: op.tool,
      status: "created",
      adaptation: prepared,
      url: `/course/${lesson.course_id}?lesson=${lesson.id}#didapt-adaptation`,
      summary: `Подготовлен личный тренажёр «${prepared.config.title}». Он сохранён в уроке; результат будет проверен сервером.`,
    };
  },
};
export function localIntent(
  message: string,
): z.infer<typeof planSchema> | null {
  const m = message
      .toLowerCase()
      .replace(/```[\s\S]*?```|«[^»]*»|"[^"\n]*"|^>.*$/gm, " "),
    patch: z.infer<typeof uiPatchSchema> = {};
  const diagramRequest =
    /схем|диаграм|mind.?map|майнд.?карт|наглядн/.test(m) &&
    !/^(что такое|как работает|зачем нужна|что означает)(?:\s|$)/u.test(
      m.trim(),
    );
  const didaptRequest =
    /(используй|задействуй|подключи|через|помощью|примени|сделай|покажи|хочу).*(дидапт|didapt)|(дидапт|didapt).*(объясни|покажи|сделай|помоги)/i.test(
      m,
    );
  const specificAction =
    /карточ|flashcard|викторин|квиз|quiz|тест|мини.?игр|тренаж|симуляц|сопостав|таймлайн|хронолог|пошаг|т[её]мн|светл|палитр|цвет|дизайн|интерфейс|навигац|шрифт|размер.*текст|увелич.*текст|меню|виджет|профил|истори|ошиб|граф.*знани|курс|маршрут|программ/.test(
      m,
    );
  if (
    /не (рисуй|делай|создавай|используй)|без схем|без дидапт/.test(m) &&
    /схем|дидапт|didapt/.test(m)
  )
    return { operations: [] };
  const directAction = /созда(?:й|ть)|сдела(?:й|ть)|добав(?:ь|ить)|измени|поменяй|настрой|перенеси|переделай|обнови|исправь|поставь|закинь|хочу|нужен|нужна|сгенерируй|redesign|add|create/i.test(m);
  const personalTool = /плейграунд|playground|редактор.{0,30}(?:код|typescript|javascript)|(?:боков|личн|персональн|ui[ -])[^.!?]{0,60}(?:компонент|виджет|инструмент)|виджет|компонент|таймер|калькулятор|чек.?лист|список дел|ежедневник|блокнот|таблиц.*план/i.test(m);
  const redesign = /liquid.?glass|ликвид|стеклян|полностью.*(?:дизайн|оформлен|интерфейс)|(?:дизайн|оформлен).*полностью|неон|брутал|стиль.*(?:сайт|интерфейс)|(?:измени|переделай|поменяй|обнови).*(?:дизайн|оформлен)/i.test(m);
  if(/убери|убрать|скрой|скрыть|удали|удалить|выключи|отключи|перенеси|перемести|верни|восстанови|откати/.test(m) && /компонент|инструмент|виджет|playground|плейграунд|редактор|блокнот|заметк|планировщик/.test(m))return{operations:[{tool:"configure_personal_component",goal:message.slice(0,500)}]};
  if(directAction && (personalTool || redesign)) {
    const operations: z.infer<typeof planSchema>["operations"] = [];
    if(redesign)operations.push({tool:"redesign_interface",goal:message.slice(0,500)});
    if(personalTool&&!/создай мини.?игру|добавь мини.?игру/.test(m))operations.push({tool:"create_personal_component",goal:message.slice(0,500)});
    if(operations.length)return {operations};
  }
  if (
    /создай|сделай|добавь|сгенерируй|хочу|давай|построй/.test(m) &&
    /мини.?игр|тренаж[её]р|симуляци/.test(m)
  )
    return {
      operations: [{ tool: "generate_minigame", goal: message.slice(0, 500) }],
    };
  const lessonContent = /урок|теори|(?:текст|разбор|объяснени)[^.!?]{0,40}(?:тем[уыое]|этот|текущ)/.test(m);
  const editContent =
    /(?:^|[\s,:;])(?:измени|поменяй|перепиши|переделай|переработай|перестрой|обнови|сократи|упрости|адаптируй|дополни|переформулируй|сделай)(?=$|[\s,.:;!?])/.test(m) ||
    /добавь [^.!?]{0,28}пример/.test(m) ||
    /(?:можешь|можно|надо|хочу|прошу|нужно|чтобы|попробуй)[^.!?]{0,40}(?:изменить|переписать|переделать|сократить|упростить|переработать|адаптировать)/.test(m);
  if (lessonContent && editContent &&
      !/^(?:почему|зачем|когда|где|что значит|как можно|как изменить)(?:\s|$)/u.test(m.trim()) &&
      !/не (?:измени|переделывай|переписывай|меняй)|сделай.*(?:карточк|викторин|квиз|тест|схем|диаграм)/.test(m)) {
    return { operations: [{ tool: "adapt_lesson", goal: message.slice(0, 500) }] };
  }
  if (diagramRequest || (didaptRequest && !specificAction))
    return {
      operations: [{ tool: "create_diagram", goal: message.slice(0, 500) }],
    };
  if (/покажи.*граф.*знани/.test(m))
    return { operations: [{ tool: "get_knowledge_graph" }] };
  if (/разбер.*ошиб|анализ.*ошиб/.test(m))
    return { operations: [{ tool: "analyze_learning_errors" }] };
  if (/покажи.*профил|мой нейропрофил/.test(m))
    return { operations: [{ tool: "get_user_learning_profile" }] };
  if (/покажи.*истори.*адаптац/.test(m))
    return { operations: [{ tool: "get_adaptation_history" }] };
  if (
    /больше практик|больше задач|больше упражнен|перестрой|измени.*(?:курс|маршрут|программ)|сначала основ|коротки.*шаг/.test(
      m,
    )
  )
    return {
      operations: [
        { tool: "update_learning_path", goal: message.slice(0, 500) },
      ],
    };
  if (
    !/сделай|измени|поменяй|настрой|перенеси|создай|сгенерируй|добавь|убери|увеличь|включи|выключи|отключи|хочу|верни|отмени|откат/.test(
      m,
    )
  )
    return null;
  if (
    /верни|отмени|откат/.test(m) &&
    /дизайн|интерфейс|изменени|оформлен/.test(m)
  )
    return { operations: [{ tool: "rollback_personal_patch" }] };
  if (/верни|отмени|откат/.test(m) && /курс|маршрут|программ/.test(m))
    return { operations: [{ tool: "rollback_learning_path" }] };
  if (/темн|тёмн/.test(m)) patch.theme = "dark";
  else if (/светл/.test(m)) patch.theme = "light";
  if (/фиолет/.test(m)) patch.palette = "violet";
  else if (/син[иия]|голуб|океан/.test(m)) patch.palette = "ocean";
  else if (/зел[её]н/.test(m)) patch.palette = "forest";
  if (/навигац|меню/.test(m)) {
    if (/слева|левую|лево/.test(m)) patch.navigation = "left";
    else if (/сверху|верх|горизонталь/.test(m)) patch.navigation = "top";
  }
  if (/текст|шрифт/.test(m) && /увелич|крупн|больш/.test(m))
    patch.font = /сильн|очень|максим/.test(m) ? "xlarge" : "large";
  if (/минимал/.test(m)) patch.density = "minimal";
  if (/отвлека|сосредоточ/.test(m))
    patch.focus = !/верни|отключи|выключи/.test(m);
  if (/замени.*тест|интерактивн.*вместо/.test(m))
    patch.interactivePreferred = true;
  const operations: z.infer<typeof planSchema>["operations"] = [];
  if (Object.keys(patch).length)
    operations.push({ tool: "apply_personal_patch", patch });
  if (/добавь|покажи/.test(m) && /главн/.test(m) && /график|прогресс/.test(m))
    operations.push({
      tool: "create_ui_component",
      title: "Прогресс и следующий шаг",
    });
  if (
    /создай|сделай|добавь|сгенерируй/.test(m) &&
    /мини.?игр|тренаж[её]р|симуляци/.test(m)
  )
    operations.push({
      tool: "generate_minigame",
      format: /схем|симуляци/.test(m) ? "interactive_diagram" : undefined,
    });
  if (/создай|составь/.test(m) && /курс|программ.*обуч/.test(m))
    operations.push({
      tool: "create_learning_path",
      goal: message.slice(0, 500),
    });
  return operations.length ? { operations } : null;
}
export async function assistantActions(
  db: DB,
  userId: string,
  input: {
    message: string;
    requestId: string;
    courseId?: string;
    lessonId?: string;
    history?: Row[];
  },
) {
  const hash = assistantInputHash(input),
    existing = await db.get(
      "SELECT * FROM assistant_operations WHERE request_id=?",
      [input.requestId],
    );
  if (existing) {
    if (existing.user_id !== userId || existing.input_hash !== hash)
      throw new HttpError(409, "ID сообщения уже использован.");
    const result = json(existing.result);
    if (result.pending)
      throw new HttpError(
        409,
        "Это сообщение ещё выполняется. Дождитесь результата.",
      );
    return result;
  }
  let plan = localIntent(input.message);
  if (
    !plan &&
    /измени|изменить|передел|оформлен|дизайн|интерфейс|убери|убрать|сдел|созд|покаж|нуж|хоч|помог|использ|адапт|добав|убер|настро|верн|помен|перенес|сген|состав|постро|нагляд|визуал|дидапт|didapt|схем|тренаж|мини.?игр|playground|redesign|create|add/i.test(
      input.message,
    ) &&
    aiProvider().name !== "demo"
  ) {
    const state = await DidaptEngine.context(
      db,
      userId,
      input.courseId,
      input.lessonId,
    );
    const result = await aiWithFallback(
      "assistant",
      {
        message: input.message,
        platform: platformFacts,
        currentUI: state.ui.config,
        currentComponents: state.components.map(c=>({id:c.id,title:c.title,kind:c.kind,placement:c.placement})),
        lesson: state.lesson ? { title: state.lesson.title } : null,
        course: state.course,
        history: input.history?.slice(-8).map((m) => ({
          role: m.role,
          content: String(m.content).slice(0, 900),
        })),
        schema: z.toJSONSchema(assistantPlanSchema),
      },
      true,
      assistantPlanSchema,
    );
    plan = normalizedAssistantPlan(
      assistantPlanSchema.parse(JSON.parse(result.content)),
    );
  }
  if (!plan?.operations.length) return null;
  const reserved = await db.tx(async (tx) => {
    const current = await tx.get(
      "SELECT * FROM assistant_operations WHERE request_id=?",
      [input.requestId],
    );
    if (current) {
      if (current.user_id !== userId || current.input_hash !== hash)
        throw new HttpError(409, "ID сообщения уже использован.");
      return json(current.result);
    }
    await tx.run(
      "INSERT INTO assistant_operations(request_id,user_id,input_hash,result,created_at) VALUES(?,?,?,?,?)",
      [
        input.requestId,
        userId,
        hash,
        JSON.stringify({ pending: true }),
        Date.now(),
      ],
    );
    return null;
  });
  if (reserved) {
    if (reserved.pending)
      throw new HttpError(
        409,
        "Это сообщение ещё выполняется. Дождитесь результата.",
      );
    return reserved;
  }
  const results: Row[] = [];
  let generated = false;
  for (const operation of plan.operations) {
    try {
      if (
        ["generate_minigame", "generate_simulation", "create_diagram"].includes(
          operation.tool,
        )
      ) {
        if (generated)
          throw new HttpError(
            409,
            "Создаём один новый интерактивный материал за сообщение. Остальные схемы и игры запросите следующим сообщением.",
          );
        generated = true;
      }
      results.push(
        await DidaptEngine.execute(db, userId, operation, {
          ...input,
          request: input.message,
        }),
      );
    } catch (e) {
      results.push({
        tool: operation.tool,
        status: "failed",
        summary:
          e instanceof HttpError
            ? e.message
            : "Действие не выполнено. Попробуйте ещё раз; текущий сайт сохранён.",
      });
    }
  }
  const reply = {
    id: randomUUID(),
    role: "assistant",
    content: results.map((r) => r.summary).join("\n\n"),
    created_at: Date.now(),
    actions: results,
    provider: "didapt-tools",
  };
  await db.run(
    "UPDATE assistant_operations SET result=? WHERE request_id=? AND user_id=?",
    [JSON.stringify(reply), input.requestId, userId],
  );
  return reply;
}
