import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ImageProcessingError, MAX_OUTPUT_SIDE, processImage } from "./image-processing";
import { isHeic } from "./images";

/** A 64x48 HEIC photo (HEVC, as an iPhone saves them), blue all over. */
const HEIC = Buffer.from(
  "AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABw21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAA5mlwcnAAAADFaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAAAUaXNwZQAAAAAAAABAAAAAMAAAAAlpcm90AAAAABBwaXhpAAAAAAMICAgAAABxaHZjQwEDcAAAALAAAAAAAB7wAPz9+PgAAAsDoAABABdAAQwB//8DcAAAAwCwAAADAAADAB5wJKEAAQAjQgEBA3AAAAMAsAAAAwAAAwAeoBQgQcGMTiHuRZVNwICBgCCiAAEACUQBwGFyyERTZAAAABlpcG1hAAAAAAAAAAEAAQaBAgMFhoQAAAAsaWxvYwAAAABEAAACAAEAAAABAAACQwAAAC8AAgAAAAEAAAH3AAAATAAAAAFtZGF0AAAAAAAAAIsAAAAGRXhpZgAATU0AKgAAAAgAAwEaAAUAAAABAAAAMgEbAAUAAAABAAAAOgEoAAMAAAABAAIAAAAAAAAAAAAZAAAAAQAAABkAAAABAAAAKygBr6L2RoF8//ylx6/2wv//NOj7Da0T1Lsv/h7Zv6EU/p/9Pm4HCZqbVH4=",
  "base64"
);

/** A 200x100 JPEG, red on the left half, with GPS and a camera orientation of 6 (rotate 90 degrees clockwise). */
async function photoWithGps() {
  const left = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ff0000" } }).png().toBuffer();
  return sharp({ create: { width: 200, height: 100, channels: 3, background: "#0000ff" } })
    .composite([{ input: left, left: 0, top: 0 }])
    .withExif({
      IFD0: { Copyright: "secret", Make: "PhoneCo" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "59/1 54/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "10/1 45/1 0/1" },
    })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

function crc32(buf: Buffer) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A tiny PNG file whose header claims gigapixel dimensions: the classic decompression bomb. */
function pngBomb(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const idat = deflateSync(Buffer.alloc(1024));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("processImage", () => {
  it("drops GPS and other metadata and applies the orientation", async () => {
    const input = await photoWithGps();
    const before = await sharp(input).metadata();
    expect(before.exif).toBeDefined();
    expect(before.orientation).toBe(6);

    const { data, mimeType } = await processImage(input);
    expect(mimeType).toBe("image/jpeg");
    const after = await sharp(data).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(after.icc).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    expect(data.includes(Buffer.from("PhoneCo"))).toBe(false);
    expect(data.includes(Buffer.from("Exif"))).toBe(false);
    // Rotated 90 degrees clockwise: 200x100 becomes 100x200, and the red left half is now on top.
    expect([after.width, after.height]).toEqual([100, 200]);
    const px = await sharp(data).raw().toBuffer();
    expect(px[0]).toBeGreaterThan(200); // top pixel red
    expect(px[px.length - 1]).toBeGreaterThan(200); // bottom pixel blue
  });

  it("scales large images down to the longest-side limit and never enlarges", async () => {
    const big = await sharp({ create: { width: 4000, height: 1000, channels: 3, background: "#888888" } }).jpeg().toBuffer();
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#888888" } }).jpeg().toBuffer();
    expect((await sharp((await processImage(big)).data).metadata()).width).toBe(MAX_OUTPUT_SIDE);
    expect((await sharp((await processImage(small)).data).metadata()).width).toBe(300);
  });

  it("keeps small PNGs as PNG and turns WebP into JPEG", async () => {
    const png = await sharp({ create: { width: 50, height: 50, channels: 4, background: "#ffffff" } }).png().toBuffer();
    const webp = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#ffffff" } }).webp().toBuffer();
    expect((await processImage(png)).mimeType).toBe("image/png");
    expect((await processImage(webp)).mimeType).toBe("image/jpeg");
  });

  it("rejects a small file that claims enormous dimensions", async () => {
    const bomb = pngBomb(60_000, 60_000);
    expect(bomb.byteLength).toBeLessThan(1000);
    await expect(processImage(bomb)).rejects.toThrow(/pixel/i);
    await expect(processImage(bomb)).rejects.toBeInstanceOf(ImageProcessingError);
  });

  it("rejects truncated, corrupt and non-image content", async () => {
    const jpeg = await photoWithGps();
    await expect(processImage(jpeg.subarray(0, 300))).rejects.toBeInstanceOf(ImageProcessingError);
    await expect(processImage(Buffer.from("<svg onload=alert(1)>"))).rejects.toBeInstanceOf(ImageProcessingError);
    await expect(processImage(Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0]))).rejects.toBeInstanceOf(ImageProcessingError);
  });
});

describe("HEIC photos", () => {
  it("are recognised by their bytes, not by AVIF's", () => {
    expect(isHeic(HEIC)).toBe(true);
    expect(isHeic(Buffer.from("0000001c667479706176696600000000617669666d696631", "hex"))).toBe(false);
  });

  it("become JPEG, decoded without any platform tool", async () => {
    const out = await processImage(HEIC);
    expect(out.mimeType).toBe("image/jpeg");
    const meta = await sharp(out.data).metadata();
    expect([meta.width, meta.height]).toEqual([64, 48]);
    const { data } = await sharp(out.data).raw().toBuffer({ resolveWithObject: true });
    expect(data[2]).toBeGreaterThan(data[0]);
  });

  it("are refused before decoding when they have too many pixels", async () => {
    await expect(processImage(HEIC, { maxInputPixels: 1000 })).rejects.toBeInstanceOf(ImageProcessingError);
  });
});
