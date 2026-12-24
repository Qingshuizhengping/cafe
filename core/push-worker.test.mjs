import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
test('service worker shows a notification and focuses only the main app on click',async()=>{
  const listeners={},display=[],actions=[];
  let windows=[{url:'https://app.test/bridge.html',focus:async()=>actions.push('bridge')}];
  const self={COFFEE_ASSETS:{shellCache:'x',ocrCache:'y',shellUrls:[],ocrUrls:[]},
    registration:{scope:'https://app.test/',showNotification:async(t,o)=>display.push({t,o})},
    addEventListener:(name,fn)=>{listeners[name]=fn;},
    clients:{matchAll:async()=>windows,openWindow:async url=>actions.push(url)}};
  vm.runInNewContext(await readFile(new URL('../sw.js',import.meta.url),'utf8'),{self,URL,Request,importScripts(){}});
  let waited;
  listeners.push({data:{json:()=>({title:'豆档',body:'赏味期到了',beanId:'a&b',tag:'test'})},waitUntil:p=>waited=p});
  await waited;assert.equal(display[0].t,'豆档');assert.equal(display[0].o.data.beanId,'a&b');
  listeners.notificationclick({notification:{close(){},data:{beanId:'a&b'}},waitUntil:p=>waited=p});
  await waited;assert.deepEqual(actions,['https://app.test/?reminder=1&bean=a%26b']);
  windows.push({url:'https://app.test/',focused:true,focus:async()=>actions.push('focus'),postMessage:m=>actions.push(m.type+':'+m.beanId)});
  listeners.notificationclick({notification:{close(){},data:{beanId:'a&b'}},waitUntil:p=>waited=p});
  await waited;assert.deepEqual(actions.slice(-2),['focus','doudang:reminder:a&b']);
});
