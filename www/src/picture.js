'use strict';

// Ta-da's picture to send: the Show view drawn as one tall JPEG, every chore in
// order under its name. It is made on the phone, from the photos already kept.
// It needs a canvas, so it has no unit test; the browser tests cover it.

const TadaPicture = (() => {
  const WIDTH = 1080;
  const PAD = 44;
  const GAP = 56;
  const FONT = 'ui-rounded, "Nunito", system-ui, sans-serif';
  const QUALITY = 0.8;
  // iOS refuses a canvas over 16.7 megapixels; a longer picture is drawn smaller.
  const MAX_PIXELS = 12000000;
  const INK = '#2B1E3A';
  const GOLD = '#FFC233';
  const STAR = ' \u2605';

  function font(size) {
    return '900 ' + size + 'px ' + FONT;
  }

  // Lines no wider than `max`, broken at spaces, or inside a word too long for one.
  function wrap(ctx, text, max) {
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
      const joined = line ? line + ' ' + word : word;
      if (ctx.measureText(joined).width <= max) { line = joined; continue; }
      if (line) lines.push(line);
      line = '';
      for (const ch of Array.from(word)) {
        if (line && ctx.measureText(line + ch).width > max) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line);
    return lines;
  }

  // Every piece with its place, on a page WIDTH wide, and the height they take.
  function layout(ctx, chart, photos) {
    const items = [];
    const inner = WIDTH - PAD * 2;
    let y = PAD;

    function text(lines, size, x, colour) {
      for (const line of lines) {
        items.push({ kind: 'text', text: line, size, x, y, colour });
        y += Math.round(size * 1.25);
      }
    }

    ctx.font = font(68);
    text(wrap(ctx, Tada.choresTitle(chart), inner), 68, PAD, '#fff');
    text([Tada.countText(photos.size, chart.chores.length)], 44, PAD, '#fff');
    y += GAP;

    for (const row of Tada.showRows(chart, photos)) {
      ctx.font = font(54);
      if (row.done) {
        const record = photos.get(row.slot);
        const lines = wrap(ctx, row.chore, inner - ctx.measureText(STAR).width);
        const starX = PAD + ctx.measureText(lines[lines.length - 1]).width;
        text(lines, 54, PAD, '#fff');
        const lastY = items[items.length - 1].y;
        items.push({ kind: 'text', text: STAR, size: 54, x: starX, y: lastY, colour: GOLD });
        y += 20;
        const h = Math.round(WIDTH * record.h / record.w);
        items.push({ kind: 'photo', record, y, h });
        y += h;
      } else {
        const lines = wrap(ctx, row.chore, inner - PAD * 2);
        const box = { kind: 'box', y, h: 0, colour: row.colour };
        items.push(box);
        y += 32;
        text(lines, 54, PAD * 2, INK);
        text([Tada.TEXT.notDone], 40, PAD * 2, INK);
        y += 32;
        box.h = y - box.y;
      }
      y += GAP;
    }
    return { items, height: y };
  }

  function loadImage(record) {
    const url = URL.createObjectURL(new Blob([record.bytes], { type: record.type }));
    const img = new Image();
    return new Promise((resolve, reject) => {
      img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image failed to load')); };
      img.src = url;
    });
  }

  function roundBox(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.fill();
  }

  // `photos` maps a slot to its stored record. Resolves to a JPEG blob.
  async function make(chart, photos) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    try {
      const { items, height } = layout(ctx, chart, photos);
      const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (WIDTH * height)));
      canvas.width = Math.round(WIDTH * scale);
      canvas.height = Math.round(height * scale);
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.textBaseline = 'top';
      ctx.imageSmoothingQuality = 'high';
      for (const item of items) {
        if (item.kind === 'photo') {
          // One after another, so the photos are not all decoded at once.
          const { img, done } = await loadImage(item.record);
          ctx.drawImage(img, 0, item.y, WIDTH, item.h);
          done();
        } else if (item.kind === 'box') {
          ctx.fillStyle = item.colour;
          roundBox(ctx, PAD, item.y, WIDTH - PAD * 2, item.h, 40);
        } else {
          ctx.font = font(item.size);
          ctx.fillStyle = item.colour;
          ctx.fillText(item.text, item.x, item.y);
        }
      }
      return await new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Canvas failed to encode'))),
          'image/jpeg',
          QUALITY
        );
      });
    } finally {
      // iOS holds a canvas's memory until it is made small.
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return { make };
})();

if (typeof window !== 'undefined') { window.TadaPicture = TadaPicture; }
