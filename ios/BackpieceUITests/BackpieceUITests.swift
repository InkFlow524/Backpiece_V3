import XCTest

/// Requires the web app on `http://127.0.0.1:3000` (`npm run dev -- --hostname 127.0.0.1`).
final class BackpieceUITests: XCTestCase {
    private var app = XCUIApplication()

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment.removeValue(forKey: "BACKPIECE_TEST_HOST")
    }

    func testOfflineShowsRetry() throws {
        app.launchEnvironment["BACKPIECE_TEST_HOST"] = "http://127.0.0.1:1/"
        app.launch()
        let retry = app.buttons["backpiece.retry"]
        XCTAssertTrue(retry.waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["backpiece.errorMessage"].exists)
        retry.tap()
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
    }

    func testReleaseMissingHostScreen() throws {
        app.launchEnvironment["BACKPIECE_TEST_HOST"] = "missing"
        app.launch()
        let message = app.staticTexts["backpiece.errorMessage"]
        XCTAssertTrue(message.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["backpiece.retry"].exists)
        XCTAssertTrue(message.label.localizedCaseInsensitiveContains("configured")
                      || message.label.localizedCaseInsensitiveContains("https host"))
    }

    func testFeedKeyboardAndTouch() throws {
        try XCTSkipIf(!Self.devServerUp(), "Start local dev: npm run dev -- --hostname 127.0.0.1")
        app.launch()
        XCTAssertTrue(waitForFeed(timeout: 50))
        XCTAssertFalse(app.buttons["backpiece.retry"].exists)

        let flash = app.buttons["Flash"]
        if flash.waitForExistence(timeout: 8) { flash.tap() }

        let discover = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Night Watch'")).firstMatch
        _ = discover.waitForExistence(timeout: 15)

        let demo = app.buttons["Demo"]
        if demo.waitForExistence(timeout: 6) {
            demo.tap()
            let collector = app.buttons["Collector"]
            if collector.waitForExistence(timeout: 8) { collector.tap() }
        }
        let search = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'search'")).firstMatch
        if search.waitForExistence(timeout: 6) {
            search.tap()
        }
        if app.textFields.firstMatch.waitForExistence(timeout: 6) {
            app.textFields.firstMatch.tap()
            app.textFields.firstMatch.typeText("a")
            app.keyboards.keys["delete"].tap()
        } else if app.searchFields.firstMatch.waitForExistence(timeout: 4) {
            app.searchFields.firstMatch.tap()
            app.searchFields.firstMatch.typeText("a")
            app.keyboards.keys["delete"].tap()
        }
        XCTAssertTrue(waitForFeed(timeout: 10))
    }

    func testPadLandscapeFeed() throws {
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom != .pad, "iPad only")
        try XCTSkipIf(!Self.devServerUp(), "Start local dev: npm run dev -- --hostname 127.0.0.1")
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        app.launch()
        XCTAssertTrue(waitForFeed(timeout: 50))
        let size = app.windows.firstMatch.frame.size
        XCTAssertGreaterThan(size.width, size.height)
    }

    private func waitForFeed(timeout: TimeInterval) -> Bool {
        let markers = [
            NSPredicate(format: "label CONTAINS 'For you'"),
            NSPredicate(format: "label CONTAINS 'Ren Ito'"),
            NSPredicate(format: "label CONTAINS 'Undertow'"),
            NSPredicate(format: "label == 'Flash'"),
        ]
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            for predicate in markers {
                if app.staticTexts.matching(predicate).firstMatch.exists { return true }
                if app.buttons.matching(predicate).firstMatch.exists { return true }
            }
            if app.otherElements["backpiece.web"].exists && !app.buttons["backpiece.retry"].exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        }
        return false
    }

    private static func devServerUp() -> Bool {
        let sem = DispatchSemaphore(value: 0)
        var ok = false
        let req = URLRequest(url: URL(string: "http://127.0.0.1:3000/")!, timeoutInterval: 3)
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            ok = (resp as? HTTPURLResponse)?.statusCode == 200
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 5)
        return ok
    }
}