// Expo's defaults, plus one file read as text: Pele's browser build, which Artifact pages carry (src/pele-script.ts).
const { existsSync } = require("node:fs");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.transformer.babelTransformerPath = require.resolve("./scripts/text-module-transformer.cjs");

// "zod" resolves to zod's ESM files, but the "zod/v4*" subpaths that @openuidev/lang-core imports resolve to the CJS
// twins, shipping the library twice; zod also re-exports a 63-locale barrel that nothing in the app reads (zod imports
// its own "en" directly). Every zod file resolves to the one ESM copy, and the locale barrel to an empty module.
const ZOD_LOCALES = require.resolve("./scripts/zod-locales.cjs");
const zodPackage = /[\\/]node_modules[\\/]zod[\\/]/;
const zodLocalesBarrel = /[\\/]node_modules[\\/]zod[\\/](?:v4[\\/])?locales[\\/]index\.(?:js|cjs)$/;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolution = context.resolveRequest(context, moduleName, platform);
  if (resolution?.type !== "sourceFile") return resolution;
  if (zodLocalesBarrel.test(resolution.filePath)) return { type: "sourceFile", filePath: ZOD_LOCALES };
  if (zodPackage.test(resolution.filePath) && resolution.filePath.endsWith(".cjs")) {
    const esm = `${resolution.filePath.slice(0, -".cjs".length)}.js`;
    if (existsSync(esm)) return { type: "sourceFile", filePath: esm };
  }
  return resolution;
};

const getTransformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const options = await getTransformOptions(...args);
  return { ...options, transform: { ...options.transform, inlineRequires: true } };
};
module.exports = config;
