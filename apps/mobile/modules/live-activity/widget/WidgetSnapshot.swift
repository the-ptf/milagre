import Foundation
import os
import SwiftUI
#if !WIDGET_EXTENSION
internal import MilagreLiveActivity
#endif

struct WidgetSnapshot: Codable {
  struct Computer: Codable, Hashable { var id: String; var name: String; var online: Bool; var seenAt: Double; var running: Int; var needsYou: Int }
  struct Project: Codable, Hashable { var id: String; var computerId: String; var name: String; var lastAt: Double; var url: String }
  struct Worktree: Codable, Hashable {
    var id: String; var computerId: String; var project: String; var branch: String; var status: String
    var added: Int; var removed: Int; var lastAt: Double; var url: String
  }
  struct Chat: Codable, Hashable {
    var id: String; var computerId: String; var project: String; var branch: String; var title: String
    var provider: String; var status: String; var since: Double; var url: String
    var name: String { title.isEmpty ? project : title }
    var detail: String { title.isEmpty ? branch : [project, branch].filter { !$0.isEmpty }.joined(separator: " · ") }
  }
  struct Account: Codable, Hashable {
    struct Limit: Codable, Hashable { var label: String?; var used: Double; var tone: String; var resetsAt: Double? }
    static let staleAfter: Double = 60 * 60_000
    var id: String; var computerId: String; var provider: String; var name: String; var label: String
    var limits: [Limit]; var readAt: Double; var failed: Bool

    func openLimits(at now: Date) -> [Limit] {
      limits.filter { ($0.resetsAt ?? .infinity) > now.timeIntervalSince1970 * 1000 }.sorted { $0.used > $1.used }
    }
    func limit(at now: Date) -> Limit? { openLimits(at: now).first }
    func isStale(at now: Date, online: Bool) -> Bool {
      let reset = !limits.isEmpty && limit(at: now) == nil
      return !online || failed || reset || now.timeIntervalSince1970 * 1000 - readAt >= Self.staleAfter
    }
  }
  struct Analytics: Codable, Hashable {
    struct Agent: Codable, Hashable { var provider: String; var name: String; var color: String; var value: String; var share: Double }
    struct Week: Codable, Hashable { var month: String?; var levels: [Int] }
    struct Quarter: Codable, Hashable { var total: String; var active: String; var busiest: String? }
    struct Model: Codable, Hashable { var provider: String; var name: String; var value: String }
    struct Figures: Codable, Hashable {
      var total: String; var unit: String?; var details: [String]
      var agents: [Agent]; var weeks: [Week]; var quarter: Quarter; var models: [Model]
    }
    static let staleAfter: Double = 60 * 60_000
    var computerId: String; var readAt: Double; var cost: Figures; var tokens: Figures

    func isStale(at now: Date) -> Bool { now.timeIntervalSince1970 * 1000 - readAt >= Self.staleAfter }
  }
  struct Theme: Codable, Hashable {
    var mode: String; var light: [String: String]; var dark: [String: String]
    var scheme: ColorScheme? { mode == "dark" ? .dark : mode == "light" ? .light : nil }
  }
  var version: Int
  var updatedAt: Double
  var hideTitles: Bool
  var computers: [Computer]
  var projects: [Project]
  var worktrees: [Worktree]
  var running: [Chat]
  var needsYou: [Chat]
  var accounts: [Account]?
  var analytics: [Analytics]?
  var theme: Theme?

  static let empty = WidgetSnapshot(version: 1, updatedAt: 0, hideTitles: false, computers: [], projects: [], worktrees: [], running: [], needsYou: [])

  private static let loadedTheme = OSAllocatedUnfairLock<Theme?>(initialState: nil)
  static var shownTheme: Theme? { loadedTheme.withLock { $0 } }

  static func load() -> WidgetSnapshot {
    guard let data = WidgetShare.read(.snapshot), let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data), snapshot.version == 1 else { return .empty }
    loadedTheme.withLock { $0 = snapshot.theme }
    return snapshot
  }

  func computer(_ id: String?) -> Computer? {
    computers.first { $0.id == id } ?? computers.first
  }

  func scoped(to id: String?) -> WidgetSnapshot {
    guard let computer = computer(id) else { return self }
    var scoped = self
    scoped.computers = [computer]
    scoped.projects = projects.filter { $0.computerId == computer.id }
    scoped.worktrees = worktrees.filter { $0.computerId == computer.id }
    scoped.running = running.filter { $0.computerId == computer.id }
    scoped.needsYou = needsYou.filter { $0.computerId == computer.id }
    scoped.accounts = accounts?.filter { $0.computerId == computer.id }
    scoped.analytics = analytics?.filter { $0.computerId == computer.id }
    return scoped
  }

  func picking(accounts ids: [String], on computerIds: [String]) -> (snapshot: WidgetSnapshot, accounts: [Account]) {
    let all = accounts ?? []
    let picks = ids.compactMap { id in all.first { $0.id == id } }
    let chosen = picks.isEmpty ? computerIds.flatMap { id in all.filter { $0.computerId == id } } : picks
    guard let first = chosen.first else {
      let scoped = scoped(to: computerIds.first)
      return (scoped, scoped.accounts ?? [])
    }
    var picked = self
    let shown = Set(chosen.map(\.computerId))
    picked.computers = computers.filter { $0.id == first.computerId } + computers.filter { $0.id != first.computerId && shown.contains($0.id) }
    return (picked, chosen)
  }
}

enum WidgetLink {
  static func url(_ string: String, voice: Bool = false) -> URL? {
    guard var parts = URLComponents(string: string) else { return nil }
    if voice { parts.queryItems = (parts.queryItems ?? []) + [URLQueryItem(name: "voice", value: "1")] }
    return parts.url
  }
  static func planUsage(computer: String?, tokens: Bool = false) -> URL? {
    var parts = URLComponents(string: "milagre://plan-usage")
    let items = [computer.map { URLQueryItem(name: "computer", value: $0) }, tokens ? URLQueryItem(name: "show", value: "tokens") : nil].compactMap { $0 }
    if !items.isEmpty { parts?.queryItems = items }
    return parts?.url
  }
  static let home = URL(string: "milagre://projects")
  static let callAngelo = URL(string: "milagre://call-angelo")
}
