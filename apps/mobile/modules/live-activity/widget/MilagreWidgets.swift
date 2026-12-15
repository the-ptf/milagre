import AppIntents
import SwiftUI
import WidgetKit

struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshot
  var accounts: [WidgetSnapshot.Account] = []
  var worktrees: [WidgetSnapshot.Worktree] { Array(snapshot.worktrees.prefix(3)) }
}

private func refreshing(_ snapshot: WidgetSnapshot, accounts: [WidgetSnapshot.Account] = []) -> Timeline<SnapshotEntry> {
  let now = Date()
  let minutes = Array(0..<15) + Array(stride(from: 15, through: 120, by: 5))
  return Timeline(entries: minutes.map { SnapshotEntry(date: now.addingTimeInterval(Double($0) * 60), snapshot: snapshot, accounts: accounts) }, policy: .atEnd)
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
    ]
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

struct AccountsProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { example() }
  func snapshot(for configuration: AccountsConfiguration, in context: Context) async -> SnapshotEntry {
    let loaded = WidgetSnapshot.load()
    if context.isPreview && loaded.accounts?.isEmpty ?? true { return example() }
    let picked = pick(loaded, configuration)
    return SnapshotEntry(date: Date(), snapshot: picked.snapshot, accounts: picked.accounts)
  }
  func timeline(for configuration: AccountsConfiguration, in context: Context) async -> Timeline<SnapshotEntry> {
    let picked = pick(WidgetSnapshot.load(), configuration)
    return refreshing(picked.snapshot, accounts: picked.accounts)
  }
  private func example() -> SnapshotEntry {
    let snapshot = sample()
    return SnapshotEntry(date: Date(), snapshot: snapshot, accounts: snapshot.accounts ?? [])
  }
  private func pick(_ snapshot: WidgetSnapshot, _ configuration: AccountsConfiguration) -> (snapshot: WidgetSnapshot, accounts: [WidgetSnapshot.Account]) {
    snapshot.picking(accounts: (configuration.accounts ?? []).map(\.id), on: (configuration.computers ?? []).map(\.id))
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
      RunningNowView(entry: entry).containerBackground(Ink.page, for: .widget)
    }
    .configurationDisplayName("Running now")
    .description("How many agents are running, what needs you, and the newest Chat.")
    .supportedFamilies([.systemSmall])
  }
}

struct WorktreesWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreWorktrees", intent: WorktreesConfiguration.self, provider: WorktreesProvider()) { entry in
      WorktreesView(entry: entry).containerBackground(Ink.page, for: .widget)
    }
    .configurationDisplayName("Worktrees")
    .description("Three Worktrees with their branch, status and changes.")
    .supportedFamilies([.systemMedium])
  }
}

struct OverviewWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "MilagreOverview", intent: ComputerConfiguration.self, provider: ComputerProvider()) { entry in
      OverviewView(entry: entry).containerBackground(Ink.page, for: .widget)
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
    CallAngeloWidget()
    if #available(iOS 18.0, *) { CallAngeloControl() }
  }
}
