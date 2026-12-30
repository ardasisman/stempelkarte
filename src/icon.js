import { crc32, deflateSync } from 'node:zlib';
// Erzeugt das Symbol für den Startbildschirm als PNG: Ladenfarbe mit Stempelring
const cache = new Map();
export function icon(size, bg, fg) {
  const key = size + bg + fg;
  if (cache.has(key)) return cache.get(key);
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), B = rgb(bg), F = rgb(fg);
  const raw = Buffer.alloc((size * 3 + 1) * size), m = size / 2, cl = v => Math.max(0, Math.min(1, v));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x + .5 - m, y + .5 - m), r = size * .3;
    const a = Math.max(cl(r * .68 - d + .5), cl(size * .025 - Math.abs(d - r) + .5));
    for (let i = 0; i < 3; i++) raw[y * (size * 3 + 1) + 1 + x * 3 + i] = B[i] + (F[i] - B[i]) * a;
  }
  const chunk = (type, data) => {
    const t = Buffer.concat([Buffer.from(type), data]), o = Buffer.alloc(t.length + 8);
    o.writeUInt32BE(data.length); t.copy(o, 4); o.writeUInt32BE(crc32(t), t.length + 4);
    return o;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  if (cache.size > 200) cache.clear();
  cache.set(key, png);
  return png;
}
