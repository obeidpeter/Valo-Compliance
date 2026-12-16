import { crc32, deflateSync } from "node:zlib";
import { validLogoPixels } from "@workspace/valo-core/sales";

function uint(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(tag: string, data: Buffer) {
  const contents = Buffer.concat([Buffer.from(tag, "ascii"), data]);
  return Buffer.concat([uint(data.length), contents, uint(crc32(contents))]);
}
/** Fixed RGB only. No source files, EXIF, compressed input or external image references. */
export function logoPng(pixels: string) {
  if (!pixels || !validLogoPixels(pixels)) throw Error("INVALID_LOGO_PIXELS");
  const rgb = Buffer.from(pixels, "base64");
  const size = 72;
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) rgb.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", Buffer.concat([uint(size), uint(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
