import AppIntents
import SwiftUI
import WidgetKit

extension SnapshotEntry {
  var computer: WidgetSnapshot.Computer? { snapshot.computers.first }
}

private extension SnapshotEntry {
  var online: Bool { computer?.online ?? true }
  var newest: WidgetSnapshot.Chat? { snapshot.needsYou.first ?? snapshot.running.first }
  var runningCount: Int { computer?.running ?? snapshot.running.count }
  var needsYouCount: Int { computer?.needsYou ?? snapshot.needsYou.count }
  var tapURL: URL? { newest.flatMap { WidgetLink.url($0.url) } ?? WidgetLink.home }
}

struct EmptyNote: View {
  var text: String
  var body: some View { Text(text).font(.footnote).foregroundStyle(Ink.ink3).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading) }
}

struct RunningNowView: View {
  let entry: SnapshotEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 6) {
        MilagreMark().fill(Ink.ink).frame(width: 14, height: 14)
        Text(entry.computer?.name ?? "Milagre").font(.caption.weight(.medium)).foregroundStyle(Ink.ink3).lineLimit(1)
      }
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text("\(entry.runningCount)").font(.title.weight(.semibold)).foregroundStyle(entry.online ? Ink.ink : Ink.ink3)
        Text("running").font(.subheadline).foregroundStyle(Ink.ink2)
      }
      if entry.needsYouCount > 0 {
        Text("\(entry.needsYouCount) need\(entry.needsYouCount == 1 ? "s" : "") you").font(.footnote.weight(.medium)).foregroundStyle(entry.online ? Ink.orangeInk : Ink.ink3)
      }
      Spacer(minLength: 4)
      if let chat = entry.newest {
        Text(chat.name).font(.footnote.weight(.semibold)).foregroundStyle(entry.online ? Ink.ink : Ink.ink3).lineLimit(entry.needsYouCount > 0 ? 1 : 2)
        Text(chat.status == "needs-you" ? "Needs you · \(Clock.elapsed(since: chat.since, at: entry.date))" : "\(chat.provider) · \(Clock.elapsed(since: chat.since, at: entry.date))")
          .font(.caption).foregroundStyle(Status.text(chat.status, online: entry.online)).lineLimit(1)
      } else {
        Text("Nothing running").font(.footnote).foregroundStyle(Ink.ink3)
      }
      Text(entry.computer.map { $0.online ? Clock.updated($0.seenAt, at: entry.date) : "Offline" } ?? Clock.updated(0, at: entry.date))
        .font(.caption2).foregroundStyle(Ink.ink3).lineLimit(1)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(entry.tapURL)
  }
}

struct WorktreeRow: View {
  let worktree: WidgetSnapshot.Worktree
  let online: Bool
  var body: some View {
    Link(destination: WidgetLink.url(worktree.url) ?? WidgetLink.home!) {
      HStack(spacing: 8) {
        StatusDot(color: Status.dot(worktree.status, online: online))
        VStack(alignment: .leading, spacing: 0) {
          Text(worktree.branch).font(.footnote.weight(.semibold)).foregroundStyle(online ? Ink.ink : Ink.ink3).lineLimit(1)
          Text("\(worktree.project) · \(Status.label(worktree.status))").font(.caption2).foregroundStyle(Status.text(worktree.status, online: online)).lineLimit(1)
        }
        Spacer(minLength: 4)
        if worktree.added > 0 || worktree.removed > 0 {
          HStack(spacing: 4) {
            Text("+\(worktree.added)").foregroundStyle(online ? Ink.greenInk : Ink.ink3)
            Text("−\(worktree.removed)").foregroundStyle(online ? Ink.redInk : Ink.ink3)
          }
          .font(.caption.weight(.medium).monospacedDigit())
        }
      }
    }
  }
}

struct WorktreesView: View {
  let entry: SnapshotEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      MarkHeader(title: entry.computer?.name ?? "Worktrees", computer: entry.computer, date: entry.date)
      if entry.worktrees.isEmpty {
        EmptyNote(text: "Open Milagre to show your Worktrees here.")
      } else {
        ForEach(entry.worktrees, id: \.id) { worktree in WorktreeRow(worktree: worktree, online: entry.online) }
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct ChatRow: View {
  let chat: WidgetSnapshot.Chat
  let online: Bool
  let date: Date
  var body: some View {
    Link(destination: WidgetLink.url(chat.url) ?? WidgetLink.home!) {
      HStack(spacing: 8) {
        StatusDot(color: Status.dot(chat.status, online: online))
        VStack(alignment: .leading, spacing: 0) {
          Text(chat.name).font(.footnote.weight(.semibold)).foregroundStyle(online ? Ink.ink : Ink.ink3).lineLimit(1)
          Text([chat.provider, chat.detail].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption2).foregroundStyle(Ink.ink3).lineLimit(1)
        }
        Spacer(minLength: 4)
        Text(chat.status == "needs-you" ? "Needs you" : Clock.elapsed(since: chat.since, at: date))
          .font(.caption.weight(.medium).monospacedDigit()).foregroundStyle(Status.text(chat.status, online: online))
      }
    }
  }
}

struct QuickActionLabel: View {
  var title: String
  var symbol: String
  var body: some View {
    Label(title, systemImage: symbol).font(.caption.weight(.semibold)).foregroundStyle(Ink.ink).lineLimit(1)
      .frame(maxWidth: .infinity, minHeight: 32).background(Ink.field, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
  }
}

struct OverviewView: View {
  let entry: SnapshotEntry
  private var project: ProjectEntity? { entry.snapshot.projects.first.map { ProjectEntity($0, in: entry.snapshot) } }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      MarkHeader(title: entry.computer?.name ?? "Milagre", computer: entry.computer, date: entry.date)
      if entry.snapshot.computers.isEmpty {
        EmptyNote(text: "Open Milagre to show your computers here.")
      } else {
        if !entry.snapshot.needsYou.isEmpty {
          Text("Needs you").font(.caption.weight(.medium)).foregroundStyle(Ink.ink3)
          ForEach(entry.snapshot.needsYou.prefix(2), id: \.id) { chat in ChatRow(chat: chat, online: entry.online, date: entry.date) }
        }
        Text("Running").font(.caption.weight(.medium)).foregroundStyle(Ink.ink3)
        if entry.snapshot.running.isEmpty {
          Text("Nothing running").font(.footnote).foregroundStyle(Ink.ink3)
        }
        ForEach(entry.snapshot.running.prefix(entry.snapshot.needsYou.isEmpty ? 5 : 3), id: \.id) { chat in ChatRow(chat: chat, online: entry.online, date: entry.date) }
        Spacer(minLength: 0)
      }
      HStack(spacing: 6) {
        Button(intent: NewChatIntent(project: project)) { QuickActionLabel(title: "New Chat", symbol: "plus") }
        Button(intent: OpenNeedsYouIntent()) { QuickActionLabel(title: "Needs you", symbol: "bell") }
        Button(intent: VoicePromptIntent(project: project)) { QuickActionLabel(title: "Dictate", symbol: "mic") }
      }
      .buttonStyle(.plain)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct AccessoryView: View {
  let entry: SnapshotEntry
  @Environment(\.widgetFamily) private var family
  var body: some View {
    Group {
      if family == .accessoryCircular {
        ZStack {
          AccessoryWidgetBackground()
          VStack(spacing: 0) {
            Text("\(entry.runningCount)").font(.title3.weight(.semibold))
            Text(entry.needsYouCount > 0 ? "\(entry.needsYouCount) waiting" : "running").font(.caption2).widgetAccentable()
          }
        }
        .accessibilityLabel("\(entry.runningCount) running, \(entry.needsYouCount) waiting for you")
      } else {
        VStack(alignment: .leading, spacing: 0) {
          if let chat = entry.snapshot.needsYou.first {
            Text("Needs you").font(.headline).widgetAccentable()
            Text(chat.name).font(.footnote).lineLimit(1)
          } else {
            Text("\(entry.runningCount) running").font(.headline).widgetAccentable()
            Text(entry.snapshot.running.first?.name ?? "Nothing running").font(.footnote).lineLimit(1)
          }
          Text(entry.computer.map { $0.online ? "\($0.name) · \(Clock.updated($0.seenAt, at: entry.date))" : "\($0.name) · Offline" } ?? "Open Milagre")
            .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .widgetURL(entry.tapURL)
  }
}
