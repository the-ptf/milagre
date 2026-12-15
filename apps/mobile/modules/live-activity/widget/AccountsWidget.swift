import AppIntents
import SwiftUI
import WidgetKit

private let columns = 2
private let slots = 4

struct AccountRing: View {
  let account: WidgetSnapshot.Account
  let online: Bool
  let date: Date
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    let stale = account.isStale(at: date, online: online)
    let limit = account.limit(at: date)
    ZStack {
      RingTrack()
      if let limit {
        Circle()
          .trim(from: 0, to: min(1, max(0.001, limit.used / 100)))
          .stroke(stale ? Ink.ink4 : tone(limit), style: StrokeStyle(lineWidth: RingTrack.width, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .opacity(stale && mode != .fullColor ? 0.5 : 1)
          .widgetAccentable()
      }
      ProviderLogo(provider: account.provider, size: 24).grayscale(stale ? 1 : 0).opacity(stale ? 0.5 : 1)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(account.label == account.name ? account.name : "\(account.name), \(account.label)")
    .accessibilityValue(spoken(limit, stale: stale))
  }

  private func tone(_ limit: WidgetSnapshot.Account.Limit) -> Color {
    switch limit.tone {
    case "critical": return Ink.red
    case "warning": return Ink.orange
    default: return Ink.ink
    }
  }

  private func spoken(_ limit: WidgetSnapshot.Account.Limit?, stale: Bool) -> String {
    guard let limit else { return account.limits.isEmpty ? "No limit to show" : "Not checked since its limit reset" }
    let used = "\(Int(limit.used)) percent used"
    return stale ? "\(used), last known \(Clock.ago(account.readAt, at: date))" : used
  }
}

struct RingTrack: View {
  static let width: CGFloat = 5
  @Environment(\.widgetRenderingMode) private var mode
  var body: some View { Circle().stroke(mode == .fullColor ? Ink.ink.opacity(0.1) : .white.opacity(0.2), lineWidth: Self.width) }
}

struct AccountsView: View {
  let entry: SnapshotEntry

  var body: some View {
    let computer = entry.snapshot.computers.first
    let online = computer?.online ?? true
    let accounts = entry.snapshot.accounts ?? []
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text("Accounts").font(.footnote.weight(.semibold)).foregroundStyle(Ink.ink)
        Spacer(minLength: 0)
        if let note = note(accounts, online: online) { Text(note).font(.caption2).foregroundStyle(Ink.ink3) }
      }
      .lineLimit(1)
      if accounts.isEmpty {
        EmptyNote(text: "Open Milagre to show your accounts here.")
      } else {
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
          ForEach(0..<slots / columns, id: \.self) { row in
            GridRow {
              ForEach(0..<columns, id: \.self) { column in
                let index = row * columns + column
                Group {
                  if index < accounts.count { AccountRing(account: accounts[index], online: online, date: entry.date) } else { RingTrack().opacity(0.5) }
                }
                .padding(RingTrack.width / 2)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
              }
            }
          }
        }
      }
    }
    .widgetURL(WidgetLink.planUsage(computer: computer?.id))
  }

  private func note(_ accounts: [WidgetSnapshot.Account], online: Bool) -> String? {
    let limited = accounts.filter { !$0.limits.isEmpty }
    guard !limited.isEmpty else { return nil }
    if !online { return "Offline" }
    guard limited.allSatisfy({ $0.isStale(at: entry.date, online: online) }) else { return nil }
    return limited.map(\.readAt).max().map { Clock.ago($0, at: entry.date) }
  }
}

struct AccountsWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreAccounts", intent: ComputerConfiguration.self, provider: ComputerProvider()) { entry in
      AccountsView(entry: entry).containerBackground(Ink.page, for: .widget)
    }
    .configurationDisplayName("Accounts")
    .description("How much of each account's usage limit is used.")
    .supportedFamilies([.systemSmall])
  }
}
