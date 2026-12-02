import Foundation

/// 앱 전체에서 쓰는 고정 값.
enum AppConfig {
    /// 앱을 열었을 때 처음 띄우는 근무자 웹 화면.
    static let startURL = URL(string: "https://www.olbareum.com/guard")!

    /// 앱 안의 웹뷰에서 열어도 되는 호스트. 그 밖의 주소는 Safari로 넘긴다.
    static let allowedHosts: Set<String> = ["www.olbareum.com", "olbareum.com"]

    /// NFC 스티커 주소처럼 밖에서 들어온 링크를 앱이 받아도 되는 경로.
    static let appPathPrefix = "/guard"

    /// 웹에서 이 앱을 구분할 수 있도록 User-Agent 끝에 붙이는 이름.
    static let userAgentToken = "OlbareumWorkeriOS"

    /// 브랜드 색(#0066CC). 웹 매니페스트의 theme_color와 같다.
    static let brandColor = (red: 0.0, green: 102.0 / 255.0, blue: 204.0 / 255.0)

    static var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }

    static func isAllowedHost(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else {
            return false
        }
        return allowedHosts.contains(host)
    }

    /// 유니버설 링크로 들어온 주소가 근무자 화면 주소인지 확인한다.
    static func isAppURL(_ url: URL) -> Bool {
        guard isAllowedHost(url) else {
            return false
        }
        return url.path == appPathPrefix || url.path.hasPrefix(appPathPrefix + "/")
    }
}
