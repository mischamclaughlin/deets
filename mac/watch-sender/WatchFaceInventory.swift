import Foundation

// Read-only Connect IQ inventory on the Garmin GFDI protobuf channel.
struct WatchFaceInventory {
    static let responseKind: UInt16 = 5044
    private static let requestID: UInt16 = 1
    private var bytes: [UInt8] = []
    private var expectedSize: Int?

    var request: GfdiMessage {
        // Smart.connect_iq_installed_apps_service.get_installed_apps_request (WATCH_FACE).
        let body: [UInt8] = [0x1a, 4, 0x0a, 2, 0x08, 3]
        var header: [UInt8] = []
        header.appendLittleEndian(Self.requestID)
        header.appendLittleEndian(UInt32(0))
        header.appendLittleEndian(UInt32(body.count))
        header.appendLittleEndian(UInt32(body.count))
        return GfdiMessage(5043, payload: header + body)
    }

    mutating func receive(_ message: GfdiMessage) throws -> (ackData: [UInt8], names: [String]?)? {
        let payload = message.payload
        guard payload.count >= 2, payload.littleEndian16(at: 0) == Self.requestID else { return nil }
        guard payload.count > 14 else { throw malformed() }
        let offset = Int(payload.littleEndian32(at: 2))
        let total = Int(payload.littleEndian32(at: 6))
        let length = Int(payload.littleEndian32(at: 10))
        guard offset == bytes.count, length == payload.count - 14, total <= 131_072,
              offset + length <= total, expectedSize == nil || expectedSize == total else { throw malformed() }
        expectedSize = total
        bytes += payload.dropFirst(14)
        let names = bytes.count == total ? try Self.faceNames(bytes) : nil
        let ackData = length == total ? [] : Array(payload.prefix(6)) + [0, 0]
        return (ackData, names)
    }

    private static func faceNames(_ bytes: [UInt8]) throws -> [String] {
        var smart = ProtoReader(bytes: bytes[...])
        var names: [String]?
        while let field = try smart.next() {
            guard field.number == 3, let service = field.data else { continue }
            var serviceReader = ProtoReader(bytes: service)
            while let response = try serviceReader.next() {
                guard response.number == 2, let entries = response.data else { continue }
                var inventory = ProtoReader(bytes: entries)
                names = []
                while let entry = try inventory.next() {
                    guard entry.number == 3, let app = entry.data else { continue }
                    var appReader = ProtoReader(bytes: app)
                    var name: String?
                    var type: UInt64?
                    while let property = try appReader.next() {
                        if property.number == 2 { type = property.numberValue }
                        if property.number == 3, let label = property.data { name = String(bytes: label, encoding: .utf8) }
                    }
                    if let name, type == 3 { names?.append(name) }
                }
            }
        }
        guard let names else { throw malformed() }
        return names
    }
}

private func malformed() -> ProtocolFailure {
    ProtocolFailure("The watch returned an unreadable Connect IQ app list.")
}

private struct ProtoReader {
    var bytes: ArraySlice<UInt8>

    mutating func next() throws -> (number: UInt64, data: ArraySlice<UInt8>?, numberValue: UInt64?)? {
        if bytes.isEmpty { return nil }
        let key = try varint()
        let field = key >> 3
        guard field != 0 else { throw malformed() }
        switch key & 7 {
        case 0: return (field, nil, try varint())
        case 1: _ = try take(8)
        case 2:
            let length = try varint()
            guard length <= bytes.count else { throw malformed() }
            return (field, try take(Int(length)), nil)
        case 5: _ = try take(4)
        default: throw malformed()
        }
        return (field, nil, nil)
    }

    private mutating func take(_ count: Int) throws -> ArraySlice<UInt8> {
        guard bytes.count >= count else { throw malformed() }
        let prefix = bytes.prefix(count)
        bytes = bytes.dropFirst(count)
        return prefix
    }

    private mutating func varint() throws -> UInt64 {
        var result: UInt64 = 0
        for shift in stride(from: 0, through: 63, by: 7) {
            guard let byte = bytes.popFirst(), shift != 63 || byte <= 1 else { throw malformed() }
            result |= UInt64(byte & 0x7f) << shift
            if byte < 0x80 { return result }
        }
        throw malformed()
    }
}
