import CryptoKit
import UIKit
import UserNotifications

typealias Reply = ([String: Any]?, String?) -> Void

/// Persist a consent binding only. APNs tokens are reacquired after launch and
/// handed back in memory to the same account for its existing web API call.
@MainActor
final class PushRegistration {
    weak var browser: BrowserController?
    private var token: String?
    private var pending: Reply?
    private var attempt = UUID()
    private var timeout: Task<Void, Never>?
    private var key: String { "push.\(Origin.configured?.storeID.uuidString ?? "disabled")" }
    private var owner: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    var active: Bool { owner != nil && token != nil }

    static func binding(_ actor: String?) -> String? {
        guard let actor, !actor.isEmpty, actor.utf8.count <= 256 else { return nil }
        return Data(SHA256.hash(data: Data(actor.utf8))).base64EncodedString()
    }

    func handle(_ action: String, actor: String?, reply: @escaping Reply) {
        if action == "pushDisable" {
            clearEnrollment(cancelPending: true)
            reply(["ok": true], nil)
            return
        }
        guard let binding = Self.binding(actor) else { return reply(nil, "Account required.") }
        if action == "pushStatus" {
            guard owner == binding else { return reply(result(enabled: false), nil) }
            let current = attempt
            Task {
                let settings = await UNUserNotificationCenter.current().notificationSettings()
                guard current == attempt, owner == binding else { return reply(result(enabled: false), nil) }
                guard settings.authorizationStatus == .authorized else {
                    clearEnrollment(cancelPending: false)
                    return reply(result(enabled: false), nil)
                }
                if token == nil && pending == nil { UIApplication.shared.registerForRemoteNotifications() }
                reply(result(enabled: true), nil)
            }
            return
        }
        guard pending == nil, let browser, browser.presentedViewController == nil else {
            return reply(nil, "Finish the current request first.")
        }
        let alert = UIAlertController(title: "Enable notifications?",
                                      message: "Receive Backpiece updates for this account on this device.",
                                      preferredStyle: .alert)
        let current = UUID()
        attempt = current
        pending = reply
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            guard let self, current == self.attempt else { return }
            self.finish(["ok": false, "cancelled": true], nil)
        })
        alert.addAction(UIAlertAction(title: "Continue", style: .default) { [weak self] _ in
            Task { await self?.request(binding, current: current) }
        })
        browser.present(alert, animated: true)
    }

    private func request(_ binding: String, current: UUID) async {
        guard current == attempt else { return }
        let allowed = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        guard current == attempt else { return }
        guard allowed == true else {
            finish(nil, "Allow notifications for Backpiece in Settings.")
            return
        }
        owner = binding
        token = nil
        timeout = Task {
            try? await Task.sleep(for: .seconds(20))
            if !Task.isCancelled && current == attempt { failed() }
        }
        UIApplication.shared.registerForRemoteNotifications()
    }

    func registered(_ data: Data) {
        guard owner != nil else { return }
        token = data.map { String(format: "%02x", $0) }.joined()
        if pending != nil { finish(result(enabled: true), nil) }
        else { browser?.notifyPushChange() }
    }

    /// APNs token acquisition failed (simulator, missing push entitlement, etc.).
    /// Clears enrollment for this attempt only; the shell and web app keep running.
    func failed() {
        owner = nil
        token = nil
        timeout?.cancel()
        timeout = nil
        if pending != nil {
            finish(nil, "Push registration is unavailable on this build or device. Try again on a signed build.")
        }
    }

    private func finish(_ result: [String: Any]?, _ error: String?) {
        timeout?.cancel()
        timeout = nil
        let reply = pending
        pending = nil
        reply?(result, error)
    }

    private func clearEnrollment(cancelPending: Bool) {
        attempt = UUID()
        if owner != nil {
            UIApplication.shared.unregisterForRemoteNotifications()
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        }
        token = nil
        owner = nil
        timeout?.cancel()
        timeout = nil
        if cancelPending, pending != nil {
            finish(["ok": false, "cancelled": true], nil)
        } else {
            pending = nil
        }
    }

    private func result(enabled: Bool) -> [String: Any] {
        #if DEBUG
        let environment = "sandbox"
        #else
        let environment = "production"
        #endif
        var result: [String: Any] = ["ok": true, "enabled": enabled, "environment": environment,
                                     "topic": Bundle.main.bundleIdentifier ?? ""]
        if enabled { result["token"] = token }
        return result
    }

    func open(_ notification: UNNotification) {
        guard owner != nil, let path = notification.request.content.userInfo["url"] as? String,
              let url = Origin.configured?.resolve(path) else { return }
        browser?.open(url)
    }
}
