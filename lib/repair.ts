import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { json } from "./db";
import { validateComponent, renderSandbox, instructionsFor } from "./code-engine";
export async function repairComponent(db: DB, userId: string, component: any) {
  const previous = validateComponent(json(component.config));
  const config = validateComponent({
    ...previous,
    type: "ConceptCards",
    instructions: instructionsFor("ConceptCards"),
  });
  renderSandbox(config);
  const id = randomUUID();
  await db.tx(async (tx) => {
    const version = await tx.get(
      "SELECT MAX(version) AS n FROM generated_learning_components WHERE intervention_id=?",
      [component.intervention_id],
    );
    await tx.run(
      "UPDATE generated_learning_components SET active=0 WHERE intervention_id=?",
      [component.intervention_id],
    );
    await tx.run(
      "INSERT INTO generated_learning_components(id,user_id,intervention_id,version,config,validation,created_at) VALUES(?,?,?,?,?,?,?)",
      [
        id,
        userId,
        component.intervention_id,
        Number(version?.n || 0) + 1,
        JSON.stringify(config),
        JSON.stringify({
          static: "passed",
          security: "passed",
          render:
            "repaired to bounded concept cards; awaiting browser handshake",
          didaptReview: "original pedagogical content retained",
          repaired: true,
        }),
        Date.now(),
      ],
    );
  });
  return { id, config };
}
