import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Ekstrak semua zip di halaman utama repo ke _site: satu zip utama (berisi index.html), sisanya tambahan
function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}
const zips = fs.readdirSync('.').filter(f => f.toLowerCase().endsWith('.zip')).sort();
if (!zips.length) fail('Tidak ada file .zip di halaman utama repo.');
let mains = [];
const extra = [];
for (const [i, zip] of zips.entries()) {
  const dir = path.join('_src', String(i));
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('unzip', ['-q', './' + zip, '-d', dir], { stdio: 'inherit' });
  const found = fs.readdirSync(dir, { recursive: true })
    .filter(f => path.basename(f) === 'index.html' && !f.includes('node_modules'))
    .sort((a, b) => a.split('/').length - b.split('/').length);
  if (!found.length) { extra.push(dir); continue; }
  mains.push({ zip, dir: path.dirname(path.join(dir, found[0])) });
}
if (!mains.length) fail('index.html tidak ditemukan di dalam zip.');
// Kalau zip lama masih ada, pakai zip pecahan (yang membawa _files.txt)
if (mains.length > 1) mains = mains.filter(m => fs.existsSync(path.join(m.dir, '_files.txt')));
if (mains.length !== 1) fail(`Ada lebih dari satu zip utama: ${zips.join(', ')}. Hapus yang lama.`);
console.log(`Zip utama: ${mains[0].zip}`);
const root = mains[0].dir;
if (fs.existsSync(path.join(root, 'package.json'))) fail('Zip ini berisi source code, bukan hasil build.');
fs.renameSync(root, '_site');
for (const dir of extra) fs.cpSync(dir, '_site', { recursive: true, force: false });
// Zip utama membawa daftar file, supaya zip tambahan yang tertinggal langsung ketahuan
const list = path.join('_site', '_files.txt');
if (fs.existsSync(list)) {
  const lost = fs.readFileSync(list, 'utf8').split('\n').filter(f => f && !fs.existsSync(path.join('_site', f)));
  if (lost.length) fail(`${lost.length} file game tidak ada, misalnya ${lost[0]}. Pastikan semua zip dari versi yang sama sudah diunggah.`);
  fs.rmSync(list);
}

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
  // BrowserRouter dikenali dari parameternya, karena namanya diacak saat minify
  patch('basename router', js, /\(\{basename:(\w+),(children:\w+,useTransitions:\w+,window:\w+\}\))/g, (_, v, rest) => `({basename:${v}=\`${base}\`,${rest}`);
  if (fs.existsSync(path.join(site, 'art'))) patch('gambar dan model', [...js, ...css], /([`"'(])\/art\//g, (_, q) => `${q}${base}/art/`);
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
for (const f of ['_redirects', '_headers']) fs.rmSync(path.join(site, f), { force: true });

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
