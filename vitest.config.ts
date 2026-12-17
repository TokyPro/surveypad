import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["packages/**/test/*.test.ts", "apps/api/test/*.test.ts"], testTimeout: 60000, hookTimeout: 60000 } });
