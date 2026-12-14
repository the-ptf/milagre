import ExpoModulesCore
import UIKit
import os

extension Notification.Name {
  static let milagreFoldable = Notification.Name("MilagreFoldable")
}

/// A phone turns with the device only once its window reports a hinge, so the iPhone Duo takes every orientation and
/// another iPhone stays in portrait from its first frame. An iPad takes every orientation, as its Info.plist says.
public final class MilagreFoldOrientation: ExpoAppDelegateSubscriber {
  static let foldable = OSAllocatedUnfairLock(initialState: false)
  private var keyWindows: NSObjectProtocol?

  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    guard #available(iOS 27.1, *), UIDevice.current.userInterfaceIdiom == .phone else { return true }
    keyWindows = NotificationCenter.default.addObserver(forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main) { [weak self] note in
      guard let window = note.object as? UIWindow else { return }
      MainActor.assumeIsolated { self?.watchHinge(of: window) }
    }
    return true
  }

  public func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
    Self.foldable.withLock { $0 } || UIDevice.current.userInterfaceIdiom == .pad ? .all : [.portrait, .portraitUpsideDown]
  }

  @available(iOS 27.1, *)
  @MainActor
  private func watchHinge(of window: UIWindow) {
    guard !window.interactions.contains(where: { $0 is UIHingeInteraction }) else { return }
    window.addInteraction(UIHingeInteraction { [weak window] _, update in
      guard update.hinge != nil, !Self.foldable.withLock({ $0 }) else { return }
      Self.foldable.withLock { $0 = true }
      window?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      NotificationCenter.default.post(name: .milagreFoldable, object: nil)
    })
  }
}
