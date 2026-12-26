import assert from "node:assert/strict";
import test from "node:test";
import {deflateSync} from "node:zlib";
import {chunk, png} from "./png.mjs";
import {validateImage} from "../dist/image-validation.js";

const validate = bytes => validateImage("image/png", bytes);

test("returns an independent snapshot of RGB and RGBA PNGs", async () => {
  for (const bytes of [png(), png({color: 2, height: 2, raw: Buffer.from([0,1,2,3,4,5,6,7])})]) {
    const expected = Uint8Array.from(bytes);
    const result = validate(bytes);
    bytes.fill(0);
    assert.deepEqual(await result, expected);
  }
});

test("requires the PNG media type, bytes and exact framing", async () => {
  for (const type of [null, "", "image/jpeg", "image/pngx", "image/svg+xml"]) {
    assert.equal(await validateImage(type, png()), null);
  }
  const bytes = png();
  for (let i = 0; i < bytes.length; i++) assert.equal(await validate(bytes.subarray(0, i)), null);
  for (const i of [0, 8, 29, 33, bytes.length - 13, bytes.length - 1]) {
    const bad = Buffer.from(bytes);
    bad[i] ^= 255;
    assert.equal(await validate(bad), null);
  }
  for (const bad of [null, [], Buffer.from("<svg/>"), Buffer.concat([bytes, bytes]),
                     png({extra: chunk("tEXt", Buffer.from("key\0value"))})]) {
    assert.equal(await validate(bad), null);
  }
});

test("rejects unsupported headers and invalid scanlines even with correct chunk CRCs", async () => {
  for (const options of [{color: 3}, {interlace: 1}, {width: 0}, {height: 0},
                         {raw: Buffer.alloc(4)}, {raw: Buffer.alloc(6)}, {raw: Buffer.alloc(1024 * 1024)},
                         {raw: Buffer.from([5,0,0,0,0])}, {compressed: deflateSync(Buffer.alloc(5)).subarray(0,-1)}]) {
    assert.equal(await validate(png(options)), null);
  }
});

test("bounds encoded and expanded sizes", async () => {
  assert.ok(await validate(png({width: 1024, height: 1024, raw: Buffer.alloc(4097 * 1024)})));
  assert.equal(await validate(png({width: 1025, raw: Buffer.alloc(4101)})), null);
  assert.equal(await validate(png({height: 1025, raw: Buffer.alloc(5125)})), null);
  const large = png({width: 1024, height: 20, compressed: deflateSync(Buffer.alloc(4097 * 20), {level: 0})});
  assert.ok(large.length > 80 * 1024);
  assert.equal(await validate(large), null);
});

test("checks later row filters and rejects trailing compressed data", async () => {
  const raw = Buffer.alloc(4097 * 10);
  raw[4097 * 9] = 5;
  assert.equal(await validate(png({width: 1024, height: 10, raw})), null);
  const compressed = Buffer.concat([deflateSync(Buffer.alloc(5)), Buffer.of(0)]);
  assert.equal(await validate(png({compressed})), null);
});
