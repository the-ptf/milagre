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
  var label: String?
  var displayRepresentation: DisplayRepresentation {
    guard let label else { return DisplayRepresentation(title: "\(name)") }
    return DisplayRepresentation(title: "\(name)", subtitle: "\(label)")
  }

  init(_ account: WidgetSnapshot.Account) {
    id = account.id
    name = account.name
    label = account.label == account.name ? nil : account.label
  }
}

struct AccountQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [AccountEntity] {
    let all = try await suggestedEntities()
    return identifiers.compactMap { id in all.first { $0.id == id } }
  }
  func suggestedEntities() async throws -> [AccountEntity] { (WidgetSnapshot.load().accounts ?? []).map(AccountEntity.init) }
}

struct SeveralComputers: DynamicOptionsProvider {
  func results() async throws -> [String] { WidgetSnapshot.load().computers.count > 1 ? ["yes"] : [] }
  func defaultResult() async -> String? { try? await results().first }
}

struct AccountOptions: DynamicOptionsProvider {
  @IntentParameterDependency<AccountsConfiguration>(\.$computers) var filter

  func results() async throws -> ItemCollection<AccountEntity> {
    let snapshot = WidgetSnapshot.load()
    let shown = filter?.computers.map(\.id) ?? []
    return ItemCollection(sections: snapshot.computers.filter { shown.isEmpty || shown.contains($0.id) }.map { computer in
      ItemSection("\(computer.name)", items: (snapshot.accounts ?? []).filter { $0.computerId == computer.id }.map { IntentItem(AccountEntity($0)) })
    })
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
  @Parameter(title: "Several computers", optionsProvider: SeveralComputers()) var several: String?
  @Parameter(title: "Computer") var computer: ComputerEntity?
  @Parameter(title: "Worktrees") var worktrees: [WorktreeEntity]?

  static var parameterSummary: some ParameterSummary {
    When(\.$several, .hasAnyValue) {
      Summary {
        \.$computer
        \.$worktrees
      }
    } otherwise: {
      Summary { \.$worktrees }
    }
  }
}

struct AccountsConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Accounts"
  static var description = IntentDescription("Shows the accounts you pick, or the ones of the computers you choose, or of the computer that was active most recently.")
  @Parameter(title: "Several computers", optionsProvider: SeveralComputers()) var several: String?
  @Parameter(title: "Computers") var computers: [ComputerEntity]?
  @Parameter(title: "Accounts", optionsProvider: AccountOptions()) var accounts: [AccountEntity]?

  static var parameterSummary: some ParameterSummary {
    When(\.$several, .hasAnyValue) {
      Summary {
        \.$computers
        \.$accounts
      }
    } otherwise: {
      Summary { \.$accounts }
    }
  }
}

enum UsageMetric: String, AppEnum {
  case cost, tokens
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Show"
  static var caseDisplayRepresentations: [UsageMetric: DisplayRepresentation] = [.cost: "Cost", .tokens: "Tokens"]
}

struct AnalyticsConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Analytics"
  static var description = IntentDescription("Shows what the computer you pick used, or the one that was active most recently.")
  @Parameter(title: "Several computers", optionsProvider: SeveralComputers()) var several: String?
  @Parameter(title: "Computer") var computer: ComputerEntity?
  @Parameter(title: "Show", default: .cost) var metric: UsageMetric

  static var parameterSummary: some ParameterSummary {
    When(\.$several, .hasAnyValue) {
      Summary {
        \.$computer
        \.$metric
      }
    } otherwise: {
      Summary { \.$metric }
    }
  }
}
