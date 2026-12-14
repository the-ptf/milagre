import ExpoModulesCore
import FluidAudio

public final class MilagreParakeetModule: Module {
  private var manager: AsrManager?

  public func definition() -> ModuleDefinition {
    Name("MilagreParakeet")

    AsyncFunction("load") { (directory: String) async throws in
      if self.manager != nil { return }
      let url = URL(string: directory) ?? URL(fileURLWithPath: directory)
      let models = try AsrModels.loadLocal(from: url, version: .v3)
      let manager = AsrManager(config: .default)
      try await manager.loadModels(models)
      self.manager = manager
    }

    AsyncFunction("transcribe") { (pcm: Data) async throws -> String in
      guard let manager = self.manager else { throw ParakeetNotLoadedException() }
      let samples = pcm.withUnsafeBytes { bytes in
        bytes.bindMemory(to: Int16.self).map { Float($0) / 32768 }
      }
      var state = TdtDecoderState.make(decoderLayers: await manager.decoderLayerCount)
      return try await manager.transcribe(samples, decoderState: &state).text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    AsyncFunction("unload") {
      await self.manager?.cleanup()
      self.manager = nil
    }
  }
}

final class ParakeetNotLoadedException: Exception {
  override var reason: String { "Parakeet isn't loaded" }
}
