import AppKit
import Foundation
import ImageIO
import Vision

func require(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() { throw NSError(domain: "FirstLaunchSmoke", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
}

func recognizedText(_ image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.customWords = ["VidBricks", "Remotion"]
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    try VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

let english = CommandLine.arguments.last == "en"
guard CommandLine.arguments.count == (english ? 4 : 3) else {
    fatalError("usage: macos-first-launch-smoke <app bundle> <screenshot path> [en]")
}
let appURL = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL
let screenshotURL = URL(fileURLWithPath: CommandLine.arguments[2])
let temp = FileManager.default.temporaryDirectory.appendingPathComponent("studio-first-launch-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: temp) }

_ = NSApplication.shared
let configuration = NSWorkspace.OpenConfiguration()
configuration.activates = true
configuration.createsNewApplicationInstance = true
// Override AppStorage for this launch only. Do not change persistent defaults.
configuration.arguments = ["-vidbricks.language", english ? "en" : "zh", "-automaticUpdates", "NO", "-recent", "()"]
configuration.environment = [
    "VIDBRICKS_LAUNCH_SMOKE": "1",
    "HOME": temp.path,
    "USERPROFILE": temp.path,
    "TMPDIR": temp.path,
    "REMOTION_AGENT_HOME": temp.appendingPathComponent("state").path,
    "REMOTION_AGENT_SYSTEM_PI": "off",
]
let app: NSRunningApplication = try await withCheckedThrowingContinuation { continuation in
    NSWorkspace.shared.openApplication(at: appURL, configuration: configuration) { application, error in
        if let application {
            continuation.resume(returning: application)
        } else {
            continuation.resume(throwing: error ?? NSError(domain: "FirstLaunchSmoke", code: 2,
                userInfo: [NSLocalizedDescriptionKey: "Launch Services did not start the app"]))
        }
    }
}
defer { app.terminate() }

let deadline = Date().addingTimeInterval(45)
// Launch Services may override TMPDIR. Both processes use the same user temp directory.
let snapshot = FileManager.default.temporaryDirectory.appendingPathComponent("library-\(app.processIdentifier).png")
defer { try? FileManager.default.removeItem(at: snapshot) }
while !FileManager.default.fileExists(atPath: snapshot.path) {
    try require(!app.isTerminated, "App exited before displaying the library")
    try require(Date() < deadline, "Timed out waiting for the visible library window")
    try await Task.sleep(for: .milliseconds(250))
}
guard let source = CGImageSourceCreateWithURL(snapshot as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fatalError("Invalid library screenshot")
}
try FileManager.default.createDirectory(at: screenshotURL.deletingLastPathComponent(), withIntermediateDirectories: true)
try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: screenshotURL)
let text = try recognizedText(image)
let compact = text.filter { !$0.isWhitespace }
let phrases = english ? ["VidBricks", "Recent projects", "Open your first Remotion project"] : ["VidBricks", "新建工程", "打开工程", "最近使用", "打开第一个 Remotion 工程"]
for phrase in phrases {
    try require(compact.contains(phrase.filter { !$0.isWhitespace }), "First-launch window is missing visible text: \(phrase)\n\(text)")
}
print("PASS fresh macOS app launch, first-project screen, primary actions, screenshot: \(screenshotURL.path)")
