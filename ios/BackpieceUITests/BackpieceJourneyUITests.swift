import XCTest

/// Integrated journeys on `http://127.0.0.1:3000` (production `next start` or dev). Exercises native bridge UI.
final class BackpieceJourneyUITests: XCTestCase {
    private var app = XCUIApplication()

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment.removeValue(forKey: "BACKPIECE_TEST_HOST")
        try XCTSkipIf(!Self.serverUp(), "Start backend on 127.0.0.1:3000")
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
        _ = waitForReportExportReady(timeout: 20)
        tapLabeledControl("PDF")
        XCTAssertTrue(dismissExportPicker(timeout: 30), "Files export sheet should cancel safely")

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

    func testArtistSessionSurvivesRelaunch() throws {
        try launchArtist()
        tapFinance()
        XCTAssertTrue(app.staticTexts["Finance"].waitForExistence(timeout: 15), "Finance before relaunch")

        app.terminate()
        app.launch()
        XCTAssertTrue(waitForShell(timeout: 55), "Shell after relaunch")
        XCTAssertTrue(app.buttons["Workspace"].waitForExistence(timeout: 30),
                      "Artist quick access should restore from persistent WebKit store")
        XCTAssertFalse(app.buttons["Home"].waitForExistence(timeout: 2),
                       "Relaunch should not revert to collector home")
        tapFinance()
        XCTAssertTrue(app.staticTexts["Finance"].waitForExistence(timeout: 15), "Finance after relaunch")
    }

    private func launchArtist() throws {
        app.launch()
        XCTAssertTrue(waitForShell(timeout: 55), "Backpiece shell should load")
        chooseDemoArtist()
        XCTAssertTrue(app.buttons.matching(
            NSPredicate(format: "label == 'Finance' OR label == 'Workspace'")
        ).firstMatch.waitForExistence(timeout: 25), "Artist dock after demo selection")
    }

    private func chooseDemoArtist() {
        if artistSessionVisible(timeout: 2) { return }

        if app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Demo'")).firstMatch.waitForExistence(timeout: 4) {
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Demo'")).firstMatch.tap()
        } else if app.buttons["Your account"].waitForExistence(timeout: 4) {
            app.buttons["Your account"].tap()
        } else if app.buttons["Menu"].waitForExistence(timeout: 4) {
            app.buttons["Menu"].tap()
            app.buttons["Your account"].tap()
        }

        let artist = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Artist'")).firstMatch
        XCTAssertTrue(artist.waitForExistence(timeout: 15), "Demo artist option")
        artist.tap()

        let ready = app.buttons["Workspace"].waitForExistence(timeout: 25)
            || app.staticTexts["Schedule"].waitForExistence(timeout: 5)
        XCTAssertTrue(ready, "Artist workspace after demo switch")
    }

    private func artistSessionVisible(timeout: TimeInterval) -> Bool {
        let ren = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Ren Ito'")).firstMatch
        guard ren.waitForExistence(timeout: timeout) else { return false }
        return app.buttons["Workspace"].exists
            || app.buttons.matching(NSPredicate(format: "label == 'Finance' OR label == 'Projects'")).firstMatch.exists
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
        if app.buttons["Finance"].waitForExistence(timeout: 4) {
            app.buttons["Finance"].tap()
            return
        }
        XCTAssertTrue(app.buttons["Menu"].waitForExistence(timeout: 8))
        app.buttons["Menu"].tap()
        let finance = app.buttons["Finance"]
        XCTAssertTrue(finance.waitForExistence(timeout: 10))
        finance.tap()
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
            if app.otherElements["backpiece.web"].exists && !app.buttons["backpiece.retry"].exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.35))
        }
        return false
    }

    private func waitForQuickLook(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.navigationBars["Quick Look"].exists { return true }
            if app.otherElements["QLPreviewControllerView"].exists { return true }
            if app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'backpiece-'")).firstMatch.exists { return true }
            if app.buttons.matching(NSPredicate(format: "label == 'Done' OR label == 'Close'")).firstMatch.exists,
               app.windows.count > 1 || app.navigationBars.count > 0 {
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
    }

    private func dismissExportPicker(timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if app.sheets.firstMatch.exists {
                for name in ["Cancel", "Close"] {
                    let button = app.sheets.buttons[name]
                    if button.exists { button.tap(); return true }
                }
                if app.sheets.navigationBars.buttons["Cancel"].exists {
                    app.sheets.navigationBars.buttons["Cancel"].tap()
                    return true
                }
            }
            for name in ["Cancel", "Close"] {
                let button = app.buttons[name]
                if button.exists && button.isHittable { button.tap(); return true }
            }
            if app.navigationBars.buttons["Cancel"].exists {
                app.navigationBars.buttons["Cancel"].tap()
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        return false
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
            if !app.navigationBars["Quick Look"].exists && !app.otherElements["QLPreviewControllerView"].exists {
                return true
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return false
    }

    private func tapQuickLookDone() {
        let deadline = Date().addingTimeInterval(12)
        while Date() < deadline {
            if app.navigationBars["Quick Look"].buttons["Done"].exists {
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

    private func attachFinanceScreenshot() {
        XCTAssertTrue(app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Finance'")).firstMatch.waitForExistence(timeout: 10))
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "artist-finance"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private static func serverUp() -> Bool {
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