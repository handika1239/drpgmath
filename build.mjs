import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Ekstrak satu-satunya zip di halaman utama repo ke _site
function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}
const zips = fs.readdirSync('.').filter(f => f.toLowerCase().endsWith('.zip'));
if (zips.length !== 1) fail(`Harus ada tepat satu file .zip di halaman utama repo, ditemukan ${zips.length}.`);
execFileSync('unzip', ['-q', './' + zips[0], '-d', '_src'], { stdio: 'inherit' });
const found = fs.readdirSync('_src', { recursive: true })
  .filter(f => path.basename(f) === 'index.html' && !f.includes('node_modules'))
  .sort((a, b) => a.split('/').length - b.split('/').length);
if (!found.length) fail('index.html tidak ditemukan di dalam zip.');
const root = path.dirname(path.join('_src', found[0]));
if (fs.existsSync(path.join(root, 'package.json'))) fail('Zip ini berisi source code, bukan hasil build.');
fs.renameSync(root, '_site');

// "" untuk domain sendiri atau USERNAME.github.io, "/nama-repo" untuk repo biasa
const base = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const site = '_site';
const assets = path.join(site, 'assets');
const NAME = 'Dika Math'; // nama game, samakan dengan APP_NAME di apk.mjs
if (!fs.existsSync('icon.png')) fail('File icon.png tidak ditemukan di halaman utama repo.');
const read = f => fs.readFileSync(f, 'utf8');
const js = fs.readdirSync(assets).filter(f => f.endsWith('.js')).map(f => path.join(assets, f));
const css = fs.readdirSync(assets).filter(f => f.endsWith('.css')).map(f => path.join(assets, f));

// Ganti pola di semua file. Build gagal kalau pola wajib tidak ketemu,
// supaya situs yang rusak tidak pernah terbit.
function patch(label, files, pattern, replacement) {
  let count = 0;
  for (const file of files) {
    const before = read(file);
    const after = before.replace(pattern, (...m) => {
      count++;
      return typeof replacement === 'function' ? replacement(...m) : replacement;
    });
    if (after !== before) fs.writeFileSync(file, after);
  }
  if (!count) {
    console.log(`::error::Pola "${label}" tidak ditemukan. Kode game mungkin berubah, workflow perlu disesuaikan.`);
    process.exit(1);
  }
  console.log(`${label}: ${count}`);
}

const html = path.join(site, 'index.html');
// Nama dan foto game
patch('judul halaman', [html], /<title>[^<]*<\/title>/, `<title>${NAME}</title>`);
patch('nama di dalam game', js, /`RPG Math`/g, () => `\`${NAME}\``);
patch('ikon halaman', [html], /<link rel="icon"[^>]*>/, '<link rel="icon" type="image/png" href="./icon.png" />\n<link rel="apple-touch-icon" href="./icon.png" />');
fs.copyFileSync('icon.png', path.join(site, 'icon.png'));
fs.rmSync(path.join(site, 'icon.svg'), { force: true });

patch('aset di index.html', [html], /(src|href)="\.?\/(?!\/)/g, (_, a) => `${a}="${base}/`);

if (base) {
  patch('font di CSS', css, /url\((["']?)\/assets\//g, (_, q) => `url(${q}${base}/assets/`);
  patch('pemuat modul', js, /function\((\w+)\)\{return`\/`\+\1\}/g, (_, v) => `function(${v}){return\`${base}/\`+${v}}`);
  // BrowserRouter dikenali dari isi fungsinya karena namanya diacak saat minify
  const main = js.find(f => /function [\w$]+\(\{basename:\w+,children:\w+,useTransitions:\w+,window:\w+\}\)/.test(read(f)));
  const router = main && read(main).match(/function ([\w$]+)\(\{basename:\w+,children:\w+,useTransitions:\w+,window:\w+\}\)/)[1];
  const call = `(${router},{children:`;
  patch('basename router', main ? [main] : [], new RegExp(call.replace(/[$(){}]/g, '\\$&'), 'g'), `(${router},{basename:\`${base}\`,children:`);
  patch('tautan email', js, /location\.origin\+`\//g, () => `location.origin+\`${base}/`);
}

const manifestFile = path.join(site, 'manifest.webmanifest');
if (fs.existsSync(manifestFile)) {
  const manifest = JSON.parse(read(manifestFile));
  const abs = p => base + '/' + p.replace(/^\.?\//, '');
  manifest.start_url = abs(manifest.start_url || '/');
  manifest.name = manifest.short_name = NAME;
  manifest.icons = [{ src: abs('icon.png'), sizes: '512x512', type: 'image/png' }];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
}

// Pengganti _redirects milik Netlify: alamat seperti /login tetap membuka game
fs.copyFileSync(html, path.join(site, '404.html'));
fs.rmSync(path.join(site, '_redirects'), { force: true });

// Pastikan semua file yang dirujuk benar-benar ada
const missing = new Set();
const need = f => fs.existsSync(path.join(site, f)) || missing.add(f);
for (const m of read(html).matchAll(/(?:src|href)="([^"]+)"/g)) if (m[1].startsWith(base + '/')) need(m[1].slice(base.length));
for (const f of css) for (const m of read(f).matchAll(/url\(["']?([^"')]+)/g)) if (m[1].startsWith(base + '/assets/')) need(m[1].slice(base.length));
for (const f of js) for (const m of read(f).matchAll(/["'`](?:\.\/|assets\/)([\w.-]+\.(?:js|css))["'`]/g)) need('assets/' + m[1]);
if (missing.size) {
  console.log(`::error::File tidak ada di zip: ${[...missing].join(', ')}`);
  process.exit(1);
}
console.log(`Siap terbit di path "${base || '/'}"`);
