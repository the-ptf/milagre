Pod::Spec.new do |s|
  s.name = 'MilagreGlassesRemote'
  s.version = '0.0.1'
  s.summary = 'Bluetooth media remote commands for Milagre glasses mode'
  s.license = 'MIT'
  s.author = 'Milagre'
  s.homepage = 'https://github.com/milagre'
  s.platform = :ios, '15.1'
  s.source = { git: '' }
  s.static_framework = true
  s.source_files = '*.swift'
  s.dependency 'ExpoModulesCore'
end