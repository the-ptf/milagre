import AppIntents
import WidgetKit

struct ComputerEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Computer"
  static var defaultQuery = ComputerQuery()
  var id: String
  var name: String
  var state: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(state)") }
}

struct ComputerQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [ComputerEntity] {
    try await suggestedEntities().filter { identifiers.contains($0.id) }
  }
  func suggestedEntities() async throws -> [ComputerEntity] {
    WidgetSnapshot.load().computers.map { computer in
      let state = computer.online ? "Online · \(computer.running) running" : "Offline"
      return ComputerEntity(id: computer.id, name: computer.name, state: state)
    }
  }
}

struct WorktreeEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Worktree"
  static var defaultQuery = WorktreeQuery()
  var id: String
  var branch: String
  var place: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(branch)", subtitle: "\(place)") }
}

struct WorktreeQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [WorktreeEntity] {
    try await suggestedEntities().filter { identifiers.contains($0.id) }
  }
  func suggestedEntities() async throws -> [WorktreeEntity] {
    let snapshot = WidgetSnapshot.load()
    return snapshot.worktrees.map { worktree in
      let computer = snapshot.computers.first { $0.id == worktree.computerId }?.name ?? ""
      return WorktreeEntity(id: worktree.id, branch: worktree.branch, place: [worktree.project, computer].filter { !$0.isEmpty }.joined(separator: " · "))
    }
  }
}

struct AccountEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Account"
  static var defaultQuery = AccountQuery()
  var id: String
  var name: String
  var place: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(place)") }
}

struct AccountQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [AccountEntity] {
    let all = try await suggestedEntities()
    return identifiers.compactMap { id in all.first { $0.id == id } }
  }
  func suggestedEntities() async throws -> [AccountEntity] {
    let snapshot = WidgetSnapshot.load()
    return (snapshot.accounts ?? []).map { account in
      let computer = snapshot.computers.first { $0.id == account.computerId }?.name ?? ""
      return AccountEntity(id: account.id, name: account.name, place: [account.label == account.name ? "" : account.label, computer].filter { !$0.isEmpty }.joined(separator: " · "))
    }
  }
}

struct ComputerConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Computer"
  static var description = IntentDescription("Shows the computer you pick, or the one that was active most recently.")
  @Parameter(title: "Computer") var computer: ComputerEntity?
}

struct WorktreesConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Worktrees"
  static var description = IntentDescription("Shows the Worktrees you pick, or the three that were active most recently.")
  @Parameter(title: "Computer") var computer: ComputerEntity?
  @Parameter(title: "Worktrees") var worktrees: [WorktreeEntity]?
}

struct AccountsConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Accounts"
  static var description = IntentDescription("Shows the accounts you pick, or the ones of the computer that was active most recently.")
  @Parameter(title: "Computer") var computer: ComputerEntity?
  @Parameter(title: "Accounts") var accounts: [AccountEntity]?
}
