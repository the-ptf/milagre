const { withPodfile } = require("expo/config-plugins");

const FLUID_AUDIO = "pod 'FluidAudio', :git => 'https://github.com/FluidInference/FluidAudio.git', :tag => 'v0.18.7'";

module.exports = function withParakeet(config) {
  return withPodfile(config, (c) => {
    if (!c.modResults.contents.includes(FLUID_AUDIO))
      c.modResults.contents = c.modResults.contents.replace(/^(\s*)use_expo_modules!.*$/m, (line, indent) => `${line}\n${indent}${FLUID_AUDIO}`);
    return c;
  });
};
