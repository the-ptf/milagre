import ExpoModulesCore
import UIKit

/// A phone turns with the device only once its window reports a hinge, so the iPhone Duo takes every orientation and
/// another iPhone stays in portrait from its first frame. An iPad takes every orientation, as its Info.plist says.
public final class MilagreFoldOrientation: ExpoAppDelegateSubscriber {
  private var foldable = false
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
    foldable || UIDevice.current.userInterfaceIdiom == .pad ? .all : [.portrait, .portraitUpsideDown]
  }

  @available(iOS 27.1, *)
  @MainActor
  private func watchHinge(of window: UIWindow) {
    guard !window.interactions.contains(where: { $0 is UIHingeInteraction }) else { return }
    window.addInteraction(UIHingeInteraction { [weak self, weak window] _, update in
      guard let self, !self.foldable, update.hinge != nil else { return }
      self.foldable = true
      window?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    })
  }
}
