#!/usr/bin/env node
// Crop a PNG region and write it back as PNG (zero deps, 8-bit RGB/RGBA input).
// Usage: node png-crop.mjs in.png out.png x y w h [scale]
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';

const [inFile, outFile, xs, ys, ws, hs, ss] = process.argv.slice(2);
const x0 = +xs, y0 = +ys, cw = +ws, ch = +hs, scale = +(ss || 1);
const buf = readFileSync(inFile);
let pos = 8, w = 0, h = 0, colorType = 0;
const idat = [];
while (pos < buf.length) {
  const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8);
  const data = buf.subarray(pos + 8, pos + 8 + len);
  if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); colorType = data[9]; }
  if (type === 'IDAT') idat.push(data);
  pos += 12 + len;
}
const chn = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
const raw = inflateSync(Buffer.concat(idat));
const stride = w * chn;
const px = Buffer.alloc(h * stride);
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
for (let y = 0; y < h; y++) {
  const f = raw[y * (stride + 1)];
  const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
  for (let x = 0; x < stride; x++) {
    const a = x >= chn ? px[y * stride + x - chn] : 0;
    const b = y > 0 ? px[(y - 1) * stride + x] : 0;
    const c = x >= chn && y > 0 ? px[(y - 1) * stride + x - chn] : 0;
    let v = row[x];
    if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) v += paeth(a, b, c);
    px[y * stride + x] = v & 255;
  }
}
const ow = Math.min(cw, w - x0), oh = Math.min(ch, h - y0);
const outW = ow * scale, outH = oh * scale;
const outStride = outW * 3 + 1;
const out = Buffer.alloc(outH * outStride);
for (let y = 0; y < outH; y++) {
  out[y * outStride] = 0;
  for (let x = 0; x < outW; x++) {
    const sx = x0 + Math.floor(x / scale), sy = y0 + Math.floor(y / scale);
    const si = sy * stride + sx * chn, di = y * outStride + 1 + x * 3;
    out[di] = px[si]; out[di + 1] = px[si + 1]; out[di + 2] = px[si + 2];
  }
}
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type, 'ascii'); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, cr]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(outW, 0); ihdr.writeUInt32BE(outH, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(outFile, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(out)), chunk('IEND', Buffer.alloc(0))]));
console.log(`${outFile}  ${outW}x${outH} from [${x0},${y0} ${ow}x${oh}]`);
