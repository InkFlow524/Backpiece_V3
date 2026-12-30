import CryptoKit
import Foundation

/// One authority, chosen by the build, never by a link, cookie or script.
struct Origin {
    /// App-local scheme for bundled UI (`/_next` and `/brand` resolve under this origin).
    static let bundleURLScheme = "backpiece-bundle"
    static let bundleURLHost = "localhost"

    /// Main workspace URL (remote HTTPS origin or bundled index.html).
    let url: URL
    /// API origin for cross-origin requests from a local bundle.
    let apiURL: URL?
    /// Bundle resource root when `BackpieceBundleMode` is `local`.
    let bundleRoot: URL?

    var isLocalBundle: Bool { bundleRoot != nil }

    static var configured: Origin? {
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["BACKPIECE_TEST_HOST"] {
            if test == "missing" { return nil }
            if let url = URL(string: test), url.scheme != nil, url.host != nil { return Origin(remote: url) }
        }
        let mode = (Bundle.main.object(forInfoDictionaryKey: "BackpieceBundleMode") as? String ?? "").lowercased()
        if mode == "local" { return localBundle() }
        let host = Bundle.main.object(forInfoDictionaryKey: "BackpieceHost") as? String ?? ""
        #if targetEnvironment(simulator)
        if host.isEmpty { return Origin(remote: URL(string: "http://127.0.0.1:3000/")!) }
        #endif
        guard let remote = Origin(host: host) else { return nil }
        return Origin(remote: remote.url)
        #else
        return localBundle()
        #endif
    }

    private init(remote url: URL, apiURL: URL? = nil, bundleRoot: URL? = nil) {
        self.url = url
        self.apiURL = apiURL
        self.bundleRoot = bundleRoot
    }

    private static func localBundle() -> Origin? {
        let api = apiOriginURL()
        guard let apiURL = api else { return nil }
        guard let folder = Bundle.main.url(forResource: "BackpieceWeb", withExtension: nil) else { return nil }
        let index = folder.appendingPathComponent("index.html")
        guard FileManager.default.fileExists(atPath: index.path),
              let entry = URL(string: "\(Self.bundleURLScheme)://\(Self.bundleURLHost)/index.html") else { return nil }
        return Origin(remote: entry, apiURL: apiURL, bundleRoot: folder)
    }

    static func bundleResourceURL(for request: URL, root: URL) -> URL? {
        guard request.scheme == bundleURLScheme, request.host?.lowercased() == bundleURLHost else { return nil }
        var path = request.path
        if path.hasPrefix("/") { path = String(path.dropFirst()) }
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        return root.appendingPathComponent(path)
    }

    private static func apiOriginURL() -> URL? {
        if let base = Bundle.main.object(forInfoDictionaryKey: "BackpieceAPIBase") as? String,
           let url = URL(string: base), url.scheme != nil, url.host != nil { return url }
        let host = Bundle.main.object(forInfoDictionaryKey: "BackpieceAPIHost") as? String ?? ""
        if host == "loopback.debug" {
            return URL(string: "http://127.0.0.1:3000")!
        }
        guard let remote = Origin(host: host) else { return nil }
        return remote.url
    }

    init?(host: String) {
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard host.utf8.count <= 253, labels.count > 1,
              labels.allSatisfy({ $0.wholeMatch(of: /[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?/) != nil }),
              let suffix = labels.last?.lowercased(), suffix.wholeMatch(of: /[a-z]{2,63}/) != nil,
              !["local", "localhost", "internal", "invalid", "example", "test", "onion"].contains(suffix),
              !["example.com", "example.org", "example.net"].contains(labels.suffix(2).joined(separator: ".").lowercased()),
              let url = URL(string: "https://\(host.lowercased())/") else { return nil }
        self.url = url
        self.apiURL = nil
        self.bundleRoot = nil
    }

    var port: Int { url.port ?? (url.scheme == "https" ? 443 : 80) }

    func matches(scheme: String, host: String, port: Int?) -> Bool {
        scheme.lowercased() == url.scheme && host.lowercased() == url.host &&
            (port ?? (scheme.lowercased() == "https" ? 443 : 80)) == self.port
    }

    func allows(_ target: URL?) -> Bool {
        guard let target, target.user == nil, target.password == nil else { return false }
        if let bundleRoot {
            if target.scheme == Self.bundleURLScheme, target.host?.lowercased() == Self.bundleURLHost,
               let file = Self.bundleResourceURL(for: target, root: bundleRoot) {
                return file.standardizedFileURL.path.hasPrefix(bundleRoot.standardizedFileURL.path)
            }
            if target.scheme == "file" {
                return target.standardizedFileURL.path.hasPrefix(bundleRoot.standardizedFileURL.path)
            }
        }
        if let apiURL, let host = target.host, let scheme = target.scheme,
           apiURL.host?.lowercased() == host.lowercased(),
           scheme.lowercased() == (apiURL.scheme ?? "https").lowercased(),
           (target.port ?? defaultPort(scheme)) == (apiURL.port ?? defaultPort(apiURL.scheme ?? "https")) {
            return true
        }
        guard let host = target.host, let scheme = target.scheme else { return false }
        if url.scheme == Self.bundleURLScheme || url.scheme == "file" { return false }
        return matches(scheme: scheme, host: host, port: target.port)
    }

    private func defaultPort(_ scheme: String) -> Int {
        scheme.lowercased() == "https" ? 443 : 80
    }

    func resolve(_ value: String) -> URL? {
        guard !value.isEmpty, value.utf8.count <= 4096, !value.contains("\\") else { return nil }
        if value.hasPrefix("http://") || value.hasPrefix("https://"), let absolute = URL(string: value),
           allows(absolute) { return absolute }
        let base = (url.scheme == Self.bundleURLScheme || url.scheme == "file") ? url.deletingLastPathComponent() : url
        guard let result = URL(string: value, relativeTo: base)?.standardized, allows(result) else { return nil }
        return result
    }

    var storeID: UUID {
        let key = [url.absoluteString, apiURL?.absoluteString ?? ""].joined(separator: "|")
        let bytes = SHA256.hash(data: Data(key.utf8))
        return bytes.withUnsafeBytes { UUID(uuid: $0.loadUnaligned(as: uuid_t.self)) }
    }

    var requestRules: String? {
        guard !isLocalBundle else { return nil }
        let host = url.host!.replacingOccurrences(of: ".", with: "[.]")
        let authority = url.scheme == "https" ? "https://\(host)(:443)?" : "http://\(host):\(port)"
        let hotReload = url.scheme == "http" ? """
        ,{"trigger":{"url-filter":"^ws://\(host):\(port)/"},"action":{"type":"ignore-previous-rules"}}
        """ : ""
        return """
        [
          {"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^\(authority)/"},"action":{"type":"ignore-previous-rules"}}
          \(hotReload)
        ]
        """
    }
}