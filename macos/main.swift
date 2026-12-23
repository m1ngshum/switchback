import AppKit

func run() throws {
    guard let executable = Bundle.main.executableURL else { throw InvalidRequest.invalid }
    let manifest = executable.deletingLastPathComponent().appendingPathComponent("app.braveairdrop.host.json")
    let descriptor = open(manifest.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    guard descriptor >= 0 else { throw InvalidRequest.invalid }
    let registration = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    defer { try? registration.close() }
    var metadata = stat()
    guard fstat(registration.fileDescriptor, &metadata) == 0, metadata.st_uid == getuid(),
          metadata.st_mode & S_IFMT == S_IFREG, metadata.st_mode & 0o022 == 0
    else { throw InvalidRequest.invalid }
    guard let configData = try registration.read(upToCount: 4096), configData.count < 4096,
          let config = try JSONSerialization.jsonObject(with: configData) as? [String: Any],
          let origins = config["allowed_origins"] as? [String], origins.count == 1,
          let origin = CommandLine.arguments.dropFirst().first, origin == origins[0],
          origin.range(of: "^chrome-extension://[a-p]{32}/$", options: .regularExpression) != nil
    else { respond("error", id: nil, code: "UNAUTHORIZED"); return }

    let request: Request
    let frame = try readFrame(from: .standardInput)
    do { request = try Request(frame) } catch {
        let json = (try? JSONSerialization.jsonObject(with: frame)) as? [String: Any]
        let rawId = json?["requestId"] as? String
        let id = rawId.flatMap { $0.utf8.count == 36 && UUID(uuidString: $0) != nil ? $0 : nil }
        respond("error", id: id, code: "INVALID_REQUEST")
        return
    }
    guard let item = request.item else { respond("ready", id: request.id); return }
    guard flock(registration.fileDescriptor, LOCK_EX | LOCK_NB) == 0
    else { respond("error", id: request.id, code: "BUSY"); return }

    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    guard let service = NSSharingService(named: .sendViaAirDrop)
    else { respond("error", id: request.id, code: "AIRDROP_UNAVAILABLE"); return }

    var stagedFile: URL?
    do {
        if let list = item as? ReadingList {
            stagedFile = try stageReadingList(list)
        } else if let image = item as? PNG {
            stagedFile = try stageImage(image)
        } else if let selection = item as? SelectionWithSource {
            stagedFile = try stageSelection(selection.contents)
        } else if let text = item as? String, !service.canPerform(withItems: [text]) {
            stagedFile = try stageSelection(text)
        }
    } catch {
        respond("error", id: request.id, code: "SHARE_FAILED")
        return
    }
    let items = [stagedFile.map { $0 as Any } ?? item]
    let delegate = Share(id: request.id, service: service, stagedFile: stagedFile)
    defer { delegate.cleanUp() }
    guard service.canPerform(withItems: items)
    else { respond("error", id: request.id, code: "AIRDROP_UNAVAILABLE"); return }

    service.delegate = delegate
    DispatchQueue.main.async {
        app.activate()
        guard respond("accepted", id: request.id) else {
            delegate.cleanUp()
            exit(1)
        }
        service.perform(withItems: items)
    }
    // Closing the browser port closes stdin. No further requests are supported.
    delegate.watchDisconnect(.standardInput)
    withExtendedLifetime(delegate) { app.run() }
}

signal(SIGPIPE, SIG_IGN)
do { try run() } catch { respond("error", id: nil, code: "INVALID_REQUEST") }
