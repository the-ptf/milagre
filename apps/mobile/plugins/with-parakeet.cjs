const { withPodfile, withProjectBuildGradle } = require("expo/config-plugins");

const FLUID_AUDIO = "pod 'FluidAudio', :git => 'https://github.com/FluidInference/FluidAudio.git', :tag => 'v0.18.7'";
const PACKAGE_NAME = `    installer.pods_project.targets.select { |target| target.name == 'FluidAudio' }.each do |target|
      target.build_configurations.each { |build| build.build_settings['OTHER_SWIFT_FLAGS'] = '$(inherited) -package-name FluidAudio' }
    end`;
const SHERPA_ONNX = `    ivy {
      url 'https://github.com/k2-fsa/sherpa-onnx/releases/download/'
      patternLayout { artifact 'v[revision]/[artifact]-[revision].[ext]' }
      metadataSources { artifact() }
      content { includeModule('k2-fsa', 'sherpa-onnx') }
    }`;

function withFluidAudio(config) {
  return withPodfile(config, (c) => {
    let podfile = c.modResults.contents;
    if (!podfile.includes(FLUID_AUDIO)) podfile = podfile.replace(/^(\s*)use_expo_modules!.*$/m, (line, indent) => `${line}\n${indent}${FLUID_AUDIO}`);
    if (!podfile.includes(PACKAGE_NAME)) podfile = podfile.replace(/^(\s*)post_install do \|installer\|$/m, (line) => `${line}\n${PACKAGE_NAME}`);
    c.modResults.contents = podfile;
    return c;
  });
}

function withSherpaOnnx(config) {
  return withProjectBuildGradle(config, (c) => {
    const gradle = c.modResults.contents;
    if (!gradle.includes(SHERPA_ONNX)) c.modResults.contents = gradle.replace(/^allprojects \{\n\s*repositories \{$/m, (line) => `${line}\n${SHERPA_ONNX}`);
    return c;
  });
}

module.exports = function withParakeet(config) {
  return withSherpaOnnx(withFluidAudio(config));
};
