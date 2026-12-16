import SwiftUI
import AppKit

private let fm = FileManager.default
private let documents = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
private let resources = Bundle.main.resourceURL!
private let accent = Color(red:0.22, green:0.38, blue:0.88)
private struct Message: Decodable {
    var error: String?
    var progress: String?
    var ready: String?
    var pick: Bool?
    var install: Bool?
    var editable: Bool?
}

// A dedicated pipe carries the binding URL to Launch Services, never to a log or preferences.
private final class Worker {
    let process = Process()
    let input = Pipe()
    let output = Pipe()
    var studio: URL?
    func start(_ args:[String], deliver:@escaping (Message?)->Void) throws {
        process.executableURL = resources.appendingPathComponent("runtime/node")
        process.arguments = [resources.appendingPathComponent("workspace.mjs").path] + args
        process.currentDirectoryURL = resources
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
    func stop() { try? input.fileHandleForWriting.close() }
}

private final class Library: ObservableObject {
    static let shared = Library()
    @Published var recent = [String]()
    @Published var running = Set<String>()
    @Published var busy: String?
    @Published var status = "选择工程文件夹，Studio 将在默认浏览器中打开。"
    @Published var failed = false
    private var sessions = [String:Worker]()
    private var current: Worker?
    private var entries = UserDefaults.standard.dictionary(forKey:"entries") as? [String:String] ?? [:]
    private init() {
        let demo = documents.appendingPathComponent("studio-demo")
        let seed = fm.fileExists(atPath:demo.appendingPathComponent("remotion-agent-project.json").path) ? [demo.path] : []
        recent = UserDefaults.standard.stringArray(forKey:"recent") ?? seed
    }
    func forget(_ path:String) {
        recent.removeAll{$0 == path}; entries[path] = nil; persist()
    }
    private func persist() {
        UserDefaults.standard.set(recent,forKey:"recent")
        UserDefaults.standard.set(entries,forKey:"entries")
    }
    func choose() {
        guard busy == nil else {return}
        let p = NSOpenPanel(); p.canChooseFiles = false; p.canChooseDirectories = true
        p.allowsMultipleSelection = false; p.prompt = "选择工程"; p.directoryURL = documents
        p.message = "选择包含 package.json 的文件夹，无需复制或迁移工程。"
        if p.runModal() == .OK, let u = p.url { inspect(u) }
    }
    func create() {
        guard busy == nil else {return}
        let p = NSSavePanel(); p.prompt = "新建"; p.nameFieldStringValue = "我的视频工程"; p.directoryURL = documents
        p.message = "选择保存位置。将从分层样板创建新文件夹并准备依赖，不会生成视频。"
        if p.runModal() == .OK, let u = p.url {
            guard !fm.fileExists(atPath:u.path) else { issue("该名称已存在，请换个名称。原文件未改动。"); return }
            launch(u.path,mode:"new",entry:"")
        }
    }
    private func issue(_ text:String){status = text; failed = true; busy = nil; current = nil}
    private func show(_ u:URL) {
        if NSWorkspace.shared.open(u) {status = "Studio 已在默认浏览器打开。可随时从这里切换工程。"; failed = false}
        else {issue("无法打开系统浏览器。请设置默认浏览器后重试。")}
    }
    func inspect(_ folder:URL, entry:String? = nil){
        guard busy == nil else {return}
        let path = folder.standardizedFileURL.resolvingSymlinksInPath().path
        if let worker = sessions[path], worker.process.isRunning, let u = worker.studio {show(u);return}
        failed = false; status = "正在检查工程…"; busy = path
        let selected = entry ?? entries[path] ?? ""
        let w = Worker(); current = w
        do {
            try w.start(["inspect",path,selected]) { [weak self,weak w] msg in
                guard let self, let w, self.current === w else {return}
                self.current = nil; self.busy = nil
                guard let msg else {self.issue("工程检查未完成，请确认文件夹可访问。");return}
                if let err = msg.error {self.issue(err);return}
                if msg.pick == true {
                    let p = NSOpenPanel();p.directoryURL = URL(fileURLWithPath:path);p.prompt = "选择入口"
                    p.message = "未识别入口。请选择工程内调用 registerRoot 的文件，例如 src/index.tsx。"
                    self.status = "请选择工程入口。"
                    guard p.runModal() == .OK, let url = p.url else {return}
                    let chosen = url.resolvingSymlinksInPath().path
                    guard chosen.hasPrefix(path+"/"), ["tsx","jsx","ts","js","mjs","mts","cjs","cts"].contains(url.pathExtension) else {self.issue("请选择工程文件夹中的 JavaScript 或 TypeScript 入口文件。");return}
                    self.inspect(folder,entry:String(chosen.dropFirst(path.count+1)));return
                }
                let install = msg.install == true
                let a = NSAlert();a.messageText = "打开“\(folder.lastPathComponent)”？"
                a.informativeText = path+"\n\n"+(install ? "需要下载并安装工程依赖，可能更新依赖锁文件。\n" : "")+(msg.editable == true ? "" : "此工程未声明精修对象，部分精修功能不可用。\n")+"Studio 会运行工程代码，请只打开来源可信的工程。"
                a.addButton(withTitle:install ? "安装依赖并打开" : "信任并打开");a.addButton(withTitle:"取消")
                guard a.runModal() == .alertFirstButtonReturn else {self.status = "已取消，未打开工程。";return}
                self.launch(path,mode:install ? "install":"open",entry:selected)
            }
        } catch {issue("无法启动内置运行环境，请重新安装应用。")}
    }
    private func launch(_ path:String,mode:String,entry:String) {
        failed = false; status = mode == "new" ? "正在创建分层样板…" : "正在准备工程…"; busy = path
        let w = Worker();current = w
        do {
            try w.start([mode,path,entry]) { [weak self,weak w] msg in
                guard let self, let w, self.current === w || self.sessions[path] === w else {return}
                if msg == nil || msg?.error != nil {
                    self.running.remove(path);self.sessions[path] = nil
                    if self.current === w { self.issue(msg?.error ?? "打开失败，请检查工程是否完整。") }
                    else if self.busy == nil {self.issue(msg?.error ?? "工程已关闭。")}
                    return
                }
                if let progress = msg?.progress {self.status = progress}
                guard let ready = msg?.ready, let u = URL(string:ready), u.scheme=="http",u.host=="localhost",u.port != nil,u.fragment?.hasPrefix("remotion-agent=") == true else {return}
                w.studio = u; self.sessions[path] = w; self.running.insert(path); self.busy = nil; self.current = nil
                self.recent.removeAll{$0 == path}; self.recent.insert(path,at:0)
                self.entries[path] = entry.isEmpty ? nil : entry; self.persist(); self.show(u)
            }
        } catch {issue("无法启动内置运行环境，请重新安装应用。")}
    }
    func cancel() {
        current?.stop();current = nil; busy = nil; status = "操作已取消。已创建的文件会保留，可重新打开。"
    }
    func close(_ path:String){
        let a = NSAlert();a.messageText = "停止此工程的 Studio？";a.informativeText = "请先在浏览器中保存改动。未保存的草稿可能丢失。"
        a.addButton(withTitle:"停止");a.addButton(withTitle:"取消")
        if a.runModal() == .alertFirstButtonReturn {sessions.removeValue(forKey:path)?.stop();running.remove(path);status = "工程已停止。";failed = false}
    }
    func stopAll(){ current?.stop();sessions.values.forEach{$0.stop()} }
}

private struct Home: View {
    @ObservedObject var library = Library.shared
    var body: some View {
        VStack(alignment:.leading,spacing:0){
            HStack(spacing:14){
                Image(systemName:"play.rectangle.on.rectangle.fill").font(.system(size:32)).foregroundStyle(accent)
                VStack(alignment:.leading,spacing:4){
                    Text("Remotion Studio Agent").font(.system(size:23,weight:.bold))
                    Text("视频工程库").foregroundStyle(.secondary)
                }
                Spacer()
                Button {library.create()} label:{Label("新建工程",systemImage:"plus")}.keyboardShortcut("n").controlSize(.large)
                Button {library.choose()} label:{Label("打开工程",systemImage:"folder")}.keyboardShortcut("o").controlSize(.large).buttonStyle(.borderedProminent).tint(accent)
            }.padding(24).disabled(library.busy != nil)
            Divider()
            HStack{Text("最近使用").font(.headline);Spacer();Text("工程保存在原位置").foregroundStyle(.secondary).font(.caption)}.padding(.horizontal,24).padding(.vertical,16)
            if library.recent.isEmpty {
                VStack(spacing:14){Image(systemName:"folder.badge.plus").font(.largeTitle).foregroundStyle(accent);Text("打开第一个 Remotion 工程").font(.headline);Text("选择包含 package.json 的工程文件夹，或新建一个分层样板。").foregroundStyle(.secondary)}.frame(maxWidth:.infinity,maxHeight:.infinity)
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
                                Button(live ? "回到 Studio":"打开"){library.inspect(folder)}
                                Menu {
                                    Button("在访达中显示"){NSWorkspace.shared.activateFileViewerSelecting([folder])}
                                    if live {Button("停止工程"){library.close(path)}}
                                    else {Button("从列表移除"){library.forget(path)}}
                                } label: {Image(systemName:"ellipsis.circle")}.menuStyle(.borderlessButton).frame(width:30)
                            }.padding(16).background(Color.primary.opacity(0.045),in:RoundedRectangle(cornerRadius:12))
                        }
                    }.padding(.horizontal,24).padding(.bottom,16).disabled(library.busy != nil)
                }
            }
            Divider()
            HStack(spacing:10){
                if library.busy != nil {ProgressView().controlSize(.small)}
                else {Image(systemName:library.failed ? "exclamationmark.triangle.fill":"info.circle").foregroundStyle(library.failed ? Color.orange:accent)}
                Text(library.status).font(.callout).textSelection(.enabled).fixedSize(horizontal:false,vertical:true)
                Spacer();if library.busy != nil {Button("取消"){library.cancel()}}
            }.padding(.horizontal,24).padding(.vertical,16)
        }.frame(minWidth:630,idealWidth:720,minHeight:390,idealHeight:480)
    }
}
private class Delegate:NSObject,NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {NSApp.activate(ignoringOtherApps:true)}
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if Library.shared.busy != nil || !Library.shared.running.isEmpty {
            let a = NSAlert();a.messageText = "退出并停止应用正在管理的工程？";a.informativeText = "请先保存 Studio 中的草稿。只关闭窗口不会停止工程。";a.addButton(withTitle:"退出");a.addButton(withTitle:"取消")
            if a.runModal() != .alertFirstButtonReturn {return .terminateCancel}
        }
        Library.shared.stopAll();return .terminateNow
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {if !flag {sender.windows.first(where:{$0.canBecomeMain})?.makeKeyAndOrderFront(nil)};return true}
}
@main struct StudioApp: App {
    @NSApplicationDelegateAdaptor(Delegate.self) private var delegate
    var body: some Scene {Window("工程库",id:"library"){Home()}.defaultSize(width:720,height:480)}
}
