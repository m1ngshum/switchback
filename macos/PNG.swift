import Foundation
import zlib

// Mirror the worker's restricted PNG format before writing any bytes to disk.
struct PNG {
    let data: Data

    init(base64: String) throws {
        guard base64.utf8.count <= 109228, let data = Data(base64Encoded: base64),
              (58...81920).contains(data.count), data.base64EncodedString() == base64,
              data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10])
        else { throw InvalidRequest.invalid }

        func word(_ offset: Int) -> UInt32 {
            data[offset..<(offset + 4)].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        }
        // Offsets are fixed or derived from the bounded frame, never a chunk length.
        func chunk(_ offset: Int, _ name: String, _ length: Int) -> Bool {
            let end = offset + 8 + length
            guard word(offset) == length, data[(offset + 4)..<(offset + 8)].elementsEqual(name.utf8)
            else { return false }
            return data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                crc32(0, bytes.bindMemory(to: UInt8.self).baseAddress! + offset + 4, UInt32(length + 4)) == word(end)
            }
        }
        let compressed = data.count - 57
        let width = Int(word(16)), height = Int(word(20))
        guard chunk(8, "IHDR", 13), chunk(33, "IDAT", compressed), chunk(data.count - 12, "IEND", 0),
              (1...1024).contains(width), (1...1024).contains(height), data[24] == 8,
              data[25] == 2 || data[25] == 6, data[26...28].allSatisfy({ $0 == 0 })
        else { throw InvalidRequest.invalid }

        let row = 1 + width * (data[25] == 2 ? 3 : 4)
        var decoded = [UInt8](repeating: 0, count: height * row)
        var size = UInt(decoded.count), consumed = UInt(compressed)
        let status = data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            uncompress2(&decoded, &size, bytes.bindMemory(to: UInt8.self).baseAddress! + 41, &consumed)
        }
        guard status == Z_OK, size == decoded.count, consumed == compressed,
              stride(from: 0, to: decoded.count, by: row).allSatisfy({ decoded[$0] <= 4 })
        else { throw InvalidRequest.invalid }
        self.data = data
    }
}
