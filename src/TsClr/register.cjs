/**
 * Runs the compiler from its TypeScript sources: node -r ./src/TsClr/register.cjs src/TsClr/cli.ts
 * ts-node did this before; it needs the classic compiler API, which TypeScript 7 does not have.
 */
const fs = require("node:fs");
const { API } = require("typescript/sync");
process.setSourceMapsEnabled(true);
const api = new API();
process.on("exit", () => api.close());
require.extensions[".ts"] = (module, file) => {
  const { outputText } = api.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file, compilerOptions: { target: 9 /* ES2022 */, module: 1 /* CommonJS */, esModuleInterop: true, inlineSourceMap: true, inlineSources: true },
  });
  module._compile(outputText, file);
};
