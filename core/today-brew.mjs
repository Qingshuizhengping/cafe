import {flavorState, roastAge, units} from './journal.mjs?v=10';

export function todayBrew(records, now = new Date()) {
  const ready = [];
  for (const record of records) {
    const {values} = record;
    const remaining = units(values.remaining);
    if (!Number.isFinite(remaining) || remaining <= 0 || flavorState(values, now).key !== 'ready') continue;
    const age = roastAge(values.roastDate, now);
    const start = values.rest === '' || values.rest == null ? 7 : Number(values.rest);
    const end = values.freshDays === '' || values.freshDays == null ? 60 : Number(values.freshDays);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) continue;
    const since = age - start;
    const left = end - age;
    ready.push({record, remaining, since, left, fresh: since >= 0 && since < 3, low: remaining <= 2500});
  }
  const priority = item => item.left <= 3 ? 0 : item.low ? 1 : item.fresh ? 2 : 3;
  const pick = [...ready].sort((a, b) => priority(a) - priority(b) || a.left - b.left || a.remaining - b.remaining)[0];
  const fresh = ready.filter(item => item.fresh).sort((a, b) => a.since - b.since || a.left - b.left);
  return {pick, fresh};
}
