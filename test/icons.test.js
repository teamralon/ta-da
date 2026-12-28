'use strict';
// The icons and the link's preview: each file is the size it says, 8-bit RGB with no alpha, the same bytes
// tools/icon.js draws now, and the icon's star stays inside the maskable safe circle.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const icon = require('../tools/icon.js');

const dir = path.join(__dirname, '..', 'www', 'icons');
const SIZES = {
  'icon-180.png': [180, 180],
  'icon-192.png': [192, 192],
  'icon-512.png': [512, 512],
  'icon-maskable-512.png': [512, 512],
  'preview.png': [1200, 630],
};

/** { width, height, depth, colour, rows } of a PNG's bytes, its IDAT inflated; the chunk names in order. */
function read(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 'PNG signature');
  const names = [];
  let ihdr, idat = [];
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at), name = buf.toString('latin1', at + 4, at + 8);
    names.push(name);
    if (name === 'IHDR') ihdr = buf.subarray(at + 8, at + 8 + len);
    if (name === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  return {
    width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4), depth: ihdr[8], colour: ihdr[9],
    raw: zlib.inflateSync(Buffer.concat(idat)), names,
  };
}

test('the files are the four icons and the preview, and nothing else', () => {
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(SIZES).sort());
  assert.deepEqual(icon.FILES.map((f) => f.name).sort(), Object.keys(SIZES).sort());
});

for (const [name, [width, height]] of Object.entries(SIZES)) {
  test(`${name} is ${width} x ${height}, 8-bit RGB with no alpha`, () => {
    const png = read(fs.readFileSync(path.join(dir, name)));
    assert.equal(png.width, width);
    assert.equal(png.height, height);
    assert.equal(png.depth, 8);
    assert.equal(png.colour, 2, 'colour type 2 is RGB; 6 would carry alpha');
    assert.equal(png.raw.length, (width * 3 + 1) * height);
    assert.ok(!png.names.includes('tRNS'), 'no transparency chunk');
  });

  test(`${name} is what tools/icon.js draws now (run \`node tools/icon.js\` if this fails)`, () => {
    const file = icon.FILES.find((f) => f.name === name);
    assert.ok(fs.readFileSync(path.join(dir, name)).equals(icon.encodePng(icon.draw(file))));
  });
}

test('the icon is a gold star with a white edge and a dark check on sky, inside the maskable safe circle', () => {
  const file = icon.FILES.find((f) => f.name === 'icon-512.png');
  const { width, height, data } = icon.draw(file);
  const px = (x, y) => '#' + data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3).toString('hex').toUpperCase();
  assert.equal(px(0, 0), icon.SKY, 'the corner is sky');
  assert.equal(px(250, 180), icon.GOLD, 'above the check is gold');
  assert.equal(px(252, 314), icon.INK, 'the check is dark');
  const seen = new Set();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seen.add(px(x, y));
      if (Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) <= width * icon.MASKABLE_LIMIT) continue;
      if (px(x, y) !== icon.SKY) assert.fail(`(${x}, ${y}) is outside the safe circle`);
    }
  }
  assert.ok(seen.has(icon.WHITE), 'the star has a white edge');
});

test('the maskable icon is the same picture as the 512 one', () => {
  assert.ok(fs.readFileSync(path.join(dir, 'icon-512.png')).equals(fs.readFileSync(path.join(dir, 'icon-maskable-512.png'))));
});

test('the preview is the first six tile colours on white, with gold stars', () => {
  const Tada = require('../www/src/tada.js');
  const file = icon.FILES.find((f) => f.name === 'preview.png');
  const { width, data } = icon.draw(file);
  const hex = (x, y) => '#' + [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  assert.equal(hex(0, 0), '#FFFFFF');
  const side = 260, gap = 40, left = (1200 - (3 * side + 2 * gap)) / 2, top = (630 - (2 * side + gap)) / 2;
  Tada.COLOURS.slice(0, 6).forEach((colour, i) => {
    const x = left + (i % 3) * (side + gap), y = top + Math.floor(i / 3) * (side + gap);
    assert.equal(hex(Math.round(x + 40), Math.round(y + 40)), colour, 'tile ' + i);
    assert.equal(hex(Math.round(x + side / 2), Math.round(y + side / 2)), '#FFC233', 'star ' + i);
  });
});
