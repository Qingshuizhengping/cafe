importScripts('./precache.js');

const {shellCache, shellUrls, ocrCache, ocrUrls} = self.COFFEE_ASSETS;
const scope = self.registration.scope;
const cachePrefix = 'doudang:' + scope + ':';
const shellName = cachePrefix + 'shell:' + shellCache;
const ocrName = cachePrefix + 'ocr:' + ocrCache;
const scoped = path => new URL('.' + path, scope).href;
const reload = path => new Request(scoped(path), {cache: 'reload'});
const shellAssets = new Set(shellUrls.map(scoped));
const ocrAssets = new Set(ocrUrls.map(scoped));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shellName);
    await cache.addAll(shellUrls.map(reload));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== shellName && name !== ocrName) {
        await caches.delete(name);
      }
    }
    await self.clients.claim();
  })());
});

let downloading;
async function offlineOcr(prepare) {
  const cache = await caches.open(ocrName);
  const saved = new Set((await cache.keys()).map(item => item.url));
  const missing = ocrUrls.filter(path => !saved.has(scoped(path)));
  if (!missing.length) return true;
  if (!prepare) return false;
  downloading ??= cache.addAll(missing.map(reload)).finally(() => { downloading = undefined; });
  await downloading;
  return true;
}

self.addEventListener('message', event => {
  if (!['ocr-status', 'ocr-prepare'].includes(event.data) || !event.ports[0]) return;
  event.waitUntil(offlineOcr(event.data === 'ocr-prepare').then(
    ready => event.ports[0].postMessage({ready}),
    () => event.ports[0].postMessage({ready: false}),
  ));
});

const navigation = new Map([
  [scoped('/'), scoped('/')],
  [scoped('/index.html'), scoped('/')],
  [scoped('/bridge.html'), scoped('/bridge.html')],
]);

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    const key = navigation.get(url.origin + url.pathname);
    if (!key) return;
    event.respondWith(fetch(request).catch(async () => {
      const cached = await caches.match(key, {cacheName: shellName});
      return cached ? new Response(cached.body, {status: cached.status, headers: cached.headers}) : Response.error();
    }));
    return;
  }
  const cacheName = ocrAssets.has(request.url) ? ocrName : shellAssets.has(request.url) ? shellName : undefined;
  if (cacheName) {
    event.respondWith(caches.match(request, {cacheName}).then(hit => hit || fetch(request)));
  }
});

self.addEventListener('push',event=>{
  let data;try{data=event.data?.json();}catch{return;}
  if(!data||typeof data.title!=='string'||typeof data.body!=='string')return;
  event.waitUntil(self.registration.showNotification(data.title.slice(0,120),{
    body:data.body.slice(0,500),icon:scoped('/assets/app-icon.png'),tag:String(data.tag??'doudang-reminder'),
    data:{beanId:typeof data.beanId==='string'?data.beanId:null}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const beanId=event.notification.data?.beanId??null;
  const target=new URL(scope);target.searchParams.set('reminder','1');
  if(beanId)target.searchParams.set('bean',beanId);
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const appPath=new URL(scope).pathname;
    const eligible=windows.filter(c=>{const u=new URL(c.url);return u.origin===new URL(scope).origin&&(u.pathname===appPath||u.pathname===appPath+'index.html');});
    const client=eligible.find(c=>c.focused)||eligible[0];
    if(client){await client.focus();client.postMessage({type:'doudang:reminder',beanId});}
    else await self.clients.openWindow(target.href);
  })());
});
