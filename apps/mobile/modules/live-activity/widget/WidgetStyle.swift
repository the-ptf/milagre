import SwiftUI
import UIKit

enum Ink {
  private static func pair(_ name: String, _ light: UInt32, _ dark: UInt32, darkName: String? = nil) -> Color {
    let theme = WidgetSnapshot.shownTheme
    let light = theme?.light[name].flatMap(value) ?? light
    let dark = theme?.dark[darkName ?? name].flatMap(value) ?? dark
    return Color(UIColor { color($0.userInterfaceStyle == .dark ? dark : light) })
  }
  private static func color(_ hex: UInt32) -> UIColor {
    UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
  }
  private static func value(_ string: String) -> UInt32? { string.count == 7 ? UInt32(string.dropFirst(), radix: 16) : nil }
  static func hex(_ string: String) -> Color { Color(color(value(string) ?? 0)) }
  static var page: Color { pair("page", 0xf4f9fe, 0x0d1624) }
  static var field: Color { pair("field", 0xe8edf2, 0x212c3c) }
  static var disc: Color { pair("field", 0xe8edf2, 0x0d1624, darkName: "page") }
  static var ink: Color { pair("ink", 0x1c222b, 0xe9eff7) }
  static var ink2: Color { pair("ink2", 0x4b515a, 0xabb2bd) }
  static var ink3: Color { pair("ink3", 0x60656d, 0x939ca9) }
  static var ink4: Color { pair("ink4", 0x8c929a, 0x646c79) }
  static var green: Color { pair("green", 0x199a4d, 0x3cbb72) }
  static var greenInk: Color { pair("greenInk", 0x00792e, 0x3cbb72) }
  static var orange: Color { pair("orange", 0xef720d, 0xf68f3c) }
  static var orangeInk: Color { pair("orangeInk", 0xba4100, 0xf68f3c) }
  static var red: Color { pair("red", 0xe3474c, 0xee5c61) }
  static var redInk: Color { pair("redInk", 0xc62935, 0xfd696d) }
  static var accent: Color { pair("accent", 0x007df3, 0x3e9afd) }
}

private struct MilagreScheme: ViewModifier {
  @Environment(\.colorScheme) private var phone
  func body(content: Content) -> some View { content.environment(\.colorScheme, WidgetSnapshot.shownTheme?.scheme ?? phone) }
}

extension View {
  func milagrePage() -> some View {
    modifier(MilagreScheme()).containerBackground(for: .widget) { Ink.page.modifier(MilagreScheme()) }
  }
}

enum Status {
  static func dot(_ status: String, online: Bool = true) -> Color {
    guard online else { return Ink.ink4 }
    switch status {
    case "running": return Ink.green
    case "needs-you": return Ink.orange
    case "failed": return Ink.red
    default: return Ink.ink4
    }
  }
  static func label(_ status: String) -> String {
    switch status {
    case "running": return "Running"
    case "needs-you": return "Needs you"
    case "failed": return "Failed"
    case "done": return "Done"
    default: return "Idle"
    }
  }
  static func text(_ status: String, online: Bool = true) -> Color {
    guard online else { return Ink.ink3 }
    switch status {
    case "needs-you": return Ink.orangeInk
    case "failed": return Ink.redInk
    default: return Ink.ink3
    }
  }
}

enum Clock {
  static func minutes(since ms: Double, at now: Date) -> Int { max(0, Int((now.timeIntervalSince1970 * 1000 - ms) / 60_000)) }

  static func elapsed(since ms: Double, at now: Date) -> String {
    let total = minutes(since: ms, at: now)
    if total < 1 { return "<1m" }
    return total < 60 ? "\(total)m" : "\(total / 60)h \(total % 60)m"
  }

  static func updated(_ ms: Double, at now: Date) -> String {
    ms > 0 ? "Updated \(ago(ms, at: now))" : "Open Milagre to update"
  }

  static func resets(_ ms: Double, at now: Date) -> String {
    let total = max(1, Int(((ms - now.timeIntervalSince1970 * 1000) / 60_000).rounded(.up)))
    if total < 60 { return "resets in \(total)m" }
    if total < 24 * 60 { return "resets in \(total / 60)h \(total % 60)m" }
    let day = Date(timeIntervalSince1970: ms / 1000)
    return "resets \(total < 6 * 24 * 60 ? day.formatted(.dateTime.weekday(.abbreviated)) : day.formatted(.dateTime.month(.abbreviated).day()))"
  }

  static func ago(_ ms: Double, at now: Date) -> String {
    let total = minutes(since: ms, at: now)
    if total < 1 { return "just now" }
    if total < 60 { return "\(total) min ago" }
    if total < 24 * 60 { return "\(total / 60) h ago" }
    return "\(total / (24 * 60)) d ago"
  }
}

struct StatusDot: View {
  var color: Color
  var body: some View { Circle().fill(color).frame(width: 6, height: 6) }
}

struct MarkHeader: View {
  var title: String
  var computer: WidgetSnapshot.Computer?
  var date: Date
  var body: some View {
    HStack(spacing: 6) {
      MilagreMark().fill(Ink.ink).frame(width: 14, height: 14)
      Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Ink.ink).lineLimit(1)
      Spacer(minLength: 4)
      Text(computer.map { $0.online ? Clock.updated($0.seenAt, at: date) : "Offline · \(Clock.updated($0.seenAt, at: date))" } ?? Clock.updated(0, at: date))
        .font(.caption2).foregroundStyle(Ink.ink3).lineLimit(1)
    }
  }
}
