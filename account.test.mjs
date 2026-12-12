import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStorage,MAX_ACCOUNT_BYTES} from './account.mjs';

test('account cold-start cache stays read-only, rejects stale session marker, and checks actual send size', async t => {
  const local = new Map([['doudang-preview-records','[]']]);
  const ui = new Map();
  const old = {fetch: globalThis.fetch, document: globalThis.document, localStorage: globalThis.localStorage};
  t.after(() => {Object.assign(globalThis, old);});
  globalThis.localStorage = {getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v)};
  globalThis.document = {getElementById(id) { if (!ui.has(id)) ui.set(id,{}); return ui.get(id); }};
  let item, connected = true, put = 0;
  const cache = {
    async read(){return item;},
    async save(value,valid){if(valid())item=value;},
    async clear(){item=undefined;},
  };
  const snapshot = {revision:1,records:[{id:'bean'}],recipes:[]};
  globalThis.fetch = async (path, options) => {
    if (!connected) throw new TypeError('test offline');
    if (options.method === 'PUT') put++;
    return Response.json(path.pathname.endsWith('/session') ? {user:{id:'alice',name:'Alice'}} : snapshot);
  };
  const account = await createAccountStorage({cache});
  assert.equal(item.snapshot.revision,1);
  await assert.rejects(account.change(() => ({records:[{id:'large',cover:'x'.repeat(MAX_ACCOUNT_BYTES)}],recipes:[]})), /16 MiB/);
  assert.equal(put,0);
  connected = false;
  const offline = await createAccountStorage({cache});
  assert.equal(offline.current().records[0].id,'bean');
  await assert.rejects(offline.change(state => state), /离线只读/);
  local.set('doudang-account-updated','a newer login or logout');
  const stale = await createAccountStorage({cache});
  assert.equal(stale.user,null);
  assert.equal(stale.current().records.length,0);
});
