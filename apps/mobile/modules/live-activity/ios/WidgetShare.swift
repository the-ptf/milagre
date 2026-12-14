import Foundation

public enum WidgetShare {
  private static let snapshotName = "widget-snapshot.json"
  private static let routeKey = "widgetRoute"
  private static let routeAtKey = "widgetRouteAt"
  private static let routeLifetime: TimeInterval = 60

  static var group: String? { Bundle.main.object(forInfoDictionaryKey: "MilagreAppGroup") as? String }
  static var container: URL? { group.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) } }
  static var defaults: UserDefaults? { group.flatMap { UserDefaults(suiteName: $0) } }

  public static func write(_ json: String) throws {
    guard let url = container?.appendingPathComponent(snapshotName), let data = json.data(using: .utf8) else { throw WidgetShareError.noContainer }
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  public static func read() -> Data? {
    container.flatMap { try? Data(contentsOf: $0.appendingPathComponent(snapshotName)) }
  }

  public static func saveRoute(_ url: URL) {
    defaults?.set(url.absoluteString, forKey: routeKey)
    defaults?.set(Date().timeIntervalSince1970, forKey: routeAtKey)
  }

  public static func takeRoute() -> String? {
    guard let defaults, let route = defaults.string(forKey: routeKey) else { return nil }
    let at = defaults.double(forKey: routeAtKey)
    defaults.removeObject(forKey: routeKey)
    defaults.removeObject(forKey: routeAtKey)
    return Date().timeIntervalSince1970 - at < routeLifetime ? route : nil
  }
}

enum WidgetShareError: Error { case noContainer }
