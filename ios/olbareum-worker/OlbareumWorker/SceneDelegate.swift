import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let webViewController = WebViewController()

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else {
            return
        }

        // 앱이 꺼진 상태에서 NFC 스티커 알림을 눌러 실행된 경우, 스티커 주소로 바로 시작한다.
        for userActivity in connectionOptions.userActivities {
            if let url = Self.guardURL(from: userActivity) {
                webViewController.initialURL = url
                break
            }
        }

        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = webViewController
        window.makeKeyAndVisible()
        self.window = window
    }

    // 앱이 켜져 있거나 백그라운드에 있을 때 NFC 스티커 알림을 누른 경우.
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if let url = Self.guardURL(from: userActivity) {
            webViewController.open(url)
        }
    }

    private static func guardURL(from userActivity: NSUserActivity) -> URL? {
        guard userActivity.activityType == NSUserActivityTypeBrowsingWeb,
              let url = userActivity.webpageURL,
              AppConfig.isAppURL(url)
        else {
            return nil
        }
        return url
    }
}
