import SwiftUI
import WidgetKit

private struct UsageSplit: View {
  let agents: [WidgetSnapshot.Analytics.Agent]
  var named = true
  private static let gap: CGFloat = 2
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      GeometryReader { space in
        let widths = widths(in: space.size.width - Self.gap * CGFloat(max(0, agents.count - 1)))
        HStack(spacing: Self.gap) {
          ForEach(Array(zip(agents, widths)), id: \.0.provider) { agent, width in
            Capsule().fill(color(agent)).frame(width: width)
          }
        }
      }
      .frame(height: 8)
      HStack(spacing: 10) {
        ForEach(agents, id: \.provider) { agent in
          HStack(spacing: 4) {
            if named { Circle().fill(color(agent)).frame(width: 6, height: 6) } else { ProviderLogo(provider: agent.provider, size: 11) }
            Text(named ? "\(agent.name) \(share(agent))" : share(agent))
          }
        }
      }
      .font(.caption2.monospacedDigit()).foregroundStyle(Ink.ink2).lineLimit(1).minimumScaleFactor(0.8)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(agents.map { "\($0.name) \(share($0))" }.joined(separator: ", "))
  }

  private func widths(in width: CGFloat) -> [CGFloat] {
    let least: CGFloat = 8
    let small = agents.filter { width * $0.share < least }
    let left = max(0, width - least * CGFloat(small.count))
    let rest = max(0.01, 1 - small.reduce(0) { $0 + $1.share })
    return agents.map { small.contains($0) ? least : left * $0.share / rest }
  }

  private func share(_ agent: WidgetSnapshot.Analytics.Agent) -> String { agent.share < 0.01 ? "<1%" : "\(Int((agent.share * 100).rounded()))%" }

  private func color(_ agent: WidgetSnapshot.Analytics.Agent) -> Color {
    guard mode != .fullColor else { return Ink.hex(agent.color) }
    return .white.opacity([1, 0.5, 0.3][min(2, agents.firstIndex(of: agent) ?? 0)])
  }
}

private struct UsageCalendar: View {
  let figures: WidgetSnapshot.Analytics.Figures
  private static let gap: CGFloat = 3
  private static let months: CGFloat = 16
  private static let shades = [0.2, 0.38, 0.56, 0.76, 1]
  @Environment(\.widgetRenderingMode) private var mode

  static func width(height: CGFloat, weeks: Int) -> CGFloat { (height - months - gap * 6) / 7 * CGFloat(weeks) + gap * CGFloat(max(0, weeks - 1)) }

  var body: some View {
    GeometryReader { space in
      let count = CGFloat(max(1, figures.weeks.count))
      let cell = max(1, min((space.size.width - Self.gap * (count - 1)) / count, (space.size.height - Self.months - Self.gap * 6) / 7))
      HStack(alignment: .top, spacing: Self.gap) {
        ForEach(Array(figures.weeks.enumerated()), id: \.offset) { _, week in
          VStack(spacing: Self.gap) {
            Color.clear.frame(width: cell, height: Self.months - Self.gap).overlay(alignment: .topLeading) {
              if let month = week.month { Text(month).font(.caption2).foregroundStyle(Ink.ink3).fixedSize() }
            }
            ForEach(Array(week.levels.enumerated()), id: \.offset) { _, level in
              RoundedRectangle(cornerRadius: cell * 0.25, style: .continuous).fill(shade(level)).frame(width: cell, height: cell)
            }
          }
        }
      }
      .widgetAccentable()
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Past 90 days")
    .accessibilityValue([figures.quarter.total, figures.quarter.active, figures.quarter.busiest.map { "busiest \($0)" }].compactMap { $0 }.joined(separator: ", "))
  }

  private func shade(_ level: Int) -> Color {
    if level < 0 { return .clear }
    let full = mode == .fullColor
    return level == 0 ? (full ? Ink.ink : .white).opacity(0.09) : (full ? Ink.accent : .white).opacity(Self.shades[min(level, Self.shades.count) - 1])
  }
}

private struct UsageTotal: View {
  let figures: WidgetSnapshot.Analytics.Figures
  let stale: Bool
  var font: Font = .title2

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 3) {
      Text(figures.total).font(font.weight(.semibold).monospacedDigit()).foregroundStyle(stale ? Ink.ink3 : Ink.ink).minimumScaleFactor(0.6)
      if let unit = figures.unit { Text(unit).font(.caption).foregroundStyle(Ink.ink2) }
    }
    .lineLimit(1)
  }
}

private struct SmallAnalytics: View {
  let figures: WidgetSnapshot.Analytics.Figures
  let stale: Bool
  let computer: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      UsageTotal(figures: figures, stale: stale)
      Text("Past 7 days").font(.caption).foregroundStyle(Ink.ink2)
      if let detail = computer ?? figures.details.first { Text(detail).font(.caption).foregroundStyle(Ink.ink3) }
      Spacer(minLength: 4)
      UsageSplit(agents: figures.agents, named: false)
    }
    .lineLimit(1)
  }
}

private struct MediumAnalytics: View {
  let figures: WidgetSnapshot.Analytics.Figures
  let stale: Bool

  var body: some View {
    GeometryReader { space in
      HStack(alignment: .top, spacing: 16) {
        UsageCalendar(figures: figures).frame(width: min(space.size.width * 0.62, UsageCalendar.width(height: space.size.height, weeks: figures.weeks.count)))
        VStack(alignment: .leading, spacing: 0) {
          UsageTotal(figures: figures, stale: stale)
          Text("Past 7 days").font(.caption).foregroundStyle(Ink.ink2)
          Spacer(minLength: 4)
          Text(figures.quarter.total).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(stale ? Ink.ink3 : Ink.ink)
          Text("Past 90 days").font(.caption).foregroundStyle(Ink.ink2)
          Text(figures.quarter.active).font(.caption).foregroundStyle(Ink.ink3)
        }
        .lineLimit(1).minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }
    }
  }
}

private struct LargeAnalytics: View {
  let figures: WidgetSnapshot.Analytics.Figures
  let stale: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 0) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          UsageTotal(figures: figures, stale: stale, font: .title)
          Text("Past 7 days").font(.caption).foregroundStyle(Ink.ink2)
        }
        Text(figures.details.joined(separator: " · ")).font(.caption).foregroundStyle(Ink.ink3).padding(.bottom, 8)
        UsageSplit(agents: figures.agents)
      }
      HStack(alignment: .top, spacing: 12) {
        UsageCalendar(figures: figures)
        VStack(alignment: .leading, spacing: 0) {
          Text(figures.quarter.total).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(stale ? Ink.ink3 : Ink.ink)
          Text("Past 90 days").font(.caption).foregroundStyle(Ink.ink2)
          Text(figures.quarter.active).font(.caption).foregroundStyle(Ink.ink3)
          if let busiest = figures.quarter.busiest {
            Text("Busiest day").font(.caption).foregroundStyle(Ink.ink2).padding(.top, 8)
            Text(busiest).font(.caption.monospacedDigit()).foregroundStyle(Ink.ink3)
          }
        }
        .fixedSize()
      }
      .frame(maxHeight: .infinity)
      VStack(spacing: 6) {
        ForEach(figures.models, id: \.name) { model in
          HStack(spacing: 6) {
            ProviderLogo(provider: model.provider, size: 12)
            Text(model.name).foregroundStyle(Ink.ink2)
            Spacer(minLength: 8)
            Text(model.value).monospacedDigit().foregroundStyle(Ink.ink)
          }
          .font(.caption)
        }
      }
    }
    .lineLimit(1)
  }
}

struct AnalyticsView: View {
  let entry: SnapshotEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let analytics = entry.snapshot.analytics?.first { $0.computerId == entry.computer?.id }
    let stale = analytics?.isStale(at: entry.date) ?? false
    VStack(alignment: .leading, spacing: 8) {
      UsageHeader(page: .analytics, widget: entry.usage?.widget, note: note(analytics, stale: stale))
      if let figures = entry.metric == .tokens ? analytics?.tokens : analytics?.cost {
        switch family {
        case .systemMedium: MediumAnalytics(figures: figures, stale: stale)
        case .systemLarge: LargeAnalytics(figures: figures, stale: stale)
        default: SmallAnalytics(figures: figures, stale: stale, computer: computer)
        }
      } else {
        EmptyNote(text: "Open Milagre to show this computer's usage here.")
      }
    }
    .widgetURL(WidgetLink.planUsage(computer: entry.computer?.id, tokens: true))
  }

  private var computer: String? { entry.severalComputers ? entry.computer?.name : nil }

  private func note(_ analytics: WidgetSnapshot.Analytics?, stale: Bool) -> String? {
    let age = stale ? analytics.map { Clock.ago($0.readAt, at: entry.date) } : nil
    let notes = [family == .systemSmall ? nil : computer, age].compactMap { $0 }
    return notes.isEmpty ? nil : notes.joined(separator: " · ")
  }
}

struct AnalyticsWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreAnalytics", intent: AnalyticsConfiguration.self, provider: AnalyticsProvider()) { entry in
      UsageView(entry: entry).milagrePage()
    }
    .configurationDisplayName("Analytics")
    .description("What a computer's agents used in the past 7 and 90 days, as cost at API prices or as tokens.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}
