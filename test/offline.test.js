'use strict';
// The service worker: sw.js lists the files and hashes tools/offline.js computes now, installs them all
// or none, answers a navigation from the store with no network, and sweeps only its own old caches.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const offline = require('../tools/offline.js');

const root = path.join(__dirname, '..', 'www');
const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const SCOPE = 'https://example.test/tada/';

/** A Map-backed CacheStorage: keys are absolute URLs, and a hit is a fresh clone. */
function fakeCaches() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    const key = (r) => (typeof r === 'string' ? r : r.url);
    return {
      put: async (r, res) => { m.set(key(r), res); },
      match: async (r, opts) => {
        const want = new URL(key(r));
        if (opts && opts.ignoreSearch) want.search = '';
        for (const [k, v] of m) {
          const u = new URL(k);
          if (opts && opts.ignoreSearch) u.search = '';
          if (u.href === want.href) return v.clone();
        }
        return undefined;
      },
      keys: async () => [...m.keys()].map((url) => ({ url })),
    };
  };
  return { stores, open, keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) };
}

/** sw.js run against a fake self, with `served` mapping a URL to a body, or to an Error to reject with. */
function load(served) {
  const handlers = {};
  const caches = fakeCaches();
  const calls = [];
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => { self.skipped = true; return Promise.resolve(); },
    clients: { claim: () => { self.claimed = true; return Promise.resolve(); } },
  };
  const fetch = async (url, init) => {
    const href = typeof url === 'string' ? url : url.url;   // a string or a Request
    calls.push({ url: href, init });
    const body = served.get(href);
    if (body === undefined || body instanceof Error) throw body || new TypeError('offline');
    return new Response(body, { status: 200 });
  };
  new Function('self', 'caches', 'fetch', swSource)(self, caches, fetch);
  const run = async (type, extra = {}) => {
    const waits = [];
    const event = { waitUntil(p) { waits.push(p); }, ...extra };
    handlers[type](event);
    await Promise.all(waits);
    return event;
  };
  return { self, caches, calls, handlers, run };
}

/** What the folder serves now: every listed file's bytes at its scope URL. */
function site() {
  const served = new Map();
  for (const f of offline.list()) served.set(SCOPE + f, fs.readFileSync(path.join(root, f)));
  return served;
}

const navigate = (url) => ({ request: { method: 'GET', url, mode: 'navigate' }, waitUntil() {}, respondWith(p) { this.answer = Promise.resolve(p); } });
const asset = (url) => ({ request: { method: 'GET', url, mode: 'no-cors' }, waitUntil() {}, respondWith(p) { this.answer = Promise.resolve(p); } });

test('sw.js lists the files and hashes tools/offline.js computes now (run `node tools/offline.js` if this fails)', () => {
  const stale = 'sw.js is stale: run `node tools/offline.js`';
  assert.equal(swSource, offline.splice(swSource, offline.build()), stale);
  const built = offline.build();
  const listed = ['index.html', 'manifest.webmanifest', 'privacy.html', 'support.html']
    .concat(fs.readdirSync(path.join(root, 'src')).map((f) => 'src/' + f), fs.readdirSync(path.join(root, 'icons')).filter((f) => f.endsWith('.png')).map((f) => 'icons/' + f)).sort();
  assert.deepEqual(Object.keys(built.files), listed, stale);
  assert.match(built.cache, /^tada-[0-9a-f]{12}$/);
  assert.ok(swSource.includes(`const CACHE = '${built.cache}';`), stale);
  for (const [f, h] of Object.entries(built.files)) assert.ok(swSource.includes(`'${f}': '${h}'`), `${f} ${stale}`);
});

test('install stores every listed file, fetched past the HTTP cache, and ./ is index.html', async () => {
  const w = load(site());
  await w.run('install');
  const keys = [...w.caches.stores.get(offline.build().cache).keys()].sort();
  const want = offline.list().map((f) => SCOPE + f).concat(SCOPE).sort();
  assert.deepEqual(keys, want);
  assert.equal(w.calls.length, offline.list().length, 'every file and nothing else');
  for (const c of w.calls) assert.equal(c.init.cache, 'reload', c.url);
  assert.ok(w.self.skipped, 'skipWaiting');
  const home = await (await w.caches.open(offline.build().cache)).match(SCOPE);
  assert.equal(await home.text(), fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
});

test('install fails on a wrong hash and leaves no cache behind', async () => {
  const served = site();
  served.set(SCOPE + 'src/tada.js', 'a site caught halfway through a deploy');
  const w = load(served);
  await assert.rejects(w.run('install'), /src\/tada\.js/);
  assert.ok(!w.caches.stores.has(offline.build().cache));
  assert.ok(!w.self.skipped, 'must not skipWaiting');
});

test('install fails when a file cannot be fetched', async () => {
  const served = site();
  served.set(SCOPE + 'src/app.js', new Error('offline'));
  await assert.rejects(load(served).run('install'));
});

test('with the network gone, a navigation to ./ or ./?x=1 gets the stored page', async () => {
  const served = site();
  const w = load(served);
  await w.run('install');
  served.clear();                     // every fetch from here on fails, as it does with no connection
  const calls = w.calls.length;
  for (const url of [SCOPE, SCOPE + '?x=1', SCOPE + 'index.html']) {
    const ev = navigate(url);
    w.handlers.fetch(ev);
    assert.equal(await (await ev.answer).text(), fs.readFileSync(path.join(root, 'index.html'), 'utf8'), url);
  }
  assert.equal(w.calls.length, calls, 'no request was made');
});

test('with the network gone, the privacy page is itself and not the app', async () => {
  const served = site();
  const w = load(served);
  await w.run('install');
  served.clear();
  const ev = navigate(SCOPE + 'privacy.html');
  w.handlers.fetch(ev);
  assert.equal(await (await ev.answer).text(), fs.readFileSync(path.join(root, 'privacy.html'), 'utf8'));
});

test('a stored file comes from the store, and anything else is let through untouched', async () => {
  const w = load(site());
  await w.run('install');
  const ev = asset(SCOPE + 'src/app.js?v=2');
  w.handlers.fetch(ev);
  assert.equal(await (await ev.answer).text(), fs.readFileSync(path.join(root, 'src/app.js'), 'utf8'));
  for (const url of ['https://cdnjs.cloudflare.com/ajax/libs/other/other.js', 'https://example.test/other/', SCOPE + 'nothing.js']) {
    const other = asset(url);
    w.handlers.fetch(other);
    assert.equal(other.answer, undefined, url);
  }
  const post = { request: { method: 'POST', url: SCOPE, mode: 'navigate' }, respondWith() { assert.fail('POST'); } };
  w.handlers.fetch(post);
});

test('activate deletes old tada- caches and keeps the current one, a Stillness cache and any other', async () => {
  const w = load(site());
  const current = offline.build().cache;
  for (const name of ['tada-old', 'tada-older', current, 'stillness-x', 'other', 'tadaish']) await w.caches.open(name);
  await w.run('activate');
  assert.deepEqual((await w.caches.keys()).sort(), [current, 'stillness-x', 'other', 'tadaish'].sort());
  assert.ok(w.self.claimed, 'clients.claim');
});
