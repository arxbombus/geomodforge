import ApplicationServices
import Foundation

guard CommandLine.arguments.count == 4,
      let pid = Int32(CommandLine.arguments[1]), pid > 0,
      AXIsProcessTrusted() else {
    fputs("Native dialog Accessibility is unavailable.\n", stderr)
    exit(2)
}

let title = CommandLine.arguments[2]
let detail = CommandLine.arguments[3]
let app = AXUIElementCreateApplication(pid)

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

func children(_ element: AXUIElement) -> [AXUIElement] {
    attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

func descendants(_ element: AXUIElement, depth: Int) -> [AXUIElement] {
    guard depth > 0 else { return [] }
    return children(element).flatMap { [$0] + descendants($0, depth: depth - 1) }
}

let deadline = ProcessInfo.processInfo.systemUptime + 10
while ProcessInfo.processInfo.systemUptime < deadline {
    let windows = attribute(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let candidates = windows.flatMap { [$0] + children($0) }.filter {
        attribute($0, kAXRoleAttribute) as? String == kAXSheetRole ||
        attribute($0, kAXSubroleAttribute) as? String == kAXDialogSubrole
    }
    let buttons = candidates.flatMap { dialog -> [AXUIElement] in
        let items = descendants(dialog, depth: 6)
        guard items.contains(where: {
            attribute($0, kAXRoleAttribute) as? String == kAXStaticTextRole &&
            (attribute($0, kAXValueAttribute) as? String == detail ||
             attribute($0, kAXTitleAttribute) as? String == detail)
        }) else { return [] }
        return items.filter {
            attribute($0, kAXRoleAttribute) as? String == kAXButtonRole &&
            attribute($0, kAXTitleAttribute) as? String == title
        }
    }
    if buttons.count == 1, let button = buttons.first {
        guard AXUIElementPerformAction(button, kAXPressAction as CFString) == .success else {
            fputs("The matching native dialog button refused AXPress.\n", stderr)
            exit(3)
        }
        exit(0)
    }
    Thread.sleep(forTimeInterval: 0.15)
}
fputs("No unique native dialog button matched the disposable owner.\n", stderr)
exit(4)
