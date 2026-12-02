import { loadEnvFile } from "node:process";
try {
  loadEnvFile(".env.local");
} catch {}
process.env.AUTO_SEED = "true";
import { ensureSeed } from "../lib/seed";
ensureSeed()
  .then(() => {
    console.log("Five demo courses and achievement rules are ready.");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
