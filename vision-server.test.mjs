import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import sharp from 'sharp';
import {createVisionServer} from './vision-server.mjs';
import {readReportStream} from './core/yearly-report.mjs';

const pixel = () => sharp({create: {width: 1, height: 1, channels: 3, background: 'white'}});
const jpeg = await pixel().jpeg().toBuffer();
const png = await pixel().png().toBuffer();

async function serve(t, reply, options = {}) {
  const calls = [];
  const server = createVisionServer(
    {baseUrl: 'https://example.test/v1', model: 'glm-test', apiKey: 'test-key', ...options},
    async (url, options) => {
      calls.push({url, body: JSON.parse(options.body)});
      if (typeof reply === 'function') return reply(calls.at(-1).body);
      return {ok: true, json: async () => ({choices: [{message: {content: reply}}]})};
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return {url: 'http://127.0.0.1:' + server.address().port + '/api/vision', calls};
}

test('vision API forwards deterministic JSON-mode requests and keeps legacy single fields', async (t) => {
  const {url, calls} = await serve(t, '{"beans":[{"name":"阿洛","weight":60}]}');
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'image/jpeg'},
    body: jpeg,
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.fields.remaining, '60');
  assert.equal(result.beans.length, 1);
  assert.equal(calls[0].body.temperature, 0);
  assert.deepEqual(calls[0].body.response_format, {type: 'json_object'});
  assert.match(calls[0].body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
});

test('small PNG inputs remain PNG and multiple beans reach the client', async (t) => {
  const {url, calls} = await serve(t, '[{"name":"A","weight":60},{"name":"B","capacity":"0.25kg"}]');
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'image/png'},
    body: png,
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).beans[1].fields.weight, '250');
  assert.match(calls[0].body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
});

test('MIME mismatches and unsupported formats never call the model', async (t) => {
  const {url, calls} = await serve(t, '{}');
  for (const type of ['image/jpeg', 'image/svg+xml']) {
    const response = await fetch(url, {method: 'POST', headers: {'Content-Type': type}, body: '<svg/>'});
    assert([400, 415].includes(response.status));
  }
  for (const body of [Buffer.from([255, 216, 255]), jpeg.subarray(0, -10), png]) {
    const response = await fetch(url, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body});
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
});

test('malformed model output fails safely and empty recognition remains a valid result', async (t) => {
  const broken = await serve(t, 'not json');
  const response = await fetch(broken.url, {
    method: 'POST',
    headers: {'Content-Type': 'image/jpeg'},
    body: jpeg,
  });
  assert.equal(response.status, 502);
  const empty = await serve(t, '{"beans":[]}');
  const noFields = await fetch(empty.url, {
    method: 'POST',
    headers: {'Content-Type': 'image/jpeg'},
    body: jpeg,
  });
  assert.deepEqual((await noFields.json()).beans, []);
});

test('the service permits five in-flight images and rejects a sixth without calling the model', async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let started = 0;
  const server = createVisionServer(
    {baseUrl: 'https://example.test/v1', model: 'glm-test', apiKey: 'test-key'},
    async () => {
      started++;
      await gate;
      return {
        ok: true,
        json: async () => ({choices: [{message: {content: '{"name":"豆","weight":60}'}}]}),
      };
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    release();
    return new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/vision';
  const send = () =>
    fetch(url, {
      method: 'POST',
      headers: {'Content-Type': 'image/jpeg'},
      body: jpeg,
    });
  const requests = Array.from({length: 5}, send);
  for (let attempt = 0; started < 5 && attempt < 100; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(started, 5);
  const sixth = await send();
  assert.equal(sixth.status, 429);
  assert.equal(started, 5);
  release();
  for (const response of await Promise.all(requests)) assert.equal(response.status, 200);
});

test('a source cannot exhaust the global budget or spoof a proxy header in direct mode', async (t) => {
  const direct = await serve(t, '{"beans":[]}');
  const proxied = await serve(t, '{"beans":[]}', {trustLoopbackProxy: true});
  const post = (url, ip) => fetch(url, {
    method: 'POST', headers: {'Content-Type': 'image/jpeg', 'X-Real-IP': ip}, body: jpeg,
  });
  for (let index = 1; index <= 20; index++) {
    assert.equal((await post(direct.url, '192.0.2.' + index)).status, 200);
    assert.equal((await post(proxied.url, '192.0.2.1')).status, 200);
  }
  assert.equal((await post(direct.url, '192.0.2.21')).status, 429);
  assert.equal((await post(proxied.url, '192.0.2.1')).status, 429);
  for (let index = 2; index <= 6; index++) {
    for (let count = 0; count < 20; count++) assert.equal((await post(proxied.url, '192.0.2.' + index)).status, 200);
  }
  assert.equal((await post(proxied.url, '192.0.2.7')).status, 429);
  assert.equal(proxied.calls.length, 120);
});

test('yearly report validates input and streams generated text using the configured report model', async (t) => {
  const {url, calls} = await serve(t, () => new Response(
    'data: {"choices":[{"delta":{"content":"年度解读"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    {headers: {'content-type': 'text/event-stream'}},
  ), {reportModel: 'glm-5.3-flash'});
  const endpoint = new URL('/api/yearly-report', url);
  const send = body => fetch(endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'}, body});
  assert.equal((await send('null')).status, 400);
  assert.equal((await send(JSON.stringify({year: 2025, stats: {text: 'a'.repeat(17000)}}))).status, 413);
  for (const stats of [
    {}, {extra: 'unexpected'}, {beanCount: -1}, {beanCount: '1'}, {avgRating: 5.5},
    {topOrigins: ['a'.repeat(121)]}, {topOrigins: ['a', 'b', 'c', 'd']},
    {latestBrewTime: '2025-02-29'}, {beanCount: 1, pricedBeanCount: 2},
    {consumptionCount: 1, unpricedConsumptionCount: 2}, {consumedWeight: -1},
    {libraryOrigins: [{label:'巴拿马', count:'1'}]}, {topConsumedBeans:[{label:'样例', grams:60, extra:1}]},
  ]) {
    assert.equal((await send(JSON.stringify({year: 2025, stats}))).status, 400);
  }
  assert.equal(calls.length, 0);
  const stats = {beanCount: 0, unknownYearCount: 1, totalCost: null,
    consumptionCount: 2, consumedWeight: 37, consumptionCost: 6.25, unpricedConsumptionCount: 1,
    libraryBeanCount:1, libraryOrigins:[{label:'巴拿马', count:1}], topConsumedBeans:[{label:'样例', grams:37}]};
  const response = await send(JSON.stringify({year: 2025, stats}));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  let text = '';
  await readReportStream(response.body, part => { text += part; });
  assert.equal(text, '年度解读');
  assert.deepEqual(JSON.parse(calls[0].body.messages[1].content), {year: 2025, stats});
  assert.equal(calls[0].body.model, 'glm-5.3-flash');
  assert.deepEqual(calls[0].body.thinking, {type:'enabled'});
  assert.equal(calls[0].body.reasoning_effort, 'low');
  assert.equal(calls[0].body.stream, true);
});

test('yearly report concurrency and source limits do not affect photo recognition', async (t) => {
  const available = Promise.withResolvers();
  const started = Promise.withResolvers();
  let reports = 0;
  const {url} = await serve(t, async ({stream}) => {
    if (!stream) return Response.json({choices: [{message: {content: '{"beans":[]}'}}]});
    if (++reports === 2) started.resolve();
    await available.promise;
    return new Response('data: {"choices":[{"delta":{"content":"报告"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      {headers: {'content-type': 'text/event-stream'}});
  });
  const report = () => fetch(new URL('/api/yearly-report', url), {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({year: 2025, stats: {beanCount: 1}}),
  });
  const recognize = () => fetch(url, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body: jpeg});
  const pending = [report(), report()];
  try {
    await started.promise;
    assert.equal((await report()).status, 429);
    assert.equal((await recognize()).status, 200);
  } finally {
    available.resolve();
  }
  for (const response of await Promise.all(pending)) assert.equal(await response.text().then(text => text.includes('"done":true')), true);
  for (let index = 0; index < 2; index++) {
    const response = await report();
    assert.equal(response.status, 200);
    await response.text();
  }
  assert.equal((await report()).status, 429);
  assert.equal((await recognize()).status, 200);
});
