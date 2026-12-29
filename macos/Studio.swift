import SwiftUI
import AppKit
import CryptoKit
import WebKit
import Darwin

private let languageKey = "vidbricks.language"
private var interfaceLanguage: String {
    UserDefaults.standard.string(forKey: languageKey) == "en" ? "en" : "zh"
}
private func ui(_ chinese: String, _ english: String) -> String {
    interfaceLanguage == "en" ? english : chinese
}

private let fm = FileManager.default
private let documents = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
private let resources = Bundle.main.resourceURL!
private var displayVersion: String {
    let info = Bundle.main.infoDictionary ?? [:]
    let version = info["CFBundleShortVersionString"] as? String ?? "0.0.0"
    guard let tag = info["VidBricksTestTag"] as? String, !tag.isEmpty else { return version }
    return version + "-" + tag
}
private let accent = Color(red:0.22, green:0.38, blue:0.88)
private struct AgentLink: Decodable, Identifiable {
    let id: String
    let name: String
    let available: Bool
    var custom: Bool?
    var location: String?
}
private struct Message: Decodable {
    var error: String?
    var progress: String?
    var percent: Int?
    var ready: String?
    var message: String?
    var directory: String?
    var clipboard: String?
    var digest: String?
    var source: String?
    var version: String?
    var agents: [AgentLink]?
    var preferred: String?
    var legacyChoice: Bool?
    var canKeep: Bool?
    var canStop: Bool?
    var migrate: Bool?
    var layers: Int?
    var fileTransport: FileTransport?
    var fileResponse: FileResponse?
}

private struct FileTransport: Decodable {
    let transport: String
    let directory: String
    let token: String
    let agentToken: String?
}
private struct FileResponse: Decodable {
    let id: String
    let status: Int?
    let headers: [String:String]?
    let body: String?
    let error: String?
}

// A dedicated pipe carries the binding URL to Launch Services, never to a log or preferences.
private final class Worker {
    let process = Process()
    let input = Pipe()
    let output = Pipe()
    var studio: URL?
    var browser: NSRunningApplication?
    var fileEditor: FileEditorWindowController?
    private var stopped=false
    var stopRequested: Bool { stopped }
    func start(_ args:[String], deliver:@escaping (Message?)->Void) throws {
        process.executableURL = resources.appendingPathComponent("runtime/node")
        process.arguments = [resources.appendingPathComponent("workspace.mjs").path] + args
        process.currentDirectoryURL = resources
        process.environment = ProcessInfo.processInfo.environment.merging(["VIDBRICKS_LANGUAGE": interfaceLanguage]) { _, new in new }
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        DispatchQueue.global(qos:.userInitiated).async { [self] in
            var rest = Data()
            while true {
                let next = output.fileHandleForReading.availableData
                if next.isEmpty { break }
                rest.append(next)
                while let n = rest.firstIndex(of:10) {
                    let line = rest.prefix(upTo:n)
                    if let msg = try? JSONDecoder().decode(Message.self, from:line) {
                        DispatchQueue.main.async { deliver(msg) }
                    }
                    rest.removeSubrange(...n)
                }
            }
            process.waitUntilExit()
            DispatchQueue.main.async { deliver(nil) }
        }
    }
    func stop() {
        if stopped { return }
        stopped=true
        let editor=fileEditor
        fileEditor=nil
        editor?.window?.delegate=nil
        editor?.close()
        guard process.isRunning else { return }
        // Closing stdin alone can leave workspace.mjs orphaned when the host
        // app exits before its EOF handler runs. Send the signal explicitly
        // and wait for the workspace to release its editor and daemon.
        try? input.fileHandleForWriting.close()
        process.terminate()
        for _ in 0..<50 {
            if !process.isRunning { break }
            usleep(100_000)
        }
        if process.isRunning {
            kill(process.processIdentifier,SIGKILL)
            process.waitUntilExit()
        }
    }
    func sendFileRequest(_ request: [String:Any]) {
        guard process.isRunning, let data = try? JSONSerialization.data(withJSONObject:request) else { return }
        try? input.fileHandleForWriting.write(contentsOf:data)
        try? input.fileHandleForWriting.write(contentsOf:Data([10]))
    }
}

private final class FileSchemeHandler: NSObject, WKURLSchemeHandler {
    weak var worker: Worker?
    private var tasks: [String:(WKURLSchemeTask, URLRequest)] = [:]
    private let lock = NSLock()
    init(worker: Worker) { self.worker = worker }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let request=urlSchemeTask.request
        guard let url = request.url else { return }
        let id = UUID().uuidString
        lock.lock(); tasks[id] = (urlSchemeTask,request); lock.unlock()
        let parts=URLComponents(url:url,resolvingAgainstBaseURL:false)
        var path = parts?.percentEncodedPath ?? url.path
        if path.isEmpty { path = "/" }
        if let query = parts?.percentEncodedQuery, !query.isEmpty { path += "?" + query }
        var payload: [String:Any] = [
            "id": id,
            "method": request.httpMethod ?? "GET",
            "url": path,
            "headers": request.allHTTPHeaderFields ?? [:]
        ]
        if let body = Self.body(request) { payload["body"] = body.base64EncodedString() }
        worker?.sendFileRequest(payload)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        cancel(urlSchemeTask)
    }

    func finish(_ response: FileResponse) {
        guard let (task,request) = take(response.id) else { return }
        DispatchQueue.main.async {
            if let error = response.error {
                task.didFailWithError(NSError(domain:"VidBricks.FileEditor",code:1,
                    userInfo:[NSLocalizedDescriptionKey:error]))
                return
            }
            let status = response.status ?? 500
            let reply = HTTPURLResponse(url:request.url!,statusCode:status,httpVersion:"HTTP/1.1",
                headerFields:response.headers ?? [:]) ?? URLResponse()
            task.didReceive(reply)
            if let encoded=response.body, let data=Data(base64Encoded:encoded) { task.didReceive(data) }
            task.didFinish()
        }
    }

    private func cancel(_ task: WKURLSchemeTask) {
        lock.lock(); defer { lock.unlock() }
        let key = tasks.first(where: {$0.value.0 as AnyObject === task as AnyObject})?.key
        if let key {
            tasks.removeValue(forKey:key)
            worker?.sendFileRequest(["type":"cancel","id":key])
        }
    }
    private func take(_ id:String) -> (WKURLSchemeTask,URLRequest)? {
        lock.lock(); defer { lock.unlock() }
        return tasks.removeValue(forKey:id)
    }
    private static func body(_ request:URLRequest) -> Data? {
        if let body=request.httpBody { return body }
        guard let stream=request.httpBodyStream else { return nil }
        stream.open(); defer { stream.close() }
        var result=Data(), bytes=[UInt8](repeating:0,count:64*1024)
        while stream.hasBytesAvailable {
            let count=stream.read(&bytes,maxLength:bytes.count)
            if count<=0 { break }
            result.append(bytes,count:count)
        }
        return result.isEmpty ? nil : result
    }
}

private final class FileEditorWindowController: NSWindowController, NSWindowDelegate {
    private let handler: FileSchemeHandler
    private let webView: WKWebView
    init(worker: Worker) {
        handler=FileSchemeHandler(worker:worker)
        let configuration=WKWebViewConfiguration()
        configuration.websiteDataStore=WKWebsiteDataStore.nonPersistent()
        configuration.setURLSchemeHandler(handler,forURLScheme:"vidbricks")
        webView=WKWebView(frame:NSRect(x:0,y:0,width:1200,height:800),configuration:configuration)
        let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:800),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        window.title="VidBricks"
        window.contentView=webView
        window.center()
        super.init(window:window)
        window.delegate=self
        window.isReleasedWhenClosed=false
    }
    required init?(coder:NSCoder) { fatalError("init(coder:) has not been implemented") }
    func openEditor(agentToken:String?=nil) {
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let suffix = agentToken.map { "#vidbricks=\($0)" } ?? ""
        webView.load(URLRequest(url:URL(string:"vidbricks://editor/\(suffix)")!))
    }
    func receive(_ response:FileResponse) { handler.finish(response) }
    func windowWillClose(_ notification:Notification) { handler.worker?.stop() }
}

// Use a delegate-backed task so byte callbacks and the temporary file's
// lifetime are both owned by the same serial delegate queue.
private final class DownloadMeter: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    let size: Int64
    let target: URL
    let report: @MainActor @Sendable (Int) -> Void
    private var last = -1
    private var completion: CheckedContinuation<Void, Error>?
    private var fileError: Error?

    init(size: Int64, target: URL, report: @escaping @MainActor @Sendable (Int) -> Void) {
        self.size = size
        self.target = target
        self.report = report
    }

    func download(from url: URL) async throws {
        try await withCheckedThrowingContinuation { continuation in
            completion = continuation
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForResource = 300
            let session = URLSession(configuration:configuration, delegate:self, delegateQueue:nil)
            session.downloadTask(with:url).resume()
            session.finishTasksAndInvalidate()
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : size
        guard total > 0 else { return }
        let value = min(100, Int(100 * Double(totalBytesWritten) / Double(total)))
        if value != last {
            last = value
            DispatchQueue.main.async { [report] in report(value) }
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard (downloadTask.response as? HTTPURLResponse)?.statusCode == 200 else {
            fileError = URLError(.badServerResponse)
            return
        }
        do { try FileManager.default.moveItem(at:location,to:target) }
        catch { fileError = error }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let failure = error ?? fileError { completion?.resume(throwing:failure) }
        else { completion?.resume() }
        completion = nil
    }
}

private final class UpdateManager: ObservableObject {
    private struct Release: Decodable {
        struct Asset: Decodable {
            let name: String
            let browser_download_url: URL
            let digest: String?
            let size: Int64?
        }
        let tag_name: String
        let html_url: URL
        let assets: [Asset]
    }
    @Published var status = ""
    @Published private(set) var checking = false
    @Published private(set) var available = false
    @Published private(set) var percent: Int?
    @Published var automatic: Bool {
        didSet {
            UserDefaults.standard.set(automatic, forKey:"automaticUpdates")
            if automatic { check(background:true) }
        }
    }
    private var timer: Timer?
    private var transfer: UUID?
    private var pendingHotfix: String?
    init() {
        automatic = UserDefaults.standard.bool(forKey:"automaticUpdates")
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 60 * 60, repeats: true) { [weak self] _ in
            self?.check(background:true)
        }
        if automatic { DispatchQueue.main.asyncAfter(deadline:.now()+3) { [weak self] in self?.check(background:true) } }
    }

    private var idle: Bool {
        let library = Library.shared
        return library.busy == nil && library.running.isEmpty && !library.managing
    }

    private func hotfix(_ action: String, _ digest: String = "") async throws -> Message {
        try await withCheckedThrowingContinuation { continuation in
            let worker = Worker()
            var reply: Message?
            do {
                try worker.start(["hotfix", action, digest]) { message in
                    if let message = message { reply = message; return }
                    if let reply = reply, reply.version != nil, reply.error == nil {
                        continuation.resume(returning: reply)
                    } else {
                        continuation.resume(throwing: NSError(domain:"VidBricks",code:1,
                            userInfo:[NSLocalizedDescriptionKey:reply?.error ?? ui("无法读取补丁状态","Cannot read hotfix status")]))
                    }
                }
            } catch { continuation.resume(throwing:error) }
        }
    }

    private func activateHotfix(_ digest: String) async throws {
        let result = try await hotfix("activate", digest)
        status = ui("已安装补丁 · ", "Hotfix installed · ") + (result.version ?? "")
    }

    static func releaseFailure(_ http: HTTPURLResponse) -> NSError {
        let code = http.statusCode
        let retry = http.value(forHTTPHeaderField:"Retry-After")
        let limited = code == 429 || (code == 403 && (http.value(forHTTPHeaderField:"X-RateLimit-Remaining") == "0" || retry != nil))
        var text = "GitHub HTTP \(code)"
        if limited {
            let at = retry.flatMap(Double.init).map { Date(timeIntervalSinceNow:$0) }
                ?? http.value(forHTTPHeaderField:"X-RateLimit-Reset").flatMap(Double.init).map { Date(timeIntervalSince1970:$0) }
            text = ui("整包检查限流","Release check rate limited")
            if let at, at > Date(), at < Date.distantFuture {
                let time = DateFormatter.localizedString(from:at,dateStyle:.short,timeStyle:.medium)
                text += ui("，\(time) 后重试"," · retry after \(time)")
            } else { text += ui("，请稍后重试"," · retry later") }
        } else if code == 403 {
            text = ui("整包检查被拒绝 (403)，请检查网络或代理","Release check denied (403). Check network or proxy")
        }
        return NSError(domain:"VidBricks.Release",code:code,userInfo:[NSLocalizedDescriptionKey:text])
    }

    @MainActor private func latestRelease() async throws -> Release {
        let url = URL(string:"https://api.github.com/repositories/1498777289/releases/latest")!
        // System proxy discovery can take over 20 seconds before GitHub responds.
        var request = URLRequest(url:url, cachePolicy:.reloadIgnoringLocalCacheData, timeoutInterval:60)
        request.setValue("application/vnd.github+json",forHTTPHeaderField:"Accept")
        let result: (Data, URLResponse)
        do {
            result = try await URLSession.shared.data(for:request)
        } catch let error as URLError where [.timedOut, .networkConnectionLost, .cannotConnectToHost, .dnsLookupFailed].contains(error.code) {
            status = ui("正在重连 GitHub…", "Reconnecting to GitHub…")
            try await Task.sleep(nanoseconds:1_000_000_000)
            result = try await URLSession.shared.data(for:request)
        }
        guard let http = result.1 as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard http.statusCode == 200 else {
            throw Self.releaseFailure(http)
        }
        return try JSONDecoder().decode(Release.self, from:result.0)
    }

    private func failureReason(_ error: Error) -> String {
        guard let network = error as? URLError else { return error.localizedDescription }
        switch network.code {
        case .timedOut:
            return ui("连接超时，请检查网络或系统代理后重试。", "Connection timed out. Check your network or proxy and retry.")
        case .notConnectedToInternet:
            return ui("网络已断开，请联网后重试。", "Offline. Reconnect and retry.")
        case .networkConnectionLost, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed:
            return ui("连接失败，请检查网络或系统代理后重试。", "Connection failed. Check your network or proxy and retry.")
        case .cannotParseResponse, .badServerResponse:
            return ui("服务器响应异常，请稍后重试。", "Invalid server response. Try again later.")
        default:
            return ui("网络请求失败（错误 \(network.errorCode)）。", "Network request failed (error \(network.errorCode)).")
        }
    }

    func check(install: Bool = false, background: Bool = false) {
        guard !checking, !background || automatic else { return }
        let selected = install ? pendingHotfix : nil
        pendingHotfix = nil
        checking = true
        available = false
        status = ui("正在检查更新…", "Checking for updates…")
        Task { @MainActor in
            var stage = ui("检查更新", "Updates")
            defer { transfer = nil; percent = nil; checking = false }
            do {
                // Install the exact candidate the user saw, even when offline.
                if let digest = selected {
                    stage = ui("安装应用补丁", "Installing hotfix")
                    status = stage + "…"
                    try await activateHotfix(digest)
                    return
                }
                // Keep release comparison on the base semantic version. Test
                // builds still need their complete package identity in the
                // hotfix status shown to the user.
                let baseVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
                let packageVersion = displayVersion
                func checkPatch(_ warning: String = "") async throws {
                    defer { if !warning.isEmpty { status += " · " + warning } }
                    stage = ui("检查应用补丁", "Checking hotfixes")
                    status = stage + "…"
                    let patch = try await hotfix("check")
                    let label = if let patchVersion = patch.version, patchVersion != baseVersion {
                        patchVersion
                    } else {
                        packageVersion
                    }
                    guard let digest = patch.digest else {
                        status = patch.message ?? (ui("补丁已是最新 v", "Hotfix up to date · v") + label)
                        return
                    }
                    guard background && automatic else {
                        pendingHotfix = digest
                        available = true
                        status = patch.message ?? (ui("发现编辑器补丁 ", "Editor hotfix available · ") + label)
                        return
                    }
                    stage = ui("安装应用补丁", "Installing hotfix")
                    status = stage + "…"
                    try await activateHotfix(digest)
                    return
                }
                let release: Release
                do { release = try await latestRelease() }
                catch let error as NSError where error.domain == "VidBricks.Release" && [403,429].contains(error.code) {
                    let warning = error.localizedDescription
                    do { try await checkPatch(warning) }
                    catch { status = ui("检查补丁失败：","Hotfix check failed: ") + failureReason(error) + " · " + warning }
                    return
                }
                let tag = release.tag_name
                guard tag.range(of:#"^v[0-9]+\.[0-9]+\.[0-9]+$"#, options:.regularExpression) != nil else {
                    throw URLError(.cannotParseResponse)
                }
                let version = String(tag.dropFirst())
                guard version.compare(baseVersion, options:.numeric) == .orderedDescending else {
                    try await checkPatch()
                    return
                }
                // An open project can defer the full upgrade indefinitely.
                // Check signed withdrawals without staging any new code.
                _ = try? await hotfix("revocations")
                guard install || (background && automatic) else {
                    available = true; status = ui("发现新版本 \(tag)", "Update available · \(tag)"); return
                }
                guard idle else { available = true; status = ui("请先完成当前任务并停止工程。", "Finish current tasks and stop all projects first."); return }
                // The repository ID is stable across renames. Derive the download path from this release.
                let project = release.html_url.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                let name = "VidBricks-\(version)-mac-arm64.dmg"
                guard let asset = release.assets.first(where:{$0.name == name}),
                      project.scheme == "https", project.host == "github.com", project.pathComponents.count == 3,
                      release.html_url.absoluteString == "https://github.com\(project.path)/releases/tag/\(tag)",
                      asset.browser_download_url.absoluteString == "https://github.com\(project.path)/releases/download/\(tag)/\(name)",
                      let digest = asset.digest, digest.range(of:#"^sha256:[0-9a-fA-F]{64}$"#, options:.regularExpression) != nil else {
                    status = ui("缺少 macOS 安装包或 SHA-256。", "Missing macOS installer or SHA-256 checksum."); return
                }
                let expected = String(digest.dropFirst(7)).lowercased()
                stage = ui("下载更新", "Download update")
                status = ui("正在下载 \(tag)…", "Downloading \(tag)…")
                let id = UUID()
                transfer = id
                let target = fm.temporaryDirectory.appendingPathComponent("VidBricks-\(id).dmg")
                var handedOff = false
                defer { if !handedOff { try? fm.removeItem(at:target) } }
                let meter = DownloadMeter(size:asset.size ?? 0, target:target) { [weak self] value in
                    guard let self, self.transfer == id else { return }
                    self.percent = value
                }
                try await meter.download(from:asset.browser_download_url)
                transfer = nil; percent = nil
                stage = ui("校验更新", "Verify update")
                status = ui("正在校验安装包…", "Verifying package…")
                let actual = try await Task.detached {
                    let handle = try FileHandle(forReadingFrom:target)
                    defer { try? handle.close() }
                    var hash = SHA256()
                    while let block = try handle.read(upToCount:1024*1024), !block.isEmpty { hash.update(data:block) }
                    return hash.finalize().map { String(format:"%02x",$0) }.joined()
                }.value
                guard actual == expected else { status = ui("安装包 SHA-256 校验失败。", "Package checksum mismatch."); return }
                guard idle, install || automatic else { available = true; status = ui("发现新版本 \(tag)", "Update available · \(tag)"); return }
                stage = ui("启动安装程序", "Start installer")
                status = ui("正在启动安装程序…", "Starting installer…")
                let helper = resources.appendingPathComponent("update-macos.sh")
                let appPath = Bundle.main.bundleURL.path
                let process = Process()
                if fm.isWritableFile(atPath:Bundle.main.bundleURL.deletingLastPathComponent().path) {
                    process.executableURL=URL(fileURLWithPath:"/bin/bash")
                    process.arguments=[helper.path,target.path,appPath,expected,version]
                } else {
                    process.executableURL=URL(fileURLWithPath:"/usr/bin/osascript")
                    process.arguments=["-e","on run argv","-e","do shell script (quoted form of item 1 of argv) & \" \" & (quoted form of item 2 of argv) & \" \" & (quoted form of item 3 of argv) & \" \" & (quoted form of item 4 of argv) & \" \" & (quoted form of item 5 of argv) with administrator privileges","-e","end run",helper.path,target.path,appPath,expected,version]
                }
                try process.run()
                handedOff = true
                NSApp.terminate(nil)
            } catch {
                let reason = failureReason(error)
                status = ui("\(stage)失败：\(reason)", "\(stage) failed: \(reason)")
            }
        }
    }
}

// Keep the size with the name and destination until the user confirms creation.
private final class CanvasFields: NSObject, NSOpenSavePanelDelegate, NSTextFieldDelegate {
    private let sizes = [(640,360),(1920,1080),(1080,1920),(1080,1080),(1080,1350),(3840,2160)]
    private let width = NSTextField(string:"640"), height = NSTextField(string:"360")
    private let presets = NSPopUpButton(frame:.zero,pullsDown:false)
    let view = NSStackView()
    var spec: String { "\(width.stringValue)x\(height.stringValue)" }
    override init() {
        super.init()
        let names = ["16:9","16:9","9:16","1:1","4:5","16:9"]
        for (i,size) in sizes.enumerated() {
            presets.addItem(withTitle:"\(names[i])    \(size.0) × \(size.1)")
        }
        presets.addItem(withTitle:ui("自定义","Custom"))
        presets.target=self; presets.action=#selector(selectSize)
        let swap=NSButton(title:"⇄",target:self,action:#selector(swapSize))
        swap.toolTip=ui("交换宽高","Swap width and height")
        swap.setAccessibilityLabel(swap.toolTip)
        let row=NSStackView()
        for (field,name) in [(width,ui("宽","Width")),(height,ui("高","Height"))] {
            if field === height { row.addArrangedSubview(swap) }
            field.delegate=self
            field.setAccessibilityLabel(name)
            field.widthAnchor.constraint(equalToConstant:74).isActive=true
            row.addArrangedSubview(NSTextField(labelWithString:name))
            row.addArrangedSubview(field)
        }
        row.addArrangedSubview(NSTextField(labelWithString:"px"))
        let title=ui("画布尺寸","Canvas size")
        presets.setAccessibilityLabel(title)
        view.orientation = .vertical
        view.spacing=9
        view.addArrangedSubview(NSStackView(views:[NSTextField(labelWithString:title),presets]))
        view.addArrangedSubview(row)
        let hint=NSTextField(labelWithString:ui("宽高须为 128–4096 之间的偶数。","Use even dimensions from 128 to 4096 px."))
        hint.font = .systemFont(ofSize:NSFont.smallSystemFontSize)
        hint.textColor = .secondaryLabelColor
        view.addArrangedSubview(hint)
        view.frame.size=view.fittingSize
    }
    @objc private func selectSize(){
        let index=presets.indexOfSelectedItem
        guard sizes.indices.contains(index) else {width.selectText(nil);return}
        width.stringValue=String(sizes[index].0)
        height.stringValue=String(sizes[index].1)
    }
    @objc private func swapSize(){
        let w=width.stringValue
        width.stringValue=height.stringValue
        height.stringValue=w
        updatePreset()
    }
    private func updatePreset(){
        presets.selectItem(at:sizes.firstIndex(where:{"\($0.0)x\($0.1)" == spec}) ?? sizes.count)
    }
    func controlTextDidChange(_ obj: Notification){updatePreset()}
    func panel(_ sender: Any, validate url: URL) throws {
        for field in [width,height] {
            guard let n=Int(field.stringValue),String(n)==field.stringValue,(128...4096).contains(n),n%2==0 else {
                field.selectText(nil)
                throw NSError(domain:"VidBricks",code:1,userInfo:[NSLocalizedDescriptionKey:ui("画布宽高须为 128–4096 之间的偶数。","Enter even dimensions from 128 to 4096 px.")])
            }
        }
    }
}

private final class Library: ObservableObject {
    static let shared = Library()
    let updates = UpdateManager()
    @Published var recent = [String]()
    @Published var running = Set<String>()
    @Published var busy: String? { didSet { percent = nil } }
    @Published var percent: Int?
    @Published var status = ui("选择工程文件夹后，VidBricks 会在默认浏览器中打开编辑器。", "Choose a project folder to open the editor in your default browser.")
    @Published var failed = false
    private var sessions = [String:Worker]()
    private var current: Worker?
    private init() {
        let demo = documents.appendingPathComponent("studio-demo")
        let seed = fm.fileExists(atPath:demo.appendingPathComponent("vidbricks-project.json").path) ? [demo.path] : []
        recent = UserDefaults.standard.stringArray(forKey:"recent") ?? seed
    }
    func forget(_ path:String) {
        recent.removeAll{$0 == path}; persist()
    }
    private func persist() {
        UserDefaults.standard.set(recent,forKey:"recent")
    }
    @Published var connections = Message()
    @Published var managing = false
    private var manager: Worker?
    @Published var clientStatus=""
    @Published var rendererMessage=""
    @Published var rendererProgress:Int?
    func prepareRenderer(){
        guard !managing else{return}
        managing=true
        rendererMessage=ui("正在连接下载源…","Connecting…")
        let w=Worker();manager=w
        do {try w.start(["renderer"]) { [weak self] msg in
            guard let self else{return}
            guard let msg else{self.managing=false;self.manager=nil;self.rendererProgress=nil;return}
            self.rendererProgress=msg.percent
            self.rendererMessage=msg.error ?? msg.progress ?? msg.message ?? ui("准备失败","Setup failed")
        }} catch {managing=false;manager=nil;rendererMessage=ui("渲染工具不可用","Renderer unavailable")}
    }
    func clients(_ action:String){
        guard !managing else{return}
        managing=true;clientStatus=action=="identity" ? ui("正在读取版本信息…", "Reading build info…") : ui("正在准备客户端插件…", "Preparing client plugin…")
        let w=Worker();manager=w
        do{try w.start(action=="identity" ? ["identity"] : ["clients",action]){[weak self] msg in
            guard let self else{return}
            guard let msg else{self.managing=false;self.manager=nil;return}
            self.clientStatus=msg.error ?? msg.message ?? ui("插件准备失败", "Plugin setup failed")
            if let text=msg.clipboard {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text,forType:.string)
            }
            if let path=msg.directory{NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])}
        }}catch{managing=false;manager=nil;clientStatus=ui("无法准备插件", "Cannot prepare plugin")}
    }
    func addAgent(_ kind:String){
        let panel=NSOpenPanel()
        panel.title=ui("选择原生启动器", "Select native launcher")
        panel.canChooseDirectories=false
        panel.allowsMultipleSelection=false
        panel.showsHiddenFiles=true
        if panel.runModal() == .OK, let file=panel.url {agents(kind,file.path)}
    }
    func agents(_ action:String,_ value:String=""){
        guard !managing else{return}
        managing=true
        let w=Worker();manager=w
        do {try w.start(["agents",action,value]) { [weak self] msg in
            guard let self else{return}
            if let msg {self.connections=msg} else {self.managing=false;self.manager=nil}
        }}catch{managing=false;manager=nil;connections.error=ui("无法检查连接", "Agent discovery unavailable")}
    }
    func drop(_ url:URL){
        guard busy==nil,url.isFileURL else{return}
        var dir:ObjCBool=false
        guard fm.fileExists(atPath:url.path,isDirectory:&dir) else{issue(ui("文件不可访问", "File unavailable"));return}
        if dir.boolValue {inspect(url)}
        else if ["package.json","vidbricks-project.json"].contains(url.lastPathComponent) || url.lastPathComponent.hasSuffix("-agent-project.json"){inspect(url.deletingLastPathComponent())}
        else {issue(ui("请拖入工程文件夹、package.json 或 vidbricks-project.json。", "Drop a project folder, package.json or vidbricks-project.json."))}
    }
    func choose() {
        guard busy == nil else {return}
        let p = NSOpenPanel(); p.canChooseFiles = false; p.canChooseDirectories = true
        p.allowsMultipleSelection = false; p.prompt = ui("选择工程", "Select project"); p.directoryURL = documents
        p.message = ui("选择含工程清单的文件夹。旧版工程将先检查，再另存副本。", "Select a folder with a project manifest. Legacy projects are checked and converted to a copy.")
        if p.runModal() == .OK, let u = p.url { inspect(u) }
    }
    func create() {
        guard busy == nil else {return}
        let p = NSSavePanel(); p.prompt = ui("新建", "New"); p.nameFieldStringValue = ui("我的视频工程", "My video"); p.directoryURL = documents
        let canvas=CanvasFields()
        p.accessoryView=canvas.view; p.delegate=canvas
        p.message = ui("为工程命名并选择保存位置。打开后可以添加素材，或向 AI 描述想法。", "Name your project and choose where to save it. Then add media or describe your idea to AI.")
        if p.runModal() == .OK, let u = p.url {
            guard !fm.fileExists(atPath:u.path) else { issue(ui("该名称已存在，请换个名称。原文件未改动。", "Name already in use. Choose another name. Existing files are unchanged.")); return }
            launch(u.path,mode:"new",entry:canvas.spec)
        }
    }
    private func issue(_ text:String){status = text; failed = true; busy = nil; current = nil}
    private var returning = false
    private func show(_ u:URL, worker:Worker) {
        NSWorkspace.shared.open(u,configuration:.init()) { [weak self,weak worker] app,_ in
            DispatchQueue.main.async {
                guard let self, let worker, worker.process.isRunning else {return}
                worker.browser = app
                guard self.busy == nil else {return}
                self.failed = app == nil
                self.status = app == nil
                    ? ui("无法打开系统浏览器。请设置默认浏览器后重试。","Cannot open the browser. Set a default browser and try again.")
                    : ui("编辑器已在默认浏览器打开，可在此切换工程。","The editor opened in your browser. Switch projects here.")
            }
        }
    }
    func resumeEditor(_ path:String, reopen:Bool=false) {
        guard busy == nil, !returning else {return}
        guard let worker=sessions[path], worker.process.isRunning else {
            issue(ui("工程已停止，请重新打开工程。","Project stopped. Open it again."));return
        }
        if let fileEditor=worker.fileEditor { fileEditor.openEditor(); return }
        guard let u=worker.studio else { issue(ui("工程已停止，请重新打开工程。","Project stopped. Open it again."));return }
        guard reopen else {returnToEditor(u,worker:worker);return}
        returning = true
        Task { @MainActor in
            let statusURL = URL(string:"/editor-status", relativeTo:u)!.absoluteURL
            var request = URLRequest(url:statusURL)
            request.timeoutInterval = 3
            let response = try? await URLSession.shared.data(for:request)
            returning = false
            guard sessions[path] === worker, worker.process.isRunning, busy == nil else {return}
            if let data = response?.0, String(decoding:data,as:UTF8.self) == "free" {
                show(u,worker:worker)
            } else {returnToEditor(u,worker:worker)}
        }
    }
    private func returnToEditor(_ u:URL, worker:Worker) {
        guard !returning else {return}
        let missing = ui("未找到原标签页。如果已关闭，请在更多操作中选择「重新打开编辑器」。","Tab not found. If closed, choose Reopen editor in More actions.")
        guard let id = worker.browser?.bundleIdentifier ?? NSWorkspace.shared.urlForApplication(toOpen:u).flatMap({Bundle(url:$0)?.bundleIdentifier})
            else {issue(missing);return}
        var apps = NSRunningApplication.runningApplications(withBundleIdentifier:id)
        if let first = worker.browser, !first.isTerminated {
            apps.removeAll{$0.processIdentifier == first.processIdentifier}
            apps.insert(first,at:0)
        }
        let candidates = apps
        returning = true
        failed = false
        status = ui("正在切回工程…","Switching to project…")
        DispatchQueue.global(qos:.userInitiated).async { [weak self,weak worker] in
            let editor = EditorFocus(target:u)
            var result = EditorFocus.Result.missing
            for app in candidates {
                result = editor.focus(in:app)
                if result != .missing {break}
            }
            let outcome = result
            DispatchQueue.main.async {
                guard let self else {return}
                self.returning = false
                guard let worker, worker.process.isRunning, self.busy == nil,
                      self.sessions.values.contains(where:{$0 === worker}) else {return}
                self.failed = outcome != .focused
                switch outcome {
                case .focused: self.status = ui("已回到当前工程。","Returned to the project.")
                case .missing: self.status = missing
                case .denied: self.status = ui("请手动切回原标签页，或在系统设置 → 隐私与安全性 → 自动化中允许切换浏览器标签。","Switch tabs manually or allow browser automation in System Settings → Privacy & Security.")
                case .unavailable: self.status = ui("未能切换标签页，请手动切回原编辑器。","Could not switch tabs. Please return to the editor manually.")
                }
            }
        }
    }
    func inspect(_ folder:URL){
        guard busy == nil else {return}
        let path = folder.standardizedFileURL.resolvingSymlinksInPath().path
        if let worker = sessions[path], worker.process.isRunning {
            if let fileEditor=worker.fileEditor { fileEditor.openEditor() }
            else if let u=worker.studio { returnToEditor(u,worker:worker) }
            return
        }
        failed = false; status = ui("正在检查工程…", "Checking project…"); busy = path
        let w = Worker(); current = w
        do {
            try w.start(["inspect",path]) { [weak self,weak w] msg in
                guard let self, let w, self.current === w else {return}
                self.current = nil; self.busy = nil
                guard let msg else {self.issue(ui("工程检查未完成，请确认文件夹可访问。", "Cannot inspect the project. Check folder permissions."));return}
                if let err = msg.error {self.issue(err);return}
                let migrate = msg.migrate == true
                let a = NSAlert()
                a.messageText = migrate ? ui("将旧工程转换为可编辑副本？", "Convert this legacy project to a copy?") : ui("打开“\(folder.lastPathComponent)”？", "Open “\(folder.lastPathComponent)”?")
                let detail = migrate ? ui("原件保留在原位置，副本包含素材和转换报告。", "The original stays in place. The copy includes assets and a conversion report.") : ui("画面组件将在浏览器中运行。请只打开来源可信的工程。", "Drawing components run in your browser. Open only trusted projects.")
                a.informativeText = path+"\n\n"+String(msg.layers ?? 0)+ui(" 个图层。"," layers. ")+detail
                a.addButton(withTitle:migrate ? ui("另存副本…", "Save a copy…") : ui("信任并打开", "Trust and open"))
                a.addButton(withTitle:ui("取消", "Cancel"))
                self.status = ui("已取消，未打开工程。", "Cancelled. Project was not opened.")
                guard a.runModal() == .alertFirstButtonReturn else {return}
                if migrate {
                    let panel = NSSavePanel()
                    panel.directoryURL = folder.deletingLastPathComponent()
                    panel.prompt = ui("转换并打开", "Convert and open")
                    panel.nameFieldStringValue = folder.lastPathComponent+" - VidBricks"
                    panel.message = ui("请在原工程外选择一个新目录。", "Choose a new folder outside the original.")
                    guard panel.runModal() == .OK, let target=panel.url else {return}
                    self.launch(target.path,mode:"migrate",entry:path)
                } else {
                    self.launch(path,mode:"open",entry:"")
                }
            }
        } catch {issue(ui("无法启动内置运行环境，请重新安装应用。", "Cannot start bundled runtime. Reinstall the app."))}
    }
    private func launch(_ path:String,mode:String,entry:String) {
        failed = false; status = mode == "new" ? ui("正在创建空白工程…", "Creating blank project…") : ui("正在准备工程…", "Preparing project…"); busy = path
        let w = Worker();current = w
        do {
            try w.start([mode,path,entry]) { [weak self,weak w] msg in
                guard let self, let w, self.current === w || self.sessions[path] === w else {return}
                if w.stopRequested {
                    self.running.remove(path)
                    if self.sessions[path] === w { self.sessions[path] = nil }
                    if self.current === w { self.current = nil; self.busy = nil }
                    self.failed = false
                    if self.busy == nil { self.status = ui("工程已关闭。", "Project closed.") }
                    return
                }
                if msg == nil || msg?.error != nil {
                    if msg == nil {
                        w.fileEditor?.window?.delegate=nil
                        w.fileEditor?.close()
                        w.fileEditor=nil
                    }
                    self.running.remove(path);self.sessions[path] = nil
                    if self.current === w { self.issue(msg?.error ?? ui("打开失败，请检查工程是否完整。", "Cannot open project. Check the project files.")) }
                    else if self.busy == nil {self.issue(msg?.error ?? ui("工程已关闭。", "Project closed."))}
                    return
                }
                if let response=msg?.fileResponse { w.fileEditor?.receive(response); return }
                if let transport=msg?.fileTransport, transport.transport=="file-bearer" || transport.transport=="desktop" {
                    if w.fileEditor == nil {
                        w.fileEditor=FileEditorWindowController(worker:w)
                        w.fileEditor?.openEditor(agentToken:transport.agentToken)
                    }
                    self.sessions[path]=w; self.running.insert(path); self.busy=nil; self.current=nil
                    self.recent.removeAll{$0 == path}; self.recent.insert(path,at:0); self.persist()
                    self.failed=false; self.status=ui("编辑器已在 VidBricks 窗口打开。","The editor opened in a VidBricks window.")
                    return
                }
                if let msg, msg.legacyChoice == true, self.current === w {
                    let alert = NSAlert()
                    alert.messageText = ui("检测到旧版后台", "Older service detected")
                    alert.informativeText = msg.message ?? ""
                    if msg.canKeep == true { alert.addButton(withTitle:ui("保留旧版并继续", "Keep and continue")) }
                    let cancel = alert.addButton(withTitle:ui("取消", "Cancel"))
                    cancel.keyEquivalent = "\u{1b}"
                    if msg.canStop == true {
                        let stop = alert.addButton(withTitle:ui("停止旧版并继续", "Stop and continue"))
                        stop.hasDestructiveAction = true
                    }
                    let index = alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
                    guard self.current === w else { return }
                    let keep = msg.canKeep == true && index == 0
                    let stop = msg.canStop == true && index == alert.buttons.count - 1
                    guard keep || stop else {
                        w.stop(); self.current = nil; self.busy = nil
                        self.status = ui("已取消，未打开工程。", "Cancelled. Project was not opened.")
                        return
                    }
                    do { try w.input.fileHandleForWriting.write(contentsOf:Data((keep ? "keep\n" : "stop\n").utf8)) }
                    catch { w.stop(); self.issue(ui("无法处理选择，请重试。", "Could not apply your choice. Please retry.")) }
                    return
                }
                if let progress = msg?.progress, self.current === w {self.status = progress; self.percent = msg?.percent}
                guard let ready = msg?.ready, let u = URL(string:ready), u.scheme=="http",u.host=="127.0.0.1",u.port != nil,u.fragment?.hasPrefix("vidbricks=") == true else {return}
                w.studio = u; self.sessions[path] = w; self.running.insert(path); self.busy = nil; self.current = nil
                self.recent.removeAll{$0 == path}; self.recent.insert(path,at:0)
                self.persist(); self.show(u,worker:w)
            }
        } catch {issue(ui("无法启动内置运行环境，请重新安装应用。", "Cannot start bundled runtime. Reinstall the app."))}
    }
    func cancel() {
        current?.stop();current = nil; busy = nil; status = ui("操作已取消。已创建的文件会保留，可重新打开。", "Cancelled. Created files are available to reopen.")
    }
    func close(_ path:String){
        let a = NSAlert();a.messageText = ui("停止此工程的编辑器？", "Stop the editor for this project?");a.informativeText = ui("请先在编辑器中保存改动。未保存的草稿可能丢失。", "Save changes in the editor first. Unsaved drafts may be lost.")
        a.addButton(withTitle:ui("停止", "Stop"));a.addButton(withTitle:ui("取消", "Cancel"))
        if a.runModal() == .alertFirstButtonReturn {sessions.removeValue(forKey:path)?.stop();running.remove(path);status = ui("工程已停止。", "Project stopped.");failed = false}
    }
    func stopAll(){ current?.stop();sessions.values.forEach{$0.stop()} }
}

private struct TaskProgress: View {
    let title: String
    let percent: Int?
    var body: some View {
        VStack(alignment:.leading, spacing:4) {
            HStack(spacing:6) {
                Text(title).lineLimit(1).help(title)
                Spacer(minLength:0)
                if let percent { Text("\(percent)%").monospacedDigit().foregroundStyle(.secondary) }
            }
            ProgressView(value:percent.map { Double($0)/100 })
                .progressViewStyle(.linear).tint(accent).accessibilityLabel(title)
        }
    }
}

private struct UpdateStatus: View {
    @ObservedObject var updates: UpdateManager
    var body: some View {
        if updates.checking {
            TaskProgress(title:updates.status,percent:updates.percent).frame(width:180)
        } else if !updates.status.isEmpty {
            Text(updates.status).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true).help(updates.status).textSelection(.enabled)
        }
    }
}

private struct Home: View {
    @ObservedObject var library = Library.shared
    @ObservedObject var updates = Library.shared.updates
    @AppStorage(languageKey) private var language = "zh"
    @State private var targeted=false
    @State private var showingDetails=false
    @State private var plugins=false
    var body: some View {
        VStack(alignment:.leading,spacing:0){
            HStack(spacing:10){
                Image(nsImage:NSApplication.shared.applicationIconImage)
                    .resizable().scaledToFit().frame(width:48,height:48).accessibilityHidden(true)
                VStack(alignment:.leading,spacing:4){
                    Text("VidBricks").font(.system(size:23,weight:.bold)).lineLimit(1).minimumScaleFactor(0.85)
                    Text(ui("拖入工程文件夹或工程清单", "Drop a folder or manifest")).font(.callout).lineLimit(2).foregroundStyle(.secondary)
                }
                Spacer()
                Picker("Language / 语言", selection: Binding(
                    get: { language },
                    set: { value in
                        language = value
                        if !library.failed {
                            library.status = ui("新开的编辑器窗口将使用简体中文。", "New editor windows will open in English.")
                        }
                    }
                )) {
                    Text("简体中文").tag("zh")
                    Text("English").tag("en")
                }.labelsHidden().controlSize(.large).frame(width:104)
                Button {library.create()} label:{Label(ui("新建工程", "New"),systemImage:"plus")}.keyboardShortcut("n").controlSize(.large)
                Button {library.choose()} label:{Label(ui("打开工程", "Open"),systemImage:"folder")}.keyboardShortcut("o").controlSize(.large).buttonStyle(.borderedProminent).tint(accent)
            }.padding(24).disabled(library.busy != nil)
            Divider()
            HStack{Text(ui("最近使用", "Recent projects")).font(.headline);Spacer();Button(ui("插件与工具", "Tools")){plugins=true}.controlSize(.small).disabled(library.busy != nil)}.padding(.horizontal,24).padding(.vertical,16)
            if library.recent.isEmpty {
                VStack(spacing:14){Image(systemName:"folder.badge.plus").font(.largeTitle).foregroundStyle(accent);Text(ui("开始制作第一条视频", "Create your first video")).font(.headline);Text(ui("点「新建工程」从空白画布开始，或打开已有的工程文件夹。", "Click New to start with a blank canvas or open an existing project folder.")).foregroundStyle(.secondary)}.frame(maxWidth:.infinity,maxHeight:.infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing:8){
                        ForEach(library.recent,id:\.self){path in
                            let folder = URL(fileURLWithPath:path)
                            let live = library.running.contains(path)
                            HStack(spacing:12){
                                Image(systemName:live ? "play.circle.fill":"folder.fill").font(.system(size:22)).foregroundStyle(live ? Color.green:accent)
                                VStack(alignment:.leading,spacing:5){Text(folder.lastPathComponent).font(.headline).lineLimit(1);Text((path as NSString).abbreviatingWithTildeInPath).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)}
                                Spacer()
                                Button(live ? ui("回到编辑器", "Return to editor"):ui("打开", "Open")){if live {library.resumeEditor(path)} else {library.inspect(folder)}}
                                Menu {
                                    Button(ui("在访达中显示", "Show in Finder")){NSWorkspace.shared.activateFileViewerSelecting([folder])}
                                    if live {
                                        Button(ui("重新打开编辑器", "Reopen editor")){library.resumeEditor(path,reopen:true)}
                                        Button(ui("停止工程", "Stop project")){library.close(path)}
                                    }
                                    else {Button(ui("从列表移除", "Remove from list")){library.forget(path)}}
                                } label: {Image(systemName:"ellipsis.circle")}.menuStyle(.borderlessButton).frame(width:30)
                            }.padding(16).background(Color.primary.opacity(0.045),in:RoundedRectangle(cornerRadius:12))
                        }
                    }.padding(.horizontal,24).padding(.bottom,16).disabled(library.busy != nil)
                }
            }
            Divider()
            HStack(spacing:10){
                VStack(alignment:.leading,spacing:5) {
                    HStack(spacing:8) {
                        if library.busy != nil {
                            TaskProgress(title:library.status,percent:library.percent).font(.callout).frame(minWidth:175,maxWidth:320)
                            Button(ui("取消", "Cancel")){library.cancel()}
                        } else {
                            Image(systemName:library.failed ? "exclamationmark.triangle.fill":"info.circle").foregroundStyle(library.failed ? Color.orange:accent)
                            Text(String(library.status.prefix { !$0.isNewline }))
                                .font(.callout).lineLimit(2).fixedSize(horizontal:false,vertical:true).help(library.status)
                            if library.failed || library.status.contains(where: { $0.isNewline }) {
                                Button(ui("详情", "Details")) { showingDetails=true }
                                    .fixedSize()
                                    .popover(isPresented:$showingDetails,arrowEdge:.top) {
                                        VStack(alignment:.leading,spacing:12) {
                                            HStack {
                                                Text(ui("工程详情", "Project details")).font(.headline)
                                                Spacer()
                                                Button(ui("复制", "Copy")) {
                                                    NSPasteboard.general.clearContents()
                                                    NSPasteboard.general.setString(library.status,forType:.string)
                                                }
                                            }
                                            ScrollView {
                                                Text(library.status).textSelection(.enabled)
                                                    .frame(maxWidth:.infinity,alignment:.leading)
                                            }.frame(maxHeight:240)
                                        }.padding(16).frame(width:440)
                                    }
                            }
                        }
                    }
                    UpdateStatus(updates:updates).font(.caption)
                }
                Spacer(minLength:0)
                if updates.available { Button(ui("立即下载并安装", "Install update")){updates.check(install:true)} }
                Toggle(ui("自动更新", "Auto-update"),isOn:$updates.automatic).toggleStyle(.switch).font(.callout).fixedSize().help(ui("自动检查并安装 GitHub 最新稳定版", "Automatically install stable updates from GitHub"))
                Button(ui("检查更新", "Updates")){updates.check()}.disabled(updates.checking)
            }.padding(.horizontal,24).padding(.vertical,16)
        }.frame(minWidth:710,idealWidth:780,minHeight:390,idealHeight:480)
        .overlay(RoundedRectangle(cornerRadius:10).stroke(targeted ? accent : Color.clear,lineWidth:3).allowsHitTesting(false))
        .onDrop(of:["public.file-url"],isTargeted:$targeted){ providers in
            guard providers.count==1,let p=providers.first,library.busy==nil else{return false}
            p.loadItem(forTypeIdentifier:"public.file-url",options:nil){item,_ in
                guard let data=item as? Data,let u=URL(dataRepresentation:data,relativeTo:nil) else{return}
                DispatchQueue.main.async {library.drop(u)}
            };return true
        }
        .sheet(isPresented:$plugins){
            VStack(alignment:.leading,spacing:12){
                HStack{
                    Text(ui("插件与外部工具", "Plugins and tools")).font(.title2)
                    Spacer()
                    if library.managing {TaskProgress(title:ui("正在处理…", "Working…"),percent:library.rendererProgress).font(.caption).frame(width:180)}
                    Button(ui("完成", "Done")){plugins=false}.disabled(library.managing)
                }.interactiveDismissDisabled(library.managing)
                HStack {
                    Button(ui("准备离线渲染", "Prepare offline rendering")){library.prepareRenderer()}.disabled(library.managing)
                    Text(library.rendererMessage.isEmpty ? ui("首次下载独立渲染工具约 106 MB，后续可离线使用。", "The first download is about 106 MB. Works offline afterwards.") : library.rendererMessage)
                        .font(.callout).textSelection(.enabled)
                }
                Divider()
                Text(ui("本机 Agent", "Local agents")).font(.headline)
                Text(library.connections.error ?? library.connections.source ?? ui("可随时切换，未选择时手动指定。", "Choose an agent in the editor."))
                    .lineLimit(2).textSelection(.enabled)
                HStack{
                    Button(ui("重新检测", "Rescan")){library.agents("status")}
                    Menu(ui("首选连接", "Preferred agent")){
                        Button(ui("每次选择", "Ask each time")){library.agents("use")}
                        ForEach(library.connections.agents ?? []) { link in
                            Button((library.connections.preferred == link.id ? "✓ " : "")+link.name){library.agents("use",link.id)}.disabled(!link.available).help(link.location ?? link.name)
                        }
                    }
                    Menu(ui("添加启动器", "Add launcher")){
                        ForEach(["acp","claude","codex","pi"],id:\.self){ kind in
                            Button(kind.uppercased()){library.addAgent(kind)}
                        }
                    }
                    Menu(ui("移除连接", "Unlink")){
                        ForEach((library.connections.agents ?? []).filter{$0.custom == true}){ link in
                            Button(link.name){library.agents("unlink",link.id)}.help(link.location ?? link.name)
                        }
                    }.disabled(!(library.connections.agents ?? []).contains{$0.custom == true})
                }.disabled(library.managing).onAppear{library.agents("status")}
                Text(ui("在编辑器选择终端或 APP 会话。账号、模型、技能和权限由原生客户端管理。", "Choose a terminal or app session in the editor. Your client manages sign-in, models, skills and permissions."))
                Divider()
                Text(ui("Codex 插件", "Codex plugin")).font(.headline)
                Text(ui("在 Codex 添加 GitHub 市场或解压后的 ZIP 目录，再安装插件。插件通过 MCP 读取图层和选区，修改进入可撤销草稿。", "Add the GitHub marketplace or extracted ZIP folder in Codex, then install the plugin. MCP reads layers and selections. Edits go into an undoable draft."))
                HStack{
                    Button(ui("复制 GitHub 市场地址", "Copy marketplace URL")){library.clients("marketplace")}
                    Button(ui("导出 Codex 插件 ZIP", "Export Codex ZIP")){library.clients("codex")}
                    Button(ui("复制 Codex MCP 配置", "Copy Codex MCP")){library.clients("mcp")}
                }.disabled(library.managing)
                if !library.clientStatus.isEmpty {Text(library.clientStatus).font(.callout).textSelection(.enabled)}
                Text(ui("插件需要 Codex 能运行 node。也可单独使用 MCP 配置，直接调用应用内置运行环境。两种接入方式任选其一。", "Codex needs Node.js for the plugin. Alternatively, use the MCP configuration with the bundled runtime.")).font(.caption).foregroundStyle(.secondary)
                Divider()
                Text(ui("应用更新", "App updates")).font(.headline)
                Text("VidBricks " + displayVersion).font(.callout).textSelection(.enabled)
                Toggle(ui("自动检查并安装 GitHub 最新稳定版", "Automatically install stable updates from GitHub"),isOn:$updates.automatic)
                HStack {
                    Button(ui("版本诊断", "Build info")){library.clients("identity")}.disabled(library.managing)
                    Button(ui("检查更新", "Updates")){updates.check()}.disabled(updates.checking || library.managing)
                    Button(ui("下载并安装", "Install update")){updates.check(install:true)}.disabled(updates.checking || library.managing)
                    UpdateStatus(updates:updates).font(.callout)
                }
                Text(ui("保存并空闲后刷新编辑器，新任务使用最新业务补丁。完整升级会替换应用，保留工程和设置。首次安装的 macOS 安全提示取决于 Apple 开发者签名与公证。", "Editors reload when saved and idle. New tasks use updated logic. Full upgrades preserve projects and settings. First-launch warnings depend on Apple signing and notarization."))
                    .font(.caption).foregroundStyle(.secondary)
                Divider()
                HStack{
                    Button(ui("复制应用 MCP 配置", "Copy app MCP")){
                        let config:[String:Any]=["mcpServers":["studio":["command":resources.appendingPathComponent("runtime/node").path,"args":[resources.appendingPathComponent("agent/bin.mjs").path,"mcp","--app","--stdio"]]]]
                        if let data=try? JSONSerialization.data(withJSONObject:config,options:.prettyPrinted),let text=String(data:data,encoding:.utf8){NSPasteboard.general.clearContents();NSPasteboard.general.setString(text,forType:.string)}
                    }
                    Button(ui("导出 Claude Desktop 扩展", "Export Claude extension")){library.clients("claude")}.disabled(library.managing)
                    Button(ui("复制 Pi 扩展路径", "Copy Pi path")){
                        NSPasteboard.general.clearContents();NSPasteboard.general.setString(resources.appendingPathComponent("agent/src/studio-extension.mjs").path,forType:.string)
                    }
                }
                HStack{
                    Button(ui("查看 Skill", "View Skill")){NSWorkspace.shared.activateFileViewerSelecting([resources.appendingPathComponent("agent/skills/vidbricks/SKILL.md")])}
                    Button(ui("接入教程", "Setup guide")){NSWorkspace.shared.open(resources.appendingPathComponent("agent/CHATGPT.md"))}
                    Button(ui("复制 CLI 路径", "Copy CLI path")){NSPasteboard.general.clearContents();NSPasteboard.general.setString(resources.appendingPathComponent("studio-agent").path,forType:.string)}
                }
            }.frame(width:610).padding(24)
        }
    }
}
private class Delegate:NSObject,NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.activate(ignoringOtherApps:true)
        // Capture only our visible library, without screen-recording access on hosted runners.
        if ProcessInfo.processInfo.environment["VIDBRICKS_LAUNCH_SMOKE"] == "1" {
            DispatchQueue.main.asyncAfter(deadline: .now()+1) { self.captureLibrary() }
        }
    }
    private func captureLibrary() {
        guard let window = NSApp.windows.first(where: {
            $0.isVisible && $0.title == ui("工程库", "Project library")
        }), let content = window.contentView else {
            DispatchQueue.main.asyncAfter(deadline: .now()+0.25) { self.captureLibrary() }
            return
        }
        // The composited window can omit SwiftUI text in bitmap caches.
        // Render the same Home and library state offscreen at the live content size.
        let size = content.bounds.size
        let view = NSHostingView(rootView: Home().frame(width:size.width, height:size.height)
            .background(Color(nsColor:.windowBackgroundColor)).environment(\.colorScheme,.light))
        view.frame = NSRect(origin:.zero,size:size)
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        let destination = fm.temporaryDirectory.appendingPathComponent("library-\(ProcessInfo.processInfo.processIdentifier).png")
        do {
            guard let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: destination, options: [.atomic])
        } catch { NSLog("Library capture failed: %@", error.localizedDescription) }
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if Library.shared.busy != nil || !Library.shared.running.isEmpty {
            let a = NSAlert();a.messageText = ui("退出并停止应用正在管理的工程？", "Quit and stop managed projects?");a.informativeText = ui("请先保存编辑器中的草稿。只关闭窗口不会停止工程。", "Save editor drafts first. Closing the window alone keeps projects running.");a.addButton(withTitle:ui("退出", "Quit"));a.addButton(withTitle:ui("取消", "Cancel"))
            if a.runModal() != .alertFirstButtonReturn {return .terminateCancel}
        }
        Library.shared.stopAll();return .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool { true }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {if !flag {sender.windows.first(where:{$0.canBecomeMain})?.makeKeyAndOrderFront(nil)};return true}
}
@main struct StudioApp: App {
    @AppStorage(languageKey) private var language = "zh"
    @NSApplicationDelegateAdaptor(Delegate.self) private var delegate
    var body: some Scene {Window(language == "en" ? "Project library" : "工程库",id:"library"){Home()}.defaultSize(width:720,height:480)}
}
