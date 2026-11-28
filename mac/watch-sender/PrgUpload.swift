import Foundation

struct PrgUpload {
    // GFDI file transfer is used over the ordinary Multi-Link GFDI channel.
    private static let upload: UInt16 = 5003
    private static let data: UInt16 = 5004
    private static let create: UInt16 = 5005
    private static let sync: UInt16 = 5030
    private static let prgType: [UInt8] = [255, 17]

    private let program: Data
    private let chunkSize: Int
    private var crc: UInt16 = 0
    private var expected = Self.create
    private var sent = 0
    private(set) var acknowledged = 0

    var transferred: Bool { acknowledged == program.count }

    init(program: Data, packetSize: Int) throws {
        guard !program.isEmpty, program.count <= 3_000_000, packetSize >= 64 else {
            throw ProtocolFailure("The programme or the watch’s transfer limit is invalid.")
        }
        self.program = program
        chunkSize = min(packetSize, 4096) - 13
    }

    func start() -> GfdiMessage {
        var payload: [UInt8] = []
        payload.appendLittleEndian(UInt32(program.count))
        payload += Self.prgType
        payload += [0, 0, 0, 0, 255, 255, 0, 0]
        payload += (0..<8).map { _ in UInt8.random(in: .min ... .max) }
        return GfdiMessage(Self.create, payload: payload)
    }

    // A GFDI ACK plus a successful command-specific result is required at every step.
    // Intermediate and final offsets both have to match the chunk just sent.
    mutating func receive(_ message: GfdiMessage) throws -> GfdiMessage? {
        let payload = message.payload
        guard message.kind == 5000, message.sequence == nil, payload.count >= 3,
              payload.littleEndian16(at: 0) == expected else { return nil }
        guard payload[2] == 0 else {
            throw ProtocolFailure("The watch rejected the Garmin transfer command (status \(payload[2])).")
        }
        switch expected {
        case Self.create:
            guard payload.count >= 4 else { throw invalidReply() }
            switch payload[3] {
            case 0: break
            case 2, 5: throw ProtocolFailure("The watch has insufficient storage for the face.")
            case 3: throw ProtocolFailure("The watch declined Bluetooth upload of this programme type.")
            case 4: throw ProtocolFailure("The watch has no free app slots.")
            default: throw ProtocolFailure("The watch could not create the face file (status \(payload[3])).")
            }
            guard payload.count >= 10, Array(payload[6...7]) == Self.prgType else { throw invalidReply() }
            var request = Array(payload[4...5])
            request.appendLittleEndian(UInt32(program.count))
            request += [0, 0, 0, 0, 0, 0]
            expected = Self.upload
            return GfdiMessage(Self.upload, payload: request)
        case Self.upload:
            guard payload.count >= 4 else { throw invalidReply() }
            guard payload[3] == 0 else {
                throw ProtocolFailure("The watch refused to start the file transfer (status \(payload[3])).")
            }
            guard payload.count >= 14, payload.littleEndian32(at: 4) == 0,
                  payload.littleEndian16(at: 12) == 0 else { throw invalidReply() }
            expected = Self.data
            return nextChunk()
        case Self.data:
            guard payload.count >= 4 else { throw invalidReply() }
            guard payload[3] == 0 else {
                throw ProtocolFailure("The watch stopped the file transfer (status \(payload[3])). Retry from the editor.")
            }
            guard payload.count >= 8, payload.littleEndian32(at: 4) == sent else { throw invalidReply() }
            acknowledged = sent
            if transferred {
                expected = Self.sync
                return GfdiMessage(Self.sync, payload: [0, 0])
            }
            return nextChunk()
        case Self.sync:
            expected = 0
            return nil
        default:
            return nil
        }
    }

    var finished: Bool { expected == 0 }

    private mutating func nextChunk() -> GfdiMessage {
        let end = min(program.count, sent + chunkSize)
        let chunk = program[sent..<end]
        crc = GfdiMessage.crc(chunk, seed: crc)
        var payload: [UInt8] = [0]
        payload.appendLittleEndian(crc)
        payload.appendLittleEndian(UInt32(sent))
        payload += chunk
        sent = end
        return GfdiMessage(Self.data, payload: payload)
    }

    private func invalidReply() -> ProtocolFailure {
        ProtocolFailure("The watch returned an unexpected transfer response. Reconnect and retry.")
    }
}
