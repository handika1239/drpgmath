// Membuat APK Android game dari file .zip di repo ini. Dijalankan oleh GitHub Actions.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const APP_ID = 'io.github.handika1239.rpgmath'; // jangan diubah: ini identitas aplikasi di HP
const APP_NAME = 'Dika Math'; // nama game, samakan dengan NAME di build.mjs
const COLOR = '#090d28';
const work = path.resolve('_apk');
const run = process.env.GITHUB_RUN_NUMBER || '1';
const [owner, repo] = (process.env.GITHUB_REPOSITORY || 'handika1239/drpgmath').split('/');
const site = `https://${owner.toLowerCase()}.github.io/${repo}`;

function fail(message) {
  console.log(`::error::${message.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
  process.exit(1);
}
// Jalankan perintah, dan tampilkan inti pesan error di halaman Actions kalau gagal
function sh(label, cmd, args, options = {}) {
  console.log(`::group::${label}`);
  const r = spawnSync(cmd, args, { cwd: work, encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  const out = (r.stdout || '') + (r.stderr || '');
  console.log(out);
  console.log('::endgroup::');
  if (r.status !== 0) {
    const lines = out.split('\n').filter(l => l.trim());
    const start = lines.findIndex(l => /What went wrong|^e: |error:|npm error/.test(l));
    const part = start >= 0 ? lines.slice(start, start + 15) : lines.slice(-15);
    fail(`${label} gagal: ${r.error?.message || ''}\n${part.join('\n')}`.slice(0, 3500));
  }
  return r.stdout;
}

if (!fs.existsSync('icon.png')) fail('File icon.png tidak ditemukan di halaman utama repo.');

// 1. Ekstrak zip
fs.mkdirSync(work);
const www = path.join(work, 'www');
const zips = fs.readdirSync('.').filter(f => f.toLowerCase().endsWith('.zip')).sort();
if (!zips.length) fail('Tidak ada file .zip di halaman utama repo.');
let mains = [];
const extra = [];
for (const [i, zip] of zips.entries()) {
  const dir = path.join(work, 'src', String(i));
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
fs.renameSync(root, www);
for (const dir of extra) fs.cpSync(dir, www, { recursive: true, force: false });
// Zip utama membawa daftar file, supaya zip tambahan yang tertinggal langsung ketahuan
const list = path.join(www, '_files.txt');
if (fs.existsSync(list)) {
  const lost = fs.readFileSync(list, 'utf8').split('\n').filter(f => f && !fs.existsSync(path.join(www, f)));
  if (lost.length) fail(`${lost.length} file game tidak ada, misalnya ${lost[0]}. Pastikan semua zip dari versi yang sama sudah diunggah.`);
  fs.rmSync(list);
}
for (const f of ['_redirects', '_headers']) fs.rmSync(path.join(www, f), { force: true });

// 2. Tautan di email konfirmasi dan reset password harus membuka situs web, bukan alamat internal APK
let links = 0;
let names = 0;
for (const f of fs.readdirSync(path.join(www, 'assets')).filter(f => f.endsWith('.js'))) {
  const file = path.join(www, 'assets', f);
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(/location\.origin\+`\//g, () => (links++, `\`${site}/`))
    .replace(/`RPG Math`/g, () => (names++, `\`${APP_NAME}\``));
  if (next !== text) fs.writeFileSync(file, next);
}
if (!links) fail('Tautan email tidak ditemukan. Kode game mungkin berubah, apk.mjs perlu disesuaikan.');

if (!names) fail('Nama game tidak ditemukan. Kode game mungkin berubah, apk.mjs perlu disesuaikan.');
const page = path.join(www, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/<title>[^<]*<\/title>/, `<title>${APP_NAME}</title>`));

// 3. Buat proyek Android dengan Capacitor
fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'rpg-math-apk', version: '1.0.0', private: true }));
fs.writeFileSync(path.join(work, 'capacitor.config.json'), JSON.stringify({
  appId: APP_ID, appName: APP_NAME, webDir: 'www', backgroundColor: COLOR,
  plugins: { SystemBars: { style: 'DARK' } },
}));
sh('Pasang Capacitor', 'npm', ['install', '--no-audit', '--no-fund', '@capacitor/core@9.2.1', '@capacitor/cli@9.2.1', '@capacitor/android@9.2.1', '@capacitor/app@9.0.3']);
sh('Buat proyek Android', 'npx', ['cap', 'add', 'android']);

// 4. Ikon, warna, dan nomor versi
const app = path.join(work, 'android/app');
const res = path.join(app, 'src/main/res');
function edit(file, pairs) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) fail(`"${from}" tidak ditemukan di ${path.relative(work, file)}`);
    text = text.replaceAll(from, to);
  }
  fs.writeFileSync(file, text);
}
for (const f of fs.readdirSync(res, { recursive: true })) {
  if (/(splash|ic_launcher\w*)\.png$/.test(f) || /drawable.*ic_launcher_\w+\.xml$/.test(f)) fs.rmSync(path.join(res, f));
}
// Foto mengisi bagian ikon yang terlihat (72 dari 108dp)
fs.copyFileSync('icon.png', path.join(res, 'drawable/app_icon.png'));
fs.writeFileSync(path.join(res, 'drawable/ic_launcher_foreground.xml'), `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android" android:drawable="@drawable/app_icon" android:inset="16%"/>
`);
for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
  edit(path.join(res, 'mipmap-anydpi-v26', f), [['@mipmap/ic_launcher_foreground', '@drawable/ic_launcher_foreground']]);
}
edit(path.join(res, 'values/ic_launcher_background.xml'), [['#FFFFFF</color>', `#0d1238</color>\n    <color name="app_bg">${COLOR}</color>`]]);
edit(path.join(res, 'values/styles.xml'), [
  ['<item name="android:background">@null</item>', '<item name="android:background">@null</item>\n        <item name="android:windowBackground">@color/app_bg</item>'],
  ['<item name="android:background">@drawable/splash</item>', '<item name="windowSplashScreenBackground">@color/app_bg</item>'],
]);
edit(path.join(app, 'build.gradle'), [['versionCode 1\n', `versionCode ${run}\n`], ['versionName "1.0"', `versionName "1.0.${run}"`]]);
if (process.env.PREPARE_ONLY) process.exit(0);

// 5. Kompilasi
sh('Kompilasi APK', './gradlew', ['assembleRelease', '--no-daemon', '--console=plain'], { cwd: path.join(work, 'android') });

// 6. Tanda tangani. Secret APK_KEY berisi "password:keystore dalam base64"
const ks = path.join(work, 'key.p12');
let pass;
const key = (process.env.APK_KEY || '').trim();
if (key) {
  pass = key.slice(0, key.indexOf(':'));
  fs.writeFileSync(ks, Buffer.from(key.slice(key.indexOf(':') + 1), 'base64'));
} else {
  console.log('::warning::Secret APK_KEY belum dipasang, jadi APK ini memakai kunci sementara. Versi berikutnya baru bisa dipasang setelah aplikasi lama dihapus dari HP.');
  pass = 'sementara';
  sh('Buat kunci sementara', 'keytool', ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-storepass', pass, '-alias', 'apk', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=RPG Math']);
}
const tools = path.join(process.env.ANDROID_HOME, 'build-tools');
const latest = fs.readdirSync(tools).filter(v => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const bin = name => path.join(tools, latest, name);
const unsigned = path.join(app, 'build/outputs/apk/release/app-release-unsigned.apk');
const aligned = path.join(work, 'aligned.apk');
const apk = path.join(work, 'rpg-math.apk');
sh('Zipalign', bin('zipalign'), ['-P', '16', '4', unsigned, aligned]);
sh('Tanda tangani APK', bin('apksigner'), ['sign', '--ks', ks, '--ks-pass', 'env:KS_PASS', '--out', apk, aligned], { env: { ...process.env, KS_PASS: pass } });
sh('Periksa tanda tangan', bin('apksigner'), ['verify', '--print-certs', apk]);
fs.rmSync(ks);

// 7. Terbitkan sebagai GitHub Release, supaya bisa diunduh langsung dari HP
const tag = `apk-${run}`;
if (spawnSync('gh', ['release', 'view', tag], { stdio: 'ignore' }).status !== 0) {
  sh('Buat release', 'gh', ['release', 'create', tag, '--title', `${APP_NAME} 1.0.${run}`, '--notes', 'Unduh rpg-math.apk, lalu buka di HP Android (Android 8 ke atas).', '--latest'], { cwd: process.cwd() });
}
sh('Unggah APK', 'gh', ['release', 'upload', tag, apk, '--clobber'], { cwd: process.cwd() });
console.log(`::notice::APK 1.0.${run} siap (${(fs.statSync(apk).size / 1e6).toFixed(1)} MB): https://github.com/${owner}/${repo}/releases/latest/download/rpg-math.apk`);
