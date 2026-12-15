import AVFoundation
import ExpoModulesCore
import MediaPlayer

public final class MilagreGlassesRemoteModule: Module {
  private var player: AVAudioPlayer?
  private var playTarget: Any?
  private var pauseTarget: Any?
  private var toggleTarget: Any?
  private var routeObserver: NSObjectProtocol?
  private let standby = StandbyMicrophone()
  private let standbyQueue = DispatchQueue(label: "milagre.glasses.standby")

  public func definition() -> ModuleDefinition {
    Name("MilagreGlassesRemote")
    Events("remoteToggle", "routeChange")

    AsyncFunction("startSessionAsync") { (title: String, artist: String) in
      try await MainActor.run {
        try GlassesLink.waitOnMediaLink()
        self.startKeepAlive()
        self.bindCommands()
        self.observeRoute()
        self.updateNowPlaying(title: title, artist: artist, rate: 0)
      }
    }

    AsyncFunction("updateNowPlayingAsync") { (title: String, artist: String, rate: Double) in
      await MainActor.run { self.updateNowPlaying(title: title, artist: artist, rate: rate) }
    }

    AsyncFunction("holdMicrophoneAsync") {
      try self.standby.hold()
    }.runOnQueue(standbyQueue)

    AsyncFunction("releaseMicrophoneAsync") {
      self.standby.release()
    }.runOnQueue(standbyQueue)

    AsyncFunction("openCallLinkAsync") {
      self.standby.release()
      DispatchQueue.main.sync { self.player?.pause() }
      defer { DispatchQueue.main.async { self.player?.play() } }
      try GlassesLink.openCallLink()
    }.runOnQueue(standbyQueue)

    Function("trace") { (message: String) in
      GlassesLink.trace(message)
    }

    AsyncFunction("stopSessionAsync") {
      self.standbyQueue.sync { self.standby.release() }
      await MainActor.run { self.teardown() }
    }

    OnDestroy {
      self.standbyQueue.async { self.standby.release() }
      DispatchQueue.main.async { self.teardown() }
    }
  }

  private func startKeepAlive() {
    guard player == nil else { return }
    let rate = 8000.0
    let frames = Int(rate * 0.25)
    let pcm = Data(count: frames * 2)
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("milagre-glasses-silence.wav")
    try? writeSilentWav(pcm: pcm, sampleRate: Int(rate), to: url)
    player = try? AVAudioPlayer(contentsOf: url)
    player?.numberOfLoops = -1
    player?.volume = 0.01
    player?.prepareToPlay()
    player?.play()
  }

  private func bindCommands() {
    let center = MPRemoteCommandCenter.shared()
    playTarget = center.playCommand.addTarget { [weak self] _ in
      self?.heard("play")
      return .success
    }
    pauseTarget = center.pauseCommand.addTarget { [weak self] _ in
      self?.heard("pause")
      return .success
    }
    center.playCommand.isEnabled = true
    center.pauseCommand.isEnabled = true
    if #available(iOS 9.1, *) {
      toggleTarget = center.togglePlayPauseCommand.addTarget { [weak self] _ in
        self?.heard("toggle")
        return .success
      }
      center.togglePlayPauseCommand.isEnabled = true
    }
  }

  private func heard(_ command: String) {
    GlassesLink.trace("heard \(command)")
    sendEvent("remoteToggle", ["command": command])
  }

  private func observeRoute() {
    guard routeObserver == nil else { return }
    routeObserver = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
      let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) ?? 0
      GlassesLink.trace("route changed, reason \(reason)")
      self?.sendEvent("routeChange", ["reason": reason])
    }
  }

  private func updateNowPlaying(title: String, artist: String, rate: Double) {
    var info: [String: Any] = [:]
    info[MPMediaItemPropertyTitle] = title
    info[MPMediaItemPropertyArtist] = artist
    info[MPNowPlayingInfoPropertyPlaybackRate] = rate
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = 0
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func teardown() {
    let center = MPRemoteCommandCenter.shared()
    if let playTarget { center.playCommand.removeTarget(playTarget) }
    if let pauseTarget { center.pauseCommand.removeTarget(pauseTarget) }
    if #available(iOS 9.1, *), let toggleTarget { center.togglePlayPauseCommand.removeTarget(toggleTarget) }
    playTarget = nil
    pauseTarget = nil
    toggleTarget = nil
    if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }
    routeObserver = nil
    player?.stop()
    player = nil
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func writeSilentWav(pcm: Data, sampleRate: Int, to url: URL) throws {
    var header = Data()
    header.append(contentsOf: "RIFF".utf8)
    var size = UInt32(36 + pcm.count).littleEndian
    header.append(Data(bytes: &size, count: 4))
    header.append(contentsOf: "WAVEfmt ".utf8)
    var chunk = UInt32(16).littleEndian
    header.append(Data(bytes: &chunk, count: 4))
    var audio = UInt16(1).littleEndian
    header.append(Data(bytes: &audio, count: 2))
    var channels = UInt16(1).littleEndian
    header.append(Data(bytes: &channels, count: 2))
    var rate = UInt32(sampleRate).littleEndian
    header.append(Data(bytes: &rate, count: 4))
    var byteRate = UInt32(sampleRate * 2).littleEndian
    header.append(Data(bytes: &byteRate, count: 4))
    var align = UInt16(2).littleEndian
    header.append(Data(bytes: &align, count: 2))
    var bits = UInt16(16).littleEndian
    header.append(Data(bytes: &bits, count: 2))
    header.append(contentsOf: "data".utf8)
    var dataSize = UInt32(pcm.count).littleEndian
    header.append(Data(bytes: &dataSize, count: 4))
    var file = Data()
    file.append(header)
    file.append(pcm)
    try file.write(to: url, options: .atomic)
  }
}
