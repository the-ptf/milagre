import ExpoModulesCore

public final class MilagreFoldOrientationModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("MilagreFoldOrientation")
    Events("foldable")

    OnCreate {
      self.observer = NotificationCenter.default.addObserver(forName: .milagreFoldable, object: nil, queue: .main) { [weak self] _ in
        self?.sendEvent("foldable")
      }
    }

    Function("isFoldable") {
      MilagreFoldOrientation.foldable.withLock { $0 }
    }

    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }
  }
}
