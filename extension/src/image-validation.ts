// 80 KiB expands to 109228 base64 characters, leaving room in a 128 KiB frame.
export const maxImageBytes = 80 * 1024;

// PNG CRC-32 covers the chunk name and data, excluding the length.
function validChunk(view: DataView, start: number, name: number, length: number) {
  if (view.getUint32(start) !== length || view.getUint32(start + 4) !== name) return false;
  let crc = 0xffffffff;
  const end = start + 8 + length;
  for (let i = start + 4; i < end; i++) {
    crc ^= view.getUint8(i);
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return view.getUint32(end) === (~crc >>> 0);
}

// Caller supplies the parsed MIME essence. Only share the returned snapshot.
// Accept exactly IHDR, one IDAT and IEND. No metadata, animation or palettes.
export async function validateImage(type: unknown, input: unknown): Promise<Uint8Array | null> {
  if (type !== "image/png" || !(input instanceof Uint8Array) ||
      input.byteLength <= 57 || input.byteLength > maxImageBytes) return null;

  const bytes = new Uint8Array(input);
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 16; // IDAT CRC followed by the 12-byte IEND chunk.
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      !validChunk(view, 8, 0x49484452, 13) || // IHDR
      !validChunk(view, 33, 0x49444154, end - 41) || // IDAT
      !validChunk(view, end + 4, 0x49454e44, 0)) return null; // IEND

  // Non-interlaced 8-bit RGB or RGBA, at most 4 MiB of pixel samples.
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const color = bytes[25];
  if (!width || width > 1024 || !height || height > 1024 ||
      bytes[24] !== 8 || (color !== 2 && color !== 6) ||
      bytes[26] || bytes[27] || bytes[28]) return null;

  const stride = 1 + width * (color === 2 ? 3 : 4);
  const expected = height * stride;
  let count = 0;
  let offset = 41;
  try {
    // Feed small blocks so an oversized expansion can be stopped early.
    const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        if (offset === end) return controller.close();
        const next = Math.min(offset + 1024, end);
        controller.enqueue(bytes.subarray(offset, next));
        offset = next;
      }
    });
    const reader = compressed.pipeThrough(new DecompressionStream("deflate")).getReader();
    while (true) {
      const {done, value} = await reader.read();
      if (done) return count === expected ? bytes : null;
      if (count + value.length > expected) break;
      // Each row starts with one filter byte, even across stream boundaries.
      for (let i = (stride - count % stride) % stride; i < value.length; i += stride) {
        if (value[i] > 4) {
          await reader.cancel();
          return null;
        }
      }
      count += value.length;
    }
    await reader.cancel();
  } catch {
    // Invalid zlib stream or unavailable decompressor.
  }
  return null;
}
