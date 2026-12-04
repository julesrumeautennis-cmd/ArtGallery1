// swiftc -O segment_works.swift -o segment-works
// segment-works OUTPUT_DIRECTORY ORIGINAL_JPG ...
import CoreImage
import Foundation
import Vision

guard CommandLine.arguments.count >= 3 else {
    FileHandle.standardError.write(Data("Usage: segment-works OUTPUT_DIRECTORY ORIGINAL_JPG ...\n".utf8))
    exit(2)
}
let destination = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
let context = CIContext()
for path in CommandLine.arguments.dropFirst(2) {
    let url = URL(fileURLWithPath: path)
    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(url: url, options: [:])
    try handler.perform([request])
    guard let observation = request.results?.first else {
        throw NSError(domain: "Missing subject in \(path)", code: 1)
    }
    let buffer = try observation.generateScaledMaskForImage(forInstances: observation.allInstances, from: handler)
    let mask = CIImage(cvPixelBuffer: buffer)
    let file = destination.appendingPathComponent(url.deletingPathExtension().lastPathComponent + ".png")
    try context.writePNGRepresentation(of: mask, to: file, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray(), options: [:])
}
