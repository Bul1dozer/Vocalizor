#!/usr/bin/env node
// Release gate for the PRODUCTION BUILD. Run after `npm run build`:   npm run check:dist
// Verifies the things unit tests cannot: that the built folder is complete, installable and free of known leftovers.
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'dist');
let failures = 0;
const ok = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + detail}`); if (!cond) failures++; };
const read = (f) => fs.readFileSync(path.join(dist, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(dist, f));
function pngSize(file) {
  const b = fs.readFileSync(path.join(dist, file));
  if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])); }

if (!fs.existsSync(dist)) { console.error(`No ${dist}. Run npm run build first.`); process.exit(2); }

// --- shell
const html = exists('index.html') ? read('index.html') : '';
ok('index.html exists', html.length > 0);
ok('page title is Vocalizor', /<title>Vocalizor<\/title>/.test(html));
ok('manifest and apple-touch-icon are linked', html.includes('rel="manifest"') && html.includes('apple-touch-icon'));
ok('viewport allows safe-area insets', html.includes('viewport-fit=cover'));
ok('no template leftovers (bolt.new, old name)', !/bolt\.new|Voice Profile Analyzer/.test(html));
ok('SPA fallback _redirects is present (deep links such as /choir/join)', exists('_redirects') && /\/\*\s+\/index\.html\s+200/.test(read('_redirects')));

// --- manifest + icons
let manifest = null;
try { manifest = JSON.parse(read('manifest.webmanifest')); } catch { /* reported below */ }
ok('manifest.webmanifest is valid JSON', manifest !== null);
if (manifest) {
  ok('manifest has name, start_url, standalone display', !!manifest.name && manifest.start_url === '/' && manifest.display === 'standalone');
  const icons = manifest.icons ?? [];
  ok('manifest declares a 192 and a 512 icon and a maskable icon', icons.some((i) => i.sizes === '192x192') && icons.some((i) => i.sizes === '512x512') && icons.some((i) => i.purpose === 'maskable'));
  for (const i of icons) {
    const file = i.src.replace(/^\//, ''); const [w, h] = (i.sizes ?? '0x0').split('x').map(Number); const actual = pngSize(file);
    ok(`icon ${i.src} exists and really is ${i.sizes}`, !!actual && actual[0] === w && actual[1] === h, `found ${actual ? actual.join('x') : 'missing'}`);
  }
}
ok('apple-touch-icon.png is 180x180', (pngSize('apple-touch-icon.png') ?? []).join('x') === '180x180');

// --- service worker
const sw = exists('sw.js') ? read('sw.js') : '';
ok('service worker is present', sw.length > 0);
ok('service worker only handles GET and same-origin requests', /request\.method !== 'GET'/.test(sw) && /url\.origin !== self\.location\.origin/.test(sw));
ok('service worker never caches opaque or no-store responses', /type !== 'basic'/.test(sw) && /no-store/.test(sw));

// --- bundles
const js = walk(dist).filter((f) => f.endsWith('.js') && f.includes(`${path.sep}assets${path.sep}`));
const bundleText = js.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
ok('JavaScript bundles exist', js.length > 0);
ok('no service-role key or secret-looking variable in the bundle', !/service_role/.test(bundleText.replace(/"role":"anon"/g, '')) || !/eyJ[\w-]{20,}\.[\w-]{20,}\.[\w-]{10,}/.test(bundleText.match(/.{0,80}service_role.{0,80}/)?.[0] ?? ''), 'inspect the match');
const jwts = [...bundleText.matchAll(/eyJ[\w-]{10,}\.([\w-]{10,})\.[\w-]{10,}/g)].map((m) => { try { return JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch { return {}; } });
ok('any embedded JWT has role "anon" only (public key by design)', jwts.every((p) => p.role === 'anon'), JSON.stringify(jwts.map((p) => p.role)));
ok('the Supabase URL/key come from the build environment, not a placeholder', !bundleText.includes('placeholder.invalid'), 'build was made without VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY; the app would show the configuration screen');
const sizes = js.map((f) => ({ f: path.basename(f), kb: fs.statSync(f).size / 1024 }));
const entry = sizes.filter((s) => s.f.startsWith('index-')).sort((a, b) => b.kb - a.kb)[0];
ok('entry bundle is under the 600 kB budget', !!entry && entry.kb < 600, entry ? `${entry.kb.toFixed(0)} kB` : 'no entry bundle');
ok('screens are code-split (at least 5 lazy chunks)', sizes.length >= 6, `${sizes.length} chunks`);
ok('no source maps shipped', !walk(dist).some((f) => f.endsWith('.map')));

console.log(failures ? `\n${failures} check(s) FAILED` : '\nBuild looks shippable (these checks cover packaging only).');
process.exit(failures ? 1 : 0);
