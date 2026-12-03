import type { NextConfig } from "next";
const config: NextConfig = {
  serverExternalPackages: ["pg", "typescript"],
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/**/*": ["./db/**/*.sql", "./node_modules/typescript/lib/lib*.d.ts"] },
  turbopack: { root: process.cwd() },
};
export default config;
