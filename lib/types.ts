export type Row = Record<string, any>;
export type ExerciseKind =
  | "choice"
  | "multi"
  | "number"
  | "text"
  | "formula"
  | "matching"
  | "ordering"
  | "dragdrop"
  | "code"
  | "open"
  | "explain"
  | "problem"
  | "project";
export interface Exercise {
  id: string;
  lesson_id: string;
  kind: ExerciseKind;
  prompt: string;
  options: string[];
  answer: any;
  hint: string;
  explanation: string;
  rubric: string[];
  difficulty: number;
}
export interface Lesson {
  id: string;
  course_id: string;
  skill_id: string;
  title: string;
  content: string;
  minutes: number;
  position: number;
  exercises: Exercise[];
  completed?: boolean;
}
export interface Skill {
  id: string;
  course_id: string;
  title: string;
  description: string;
  position: number;
  importance: number;
  mastery: number;
  confidence: number;
  status:
    | "Locked"
    | "Available"
    | "Learning"
    | "Practice"
    | "Mastered"
    | "Needs Review";
  dependencies: string[];
  lesson_id: string;
  due_at?: number;
  user_id?: string;
}
export interface Course {
  personalPath?: {
    version: number;
    config: {
      focus: "balanced" | "practice" | "foundation" | "short_steps";
      order: string[];
    };
  } | null;
  id: string;
  title: string;
  description: string;
  category: string;
  color: string;
  icon: string;
  hours: number;
  level: string;
  goal: string;
  skills: Skill[];
  lessons: Lesson[];
  progress: number;
  enrolled: boolean;
  provider: string;
}
export interface Observation {
  taskKind?: string;
  assisted?: boolean;
  evidence?: "practice" | "control" | "delayed" | "assessment";
  correct: number;
  latency: number;
  readTime: number;
  hints: number;
  attempts: number;
  confidence: number;
  difficulty: number;
  errorType: string;
  timestamp: number;
}
export interface LearnerState {
  bkt?: import("./bkt").BKTState;
  effectiveObservations?: number;
  accuracy?: number;
  hintRate?: number;
  attempts?: number;
  errorCounts?: Record<string, number>;
  baselineSeconds?: number;
  independentCorrect?: number;
  delayedChecks?: number;
  assessmentChecks?: number;
  alpha: number;
  beta: number;
  mastery: number;
  confidence: number;
  observations: number;
  recent: Observation[];
  lastReview: number;
  interval: number;
  ease: number;
  formatMemory: Record<string, { benefit: number; count: number }>;
}
export interface Decision {
  action: string;
  problem: string;
  rationale: string;
  confidence: number;
  benefit: number;
  cost: number;
  score: number;
  prerequisite?: string;
  severity: "none" | "gentle" | "full";
  candidates: {
    action: string;
    benefit: number;
    cost: number;
    score: number;
  }[];
}
export const primitiveNames = [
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
] as const;
export type PrimitiveName = (typeof primitiveNames)[number];
export interface LearningComponent {
  type: PrimitiveName;
  title: string;
  instructions: string;
  items: { label: string; value: string }[];
  parameters: { x: number; y: number; speed: number };
  question?: string;
  answer?: string;
}
