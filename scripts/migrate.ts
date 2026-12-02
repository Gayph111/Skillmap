import { loadEnvFile } from "node:process";
try {
  loadEnvFile(".env.local");
} catch {
  /* Hosted CI supplies environment variables directly. */
}
process.env.RUN_MIGRATIONS = "true";
import { database } from "../lib/db";
database()
  .then(async (db) => {
    const rows = await db.all(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    console.log(
      "Applied migration versions:",
      rows.map((r) => r.version).join(", "),
    );
    process.exit(0);
  })
  .catch(() => {
    console.error(
      "Migration failed. Check database connectivity and credentials privately.",
    );
    process.exit(1);
  });
