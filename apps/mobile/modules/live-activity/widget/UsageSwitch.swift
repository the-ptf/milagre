import AppIntents
import SwiftUI

enum UsagePage: String, AppEnum {
  case accounts, analytics
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Usage"
  static var caseDisplayRepresentations: [UsagePage: DisplayRepresentation] = [.accounts: "Accounts", .analytics: "Analytics"]
  var title: String { self == .accounts ? "Accounts" : "Analytics" }
  var other: UsagePage { self == .accounts ? .analytics : .accounts }
}

/// Which page a usage widget shows. Widgets with the same choices share one, because iOS doesn't tell an intent which widget was tapped.
struct UsageChoice {
  private static let key = "usagePages"
  let home: UsagePage
  let widget: String
  let shown: UsagePage

  init(home: UsagePage, family: String, choices: [String]) {
    self.home = home
    widget = ([home.rawValue, family] + choices).joined(separator: "\n")
    let switched = (WidgetShare.defaults?.stringArray(forKey: Self.key) ?? []).contains(widget)
    shown = switched ? home.other : home
  }

  static func toggle(_ widget: String) {
    let switched = WidgetShare.defaults?.stringArray(forKey: key) ?? []
    WidgetShare.defaults?.set(switched.contains(widget) ? switched.filter { $0 != widget } : switched + [widget], forKey: key)
  }
}

struct SwitchUsageIntent: AppIntent {
  static var title: LocalizedStringResource = "Switch between Accounts and Analytics"
  static var isDiscoverable = false
  @Parameter(title: "Widget") var widget: String

  init() {}
  init(widget: String) { self.widget = widget }

  func perform() async throws -> some IntentResult {
    UsageChoice.toggle(widget)
    return .result()
  }
}

struct UsageHeader: View {
  let page: UsagePage
  let widget: String?
  let note: String?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 4) {
      if let widget {
        Button(intent: SwitchUsageIntent(widget: widget)) { title }
          .buttonStyle(.plain)
          .accessibilityLabel(page.title)
          .accessibilityHint("Shows \(page.other.title)")
      } else {
        title
      }
      Spacer(minLength: 0)
      if let note { Text(note).font(.caption2).foregroundStyle(Ink.ink3) }
    }
    .lineLimit(1)
  }

  private var title: some View {
    HStack(spacing: 3) {
      Text(page.title).font(.footnote.weight(.semibold)).foregroundStyle(Ink.ink)
      Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Ink.ink3)
    }
    .fixedSize()
    .padding(.vertical, 12).padding(.trailing, 12)
    .contentShape(Rectangle())
    .padding(.vertical, -12).padding(.trailing, -12)
  }
}

struct UsageView: View {
  let entry: SnapshotEntry

  var body: some View {
    if entry.usage?.shown == .analytics { AnalyticsView(entry: entry) } else { AccountsView(entry: entry) }
  }
}
