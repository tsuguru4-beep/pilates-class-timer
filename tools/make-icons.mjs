// アイコンPNGを作るスクリプト（外部ライブラリなし）。 node tools/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const outDir = fileURLToPath(new URL('../icons/', import.meta.url));
mkdirSync(outDir, { recursive: true });

const BG = [0x2a, 0x1a, 0x2f];
const RING_BG = [0x4a, 0x30, 0x53];
const APRICOT = [0xf6, 0xad, 0x72];
const INK = [0xf6, 0xed, 0xe6];

// 0..1 の座標で色を返す（中心に時計の輪、7割まで進んだアプリコットの弧、針）
function shade(x, y) {
  const dx = x - 0.5, dy = y - 0.5;
  const r = Math.hypot(dx, dy);
  const ang = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI); // 12時から時計回り
  if (r > 0.255 && r < 0.335) return ang < 2 * Math.PI * 0.7 ? APRICOT : RING_BG;
  // 針（12時→約250度方向）
  const a = 2 * Math.PI * 0.7;
  const hx = Math.sin(a), hy = -Math.cos(a);
  const t = dx * hx + dy * hy;
  const perp = Math.abs(dx * hy - dy * hx);
  if (t > -0.02 && t < 0.2 && perp < 0.022) return INK;
  if (r < 0.04) return INK;
  return BG;
}

function png(size) {
  const SS = 4;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r / SS / SS; raw[o + 1] = g / SS / SS; raw[o + 2] = b / SS / SS; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(outDir + name, png(size));
  console.log('wrote', name);
}
