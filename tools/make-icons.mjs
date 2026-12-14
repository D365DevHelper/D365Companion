// node tools/make-icons.mjs  -> icons/icon-{16,32,48,128}.png: accent rounded square, white navigation arrow. No dependencies.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "src", "ui", "tokens.css"), "utf8");
const hex = css.match(/--accent:\s*light-dark\(#([0-9a-f]{6})/i)[1]; // the light value
const accent = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Shapes in a 0..1 square.
const ARROW = [[0.8, 0.2], [0.56, 0.83], [0.46, 0.54], [0.17, 0.44]];
const R = 0.2;
const inSquare = (x, y) => Math.hypot(x - Math.min(Math.max(x, R), 1 - R), y - Math.min(Math.max(y, R), 1 - R)) <= R;
const inArrow = (x, y) => ARROW.reduce((inside, [ax, ay], i) => {
  const [bx, by] = ARROW[(i + 1) % ARROW.length];
  return ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax) ? !inside : inside;
}, false);

// zlib.crc32 needs Node 22.
function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size) {
  const N = 4; // samples per pixel side (anti-aliasing)
  const raw = Buffer.alloc(size * (size * 4 + 1)); // each row starts with filter byte 0
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let square = 0, arrow = 0;
      for (let s = 0; s < N * N; s++) {
        const x = (px + ((s % N) + 0.5) / N) / size, y = (py + (Math.floor(s / N) + 0.5) / N) / size;
        if (!inSquare(x, y)) continue;
        square++;
        if (inArrow(x, y)) arrow++;
      }
      const white = square ? arrow / square : 0;
      const rgba = [...accent.map((c) => Math.round(c + (255 - c) * white)), Math.round((255 * square) / (N * N))];
      raw.set(rgba, py * (size * 4 + 1) + 1 + px * 4);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6], 8); // 8 bit RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

mkdirSync(join(root, "icons"), { recursive: true });
for (const size of [16, 32, 48, 128]) writeFileSync(join(root, "icons", `icon-${size}.png`), png(size));
