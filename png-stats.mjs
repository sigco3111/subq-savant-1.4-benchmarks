#!/usr/bin/env node
// Minimal PNG decoder + content stats (zero deps). Usage: node png-stats.mjs file.png
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const file = process.argv[2];
const buf = readFileSync(file);
let pos = 8, w = 0, h = 0, bitDepth = 0, colorType = 0;
const idat = [];
while (pos < buf.length) {
  const len = buf.readUInt32BE(pos); const type = buf.toString('ascii', pos + 4, pos + 8);
  const data = buf.subarray(pos + 8, pos + 8 + len);
  if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
  if (type === 'IDAT') idat.push(data);
  pos += 12 + len;
}
if (bitDepth !== 8) throw new Error('unsupported bit depth ' + bitDepth);
const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
const raw = inflateSync(Buffer.concat(idat));
const stride = w * channels;
const px = Buffer.alloc(h * stride);
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
for (let y = 0; y < h; y++) {
  const f = raw[y * (stride + 1)];
  const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
  for (let x = 0; x < stride; x++) {
    const a = x >= channels ? px[y * stride + x - channels] : 0;
    const b = y > 0 ? px[(y - 1) * stride + x] : 0;
    const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels] : 0;
    let v = row[x];
    if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) v += paeth(a, b, c);
    px[y * stride + x] = v & 255;
  }
}
const get = (x, y, ch) => px[y * stride + x * channels + ch];
const bg = [get(2, 2, 0), get(2, 2, 1), get(2, 2, 2)];
let minX = w, minY = h, maxX = -1, maxY = -1, count = 0;
const colors = new Map();
for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
  const r = get(x, y, 0), g = get(x, y, 1), b = get(x, y, 2);
  if (Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) > 24) {
    count++;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    colors.set(key, (colors.get(key) || 0) + 1);
  }
}
const top = [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  .map(([k, n]) => `#${(((k >> 8) & 15) * 17).toString(16).padStart(2, '0')}${(((k >> 4) & 15) * 17).toString(16).padStart(2, '0')}${((k & 15) * 17).toString(16).padStart(2, '0')}:${n}`);
console.log(`${file}  ${w}x${h}  bg=rgb(${bg.join(',')})  content=${(100 * count / ((w / 2) * (h / 2))).toFixed(1)}%  bbox=[${minX},${minY} .. ${maxX},${maxY}]`);
console.log('  top colors:', top.join(' '));
