import AppKit

// Exercise real staging and delegate exits with a synthetic service. Never perform a share.
@main
struct ImageTest {
    static func main() throws {
        let frame = try readFrame(from: .standardInput)
        guard let request = try? Request(frame) else {
            respond("error", id: nil, code: "INVALID_REQUEST")
            return
        }
        let parent = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let file: URL
        if let image = request.item as? PNG {
            file = try stageImage(image, in: parent)
            let bytes = try Data(contentsOf: file)
            precondition(bytes == image.data && file.lastPathComponent == "AirDrop Image.png")
        } else if let list = request.item as? ReadingList {
            file = try stageReadingList(list, in: parent)
            let bytes = try Data(contentsOf: file)
            precondition(bytes == list.data && file.lastPathComponent == "AirDrop Reading List.html")
            let html = String(decoding: bytes, as: UTF8.self)
            precondition(html.contains("""
            <ol><li><bdi>測試 &lt;script&gt;&amp;&quot;&#39;</bdi><br><a href="https://example.test/?x=1&amp;y=2">https://example.test/?x=1&amp;y=2</a></li><li><bdi>Second</bdi><br><a href="http://second.test/">http://second.test/</a></li></ol>
            """))
        } else {
            preconditionFailure("Unexpected test item")
        }
        for (url, expected) in [(file.deletingLastPathComponent(), 0o700), (file, 0o600)] {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            precondition(attributes[.posixPermissions] as? Int == expected)
        }

        let service = NSSharingService(title: "Fixture", image: NSImage(), alternateImage: nil) {
            preconditionFailure("Unexpected share")
        }
        let delegate = Share(id: request.id, service: service, stagedFile: file)
        switch CommandLine.arguments[2] {
        case "completed":
            delegate.sharingService(service, didShareItems: [file])
        case "cancelled", "error":
            let code = CommandLine.arguments[2] == "cancelled" ? NSUserCancelledError : NSFileWriteUnknownError
            delegate.sharingService(service, didFailToShareItems: [file],
                                    error: NSError(domain: NSCocoaErrorDomain, code: code))
        case "disconnect":
            delegate.watchDisconnect(.standardInput)
            dispatchMain()
        default: preconditionFailure("Unexpected outcome")
        }
    }
}
