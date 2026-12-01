import Foundation

func check(_ condition: Bool, _ description: String) {
    guard condition else {
        FileHandle.standardError.write(Data((description + "\n").utf8))
        exit(1)
    }
}

func expectRejection(_ work: () throws -> Void, _ description: String) {
    do {
        try work()
        check(false, description)
    } catch is ProtocolFailure {
        return
    } catch {
        check(false, "Unexpected error: \(error)")
    }
}

func ack(_ kind: UInt16, data: [UInt8] = []) -> GfdiMessage {
    var payload: [UInt8] = []
    payload.appendLittleEndian(kind)
    return GfdiMessage(5000, payload: payload + [0] + data)
}

func offset(_ bytes: Int) -> [UInt8] {
    var payload: [UInt8] = [0]
    payload.appendLittleEndian(UInt32(bytes))
    return payload
}

// The published Garmin protocol supplies this complete sequenced GFDI frame.
let fixture: [UInt8] = [0x09, 0, 0x08, 0x98, 0x28, 0x01, 0x10, 0xd7, 0xf5]
let decoded = try GfdiMessage(decoding: fixture)
check(decoded.kind == 5008 && decoded.sequence == 24 && decoded.encode() == fixture, "GFDI fixture did not round-trip")

let long = GfdiMessage(5004, payload: Array(repeating: 1, count: 254) + [0, 2, 0])
let encoded = GfdiFraming.frame(long)
check(encoded.first == 0 && encoded.last == 0, "COBS is missing Garmin frame delimiters")
var framing = GfdiFraming()
let partial = try framing.receive(encoded.prefix(100))
check(partial.isEmpty, "A truncated COBS fragment generated a message")
let combined = try framing.receive(encoded.dropFirst(100) + GfdiFraming.frame(decoded))
check(combined == [long, decoded], "Fragmented COBS messages did not round-trip")

let program = Data((0..<140).map { UInt8($0) })
var upload = try PrgUpload(program: program, packetSize: 64)
let createFile = upload.start()
check(createFile.kind == 5005 && createFile.payload.littleEndian32(at: 0) == program.count &&
      Array(createFile.payload[4..<6]) == [255, 17], "The PRG did not request the correct file kind")
let createAck = ack(5005, data: [0, 27, 0, 255, 17, 0, 0])
let uploadRequest = try upload.receive(createAck)
check(uploadRequest?.kind == 5003 && uploadRequest?.payload.littleEndian16(at: 0) == 27, "The wrong upload slot was requested")
let uploadAck = ack(5003, data: [0, 0, 0, 0, 0, 140, 0, 0, 0, 0, 0])
var next = try upload.receive(uploadAck)
var reconstruction = Data()
while let chunk = next, chunk.kind == 5004 {
    check(chunk.payload.littleEndian32(at: 3) == reconstruction.count, "The next chunk used the wrong offset")
    reconstruction.append(contentsOf: chunk.payload.dropFirst(7))
    check(GfdiMessage.crc(reconstruction) == chunk.payload.littleEndian16(at: 1), "Chunk CRC did not cover the entire prefix")
    next = try upload.receive(ack(5004, data: offset(reconstruction.count)))
}
check(reconstruction == program && upload.transferred && !upload.finished && next?.kind == 5030,
      "All bytes must be acknowledged before communicating sync completion")
_ = try upload.receive(ack(5030))
check(upload.finished, "The final sync acknowledgement was not recorded")

var rejected = try PrgUpload(program: program, packetSize: 64)
expectRejection({ _ = try rejected.receive(ack(5005, data: [3])) }, "Unsupported PRG was accepted")
_ = try rejected.receive(createAck)
_ = try rejected.receive(uploadAck)
expectRejection({ _ = try rejected.receive(ack(5004, data: offset(program.count))) }, "An oversized acknowledged offset marked an incomplete upload as complete")
check(!rejected.transferred, "An interrupted send reported all bytes transferred")

print("Garmin framing and PRG upload checks passed")

// Exercise the session handshake with the same packets handed to Core Bluetooth.
let client: [UInt8] = [1, 1, 1, 1, 1, 1, 1, 1]
let channel: UInt8 = 7
for productId: UInt16 in [4313, 4433] {
    var writes: [[UInt8]] = []
    let link = GarminLink(client: 0x0101010101010101, pair: true, products: [productId]) { writes.append($0) }
    var identity: WatchIdentity?
    link.onReady = { identity = $0 }
    link.open()
    check(writes == [[0, 5] + client + [0, 0, 0]], "The host did not reset its own session")
    try link.receive([0, 6] + client, fragmentSize: 64)
    check(writes.last == [0, 0] + client + [1, 0, 0], "The host did not request plain GFDI")
    try link.receive([0, 1] + client + [1, 0, 0, channel, 0], fragmentSize: 64)
    var product: [UInt8] = []
    product.appendLittleEndian(UInt16(150))
    product.appendLittleEndian(productId)
    product.appendLittleEndian(UInt32(35124))
    product.appendLittleEndian(UInt16(2316))
    product.appendLittleEndian(UInt16(375))
    try link.receive([channel] + GfdiFraming.frame(GfdiMessage(5024, payload: product)), fragmentSize: 64)
    try link.receive([channel] + GfdiFraming.frame(GfdiMessage(5050, payload: [0])), fragmentSize: 64)
    check(writes.contains([channel] + GfdiFraming.frame(GfdiMessage(5050, payload: [1, 8]))),
          "The host did not advertise the SYNC capability before transfer")
    check(identity == nil, "The host signalled readiness before the watch acknowledged file capabilities")
    try link.receive([channel] + GfdiFraming.frame(ack(5031, data: [0])), fragmentSize: 64)
    check(identity == WatchIdentity(product: productId, unit: 35124, firmware: "23.16"), "The watch identity changed during the handshake")

    let wrongWatch = GarminLink(client: 0x0101010101010101, pair: true, products: [4312]) { _ in }
    try wrongWatch.receive([0, 1] + client + [1, 0, 0, channel, 0], fragmentSize: 64)
    expectRejection({
        try wrongWatch.receive([channel] + GfdiFraming.frame(GfdiMessage(5024, payload: product)), fragmentSize: 64)
    }, "A different target watch accepted the product identity")
}

print("Garmin session and watch identity checks passed")

func protobufChunk(_ bytes: ArraySlice<UInt8>, offset: Int, total: Int, requestID: UInt16 = 1) -> GfdiMessage {
    var payload: [UInt8] = []
    payload.appendLittleEndian(requestID)
    payload.appendLittleEndian(UInt32(offset))
    payload.appendLittleEndian(UInt32(total))
    payload.appendLittleEndian(UInt32(bytes.count))
    return GfdiMessage(5044, payload: payload + bytes)
}

var inventory = WatchFaceInventory()
check(inventory.request.kind == 5043 &&
      inventory.request.payload.suffix(6) == [0x1a, 4, 0x0a, 2, 0x08, 3], "Incorrect watch-face inventory request")
// Smart > installed apps service > response > one watch face named Deets.
let list: [UInt8] = [0x1a, 19, 0x12, 17, 0x08, 25, 0x10, 3, 0x1a, 11,
                     0x10, 3, 0x1a, 5, 68, 101, 101, 116, 115, 0x20, 0]
let firstChunk = try inventory.receive(protobufChunk(list.prefix(10), offset: 0, total: list.count))
check(firstChunk?.result == nil && firstChunk?.ackData == [1, 0, 0, 0, 0, 0, 0, 0], "A partial inventory was treated as complete")
let secondChunk = try inventory.receive(protobufChunk(list.dropFirst(10), offset: 10, total: list.count))
guard case let .faces(faces)? = secondChunk?.result else { fatalError("No parsed inventory response") }
check(faces.map(\.name) == ["Deets"] && !faces[0].removable && secondChunk?.ackData == [1, 0, 10, 0, 0, 0, 0, 0], "A chunked inventory did not preserve the watch-face name")

var incompleteInventory = WatchFaceInventory()
expectRejection({
    _ = try incompleteInventory.receive(protobufChunk(list.dropFirst(10), offset: 10, total: list.count))
}, "A response with missing inventory data was accepted")

print("Connect IQ watch-face inventory checks passed")

let appID: [UInt8] = Array(1...16)
let fileFace: [UInt8] = [0x0a, 16] + appID + [0x10, 3, 0x1a, 1, 65, 0x20, 0, 0x32, 1, 70]
let body: [UInt8] = [0x1a, 32, 0x12, 30, 0x1a, 28] + fileFace
var removableInventory = WatchFaceInventory()
let fileReply = try removableInventory.receive(protobufChunk(body[...], offset: 0, total: body.count))
guard case let .faces(fileFaces)? = fileReply?.result else { fatalError("No file-backed face returned") }
check(fileFaces.count == 1 && fileFaces[0].id == "0102030405060708090a0b0c0d0e0f10" && fileFaces[0].removable,
      "The watch's original ID was not preserved for removal")

var removal = WatchFaceInventory(requestID: 2, deleteID: appID)
let deleteRequest: [UInt8] = [0x1a, 22, 0x1a, 20, 0x0a, 16] + appID + [0x10, 3]
check(removal.request.payload.dropFirst(14).elementsEqual(deleteRequest), "Incorrect DeleteAppRequest")
let deleted: [UInt8] = [0x1a, 4, 0x22, 2, 0x08, 1]
let stale = try removal.receive(protobufChunk(deleted[...], offset: 0, total: deleted.count))
check(stale == nil, "A response for a different request confirmed removal")
let deleteReply = try removal.receive(protobufChunk(deleted[...], offset: 0, total: deleted.count, requestID: 2))
guard case .deleted? = deleteReply?.result else { fatalError("Removal acknowledgement was lost") }

var failedRemoval = WatchFaceInventory(requestID: 2, deleteID: appID)
let refused: [UInt8] = [0x1a, 4, 0x22, 2, 0x08, 2]
expectRejection({
    _ = try failedRemoval.receive(protobufChunk(refused[...], offset: 0, total: refused.count, requestID: 2))
}, "The watch's removal refusal was treated as success")

print("Connect IQ watch-face removal checks passed")
