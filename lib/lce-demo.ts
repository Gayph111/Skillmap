import type { Row } from "./types";
// Deterministic fixtures for explicit Demo mode; hosted API mode never substitutes these reviews.
export function demoConsistency(role: string, input: Row): Row {
  if (role === "consistency_repair") return input.candidate;
  if (role === "concept_registry_repair")
    return {
      concepts: input.items.map(({ concept }: { concept: Row }) => ({
        id: concept.id,
        definition: null,
        simpleExplanation: null,
        example: concept.example,
      })),
    };
  if (role === "concept_registry") {
    const lessons: Row[] = input.lessons;
    const selected: Row[] =
      input.selectedConcepts ||
      lessons.map((l, i) => ({
        id: "concept-" + (l.position ?? i),
        title: l.title,
        description: l.content?.slice(0, 200) || l.objective,
        prerequisites: [],
        related: [],
        criteria: ["Объяснить правило на своём примере"],
        difficulty: 0.3,
        lessonId: l.id,
      }));
    return {
      concepts: selected.map((c) => ({
        id: c.id,
        title: c.title,
        aliases: [],
        definition: (c.description || c.title).slice(0, 800),
        simpleExplanation: (c.description || c.title).slice(0, 800),
        example:
          lessons
            .find((l) => l.id === c.lessonId || l.concepts?.includes(c.id))
            ?.content?.slice(0, 700) ||
          "Разберите конкретный пример по объяснению урока.",
        prerequisites: c.prerequisites || [],
        related: c.related || [],
        criteria: c.criteria || ["Применить правило"],
        difficulty: c.difficulty ?? 0.3,
        firstLessonId:
          c.lessonId ||
          lessons.find((l) => l.concepts?.includes(c.id))?.id ||
          lessons[0].id,
      })),
    };
  }
  if (input.kind === "registry")
    return {
      approved: true,
      violations: [],
      usage: [],
      assessments: [],
      additionalConcepts: [],
    };
  const registry: Row[] = input.registry || [],
    theory = input.bundle.theory as string;
  const current = registry.filter(
    (c) => c.firstLessonId === input.currentLessonId,
  );
  const concepts = current.length ? current : registry.slice(0, 1);
  const quote = theory.trim().slice(0, 350);
  return {
    approved: true,
    violations: [],
    additionalConcepts: [],
    usage: concepts.map((c) => ({
      conceptId: c.id,
      mode: "introduced",
      quote,
      exampleQuote: quote,
    })),
    assessments: input.bundle.exercises.map((e: Row) => ({
      exerciseId: e.id,
      objective: "Применить объяснённое правило к новому примеру",
      requiredConcepts: concepts.map((c) => c.id),
      theoryRefs: concepts.map((c) => ({
        conceptId: c.id,
        lessonId: input.currentLessonId,
        quote,
      })),
      criteria: ["Применено правило из теории", "Ответ соответствует условию"],
    })),
  };
}
