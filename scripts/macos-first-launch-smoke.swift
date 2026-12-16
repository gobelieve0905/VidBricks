import AppKit
import Foundation
import ScreenCaptureKit
import Vision

func require(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() { throw NSError(domain: "FirstLaunchSmoke", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
}

func recognizedText(_ image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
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

let configuration = NSWorkspace.OpenConfiguration()
configuration.activates = true
// Override AppStorage for this launch only. Do not change persistent defaults.
configuration.arguments = ["-vidbricks.language", english ? "en" : "zh"]
configuration.environment = [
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
var window: SCWindow?
while Date() < deadline {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    window = content.windows.first(where: {
        $0.owningApplication?.processID == app.processIdentifier && $0.title == (english ? "Project library" : "工程库")
    })
    if window != nil { break }
    try await Task.sleep(for: .milliseconds(300))
}
try require(window != nil, "Fresh installation did not open the 工程库 window")

let filter = SCContentFilter(desktopIndependentWindow: window!)
let capture = SCStreamConfiguration()
capture.width = max(1, Int(window!.frame.width))
capture.height = max(1, Int(window!.frame.height))
let image: CGImage = try await withCheckedThrowingContinuation { continuation in
    SCScreenshotManager.captureImage(contentFilter: filter, configuration: capture) { image, error in
        if let image {
            continuation.resume(returning: image)
        } else {
            continuation.resume(throwing: error ?? NSError(domain: "FirstLaunchSmoke", code: 3,
                userInfo: [NSLocalizedDescriptionKey: "ScreenCaptureKit returned no image"]))
        }
    }
}
try FileManager.default.createDirectory(at: screenshotURL.deletingLastPathComponent(), withIntermediateDirectories: true)
try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: screenshotURL)
let text = try recognizedText(image)
let phrases = english ? ["VidBricks", "Recent projects", "Open your first Remotion project"] : ["VidBricks", "新建工程", "打开工程", "最近使用", "打开第一个 Remotion 工程"]
for phrase in phrases {
    try require(text.contains(phrase), "First-launch window is missing visible text: \(phrase)\n\(text)")
}
print("PASS fresh macOS app launch, first-project screen, primary actions, screenshot: \(screenshotURL.path)")
