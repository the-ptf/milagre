import AppIntents
import SwiftUI
import WidgetKit

private struct AccountReading {
  let account: WidgetSnapshot.Account
  let place: [String]
  let online: Bool
  let date: Date

  var limit: WidgetSnapshot.Account.Limit? { account.limit(at: date) }
  var stale: Bool { account.isStale(at: date, online: online) }
  var name: String { ([account.name] + place).joined(separator: " · ") }
  var shortName: String { place.first ?? account.name }
  var percent: String? { limit.map { "\(Int($0.used))%" } }

  var color: Color {
    if stale { return Ink.ink4 }
    switch limit?.tone {
    case "critical": return Ink.red
    case "warning": return Ink.orange
    default: return Ink.ink
    }
  }

  var ink: Color {
    if stale || limit == nil { return Ink.ink3 }
    switch limit?.tone {
    case "critical": return Ink.redInk
    case "warning": return Ink.orangeInk
    default: return Ink.ink
    }
  }

  var detail: String {
    guard let limit else { return account.limits.isEmpty ? "No limit" : "Limit reset \(Clock.ago(account.limits.compactMap(\.resetsAt).max() ?? account.readAt, at: date))" }
    if stale { return "Checked \(Clock.ago(account.readAt, at: date))" }
    return [limit.label, limit.resetsAt.map { Clock.resets($0, at: date) }].compactMap { $0 }.joined(separator: " · ")
  }

  var other: String? {
    account.openLimits(at: date).dropFirst().first.map { [$0.label, "\(Int($0.used))%"].compactMap { $0 }.joined(separator: " ") }
  }

  var spoken: String {
    guard let limit else { return account.limits.isEmpty ? "No limit to show" : "Not checked since its limit reset" }
    let used = "\(Int(limit.used)) percent used"
    return stale ? "\(used), last known \(Clock.ago(account.readAt, at: date))" : used
  }
}

private struct AccountRing: View {
  let reading: AccountReading
  var logo: CGFloat = 24
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    ZStack {
      RingTrack()
      if let limit = reading.limit {
        Circle()
          .trim(from: 0, to: min(1, max(0.001, limit.used / 100)))
          .stroke(reading.color, style: StrokeStyle(lineWidth: RingTrack.width, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .opacity(reading.stale && mode != .fullColor ? 0.5 : 1)
          .widgetAccentable()
      }
      ProviderLogo(provider: reading.account.provider, size: logo).grayscale(reading.stale ? 1 : 0).opacity(reading.stale ? 0.5 : 1)
    }
    .padding(RingTrack.width / 2)
  }
}

private extension View {
  func spoken(_ reading: AccountReading) -> some View {
    accessibilityElement(children: .ignore).accessibilityLabel(reading.name).accessibilityValue(reading.spoken)
  }
}

private struct RingTrack: View {
  static let width: CGFloat = 5
  @Environment(\.widgetRenderingMode) private var mode
  var body: some View { Circle().stroke(mode == .fullColor ? Ink.ink.opacity(0.1) : .white.opacity(0.2), lineWidth: Self.width) }
}

private struct EmptyRing: View {
  var body: some View { RingTrack().padding(RingTrack.width / 2).opacity(0.5).accessibilityHidden(true) }
}

private struct SmallAccounts: View {
  let readings: [AccountReading]

  var body: some View {
    Grid(horizontalSpacing: 8, verticalSpacing: 8) {
      ForEach(0..<2, id: \.self) { row in
        GridRow {
          ForEach(row * 2..<row * 2 + 2, id: \.self) { index in
            Group {
              if index < readings.count { AccountRing(reading: readings[index]).spoken(readings[index]) } else { EmptyRing() }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
          }
        }
      }
    }
  }
}

private struct MediumAccounts: View {
  let readings: [AccountReading]

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      ForEach(0..<4, id: \.self) { index in
        Group {
          if index < readings.count {
            let reading = readings[index]
            VStack(spacing: 4) {
              AccountRing(reading: reading, logo: 26)
              VStack(spacing: 0) {
                Text(reading.percent ?? "–").font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(reading.ink)
                Text(reading.shortName).font(.caption2).foregroundStyle(Ink.ink3)
              }
              .lineLimit(1)
            }
            .spoken(reading)
          } else {
            EmptyRing()
          }
        }
        .frame(maxWidth: .infinity)
      }
    }
    .frame(maxHeight: .infinity)
  }
}

private struct LargeAccounts: View {
  let readings: [AccountReading]

  var body: some View {
    VStack(spacing: 0) {
      ForEach(readings, id: \.account.id) { reading in
        HStack(spacing: 12) {
          AccountRing(reading: reading, logo: 18).frame(width: 42, height: 42)
          VStack(spacing: 1) {
            HStack(spacing: 8) {
              Text(reading.name).font(.subheadline.weight(.medium)).foregroundStyle(Ink.ink).minimumScaleFactor(0.8)
              Spacer(minLength: 0)
              if let percent = reading.percent { Text(percent).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(reading.ink) }
            }
            HStack(spacing: 8) {
              Text(reading.detail)
              Spacer(minLength: 0)
              if let other = reading.other { Text(other).monospacedDigit().layoutPriority(1) }
            }
            .font(.caption).foregroundStyle(Ink.ink3)
          }
          .lineLimit(1)
        }
        .frame(maxHeight: 76)
        .spoken(reading)
      }
      Spacer(minLength: 0)
    }
  }
}

struct AccountsView: View {
  let entry: SnapshotEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let readings = entry.accounts.prefix(family == .systemLarge ? 6 : 4).map(reading)
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text("Accounts").font(.footnote.weight(.semibold)).foregroundStyle(Ink.ink)
        Spacer(minLength: 0)
        if let note = note(readings) { Text(note).font(.caption2).foregroundStyle(Ink.ink3) }
      }
      .lineLimit(1)
      if readings.isEmpty {
        EmptyNote(text: "Open Milagre to show your accounts here.")
      } else {
        switch family {
        case .systemMedium: MediumAccounts(readings: readings)
        case .systemLarge: LargeAccounts(readings: readings)
        default: SmallAccounts(readings: readings)
        }
      }
    }
    .widgetURL(WidgetLink.planUsage(computer: entry.snapshot.computers.first?.id))
  }

  private func reading(_ account: WidgetSnapshot.Account) -> AccountReading {
    let computer = entry.snapshot.computers.first { $0.id == account.computerId }
    let twins = (entry.snapshot.accounts ?? []).filter { $0.computerId == account.computerId && $0.provider == account.provider }
    let place = [twins.count > 1 ? account.label : nil, entry.snapshot.computers.count > 1 ? computer?.name : nil].compactMap { $0 }
    return AccountReading(account: account, place: place, online: computer?.online ?? true, date: entry.date)
  }

  private func note(_ readings: [AccountReading]) -> String? {
    let limited = readings.filter { !$0.account.limits.isEmpty }
    guard !limited.isEmpty else { return nil }
    if limited.allSatisfy({ !$0.online }) { return "Offline" }
    if limited.allSatisfy(\.stale) { return limited.map(\.account.readAt).max().map { Clock.ago($0, at: entry.date) } }
    return family == .systemSmall ? nil : "Used"
  }
}

struct AccountsWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreAccounts", intent: AccountsConfiguration.self, provider: AccountsProvider()) { entry in
      AccountsView(entry: entry).containerBackground(Ink.page, for: .widget)
    }
    .configurationDisplayName("Accounts")
    .description("How much of each account's usage limit is used.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}
