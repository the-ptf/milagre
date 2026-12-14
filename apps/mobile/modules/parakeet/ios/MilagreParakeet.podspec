Pod::Spec.new do |s|
  s.name = 'MilagreParakeet'
  s.version = '1.0.0'
  s.summary = 'Parakeet speech recognition on the iPhone, through FluidAudio and Core ML'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Milagre'
  s.homepage = 'https://milagre.cloud'
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/the-ptf/milagre-ade.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'FluidAudio'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
