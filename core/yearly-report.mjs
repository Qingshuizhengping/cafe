import {consumptionEvents, localDate, summarizeConsumption, units} from './journal.mjs?v=11';

function reportLabel(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
}

function ranked(values) {
  const counts = new Map();
  for (const raw of values) {
    const label = reportLabel(raw);
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
}

export function buildYearlyStats(records, year) {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const inYear = at => Number.isFinite(at) && at >= start && at < end;
  const beans = records.filter(record => inYear(record.createdAt));
  const now = Date.now();
  const consumptionHistory = consumptionEvents(records).filter(event => inYear(event.at) && event.at <= now);
  const consumption = summarizeConsumption(consumptionHistory);
  const consumedByBean = new Map();
  for (const event of consumptionHistory) {
    consumedByBean.set(event.beanId, (consumedByBean.get(event.beanId) ?? 0) + units(event.grams));
  }
  const active = records.filter(record => !record.archivedAt);
  const stockBy = key => ranked(active.map(record => record.values[key])).slice(0, 5)
    .map(([label, count]) => ({label, count}));
  const unknownYearCount = records.filter(record => !Number.isFinite(record.createdAt)).length;
  const preferences = key => ranked(beans.map(record => record.values[key]));
  const priced = beans.filter(({values}) => values.price != null && String(values.price).trim() !== '' && Number.isFinite(Number(values.price)));
  const totalCost = priced.reduce((sum, {values}) => sum + Number(values.price), 0);
  const tastings = [];
  const brewTimes = [];
  const equipment = [];
  for (const record of records) {
    const brewIds = new Set();
    for (const note of record.tastings ?? []) {
      if (!inYear(note.at)) continue;
      tastings.push(note);
      if (!note.params?.duration && !note.params?.recipe) continue;
      brewTimes.push(note.at);
      brewIds.add(note.id);
      brewIds.add('tasting:' + note.id);
      equipment.push(note.params.equipment);
    }
    for (const event of record.history ?? []) {
      if (event.type === 'brew' && !event.voidedAt && inYear(event.at) && !brewIds.has(event.id)) brewTimes.push(event.at);
    }
  }
  brewTimes.sort((a, b) => a - b);
  const rated = tastings.filter(note => note.rating > 0);
  const roaster = preferences('roaster')[0];
  const top = key => preferences(key).slice(0, 3).map(([label]) => label);
  const rounded = n => Math.round(n * 100) / 100;
  return {
    ...consumption,
    libraryBeanCount: active.length,
    libraryInStockCount: active.filter(record => units(record.values.remaining) > 0).length,
    libraryStockWeight: active.reduce((sum, record) => sum + (units(record.values.remaining) || 0), 0) / 100,
    libraryOrigins: stockBy('origin'),
    libraryRoasters: stockBy('roaster'),
    libraryProcesses: stockBy('process'),
    libraryVarieties: stockBy('variety'),
    topConsumedBeans: records.filter(record => consumedByBean.has(record.id))
      .sort((a,b) => consumedByBean.get(b.id) - consumedByBean.get(a.id)).slice(0, 5)
      .map(record => ({label: reportLabel(record.values.name), grams: consumedByBean.get(record.id) / 100})),
    consumptionCost: consumption.consumptionCost === null ? null : rounded(consumption.consumptionCost),
    beanCount: beans.length, unknownYearCount, tastingCount: tastings.length,
    totalWeight: rounded(beans.reduce((sum, {values}) => sum + (Number(values.weight) || 0), 0)),
    pricedBeanCount: priced.length,
    totalCost: priced.length ? rounded(totalCost) : null,
    avgPrice: priced.length ? rounded(totalCost / priced.length) : null,
    favoriteRoaster: roaster?.[0] ?? '', favoriteRoasterCount: roaster?.[1] ?? 0,
    topOrigins: top('origin'), topVarieties: top('variety'), topProcesses: top('process'),
    roastPreference: preferences('roast')[0]?.[0] ?? '', brewCount: brewTimes.length,
    topEquipments: ranked(equipment).slice(0, 3).map(([label]) => label),
    earliestBrewTime: brewTimes.length ? localDate(new Date(brewTimes[0])) : '',
    latestBrewTime: brewTimes.length ? localDate(new Date(brewTimes.at(-1))) : '',
    avgRating: rated.length ? rounded(rated.reduce((sum, note) => sum + note.rating, 0) / rated.length) : 0,
  };
}

// The Worker emits one JSON payload per SSE event, followed by an explicit done event.
export async function readReportStream(body, onContent) {
  if (!body) throw new Error('报告服务未返回内容。');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let received = false;
  let done = false;
  function consume(line) {
    if (done || !line.startsWith('data:')) return;
    const message = JSON.parse(line.slice(5).trim());
    if (message.error) throw new Error(String(message.error));
    if (typeof message.content === 'string' && message.content.length) {
      if (message.content.trim()) received = true;
      onContent(message.content);
    }
    if (message.done === true) done = true;
  }
  try {
    while (!done) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, {stream: true});
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) consume(line.trimEnd());
      if (chunk.done) {
        consume(buffer.trimEnd());
        break;
      }
    }
    if (!done) throw new Error('报告传输中断，请重试。');
    if (!received) throw new Error('报告服务未生成正文，请重试。');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
