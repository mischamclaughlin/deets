import Foundation

struct ProtocolFailure: LocalizedError {
    let description: String
    init(_ description: String) { self.description = description }
    var errorDescription: String? { description }
}

extension Array where Element == UInt8 {
    func littleEndian16(at index: Int) -> UInt16 {
        UInt16(self[index]) | UInt16(self[index + 1]) << 8
    }

    func littleEndian32(at index: Int) -> UInt32 {
        UInt32(littleEndian16(at: index)) | UInt32(littleEndian16(at: index + 2)) << 16
    }

    mutating func appendLittleEndian(_ value: UInt16) {
        append(UInt8(truncatingIfNeeded: value))
        append(UInt8(value >> 8))
    }

    mutating func appendLittleEndian(_ value: UInt32) {
        appendLittleEndian(UInt16(truncatingIfNeeded: value))
        appendLittleEndian(UInt16(value >> 16))
    }
}

struct GfdiMessage: Equatable {
    let kind: UInt16
    let sequence: UInt8?
    let payload: [UInt8]

    init(_ kind: UInt16, sequence: UInt8? = nil, payload: [UInt8] = []) {
        self.kind = kind
        self.sequence = sequence
        self.payload = payload
    }

    init(decoding bytes: [UInt8]) throws {
        guard bytes.count >= 6, bytes.littleEndian16(at: 0) == bytes.count else {
            throw ProtocolFailure("The watch sent an invalid Garmin message length.")
        }
        guard Self.crc(bytes.dropLast(2)) == bytes.littleEndian16(at: bytes.count - 2) else {
            throw ProtocolFailure("The watch sent a Garmin message with an invalid checksum.")
        }
        let sequenced = bytes[3] & 0x80 != 0
        kind = sequenced ? 5000 + UInt16(bytes[2]) : bytes.littleEndian16(at: 2)
        sequence = sequenced ? bytes[3] & 31 : nil
        payload = Array(bytes[4..<bytes.count - 2])
    }

    func encode() -> [UInt8] {
        var bytes: [UInt8] = []
        bytes.appendLittleEndian(UInt16(payload.count + 6))
        if let sequence {
            bytes.append(UInt8(kind - 5000))
            bytes.append(0x80 | sequence)
        } else {
            bytes.appendLittleEndian(kind)
        }
        bytes += payload
        bytes.appendLittleEndian(Self.crc(bytes))
        return bytes
    }

    static func crc(_ bytes: some Sequence<UInt8>, seed: UInt16 = 0) -> UInt16 {
        var result = seed
        for byte in bytes {
            result ^= UInt16(byte)
            for _ in 0..<8 {
                let feedback: UInt16 = result & 1 == 0 ? 0 : 0xa001
                result = (result >> 1) ^ feedback
            }
        }
        return result
    }
}

// GFDI uses zero-delimited COBS. A frame can span several Bluetooth notifications.
struct GfdiFraming {
    private var pending: [UInt8] = []
    private var started = false

    mutating func receive(_ bytes: some Sequence<UInt8>) throws -> [GfdiMessage] {
        var messages: [GfdiMessage] = []
        for byte in bytes {
            if byte != 0 {
                guard started else { continue }
                guard pending.count < 66_000 else {
                    throw ProtocolFailure("The watch sent an oversized Garmin message.")
                }
                pending.append(byte)
            } else if !pending.isEmpty {
                let frame = pending
                pending.removeAll(keepingCapacity: true)
                messages.append(try GfdiMessage(decoding: Self.decode(frame)))
                started = false
            } else {
                started = true
            }
        }
        return messages
    }

    static func frame(_ message: GfdiMessage) -> [UInt8] {
        var encoded: [UInt8] = [0, 0]
        var position = 1
        var size: UInt8 = 1
        for byte in message.encode() {
            if byte == 0 {
                encoded[position] = size
                position = encoded.count
                encoded.append(0)
                size = 1
            } else {
                encoded.append(byte)
                size += 1
                if size == 255 {
                    encoded[position] = size
                    position = encoded.count
                    encoded.append(0)
                    size = 1
                }
            }
        }
        encoded[position] = size
        encoded.append(0)
        return encoded
    }

    private static func decode(_ bytes: [UInt8]) throws -> [UInt8] {
        var decoded: [UInt8] = []
        var index = 0
        while index < bytes.count {
            let count = Int(bytes[index])
            let end = index + count
            guard count > 0, end <= bytes.count else {
                throw ProtocolFailure("The watch sent an invalid Garmin frame.")
            }
            decoded += bytes[index + 1..<end]
            if count < 255 && end < bytes.count { decoded.append(0) }
            index = end
        }
        return decoded
    }
}
