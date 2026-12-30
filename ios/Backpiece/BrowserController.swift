import UIKit
import WebKit

final class BrowserController: UIViewController, WKNavigationDelegate {
    var push: PushRegistration!
    private let origin = Origin.configured
    private(set) var webView: WKWebView?
    private let activity = UIActivityIndicatorView(style: .medium)
    private let message = UILabel()
    private let retry = UIButton(type: .system)
    private var destination: URL?
    private(set) var ready = false

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(resource: .ink)
        let mark = UIImageView(image: UIImage(resource: .mark))
        mark.contentMode = .center
        activity.color = .white
        message.textColor = .white
        message.numberOfLines = 0
        message.font = .preferredFont(forTextStyle: .body)
        message.adjustsFontForContentSizeCategory = true
        message.textAlignment = .center
        retry.configuration = .filled()
        retry.configuration?.title = "Try again"
        retry.configuration?.baseBackgroundColor = UIColor(red: 1, green: 0.384, blue: 0.282, alpha: 1)
        retry.configuration?.baseForegroundColor = .black
        retry.configuration?.buttonSize = .large
        retry.addAction(UIAction { [weak self] _ in self?.load() }, for: .touchUpInside)
        retry.accessibilityIdentifier = "backpiece.retry"
        message.accessibilityIdentifier = "backpiece.errorMessage"
        let stack = UIStackView(arrangedSubviews: [mark, activity, message, retry])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -48),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 340)
        ])
        load()
    }

    private func load() {
        guard let origin else {
            fail("Backpiece needs a configured host or bundled workspace. Contact the app provider.", canRetry: false)
            return
        }
        loading()
        if let webView {
            load(into: webView, origin: origin)
            return
        }
        let finish: (WKWebViewConfiguration) -> Void = { [weak self] configuration in
            guard let self else { return }
            configuration.userContentController.addScriptMessageHandler(
                NativeActions(browser: self, origin: origin), contentWorld: .page, name: "backpiece")
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
            configuration.preferences.isElementFullscreenEnabled = true
            let browser = WKWebView(frame: self.view.bounds, configuration: configuration)
            browser.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            browser.navigationDelegate = self
            browser.allowsBackForwardNavigationGestures = !origin.isLocalBundle
            browser.allowsLinkPreview = false
            browser.isOpaque = false
            browser.backgroundColor = UIColor(resource: .ink)
            browser.underPageBackgroundColor = UIColor(resource: .ink)
            browser.scrollView.contentInsetAdjustmentBehavior = .never
            browser.scrollView.bounces = false
            browser.isHidden = true
            browser.accessibilityIdentifier = "backpiece.web"
            self.webView = browser
            self.view.addSubview(browser)
            self.load(into: browser, origin: origin)
        }
        if let rulesJSON = origin.requestRules {
            WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: "Backpiece-\(origin.storeID)", encodedContentRuleList: rulesJSON
            ) { [weak self] rules, _ in
                guard let self else { return }
                guard let rules else { return self.fail("Couldn’t prepare a secure connection.") }
                let configuration = WKWebViewConfiguration()
                configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: origin.storeID)
                configuration.userContentController.add(rules)
                finish(configuration)
            }
        } else {
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: origin.storeID)
            if origin.isLocalBundle, let root = origin.bundleRoot, origin.url.scheme == Origin.bundleURLScheme {
                configuration.setURLSchemeHandler(BundleSchemeHandler(root: root), forURLScheme: Origin.bundleURLScheme)
            }
            finish(configuration)
        }
    }

    private func load(into webView: WKWebView, origin: Origin) {
        let target = destination ?? origin.url
        if origin.isLocalBundle, origin.url.scheme == Origin.bundleURLScheme {
            webView.load(URLRequest(url: target))
        } else if let root = origin.bundleRoot {
            webView.loadFileURL(target, allowingReadAccessTo: root)
        } else {
            webView.load(URLRequest(url: target))
        }
    }

    private func loading() {
        ready = false
        webView?.isHidden = true
        retry.isHidden = true
        message.isHidden = true
        activity.startAnimating()
    }

    private func fail(_ detail: String = "Couldn’t reach Backpiece. Check your connection and try again.", canRetry: Bool = true) {
        ready = false
        webView?.isHidden = true
        activity.stopAnimating()
        retry.isHidden = !canRetry
        message.isHidden = false
        message.text = detail
        UIAccessibility.post(notification: .screenChanged, argument: message)
    }

    func open(_ url: URL) {
        guard origin?.allows(url) == true else { return }
        destination = url
        webView?.load(URLRequest(url: url))
    }

    func becameActive() {
        if push.active { notifyPushChange() }
    }

    func notifyPushChange() {
        guard ready, origin?.allows(webView?.url) == true else { return }
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('backpiece-push-change'))")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if origin?.allows(url) != true {
            if shouldOpenExternally(url, action: action) {
                decisionHandler(.cancel)
                UIApplication.shared.open(url)
                return
            }
            decisionHandler(.cancel)
            if !ready && action.targetFrame?.isMainFrame == true {
                fail("This link is outside the configured Backpiece site.")
            }
            return
        }
        if action.targetFrame == nil, action.sourceFrame.isMainFrame, action.navigationType == .linkActivated {
            decisionHandler(.cancel)
            open(url)
            return
        }
        decisionHandler(action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if origin?.isLocalBundle == true, response.isForMainFrame, let page = response.response.url,
           page.isFileURL || page.scheme == Origin.bundleURLScheme {
            decisionHandler(.allow)
            return
        }
        guard let http = response.response as? HTTPURLResponse, origin?.allows(http.url) == true else {
            decisionHandler(.cancel)
            if response.isForMainFrame { fail() }
            return
        }
        if response.isForMainFrame {
            guard response.canShowMIMEType,
                  (200...299).contains(http.statusCode),
                  http.mimeType?.hasPrefix("text/html") == true else {
                decisionHandler(.cancel)
                fail()
                return
            }
        }
        decisionHandler(.allow)
    }

    private func shouldOpenExternally(_ url: URL, action: WKNavigationAction) -> Bool {
        guard ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return false }
        return action.navigationType == .linkActivated || action.targetFrame == nil
    }

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        // System TLS validation only; never accept a supplied certificate or HTTP credential.
        let trust = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        completionHandler(trust ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard origin?.allows(webView.url) == true else { return fail() }
        destination = webView.url
        activity.stopAnimating()
        webView.isHidden = false
        ready = true
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("Backpiece was interrupted. Reload to reconnect.")
    }
}
