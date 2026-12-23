import test from 'node:test';
import assert from 'node:assert/strict';
import {spatialSelection,spatialWindow,spatialFacts,spatialSpring,spatialFling,spatialPose,readSpatialView,saveSpatialView} from './spatial-archive.mjs';
const beans=[{id:'a'},{id:'b'},{id:'c'}];
test('空间豆仓保持选中的真实豆档，筛选移除后安全回退',()=>{
 assert.equal(spatialSelection(beans,'b',0),1);
 assert.equal(spatialSelection(beans,'missing',100),2);
 assert.equal(spatialSelection([],null,5),-1);
 assert.equal(spatialSelection(beans,null,-1),0);
});
test('仅渲染选中卡片附近可见记录并限制 DOM 数量',()=>{
 assert.deepEqual(spatialWindow(3,0),[0,1,2]);
 assert.equal(spatialWindow(1000,500).length,15);
 assert.deepEqual(spatialWindow(0,-1),[]);
});
test('从原数据得到养豆时间、库存、最近冲煮，不虚构字段',()=>{
 const record={values:{name:'南风来信',remaining:'120',weight:'200',roastDate:'2026-12-11',flavors:'柠檬、白花、红茶',price:'80'},tastings:[
 {at:100,dose:15,params:{water:240,equipment:'V60'}},{at:50,dose:18,params:{water:270}}]};
 const result=spatialFacts(record,new Date(2026,11,23));
 assert.equal(result.age,12);assert.equal(result.remaining,120);assert.equal(result.cost,.4);
 assert.equal(result.equipment,'V60');assert.equal(result.ratio,'1:16');assert.equal(result.notes.length,2);
 assert.equal(spatialFacts({values:{name:'未填写',remaining:'0',weight:'250'}}).age,null);
 assert.equal(spatialFacts({values:{name:'未填写',remaining:'0',weight:'250'}}).last,undefined);
});

test('卡片弹簧逐帧运动并收敛，不依赖帧率',()=>{
 let x=0,v=0;
 const first=spatialSpring(x,v,1,1/60);
 assert.ok(first.position>0&&first.position<.15);
 for(let i=0;i<60;i++){const next=spatialSpring(x,v,1,1/60);x=next.position;v=next.velocity;}
 assert.ok(Math.abs(x-1)<.001);
 const full=spatialSpring(0,0,1,1);assert.ok(Math.abs(full.position-x)<1e-8);
 const interrupt=spatialSpring(.4,2,-1,.05);assert.ok(interrupt.position!==-1&&interrupt.position<.4);
});
test('滑动惯性吸附有限、边缘不越界，连续姿态没有跳变',()=>{
 assert.equal(spatialFling(4.72,0,4,10),5);
 assert.equal(spatialFling(7,50,4,10),6);
 assert.equal(spatialFling(-1,-30,0,10),0);
 assert.equal(spatialFling(20,20,9,10),9);
 const center=spatialPose(0),near=spatialPose(.01);
 assert.equal(center.focus,1);assert.ok(near.focus>.98);assert.ok(Math.abs(near.angle-center.angle)<2);assert.ok(Math.abs(near.position-center.position)<=.011);
});
test('首次进入列表，退出前切换空间或列表均在下次读取时恢复',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 assert.equal(readSpatialView(storage),'list');
 assert.equal(saveSpatialView('spatial',storage),'spatial');
 assert.equal(readSpatialView(storage),'spatial');
 assert.equal(saveSpatialView('list',storage),'list');
 assert.equal(readSpatialView(storage),'list');
 assert.equal(saveSpatialView('invalid',storage),'list');
 const blocked={getItem(){throw Error('storage blocked')},setItem(){throw Error('storage blocked')}};
 assert.equal(readSpatialView(blocked),'list');
 assert.equal(saveSpatialView('spatial',blocked),'spatial');
});
