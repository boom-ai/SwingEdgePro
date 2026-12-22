// Bundles the web UI (web/) into dist/ for Capacitor's webDir.
// Missing web/ inputs are reported clearly and skipped instead of failing the run.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = join(root, 'web');
const distDir = join(root, 'dist');

const inputs = {
  js: join(webDir, 'main.js'),
  html: join(webDir, 'index.html'),
  css: join(webDir, 'style.css'),
  // web/main.js imports the engine, so the bundle cannot resolve without it.
  engine: join(root, 'engine', 'index.js'),
};

const missing = Object.values(inputs).filter((p) => !existsSync(p));
if (missing.length) {
  console.error('[build] Web sources are missing, skipping bundle:');
  for (const p of missing) console.error(`  - ${p}`);
  console.error('[build] Create these files (web/ is owned by the UI worker) and re-run `npm run build`.');
  process.exit(0);
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [inputs.js],
  outfile: join(distDir, 'app.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  platform: 'browser',
  sourcemap: false,
  logLevel: 'warning',
});

await build({
  entryPoints: [inputs.css],
  outfile: join(distDir, 'app.css'),
  bundle: true,
  minify: true,
  logLevel: 'warning',
});

const html = readFileSync(inputs.html, 'utf8')
  .replace(/<script\b([^>]*)\bsrc=(["'])[^"']*\2([^>]*)>\s*<\/script>/gi, '<script$1src="app.js"$3></script>')
  .replace(/<link\b([^>]*)\bhref=(["'])[^"']*\.css\2([^>]*)>/gi, '<link$1href="app.css"$3>');

if (!/app\.js/.test(html)) {
  console.error('[build] Warning: index.html has no <script src> to rewrite; app.js will not be loaded.');
}
if (!/app\.css/.test(html)) {
  console.error('[build] Warning: index.html has no stylesheet <link>; add <link rel="stylesheet" href="style.css"> to web/index.html.');
}

writeFileSync(join(distDir, 'index.html'), html);
console.log('[build] dist/ written: index.html, app.js, app.css');

// Bundle the offline market data (260-day snapshot, pretrained brain) into the app. The 5-year history is used only by the nightly job, so it stays out of the APK.
// Download-only files (snapshot.json.gz, meta.json) are not bundled: a .gz next to its .json collides in Android's asset packager.
if (existsSync(join(root, 'data'))) { cpSync(join(root, 'data'), join(distDir, 'data'), { recursive: true, filter: (src) => !/snapshot\.json\.gz$|meta\.json$|history\.json\.gz$|ref\.json\.gz$|ref_report\.json$/.test(src) }); console.log('[build] bundled data/'); }
