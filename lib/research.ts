import ExcelJS from "exceljs";
import { consistencyInspector } from "./learning-consistency";
import { json, type DB } from "./db";
import { HttpError } from "./auth";
import { requireResearcher } from "./experiment-policy";
import { researcherExperiment } from "./experiments";
export const mean = (values: number[]) =>
  values.length ? values.reduce((s, n) => s + n, 0) / values.length : null;
export function describe(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b),
    avg = mean(values),
    n = values.length;
  return {
    n,
    mean: avg,
    median: n
      ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.ceil((n - 1) / 2)]) / 2
      : null,
    sd:
      n > 1
        ? Math.sqrt(values.reduce((s, v) => s + (v - avg!) ** 2, 0) / (n - 1))
        : null,
    min: n ? sorted[0] : null,
    max: n ? sorted[n - 1] : null,
    distribution: [
      [-100, -0.00001],
      [0, 0],
      [0.00001, 25],
      [25.00001, 50],
      [50.00001, 100],
    ].map(([from, to]) => ({
      from,
      to,
      count: values.filter((v) => v >= from && v <= to).length,
    })),
  };
}
function criticalT(df: number) {
  const table: [[number, number], ...[number, number][]] = [
    [1, 12.706],
    [2, 4.303],
    [3, 3.182],
    [4, 2.776],
    [5, 2.571],
    [6, 2.447],
    [7, 2.365],
    [8, 2.306],
    [9, 2.262],
    [10, 2.228],
    [12, 2.179],
    [15, 2.131],
    [20, 2.086],
    [25, 2.06],
    [30, 2.042],
    [40, 2.021],
    [60, 2.0],
    [120, 1.98],
    [1000000, 1.96],
  ];
  let value = table[0][1];
  for (const [d, t] of table) if (df >= d) value = t;
  return value;
}
export function compareGains(control: number[], experimental: number[]) {
  const c = describe(control),
    e = describe(experimental),
    effect = c.mean !== null && e.mean !== null ? e.mean - c.mean : null;
  if (c.n < 5 || e.n < 5)
    return {
      effectPP: effect,
      ci95: null,
      hedgesG: null,
      method:
        "Недостаточно парных наблюдений: для интервала нужно минимум 5 в каждой группе.",
    };
  const vc = c.sd! ** 2,
    ve = e.sd! ** 2,
    se2 = vc / c.n + ve / e.n,
    df = se2
      ? se2 ** 2 / ((vc / c.n) ** 2 / (c.n - 1) + (ve / e.n) ** 2 / (e.n - 1))
      : null,
    margin = df ? criticalT(df) * Math.sqrt(se2) : null,
    pooled = Math.sqrt(((c.n - 1) * vc + (e.n - 1) * ve) / (c.n + e.n - 2));
  return {
    effectPP: effect,
    ci95: margin === null ? null : [effect! - margin, effect! + margin],
    hedgesG: pooled
      ? ((1 - 3 / (4 * (c.n + e.n) - 9)) * effect!) / pooled
      : null,
    method:
      "Разность средних приростов; приближённый 95% интервал Welch по таблице t; Hedges g по объединённому SD приростов. Требуются независимые наблюдения. При малой выборке интерпретировать осторожно.",
  };
}
export async function experimentAnalytics(db: DB, userId: string, id: string) {
  const experiment = await researcherExperiment(db, userId, id),
    participants = await db.all(
      "SELECT * FROM experiment_participants WHERE experiment_id=? ORDER BY alias",
      [id],
    );
  const assessments = await db.all(
    "SELECT a.* FROM experiment_assessments a JOIN experiment_participants p ON p.id=a.participant_id WHERE p.experiment_id=?",
    [id],
  );
  const surveys = await db.all(
    "SELECT s.* FROM experiment_surveys s JOIN experiment_participants p ON p.id=s.participant_id WHERE p.experiment_id=?",
    [id],
  );
  const events = await db.all(
    "SELECT e.* FROM learning_events e JOIN experiment_participants p ON p.id=e.participant_id WHERE p.experiment_id=? ORDER BY e.timestamp",
    [id],
  );
  const rows: {
    alias: string;
    group: string;
    stage: string;
    pre: number | null;
    post: number | null;
    gain: number | null;
    completed: boolean;
    missingPre: boolean;
    missingPost: boolean;
    withdrawn: boolean;
    newTasksSolved: number;
    repeatedErrors: number;
    hints: number;
    attempts: number;
    learningActiveSeconds: number;
    assessmentActiveSeconds: number;
    satisfaction: number | null;
    clarity: number | null;
    effort: number | null;
  }[] = [];
  for (const p of participants) {
    const pre = assessments.find(
        (a) => a.participant_id === p.id && a.phase === "pre" && a.submitted_at,
      ),
      post = assessments.find(
        (a) =>
          a.participant_id === p.id && a.phase === "post" && a.submitted_at,
      ),
      survey = surveys.find((s) => s.participant_id === p.id),
      ev = events.filter((e) => e.participant_id === p.id);
    const submitted = ev.filter((e) => e.event_type === "answer_submitted"),
      errors = new Map<string, number>();
    for (const e of submitted)
      if (e.verified_outcome < 0.6)
        errors.set(e.activity_id, (errors.get(e.activity_id) || 0) + 1);
    const postAnswers = post
        ? await db.all(
            "SELECT item_id,score FROM experiment_answers WHERE assessment_id=?",
            [post.id],
          )
        : [],
      transferItems = experiment.assessment.post
        .filter((i: any) => i.isTransfer)
        .map((i: any) => i.id);
    const durations = await db.all(
      "SELECT SUM(a.active_ms) AS ms FROM experiment_answers a JOIN experiment_assessments s ON s.id=a.assessment_id WHERE s.participant_id=?",
      [p.id],
    );
    rows.push({
      alias: p.alias,
      group: p.group_name,
      stage: p.stage,
      pre: pre?.score ?? null,
      post: post?.score ?? null,
      gain: pre && post ? post.score - pre.score : null,
      completed: p.stage === "completed",
      missingPre: !pre,
      missingPost: !post,
      withdrawn: p.stage === "withdrawn",
      newTasksSolved: postAnswers.filter(
        (a) => transferItems.includes(a.item_id) && a.score === 1,
      ).length,
      repeatedErrors: [...errors.values()].reduce(
        (s, n) => s + Math.max(0, n - 1),
        0,
      ),
      hints: ev.filter((e) => e.event_type === "hint_requested").length,
      attempts: submitted.length,
      learningActiveSeconds: submitted.reduce(
        (s, e) => s + (e.duration_seconds || 0),
        0,
      ),
      assessmentActiveSeconds: Number(durations[0]?.ms || 0) / 1000,
      satisfaction: survey?.satisfaction ?? null,
      clarity: survey?.clarity ?? null,
      effort: survey?.effort ?? null,
    });
  }
  const groups = Object.fromEntries(
    ["control", "experimental"].map((group) => {
      const r = rows.filter((p) => p.group === group),
        numbers = (key: keyof (typeof r)[number]) =>
          r
            .filter((p) => typeof p[key] === "number")
            .map((p) => p[key] as number);
      return [
        group,
        {
          n: r.length,
          completed: r.filter((p) => p.completed).length,
          paired: r.filter((p) => p.gain !== null).length,
          missingPre: r.filter((p) => p.missingPre).length,
          missingPost: r.filter((p) => p.missingPost).length,
          withdrawn: r.filter((p) => p.withdrawn).length,
          pre: describe(numbers("pre")),
          post: describe(numbers("post")),
          gain: describe(numbers("gain")),
          newTasksSolved: numbers("newTasksSolved").reduce((s, v) => s + v, 0),
          repeatedErrors: numbers("repeatedErrors").reduce((s, v) => s + v, 0),
          hints: numbers("hints").reduce((s, v) => s + v, 0),
          meanLearningActiveSeconds: mean(numbers("learningActiveSeconds")),
          meanAssessmentActiveSeconds: mean(numbers("assessmentActiveSeconds")),
          satisfaction: describe(numbers("satisfaction")),
        },
      ];
    }),
  );
  const gains = (group: string) =>
    rows
      .filter((p) => p.group === group && p.gain !== null)
      .map((p) => p.gain!);
  return {
    experiment: {
      id: experiment.id,
      title: experiment.title,
      status: experiment.status,
      configuration: experiment.configuration,
      protocol: experiment.protocol,
      createdAt: experiment.created_at,
    },
    rows,
    groups,
    comparison: compareGains(gains("control"), gains("experimental")),
    limitations: [
      "Это наблюдаемые результаты данной сессии, а не доказанная эффективность платформы.",
      "Прирост рассчитан по участникам с обоими тестами; пропуски и выбывшие показаны отдельно и не заменяются нулями.",
      "Положительная разность сама по себе не означает статистическую значимость.",
      "Эквивалентность форм требует проверки преподавателем. Самопроверка одной моделью не подтверждает фактическую точность.",
      "Без отложенного теста нельзя делать выводы о долговременном запоминании.",
      "Активное время и подсказки — ограниченная телеметрия внутри сайта; время не является мерой обучения.",
    ],
    generatedAt: new Date().toISOString(),
  };
}
const escapeXML = (s: unknown) =>
  String(s).replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export function researchChart(
  data: Awaited<ReturnType<typeof experimentAnalytics>>,
) {
  const bars = ["control", "experimental"]
    .map((g, i) => {
      const s = data.groups[g],
        value = s.gain.mean,
        x = 130 + i * 250,
        y = value === null ? 240 : 240 - Math.max(0, value) * 1.5,
        h = value === null ? 0 : Math.abs(value) * 1.5;
      return (
        '<g><rect x="' +
        x +
        '" y="' +
        y +
        '" width="100" height="' +
        h +
        '" rx="6" fill="' +
        (i ? "#635bdb" : "#7a879b") +
        '"/><text x="' +
        (x + 50) +
        '" y="' +
        (value !== null && value < 0 ? y + h + 22 : y - 12) +
        '" text-anchor="middle">' +
        (value === null ? "Нет парных данных" : value.toFixed(1) + " п.п.") +
        '</text><text x="' +
        (x + 50) +
        '" y="440" text-anchor="middle">' +
        (i ? "DidApt" : "Контроль") +
        " · n=" +
        s.paired +
        "</text></g>"
      );
    })
    .join("");
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="510" viewBox="0 0 720 510"><rect width="720" height="510" fill="#fafaff"/><g fill="#27283b" font-family="Arial,sans-serif" font-size="16"><text x="35" y="35" font-size="20">' +
    escapeXML(data.experiment.title) +
    '</text><text x="35" y="65">Средний прирост: итоговый тест − входной, п.п.</text><path d="M60 90V410M60 240H660" stroke="#c6c7d7" fill="none"/><text x="8" y="245">0</text>' +
    bars +
    '<text x="35" y="485" font-size="12">Показаны все парные результаты. Положительный эффект не доказывает значимость.</text></g></svg>'
  );
}
export function researchReport(
  data: Awaited<ReturnType<typeof experimentAnalytics>>,
) {
  const g = data.groups,
    show = (v: number | null) => (v === null ? "нет данных" : v.toFixed(2));
  return [
    "# " + data.experiment.title,
    "Дата экспорта: " + data.generatedAt,
    "## Протокол",
    data.experiment.protocol.hypothesis,
    "Набор: " + data.experiment.protocol.recruitment,
    "Распределение: сбалансированное случайное. Курс и параметры групп зафиксированы до подключения.",
    "Основной показатель: средний прирост (итоговый % − входной %) экспериментальной группы минус контрольная группа. Единица — процентный пункт.",
    "Включены все записанные участники; для прироста необходима пара тестов.",
    "## Результаты",
    ...["control", "experimental"].map((k) => {
      const s = g[k];
      return (
        (k === "control" ? "Контроль" : "DidApt") +
        ": n=" +
        s.n +
        ", завершили=" +
        s.completed +
        ", парные=" +
        s.paired +
        ", без входного=" +
        s.missingPre +
        ", без итогового=" +
        s.missingPost +
        ", выбыли=" +
        s.withdrawn +
        "; входной=" +
        show(s.pre.mean) +
        "%, итоговый=" +
        show(s.post.mean) +
        "%, прирост=" +
        show(s.gain.mean) +
        " п.п., медиана=" +
        show(s.gain.median) +
        ", SD=" +
        show(s.gain.sd) +
        "."
      );
    }),
    "Разность приростов: " + show(data.comparison.effectPP) + " п.п.",
    "95% интервал: " +
      (data.comparison.ci95?.map((v) => v.toFixed(2)).join(" … ") ||
        "не рассчитан") +
      ". Hedges g: " +
      show(data.comparison.hedgesG) +
      ".",
    data.comparison.method,
    "## Ограничения",
    ...data.limitations.map((s) => "- " + s),
    "## Зафиксированная конфигурация",
    JSON.stringify(data.experiment.configuration, null, 2),
  ].join("\n\n");
}
export async function exportResearch(
  data: Awaited<ReturnType<typeof experimentAnalytics>>,
  format: string,
) {
  if (format === "json")
    return {
      body: JSON.stringify(data, null, 2),
      type: "application/json",
      extension: "json",
    };
  if (format === "svg")
    return {
      body: researchChart(data),
      type: "image/svg+xml",
      extension: "svg",
    };
  if (format === "report")
    return {
      body: researchReport(data),
      type: "text/markdown; charset=utf-8",
      extension: "md",
    };
  const columns = [
    "alias",
    "group",
    "stage",
    "pre",
    "post",
    "gain",
    "completed",
    "missingPre",
    "missingPost",
    "withdrawn",
    "newTasksSolved",
    "repeatedErrors",
    "hints",
    "attempts",
    "learningActiveSeconds",
    "assessmentActiveSeconds",
    "satisfaction",
    "clarity",
    "effort",
  ] as const;
  if (format === "csv") {
    const cell = (value: unknown) => {
      let s = value == null ? "" : String(value);
      if (/^[=+@\-\t\r]/.test(s) && typeof value !== "number") s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    return {
      body:
        "\uFEFF" +
        [
          columns.join(","),
          ...data.rows.map((r) => columns.map((c) => cell(r[c])).join(",")),
        ].join("\r\n"),
      type: "text/csv; charset=utf-8",
      extension: "csv",
    };
  }
  if (format !== "xlsx")
    throw new HttpError(400, "Неизвестный формат экспорта.");
  const book = new ExcelJS.Workbook();
  book.creator = "SkillMap AI";
  const sheet = book.addWorksheet("Участники");
  sheet.columns = columns.map((key) => ({ header: key, key, width: 22 }));
  data.rows.forEach((r) => sheet.addRow(r));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = "A1:S1";
  const report = book.addWorksheet("Протокол и анализ");
  for (const line of researchReport(data).split("\n")) report.addRow([line]);
  report.getColumn(1).width = 110;
  report.eachRow((r) => {
    r.getCell(1).alignment = { wrapText: true, vertical: "top" };
  });
  return {
    body: Buffer.from(await book.xlsx.writeBuffer()),
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  };
}
export async function researchLab(
  db: DB,
  userId: string,
  filters: URLSearchParams,
) {
  await requireResearcher(db, userId);
  const experimentId = filters.get("experiment"),
    engineModule = filters.get("module"),
    trace = filters.get("trace"),
    since = Math.max(0, Number(filters.get("since")) || Date.now() - 86400000);
  if (experimentId) await researcherExperiment(db, userId, experimentId);
  // Only self and consented records from sessions owned by this researcher.
  const scope = experimentId
    ? "t.experiment_id=? AND EXISTS(SELECT 1 FROM experiments e WHERE e.id=t.experiment_id AND e.owner_id=?)"
    : "t.user_id=? AND t.experiment_id IS NULL";
  const params: any[] = experimentId ? [experimentId, userId] : [userId];
  let where = scope + " AND t.created_at>=?";
  params.push(since);
  if (engineModule) {
    where += " AND t.module=?";
    params.push(engineModule);
  }
  if (trace) {
    where += " AND t.trace_id=?";
    params.push(trace);
  }
  const events = await db.all(
    "SELECT t.id,t.trace_id,t.module,t.operation,t.status,t.input_summary,t.output_summary,t.duration_ms,t.created_at FROM system_traces t WHERE " +
      where +
      " ORDER BY t.created_at DESC LIMIT 200",
    params,
  );
  const metrics = await db.all(
    "SELECT m.role,m.status,m.input_tokens,m.output_tokens,m.duration_ms,m.cache_hit,m.error_code FROM ai_request_metrics m WHERE m.created_at>=? AND " +
      (experimentId
        ? "EXISTS(SELECT 1 FROM experiment_participants p WHERE p.experiment_id=? AND p.user_id=m.user_id AND m.created_at>=p.created_at)"
        : "m.user_id=?"),
    [since, experimentId || userId],
  );
  const jobs = await db.all(
    "SELECT id,kind,status,stage,attempts,error_code,created_at,updated_at FROM generation_jobs WHERE user_id=? ORDER BY updated_at DESC LIMIT 30",
    [userId],
  );
  const predictions = await db.get(
    "SELECT COUNT(*) AS n,AVG(squared_error) AS brier FROM learning_predictions WHERE user_id=? AND squared_error IS NOT NULL",
    [userId],
  );
  const profiles = experimentId
    ? await db.all(
        "SELECT p.alias,s.title,h.prior,h.probability,h.created_at FROM experiment_participants p JOIN bkt_history h ON h.user_id=p.user_id JOIN skills s ON s.id=h.skill_id JOIN experiments e ON e.id=p.experiment_id WHERE p.experiment_id=? AND s.course_id=e.course_id AND h.created_at>=p.created_at ORDER BY h.created_at DESC LIMIT 200",
        [experimentId],
      )
    : [];
  const alias = filters.get("participant");
  const subject =
    alias && experimentId
      ? await db.get(
          "SELECT p.user_id,p.created_at,e.course_id FROM experiment_participants p JOIN experiments e ON e.id=p.experiment_id WHERE p.experiment_id=? AND p.alias=?",
          [experimentId, alias],
        )
      : null;
  if (alias && !subject)
    throw new HttpError(404, "Участник не найден в выбранной сессии.");
  const inspectorUserId = subject?.user_id || userId;
  const versions = await db.all(
    "SELECT id,version,previous_id,scope,config,status,created_at FROM personal_ui_versions WHERE user_id=? AND created_at>=? ORDER BY version DESC LIMIT 20",
    [inspectorUserId, subject?.created_at || 0],
  );
  const artifacts = await db.all(
    "SELECT id,lesson_id,status,validation,version,previous_id,config,created_at FROM personal_artifacts WHERE user_id=? AND created_at>=? AND (?='' OR lesson_id IN (SELECT id FROM lessons WHERE course_id=?)) ORDER BY created_at DESC LIMIT 20",
    [
      inspectorUserId,
      subject?.created_at || 0,
      subject?.course_id || "",
      subject?.course_id || "",
    ],
  );
  return {
    profiles,
    consistency: await consistencyInspector(
      db,
      inspectorUserId,
      subject?.course_id || filters.get("course") || undefined,
    ),
    events: events.map((e) => ({
      ...e,
      input: json(e.input_summary),
      output: json(e.output_summary),
      input_summary: undefined,
      output_summary: undefined,
    })),
    modules: [...new Set(events.map((e) => e.module))],
    metrics: {
      requests: metrics.length,
      completed: metrics.filter((m) => m.status === "completed").length,
      failed: metrics.filter(
        (m) => m.status === "failed" || m.status === "abandoned",
      ).length,
      cacheHits: metrics.filter((m) => m.cache_hit === 1).length,
      inputTokens: metrics.some((m) => m.input_tokens !== null)
        ? metrics.reduce((s, m) => s + (m.input_tokens || 0), 0)
        : null,
      outputTokens: metrics.some((m) => m.output_tokens !== null)
        ? metrics.reduce((s, m) => s + (m.output_tokens || 0), 0)
        : null,
      meanDurationMs: mean(
        metrics
          .filter((m) => m.status === "completed" && !m.cache_hit)
          .map((m) => m.duration_ms),
      ),
      predictionCount: Number(predictions?.n || 0),
      brier: predictions?.brier ?? null,
    },
    jobs,
    versions: versions.map((v) => ({ ...v, config: json(v.config) })),
    artifacts: artifacts.map((a) => ({
      ...a,
      validation: json(a.validation),
      config: json(a.config),
    })),
  };
}
