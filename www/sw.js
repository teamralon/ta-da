/* Ta-da — service worker. Keeps the page and every file it needs, so a kid's grid opens with no
 * connection after one visit with one. The list and its hashes are written by `node tools/offline.js`:
 * run it after any change to a stored file (test/offline.test.js fails until you do). No DOM, no imports.
 * Photos are not its business: they stay in IndexedDB. It never reloads the page.
 */
'use strict';

// BEGIN offline
const CACHE = 'tada-48d5e3b3a862';
const FILES = {
  'icons/icon-180.png': '5130232004fb76e3f4d1a1888917824667a8c703fc4a88d14a185d82a0b9f262',
  'icons/icon-192.png': 'ef82e6a34c2a87497c70263a3371fea4a3a48bd811b38b2f1f91ec0d6c022e2b',
  'icons/icon-512.png': 'f198dfa503d52594f6a503bd2de23d30208808e28e32c229b11ede536bdc6dc1',
  'icons/icon-maskable-512.png': 'f198dfa503d52594f6a503bd2de23d30208808e28e32c229b11ede536bdc6dc1',
  'icons/preview.png': '94d60d3b86d64c6fcb0a1933eb2250f5ba0093295b2ddb237695cffec7410f3b',
  'index.html': 'ac71558776401f17086bf64746c9eaf32220bd3749093c8f353e51482ded3f3e',
  'manifest.webmanifest': '985515d4f98fe47e35403eeffb0abeb42a28369cff5d12b6743f59b366dfc80a',
  'privacy.html': '6331c0e83fba82503ec9509e1e7bd4d3a38042bc66f0e62e7ae34443c039362d',
  'src/app.js': 'adfc2bed12c7b7555076362dc4041bfc268d7db48a2d9b6289c745364ac62587',
  'src/photo.js': '368c79945f7090be272d7b364487056e6c65f121c233f2ee0a96501bfcb8a5de',
  'src/store.js': '04d35c31ad1742f477fc7b4df0120b2a2681316d1df4972ea487d9880c280e87',
  'src/tada.js': '880ec1c4cb64f575594614ec2cc413257e7fc709025afefed03d1fdef58c535f',
  'support.html': 'f010b96320d22229a75ae748d9b0fdd6fb99d0c6919afb6a10c661d8f2c19f0c',
};
// END offline

const ROOT = new URL(self.registration.scope);               // this folder, with its trailing slash
const at = (path) => new URL(path, ROOT).href;

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** Every file fetched past the browser's HTTP cache and checked, then stored in one go. */
async function install() {
  const got = [];
  for (const path of Object.keys(FILES)) {
    const res = await fetch(at(path), { cache: 'reload' });
    if (!res.ok) throw new Error(path + ' answered ' + res.status);
    const copy = res.clone();
    if (hex(await crypto.subtle.digest('SHA-256', await res.arrayBuffer())) !== FILES[path]) {
      throw new Error(path + ' is not the version this worker was made for');
    }
    got.push([path, copy]);
  }
  try {
    const cache = await caches.open(CACHE);
    for (const [path, res] of got) {
      await cache.put(at(path), res.clone());
      if (path === 'index.html') await cache.put(ROOT.href, res.clone());   // ./ and index.html are one file
    }
  } catch (e) {
    await caches.delete(CACHE);
    throw e;
  }
}

// Every tool on this origin shares one cache store: only older tada- caches are ours to delete.
async function activate() {
  for (const key of await caches.keys()) if (key.startsWith('tada-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
}

/** The stored copy of a file, or the network if the store has none. */
async function stored(url, request) {
  const hit = await (await caches.open(CACHE)).match(url, { ignoreSearch: true });
  return hit || fetch(request);
}

self.addEventListener('install', (event) => {
  event.waitUntil(install().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(activate());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  const path = url.pathname.slice(ROOT.pathname.length);
  if (Object.prototype.hasOwnProperty.call(FILES, path)) return event.respondWith(stored(at(path), request));
  if (request.mode === 'navigate') event.respondWith(stored(ROOT.href, request));
});
