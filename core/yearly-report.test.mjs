import test from 'node:test';
import assert from 'node:assert/strict';
import {buildYearlyStats, readReportStream} from './yearly-report.mjs';
import {saveTasting, readBackup, mergeBackup} from './journal.mjs';
import {validateRecipes} from './recipes.mjs';

const jan = new Date(2024, 0, 1).getTime();
const dec = new Date(2025, 0, 1).getTime() - 1;
const bean = {id:'bag', values:{name:'测试豆', weight:'250', remaining:'250', price:'62.5', roastDate:'2024-01-01'}};
const note = {id:'cup', at:jan, dose:15, rating:4, taste:{}, text:'', params:{equipment:'V60', recipe:'三段式', duration:'120', ratio:'1:15'}};

test('yearly statistics use entry dates for bags and local event dates for brews and tastings', () => {
  const unknown = saveTasting(bean, note, null);
  unknown.tastings.push({...note, id:'standalone', at:dec, params:{}}, {...note, id:'prior', at:jan-1});
  unknown.history.push({id:'cup', type:'brew', at:jan}, {id:'old', type:'brew', at:dec},
    {id:'undone', type:'brew', at:jan, voidedAt:jan+1}, {id:'next-year', type:'brew', at:dec+1});
  const result = buildYearlyStats([unknown, {...bean, id:'current', createdAt:jan},
    {...bean, id:'past', createdAt:jan-1}, {...bean, id:'next', createdAt:dec+1}], 2024);
  assert.equal(result.beanCount, 1);
  assert.equal(result.unknownYearCount, 1);
  assert.equal(result.totalCost, 62.5);
  assert.equal(result.brewCount, 2);
  assert.equal(result.tastingCount, 2);
  assert.deepEqual(result.topEquipments, ['V60']);
  assert.equal(result.earliestBrewTime, '2024-01-01');
  assert.equal(result.latestBrewTime, '2024-12-31');
});

test('yearly report includes consumption from beans with unknown entry dates', () => {
  const event = {type:'deduction', at:jan, grams:15.25, unitCost:.4};
  const stats = buildYearlyStats([{...bean, history:[
    event, {...event, at:dec, grams:7.5, unitCost:null},
    {...event, at:jan-1}, {...event, voidedAt:jan+1}, {...event, type:'adjustment'},
  ]}], 2024);
  assert.equal(stats.beanCount, 0);
  assert.equal(stats.unknownYearCount, 1);
  assert.equal(stats.brewCount, 0);
  assert.equal(stats.tastingCount, 0);
  assert.equal(stats.consumptionCount, 2);
  assert.equal(stats.consumedWeight, 22.75);
  assert.equal(stats.consumptionCost, 6.1);
  assert.equal(stats.unpricedConsumptionCount, 1);

  const unpriced = buildYearlyStats([{...bean, history:[{...event, unitCost:null}]}], 2024);
  assert.equal(unpriced.consumptionCost, null);
  assert.equal(unpriced.unpricedConsumptionCount, 1);
});

test('library snapshot includes undated beans and ranks use independently of entry dates', () => {
  const event = {type:'deduction', at:jan, grams:20, unitCost:null};
  const older = {...bean, id:'older', createdAt:jan-1,
    values:{...bean.values, name:'A', remaining:'0', origin:'巴拿马', roaster:'烘焙商甲'}};
  const unknown = {...bean, id:'unknown',
    values:{...bean.values, name:'B', remaining:'80.25', origin:'巴拿马', process:'水洗', variety:'瑰夏'},
    history:[event]};
  const stats = buildYearlyStats([older, unknown], 2024);
  assert.equal(stats.beanCount, 0);
  assert.equal(stats.libraryBeanCount, 2);
  assert.equal(stats.libraryInStockCount, 1);
  assert.equal(stats.libraryStockWeight, 80.25);
  assert.deepEqual(stats.libraryOrigins, [{label:'巴拿马', count:2}]);
  assert.deepEqual(stats.libraryRoasters, [{label:'烘焙商甲', count:1}]);
  assert.deepEqual(stats.libraryProcesses, [{label:'水洗', count:1}]);
  assert.deepEqual(stats.libraryVarieties, [{label:'瑰夏', count:1}]);
  assert.deepEqual(stats.topConsumedBeans, [{label:'B', grams:20}]);
});

test('v1 export restores entry date, both photos, brew, ratio, stock, and recipe; legacy dates stay unknown', () => {
  const photo = 'data:image/png;base64,AA==';
  const record = saveTasting({...bean, cover:photo, backCover:photo, createdAt:jan}, note, null);
  const recipe = {id:'recipe', name:'手冲', dose:15, water:225, stages:[{end:120, water:225}]};
  const file = JSON.stringify({format:'doudang', version:1, records:[record], recipes:[recipe]});
  const restored = mergeBackup([], readBackup(file));
  assert.equal(restored[0].createdAt, jan);
  assert.equal(restored[0].cover, photo);
  assert.equal(restored[0].backCover, photo);
  assert.equal(restored[0].tastings[0].params.ratio, '1:15');
  assert.equal(restored[0].values.remaining, '235');
  assert.deepEqual(buildYearlyStats(restored, 2024), buildYearlyStats([record], 2024));
  assert.deepEqual(mergeBackup(restored, readBackup(file)), restored);
  assert.deepEqual(validateRecipes(JSON.parse(file).recipes)[0].stages, recipe.stages);
  assert.equal(readBackup(JSON.stringify([bean]))[0].createdAt, undefined);
});

async function collect(input) {
  const bytes = new TextEncoder().encode(input);
  const body = new ReadableStream({start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }});
  let result = '';
  await readReportStream(body, content => { result += content; });
  return result;
}

test('report stream supports UTF-8 across packets, CRLF and an unterminated final line', async () => {
  assert.equal(await collect('data: {"content":"咖啡"}\r\n\r\ndata: {"done":true}'), '咖啡');
});

test('empty, interrupted and application-error report streams never signal completion', async () => {
  await assert.rejects(collect('data: {"done":true}\n'), /未生成正文/);
  await assert.rejects(collect('data: {"content":"部"}\n'), /传输中断/);
  await assert.rejects(collect('data: {"error":"服务暂不可用"}\n'), /服务暂不可用/);
});

test('yearly spend distinguishes missing prices, free bags and partial price coverage', () => {
  const withPrice = price => ({...bean, createdAt: jan, values: {...bean.values, price}});
  for (const [records, expected] of [
    [[withPrice('')], [0, null, null]],
    [[withPrice('0')], [1, 0, 0]],
    [[withPrice(''), withPrice('0'), withPrice('36')], [2, 36, 18]],
  ]) {
    const stats = buildYearlyStats(records, 2024);
    assert.deepEqual([stats.pricedBeanCount, stats.totalCost, stats.avgPrice], expected);
  }
});

test('archived beans remain in the year and consumed weight but not current inventory', () => {
  const year = 2025;
  const at = new Date(year,5,10).getTime();
  const archived = {id:'archive',archivedAt:at+2,createdAt:at,values:{name:'测试豆',weight:'100',remaining:'84'},
    history:[{id:'note',at:at+1,type:'deduction',grams:16,before:100,after:84}]};
  const stats = buildYearlyStats([archived],year);
  assert.equal(stats.beanCount,1);
  assert.equal(stats.consumedWeight,16);
  assert.equal(stats.libraryBeanCount,0);
  assert.equal(stats.libraryStockWeight,0);
});
