import EventKitUI
import QuickLook
import WebKit

/// Retained by WKUserContentController. The page cannot provide paths, API
/// requests, JS callbacks or arbitrary selectors; each action is decoded here.
@MainActor
final class NativeActions: NSObject, WKScriptMessageHandlerWithReply, UIDocumentPickerDelegate,
                           QLPreviewControllerDataSource, @preconcurrency QLPreviewControllerDelegate,
                           @preconcurrency EKEventEditViewDelegate {
    private weak var browser: BrowserController?
    private let origin: Origin
    private var pending: Reply?
    private var copy: URL?

    init(browser: BrowserController, origin: Origin) {
        self.browser = browser
        self.origin = origin
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let frame = message.frameInfo
        let sender = frame.securityOrigin
        let body = message.body as? [String: Any]
        let action = body?["action"] as? String
        let sessionOnly = action == "sessionRead" || action == "sessionWrite" || action == "sessionClear"
        guard let browser, message.webView === browser.webView, frame.isMainFrame,
              let body, let action,
              sessionOnly || browser.ready
        else { return replyHandler(nil, "Unavailable outside Backpiece.") }
        let trusted = origin.isLocalBundle
            ? Self.isBundledWorkspaceURL(browser.webView?.url)
            : origin.matches(scheme: sender.protocol, host: sender.host, port: sender.port == 0 ? nil : sender.port)
                && origin.allows(browser.webView?.url)
        guard trusted else { return replyHandler(nil, "Unavailable outside Backpiece.") }

        let reply: Reply = { replyHandler($0, $1) }
        if action == "pushStatus" || action == "pushDisable" {
            browser.push.handle(action, actor: body["actor"] as? String, reply: reply)
            return
        }
        if action == "sessionRead" {
            let token = MobileCredential.read() ?? ""
            return replyHandler(["token": token], nil)
        }
        if action == "sessionWrite" {
            guard let token = body["token"] as? String else { return reply(nil, "Missing session token.") }
            guard MobileCredential.write(token) else { return reply(nil, "Could not store session.") }
            return reply(["ok": true], nil)
        }
        if action == "sessionClear" {
            MobileCredential.clear()
            return reply(["ok": true], nil)
        }
        guard pending == nil, browser.presentedViewController == nil,
              browser.view.window?.windowScene?.activationState == .foregroundActive else {
            return reply(nil, "Return to Backpiece and finish any open dialog first.")
        }
        switch action {
        case "pushEnable":
            browser.push.handle(action, actor: body["actor"] as? String, reply: reply)
        case "calendar":
            guard let appointment = Appointment(body) else { return reply(nil, "Invalid calendar event.") }
            pending = reply
            // iOS 17's out-of-process editor requires no read or write permission.
            // The only operation available to this app is proposing a new event.
            let editor = EKEventEditViewController()
            let store = EKEventStore()
            let event = EKEvent(eventStore: store)
            event.title = appointment.title
            event.startDate = appointment.start
            event.endDate = appointment.end
            event.location = appointment.location
            event.notes = appointment.notes
            editor.eventStore = store
            editor.event = event
            editor.editViewDelegate = self
            browser.present(editor, animated: true)
        case "share", "exportFile", "previewPDF":
            pending = reply
            Task { await present(action, body) }
        default:
            reply(nil, "Unsupported Backpiece action.")
        }
    }

    private func present(_ action: String, _ body: [String: Any]) async {
        var items: [Any] = []
        if let text = body["text"] as? String, !text.isEmpty, text.utf8.count <= 32768 { items.append(text) }
        if let path = body["url"] as? String {
            guard let url = origin.resolve(path) else { return finish(error: "Share a Backpiece link only.") }
            items.append(url)
        }
        if action != "share" || body["base64"] != nil {
            guard let name = body["name"] as? String, let encoded = body["base64"] as? String else {
                return finish(error: "File required.")
            }
            copy = await Task.detached(priority: .userInitiated) {
                try? FilePayload(name: name, base64: encoded, pdfOnly: action == "previewPDF")?.writeCopy()
            }.value
            guard let copy else { return finish(error: "Unsupported, invalid or oversized file.") }
            items.append(copy)
        }
        guard let browser, browser.ready, browser.presentedViewController == nil, origin.allows(browser.webView?.url),
              browser.view.window?.windowScene?.activationState == .foregroundActive else {
            return finish(cancelled: true)
        }
        if action == "exportFile", let copy {
            let picker = UIDocumentPickerViewController(forExporting: [copy], asCopy: true)
            picker.delegate = self
            browser.present(picker, animated: true)
        } else if action == "previewPDF" {
            let preview = QLPreviewController()
            preview.dataSource = self
            preview.delegate = self
            browser.present(preview, animated: true)
        } else {
            guard !items.isEmpty else { return finish(error: "Nothing to share.") }
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            sheet.completionWithItemsHandler = { [weak self] _, completed, _, error in
                self?.finish(cancelled: !completed, error: error == nil ? nil : "Sharing failed.")
            }
            sheet.popoverPresentationController?.sourceView = browser.view
            sheet.popoverPresentationController?.sourceRect = browser.view.bounds
            sheet.popoverPresentationController?.permittedArrowDirections = []
            browser.present(sheet, animated: true)
        }
    }

    private func finish(cancelled: Bool = false, error: String? = nil) {
        if let copy { try? FileManager.default.removeItem(at: copy.deletingLastPathComponent()) }
        copy = nil
        let reply = pending
        pending = nil
        reply?(error == nil ? ["ok": !cancelled, "cancelled": cancelled] : nil, error)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(cancelled: urls.isEmpty)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(cancelled: true) }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { copy == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        copy! as NSURL
    }

    func previewController(_ controller: QLPreviewController, editingModeFor item: QLPreviewItem) -> QLPreviewItemEditingMode {
        .disabled
    }

    func previewController(_ controller: QLPreviewController, shouldOpen url: URL, for item: QLPreviewItem) -> Bool {
        false
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) { finish() }

    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true) { [weak self] in self?.finish(cancelled: action != .saved) }
    }

    private static func isBundledWorkspaceURL(_ url: URL?) -> Bool {
        guard let url else { return false }
        if url.isFileURL { return true }
        return url.scheme == Origin.bundleURLScheme && url.host?.lowercased() == Origin.bundleURLHost
    }
}
