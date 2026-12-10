import Capacitor
import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    let workerPlugin = WorkerPlugin()

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // The Capacitor configuration leaves notification delivery to this delegate.
        UNUserNotificationCenter.current().delegate = self
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WorkerContainerViewController()
        self.window = window
        window.makeKeyAndVisible()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        workerPlugin.finishRegistration(token: token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        workerPlugin.finishRegistration(token: nil)
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(0, withCompletionHandler: nil)
        } else {
            application.applicationIconBadgeNumber = 0
        }
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        workerPlugin.interruptSpeechRecognition()
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completion([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completion: @escaping () -> Void
    ) {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              response.notification.request.content.userInfo["educationReminder"] as? Bool == true else {
            completion()
            return
        }

        DispatchQueue.main.async {
            self.workerPlugin.openEducation()
            completion()
        }
    }
}

final class WorkerContainerViewController: UIViewController {
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0, green: 0.26, blue: 0.49, alpha: 1)

        let worker = WorkerViewController()
        addChild(worker)
        let webContent = worker.view!
        webContent.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webContent)
        NSLayoutConstraint.activate([
            webContent.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webContent.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webContent.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webContent.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        worker.didMove(toParent: self)
    }
}

final class WorkerViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
        bridge?.registerPluginInstance(app.workerPlugin)
        if let controller = webView?.configuration.userContentController {
            WorkerLocationBridge().install(in: controller)
        }
    }
}
