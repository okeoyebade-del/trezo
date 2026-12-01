import { defineConfig } from "vitest/config";
// Tests run the compiled output, so they exercise what is deployed.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } });
