const { withAppBuildGradle } = require("expo/config-plugins");

const SPLITS = `    splits {
        abi {
            enable true
            reset()
            include "arm64-v8a", "armeabi-v7a", "x86_64"
            universalApk false
        }
    }`;

module.exports = function withAbiSplitApks(config) {
  return withAppBuildGradle(config, (c) => {
    const gradle = c.modResults.contents;
    if (!gradle.includes(SPLITS)) c.modResults.contents = gradle.replace(/^android \{$/m, (line) => `${line}\n${SPLITS}`);
    return c;
  });
};
