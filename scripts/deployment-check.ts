import { loadEnvFile } from "node:process";
try {
  loadEnvFile(".env.local");
} catch {
  /* CI environment */
}
const checks = {
  externalPostgres: !!process.env.DATABASE_URL?.startsWith("postgres"),
  apiKey: !!process.env.AI_API_KEY,
  model: !!process.env.AI_MODEL,
  httpsProvider: !!process.env.AI_BASE_URL?.startsWith("https://"),
  apiProvider: process.env.AI_PROVIDER === "api",
  demoFallbackDisabled: process.env.AI_ALLOW_DEMO_FALLBACK === "false",
  demoAuthDisabled: process.env.ALLOW_DEMO_AUTH === "false",
  demoToolsDisabled: process.env.ALLOW_DEMO_TOOLS === "false",
  secureCookies: process.env.COOKIE_SECURE === "true",
  accountsRequired: process.env.REQUIRE_ACCOUNT === 'true',
  runtimeMigrationsDisabled:process.env.RUN_MIGRATIONS==='false',
};
for (const [name, ok] of Object.entries(checks))
  console.log((ok ? "OK " : "MISSING ") + name);
console.log(
  "This checks configuration presence, not provider terms, teacher approval or a live deployment. No secrets are printed.",
);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
