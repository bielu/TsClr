import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 60000, // 60s per test (dotnet build can be slow)
    include: ["test/**/*.test.ts"],
  },
});
