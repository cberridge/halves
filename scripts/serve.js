// Serves the app locally the way Firebase Hosting does: the same files, with the headers in
// firebase.json (such as the Content-Security-Policy), so local runs see what the live site sends.
// Usage: `npm run serve`, or `PORT=8001 npm run serve`. No dependencies.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emulators } from '../public/js/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const { hosting } = JSON.parse(await readFile(join(root, 'firebase.json'), 'utf8'));
const site = join(root, hosting.public);
// Only "**" is used today. Add glob matching here if firebase.json gains narrower sources.
const headers = hosting.headers.filter((h) => h.source === '**').flatMap((h) => h.headers).map(allowEmulators);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
};
const port = Number(process.env.PORT || 8000);

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  let file = normalize(join(site, path));
  if (file !== site && !file.startsWith(site.endsWith(sep) ? site : site + sep)) return send(res, 403, 'Forbidden');
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    for (const { key, value } of headers) res.setHeader(key, value);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    send(res, 404, 'Not found');
  }
}).listen(port, () => console.log(`Serving ${site} on http://localhost:${port}`));

function send(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain' });
  res.end(text);
}

// Under `firebase emulators:exec` (npm run test:e2e:emulator), the app talks to the emulators on
// localhost, so the CSP has to let it. Nothing else changes, so the tests still check the policy.
function allowEmulators(header) {
  if (header.key !== 'Content-Security-Policy' || !process.env.FIREBASE_AUTH_EMULATOR_HOST) return header;
  const origins = Object.values(emulators.ports).map((port) => `http://${emulators.host}:${port}`).join(' ');
  return { ...header, value: header.value.replace(/(connect-src|img-src) ([^;]*)/g, `$1 $2 ${origins}`) };
}
