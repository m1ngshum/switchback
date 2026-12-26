import AppKit

final class Share: NSObject, NSSharingServiceDelegate {
    let id: String
    let service: NSSharingService

    let stagedFile: URL?

    init(id: String, service: NSSharingService, stagedFile: URL?) {
        self.id = id
        self.service = service
        self.stagedFile = stagedFile
    }

    func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) {
        cleanUp()
        // AirDrop can call didShareItems even when the user cancels the picker.
        respond("completed", id: id)
        exit(0)
    }

    func sharingService(_ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error) {
        cleanUp()
        let failure = error as NSError
        if failure.domain == NSCocoaErrorDomain && failure.code == NSUserCancelledError {
            respond("cancelled", id: id)
        } else {
            respond("error", id: id, code: "SHARE_FAILED")
        }
        exit(0)
    }

    func watchDisconnect(_ input: FileHandle) {
        DispatchQueue.global().async {
            _ = try? input.read(upToCount: 1)
            DispatchQueue.main.async {
                self.cleanUp()
                exit(0)
            }
        }
    }

    func cleanUp() {
        if let stagedFile { try? FileManager.default.removeItem(at: stagedFile.deletingLastPathComponent()) }
    }
}
