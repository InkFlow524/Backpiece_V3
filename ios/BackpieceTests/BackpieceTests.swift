import WebKit
import XCTest
@testable import Backpiece

final class BackpieceTests: XCTestCase {
    private let origin = Origin(host: "Studio.UnitTests.app")!

    func testReleaseConfigurationRequiresAnExactDNSHost() {
        for invalid in ["", "http://127.0.0.1", "https://host.com", "example.com", "localhost", "foo.local",
                        "127.0.0.1", "1.2.3.4:8080", "test.com:443", "host.com/path", "*.host.com",
                        "user@host.com", "host.com#x", "host.com?", "host.com.", "a..host.com", "-host.com"] {
            XCTAssertNil(Origin(host: invalid), invalid)
        }
        XCTAssertEqual(origin.url.absoluteString, "https://studio.unittests.app/")
        XCTAssertEqual(origin.storeID, Origin(host: "studio.unittests.app")?.storeID)
        XCTAssertNotEqual(origin.storeID, Origin(host: "other.unittests.app")?.storeID)
    }

    func testBundledWorkspaceMapsRootAbsolutePaths() {
        let root = URL(fileURLWithPath: "/tmp/BackpieceWeb", isDirectory: true)
        let chunk = URL(string: "\(Origin.bundleURLScheme)://\(Origin.bundleURLHost)/_next/static/chunk.js")!
        let brand = URL(string: "\(Origin.bundleURLScheme)://\(Origin.bundleURLHost)/brand/wordmark.svg")!
        XCTAssertEqual(
            Origin.bundleResourceURL(for: chunk, root: root)?.path,
            root.appendingPathComponent("_next/static/chunk.js").path)
        XCTAssertEqual(
            Origin.bundleResourceURL(for: brand, root: root)?.path,
            root.appendingPathComponent("brand/wordmark.svg").path)
        XCTAssertNil(Origin.bundleResourceURL(for: URL(string: "https://evil.test/x")!, root: root))
    }

    func testNavigationShareAndNotificationsUseTheSamePolicy() {
        for path in ["/support", "/privacy", "/?tab=activity", "https://studio.unittests.app:443/project"] {
            XCTAssertNotNil(origin.resolve(path), path)
        }
        for path in ["//other.unittests.app", "http://studio.unittests.app", "https://studio.unittests.app:81",
                     "https://studio.unittests.app.evil.org", "https://user@studio.unittests.app", "file:///etc",
                     "javascript:alert(0)", "blob:https://studio.unittests.app/f", "data:text/html,hello", "\\\\host"] {
            XCTAssertNil(origin.resolve(path), path)
        }
    }

    @MainActor
    func testWebKitAcceptsNetworkRules() async throws {
        for item in [origin, try XCTUnwrap(Origin.configured)] {
            guard let rules = item.requestRules else { continue }
            let list = try await WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: "test-\(item.storeID)", encodedContentRuleList: rules)
            XCTAssertNotNil(list)
        }
    }

    func testRestrictedExports() {
        let pdf = Data("%PDF-1.7".utf8).base64EncodedString()
        XCTAssertNotNil(FilePayload(name: "Invoice 102.pdf", base64: pdf, pdfOnly: true))
        for name in ["../invoice.pdf", "x/y.pdf", "..\\invoice.pdf", ".invoice.pdf", "invoice.pdf.html",
                     "invoice.exe", "invoice.pdf\u{0}", "invoice.png"] {
            XCTAssertNil(FilePayload(name: name, base64: pdf), name)
        }
        XCTAssertNil(FilePayload(name: "report.csv", base64: pdf, pdfOnly: true))
        XCTAssertNil(FilePayload(name: "report.csv", base64: "***"))
        XCTAssertNotNil(FilePayload(name: "report.csv", base64: Data("a,b".utf8).base64EncodedString()))
    }

    func testCalendarDates() {
        let data = ["title": "Session", "start": "2026-10-12T13:00:00.000Z", "end": "2026-10-12T08:00:00-06:00"]
        let event = Appointment(data)
        XCTAssertEqual(event?.end.timeIntervalSince(event!.start), 3600)
        XCTAssertNil(Appointment(data.merging(["end": data["start"]!]) { _, new in new }))
        XCTAssertNil(Appointment(["title": "Session"]))
    }

    @MainActor
    func testPushBindingNeverContainsTheActor() {
        XCTAssertNil(PushRegistration.binding(""))
        XCTAssertNil(PushRegistration.binding(nil))
        XCTAssertNotEqual(PushRegistration.binding("artist"), "artist")
        XCTAssertNotEqual(PushRegistration.binding("artist"), PushRegistration.binding("collector"))
    }
}
