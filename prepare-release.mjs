import './prepare-ocr.mjs';
import {copyFile, mkdir, readFile, stat, readdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const root = new URL('./', import.meta.url);
const reportVendor = new URL('vendor/report/', root);
await mkdir(reportVendor, {recursive: true});
for (const [source, name] of [
  ['markdown-it/dist/browser/markdown-it.esm.min.mjs', 'markdown-it.mjs'],
  ['markdown-it/LICENSE', 'LICENSE-markdown-it.txt'],
  ['html2canvas/dist/html2canvas.min.js', 'html2canvas.js'],
  ['html2canvas/LICENSE', 'LICENSE-html2canvas.txt'],
]) {
  await copyFile(new URL('node_modules/' + source, root), new URL(name, reportVendor));
}

const origin = 'https://app.invalid';
const shell = new Map();
const resolve = (path, base) => new URL(path, origin + base);

async function asset(path) {
  const target = new URL(path.slice(1), root);
  const size = (await stat(target)).size;
  if (!size || size > 25 * 1024 * 1024) throw new Error('发布资源大小不符合要求：' + path);
  return readFile(target);
}

async function addShell(url) {
  const key = url.pathname + url.search;
  if (url.origin !== origin || shell.has(key)) return;
  const bytes = await asset(url.pathname === '/' ? '/index.html' : url.pathname);
  shell.set(key, bytes);
  const source = bytes.toString('utf8');
  const html = key === '/' || url.pathname.endsWith('.html');
  if (html) {
    for (const [, path] of source.matchAll(/(?:src|href)=["'](\.\/[^"']+)["']/g)) {
      const dep = resolve(path, key);
      if (dep.pathname.endsWith('.apk')) await asset(dep.pathname);
      else await addShell(dep);
    }
  }
  if (url.pathname.endsWith('.webmanifest')) {
    for (const {src} of JSON.parse(source).icons) await addShell(resolve(src, key));
  }
  if (html || url.pathname.endsWith('.mjs')) {
    for (const [, path] of source.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g)) {
      const dep = resolve(path, key);
      if (!dep.pathname.startsWith('/vendor/ocr/')) await addShell(dep);
    }
  }
}

await addShell(new URL('/', origin));
await addShell(new URL('/bridge.html', origin));
const ocr = new Map();
for (const name of (await readdir(new URL('vendor/ocr/', root))).sort()) {
  if (name.startsWith('LICENSE')) continue;
  const path = '/vendor/ocr/' + name;
  ocr.set(path, await asset(path));
}
function digest(files, extra = '') {
  const hash = createHash('sha256').update(extra);
  for (const [name, bytes] of files) hash.update(name).update('\0').update(bytes);
  return hash.digest('hex').slice(0, 16);
}
const manifest = {
  shellCache: digest(shell, await readFile(new URL('sw.js', root))),
  shellUrls: [...shell.keys()],
  ocrCache: digest(ocr),
  ocrUrls: [...ocr.keys()],
};
await writeFile(new URL('precache.js', root), 'self.COFFEE_ASSETS = ' + JSON.stringify(manifest, null, 2) + ';\n');
console.log('已校验离线启动资源 ' + shell.size + ' 项、OCR 资源 ' + ocr.size + ' 项和 APK 下载文件。');
