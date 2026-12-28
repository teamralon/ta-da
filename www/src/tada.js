'use strict';

// Ta-da's engine: the chore chart, its link, and the words the page shows.
// No DOM, no clock, no address, no storage; everything comes in as an argument.

const Tada = (() => {
  const LIMITS = { chores: 9, chore: 40, name: 20 };

  const DEFAULT_CHORES = [
    'Coat rack tidy',
    'Dishes cycled',
    'Table clean',
    'Living room tidy',
    'Stairs clear',
    'Homework done',
  ];

  const COLOURS = [
    '#FF8F7E', '#5FD4A4', '#B79CFF', '#FFE15C', '#FF94C2',
    '#FFB45C', '#8FD3FF', '#B8E986', '#FFC9A8',
  ];

  // One text made safe: runs of white space become one space, control
  // characters and lone surrogates go, and it is cut to `max` characters
  // (an emoji counts as one).
  function tidy(value, max) {
    if (typeof value !== 'string') return '';
    const chars = Array.from(value.replace(/\s+/g, ' ')).filter((ch) => {
      const code = ch.codePointAt(0);
      if (code < 32 || (code >= 127 && code < 160)) return false;
      return code < 0xd800 || code > 0xdfff;
    });
    return chars.slice(0, max).join('').trim();
  }

  function clean(chart) {
    const src = chart && typeof chart === 'object' ? chart : {};
    const list = Array.isArray(src.chores) ? src.chores : [];
    const chores = [];
    for (const item of list) {
      const text = tidy(item, LIMITS.chore);
      if (text) chores.push(text);
      if (chores.length === LIMITS.chores) break;
    }
    return { kid: tidy(src.kid, LIMITS.name), parent: tidy(src.parent, LIMITS.name), chores };
  }

  // Everything but letters and digits is percent-encoded. encodeURIComponent
  // leaves !'()*-._~ alone, and Messages cuts a link at a trailing one of them.
  function escape(text) {
    return encodeURIComponent(text).replace(
      /[!'()*\-._~]/g,
      (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')
    );
  }

  function encode(chart) {
    const c = clean(chart);
    return 'v=1&k=' + escape(c.kid) + '&p=' + escape(c.parent) + '&c=' + escape(c.chores.join('\n'));
  }

  // Splits by hand, on & and on the first =, so a + stays a plus.
  function decode(fragment) {
    if (typeof fragment !== 'string') return null;
    const text = fragment.charAt(0) === '#' ? fragment.slice(1) : fragment;
    const fields = {};
    try {
      for (const part of text.split('&')) {
        const at = part.indexOf('=');
        if (at < 0) continue;
        const name = part.slice(0, at);
        if (Object.prototype.hasOwnProperty.call(fields, name)) continue;
        fields[name] = decodeURIComponent(part.slice(at + 1));
      }
    } catch (err) {
      return null;
    }
    if (fields.v !== '1') return null;
    const chart = clean({
      kid: fields.k,
      parent: fields.p,
      chores: typeof fields.c === 'string' ? fields.c.split('\n') : [],
    });
    return chart.chores.length ? chart : null;
  }

  // The fragment to show: the address's own, or, only when it has none and the
  // page is open as a home-screen app, the last chart's, if that still reads.
  function startFragment(fragment, last, standalone) {
    if (typeof fragment === 'string' && fragment) return fragment;
    if (standalone === true && typeof last === 'string' && last && decode(last)) return last;
    return typeof fragment === 'string' ? fragment : '';
  }

  function greeting(chart) {
    const kid = tidy(chart && chart.kid, LIMITS.name);
    return kid ? 'Hi ' + kid + '!' : 'Hi!';
  }

  function countText(done, total) {
    return done + ' of ' + total + ' done';
  }

  function sendLinkLabel(chart) {
    const kid = tidy(chart && chart.kid, LIMITS.name);
    return kid ? 'Send to ' + kid : 'Send the link';
  }

  function shareText(chart) {
    const kid = tidy(chart && chart.kid, LIMITS.name);
    const rest = 'here are your chores. Snap each one when it\'s done!';
    return kid ? kid + ', ' + rest : 'Here are your chores. Snap each one when it\'s done!';
  }

  // A chart's name for the photos kept against it: two 32-bit FNV-1a runs with
  // different seeds over the chart's link text, as 16 hex characters. A new
  // name, chore or order gives another key. Sync, so no crypto needed.
  function key(chart) {
    const text = encode(chart);
    let a = 0x811c9dc5;
    let b = 0x9747b28c;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 0x01000193);
      b = Math.imul(b ^ code, 0x01000193);
    }
    const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
    return hex(a) + hex(b);
  }

  // The longest edge brought down to `max`, never enlarged, each side at least 1.
  function fit(w, h, max) {
    const longest = Math.max(w, h);
    if (!(longest > max)) return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
    const scale = max / longest;
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
  }

  // "3:18 pm". Reads the hours and minutes of the time it is given; never makes one.
  function timeText(when) {
    const hours = when.getHours();
    const minutes = when.getMinutes();
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return hour + ':' + String(minutes).padStart(2, '0') + (hours < 12 ? ' am' : ' pm');
  }

  function headline(chart, done, total) {
    return total > 0 && done === total ? 'Ta-da!' : greeting(chart);
  }

  function photoAlt(chore) {
    return chore + ', done';
  }

  // An hour, in ms: how long a chart's photos stand before the clear.
  const HOUR = 3600000;

  function expiresAt(changedAt) {
    return changedAt + HOUR;
  }

  // True once an hour has passed since changedAt, and also when `now` is
  // more than a minute behind it: a clock run backwards is not trusted.
  function expired(changedAt, now) {
    return now - changedAt >= HOUR || now < changedAt - 60000;
  }

  // `when` answers getHours/getMinutes, made by the page from `expiresAt`.
  function clearLine(when) {
    return 'Photos clear at ' + timeText(when) + ' unless you snap another.';
  }

  function clearedLine() {
    return 'Your old photos were cleared after an hour.';
  }

  function nameOf(chart, field) {
    return tidy(chart && chart[field], LIMITS.name);
  }

  function showLabel(chart) {
    const parent = nameOf(chart, 'parent');
    return parent ? 'Show ' + parent : 'Show';
  }

  function sendLabel(chart) {
    const parent = nameOf(chart, 'parent');
    return parent ? 'Send to ' + parent : 'Send';
  }

  // A colour mixed with white, for a chore not yet done: '#FF8F7E' -> '#FFD2CB'.
  function pale(hex) {
    const mix = (at) => {
      const c = parseInt(hex.slice(at, at + 2), 16);
      return Math.round(c + (255 - c) * 0.6).toString(16).toUpperCase().padStart(2, '0');
    };
    return '#' + mix(1) + mix(3) + mix(5);
  }

  // "Mia's chores", or "Chores" with no name.
  function choresTitle(chart) {
    const kid = nameOf(chart, 'kid');
    return kid ? kid + '\'s chores' : 'Chores';
  }

  // One row of the Show view for each chore, in order. `slots` is anything
  // with `has` (the photos kept, by slot); a chore whose slot it has is done.
  // A row not done wears its colour pale.
  function showRows(chart, slots) {
    const known = !!slots && typeof slots.has === 'function';
    return clean(chart).chores.map((chore, slot) => {
      const done = known && slots.has(slot);
      const colour = COLOURS[slot % COLOURS.length];
      return { slot, chore, done, colour: done ? colour : pale(colour) };
    });
  }

  // The done chores for the full-screen view: { slot, chore } for each chore
  // whose slot `slots` has, in the chart's order. [] when `slots` cannot say.
  function shownPhotos(chart, slots) {
    if (!slots || typeof slots.has !== 'function') return [];
    const out = [];
    clean(chart).chores.forEach((chore, slot) => {
      if (slots.has(slot)) out.push({ slot, chore });
    });
    return out;
  }

  // "2 of 4": `place` counts from 1.
  function placeText(place, count) {
    return place + ' of ' + count;
  }

  // The photo `by` places from `index`, held to 0..count-1.
  function step(index, by, count) {
    const to = index + by;
    if (!(count >= 1) || !Number.isFinite(to)) return 0;
    return Math.min(Math.max(to, 0), count - 1);
  }

  // The photo nearest a sideways scroll of `scrollLeft` in a row `width` wide.
  // A bounce past either end, or a row with no width yet, still gives a photo.
  function slideAt(scrollLeft, width, count) {
    if (!(width > 0) || !(count >= 1) || !Number.isFinite(scrollLeft)) return 0;
    const at = Math.round(scrollLeft / width);
    return Math.min(Math.max(at, 0), count - 1);
  }

  const TEXT = {
    snap: 'Tap to snap',
    saving: 'Saving\u2026',
    failed: 'That didn\'t work. Tap to try again.',
    notDone: 'Not done yet',
    making: 'One moment\u2026',
    sendAgain: 'Tap again to send',
    sendFailed: 'Try again',
    memory: 'This phone won\'t keep photos if you close the page.',
  };

  return {
    LIMITS,
    DEFAULT_CHORES,
    COLOURS,
    clean,
    encode,
    decode,
    startFragment,
    greeting,
    countText,
    sendLinkLabel,
    shareText,
    key,
    fit,
    timeText,
    headline,
    photoAlt,
    HOUR,
    expiresAt,
    expired,
    clearLine,
    clearedLine,
    showLabel,
    sendLabel,
    choresTitle,
    showRows,
    shownPhotos,
    placeText,
    step,
    slideAt,
    TEXT,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Tada;
}

if (typeof window !== 'undefined') { window.Tada = Tada; }
