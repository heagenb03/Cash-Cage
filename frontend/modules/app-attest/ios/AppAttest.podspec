Pod::Spec.new do |s|
  s.name           = 'AppAttest'
  s.version        = '1.0.0'
  s.summary        = 'Apple App Attest for Firebase App Check (Cash Cage local module)'
  s.description    = 'Apple App Attest for Firebase App Check (Cash Cage local module)'
  s.author         = ''
  s.homepage       = 'https://cashcage-app.web.app'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,swift}'
end
