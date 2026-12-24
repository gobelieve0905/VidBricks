import AppKit

// Observe the instance started by the old helper. Never start a replacement here.
let target = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath().path
let deadline = Date().addingTimeInterval(90)
while Date() < deadline {
    if let app = NSWorkspace.shared.runningApplications.first(where: {
        $0.bundleURL?.resolvingSymlinksInPath().path == target && $0.isFinishedLaunching
    }) {
        let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String:Any]] ?? []
        if windows.contains(where: {
            $0[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier &&
            $0[kCGWindowLayer as String] as? Int == 0
        }) {
            RunLoop.current.run(until: Date().addingTimeInterval(2))
            guard !app.isTerminated && app.terminate() else { exit(2) }
            for _ in 0..<100 {
                if app.isTerminated { exit(0) }
                RunLoop.current.run(until: Date().addingTimeInterval(0.1))
            }
            exit(3)
        }
    }
    RunLoop.current.run(until: Date().addingTimeInterval(0.5))
}
fatalError("升级后未自动打开应用窗口")
