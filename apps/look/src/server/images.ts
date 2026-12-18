/// A picture file given in the terminal (`heyclicky ask --image`): its
/// kind and size in pixels, read from its own header, with no image
/// library. JPEG and PNG are read; the page turns anything else it can
/// open into a JPEG itself.

export interface ImageInfo {
  mime: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  width: number;
  height: number;
}

export function imageInfo(b: Uint8Array): ImageInfo | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length > 24 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
    return { mime: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 10 && buf.toString("ascii", 0, 4) === "GIF8") {
    return { mime: "image/gif", width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", width: 0, height: 0 };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    // The frame header (SOF0 to SOF15, not DHT, JPG or DAC) holds the size.
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: "image/jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return { mime: "image/jpeg", width: 0, height: 0 };
  }
  return null;
}
