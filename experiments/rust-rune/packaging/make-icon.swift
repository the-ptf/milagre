import AppKit
import CoreImage

let args = CommandLine.arguments
guard args.count == 4, let radians = Double(args[3]) else {
    FileHandle.standardError.write("usage: make-icon.swift SOURCE.png OUT.png HUE_RADIANS\n".data(using: .utf8)!)
    exit(2)
}
guard let source = CIImage(contentsOf: URL(fileURLWithPath: args[1])) else {
    FileHandle.standardError.write("cannot read \(args[1])\n".data(using: .utf8)!)
    exit(1)
}
let hue = CIFilter(name: "CIHueAdjust")!
hue.setValue(source, forKey: kCIInputImageKey)
hue.setValue(radians, forKey: kCIInputAngleKey)
let context = CIContext()
let space = CGColorSpace(name: CGColorSpace.sRGB)!
guard let output = hue.outputImage,
      let data = context.pngRepresentation(of: output, format: .RGBA8, colorSpace: space)
else {
    FileHandle.standardError.write("hue adjust failed\n".data(using: .utf8)!)
    exit(1)
}
try data.write(to: URL(fileURLWithPath: args[2]))
