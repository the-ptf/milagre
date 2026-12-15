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

  /// Without the hands-free option the glasses stay on their media link, where a temple tap is play/pause, and iOS
  /// records from the phone.
  static func waitOnMediaLink() throws {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
    try session.setActive(true)
  }

  func hold() throws {
    try Self.waitOnMediaLink()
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
    guard next.record() else { throw StandbyMicrophoneError() }
    recorder = next
    observeInterruptions()
  }

  func release() {
    if let interruptionObserver { NotificationCenter.default.removeObserver(interruptionObserver) }
    interruptionObserver = nil
    recorder?.stop()
    recorder = nil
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
