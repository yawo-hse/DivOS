// Программный растеризатор ховер-кадров (#224): z-буфер, ортокамера,
// flat-shading, PNG без внешних зависимостей. Используется tools/hover-shots.mjs
// (витрина окна перехода) и tools/hover-bug-gallery.mjs (галерея известных
// багов). Векторы — THREE.Vector3 (любой класс с dot/cross/clone).
import zlib from 'node:zlib';
import fs from 'node:fs';

export const W = 520, H = 400;

export const render = (tris, cam, look, halfW) => {
  const V = cam.constructor; // класс вектора (THREE.Vector3)
  const img = new Uint8Array(W * H * 3);
  const zbuf = new Float32Array(W * H).fill(1e9);
  const dir = look.clone().sub(cam).normalize();
  const right = dir.clone().cross(new V(0, 1, 0)).normalize();
  const up = right.clone().cross(dir).normalize();
  const s = (W / 2) / halfW;
  const cx = W / 2, cy = H / 2;
  const L = new V(-0.45, 0.85, 0.5).normalize();
  const proj = (p) => {
    const v = p.clone().sub(cam);
    return { x: cx + v.dot(right) * s, y: cy - v.dot(up) * s, z: v.dot(dir) };
  };
  const put = (px, py, z, r, g, bl) => {
    const xi = Math.round(px), yi = Math.round(py);
    if (xi < 0 || xi >= W || yi < 0 || yi >= H) return;
    const o = yi * W + xi;
    if (z < zbuf[o]) { zbuf[o] = z; img[o * 3] = r; img[o * 3 + 1] = g; img[o * 3 + 2] = bl; }
  };
  for (const tr of tris) {
    const [p0, p1, p2] = tr.v.map(proj);
    const area = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
    // Backface-кулл только для сцены: маркер-ленты двусторонние (шейдер
    // DoubleSide), ориентация их проекции меняется от точки к точке.
    if (area >= 0 && tr.kind === 'scene') continue;
    let r = tr.color[0], g = tr.color[1], bl = tr.color[2];
    if (tr.kind === 'scene') {
      const sh = 0.42 + 0.58 * Math.max(0, tr.n.dot(L));
      r = Math.min(255, r * sh); g = Math.min(255, g * sh); bl = Math.min(255, bl * sh);
    }
    const minX = Math.max(0, Math.floor(Math.min(p0.x, p1.x, p2.x)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(p0.x, p1.x, p2.x)));
    const minY = Math.max(0, Math.floor(Math.min(p0.y, p1.y, p2.y)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(p0.y, p1.y, p2.y)));
    const d = (p1.y - p2.y) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.y - p2.y);
    if (Math.abs(d) < 1e-9) continue;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const l0 = ((p1.y - p2.y) * (x - p2.x) + (p2.x - p1.x) * (y - p2.y)) / d;
        const l1 = ((p2.y - p0.y) * (x - p2.x) + (p0.x - p2.x) * (y - p2.y)) / d;
        const l2 = 1 - l0 - l1;
        if (l0 < -0.001 || l1 < -0.001 || l2 < -0.001) continue;
        const z = l0 * p0.z + l1 * p1.z + l2 * p2.z;
        if (tr.rad) {
          // Радиус переносится на фрагмент шейдером (vR = aRadius, SDF-полоса
          // 0.35..0.43 + AA) — растеризатор эмулирует по барицентрикам.
          const rr = l0 * tr.rad[0] + l1 * tr.rad[1] + l2 * tr.rad[2];
          if (rr < 0.34 || rr > 0.44) continue;
        }
        const bias = tr.kind === 'scene' ? 0 : 0.014;
        const o = y * W + x;
        if (z - bias <= zbuf[o]) put(x, y, z - bias, r, g, bl);
      }
    }
  }
  return img;
};

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
export const savePng = (file, img, w = W, h = H) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 бит, RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    Buffer.from(img.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
};
