import test from 'node:test';
import assert from 'node:assert/strict';
import {todayBrew} from './today-brew.mjs';
import {localDate} from './journal.mjs';

const now = new Date(2026, 11, 7, 12);
function bean(id, age, more = {}) {
  const date = new Date(now);
  date.setDate(date.getDate() - age);
  return {id, values:{roastDate:localDate(date), remaining:'100', ...more}};
}

test('only includes available beans inside their own flavor window', () => {
  const ready = bean('ready', 15);
  const candidates = [
    bean('no-stock', 7, {remaining:'0'}), bean('resting', 6), bean('no-date', 7, {roastDate:''}),
    bean('frozen', 7, {storage:'冷冻'}), bean('shipping', 7, {storage:'在途'}),
    bean('future', -1), bean('expired', 61), ready,
  ];
  const result = todayBrew(candidates, now);
  assert.equal(result.pick.record, ready);
  assert.deepEqual(result.fresh, []);
  assert.deepEqual(todayBrew(candidates.slice(0, -1), now), {pick:undefined,fresh:[]});
});

test('newly ready reminder includes the first three local calendar dates and respects 0-day rest', () => {
  const list = [
    bean('today',7), bean('yesterday',8), bean('two-days',9),
    bean('three-days',10), bean('custom',0,{rest:'0',freshDays:'0'}),
    bean('not-yet',7,{rest:'8'}),
  ];
  const {fresh} = todayBrew(list, now);
  assert.deepEqual(fresh.map(item=>item.record.id), ['custom','today','yesterday','two-days']);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate()+1);
  assert.deepEqual(todayBrew(list,tomorrow).fresh.map(item=>item.record.id), ['not-yet','today','yesterday']);
});

test('recommends nearing end, then low stock, then newly ready', () => {
  const list = [bean('normal', 20), bean('fresh', 7), bean('last-cup', 16, {remaining:'25'}), bean('ends-soon', 57)];
  assert.equal(todayBrew(list, now).pick.record.id, 'ends-soon');
  assert.equal(todayBrew(list.slice(0,3), now).pick.record.id, 'last-cup');
  assert.equal(todayBrew(list.slice(0,2), now).pick.record.id, 'fresh');
});
