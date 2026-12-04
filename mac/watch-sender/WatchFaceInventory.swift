import Foundation

struct InstalledWatchFace: Encodable {
    let name: String
    let id: String?
    private let filename: String?

    init(name: String, appID: ArraySlice<UInt8>?, filename: String?) {
        self.name = name
        self.filename = filename
        if let appID, appID.count == 16, appID.contains(where: { $0 != 0 }) {
            id = appID.map { String(format: "%02x", $0) }.joined()
        } else {
            id = nil
        }
    }

    var removable: Bool { id != nil && filename?.isEmpty == false }

    func encode(to encoder: Encoder) throws {
        enum Key: CodingKey { case name, id, removable }
        var container = encoder.container(keyedBy: Key.self)
        try container.encode(name, forKey: .name)
        try container.encodeIfPresent(id, forKey: .id)
        try container.encode(removable, forKey: .removable)
    }
}

struct WatchFaceInventory {
    static let responseKind: UInt16 = 5044
    enum Result {
        case faces([InstalledWatchFace])
        case deleted
    }

    private let requestID: UInt16
    private let deleting: Bool

    init(requestID: UInt16 = 1, deleteID: [UInt8]? = nil) {
        self.requestID = requestID
        deleting = deleteID != nil
        if let deleteID {
            // Smart > installed apps service > DeleteAppRequest > ID and WATCH_FACE.
            body = [0x1a, 22, 0x1a, 20, 0x0a, 16] + deleteID + [0x10, 3]
        } else {
            body = [0x1a, 4, 0x0a, 2, 0x08, 3]
        }
    }

    private let body: [UInt8]
    private var bytes: [UInt8] = []
    private var expectedSize: Int?

    var request: GfdiMessage {
        var header: [UInt8] = []
        header.appendLittleEndian(requestID)
        header.appendLittleEndian(UInt32(0))
        header.appendLittleEndian(UInt32(body.count))
        header.appendLittleEndian(UInt32(body.count))
        return GfdiMessage(5043, payload: header + body)
    }

    mutating func receive(_ message: GfdiMessage) throws -> (ackData: [UInt8], result: Result?)? {
        let payload = message.payload
        guard payload.count >= 2, payload.littleEndian16(at: 0) == requestID else { return nil }
        guard payload.count > 14 else { throw malformed() }
        let offset = Int(payload.littleEndian32(at: 2))
        let total = Int(payload.littleEndian32(at: 6))
        let length = Int(payload.littleEndian32(at: 10))
        guard offset == bytes.count, length == payload.count - 14, total <= 131_072,
              offset + length <= total, expectedSize == nil || expectedSize == total else { throw malformed() }
        expectedSize = total
        bytes += payload.dropFirst(14)
        let result = bytes.count == total ? try decodeResponse() : nil
        let ackData = length == total ? [] : Array(payload.prefix(6)) + [0, 0]
        return (ackData, result)
    }

    private func decodeResponse() throws -> Result {
        var smart = ProtoReader(bytes: bytes[...])
        while let field = try smart.next() {
            guard field.number == 3, let service = field.data else { continue }
            var serviceReader = ProtoReader(bytes: service)
            while let response = try serviceReader.next() {
                guard let data = response.data else { continue }
                if !deleting, response.number == 2 { return .faces(try Self.faces(data)) }
                if deleting, response.number == 4 {
                    var status = ProtoReader(bytes: data)
                    while let field = try status.next() {
                        guard field.number == 1 else { continue }
                        guard field.numberValue == 1 else {
                            throw ProtocolFailure("The watch refused to remove this face. Switch to a different face on the watch and scan again.")
                        }
                        return .deleted
                    }
                }
            }
        }
        throw malformed()
    }

    private static func faces(_ data: ArraySlice<UInt8>) throws -> [InstalledWatchFace] {
        var inventory = ProtoReader(bytes: data)
        var faces: [InstalledWatchFace] = []
        while let entry = try inventory.next() {
            guard entry.number == 3, let app = entry.data else { continue }
            var appReader = ProtoReader(bytes: app)
            var appID: ArraySlice<UInt8>?
            var name: String?
            var filename: String?
            var type: UInt64?
            while let property = try appReader.next() {
                switch property.number {
                case 1: appID = property.data
                case 2: type = property.numberValue
                case 3: name = property.data.flatMap { String(bytes: $0, encoding: .utf8) }
                case 6: filename = property.data.flatMap { String(bytes: $0, encoding: .utf8) }
                default: break
                }
            }
            if let name, type == 3 { faces.append(InstalledWatchFace(name: name, appID: appID, filename: filename)) }
        }
        return faces
    }
}

private func malformed() -> ProtocolFailure {
    ProtocolFailure("The watch returned an unreadable Connect IQ response.")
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
