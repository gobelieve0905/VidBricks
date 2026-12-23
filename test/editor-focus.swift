import Foundation

private final class TestWindow: NSObject {
    @objc dynamic var minimized = true
    @objc dynamic var miniaturized = true
    @objc dynamic var index = 3
    @objc dynamic var currentTab: NSObject?
    @objc dynamic var activeTabIndex = 1
}

@main struct FocusCheck {
    static func main() {
        let project = "http://127.0.0.1:29101/?composition=Presentation#vidbricks=first"
        let other = "http://127.0.0.1:29102/?composition=Interview#vidbricks=second"
        let stale = "http://127.0.0.1:29101/?composition=Presentation#vidbricks=old"
        let tabs = [[other,stale],["about:blank",project]]
        var selected = [(Int,Int)]()
        func focus(_ address:String) -> EditorFocus.Result {
            EditorFocus(target:URL(string:address)!).select(tabs.indices.map{$0},urls:{tabs[$0]}) {
                selected.append(($0,$1));return true
            }
        }
        precondition(focus(project) == .focused)
        precondition(focus(project) == .focused)
        precondition(focus(other) == .focused)
        precondition(selected.elementsEqual([(1,1),(1,1),(0,0)],by:==))
        let editor = EditorFocus(target:URL(string:project)!)
        precondition(editor.matches("http://localhost:29101/?composition=Presentation#vidbricks=first"))
        precondition(!editor.matches("http://127.0.0.1.example:29101/#vidbricks=first"))
        precondition(!editor.matches(stale))
        precondition(!editor.matches(nil))
        precondition(focus("http://127.0.0.1:29103/#vidbricks=closed") == .missing)
        precondition(selected.count == 3)
        precondition(editor.select([0],urls:{_ in [project]},raise:{_,_ in false}) == .unavailable)
        let tab = NSObject()
        for safari in [true,false] {
            let window = TestWindow()
            editor.bringForward(window,tab:tab,index:2,safari:safari)
            precondition(window.index == 1)
            if safari { precondition(!window.miniaturized && window.currentTab === tab) }
            else { precondition(!window.minimized && window.activeTabIndex == 3) }
        }
        print("PASS editor session matching, repeat focus, closed and unavailable tabs")
    }
}
