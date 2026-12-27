'use strict';
/* Ta-da — offline list. Writes the files sw.js keeps, with each one's SHA-256, into sw.js between
 * its `// BEGIN offline` and `// END offline` lines, and names the cache after them. Standard library only.
 *
 *   node tools/offline.js        rewrites that block in sw.js (run from anywhere)
 *
 * Run it after any change to a stored file. ./ is not listed: the worker answers it with index.html.
 * sw.js is not listed either: it cannot hash itself, and the browser updates it when its bytes change.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', 'www');
const BEGIN = '// BEGIN offline\n', END = '// END offline\n';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Every file the worker keeps, as paths from the folder root, sorted. */
function list(root = ROOT) {
  const names = fs.readdirSync(path.join(root, 'src')).map((f) => 'src/' + f)
    .concat(fs.readdirSync(path.join(root, 'icons')).filter((f) => f.endsWith('.png')).map((f) => 'icons/' + f));
  return ['index.html', 'manifest.webmanifest', 'privacy.html', 'support.html'].concat(names).sort();
}

/** { files: { path: sha256 }, cache: 'tada-<12 hex>' } for the files as they are now. */
function build(root = ROOT) {
  const files = {};
  for (const f of list(root)) files[f] = sha256(fs.readFileSync(path.join(root, f)));
  const cache = 'tada-' + sha256(Object.keys(files).map((f) => f + ':' + files[f]).join('\n')).slice(0, 12);
  return { files, cache };
}

/** The generated block's text, markers included. */
function render({ files, cache }) {
  const rows = Object.keys(files).map((f) => `  '${f}': '${files[f]}',\n`).join('');
  return `${BEGIN}const CACHE = '${cache}';\nconst FILES = {\n${rows}};\n${END}`;
}

/** sw.js's text with its generated block replaced by `built`'s. */
function splice(source, built) {
  const from = source.indexOf(BEGIN), to = source.indexOf(END);
  if (from < 0 || to < from) throw new Error('sw.js has no "// BEGIN offline" and "// END offline" lines');
  return source.slice(0, from) + render(built) + source.slice(to + END.length);
}

function write(root = ROOT) {
  const file = path.join(root, 'sw.js');
  fs.writeFileSync(file, splice(fs.readFileSync(file, 'utf8'), build(root)));
}

module.exports = { list, build, render, splice, write, sha256, BEGIN, END };

if (require.main === module) {
  write();
  const built = build();
  for (const f of Object.keys(built.files)) console.log(f);
  console.log(built.cache);
}
