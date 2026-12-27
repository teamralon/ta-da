'use strict';

// Ta-da's photo shrinking, on the main thread, one format. The decode and the
// half-step render are copied from shrinkwrap's pipeline (copied, not shared).
// Canvas drops the EXIF, so no location is kept, and the original is never stored.
// It needs a canvas, so it has no unit test; the page is its check.

const TadaPhoto = (() => {
  const MAX_EDGE = 1600;
  const QUALITY = 0.8;

  // A decoded photo, turned upright. Returns { drawable, width, height, isBitmap, cleanup }.
  async function decode(file) {
    if (typeof createImageBitmap !== 'undefined') {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return {
          drawable: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          isBitmap: true,
          cleanup: () => bitmap.close(),
        };
      } catch (err) {
        // fall through to the <img> fallback below
      }
    }

    let url;
    try {
      url = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image failed to load'));
        el.src = url;
      });
      return {
        drawable: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        isBitmap: false,
        cleanup: () => URL.revokeObjectURL(url),
      };
    } catch (err) {
      if (url) URL.revokeObjectURL(url);
      throw new Error('Image failed to decode');
    }
  }

  function makeCanvas(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  // iOS holds a canvas's memory until it is made small.
  function release(canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }

  function halfStepSize(current, target) {
    return Math.max(target, Math.round(current / 2));
  }

  // Draws `source` down to width x height in half steps. Leaves `source` open and
  // closes every intermediate bitmap and canvas it makes, even if a draw throws.
  // The canvas it returns is the caller's to release.
  async function render(source, width, height) {
    let current = source;
    let currentNeedsClose = false;
    let currentCanvas = null; // an intermediate canvas used as the drawable

    function dropCurrent() {
      if (currentNeedsClose) current.drawable.close();
      currentNeedsClose = false;
      if (currentCanvas) release(currentCanvas);
      currentCanvas = null;
    }

    try {
      while (current.width > width * 2 || current.height > height * 2) {
        const halfW = halfStepSize(current.width, width);
        const halfH = halfStepSize(current.height, height);
        const canvas = makeCanvas(halfW, halfH);
        try {
          canvas.getContext('2d').drawImage(current.drawable, 0, 0, halfW, halfH);
        } catch (err) {
          release(canvas);
          throw err;
        }
        dropCurrent();
        if (current.isBitmap) {
          try {
            current = { drawable: await createImageBitmap(canvas), width: halfW, height: halfH, isBitmap: true };
          } finally {
            release(canvas);
          }
          currentNeedsClose = true;
        } else {
          current = { drawable: canvas, width: halfW, height: halfH, isBitmap: false };
          currentCanvas = canvas;
        }
      }

      const finalCanvas = makeCanvas(width, height);
      try {
        const ctx = finalCanvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(current.drawable, 0, 0, width, height);
      } catch (err) {
        release(finalCanvas);
        throw err;
      }
      return finalCanvas;
    } finally {
      dropCurrent();
    }
  }

  function encode(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Canvas failed to encode'))),
        'image/jpeg',
        QUALITY
      );
    });
  }

  async function shrinkNow(file) {
    const source = await decode(file);
    let canvas = null;
    try {
      const size = Tada.fit(source.width, source.height, MAX_EDGE);
      canvas = await render(source, size.w, size.h);
      const blob = await encode(canvas);
      return { type: 'image/jpeg', bytes: await blob.arrayBuffer(), w: size.w, h: size.h };
    } finally {
      source.cleanup();
      if (canvas) release(canvas);
    }
  }

  // One photo at a time: a 12 to 48 megapixel photo decoded twice can reload the tab.
  let queue = Promise.resolve();

  function shrink(file) {
    const run = queue.then(() => shrinkNow(file));
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  return { shrink };
})();

if (typeof window !== 'undefined') { window.TadaPhoto = TadaPhoto; }
