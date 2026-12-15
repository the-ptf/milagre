import AppIntents
import SwiftUI
import WidgetKit

enum UsagePage: String {
  case accounts, analytics
  var title: String { self == .accounts ? "Accounts" : "Analytics" }
  var other: UsagePage { self == .accounts ? .analytics : .accounts }
}

/// The page a Usage widget is on. Widgets of one size with the same choices share it, because iOS doesn't tell an intent which widget was tapped.
struct UsageChoice {
  private static let key = "usagePages"
  let widget: String
  let shown: UsagePage

  private static var pages: [String: String] {
    get { WidgetShare.defaults?.dictionary(forKey: key) as? [String: String] ?? [:] }
    set { WidgetShare.defaults?.set(newValue, forKey: key) }
  }

  init(_ configuration: UsageConfiguration, family: WidgetFamily) {
    widget = ([configuration.show.rawValue, "\(family)"] + configuration.computerPicks + configuration.accountPicks).joined(separator: "\n")
    shown = Self.pages[widget].flatMap(UsagePage.init) ?? (configuration.show == .accounts ? .accounts : .analytics)
  }

  static func turn(_ widget: String, to page: String) { pages[widget] = page }

  /// Drops the pages of widgets that were edited or removed, so a widget set to the same choices later starts on the page it was set to.
  static func forgetGone() async {
    guard !pages.isEmpty, let placed = try? await placedWidgets() else { return }
    let choices = placed.filter { $0.kind == UsageWidget.kind }.map { info in
      info.widgetConfigurationIntent(of: UsageConfiguration.self).map { UsageChoice($0, family: info.family).widget }
    }
    guard !choices.contains(nil) else { return }
    pages = pages.filter { choices.contains($0.key) }
  }

  private static func placedWidgets() async throws -> [WidgetInfo] {
    try await withCheckedThrowingContinuation { done in WidgetCenter.shared.getCurrentConfigurations { done.resume(with: $0) } }
  }
}

extension UsageConfiguration {
  var computerPicks: [String] { (show == .accounts ? computers ?? [] : computer.map { [$0] } ?? []).map(\.id) }
  var accountPicks: [String] { show == .accounts ? (accounts ?? []).map(\.id) : [] }
}

struct SwitchUsageIntent: AppIntent {
  static var title: LocalizedStringResource = "Switch between Accounts and Analytics"
  static var isDiscoverable = false
  @Parameter(title: "Widget") var widget: String
  @Parameter(title: "Page") var page: String

  init() {}
  init(widget: String, page: UsagePage) {
    self.widget = widget
    self.page = page.rawValue
  }

  func perform() async throws -> some IntentResult {
    UsageChoice.turn(widget, to: page)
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
        Button(intent: SwitchUsageIntent(widget: widget, page: page.other)) { title }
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

struct UsageWidget: Widget {
  static let kind = "MilagreUsage"

  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: Self.kind, intent: UsageConfiguration.self, provider: UsageProvider()) { entry in
      UsageView(entry: entry).milagrePage()
    }
    .configurationDisplayName("Usage")
    .description("What your agents used, or how much of each account's limits is used. Tap the title to switch.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}
