import { z } from "zod";
import {
  diagnosticDraftSchema,
  diagnosticReviewSchema,
} from "./diagnostic-contract";
import {
  registrySchema,
  registryRepairSchema,
  consistencyReviewSchema,
  consistencyBundleSchema,
} from "./lce-contracts";
import { diagramDraftSchema, diagramReviewSchema } from "./diagram-quality";
import {
  interactiveSchema,
  interactiveReviewSchema,
} from "./interactive-contract";
import {designDraftSchema} from "./personal-design";
import {personalComponentDraftSchema,personalReviewSchema} from "./personal-component-contract";
import { primitiveNames } from "./types";
import { lessonEditionSchema, lessonEditionReviewSchema } from "./lesson-edition-contract";
type Schema = Record<string, any>;
const text = { type: "string" };
const number = { type: "number" };
const strings = { type: "array", items: text };
const object = (properties: Schema) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const topic = object({
  title: text,
  body: text,
  prompt: text,
  answer: { anyOf: [text, number, strings] },
  kind: {
    type: "string",
    enum: [
      "choice",
      "multi",
      "number",
      "text",
      "formula",
      "matching",
      "ordering",
      "dragdrop",
      "code",
      "open",
      "explain",
      "problem",
      "project",
    ],
  },
  options: strings,
  hint: text,
  explanation: text,
  rubric: strings,
});
const activeQuestion = object({
  question: text,
  options: strings,
  answerIndex: { type: "integer", minimum: 0, maximum: 3 },
  explanation: text,
});
export const codexOutputSchemas: Record<string, Schema> = {
  personal_lesson: z.toJSONSchema(lessonEditionSchema),
  personal_lesson_review: z.toJSONSchema(lessonEditionReviewSchema),
  personal_design: z.toJSONSchema(designDraftSchema),
  personal_component: z.toJSONSchema(personalComponentDraftSchema),
  personal_component_review: z.toJSONSchema(personalReviewSchema),
  diagnostic: z.toJSONSchema(diagnosticDraftSchema),
  diagnostic_review: z.toJSONSchema(diagnosticReviewSchema),
  concept_registry: z.toJSONSchema(registrySchema),
  concept_registry_repair: z.toJSONSchema(registryRepairSchema),
  consistency_review: z.toJSONSchema(consistencyReviewSchema),
  consistency_repair: z.toJSONSchema(consistencyBundleSchema),
  diagram: z.toJSONSchema(diagramDraftSchema),
  diagram_review: z.toJSONSchema(diagramReviewSchema),
  interactive: z.toJSONSchema(interactiveSchema),
  interactive_review: z.toJSONSchema(interactiveReviewSchema),
  artifact: object({
    title: text,
    html: text,
    css: text,
    javascript: text,
    x: { type: "number", minimum: -50, maximum: 50 },
    y: { type: "number", minimum: -50, maximum: 50 },
  }),
  assistant: object({
    operations: {
      type: "array",
      maxItems: 4,
      items: object({
        tool: {
          type: "string",
          enum: [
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
          ],
        },
        goal: { type: ["string", "null"] },
        format: {
          type: ["string", "null"],
          enum: [
            null,
            "balance_equation_game",
            "interactive_diagram",
            "drag_and_drop_matching",
            "timeline_sort",
            "step_by_step_tutor",
            "flashcards",
            "quiz",
          ],
        },
        title: { type: ["string", "null"] },
        patch: {
          anyOf: [
            { type: "null" },
            object({
              theme: {
                type: ["string", "null"],
                enum: [null, "light", "dark"],
              },
              palette: {
                type: ["string", "null"],
                enum: [null, "forest", "ocean", "violet"],
              },
              font: {
                type: ["string", "null"],
                enum: [null, "normal", "large", "xlarge"],
              },
              navigation: {
                type: ["string", "null"],
                enum: [null, "left", "top"],
              },
              focus: { type: ["boolean", "null"] },
              density: {
                type: ["string", "null"],
                enum: [null, "comfortable", "minimal"],
              },
              interactivePreferred: { type: ["boolean", "null"] },
            }),
          ],
        },
      }),
    },
  }),
  adaptation: object({
    title: text,
    instructions: text,
    items: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: object({ label: text, value: text }),
    },
    hints: { type: "array", minItems: 1, maxItems: 3, items: text },
  }),
  lesson: object({
    mission: text,
    outcome: text,
    cards: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: object({ title: text, text, example: text }),
    },
    steps: {
      type: "array",
      minItems: 2,
      maxItems: 5,
      items: object({ task: text, reveal: text }),
    },
    prediction: activeQuestion,
    mistake: activeQuestion,
    recall: activeQuestion,
    hints: { type: "array", minItems: 3, maxItems: 3, items: text },
    teachBack: object({ prompt: text, rubric: strings }),
    transfer: object({
      prompt: text,
      kind: { type: "string", enum: ["number", "choice"] },
      options: strings,
      answer: text,
      hint: text,
      explanation: text,
    }),
  }),
  planner: object({
    title: text,
    description: text,
    category: text,
    color: { type: "string", pattern: "^#[a-fA-F0-9]{6}$" },
    icon: { type: "string", enum: ["code", "game", "box", "math", "language"] },
    hours: { type: "integer", minimum: 1, maximum: 500 },
    topics: { type: "array", minItems: 5, maxItems: 18, items: topic },
  }),
  evaluator: object({
    score: { type: "number", minimum: 0, maximum: 1 },
    correctParts: text,
    mistakes: text,
    cause: text,
    nextStep: text,
    errorType: {
      type: "string",
      enum: ["conceptual", "procedural", "recall", "none"],
    },
  }),
  didapt: object({ problem: text, rationale: text }),
  code: object({
    type: { type: "string", enum: [...primitiveNames] },
    title: { type: "string", minLength: 1, maxLength: 120 },
    instructions: { type: "string", minLength: 1, maxLength: 1500 },
    items: {
      type: "array",
      minItems: 1,
      maxItems: 16,
      items: object({
        label: { type: "string", maxLength: 200 },
        value: { type: "string", maxLength: 700 },
      }),
    },
    parameters: object({
      x: { type: "number", minimum: -10, maximum: 10 },
      y: { type: "number", minimum: -10, maximum: 10 },
      speed: { type: "number", minimum: 0.1, maximum: 10 },
    }),
    question: { type: "string", maxLength: 500 },
    answer: { type: "string", maxLength: 300 },
  }),
  review: object({ approved: { type: "boolean" }, reason: text }),
  knowledge: object({ diagnosis: text }),
};
