import AppIntents

@available(iOS 17.0, *)
struct CallAngeloIntent: AppIntent {
  static var title: LocalizedStringResource = "Call Angelo"
  static var description = IntentDescription("Opens Angelo and starts a voice call.")
  static var openAppWhenRun = true
  @available(iOS 26.0, *) static var supportedModes: IntentModes { .foreground }
  func perform() async throws -> some IntentResult {
    QuickAction.open(WidgetLink.callAngelo)
    return .result()
  }
}

#if !WIDGET_EXTENSION
@available(iOS 17.0, *)
struct MilagreShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: CallAngeloIntent(),
      phrases: ["Call Angelo in \(.applicationName)", "Call Angelo on \(.applicationName)", "Talk to Angelo in \(.applicationName)"],
      shortTitle: "Call Angelo",
      systemImageName: "phone.and.waveform.fill"
    )
  }
}
#endif
