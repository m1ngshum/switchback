import {crc32, deflateSync} from "node:zlib";

function word(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

export function chunk(name, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([word(data.length), body, word(crc32(body))]);
}

export function png({width = 1, height = 1, color = 6, interlace = 0,
                     raw = Buffer.alloc(5), compressed = deflateSync(raw), extra = Buffer.alloc(0)} = {}) {
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([word(width), word(height), Buffer.from([8, color, 0, 0, interlace])])),
    extra, chunk("IDAT", compressed), chunk("IEND")
  ]);
}
