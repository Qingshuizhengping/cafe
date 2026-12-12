import {createAccountCache} from './core/account-cache.mjs';

export const MAX_ACCOUNT_BYTES = 16 * 1024 * 1024;
const recordsKey = 'doudang-preview-records';
const recipesKey = 'doudang-recipes-v1';
const signalKey = 'doudang-account-updated';
const empty = {records: [], recipes: []};
const $ = id => document.getElementById(id);

export async function createAccountStorage({cache = createAccountCache()} = {}) {
  const api = new URL('./api/account/', import.meta.url);
  let user = null;
  let snapshot;
  let reachable = false;
  let queue = Promise.resolve();
  let listener;
  let syncing = false;
  let offlineSnapshot = false;
  const generation = () => {
    try { return localStorage.getItem(signalKey); } catch { return null; }
  };
  const sessionGeneration = generation();
  let invalidated = false;
  function cacheCurrent() {
    if (!user || !snapshot || offlineSnapshot || invalidated) return;
    void cache.save({user, snapshot, generation:sessionGeneration}, () =>
      !invalidated && generation() === sessionGeneration).catch(() => {});
  }
  async function invalidate(notify = false) {
    invalidated = true;
    snapshot = undefined;
    if (notify) {
      try { localStorage.setItem(signalKey, crypto.randomUUID()); } catch {}
    }
    try { await cache.clear(); } catch {}
  }

  async function request(path, {method = 'GET', body, match, timeout = 15000} = {}) {
    let response;
    const headers = {};
    if (user) headers['X-Cafe-Account'] = user.id;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (match !== undefined) headers['If-None-Match'] = '"' + match + '"';
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (path === 'data' && method === 'PUT' && new Blob([payload]).size > MAX_ACCOUNT_BYTES) {
      throw Object.assign(new Error('合并后的账号资料超过 16 MiB，本次没有写入。请减少备份或豆袋照片后再试。'), {status: 413});
    }
    try {
      response = await fetch(new URL(path, api), {
        method, headers, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        signal: AbortSignal.timeout(timeout), body: payload,
      });
    } catch {
      throw Object.assign(new Error('无法确认服务器是否收到修改，请核对后重试。'), {network: true});
    }
    if (response.status === 304) return null;
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(value.message || (response.status === 413
      ? '资料超过 16 MB 的同步上限。' : '同步服务暂不可用，请稍后重试。')), {status: response.status});
    return value;
  }

  function localData() {
    const records = JSON.parse(localStorage.getItem(recordsKey));
    const recipes = JSON.parse(localStorage.getItem(recipesKey));
    return {records: Array.isArray(records) ? records : [], recipes: Array.isArray(recipes) ? recipes : []};
  }

  function saveLocal(before, after) {
    const records = before.records !== after.records ? JSON.stringify(after.records) : null;
    const recipes = before.recipes !== after.recipes ? JSON.stringify(after.recipes) : null;
    const previousRecipes = localStorage.getItem(recipesKey);
    if (recipes !== null) localStorage.setItem(recipesKey, recipes);
    try {
      if (records !== null) localStorage.setItem(recordsKey, records);
    } catch (error) {
      if (recipes !== null) {
        try {
          if (previousRecipes === null) localStorage.removeItem(recipesKey);
          else localStorage.setItem(recipesKey, previousRecipes);
        } catch {
          throw new Error('豆档未保存，冲煮方案已写入。请检查浏览器储存后重试。');
        }
      }
      throw error;
    }
  }

  function status(message) {
    $('account-status').textContent = message;
    $('account-open').textContent = user ? (offlineSnapshot ? '离线只读' : reachable && snapshot ? '已登录' : '同步待重试') : '账号';
    $('account-mode').textContent = user ? '账号 · ' + user.name + (offlineSnapshot ? ' · 离线只读' : '') : '本机模式';
  }

  function adopt(next) {
    if (invalidated || !next || (snapshot && next.revision < snapshot.revision)) return;
    const changed = snapshot?.revision !== next.revision;
    snapshot = next;
    if (changed) listener?.(next);
    cacheCurrent();
  }

  async function sync() {
    if (syncing || invalidated) return;
    syncing = true;
    try {
      if (user) {
        if (offlineSnapshot) {
          const checked = await request('session');
          if (checked.user?.id !== user.id) { await invalidate(true); location.reload(); return; }
          const next = await request('data'); // Reconnect always verifies and fetches the server revision.
          offlineSnapshot = false;
          snapshot = undefined; // The live server snapshot is authoritative after revalidation.
          adopt(next);
        } else adopt(await request('data', {match: snapshot?.revision}));
      }
      else {
        const session = await request('session');
        if (session.user) { location.reload(); return; }
      }
      reachable = true;
      status(user ? '已同步到服务器' : '登录后可在其他设备查看同一豆库。');
    } catch (error) {
      reachable = false;
      if (error.status === 401) { await invalidate(true); location.reload(); return; }
      status(offlineSnapshot ? '当前显示上次同步的账号资料，联网后可继续编辑。' : user ? '同步暂不可用。恢复连接后会自动更新。' : '暂时无法连接账号服务。');
    } finally { syncing = false; }
  }

  try {
    const session = await request('session', {timeout:4500});
    user = session.user ?? null;
    if (user) {
      const next = await request('data', {timeout:4500});
      adopt(next);
    } else {
      await cache.clear().catch(() => {});
    }
    reachable = true;
  } catch (error) {
    if (error.status === 401) {
      await cache.clear().catch(() => {});
      user = null;
    } else if (error.network || error.status >= 500) {
      const saved = await cache.read().catch(() => undefined);
      if (saved?.user && saved.snapshot && saved.generation === sessionGeneration &&
          generation() === sessionGeneration && (!user || saved.user.id === user.id)) {
        user = saved.user;
        snapshot = saved.snapshot;
        offlineSnapshot = true;
      }
    }
  }
  status(offlineSnapshot ? '当前显示上次同步的账号资料，联网后可继续编辑。' :
    user ? (snapshot ? '已同步到服务器' : '暂未读取到服务器资料。') :
    (reachable ? '登录后可在其他设备查看同一豆库。' : '暂时无法连接账号服务。'));

  function change(transform) {
    const run = async () => {
      if (invalidated) throw new Error('账号已切换，请重新打开豆档。');
      if (offlineSnapshot) throw new Error('账号资料当前为离线只读，联网同步后再保存。');
      if (!user) {
        const before = localData();
        const next = transform(before);
        saveLocal(before, next);
        return next;
      }
      try {
        adopt(await request('data', {match: snapshot?.revision}));
        const next = transform(snapshot);
        status('正在保存到服务器…');
        const write = {method:'PUT', body:{...next, revision:snapshot.revision, mutation:crypto.randomUUID()}};
        let saved;
        try { saved = await request('data', write); }
        catch (error) {
          if (!error.network || !navigator.onLine) throw error;
          saved = await request('data', write);
        }
        adopt(saved);
        reachable = true;
        status('已同步到服务器');
        return snapshot;
      } catch (error) {
        if (error.status === 401) { await invalidate(true); location.reload(); throw error; }
        if (error.status === 409) {
          try { adopt(await request('data')); } catch {}
        }
        if (error.network) reachable = false;
        status('这次修改未确认保存，请核对后重试。');
        throw error;
      }
    };
    if (!user && navigator.locks) return navigator.locks.request(recordsKey, run);
    const task = queue.then(run);
    queue = task.catch(() => {});
    return task;
  }

  function connect(onData) {
    listener = onData;
    window.addEventListener('storage', event => {
      if (event.key === signalKey) { invalidated = true; location.reload(); return; }
      if (!user && [recordsKey, recipesKey].includes(event.key)) {
        try { onData(localData()); } catch { status('暂时无法读取本机资料。'); }
      }
    });
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void sync();
    });
    setInterval(() => {
      if (user && !document.hidden) void sync();
    }, 15000);
  }

  function connectDialog(importLocal) {
    const dialog = $('account-dialog');
    const form = $('account-form');
    let mode = 'login';
    let busy = false;
    function draw() {
      const passwordMode = mode === 'password';
      $('account-credentials').hidden = !!user && !passwordMode;
      $('account-options').hidden = !user || passwordMode;
      $('account-name-field').hidden = passwordMode;
      $('account-name').disabled = passwordMode;
      $('account-new-field').hidden = !passwordMode;
      $('account-new').disabled = !passwordMode;
      $('account-password').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
      $('account-password').minLength = mode === 'register' ? 10 : 1;
      $('account-password-label').textContent = passwordMode ? '当前密码' : '密码';
      $('account-submit').textContent = {login:'登录', register:'注册并登录', password:'保存新密码'}[mode];
      $('account-switch').textContent = {login:'创建账号', register:'已有账号，去登录', password:'返回账号'}[mode];
      $('account-local-import').hidden = !user || !importLocal || offlineSnapshot;
    }
    function setMode(next) {
      mode = next;
      form.reset();
      $('account-feedback').textContent = '';
      draw();
    }
    async function perform(action, callback) {
      if (busy) return;
      busy = true;
      action.disabled = true;
      $('account-close').disabled = true;
      $('account-feedback').textContent = '';
      try { await callback(); }
      catch (error) { $('account-feedback').textContent = error.message; }
      finally { busy = false; action.disabled = false; $('account-close').disabled = false; }
    }
    $('account-open').onclick = () => {
      setMode('login');
      dialog.showModal();
      void sync();
    };
    $('account-close').onclick = () => { if (!busy) dialog.close(); };
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => form.reset());
    $('account-switch').onclick = () => {
      if (!busy) setMode(mode === 'login' ? 'register' : 'login');
    };
    $('account-password-open').onclick = () => setMode('password');
    form.onsubmit = event => {
      event.preventDefault();
      void perform($('account-submit'), async () => {
        await request(mode, {method:'POST',body:{
          name:$('account-name').value, password:$('account-password').value, newPassword:$('account-new').value,
        }});
        await invalidate(true);
        location.reload();
      });
    };
    $('account-logout').onclick = () => perform($('account-logout'), async () => {
      await request('logout', {method:'POST'});
      await invalidate(true);
      location.reload();
    });
    $('account-local-import').onclick = () => perform($('account-local-import'), async () => {
      const result = await importLocal(localData());
      $('account-feedback').textContent = result?.conflicts?.length ? '已导入不冲突的资料；跳过 ' + result.conflicts.length + ' 包同编号的不同版本，账号原记录不变。' : '本机资料已合并到账号。重复导入会跳过相同资料。';
    });
    draw();
  }

  return {
    user, change, connect, connectDialog,
    current: () => user ? snapshot ?? empty : localData(),
    deviceKey: key => user ? key + ':' + user.id : key,
  };
}
