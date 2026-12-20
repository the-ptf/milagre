import AVFoundation
import os

struct GlassesLinkError: LocalizedError {
  var errorDescription: String? { "The glasses' microphone didn't connect." }
}

/// The two Bluetooth links of the glasses: the media link, where a temple tap is play/pause, and the hands-free link,
/// which carries their microphone.
enum GlassesLink {
  private static let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "com.victorlucas.milagre", category: "glasses")
  private static let routeDeadline: TimeInterval = 6
  private static let routePoll: TimeInterval = 0.05

  static var isOnCallLink: Bool {
    let session = AVAudioSession.sharedInstance()
    return session.category == .playAndRecord && session.categoryOptions.contains(.allowBluetoothHFP)
  }

  static var isOnMediaLink: Bool {
    AVAudioSession.sharedInstance().category == .playAndRecord && !isOnCallLink
  }

  static func trace(_ message: String) {
    let session = AVAudioSession.sharedInstance()
    let inputs = session.currentRoute.inputs.map(\.portType.rawValue).joined(separator: "+")
    let outputs = session.currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")
    log.notice("glasses: \(message, privacy: .public) [in \(inputs, privacy: .public) out \(outputs, privacy: .public)]")
  }

  /// Without the hands-free option the glasses stay on their media link, and iOS records from the phone.
  static func waitOnMediaLink() throws {
    let session = AVAudioSession.sharedInstance()
    try? session.setPreferredInput(nil)
    do {
      try activate([.defaultToSpeaker, .allowBluetoothA2DP])
    } catch {
      trace("media link refused in place: \(error.localizedDescription)")
      try? session.setActive(false)
      try activate([.defaultToSpeaker, .allowBluetoothA2DP])
    }
  }

  /// Moving a session that is already recording onto the hands-free link leaves the glasses' microphone silent, and iOS
  /// refuses it in the background, so the session is handed back and activated afresh. In the background iOS may also
  /// refuse to silence other apps; mixing with them is the shape it still accepts.
  static func openCallLink() throws {
    let session = AVAudioSession.sharedInstance()
    let options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP]
    trace("opening the call link")
    do {
      try session.setActive(false)
    } catch {
      trace("session busy: \(error.localizedDescription)")
    }
    do {
      try activate(options)
    } catch {
      trace("call link refused: \(error.localizedDescription)")
      try activate(options.union(.mixWithOthers))
    }
  }

  static func waitForGlasses() throws {
    let session = AVAudioSession.sharedInstance()
    let deadline = Date().addingTimeInterval(routeDeadline)
    while !onGlasses(session) {
      guard Date() < deadline else {
        trace("the glasses' microphone never connected")
        throw GlassesLinkError()
      }
      if let glasses = session.availableInputs?.first(where: isGlasses), session.preferredInput?.uid != glasses.uid {
        try? session.setPreferredInput(glasses)
      }
      Thread.sleep(forTimeInterval: routePoll)
    }
    trace("call link open")
  }

  private static func activate(_ options: AVAudioSession.CategoryOptions) throws {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .default, options: options)
    try session.setActive(true)
  }

  private static func onGlasses(_ session: AVAudioSession) -> Bool {
    session.currentRoute.inputs.contains(where: isGlasses)
  }

  private static func isGlasses(_ port: AVAudioSessionPortDescription) -> Bool {
    port.portType == .bluetoothHFP || port.portType == .bluetoothLE
  }
}
