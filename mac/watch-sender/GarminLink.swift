import Foundation

struct WatchIdentity: Codable, Equatable {
    let product: UInt16
    let unit: UInt32
    let firmware: String
}

final class GarminLink {
    private let client: [UInt8]
    private let write: ([UInt8]) -> Void
    private var channel: UInt8?
    private var framing = GfdiFraming()
    private var identified: WatchIdentity?
    private var configured = false
    private var preparing = false
    private var maxPacketSize = 375
    private var upload: PrgUpload?
    private var inventory: WatchFaceInventory?
    private var nextAppRequestID: UInt16 = 1
    private let pair: Bool
    private let products: Set<UInt16>
    private let unit: UInt32?
    var onReady: ((WatchIdentity) -> Void)?
    var onProgress: ((Int) -> Void)?
    var onTransferred: (() -> Void)?
    var onSyncComplete: (() -> Void)?
    var onFaces: (([InstalledWatchFace]) -> Void)?
    var onFaceDeleted: (() -> Void)?

    init(client: UInt64, pair: Bool, products: Set<UInt16>, unit: UInt32? = nil, write: @escaping ([UInt8]) -> Void) {
        self.client = (0..<8).map { UInt8(truncatingIfNeeded: client >> ($0 * 8)) }
        self.pair = pair
        self.products = products
        self.unit = unit
        self.write = write
    }

    func open() {
        // Register plain Multi-Link GFDI, using Deets' own client identifier.
        write([0, 5] + client + [0, 0, 0])
    }

    func receive(_ packet: [UInt8], fragmentSize: Int) throws {
        guard let handle = packet.first else { throw ProtocolFailure("The watch sent an empty Bluetooth packet.") }
        if handle == 0 {
            guard packet.count >= 10, Array(packet[2..<10]) == client else { return }
            switch packet[1] {
            case 6 where channel == nil:
                write([0, 0] + client + [1, 0, 0])
            case 1:
                guard packet.count >= 15, packet.littleEndian16(at: 10) == 1,
                      packet[12] == 0, packet[13] != 0, packet[14] == 0 else {
                    throw ProtocolFailure("The watch did not open the Garmin Bluetooth upload channel.")
                }
                channel = packet[13]
            case 3, 4, 6:
                throw ProtocolFailure("The watch closed the Garmin Bluetooth upload channel. Reconnect and retry.")
            default: break
            }
            return
        }
        guard handle == channel else { return }
        for message in try framing.receive(packet.dropFirst()) {
            try receive(message, fragmentSize: fragmentSize)
        }
    }

    func sendProgram(_ bytes: Data, fragmentSize: Int) throws {
        guard preparing, upload == nil else {
            throw ProtocolFailure("The Garmin session is unavailable for transfer.")
        }
        let transfer = try PrgUpload(program: bytes, packetSize: maxPacketSize)
        upload = transfer
        send(transfer.start(), fragmentSize: fragmentSize)
    }

    func requestFaceInventory(fragmentSize: Int) {
        requestApps(fragmentSize: fragmentSize)
    }

    func deleteFace(_ id: [UInt8], fragmentSize: Int) {
        requestApps(deleteID: id, fragmentSize: fragmentSize)
    }

    private func requestApps(deleteID: [UInt8]? = nil, fragmentSize: Int) {
        let query = WatchFaceInventory(requestID: nextAppRequestID, deleteID: deleteID)
        nextAppRequestID &+= 1
        inventory = query
        send(query.request, fragmentSize: fragmentSize)
    }

    private func receive(_ message: GfdiMessage, fragmentSize: Int) throws {
        let payload = message.payload
        switch message.kind {
        case 5024:
            guard payload.count >= 12 else { throw ProtocolFailure("The watch did not report its product details.") }
            let software = payload.littleEndian16(at: 8)
            let product = payload.littleEndian16(at: 2)
            let serial = payload.littleEndian32(at: 4)
            guard products.contains(product) else {
                throw ProtocolFailure("The connected watch (product \(product)) does not match the editor target. Select the correct watch size and retry.")
            }
            guard unit == nil || unit == serial else {
                throw ProtocolFailure("The connected watch does not match the remembered watch. Choose your watch again.")
            }
            identified = WatchIdentity(product: product, unit: serial,
                                       firmware: String(format: "%d.%02d", software / 100, software % 100))
            maxPacketSize = Int(payload.littleEndian16(at: 10))
            var reply: [UInt8] = []
            reply.appendLittleEndian(UInt16(150))
            reply.appendLittleEndian(UInt16.max)
            reply.appendLittleEndian(UInt32.max)
            reply.appendLittleEndian(UInt16(1))
            reply.appendLittleEndian(UInt16(4096))
            for label in ["Deets", "Apple", "Mac"] {
                reply.append(UInt8(label.utf8.count))
                reply += label.utf8
            }
            reply.append(payload.littleEndian16(at: 0) / 100 == 1 ? 1 : 0)
            respond(to: message, fragmentSize: fragmentSize)
            respond(to: message, data: reply, fragmentSize: fragmentSize)
        case 5050:
            // Advertise SYNC so the watch can register received programmes.
            let syncCapability: UInt8 = 1 << 3
            respond(to: message, fragmentSize: fragmentSize)
            send(GfdiMessage(5050, payload: [1, syncCapability]), fragmentSize: fragmentSize)
            configured = true
        case WatchFaceInventory.responseKind:
            if var query = inventory, let reply = try query.receive(message) {
                inventory = query
                respond(to: message, data: reply.ackData, fragmentSize: fragmentSize)
                if let result = reply.result {
                    inventory = nil
                    switch result {
                    case .faces(let faces): onFaces?(faces)
                    case .deleted: onFaceDeleted?()
                    }
                }
            } else if inventory == nil {
                respond(to: message, status: 2, fragmentSize: fragmentSize)
            }
        case 5000:
            if var transfer = upload, !transfer.finished {
                let before = transfer.acknowledged
                let next = try transfer.receive(message)
                upload = transfer
                if transfer.acknowledged != before {
                    onProgress?(transfer.acknowledged)
                    if transfer.transferred { onTransferred?() }
                }
                if let next { send(next, fragmentSize: fragmentSize) }
                if transfer.finished { onSyncComplete?() }
            } else if payload.count >= 3, payload.littleEndian16(at: 0) == 5031, preparing {
                guard payload[2] == 0 else {
                    throw ProtocolFailure("The watch declined the Garmin file-type query.")
                }
                if let identity = identified { onReady?(identity) }
            }
        case 5023, 5030:
            respond(to: message, fragmentSize: fragmentSize)
        default:
            respond(to: message, status: 2, fragmentSize: fragmentSize)
        }

        if configured, identified != nil, !preparing {
            preparing = true
            send(GfdiMessage(5030, payload: [8, 0]), fragmentSize: fragmentSize)
            if pair {
                send(GfdiMessage(5030, payload: [4, 0]), fragmentSize: fragmentSize)
                send(GfdiMessage(5030, payload: [0, 0]), fragmentSize: fragmentSize)
            }
            send(GfdiMessage(5031), fragmentSize: fragmentSize)
        }
    }

    private func respond(to message: GfdiMessage, status: UInt8 = 0, data: [UInt8] = [], fragmentSize: Int) {
        var payload: [UInt8] = []
        payload.appendLittleEndian(message.kind)
        payload += [status] + data
        send(GfdiMessage(5000, sequence: message.sequence, payload: payload), fragmentSize: fragmentSize)
    }

    private func send(_ message: GfdiMessage, fragmentSize: Int) {
        guard let channel, fragmentSize > 1 else { return }
        let frame = GfdiFraming.frame(message)
        for start in stride(from: 0, to: frame.count, by: fragmentSize - 1) {
            write([channel] + frame[start..<min(frame.count, start + fragmentSize - 1)])
        }
    }
}
