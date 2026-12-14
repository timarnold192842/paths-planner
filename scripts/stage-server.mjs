// Copies the app (and only the app) into server/public, which the Worker serves as static assets.
// Keeps local/, tests/, docs/ and server code out of what gets uploaded.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}server/public`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const p of ['index.html', 'src', 'vendor']) cpSync(`${root}${p}`, `${out}/${p}`, { recursive: true });
console.log('Staged app into server/public');
