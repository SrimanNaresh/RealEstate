// Generates PWA PNG icons without native deps (tiny PNG encoder + polygon rasteriser).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, px) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const inPoly = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };

function draw(size, { maskable = false } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const s = maskable ? 0.62 : 0.8; const off = (1 - s) / 2;
  const P = pts => pts.map(([x, y]) => [(off + x * s) * size, (off + y * s) * size]);
  const house = P([[0.5, 0.12], [0.9, 0.46], [0.8, 0.46], [0.8, 0.86], [0.2, 0.86], [0.2, 0.46], [0.1, 0.46]]);
  const door = P([[0.42, 0.6], [0.58, 0.6], [0.58, 0.86], [0.42, 0.86]]);
  const plotA = P([[0.27, 0.52], [0.38, 0.52], [0.38, 0.63], [0.27, 0.63]]);
  const plotB = P([[0.62, 0.52], [0.73, 0.52], [0.73, 0.63], [0.62, 0.63]]);
  const r = size * 0.2;
  const SS = 3; // supersampling
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const fx = x + (sx + 0.5) / SS, fy = y + (sy + 0.5) / SS;
      let bg = true;
      if (!maskable) { // rounded square
        const cx = Math.min(Math.max(fx, r), size - r), cy = Math.min(Math.max(fy, r), size - r);
        bg = (fx - cx) ** 2 + (fy - cy) ** 2 <= r * r;
      }
      let c = bg ? [31, 78, 121, 255] : [0, 0, 0, 0];
      if (inPoly(fx, fy, house)) c = [255, 255, 255, 255];
      if (inPoly(fx, fy, door)) c = [31, 78, 121, 255];
      if (inPoly(fx, fy, plotA) || inPoly(fx, fy, plotB)) c = [46, 160, 67, 255];
      acc = acc.map((v, i) => v + c[i]);
    }
    acc = acc.map(v => Math.round(v / (SS * SS)));
    px.set(acc, (y * size + x) * 4);
  }
  return png(size, px);
}
fs.writeFileSync(path.join(out, 'icon-192.png'), draw(192));
fs.writeFileSync(path.join(out, 'icon-512.png'), draw(512));
fs.writeFileSync(path.join(out, 'icon-512-maskable.png'), draw(512, { maskable: true }));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), draw(180, { maskable: true }));
fs.writeFileSync(path.join(out, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#1f4e79"/>
<polygon points="50,19.6 82,46.8 74,46.8 74,78.8 26,78.8 26,46.8 18,46.8" fill="#fff"/><rect x="43.6" y="58" width="12.8" height="20.8" fill="#1f4e79"/>
<rect x="31.6" y="51.6" width="8.8" height="8.8" fill="#2ea043"/><rect x="59.6" y="51.6" width="8.8" height="8.8" fill="#2ea043"/></svg>`);
console.log('icons written to', out);
