'use strict';
/* Ta-da — icons. Draws the home-screen icons (a gold star sticker with a check, on the sky colour) and the picture Messages
 * shows beside a link (six tile colours, each with a star, on white). Standard library only; no DOM.
 *
 *   node tools/icon.js        draws www/icons/*.png and the iOS app icon again (run from anywhere)
 *
 * One picture serves all four icon files: the whole sticker is within MASKABLE_LIMIT of the width from the
 * centre (the maskable safe circle), so the maskable file is the same picture at 512. The PNGs are 8-bit RGB with no alpha: an iPhone paints transparent pixels
 * black. The preview is shapes only, because there is no font here.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const Tada = require('../www/src/tada.js');

const SKY = '#8FD3FF';
const GOLD = '#FFC233';
const WHITE = '#FFFFFF';
const INK = '#2B1E3A';
const STAR_INNER = 0.5;               // the preview star's inner radius, as a fraction of its outer
const MASKABLE_LIMIT = 0.4;           // the maskable safe zone: within this fraction of the width from the centre
const STICKER_SCALE = 0.96;           // keeps the sticker's tips inside that circle
const SUPER = 4;                      // samples per pixel edge when filling a shape

const FILES = [
  { name: 'icon-180.png', width: 180, height: 180, kind: 'icon' },
  { name: 'icon-192.png', width: 192, height: 192, kind: 'icon' },
  { name: 'icon-512.png', width: 512, height: 512, kind: 'icon' },
  { name: 'icon-maskable-512.png', width: 512, height: 512, kind: 'icon' },
  { name: 'preview.png', width: 1200, height: 630, kind: 'preview' },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** A five-pointed star, point up, as a closed polygon of [x, y] with ten corners. */
function starCorners(cx, cy, outer) {
  const out = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? outer * STAR_INNER : outer;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** Corner cutting: every corner replaced by two points a quarter of the way along its edges, `rounds` times. */
function smooth(poly, rounds) {
  let p = poly;
  for (let r = 0; r < rounds; r++) {
    const q = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    p = q;
  }
  return p;
}

/** A smoothed star centred (optically) on cx, cy: the tips reach higher than the base falls. */
function star(cx, cy, outer) {
  const lift = outer * (1 - Math.cos(Math.PI / 5)) / 2;   // the star's box is taller above its centre than below
  return smooth(starCorners(cx, cy + lift, outer), 3);
}

/** A polygon (clockwise on screen) grown by `by` on every side: round at its points, sharp in its notches. */
function grow(poly, by) {
  const n = poly.length, out = [];
  for (let i = 0; i < n; i++) {
    const [px, py] = poly[(i + n - 1) % n], [x, y] = poly[i], [qx, qy] = poly[(i + 1) % n];
    const from = Math.atan2(y - py, x - px) - Math.PI / 2, to = Math.atan2(qy - y, qx - x) - Math.PI / 2;   // the edges' outward normals
    let turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    if (turn < 1e-6 - Math.PI) turn += 2 * Math.PI;   // the end of a line turns right round, and rounding may give -180 degrees
    if (turn < 0) {
      const r = by / Math.cos(turn / 2), a = from + turn / 2;
      out.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
      continue;
    }
    for (let k = 0; k <= 24; k++) {
      const a = from + turn * k / 24;
      out.push([x + by * Math.cos(a), y + by * Math.sin(a)]);
    }
  }
  return out;
}

/** The app icon's shapes, drawn on a 512 square and scaled to `side`: a tilted gold star with a white edge and a check. */
function sticker(side) {
  const corners = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 84 : 150, a = (-100 + i * 36) * Math.PI / 180;
    corners.push([264 + r * Math.cos(a), 264 + r * Math.sin(a)]);
  }
  const place = (poly) => poly.map((p) => p.map((v) => (256 + (v - 256) * STICKER_SCALE) * side / 512));
  return [
    { poly: place(grow(corners, 48)), color: WHITE },
    { poly: place(grow(corners, 22)), color: GOLD },
    { poly: place(grow([[204, 274], [252, 316]], 19)), color: INK },
    { poly: place(grow([[252, 316], [324, 220]], 19)), color: INK },
  ];
}

/** A rounded square with its top-left at x, y, as a polygon with arc points at the corners. */
function roundedSquare(x, y, side, radius) {
  const out = [];
  const corners = [[x + side - radius, y + radius, -90], [x + side - radius, y + side - radius, 0], [x + radius, y + side - radius, 90], [x + radius, y + radius, 180]];
  for (const [cx, cy, from] of corners) {
    for (let i = 0; i <= 12; i++) {
      const a = (from + i * 90 / 12) * Math.PI / 180;
      out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
    }
  }
  return out;
}

/** The shapes of a file, back to front: { poly, color }. */
function shapes(file) {
  const { width, height } = file;
  if (file.kind === 'icon') return sticker(width);
  const side = 260, gap = 40;
  const left = (width - (3 * side + 2 * gap)) / 2, top = (height - (2 * side + gap)) / 2;
  const out = [];
  Tada.COLOURS.slice(0, 6).forEach((colour, i) => {
    const x = left + (i % 3) * (side + gap), y = top + Math.floor(i / 3) * (side + gap);
    out.push({ poly: roundedSquare(x, y, side, side * 0.16), color: colour });
    const mid = star(x + side / 2, y + side / 2, side * 0.33);
    // a white edge of even width, so gold reads on yellow: the star again, nudged round a small circle
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8;
      out.push({ poly: mid.map((p) => [p[0] + 7 * Math.cos(a), p[1] + 7 * Math.sin(a)]), color: WHITE });
    }
    out.push({ poly: mid, color: GOLD });
  });
  return out;
}

/** Share of each pixel of a `width` x `height` picture a polygon covers (non-zero winding), by SUPER x SUPER sampling. */
function coverage(poly, width, height) {
  const n = poly.length;
  const cover = new Float32Array(width * height);
  const weight = 1 / (SUPER * SUPER);
  const ys = poly.map((p) => p[1]);
  const first = Math.max(0, Math.floor(Math.min(...ys) * SUPER)), last = Math.min(height * SUPER - 1, Math.ceil(Math.max(...ys) * SUPER));
  for (let r = first; r <= last; r++) {
    const y = (r + 0.5) / SUPER;
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a[1] <= y) === (b[1] <= y)) continue;
      xs.push([a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]);
    }
    xs.sort((p, q) => p[0] - q[0]);
    let wind = 0;
    for (let j = 0; j < xs.length - 1; j++) {
      wind += xs[j][1];
      if (wind === 0) continue;
      // sub-columns whose centre (c + 0.5) / SUPER lies in [xs[j], xs[j+1])
      const from = Math.max(0, Math.ceil(xs[j][0] * SUPER - 0.5));
      const to = Math.min(width * SUPER - 1, Math.ceil(xs[j + 1][0] * SUPER - 0.5) - 1);
      for (let c = from; c <= to; c++) cover[Math.floor(r / SUPER) * width + Math.floor(c / SUPER)] += weight;
    }
  }
  return cover;
}

/** A file's picture: { width, height, data } with data 8-bit RGB, three bytes a pixel. */
function draw(file) {
  const { width, height } = file;
  const ground = rgb(file.kind === 'icon' ? SKY : WHITE);
  const px = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) for (let k = 0; k < 3; k++) px[i * 3 + k] = ground[k];
  for (const s of shapes(file)) {
    const cover = coverage(s.poly, width, height), c = rgb(s.color);
    for (let i = 0; i < width * height; i++) {
      const a = Math.min(1, cover[i]);
      if (a > 0) for (let k = 0; k < 3; k++) px[i * 3 + k] += (c[k] - px[i * 3 + k]) * a;
    }
  }
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(px[i]);
  return { width, height, data };
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** An 8-bit RGB PNG (colour type 2, no alpha), filter 0 on every row, one IDAT. */
function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const stride = width * 3, raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function write(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of FILES) fs.writeFileSync(path.join(dir, f.name), encodePng(draw(f)));
}

module.exports = { draw, encodePng, shapes, star, FILES, SKY, GOLD, WHITE, INK, MASKABLE_LIMIT };

if (require.main === module) {
  write(path.join(__dirname, '..', 'www', 'icons'));
  fs.writeFileSync(path.join(__dirname, '../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'),
    encodePng(draw({ width: 1024, height: 1024, kind: 'icon' })));
  for (const f of FILES) console.log('icons/' + f.name);
}
