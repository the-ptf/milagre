import AppIntents
import Foundation
#if !WIDGET_EXTENSION
import UIKit
internal import MilagreLiveActivity
#endif

@available(iOS 17.0, *)
struct ProjectEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
  static var defaultQuery = ProjectQuery()
  var id: String
  var name: String
  var computer: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(computer)") }
  init(_ project: WidgetSnapshot.Project, in snapshot: WidgetSnapshot) {
    id = project.id; name = project.name
    computer = snapshot.computers.first { $0.id == project.computerId }?.name ?? ""
  }
}

@available(iOS 17.0, *)
struct ProjectQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [ProjectEntity] {
    let snapshot = WidgetSnapshot.load()
    return snapshot.projects.filter { identifiers.contains($0.id) }.map { ProjectEntity($0, in: snapshot) }
  }
  func suggestedEntities() async throws -> [ProjectEntity] {
    let snapshot = WidgetSnapshot.load()
    return snapshot.projects.map { ProjectEntity($0, in: snapshot) }
  }
  func defaultResult() async -> ProjectEntity? { try? await suggestedEntities().first }
}

@available(iOS 17.0, *)
enum QuickAction {
  static func project(_ entity: ProjectEntity?) -> WidgetSnapshot.Project? {
    let snapshot = WidgetSnapshot.load()
    return snapshot.projects.first { $0.id == entity?.id } ?? snapshot.projects.first
  }

  @MainActor static func open(_ url: URL?) async {
    guard let url = url ?? WidgetLink.home else { return }
#if WIDGET_EXTENSION
    WidgetShare.saveRoute(url)
#else
    _ = await UIApplication.shared.open(url)
#endif
  }
}

@available(iOS 17.0, *)
struct NewChatIntent: AppIntent {
  static var title: LocalizedStringResource = "New Chat"
  static var description = IntentDescription("Opens a new Chat in a Project on your computer.")
  static var openAppWhenRun = true
  @available(iOS 26.0, *) static var supportedModes: IntentModes { .foreground }
  @Parameter(title: "Project") var project: ProjectEntity?
  init() {}
  init(project: ProjectEntity?) { self.project = project }
  func perform() async throws -> some IntentResult {
    await QuickAction.open(QuickAction.project(project).flatMap { WidgetLink.url($0.url) })
    return .result()
  }
}

@available(iOS 17.0, *)
struct VoicePromptIntent: AppIntent {
  static var title: LocalizedStringResource = "Dictate a New Chat"
  static var description = IntentDescription("Opens a new Chat in a Project and starts dictation.")
  static var openAppWhenRun = true
  @available(iOS 26.0, *) static var supportedModes: IntentModes { .foreground }
  @Parameter(title: "Project") var project: ProjectEntity?
  init() {}
  init(project: ProjectEntity?) { self.project = project }
  func perform() async throws -> some IntentResult {
    await QuickAction.open(QuickAction.project(project).flatMap { WidgetLink.url($0.url, voice: true) })
    return .result()
  }
}

@available(iOS 17.0, *)
struct OpenNeedsYouIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Needs You"
  static var description = IntentDescription("Opens the Chat that has waited longest for your answer or approval.")
  static var openAppWhenRun = true
  @available(iOS 26.0, *) static var supportedModes: IntentModes { .foreground }
  func perform() async throws -> some IntentResult {
    await QuickAction.open(WidgetSnapshot.load().needsYou.first.flatMap { WidgetLink.url($0.url) })
    return .result()
  }
}
