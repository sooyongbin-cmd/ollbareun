import UIKit
import WebKit

/// 근무자 웹앱을 띄우는 화면. 웹이 못 하는 NFC 읽기만 네이티브로 처리한다.
final class WebViewController: UIViewController {
    /// 앱이 NFC 스티커 주소로 처음 실행될 때 SceneDelegate가 지정한다.
    var initialURL: URL?

    private var webView: WKWebView!
    private let nfcReader = NFCTagReader()
    private var urlObservation: NSKeyValueObservation?
    private var lastRequestedURL = AppConfig.startURL
    private var hasFinishedFirstLoad = false

    /// 웹의 순찰 화면이 `NDEFReader.scan()`을 호출한 경로. 이 경로에 있는 동안만 읽기 버튼을 보여준다.
    private var armedPath: String? {
        didSet {
            scanButton.isHidden = armedPath == nil
        }
    }

    private lazy var scanButton: UIButton = {
        var configuration = UIButton.Configuration.filled()
        var title = AttributedString("NFC 태그 읽기")
        title.font = .systemFont(ofSize: 20, weight: .bold)
        configuration.attributedTitle = title
        configuration.image = UIImage(systemName: "wave.3.right")
        configuration.imagePadding = 10
        configuration.cornerStyle = .large
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 16, leading: 28, bottom: 16, trailing: 28)
        configuration.baseBackgroundColor = UIColor(
            red: AppConfig.brandColor.red,
            green: AppConfig.brandColor.green,
            blue: AppConfig.brandColor.blue,
            alpha: 1
        )
        configuration.baseForegroundColor = .white

        let button = UIButton(configuration: configuration)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.isHidden = true
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.25
        button.layer.shadowRadius = 8
        button.layer.shadowOffset = CGSize(width: 0, height: 4)
        button.accessibilityHint = "누른 뒤 휴대폰 윗부분을 NFC 스티커에 가까이 대주세요."
        button.addTarget(self, action: #selector(startNFCScan), for: .touchUpInside)
        return button
    }()

    private lazy var loadingIndicator: UIActivityIndicatorView = {
        let indicator = UIActivityIndicatorView(style: .large)
        indicator.translatesAutoresizingMaskIntoConstraints = false
        indicator.hidesWhenStopped = true
        return indicator
    }()

    private lazy var errorLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 18, weight: .semibold)
        label.textColor = .darkGray
        label.textAlignment = .center
        label.numberOfLines = 0
        return label
    }()

    private lazy var errorView: UIStackView = {
        var configuration = UIButton.Configuration.filled()
        var title = AttributedString("다시 시도")
        title.font = .systemFont(ofSize: 18, weight: .bold)
        configuration.attributedTitle = title
        configuration.cornerStyle = .large
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 28, bottom: 14, trailing: 28)
        let retryButton = UIButton(configuration: configuration)
        retryButton.addTarget(self, action: #selector(retryLoad), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [errorLabel, retryButton])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 20
        stack.isHidden = true
        return stack
    }()

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .light
        view.backgroundColor = .white
        setUpWebView()
        setUpOverlays()
        load(initialURL ?? AppConfig.startURL)
    }

    /// NFC 스티커 주소처럼 밖에서 들어온 근무자 화면 주소를 연다.
    func open(_ url: URL) {
        guard isViewLoaded else {
            initialURL = url
            return
        }
        load(url)
    }

    // MARK: - Setup

    private func setUpWebView() {
        let contentController = WKUserContentController()
        contentController.addUserScript(
            WKUserScript(
                source: WebBridgeScript.source(nfcAvailable: NFCTagReader.isAvailable, appVersion: AppConfig.appVersion),
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )
        contentController.add(WeakScriptMessageHandler(self), name: WebBridgeScript.messageHandlerName)

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = contentController
        configuration.allowsInlineMediaPlayback = true
        configuration.applicationNameForUserAgent = "Mobile/15E148 \(AppConfig.userAgentToken)/\(AppConfig.appVersion)"

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .white
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        self.webView = webView

        // 웹앱은 화면 이동을 새로고침 없이 처리하므로, 주소가 바뀌는 것을 직접 지켜본다.
        urlObservation = webView.observe(\.url, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                self?.syncArmedStateWithCurrentURL()
            }
        }
    }

    private func setUpOverlays() {
        view.addSubview(loadingIndicator)
        view.addSubview(errorView)
        view.addSubview(scanButton)

        NSLayoutConstraint.activate([
            loadingIndicator.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            loadingIndicator.centerYAnchor.constraint(equalTo: view.centerYAnchor),

            errorView.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            errorView.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            errorView.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),

            scanButton.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            scanButton.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            // 웹앱의 하단 메뉴를 가리지 않도록 그 위에 띄운다.
            scanButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -96),
            scanButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 60),
        ])
    }

    // MARK: - Loading

    private func load(_ url: URL) {
        lastRequestedURL = url
        errorView.isHidden = true
        if !hasFinishedFirstLoad {
            loadingIndicator.startAnimating()
        }
        webView.load(URLRequest(url: url))
    }

    @objc private func retryLoad() {
        load(lastRequestedURL)
    }

    private func showLoadError(_ message: String) {
        loadingIndicator.stopAnimating()
        armedPath = nil
        errorLabel.text = message
        errorView.isHidden = false
    }

    // MARK: - NFC

    private func syncArmedStateWithCurrentURL() {
        guard let armedPath else {
            return
        }
        if webView.url?.path != armedPath {
            self.armedPath = nil
        }
    }

    @objc private func startNFCScan() {
        guard !nfcReader.isReading else {
            return
        }
        nfcReader.begin { [weak self] outcome in
            guard let self else {
                return
            }
            switch outcome {
            case .records(let records):
                if let script = WebBridgeScript.deliverCall(records: records) {
                    self.webView.evaluateJavaScript(script, completionHandler: nil)
                }
            case .failed:
                self.webView.evaluateJavaScript(WebBridgeScript.failCall, completionHandler: nil)
            case .cancelled:
                break
            }
        }
    }

    // MARK: - Helpers

    private func openExternally(_ url: URL) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    private func presentDialog(_ alert: UIAlertController, fallback: () -> Void) {
        guard presentedViewController == nil, view.window != nil else {
            fallback()
            return
        }
        present(alert, animated: true)
    }
}

// MARK: - WKScriptMessageHandler

extension WebViewController: WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == WebBridgeScript.messageHandlerName,
              message.frameInfo.isMainFrame,
              AppConfig.allowedHosts.contains(message.frameInfo.securityOrigin.host.lowercased()),
              let body = message.body as? [String: Any],
              body["action"] as? String == "arm",
              let path = body["path"] as? String
        else {
            return
        }
        armedPath = path
    }
}

// MARK: - WKNavigationDelegate

extension WebViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.allow)
            return
        }

        switch scheme {
        case "http", "https":
            // 지도 등 화면 안에 끼워 넣은 프레임은 그대로 둔다.
            if let targetFrame = navigationAction.targetFrame, !targetFrame.isMainFrame {
                decisionHandler(.allow)
            } else if AppConfig.isAllowedHost(url) {
                decisionHandler(.allow)
            } else {
                openExternally(url)
                decisionHandler(.cancel)
            }
        case "about", "blob", "data":
            decisionHandler(.allow)
        default:
            // tel:, mailto:, sms: 등은 시스템 앱으로 넘긴다.
            openExternally(url)
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // 새 문서가 뜨면 이전 화면의 읽기 대기는 끝난 것이다. 순찰 화면이면 곧 다시 요청한다.
        armedPath = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        hasFinishedFirstLoad = true
        loadingIndicator.stopAnimating()
        errorView.isHidden = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        // 다른 주소로 다시 이동하느라 취소된 요청은 오류가 아니다.
        if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled {
            return
        }
        showLoadError("화면을 불러오지 못했습니다.\n인터넷 연결을 확인한 뒤 다시 시도해 주세요.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        armedPath = nil
        webView.reload()
    }
}

// MARK: - WKUIDelegate

extension WebViewController: WKUIDelegate {
    // 새 창으로 여는 링크는 창을 만들지 않고 같은 화면 또는 Safari에서 연다.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if AppConfig.isAllowedHost(url) {
                load(url)
            } else {
                openExternally(url)
            }
        }
        return nil
    }

    // 사진 촬영 등 웹 화면의 카메라 요청. 앱 수준 권한은 iOS가 따로 묻는다.
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(AppConfig.allowedHosts.contains(origin.host.lowercased()) ? .grant : .deny)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        presentDialog(alert, fallback: completionHandler)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        presentDialog(alert) { completionHandler(false) }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        presentDialog(alert) { completionHandler(nil) }
    }
}

// MARK: - WeakScriptMessageHandler

/// WKUserContentController가 핸들러를 강하게 붙잡아 생기는 순환 참조를 끊는다.
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}
