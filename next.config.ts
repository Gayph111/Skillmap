import type { NextConfig } from "next";
const config: NextConfig = {
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/**/*": ["./db/**/*.sql"] },
  turbopack: { root: process.cwd() },
};
export default config;
