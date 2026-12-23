import AppKit
import ScriptingBridge

// The same browser can host several projects, or a stale tab whose port
// has already been reused. Match the running session without logging its URL.
struct EditorFocus {
    enum Result { case focused, missing, denied, unavailable }
    let target: URL

    func matches(_ address: String?) -> Bool {
        guard let address, let url = URL(string: address),
              target.port != nil, target.fragment != nil,
              url.scheme == "http", ["127.0.0.1","localhost"].contains(url.host),
              url.user == nil, url.password == nil, url.port == target.port,
              url.path == target.path, url.fragment == target.fragment else { return false }
        return true
    }

    // No open/create operation in this path, including when a tab closes
    // between enumeration and selection.
    func select<Window>(_ windows: [Window], urls: (Window) -> [String?],
                        raise: (Window,Int) -> Bool) -> Result {
        for window in windows {
            if let tab = urls(window).firstIndex(where: matches) {
                return raise(window,tab) ? .focused : .unavailable
            }
        }
        return .missing
    }

    func bringForward(_ window: NSObject, tab: NSObject, index: Int, safari: Bool) {
        let key = safari ? "miniaturized" : "minimized"
        if window.value(forKey:key) as? Bool == true { window.setValue(false,forKey:key) }
        if safari { window.setValue(tab,forKey:"currentTab") }
        else { window.setValue(index+1,forKey:"activeTabIndex") }
        window.setValue(1,forKey:"index")
    }

    // Scripting Bridge calls can block while the browser responds or the
    // system asks for consent. Only hand activation back to the main thread.
    func focus(in app: NSRunningApplication) -> Result {
        dispatchPrecondition(condition: .notOnQueue(.main))
        guard !app.isTerminated, let id = app.bundleIdentifier,
              let browser = SBApplication(processIdentifier: app.processIdentifier) else { return .missing }
        let safari = id == "com.apple.Safari" || id == "com.apple.SafariTechnologyPreview"
        let errors = BrowserErrors()
        browser.delegate = errors
        browser.timeout = 180
        let key = NSSelectorFromString("windows")
        guard browser.responds(to: key),
              let windows = browser.perform(key)?.takeUnretainedValue() as? SBElementArray
              else { return .unavailable }
        let selected = safari ? "currentTab" : "activeTab"
        let minimized = safari ? "miniaturized" : "minimized"
        func tabs(_ window: SBObject) -> SBElementArray? {
            guard window.responds(to: NSSelectorFromString("tabs")),
                  window.responds(to: NSSelectorFromString(selected)),
                  window.responds(to: NSSelectorFromString(safari ? "setCurrentTab:" : "setActiveTabIndex:")),
                  window.responds(to: NSSelectorFromString(safari ? "setMiniaturized:" : "setMinimized:")),
                  window.responds(to: NSSelectorFromString("setIndex:")) else { return nil }
            return window.value(forKey: "tabs") as? SBElementArray
        }
        func addresses(_ window: SBObject) -> [String?] {
            guard let list = tabs(window) else { return [] }
            return list.array(byApplying: NSSelectorFromString("URL")).map { $0 as? String }
        }
        let result = select(windows.compactMap { $0 as? SBObject }, urls: addresses) { window, index in
            guard let list = tabs(window), list.count > index, let tab = list[index] as? SBObject,
                  matches(tab.value(forKey:"URL") as? String), !app.isTerminated else { return false }
            bringForward(window,tab:tab,index:index,safari:safari)
            DispatchQueue.main.sync {
                if #available(macOS 14.0, *) { NSApp.yieldActivation(to:app) }
                if app.isHidden { app.unhide() }
                app.activate(options:[])
            }
            for _ in 0..<16 {
                if app.isTerminated || errors.denied { return false }
                if app.isActive, let front = windows.firstObject as? SBObject,
                   let active = front.value(forKey:selected) as? SBObject,
                   matches(active.value(forKey:"URL") as? String),
                   front.value(forKey:minimized) as? Bool != true { return true }
                Thread.sleep(forTimeInterval:0.05)
            }
            return false
        }
        return errors.denied ? .denied : result
    }
}

private final class BrowserErrors: NSObject, SBApplicationDelegate {
    private(set) var denied = false
    func eventDidFail(_ event: UnsafePointer<AppleEvent>, withError error: Error) -> Any? {
        if (error as NSError).code == -1743 { denied = true }
        return nil
    }
}
