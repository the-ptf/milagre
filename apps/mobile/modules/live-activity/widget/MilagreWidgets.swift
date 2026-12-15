import AppIntents
import SwiftUI
import WidgetKit

struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshot
  var accounts: [WidgetSnapshot.Account] = []
  var usage: UsageChoice?
  var metric = UsageMetric.cost
  var severalComputers = false
  var worktrees: [WidgetSnapshot.Worktree] { Array(snapshot.worktrees.prefix(3)) }
}

private func refreshing(_ snapshot: WidgetSnapshot) -> Timeline<SnapshotEntry> { refreshing { SnapshotEntry(date: $0, snapshot: snapshot) } }

private func refreshing(_ entry: (Date) -> SnapshotEntry) -> Timeline<SnapshotEntry> {
  let now = Date()
  let minutes = Array(0..<15) + Array(stride(from: 15, through: 120, by: 5))
  return Timeline(entries: minutes.map { entry(now.addingTimeInterval(Double($0) * 60)) }, policy: .atEnd)
}

private func sample() -> WidgetSnapshot {
  let now = Date().timeIntervalSince1970 * 1000
  let computer = WidgetSnapshot.Computer(id: "sample", name: "Studio", online: true, seenAt: now, running: 2, needsYou: 1)
  let chat = { (title: String, branch: String, status: String, minutes: Double) in
    WidgetSnapshot.Chat(id: title, computerId: "sample", project: "app", branch: branch, title: title, provider: "Claude", status: status, since: now - minutes * 60_000, url: "milagre://projects")
  }
  let worktree = { (branch: String, status: String, added: Int, removed: Int) in
    WidgetSnapshot.Worktree(id: branch, computerId: "sample", project: "app", branch: branch, status: status, added: added, removed: removed, lastAt: now, url: "milagre://projects")
  }
  let account = { (provider: String, name: String, limits: [(String, Double, String, Double)]) in
    WidgetSnapshot.Account(
      id: provider, computerId: "sample", provider: provider, name: name, label: name,
      limits: limits.map { WidgetSnapshot.Account.Limit(label: $0.0, used: $0.1, tone: $0.2, resetsAt: now + $0.3 * 60 * 60_000) }, readAt: now, failed: false)
  }
  let figures = { (total: String, quarter: String, values: [String]) in
    WidgetSnapshot.Analytics.Figures(
      total: total, unit: total.hasPrefix("$") ? nil : "tokens", details: [total.hasPrefix("$") ? "214M tokens" : "$86.40", "1.9k requests", "96% from cache"],
      agents: [.init(provider: "claude", name: "Claude", color: "#D4704F", value: values[0], share: 0.75), .init(provider: "codex", name: "Codex", color: "#6A86FF", value: values[1], share: 0.25)],
      weeks: (0..<13).map { week in .init(month: [0: "Sep", 4: "Oct", 8: "Nov"][week], levels: (0..<7).map { day in day > 4 ? 0 : (week * 5 + day * 7 + week * day) % 6 }) },
      quarter: .init(total: quarter, active: "54 active days", busiest: "Nov 18"),
      models: zip(["claude-opus-5-5", "gpt-6.2-sol", "claude-sonnet-5-5"], values).map { .init(provider: $0.hasPrefix("gpt") ? "codex" : "claude", name: $0, value: $1) })
  }
  return WidgetSnapshot(
    version: 1, updatedAt: now, hideTitles: false, computers: [computer],
    projects: [WidgetSnapshot.Project(id: "app", computerId: "sample", name: "app", lastAt: now, url: "milagre://projects")],
    worktrees: [worktree("login-redirect", "running", 42, 7), worktree("settings-search", "needs-you", 12, 3), worktree("main", "done", 0, 0)],
    running: [chat("Fix the login redirect", "login-redirect", "running", 12), chat("Index widget settings", "settings-search", "running", 31)],
    needsYou: [chat("Rename the export flag", "settings-search", "needs-you", 4)],
    accounts: [
      account("codex", "Codex", [("Session", 12, "normal", 3), ("Weekly", 34, "normal", 60)]),
      account("claude", "Claude", [("Session", 82, "warning", 2), ("Weekly", 41, "normal", 80)]),
      account("antigravity", "Antigravity", [("Weekly", 12, "normal", 90)]),
      account("grok", "Grok", []),
    ],
    analytics: [WidgetSnapshot.Analytics(computerId: "sample", readAt: now, cost: figures("$86.40", "$912", ["$64.80", "$21.60", "$6.70"]), tokens: figures("214M", "2.1B tokens", ["160M", "54M", "9M"]))]
  )
}

struct ComputerProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: Date(), snapshot: sample()) }
  func snapshot(for configuration: ComputerConfiguration, in context: Context) async -> SnapshotEntry {
    let loaded = WidgetSnapshot.load()
    return SnapshotEntry(date: Date(), snapshot: context.isPreview && loaded.computers.isEmpty ? sample() : loaded.scoped(to: configuration.computer?.id))
  }
  func timeline(for configuration: ComputerConfiguration, in context: Context) async -> Timeline<SnapshotEntry> {
    refreshing(WidgetSnapshot.load().scoped(to: configuration.computer?.id))
  }
}

private struct UsagePick {
  let home: UsagePage
  var accounts: [String] = []
  var computers: [String] = []
  var metric = UsageMetric.cost

  func entry(_ loaded: WidgetSnapshot, family: WidgetFamily, at date: Date = Date()) -> SnapshotEntry {
    let picked = loaded.picking(accounts: accounts, on: computers)
    return SnapshotEntry(
      date: date, snapshot: picked.snapshot, accounts: picked.accounts,
      usage: UsageChoice(home: home, family: "\(family)", choices: computers + accounts + [metric.rawValue]), metric: metric, severalComputers: loaded.computers.count > 1)
  }

  func example(family: WidgetFamily) -> SnapshotEntry { entry(sample(), family: family) }
}

struct AccountsProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { UsagePick(home: .accounts).example(family: context.family) }
  func snapshot(for configuration: AccountsConfiguration, in context: Context) async -> SnapshotEntry {
    let loaded = WidgetSnapshot.load()
    if context.isPreview && loaded.accounts?.isEmpty ?? true { return placeholder(in: context) }
    return pick(configuration).entry(loaded, family: context.family)
  }
  func timeline(for configuration: AccountsConfiguration, in context: Context) async -> Timeline<SnapshotEntry> {
    let loaded = WidgetSnapshot.load()
    return refreshing { pick(configuration).entry(loaded, family: context.family, at: $0) }
  }
  private func pick(_ configuration: AccountsConfiguration) -> UsagePick {
    UsagePick(home: .accounts, accounts: (configuration.accounts ?? []).map(\.id), computers: (configuration.computers ?? []).map(\.id))
  }
}

struct AnalyticsProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { UsagePick(home: .analytics).example(family: context.family) }
  func snapshot(for configuration: AnalyticsConfiguration, in context: Context) async -> SnapshotEntry {
    let loaded = WidgetSnapshot.load()
    if context.isPreview && loaded.analytics?.isEmpty ?? true { return placeholder(in: context) }
    return pick(configuration).entry(loaded, family: context.family)
  }
  func timeline(for configuration: AnalyticsConfiguration, in context: Context) async -> Timeline<SnapshotEntry> {
    let loaded = WidgetSnapshot.load()
    return refreshing { pick(configuration).entry(loaded, family: context.family, at: $0) }
  }
  private func pick(_ configuration: AnalyticsConfiguration) -> UsagePick {
    UsagePick(home: .analytics, computers: configuration.computer.map { [$0.id] } ?? [], metric: configuration.metric)
  }
}

struct WorktreesProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: Date(), snapshot: sample()) }
  func snapshot(for configuration: WorktreesConfiguration, in context: Context) async -> SnapshotEntry {
    let loaded = WidgetSnapshot.load()
    return SnapshotEntry(date: Date(), snapshot: context.isPreview && loaded.computers.isEmpty ? sample() : pick(loaded, configuration))
  }
  func timeline(for configuration: WorktreesConfiguration, in context: Context) async -> Timeline<SnapshotEntry> {
    refreshing(pick(WidgetSnapshot.load(), configuration))
  }
  private func pick(_ snapshot: WidgetSnapshot, _ configuration: WorktreesConfiguration) -> WidgetSnapshot {
    let chosen = (configuration.worktrees ?? []).compactMap { entity in snapshot.worktrees.first { $0.id == entity.id } }
    var scoped = snapshot.scoped(to: chosen.first?.computerId ?? configuration.computer?.id)
    if !chosen.isEmpty { scoped.worktrees = chosen }
    return scoped
  }
}

struct RunningNowWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreRunningNow", intent: ComputerConfiguration.self, provider: ComputerProvider()) { entry in
      RunningNowView(entry: entry).milagrePage()
    }
    .configurationDisplayName("Running now")
    .description("How many agents are running, what needs you, and the newest Chat.")
    .supportedFamilies([.systemSmall])
  }
}

struct WorktreesWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreWorktrees", intent: WorktreesConfiguration.self, provider: WorktreesProvider()) { entry in
      WorktreesView(entry: entry).milagrePage()
    }
    .configurationDisplayName("Worktrees")
    .description("Three Worktrees with their branch, status and changes.")
    .supportedFamilies([.systemMedium])
  }
}

struct OverviewWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreOverview", intent: ComputerConfiguration.self, provider: ComputerProvider()) { entry in
      OverviewView(entry: entry).milagrePage()
    }
    .configurationDisplayName("Overview")
    .description("Running Chats, what needs you, and quick actions.")
    .supportedFamilies([.systemLarge])
  }
}

struct LockScreenWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreLockScreen", intent: ComputerConfiguration.self, provider: ComputerProvider()) { entry in
      AccessoryView(entry: entry).containerBackground(.clear, for: .widget)
    }
    .configurationDisplayName("Milagre")
    .description("Running agents, or the Chat that needs you.")
    .supportedFamilies([.accessoryCircular, .accessoryRectangular])
  }
}

@main struct MilagreWidgets: WidgetBundle {
  var body: some Widget {
    AgentActivityWidget()
    RunningNowWidget()
    WorktreesWidget()
    OverviewWidget()
    LockScreenWidget()
    AccountsWidget()
    AnalyticsWidget()
    CallAngeloWidget()
    if #available(iOS 18.0, *) { CallAngeloControl() }
  }
}
