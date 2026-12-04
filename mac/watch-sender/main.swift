import CoreBluetooth
import Darwin
import Foundation

private let garminSuffix = "-667B-11E3-949A-0800200C9A66"
private let garminService = CBUUID(string: "6A4E2800" + garminSuffix)
private let pairs = (0..<5).map {
    (receive: CBUUID(string: "6A4E281\($0)" + garminSuffix),
     send: CBUUID(string: "6A4E282\($0)" + garminSuffix))
}

private struct Candidate: Codable {
    let id: UUID
    let name: String
}

private enum ConnectedAction: String {
    case send, faces, remove
}

private enum Operation {
    case scan
    case connect(UUID, Set<UInt16>, unit: UInt32?, action: ConnectedAction)
}

private func emit<T: Encodable>(_ event: String, _ value: T) {
    guard let data = try? JSONEncoder().encode(value) else { exit(1) }
    FileHandle.standardOutput.write(Data("{\"event\":\"\(event)\",\"value\":".utf8) + data + Data("}\n".utf8))
}

private func transferTrace(_ message: String) {
    guard ProcessInfo.processInfo.environment["DEETS_WATCH_TRACE"] == "1" else { return }
    let timestamp = ISO8601DateFormatter()
    timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    FileHandle.standardError.write(Data("[Deets watch \(timestamp.string(from: Date()))] \(message)\n".utf8))
}

private final class Sender: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private let operation: Operation
    private var central: CBCentralManager!
    private var watch: CBPeripheral?
    private var tx: CBCharacteristic?
    private var rx: CBCharacteristic?
    private var link: GarminLink?
    private var deadline: DispatchWorkItem?
    private var writes: [Data] = []
    private var writing = false
    private var stopping = false
    private var sessionReady = false
    private var bytesTransferred = false
    private var syncAcknowledged = false
    private let removeID: String?
    private var removalAcknowledged = false
    private var faces: [InstalledWatchFace]?
    private var candidates: [UUID: Candidate] = [:]

    init(operation: Operation, removeID: String?) {
        self.operation = operation
        self.removeID = removeID
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
        timeout(after: 30, "macOS did not make Bluetooth available. Check Bluetooth access and retry.")
    }

    private func timeout(after seconds: Double, _ error: String, action: (() -> Void)? = nil) {
        deadline?.cancel()
        let task = DispatchWorkItem { [weak self] in
            if let action { action() } else { self?.fail(error) }
        }
        deadline = task
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: task)
    }

    func stop() {
        guard !stopping else { return }
        stopping = true
        deadline?.cancel()
        central.stopScan()
        writes.removeAll()
        guard let watch, watch.state != .disconnected else { exit(1) }
        central.cancelPeripheralConnection(watch)
        timeout(after: 2, "")
    }

    private func fail(_ error: String) {
        if stopping { exit(1) }
        if bytesTransferred {
            transferTrace(error)
            finishTransfer()
        }
        emit("error", error)
        exit(1)
    }

    private func finishTransfer() -> Never {
        struct TransferResult: Encodable {
            let syncAcknowledged: Bool
            let faceIDs: [String]?
        }
        transferTrace("Reporting acknowledged transfer and closing the Mac session.")
        emit("result", TransferResult(syncAcknowledged: syncAcknowledged, faceIDs: faces?.compactMap(\.id)))
        exit(0)
    }

    func centralManagerDidUpdateState(_ manager: CBCentralManager) {
        guard !stopping else { return }
        switch manager.state {
        case .poweredOn:
            guard watch == nil, !manager.isScanning else { return }
            switch operation {
            case .scan:
                manager.scanForPeripherals(withServices: nil)
                timeout(after: 9, "") { [weak self] in
                    guard let self else { return }
                    central.stopScan()
                    emit("watches", candidates.values.sorted { ($0.name, $0.id.uuidString) < ($1.name, $1.id.uuidString) })
                    exit(0)
                }
            case let .connect(id, _, _, _):
                timeout(after: 55, "The selected watch did not connect. Bring it close and retry. If it still won’t connect, temporarily turn off Bluetooth on your phone.")
                if let peripheral = manager.retrievePeripherals(withIdentifiers: [id]).first {
                    connect(peripheral)
                } else {
                    manager.scanForPeripherals(withServices: nil)
                }
            }
        case .poweredOff: fail("Bluetooth is off on this Mac. Turn it on and retry.")
        case .unauthorized: fail("Allow Bluetooth access for the Deets sender or the app running Deets in macOS Privacy & Security, then retry.")
        case .unsupported: fail("macOS reported that Bluetooth Low Energy is unavailable.")
        case .unknown, .resetting: break
        @unknown default: fail("macOS returned an unknown Bluetooth state.")
        }
    }

    func centralManager(_ manager: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard !stopping, advertisementData[CBAdvertisementDataIsConnectable] as? Bool != false else { return }
        switch operation {
        case .scan:
            let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
            if name.range(of: #"^(?:epix pro(?: \(gen 2\))?\s*[-–]?\s*(42|47|51)\s*mm|forerunner 165 music)$"#,
                          options: [.regularExpression, .caseInsensitive]) != nil {
                candidates[peripheral.identifier] = Candidate(id: peripheral.identifier, name: name)
            }
        case let .connect(id, _, _, _):
            guard peripheral.identifier == id else { return }
            manager.stopScan()
            connect(peripheral)
        }
    }

    private func connect(_ peripheral: CBPeripheral) {
        watch = peripheral
        peripheral.delegate = self
        central.connect(peripheral)
    }

    func centralManager(_ manager: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard !stopping else { return }
        timeout(after: 75, "The watch did not finish the Garmin connection. Check for a pairing code on the watch and Mac, then retry.")
        emit("phase", "connecting")
        peripheral.discoverServices([garminService])
    }

    func centralManager(_ manager: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        fail("The Mac could not connect to the selected watch. Bring it close and retry.")
    }

    func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        fail("The watch disconnected during the operation. Reconnect and retry the send.")
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == garminService }) else {
            return fail("The watch did not expose its Garmin Bluetooth service. Check that phone connectivity is enabled on the watch.")
        }
        peripheral.discoverCharacteristics(pairs.flatMap { [$0.receive, $0.send] }, for: service)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil else { return fail("The Mac could not read the Garmin Bluetooth service.") }
        for pair in pairs {
            if let receive = service.characteristics?.first(where: { $0.uuid == pair.receive }),
               let send = service.characteristics?.first(where: { $0.uuid == pair.send }),
               send.properties.contains(.write),
               receive.properties.contains(.notify) || receive.properties.contains(.indicate) {
                rx = receive
                tx = send
                // macOS owns Bluetooth bonding and prompts for the watch's pairing code.
                peripheral.setNotifyValue(true, for: receive)
                return
            }
        }
        fail("This watch does not expose a supported Garmin Bluetooth channel.")
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == rx else { return }
        guard error == nil, characteristic.isNotifying else {
            return fail("The watch refused Bluetooth notifications. Check whether macOS requested a pairing code.")
        }
        guard !stopping, case let .connect(_, products, unit, _) = operation else { return }
        // A stable, distinct protocol ID avoids touching Garmin Connect or Gadgetbridge channels.
        let connection = GarminLink(client: 0x7374656544656564, pair: unit == nil, products: products, unit: unit) { [weak self] bytes in
            self?.enqueue(bytes)
        }
        link = connection
        connection.onReady = { [weak self] identity in self?.ready(identity) }
        connection.onProgress = { [weak self] count in
            emit("progress", count)
            self?.timeout(after: 25, "The watch stopped acknowledging programme data. Reconnect and retry.")
        }
        connection.onTransferred = { [weak self] in
            self?.bytesTransferred = true
            transferTrace("The watch acknowledged the final programme offset. Sending SYNC_COMPLETE.")
            self?.timeout(after: 8, "The watch did not acknowledge SYNC_COMPLETE before the deadline.")
        }
        connection.onSyncComplete = { [weak self] in
            guard let self else { return }
            syncAcknowledged = true
            transferTrace("The watch acknowledged SYNC_COMPLETE.")
            emit("phase", "checking")
            timeout(after: 2, "") { [weak self] in
                guard let self else { return }
                readFaces(timeoutMessage: "The watch did not return an inventory before the deadline.")
            }
        }
        connection.onFaces = { [weak self] faces in self?.receivedFaces(faces) }
        connection.onFaceDeleted = { [weak self] in
            guard let self else { return }
            removalAcknowledged = true
            readFaces(timeoutMessage: "The watch acknowledged removal, but its face list could not be refreshed. Scan designs to check.")
        }
        connection.open()
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == rx else { return }
        guard error == nil, let value = characteristic.value else {
            return fail("The Garmin Bluetooth channel stopped receiving data.")
        }
        do {
            try link?.receive(Array(value), fragmentSize: fragmentSize)
        } catch {
            fail(error.localizedDescription)
        }
    }

    private var fragmentSize: Int {
        guard let watch else { return 20 }
        // Core Bluetooth can report an ATT long-write limit for writes with a response.
        // Keep each write within a single ATT packet using the no-response length.
        return max(20, min(watch.maximumWriteValueLength(for: .withoutResponse),
                           watch.maximumWriteValueLength(for: .withResponse)))
    }

    private func enqueue(_ bytes: [UInt8]) {
        guard !stopping else { return }
        writes.append(Data(bytes))
        writeNext()
    }

    private func receivedFaces(_ faces: [InstalledWatchFace]) {
        transferTrace("The watch returned \(faces.count) Connect IQ watch-face entries.")
        if let removeID {
            let matching = faces.filter { $0.id == removeID }
            if removalAcknowledged {
                guard matching.isEmpty else {
                    return fail("The watch still lists this face after acknowledging removal. Scan designs to check.")
                }
            } else {
                guard matching.count == 1, matching[0].removable else {
                    return fail("The selected face is missing or cannot be removed. Scan designs again.")
                }
                let characters = Array(removeID)
                let id = stride(from: 0, to: characters.count, by: 2).compactMap {
                    UInt8(String(characters[$0...($0 + 1)]), radix: 16)
                }
                guard id.count == 16 else { return fail("The selected watch-face ID is invalid.") }
                timeout(after: 8, "The watch did not confirm removal. Scan designs before trying again.")
                link?.deleteFace(id, fragmentSize: fragmentSize)
                return
            }
        }
        self.faces = faces
        writeNext()
    }

    private func writeNext() {
        guard !stopping, !writing else { return }
        if writes.isEmpty, let faces {
            if case let .connect(_, _, _, action) = operation, action != .send {
                emit("faces", faces)
                exit(0)
            }
            finishTransfer()
        }
        guard !writes.isEmpty, let watch, let tx else { return }
        writing = true
        watch.writeValue(writes.removeFirst(), for: tx, type: .withResponse)
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == tx else { return }
        guard error == nil else { return fail("The watch refused a Bluetooth write. Check the pairing prompt and retry.") }
        writing = false
        writeNext()
    }

    private func readFaces(timeoutMessage: String) {
        transferTrace("Requesting the Connect IQ watch-face inventory.")
        timeout(after: 8, timeoutMessage)
        link?.requestFaceInventory(fragmentSize: fragmentSize)
    }

    private func ready(_ identity: WatchIdentity) {
        guard !stopping, !sessionReady, case let .connect(_, _, _, action) = operation else { return }
        sessionReady = true
        transferTrace("Connected to Garmin product \(identity.product), firmware \(identity.firmware).")
        if action != .send {
            readFaces(timeoutMessage: "The watch did not return its installed face list. Reconnect and scan again.")
            return
        }
        timeout(after: 145, "The Bluetooth session timed out waiting for the compiled programme.")
        emit("ready", identity)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            // The server sends the compiled bytes on stdin and then closes the pipe.
            let program = (try? FileHandle.standardInput.readToEnd()) ?? Data()
            DispatchQueue.main.async { self?.send(program) }
        }
    }

    private func send(_ program: Data) {
        guard !stopping else { return }
        timeout(after: 25, "The watch did not start the programme transfer. Reconnect and retry.")
        do {
            try link?.sendProgram(program, fragmentSize: fragmentSize)
        } catch {
            fail(error.localizedDescription)
        }
    }
}

private let arguments = Array(CommandLine.arguments.dropFirst())
private let operation: Operation
private var removeID: String?
if arguments == ["scan"] {
    operation = .scan
} else if let first = arguments.first, let action = ConnectedAction(rawValue: first),
          arguments.count == (action == .remove ? 5 : 4),
          let id = UUID(uuidString: arguments[1]) {
    let models = arguments[2].split(separator: ",").compactMap { UInt16($0) }
    let unit = UInt32(arguments[3])
    guard !models.isEmpty, unit != nil || (action == .send && arguments[3] == "pair") else {
        emit("error", "Choose a supported target and a valid watch identity.")
        exit(1)
    }
    if action == .remove {
        let id = arguments[4]
        guard id.utf8.count == 32, id.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              id.contains(where: { $0 != "0" }) else {
            emit("error", "Choose a valid installed watch-face ID.")
            exit(1)
        }
        removeID = id
    }
    operation = .connect(id, Set(models), unit: unit, action: action)
} else {
    emit("error", "Choose scan, send, faces or remove with a valid watch identifier.")
    exit(1)
}
// Hold the lock for the entire connection, including compilation in the editor.
if case .connect = operation {
    let lock = FileManager.default.temporaryDirectory.appendingPathComponent("deets-watch-transfer.lock")
    let descriptor = open(lock.path, O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard descriptor >= 0, flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
        emit("error", "Another Deets watch operation is running or its local lock is unavailable. Retry when it finishes.")
        exit(1)
    }
}
signal(SIGTERM, SIG_IGN)
private let sender = Sender(operation: operation, removeID: removeID)
private let stopSignal = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
stopSignal.setEventHandler { sender.stop() }
stopSignal.resume()
withExtendedLifetime((sender, stopSignal)) { RunLoop.main.run() }
