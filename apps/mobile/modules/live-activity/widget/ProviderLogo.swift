import SwiftUI

/// Each agent's brand mark, the same paths as `@milagre/shared/provider-logos` on its 24 × 24 canvas.
private enum Marks {
  static let codex = "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"
  static let claude = "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
  static let antigravity = "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"
  static let kiro = "M4.594 6.677C6.67-2.226 18.746-2.211 21.16 6.632c.353 1.297 1.725 7.582-1.673 13.747-1.545 2.797-5.841 5.49-6.99 1.883C8.6 25.477 3.315 24.1 5.789 18.609l-.318.143c-3.57 1.305-3.863-1.208-3.173-2.513.45-.84.727-1.335.937-1.897.353-.975.458-1.568.593-2.498.27-1.837.277-3.607.765-5.167zm8.37.01a.92.92 0 00-.81.428c-.217.323-.33.825-.33 1.462 0 .705.15 1.89 1.14 1.89h.008c.757 0 1.214-.705 1.214-1.89 0-.622-.127-1.125-.367-1.455a1.014 1.014 0 00-.855-.435zm4.08 0a.92.92 0 00-.81.428c-.217.323-.33.825-.33 1.462 0 .705.15 1.89 1.14 1.89h.008c.757 0 1.215-.705 1.215-1.89 0-.622-.128-1.125-.368-1.455a1.014 1.014 0 00-.855-.435z"
  static let grok = "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"
  static let opencode = "M16 6H8v12h8V6zm4 16H4V2h16v20z"
  static let pi = "M3 5.5A1.5 1.5 0 0 1 4.5 4h15a1.5 1.5 0 0 1 0 3H17v9.5a1.5 1.5 0 0 0 1.5 1.5 1.5 1.5 0 0 1 0 3 4.5 4.5 0 0 1-4.5-4.5V7h-4v4.6c0 3.9-1.6 7.1-4.4 9.1a1.5 1.5 0 1 1-1.75-2.44C5.9 16.8 7 14.5 7 11.6V7H4.5A1.5 1.5 0 0 1 3 5.5Z"
  static let codexStops = [Gradient.Stop(color: Ink.hex("#B1A7FF"), location: 0), Gradient.Stop(color: Ink.hex("#7A9DFF"), location: 0.5), Gradient.Stop(color: Ink.hex("#3941FF"), location: 1)]
  static let blobs: [(d: String, fill: String, blur: CGFloat)] = [
    ("M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z", "#FFE432", 1.117),
    ("M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z", "#FC413D", 5.4),
    ("M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z", "#00B95C", 4.591),
    ("M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z", "#00B95C", 4.591),
    ("M-7.608 14.703c3.352 3.424 9.126 3.208 12.896-.483 3.77-3.69 4.108-9.459.756-12.883C2.69-2.087-3.083-1.871-6.853 1.82c-3.77 3.69-4.108 9.458-.755 12.883z", "#00B95C", 4.591),
    ("M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z", "#3186FF", 4.363),
    ("M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z", "#FBBC04", 3.954),
    ("M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z", "#3186FF", 3.531),
    ("M28.71 17.471c-1.413 1.649-5.1.808-8.236-1.878-3.135-2.687-4.531-6.201-3.118-7.85 1.412-1.649 5.1-.808 8.235 1.878s4.532 6.2 3.119 7.85z", "#749BFF", 3.159),
    ("M18.163 9.077c5.81 3.93 12.502 4.19 14.946.577 2.443-3.612-.287-9.727-6.098-13.658-5.81-3.931-12.502-4.19-14.946-.577-2.443 3.612.287 9.727 6.098 13.658z", "#FC413D", 2.669),
    ("M-.915 2.684c-1.44 3.473-.97 6.967 1.05 7.804 2.02.837 4.824-1.3 6.264-4.772 1.44-3.473.97-6.967-1.05-7.804-2.02-.837-4.824 1.3-6.264 4.772z", "#FFEE48", 3.303),
  ]
}

struct ProviderLogo: View {
  let provider: String
  var size: CGFloat
  @Environment(\.widgetRenderingMode) private var mode
  var body: some View {
    mark.frame(width: size, height: size).accessibilityHidden(true)
  }

  @ViewBuilder private var mark: some View {
    switch (provider, mode) {
    case ("claude", .fullColor): SVGPath(Marks.claude).fill(Ink.hex("#D97757"))
    case ("kiro", .fullColor): SVGPath(Marks.kiro).fill(Ink.hex("#9046FF"), style: FillStyle(eoFill: true))
    case ("codex", .fullColor):
      SVGPath(Marks.codex).fill(LinearGradient(stops: Marks.codexStops, startPoint: .top, endPoint: .bottom), style: FillStyle(eoFill: true))
    case ("antigravity", .fullColor):
      ZStack {
        ForEach(Marks.blobs.indices, id: \.self) { index in
          SVGPath(Marks.blobs[index].d).fill(Ink.hex(Marks.blobs[index].fill)).blur(radius: Marks.blobs[index].blur * size / 24)
        }
      }
      .mask { SVGPath(Marks.antigravity) }
    case ("claude", _): flat(Marks.claude)
    case ("codex", _): flat(Marks.codex)
    case ("antigravity", _): flat(Marks.antigravity)
    case ("kiro", _): flat(Marks.kiro)
    case ("grok", _): flat(Marks.grok)
    case ("opencode", _): flat(Marks.opencode)
    case ("pi", _): flat(Marks.pi)
    default: MilagreMark().fill(Ink.ink)
    }
  }

  private func flat(_ d: String) -> some View { SVGPath(d).fill(Ink.ink, style: FillStyle(eoFill: true)) }
}

/// SVG path data on a 24 × 24 canvas.
private struct SVGPath: Shape {
  private let data: String
  init(_ data: String) { self.data = data }
  func path(in rect: CGRect) -> Path {
    var reader = SVGPathReader(data)
    return reader.path().applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24))
  }
}

private struct SVGPathReader {
  private let bytes: [UInt8]
  private var index = 0
  private var point = CGPoint.zero
  private var start = CGPoint.zero
  private var control: CGPoint?
  init(_ data: String) { bytes = Array(data.utf8) }

  mutating func path() -> Path {
    var path = Path()
    var command: UInt8 = 0
    while let next = peek() {
      if isLetter(next) {
        command = next
        index += 1
      }
      draw(command, in: &path)
      if command == UInt8(ascii: "m") { command = UInt8(ascii: "l") }
      if command == UInt8(ascii: "M") { command = UInt8(ascii: "L") }
    }
    return path
  }

  private mutating func draw(_ command: UInt8, in path: inout Path) {
    let relative = command >= UInt8(ascii: "a")
    let origin = relative ? point : .zero
    let before = control
    control = nil
    switch Character(UnicodeScalar(command)).uppercased() {
    case "M":
      point = pair(from: origin)
      start = point
      path.move(to: point)
    case "L":
      point = pair(from: origin)
      path.addLine(to: point)
    case "H":
      point.x = number() + origin.x
      path.addLine(to: point)
    case "V":
      point.y = number() + origin.y
      path.addLine(to: point)
    case "C":
      let first = pair(from: origin)
      curve(first, from: origin, in: &path)
    case "S":
      curve(before.map { CGPoint(x: 2 * point.x - $0.x, y: 2 * point.y - $0.y) } ?? point, from: origin, in: &path)
    case "A":
      arc(from: origin, in: &path)
    case "Z":
      path.closeSubpath()
      point = start
    default:
      index = bytes.count
    }
  }

  private mutating func curve(_ first: CGPoint, from origin: CGPoint, in path: inout Path) {
    let second = pair(from: origin)
    point = pair(from: origin)
    control = second
    path.addCurve(to: point, control1: first, control2: second)
  }

  private mutating func arc(from origin: CGPoint, in path: inout Path) {
    var rx = abs(number())
    var ry = abs(number())
    let turn = number() * .pi / 180
    let large = flag()
    let sweep = flag()
    let from = point
    point = pair(from: origin)
    guard rx > 0, ry > 0, from != point else { return path.addLine(to: point) }
    let half = CGPoint(x: (from.x - point.x) / 2, y: (from.y - point.y) / 2)
    let x = cos(turn) * half.x + sin(turn) * half.y
    let y = cos(turn) * half.y - sin(turn) * half.x
    let grow = max(1, (x * x / (rx * rx) + y * y / (ry * ry)).squareRoot())
    rx *= grow
    ry *= grow
    let spread = rx * rx * y * y + ry * ry * x * x
    let scale = max(0, (rx * rx * ry * ry - spread) / spread).squareRoot() * (large == sweep ? -1 : 1)
    let cx = scale * rx * y / ry
    let cy = -scale * ry * x / rx
    let begin = atan2((y - cy) / ry, (x - cx) / rx)
    var delta = atan2((-y - cy) / ry, (-x - cx) / rx) - begin
    if sweep, delta < 0 { delta += 2 * .pi }
    if !sweep, delta > 0 { delta -= 2 * .pi }
    let center = CGPoint(x: cos(turn) * cx - sin(turn) * cy + (from.x + point.x) / 2, y: sin(turn) * cx + cos(turn) * cy + (from.y + point.y) / 2)
    let transform = CGAffineTransform(translationX: center.x, y: center.y).rotated(by: turn).scaledBy(x: rx, y: ry)
    path.addRelativeArc(center: .zero, radius: 1, startAngle: .radians(begin), delta: .radians(delta), transform: transform)
  }

  private func isLetter(_ byte: UInt8) -> Bool { (byte | 0x20) >= UInt8(ascii: "a") && (byte | 0x20) <= UInt8(ascii: "z") }
  private func isDigit(_ byte: UInt8) -> Bool { byte >= UInt8(ascii: "0") && byte <= UInt8(ascii: "9") }

  private mutating func peek() -> UInt8? {
    while index < bytes.count, bytes[index] == UInt8(ascii: " ") || bytes[index] == UInt8(ascii: ",") { index += 1 }
    return index < bytes.count ? bytes[index] : nil
  }

  private mutating func pair(from origin: CGPoint) -> CGPoint {
    let x = number()
    return CGPoint(x: x + origin.x, y: number() + origin.y)
  }

  private mutating func number() -> CGFloat {
    guard let first = peek() else { return 0 }
    let begin = index
    if first == UInt8(ascii: "-") { index += 1 }
    var dotted = false
    while index < bytes.count, isDigit(bytes[index]) || (!dotted && bytes[index] == UInt8(ascii: ".")) {
      if bytes[index] == UInt8(ascii: ".") { dotted = true }
      index += 1
    }
    guard let value = Double(String(decoding: bytes[begin..<index], as: UTF8.self)) else {
      index = bytes.count
      return 0
    }
    return value
  }

  private mutating func flag() -> Bool {
    let byte = peek()
    index += 1
    return byte == UInt8(ascii: "1")
  }
}
