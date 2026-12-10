// Gives every module, the stylesheet and the entry script a content-hash version in index.html, so
// browsers (Safari especially) fetch a changed file instead of reusing a cached copy. The import map
// rewrites each module's URL, so the source files keep plain relative imports.
// Run: node scripts/stamp.mjs   (a git pre-commit hook runs it and stages index.html)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const hash = file => createHash('sha1').update(readFileSync(join(root, file))).digest('hex').slice(0, 8);
const walk = dir => readdirSync(join(root, dir)).flatMap(name => {
  const p = `${dir}/${name}`;
  return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
});
const rel = p => relative(root, join(root, p));

const imports = {
  preact: './vendor/preact.mjs',
  'preact/hooks': './vendor/preact-hooks.mjs',
  htm: './vendor/htm.mjs',
  uplot: './vendor/uPlot.esm.js'
};
for (const k of Object.keys(imports)) imports[k] = `${imports[k]}?v=${hash(imports[k].slice(2))}`;
for (const f of walk('src').filter(f => f.endsWith('.js') && f !== 'src/main.js').sort()) imports[`./${rel(f)}`] = `./${rel(f)}?v=${hash(f)}`;

let html = readFileSync(join(root, 'index.html'), 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">\n    ${JSON.stringify({ imports }, null, 2).replace(/\n/g, '\n    ')}\n  </script>`);
html = html.replace(/src\/main\.js(\?v=\w+)?"/, `src/main.js?v=${hash('src/main.js')}"`);
html = html.replace(/src\/styles\.css(\?v=\w+)?"/, `src/styles.css?v=${hash('src/styles.css')}"`);
html = html.replace(/vendor\/uPlot\.min\.css(\?v=\w+)?"/, `vendor/uPlot.min.css?v=${hash('vendor/uPlot.min.css')}"`);
writeFileSync(join(root, 'index.html'), html);
