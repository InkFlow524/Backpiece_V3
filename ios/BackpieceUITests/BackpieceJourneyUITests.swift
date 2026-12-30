import XCTest

/// Integrated journeys on `http://127.0.0.1:3000` (production `next start` or dev). Exercises native bridge UI.
final class BackpieceJourneyUITests: XCTestCase {
    private var app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment.removeValue(forKey: "BACKPIECE_TEST_HOST")
        try await Self.requireAPI()
    }

    func testArtistFinanceReportPreviewAndExportCancel() throws {
        try launchArtist()
        tapFinance()
        XCTAssertTrue(app.staticTexts["Finance"].waitForExistence(timeout: 15), "Finance heading")

        tapLabeledControl("Reports")
        XCTAssertTrue(reportsModalVisible(timeout: 12), "Reports modal")
        app.buttons["Preview PDF"].tap()
        XCTAssertTrue(waitForQuickLook(timeout: 30), "Quick Look preview should appear")
        tapQuickLookDone()
        XCTAssertTrue(waitForQLDismissed(timeout: 15), "Quick Look should dismiss")
        ensureReportsModalOpen()
        XCTAssertTrue(waitForReportExportReady(timeout: 20), "PDF export ready")
        tapLabeledControl("PDF")
        XCTAssertTrue(dismissExportPicker(timeout: 30), "Files export sheet should cancel safely")
        XCTAssertTrue(reportsModalVisible(timeout: 10), "Cancel returns to Reports")
        closeTopDialog()
    }

    func testArtistAccountantPDFPreview() throws {
        try launchArtist()
        tapFinance()
        attachFinanceScreenshot()
        tapLabeledControl("Accountant export")
        XCTAssertTrue(app.staticTexts["Download reports"].waitForExistence(timeout: 12), "Accountant modal")
        app.buttons["Preview PDF"].tap()
        XCTAssertTrue(waitForQuickLook(timeout: 30), "Accountant PDF Quick Look")
        tapQuickLookDone()
    }

    func testScheduleCalendarEditorOrFallback() throws {
        try launchArtist()
        openCalendar()
        XCTAssertTrue(app.staticTexts["Schedule"].waitForExistence(timeout: 15), "Schedule heading")

        let add = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Add to Calendar'")).firstMatch
        if add.waitForExistence(timeout: 12) {
            add.tap()
            XCTAssertTrue(waitForCalendarEditor(timeout: 25), "Calendar editor or share sheet")
            _ = tapCalendarEditorCancel(timeout: 12)
            return
        }
        let export = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Export .ics'")).firstMatch
        XCTAssertTrue(export.waitForExistence(timeout: 10), "Expected Add to Calendar or Export .ics fallback")
    }

    func testNativeShareLinkCopyCompletes() throws {
        app.launch()
        XCTAssertTrue(waitForShell(timeout: 55), "Feed shell for share")
        let share = firstShareControl(timeout: 25)
        XCTAssertNotNil(share, "Share link control on feed or post detail")
        share?.tap()
        XCTAssertTrue(waitForShareSheet(timeout: 20), "UIActivityViewController should present")
        let copy = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
        XCTAssertTrue(copy.waitForExistence(timeout: 12), "Copy activity")
        copy.tap()
        XCTAssertTrue(shareSheetDismissed(timeout: 15), "Sheet should close after Copy (no external share)")
        XCTAssertTrue(waitForShell(timeout: 10), "App responsive after share")
    }

    func testArtistSessionSurvivesRelaunch() throws {
        try launchArtist()
        tapFinance()
        XCTAssertTrue(app.staticTexts["Finance"].waitForExistence(timeout: 15), "Finance before relaunch")
        // Stay through an 8-second idle refresh. Studio also has Finance, but not Invoices.
        let invoices = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Invoices'")).firstMatch
        XCTAssertTrue(invoices.waitForExistence(timeout: 10), "Artist invoices before refresh")
        XCTAssertFalse(invoices.waitForNonExistence(timeout: 10), "Artist invoices disappeared on refresh")

        app.terminate()
        app.launch()
        XCTAssertTrue(waitForShell(timeout: 55), "Shell after relaunch")
        assertArtistWorkspace()
        if UIDevice.current.userInterfaceIdiom != .pad {
            XCTAssertFalse(app.buttons["Home"].waitForExistence(timeout: 2),
                           "Relaunch should not revert to collector home")
        }
        tapFinance()
        XCTAssertTrue(app.staticTexts["Finance"].waitForExistence(timeout: 15), "Finance after relaunch")
        XCTAssertTrue(invoices.waitForExistence(timeout: 10), "Artist invoices after relaunch")
    }

    func testDemoRoleChanges() throws {
        try launchArtist()
        for role in ["Studio owner", "Collector", "Artist"] {
            selectDemo(role)
            let menu = app.buttons["Menu"]
            if menu.exists { menu.tap() }
            XCTAssertTrue(app.buttons["Demo · \(role)"].waitForExistence(timeout: 10), "Active demo role: \(role)")
            if app.buttons["Close"].exists { app.buttons["Close"].tap() }
        }
        assertArtistWorkspace()
    }

    private func launchArtist() throws {
        app.launch()
        XCTAssertTrue(waitForShell(timeout: 55), "Backpiece shell should load")
        selectDemo("Artist")
        assertArtistWorkspace()
    }

    private func selectDemo(_ role: String) {
        let demo = app.buttons.matching(NSPredicate(format: "label == 'Demo' OR label BEGINSWITH 'Demo · '")).firstMatch
        XCTAssertTrue(demo.waitForExistence(timeout: 12), "Demo account switcher")
        demo.tap()
        let option = app.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", role, role + " ")).firstMatch
        XCTAssertTrue(option.waitForExistence(timeout: 12), "Demo \(role) option")
        option.tap()
        XCTAssertTrue(option.waitForNonExistence(timeout: 12), "Demo picker closed")
    }

    private func assertArtistWorkspace() {
        XCTAssertTrue(app.buttons["Workspace"].waitForExistence(timeout: 15), "Workspace quick access")
        app.buttons["Workspace"].tap()
        XCTAssertTrue(app.buttons["New project"].waitForExistence(timeout: 15), "Artist-only new project")
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(app.buttons["Demo · Artist"].exists, "Artist sidebar account")
        }
    }

    private func openCalendar() {
        if app.buttons["Calendar"].waitForExistence(timeout: 5) {
            app.buttons["Calendar"].tap()
            return
        }
        XCTAssertTrue(app.buttons["Menu"].waitForExistence(timeout: 8))
        app.buttons["Menu"].tap()
        XCTAssertTrue(app.buttons["Calendar"].waitForExistence(timeout: 10))
        app.buttons["Calendar"].tap()
    }

    private func tapFinance() {
        if tapFirstHittableFinance(timeout: 4) { return }
        XCTAssertTrue(app.buttons["Menu"].waitForExistence(timeout: 8))
        app.buttons["Menu"].tap()
        XCTAssertTrue(tapFirstHittableFinance(timeout: 10), "Finance in menu or sidebar")
    }

    @discardableResult
    private func tapFirstHittableFinance(timeout: TimeInterval) -> Bool {
        let finance = app.buttons.matching(NSPredicate(format: "label == 'Finance'"))
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let count = finance.count
            if count > 0 {
                let preferred = app.otherElements
                    .matching(NSPredicate(format: "label CONTAINS 'Workspace navigation'")).buttons["Finance"]
                if preferred.exists && preferred.isHittable {
                    preferred.tap()
                    return true
                }
            }
            for index in 0..<count {
                let button = finance.element(boundBy: index)
                if button.exists && button.isHittable {
                    button.tap()
                    return true
                }
            }
            if count > 0 {
                finance.element(boundBy: 0).tap()
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private func waitForShell(timeout: TimeInterval) -> Bool {
        let markers: [NSPredicate] = [
            NSPredicate(format: "label CONTAINS 'For you'"),
            NSPredicate(format: "label CONTAINS 'Ren Ito'"),
            NSPredicate(format: "label CONTAINS 'Undertow'"),
            NSPredicate(format: "label CONTAINS 'Night Watch'"),
            NSPredicate(format: "label == 'Flash'"),
            NSPredicate(format: "label == 'Home'"),
            NSPredicate(format: "label == 'Workspace'"),
            NSPredicate(format: "label BEGINSWITH 'Demo'"),
        ]
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.buttons["backpiece.retry"].exists { return false }
            for predicate in markers {
                if app.staticTexts.matching(predicate).firstMatch.exists { return true }
                if app.buttons.matching(predicate).firstMatch.exists { return true }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.35))
        }
        return false
    }

    private func waitForQuickLook(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.navigationBars["Quick Look"].exists { return true }
            if app.otherElements["QLPreviewControllerView"].exists { return true }
            if previewTitle.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private var previewTitle: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'backpiece-'")).firstMatch
    }

    private func dismissExportPicker(timeout: TimeInterval) -> Bool {
        // The web dialog's Close button can remain hittable behind Files on iPad.
        let save = app.navigationBars.buttons["Save"]
        guard save.waitForExistence(timeout: timeout) else { return false }
        let cancel = app.navigationBars.buttons["Cancel"]
        guard cancel.waitForExistence(timeout: 5), cancel.isHittable else { return false }
        cancel.tap()
        return save.waitForNonExistence(timeout: 10)
    }

    private func waitForCalendarEditor(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.navigationBars["New Event"].exists { return true }
            if app.navigationBars["Edit Event"].exists { return true }
            if app.navigationBars["Calendar"].exists && app.buttons["Add"].exists { return true }
            if app.staticTexts["Add Event"].exists { return true }
            if app.sheets.firstMatch.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    @discardableResult
    private func tapSystemCancel(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if dismissModalButton(named: "Cancel", in: app.sheets.firstMatch) { return true }
            if dismissModalButton(named: "Discard", in: app.sheets.firstMatch) { return true }
            if dismissModalButton(named: "Cancel", in: app) { return true }
            if dismissModalButton(named: "Discard", in: app) { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private func waitForReportExportReady(timeout: TimeInterval) -> Bool {
        let preparing = NSPredicate(format: "label CONTAINS 'Preparing'")
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.staticTexts.matching(preparing).firstMatch.exists {
                RunLoop.current.run(until: Date().addingTimeInterval(0.2))
                continue
            }
            if app.descendants(matching: .any).matching(NSPredicate(format: "label == 'PDF'")).firstMatch.exists {
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return false
    }

    private func tapLabeledControl(_ label: String) {
        let predicate = NSPredicate(format: "label == %@", label)
        let match = app.descendants(matching: .any).matching(predicate).firstMatch
        XCTAssertTrue(match.waitForExistence(timeout: 12), "Control labeled \(label)")
        if match.isHittable {
            match.tap()
        } else {
            match.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
    }

    @discardableResult
    private func tapCalendarEditorCancel(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let bar = app.navigationBars["New Event"]
            if bar.exists {
                let cancel = bar.buttons["cancel-button"]
                if cancel.exists { cancel.tap(); return true }
                if bar.buttons["Cancel"].exists { bar.buttons["Cancel"].tap(); return true }
            }
            let barEdit = app.navigationBars["Edit Event"]
            if barEdit.buttons["cancel-button"].exists {
                barEdit.buttons["cancel-button"].tap()
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return tapSystemCancel(timeout: 2)
    }

    private func dismissModalButton(named name: String, in root: XCUIElement) -> Bool {
        let button = root.buttons[name]
        guard button.exists else { return false }
        button.tap()
        return true
    }

    private func ensureReportsModalOpen() {
        if reportsModalVisible(timeout: 3) { return }
        if app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Reports'")).firstMatch
            .waitForExistence(timeout: 6) {
            tapLabeledControl("Reports")
        }
        XCTAssertTrue(reportsModalVisible(timeout: 12), "Reports modal for export")
    }

    private func reportsModalVisible(timeout: TimeInterval) -> Bool {
        let predicate = NSPredicate(format: "label CONTAINS 'Download reports'")
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.staticTexts.matching(predicate).firstMatch.exists { return true }
            if app.otherElements.matching(predicate).firstMatch.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return false
    }

    private func waitForQLDismissed(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if !app.navigationBars["Quick Look"].exists && !app.otherElements["QLPreviewControllerView"].exists && !previewTitle.exists {
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return false
    }

    private func tapQuickLookDone() {
        let deadline = Date().addingTimeInterval(12)
        while Date() < deadline {
            let overlayDone = app.buttons["QLOverlayDoneButtonAccessibilityIdentifier"]
            if overlayDone.exists {
                overlayDone.tap()
            } else if app.navigationBars["Quick Look"].buttons["Done"].exists {
                app.navigationBars["Quick Look"].buttons["Done"].tap()
            } else if app.buttons["Done"].exists {
                app.buttons["Done"].tap()
            } else if app.buttons["Close"].exists {
                app.buttons["Close"].tap()
            }
            if waitForQLDismissed(timeout: 2) { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
    }

    private func closeTopDialog() {
        for _ in 0..<4 {
            if !reportsModalVisible(timeout: 1) { return }
            let close = app.descendants(matching: .any)
                .matching(NSPredicate(format: "label == 'Close'")).firstMatch
            if close.waitForExistence(timeout: 2) {
                close.tap()
                continue
            }
            break
        }
    }

    private func firstShareControl(timeout: TimeInterval) -> XCUIElement? {
        let predicate = NSPredicate(format: "label == 'Share link'")
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let onFeed = app.descendants(matching: .any).matching(predicate).firstMatch
            if onFeed.exists { return onFeed }
            for openPost in [
                app.otherElements.matching(NSPredicate(format: "label CONTAINS 'article'")).firstMatch,
                app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Undertow'")).firstMatch,
            ] where openPost.exists {
                openPost.tap()
                let onPost = app.descendants(matching: .any).matching(predicate).firstMatch
                if onPost.waitForExistence(timeout: 5) { return onPost }
            }
            app.swipeUp()
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return nil
    }

    private func waitForShareSheet(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let copy = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
            if copy.exists { return true }
            if app.sheets.firstMatch.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private func shareSheetDismissed(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let copy = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
            if !copy.exists && !app.sheets.firstMatch.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private func attachFinanceScreenshot() {
        XCTAssertTrue(app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Finance'")).firstMatch.waitForExistence(timeout: 10))
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "artist-finance"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private static func requireAPI() async throws {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:3000/api")!, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Backpiece")
        request.setValue("mobile", forHTTPHeaderField: "X-Backpiece-Client")
        request.setValue("backpiece-bundle://localhost", forHTTPHeaderField: "Origin")
        request.httpBody = Data(#"{"type":"open"}"#.utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "Start the local API on 127.0.0.1:3000")
        struct Snapshot: Decodable {
            struct State: Decodable { let demo: Bool; let me: String }
            let state: State
            let viewer: String
        }
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
        XCTAssertTrue(snapshot.state.demo && !snapshot.state.me.isEmpty && !snapshot.viewer.isEmpty, "Expected a demo snapshot")
    }
}