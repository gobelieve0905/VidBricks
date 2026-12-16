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
    var message: String?
    var directory: String?
    var clipboard: String?
    var source: String?
    var version: String?
    var installed: Bool?
    var disabled: Bool?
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

private final class UpdateManager: ObservableObject {
    @Published var status = ""
    @Published var automatic: Bool {
        didSet {
            UserDefaults.standard.set(automatic, forKey:"automaticUpdates")
            if automatic { check(automatic:true) }
        }
    }
    private var timer: Timer?
    init() {
        automatic = UserDefaults.standard.bool(forKey:"automaticUpdates")
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 60 * 60, repeats: true) { [weak self] _ in
            guard let self, self.automatic else { return }
            self.check(automatic: true)
        }
        if automatic { DispatchQueue.main.asyncAfter(deadline:.now()+3) { [weak self] in self?.check(automatic:true) } }
    }
    func check(automatic: Bool = false) {
        guard let url=URL(string:"https://api.github.com/repos/gobelieve0905/remotion-studio-agent/releases/latest") else{return}
        status="正在检查更新…"
        var request=URLRequest(url:url);request.setValue("application/vnd.github+json",forHTTPHeaderField:"Accept")
        URLSession.shared.dataTask(with:request){[weak self] data,_,error in
            guard let self else{return}
            guard let data, let object=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
                  let tag=object["tag_name"] as? String,
                  let assets=object["assets"] as? [[String:Any]],
                  let asset=assets.first(where:{($0["name"] as? String)?.hasSuffix("mac-arm64.dmg")==true}),
                  let expected=(asset["digest"] as? String)?.replacingOccurrences(of:"sha256:",with:""),
                  let raw=asset["browser_download_url"] as? String,let download=URL(string:raw) else {
                DispatchQueue.main.async { self.status="检查更新失败：\(error?.localizedDescription ?? "GitHub Release 信息无效")" };return
            }
            let current=Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
            let latest=tag.trimmingCharacters(in:CharacterSet(charactersIn:"v"))
            if latest.compare(current,options:.numeric) != .orderedDescending {
                DispatchQueue.main.async { self.status="当前已是最新版 v\(current)" };return
            }
            guard automatic else { DispatchQueue.main.async { self.status="发现新版本 \(tag)。启用自动更新后会下载安装。" };return }
            DispatchQueue.main.async { self.status="正在下载 \(tag)…" }
            URLSession.shared.downloadTask(with:download){file,_,downloadError in
                guard let file,downloadError==nil else {DispatchQueue.main.async{self.status="更新下载失败：\(downloadError?.localizedDescription ?? "未知错误")"};return}
                do {
                    let target=FileManager.default.temporaryDirectory.appendingPathComponent("Remotion-Studio-Agent-update.dmg")
                    try? FileManager.default.removeItem(at:target);try FileManager.default.moveItem(at:file,to:target)
                    let helper=resources.appendingPathComponent("update-macos.sh")
                    let appPath=Bundle.main.bundleURL.path
                    let process=Process()
                    if FileManager.default.isWritableFile(atPath:URL(fileURLWithPath:appPath).deletingLastPathComponent().path) {
                        process.executableURL=URL(fileURLWithPath:"/bin/bash")
                        process.arguments=[helper.path,target.path,appPath,expected]
                    } else {
                        process.executableURL=URL(fileURLWithPath:"/usr/bin/osascript")
                        process.arguments=["-e","on run argv","-e","do shell script (quoted form of item 1 of argv) & \" \" & (quoted form of item 2 of argv) & \" \" & (quoted form of item 3 of argv) & \" \" & (quoted form of item 4 of argv) with administrator privileges","-e","end run",helper.path,target.path,appPath,expected]
                    }
                    try process.run()
                    DispatchQueue.main.async { self.status="已下载更新，正在替换应用…";NSApp.terminate(nil) }
                } catch { DispatchQueue.main.async { self.status="无法启动更新程序：\(error.localizedDescription)" } }
            }.resume()
        }.resume()
    }
}

private final class Library: ObservableObject {
    static let shared = Library()
    let updates = UpdateManager()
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
    @Published var plugin = Message()
    @Published var managing = false
    private var manager: Worker?
    @Published var clientStatus=""
    func clients(_ action:String){
        guard !managing else{return}
        managing=true;clientStatus="正在准备客户端插件…"
        let w=Worker();manager=w
        do{try w.start(["clients",action]){[weak self] msg in
            guard let self else{return}
            guard let msg else{self.managing=false;self.manager=nil;return}
            self.clientStatus=msg.error ?? msg.message ?? "插件准备失败"
            if let text=msg.clipboard {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text,forType:.string)
            }
            if let path=msg.directory{NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:path)])}
        }}catch{managing=false;manager=nil;clientStatus="无法准备插件"}
    }
    func manage(_ action:String){
        guard !managing else{return}
        managing=true
        let w=Worker();manager=w
        do {try w.start(["plugin",action]) { [weak self] msg in
            guard let self else{return}
            if let msg {self.plugin=msg} else {self.managing=false;self.manager=nil}
        }}catch{managing=false;manager=nil;plugin.error="插件管理不可用"}
    }
    func drop(_ url:URL){
        guard busy==nil,url.isFileURL else{return}
        var dir:ObjCBool=false
        guard fm.fileExists(atPath:url.path,isDirectory:&dir) else{issue("文件不可访问");return}
        if dir.boolValue {inspect(url)}
        else if ["package.json","remotion-agent-project.json"].contains(url.lastPathComponent){inspect(url.deletingLastPathComponent())}
        else {issue("请拖入工程文件夹、package.json 或 remotion-agent-project.json。")}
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
    @ObservedObject var updates = Library.shared.updates
    @State private var targeted=false
    @State private var plugins=false
    var body: some View {
        VStack(alignment:.leading,spacing:0){
            HStack(spacing:14){
                Image(systemName:"play.rectangle.on.rectangle.fill").font(.system(size:32)).foregroundStyle(accent)
                VStack(alignment:.leading,spacing:4){
                    Text("Remotion Studio Agent").font(.system(size:23,weight:.bold))
                    Text("拖入工程文件夹或工程清单").foregroundStyle(.secondary)
                }
                Spacer()
                Button("插件与工具"){plugins=true}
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
                Spacer()
                if !updates.status.isEmpty { Text(updates.status).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                if updates.status.contains("发现新版本") { Button("立即下载并安装"){updates.check(automatic:true)} }
                Toggle("自动更新",isOn:$updates.automatic).toggleStyle(.switch).labelsHidden().help("自动检查并安装 GitHub 最新正式版")
                Button("检查更新"){updates.check()}
                if library.busy != nil {Button("取消"){library.cancel()}}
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
            VStack(alignment:.leading,spacing:16){
                HStack{Text("插件与外部工具").font(.title2);Spacer();Button("完成"){plugins=false}}
                Text("Pi Agent · "+(library.plugin.source ?? "可选，尚未检测")+" "+(library.plugin.version ?? "")).font(.headline)
                if let error=library.plugin.error {Text(error).foregroundColor(.orange)}
                HStack{
                    if library.plugin.installed==true {
                        Button(library.plugin.disabled==true ? "启用插件":"禁用插件"){library.manage(library.plugin.disabled==true ? "enable":"disable")}
                        Button("更新插件"){library.manage("update")}
                        Button("卸载插件"){library.manage("uninstall")}
                    }else if library.plugin.source != nil && library.plugin.version==nil {Button("安装 Pi 插件"){library.manage("install")}}
                    if library.plugin.version != nil {Button("打开 Pi 终端"){NSWorkspace.shared.open(resources.appendingPathComponent("Pi.command"))}}
                    Button("检测 Pi"){library.manage("status")}
                    if library.managing {ProgressView().controlSize(.small)}
                }.disabled(library.managing)
                Text("在 Pi 终端中用 /login 登录，/model 选择模型，/logout 退出。可先输入要求，发送前在 Studio 面板点「检测 Pi」。无需 AI 也可以编辑和导出。")
                Divider()
                Text("Codex 插件").font(.headline)
                Text("在 Codex 添加 GitHub 市场或解压后的 ZIP 目录，再安装插件。插件通过 MCP 读取图层和选区，修改进入可撤销草稿。")
                HStack{
                    Button("复制 GitHub 市场地址"){library.clients("marketplace")}
                    Button("导出 Codex 插件 ZIP"){library.clients("codex")}
                    Button("复制 Codex MCP 配置"){library.clients("mcp")}
                }.disabled(library.managing)
                if !library.clientStatus.isEmpty {Text(library.clientStatus).font(.callout).textSelection(.enabled)}
                Text("插件需要 Codex 能运行 node。也可单独使用 MCP 配置，直接调用应用内置运行环境。两种接入方式任选其一。").font(.caption).foregroundStyle(.secondary)
                Divider()
                Text("应用更新").font(.headline)
                Toggle("自动检查并安装 GitHub 最新稳定版",isOn:$updates.automatic)
                HStack {
                    Button("检查更新"){updates.check()}
                    Button("下载并安装"){updates.check(automatic:true)}
                    Text(updates.status).font(.callout).foregroundStyle(.secondary).textSelection(.enabled)
                }
                Text("自动更新会下载最新版并替换此应用。工程文件和本地设置会保留。首次安装的 macOS 安全提示取决于 Apple 开发者签名与公证。")
                    .font(.caption).foregroundStyle(.secondary)
                Divider()
                HStack{
                    Button("复制应用 MCP 配置"){
                        let config:[String:Any]=["mcpServers":["studio":["command":resources.appendingPathComponent("runtime/node").path,"args":[resources.appendingPathComponent("agent/bin.mjs").path,"mcp","--app","--stdio"]]]]
                        if let data=try? JSONSerialization.data(withJSONObject:config,options:.prettyPrinted),let text=String(data:data,encoding:.utf8){NSPasteboard.general.clearContents();NSPasteboard.general.setString(text,forType:.string)}
                    }
                    Button("导出 Claude Desktop 扩展"){library.clients("claude")}.disabled(library.managing)
                    Button("复制 Pi 扩展路径"){
                        NSPasteboard.general.clearContents();NSPasteboard.general.setString(resources.appendingPathComponent("agent/src/studio-extension.mjs").path,forType:.string)
                    }
                }
                HStack{
                    Button("查看 Skill"){NSWorkspace.shared.activateFileViewerSelecting([resources.appendingPathComponent("agent/skills/remotion-studio-refinement/SKILL.md")])}
                    Button("接入教程"){NSWorkspace.shared.open(resources.appendingPathComponent("agent/CHATGPT.md"))}
                    Button("复制 CLI 路径"){NSPasteboard.general.clearContents();NSPasteboard.general.setString(resources.appendingPathComponent("studio-agent").path,forType:.string)}
                }
            }.frame(width:610).padding(24)
        }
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
