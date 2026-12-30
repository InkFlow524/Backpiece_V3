import Foundation
import WebKit

/// Serves `BackpieceWeb` under a fixed app-local origin so Next root-absolute `/_next` and `/brand` paths resolve.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private var active = Set<ObjectIdentifier>()

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let token = ObjectIdentifier(urlSchemeTask)
        active.insert(token)
        defer { active.remove(token) }
        guard let requestURL = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "BackpieceBundle", code: -1))
            return
        }
        guard requestURL.scheme == Origin.bundleURLScheme,
              requestURL.host?.lowercased() == Origin.bundleURLHost else {
            urlSchemeTask.didFailWithError(NSError(domain: "BackpieceBundle", code: 403))
            return
        }
        guard let file = Origin.bundleResourceURL(for: requestURL, root: root),
              file.path.hasPrefix(root.path),
              FileManager.default.fileExists(atPath: file.path) else {
            urlSchemeTask.didFailWithError(NSError(domain: "BackpieceBundle", code: 404))
            return
        }
        do {
            let data = try Data(contentsOf: file)
            let response = URLResponse(
                url: requestURL, mimeType: Self.mimeType(for: file.pathExtension),
                expectedContentLength: data.count, textEncodingName: nil)
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        active.remove(ObjectIdentifier(urlSchemeTask))
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html"
        case "js", "mjs": return "text/javascript"
        case "css": return "text/css"
        case "json": return "application/json"
        case "svg": return "image/svg+xml"
        case "webp": return "image/webp"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "webmanifest": return "application/manifest+json"
        default: return "application/octet-stream"
        }
    }
}