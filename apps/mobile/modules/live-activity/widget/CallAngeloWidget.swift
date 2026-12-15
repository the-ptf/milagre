import AppIntents
import SwiftUI
import UIKit
import WidgetKit

struct AngeloLook: Codable {
  var name: String
  var color: String
  var ink: String
  var backed: Bool
  var image: Data?

  static let fallback = AngeloLook(name: "Angelo", color: "#3e9afd", ink: "#ffffff", backed: false, image: nil)
  static func load() -> AngeloLook {
    guard let data = WidgetShare.read(.angelo), let look = try? JSONDecoder().decode(AngeloLook.self, from: data) else { return .fallback }
    return look
  }
  var call: String { "Call \(name)" }
}

struct AngeloEntry: TimelineEntry {
  let date: Date
  let look: AngeloLook
}

struct AngeloProvider: TimelineProvider {
  func placeholder(in context: Context) -> AngeloEntry { AngeloEntry(date: Date(), look: .fallback) }
  func getSnapshot(in context: Context, completion: @escaping (AngeloEntry) -> Void) { completion(AngeloEntry(date: Date(), look: .load())) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<AngeloEntry>) -> Void) {
    completion(Timeline(entries: [AngeloEntry(date: Date(), look: .load())], policy: .never))
  }
}

struct AngeloMascot: View {
  let look: AngeloLook
  var body: some View {
    Group {
      if let image = look.image.flatMap(UIImage.init(data:)) {
        Image(uiImage: image).resizable().fullColorWhenTinted().scaledToFit()
      } else {
        MilagreMark().fill(Ink.ink).padding(8)
      }
    }
    .background(look.backed ? Ink.disc : .clear, in: Circle())
    .accessibilityHidden(true)
  }
}

struct CallDisc: View {
  let look: AngeloLook
  @Environment(\.widgetRenderingMode) private var mode
  var body: some View {
    let tinted = mode == .accented
    Image(systemName: "waveform").font(.callout.weight(.semibold)).foregroundStyle(tinted ? .white : Ink.hex(look.ink))
      .frame(width: 36, height: 36).background(tinted ? .white.opacity(0.25) : Ink.hex(look.color), in: Circle()).widgetAccentable()
  }
}

private extension Image {
  @ViewBuilder func fullColorWhenTinted() -> some View {
    if #available(iOS 18.0, *) { widgetAccentedRenderingMode(.fullColor) } else { self }
  }
}

struct CallAngeloView: View {
  let look: AngeloLook
  @Environment(\.widgetFamily) private var family
  var body: some View {
    Button(intent: CallAngeloIntent()) {
      Group {
        if family == .accessoryCircular {
          ZStack {
            AccessoryWidgetBackground()
            Image(systemName: "phone.and.waveform.fill").font(.title2).widgetAccentable().accessibilityLabel(look.call)
          }
        } else {
          card
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(look.call)
    }
    .buttonStyle(.plain)
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top) {
        AngeloMascot(look: look).frame(width: 64, height: 64).padding(.leading, -6).padding(.top, -4)
        Spacer(minLength: 0)
        CallDisc(look: look)
      }
      Spacer(minLength: 8)
      Text("Call").font(.footnote).foregroundStyle(Ink.ink3)
      Text(look.name).font(.title3.weight(.semibold)).foregroundStyle(Ink.ink).lineLimit(1).minimumScaleFactor(0.7)
    }
    .padding(16)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .contentShape(Rectangle())
  }
}

struct CallAngeloWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: WidgetShare.angeloKind, provider: AngeloProvider()) { entry in
      CallAngeloView(look: entry.look).containerBackground(Ink.page, for: .widget)
    }
    .configurationDisplayName("Call Angelo")
    .description("Opens Angelo and starts a voice call.")
    .supportedFamilies([.systemSmall, .accessoryCircular])
    .contentMarginsDisabled()
  }
}

@available(iOS 18.0, *)
struct CallAngeloControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: WidgetShare.angeloControlKind) {
      ControlWidgetButton(action: CallAngeloIntent()) {
        Label(AngeloLook.load().call, systemImage: "phone.and.waveform.fill")
      }
    }
    .displayName("Call Angelo")
    .description("Opens Angelo and starts a voice call.")
  }
}
