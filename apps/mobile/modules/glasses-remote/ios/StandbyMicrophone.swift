import AVFoundation

struct StandbyMicrophoneError: LocalizedError {
  var errorDescription: String? { "iOS didn't let Milagre keep the microphone ready." }
}

/// iOS refuses to start a microphone in the background, but lets an app that is already recording carry on and move to
/// another input. This recording goes to /dev/null and exists only to keep that permission. An AVAudioRecorder is used
/// because, unlike AVAudioEngine, it keeps running when the route changes.
final class StandbyMicrophone {
  private var recorder: AVAudioRecorder?
  private var interruptionObserver: NSObjectProtocol?

  /// After a call the recording starts on the call's link, before its microphone closes: iOS may refuse to start one
  /// in the background once nothing is recording.
  func hold() throws {
    if recorder?.isRecording == true, GlassesLink.isOnMediaLink { return }
    if GlassesLink.isOnCallLink { try? record() }
    try GlassesLink.waitOnMediaLink()
    try record()
    observeInterruptions()
  }

  /// Handing the session back ends the recording, and iOS lets a microphone start in the background only for a moment
  /// afterwards. The glasses can take seconds to connect, so the recording starts again at once and waits for them.
  func moveToCallLink() throws {
    recorder?.stop()
    recorder = nil
    try GlassesLink.openCallLink()
    try record()
    try GlassesLink.waitForGlasses()
    try record()
  }

  func release() {
    if let interruptionObserver { NotificationCenter.default.removeObserver(interruptionObserver) }
    interruptionObserver = nil
    recorder?.stop()
    recorder = nil
  }

  private func record() throws {
    if recorder?.isRecording == true { return }
    recorder?.stop()
    let next = try AVAudioRecorder(
      url: URL(fileURLWithPath: "/dev/null"),
      settings: [
        AVFormatIDKey: Int(kAudioFormatAppleLossless),
        AVSampleRateKey: 16_000.0,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.min.rawValue
      ]
    )
    guard next.record() else {
      GlassesLink.trace("standby microphone refused")
      throw StandbyMicrophoneError()
    }
    recorder = next
    GlassesLink.trace("standby microphone recording")
  }

  private func observeInterruptions() {
    guard interruptionObserver == nil else { return }
    interruptionObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        AVAudioSession.InterruptionType(rawValue: raw) == .ended else { return }
      try? AVAudioSession.sharedInstance().setActive(true)
      self?.recorder?.record()
    }
  }
}
