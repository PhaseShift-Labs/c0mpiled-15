// OCR for scanned official documents: Apple Vision, Japanese + English.
// Usage: swift ocr.swift <file.png|jpg|pdf>  → JSON {"pages":[{"text":"..."}]} on stdout.
import Foundation
import Vision
import CoreGraphics
import ImageIO
import PDFKit

func recognize(_ image: CGImage) throws -> String {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["ja-JP", "en-US"]
  request.usesLanguageCorrection = true
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

func pdfPages(_ url: URL) -> [CGImage] {
  guard let doc = PDFDocument(url: url) else { return [] }
  var images: [CGImage] = []
  for index in 0..<min(doc.pageCount, 10) {
    guard let page = doc.page(at: index) else { continue }
    let box = page.bounds(for: .mediaBox)
    let scale: CGFloat = 2.5
    let width = Int(box.width * scale), height = Int(box.height * scale)
    guard let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { continue }
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
    ctx.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: ctx)
    if let image = ctx.makeImage() { images.append(image) }
  }
  return images
}

let args = CommandLine.arguments
guard args.count == 2 else { FileHandle.standardError.write("usage: ocr <file>\n".data(using: .utf8)!); exit(2) }
let url = URL(fileURLWithPath: args[1])
var images: [CGImage] = []
if url.pathExtension.lowercased() == "pdf" {
  images = pdfPages(url)
} else if let source = CGImageSourceCreateWithURL(url as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) {
  images = [image]
}
guard !images.isEmpty else { FileHandle.standardError.write("unreadable file\n".data(using: .utf8)!); exit(3) }
var pages: [[String: String]] = []
for image in images { pages.append(["text": (try? recognize(image)) ?? ""]) }
let data = try JSONSerialization.data(withJSONObject: ["pages": pages])
FileHandle.standardOutput.write(data)
