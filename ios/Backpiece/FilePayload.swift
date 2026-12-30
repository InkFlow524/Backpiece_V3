import Foundation

struct FilePayload {
    static let maxBytes = 32 * 1024 * 1024
    private static var directory: URL {
        FileManager.default.temporaryDirectory.appending(component: "BackpieceExports", directoryHint: .isDirectory)
    }

    let name: String
    let data: Data

    init?(name: String, base64: String, pdfOnly: Bool = false) {
        guard name.utf8.count <= 180, !name.hasPrefix("."),
              name.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)) == nil,
              base64.utf8.count <= ((Self.maxBytes + 2) / 3) * 4,
              let data = Data(base64Encoded: base64), !data.isEmpty, data.count <= Self.maxBytes
        else { return nil }
        let ext = (name as NSString).pathExtension.lowercased()
        guard !pdfOnly || ext == "pdf" else { return nil }
        switch ext {
        case "pdf": guard data.starts(with: "%PDF-".utf8) else { return nil }
        case "png": guard data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) else { return nil }
        case "jpg", "jpeg": guard data.starts(with: [0xff, 0xd8, 0xff]) else { return nil }
        case "ics": guard data.starts(with: "BEGIN:VCALENDAR".utf8) else { return nil }
        case "csv": guard !data.contains(0), String(data: data, encoding: .utf8) != nil else { return nil }
        default: return nil
        }
        self.name = name
        self.data = data
    }

    func writeCopy() throws -> URL {
        let folder = Self.directory.appending(component: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(component: name)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    static func cleanUp() { try? FileManager.default.removeItem(at: directory) }
}

struct Appointment {
    let title: String
    let start: Date
    let end: Date
    let location: String?
    let notes: String?

    init?(_ body: [String: Any]) {
        func date(_ key: String) -> Date? {
            guard let value = body[key] as? String, value.count <= 40 else { return nil }
            return (try? Date(value, strategy: .iso8601.time(includingFractionalSeconds: true)))
                ?? (try? Date(value, strategy: .iso8601))
        }
        guard let title = body["title"] as? String, !title.isEmpty, title.count <= 512,
              let start = date("start"), let end = date("end"), end > start else { return nil }
        self.title = title
        self.start = start
        self.end = end
        location = (body["location"] as? String).map { String($0.prefix(1024)) }
        notes = (body["notes"] as? String).map { String($0.prefix(8192)) }
    }
}
