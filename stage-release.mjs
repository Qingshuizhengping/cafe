import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('./', import.meta.url));
const prefix = 'self.COFFEE_ASSETS = ';
const raw = await readFile(resolve(root, 'precache.js'), 'utf8');
if (!raw.startsWith(prefix) || !raw.trimEnd().endsWith(';')) throw new Error('请先生成离线清单。');
const assets = JSON.parse(raw.trimEnd().slice(prefix.length, -1));
const paths = new Set(['sw.js','precache.js','index.html','bridge.html']);
for (const key of [...assets.shellUrls, ...assets.ocrUrls]) {
  const local = new URL(key, 'https://app.invalid/');
  if (local.origin !== 'https://app.invalid') throw new Error('发布资源必须同源：' + key);
  if (local.pathname !== '/') paths.add(decodeURIComponent(local.pathname.slice(1)));
}
for (const [, target] of (await readFile(resolve(root,'index.html'),'utf8')).matchAll(/href=["']\.\/(apk\/[^"'?]+\.apk)(?:\?[^"']*)?["']/g)) paths.add(target);
for (const dir of ['vendor/report','vendor/ocr']) {
  for (const name of await readdir(resolve(root,dir))) if (name.startsWith('LICENSE')) paths.add(dir+'/'+name);
}
const out = await mkdtemp(resolve(root, 'release-'));
try {
  const files = [];
  for (const path of [...paths].sort()) {
    const source = resolve(root, path);
    const destination = resolve(out, path);
    if (!source.startsWith(root) || !destination.startsWith(out+sep)) throw new Error('发布路径无效：'+path);
    await mkdir(dirname(destination), {recursive:true});
    await copyFile(source,destination);
    const bytes = await readFile(destination);
    if (!bytes.length) throw new Error('空发布资源：'+path);
    files.push({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  await writeFile(resolve(out,'release-manifest.json'), JSON.stringify({shellCache:assets.shellCache,files},null,2)+'\n');
  console.log('打包完成：'+out+'，'+files.length+' 个文件。仅包含静态发布资源。');
} catch (error) {
  await rm(out,{recursive:true,force:true});
  throw error;
}
