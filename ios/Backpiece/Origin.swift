import CryptoKit
import Foundation

/// One authority, chosen by the build, never by a link, cookie or script.
struct Origin {
    let url: URL

    static var configured: Origin? {
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["BACKPIECE_TEST_HOST"] {
            if test == "missing" { return nil }
            if let url = URL(string: test), url.scheme != nil, url.host != nil { return Origin(url: url) }
        }
        #endif
        let host = Bundle.main.object(forInfoDictionaryKey: "BackpieceHost") as? String ?? ""
        #if DEBUG && targetEnvironment(simulator)
        if host.isEmpty { return Origin(url: URL(string: "http://127.0.0.1:3000/")!) }
        #endif
        return Origin(host: host)
    }

    private init(url: URL) { self.url = url }

    init?(host: String) {
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard host.utf8.count <= 253, labels.count > 1,
              labels.allSatisfy({ $0.wholeMatch(of: /[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?/) != nil }),
              let suffix = labels.last?.lowercased(), suffix.wholeMatch(of: /[a-z]{2,63}/) != nil,
              !["local", "localhost", "internal", "invalid", "example", "test", "onion"].contains(suffix),
              !["example.com", "example.org", "example.net"].contains(labels.suffix(2).joined(separator: ".").lowercased()),
              let url = URL(string: "https://\(host.lowercased())/") else { return nil }
        self.url = url
    }

    var port: Int { url.port ?? 443 }

    func matches(scheme: String, host: String, port: Int?) -> Bool {
        scheme.lowercased() == url.scheme && host.lowercased() == url.host &&
            (port ?? (scheme.lowercased() == "https" ? 443 : 80)) == self.port
    }

    func allows(_ target: URL?) -> Bool {
        guard let target, target.user == nil, target.password == nil,
              let host = target.host, let scheme = target.scheme else { return false }
        return matches(scheme: scheme, host: host, port: target.port)
    }

    func resolve(_ value: String) -> URL? {
        guard !value.isEmpty, value.utf8.count <= 4096, !value.contains("\\"),
              let result = URL(string: value, relativeTo: url)?.absoluteURL, allows(result)
        else { return nil }
        return result
    }

    // Distinct persistent stores prevent a rebuild for another authority (including
    // a different subdomain) from inheriting WebKit state or domain cookies.
    var storeID: UUID {
        let bytes = SHA256.hash(data: Data(url.absoluteString.utf8))
        return bytes.withUnsafeBytes { UUID(uuid: $0.loadUnaligned(as: uuid_t.self)) }
    }

    var requestRules: String {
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
