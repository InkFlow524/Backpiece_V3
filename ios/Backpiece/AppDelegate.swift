import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    let push = PushRegistration()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        FilePayload.cleanUp()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        push.registered(token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        push.failed()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            push.open(response.notification)
        }
        completionHandler()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler(push.active ? [.banner, .sound] : [])
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let shield = UIView()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else { return }
        let window = UIWindow(windowScene: scene)
        let browser = BrowserController()
        browser.push = app.push
        app.push.browser = browser
        window.rootViewController = browser
        self.window = window
        window.makeKeyAndVisible()
        if let response = options.notificationResponse, response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            app.push.open(response.notification)
        }
    }

    // Keep the workspace and preview documents out of app-switcher snapshots.
    func sceneDidEnterBackground(_ scene: UIScene) {
        guard let window else { return }
        shield.frame = window.bounds
        shield.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        shield.backgroundColor = UIColor(resource: .ink)
        window.addSubview(shield)
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        shield.removeFromSuperview()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        (window?.rootViewController as? BrowserController)?.becameActive()
    }
}
