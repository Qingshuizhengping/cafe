import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID,createECDH,randomBytes} from 'node:crypto';
import {createAccountServer} from './account-server.mjs';
import {chinaClock,dueBeans,reminderPayload} from './reminder-server.mjs';

const bean=(id,values={})=>({id,values:{name:id,weight:'100',remaining:'50',roastDate:'2026-12-17',rest:'7',freshDays:'60',storage:'常温',...values}});
test('赏味期只在入期当天和结束前三天提醒，有余量且非冷冻、非在途',()=>{
  const records=[bean('入期'),bean('将结束',{roastDate:'2026-12-14',rest:'3',freshDays:'13'}),
    bean('已空',{remaining:'0'}),bean('冷冻',{storage:'冷冻'}),bean('在途',{storage:'在途'}),
    bean('过去',{roastDate:'2026-12-16'}),bean('未来',{roastDate:'2026-12-18'}),
    bean('无日期',{roastDate:''}),bean('错误日期',{roastDate:'2026-11-31'})];
  assert.deepEqual(dueBeans(records,'2026-12-24').map(({id,kind})=>[id,kind]),[['入期','ready'],['将结束','ending']]);
  assert.equal(reminderPayload(dueBeans(records,'2026-12-24'),'2026-12-24',9).beanId,null);
  assert.equal(reminderPayload(dueBeans([records[0]],'2026-12-24'),'2026-12-24',9).beanId,'入期');
  assert.deepEqual(chinaClock(Date.parse('2026-12-24T01:00:00Z')),{date:'2026-12-24',hour:9,minute:0});
  assert.deepEqual(chinaClock(Date.parse('2026-12-23T16:00:00Z')),{date:'2026-12-24',hour:0,minute:0});
});

test('09点发送、18点当天访问则跳过；跨设备、关闭、权限、重复和退出登录',async t=>{
  let clock=Date.parse('2026-12-24T01:00:00Z'); const sent=[];
  const origin='https://cafe.test';
  const server=createAccountServer({databasePath:':memory:',origin,reminders:{publicKey:'test-public',sender:async(sub,data)=>{sent.push({endpoint:sub.endpoint,data});},now:()=>clock,schedule:false}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/api/account/';
  const api=(route,session,method='GET',body,headers={})=>fetch(base+route,{method,headers:{Origin:origin,
    ...(session?{Cookie:session.cookie,'X-Cafe-Account':session.id}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
  const sign=async(name,mode='register')=>{
    const r=await api(mode,null,'POST',{name,password:'test coffee password'});
    assert.equal(r.status,mode==='register'?201:200);
    return {id:(await r.json()).user.id,cookie:r.headers.get('set-cookie').split(';')[0]};
  };
  const alice=await sign('alice'),aliceDesktop=await sign('alice','login'),aliceOther=await sign('alice','login'),bob=await sign('bob'),carol=await sign('carol');
  const save=async(session,id,remaining='50',revision=0)=>assert.equal((await api('data',session,'PUT',{revision,mutation:randomUUID(),records:[bean(id,{remaining})],recipes:[]})).status,200);
  await save(alice,'豆A');await save(bob,'豆B');await save(carol,'豆C');
  const ecdh=createECDH('prime256v1');ecdh.generateKeys();
  const sub=name=>({endpoint:'https://fcm.googleapis.com/fcm/send/'+name,keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}});
  const enroll=async(session,name)=>{const r=await api('reminders/subscribe',session,'POST',{subscription:sub(name)});assert.equal(r.status,200);assert.equal((await r.json()).enabled,true)};
  assert.equal((await api('reminders',null)).status,401);
  assert.equal((await api('reminders/subscribe',alice,'POST',{subscription:{...sub('bad'),endpoint:'https://127.0.0.1/private'}})).status,400);
  assert.equal((await api('reminders/subscribe',bob,'POST',{subscription:sub('bad')},{Origin:'https://evil.test'})).status,403);
  assert.equal((await api('reminders',bob,'GET',undefined,{'X-Cafe-Account':alice.id})).status,401);
  await enroll(alice,'alice-phone');await enroll(aliceDesktop,'alice-desktop');await enroll(bob,'bob-phone');await enroll(carol,'carol-phone');
  // Even visit before 9 does not suppress morning.
  clock=Date.parse('2026-12-24T00:50:00Z');
  assert.equal((await api('reminders/visit',aliceOther,'POST')).status,200);
  assert.equal((await server.runReminderTick(clock)).sent,0);
  clock=Date.parse('2026-12-24T01:00:00Z');assert.equal((await server.runReminderTick(clock)).sent,4);
  assert.equal((await server.runReminderTick(clock)).sent,0);
  assert.deepEqual(sent.map(x=>x.data.beanId).sort(),['豆A','豆A','豆B','豆C'].sort());
  // Global off, including earlier subscribed devices.
  assert.equal((await api('reminders',carol,'PUT',{enabled:false})).status,200);
  clock=Date.parse('2026-12-24T10:00:00Z');
  assert.equal((await server.runReminderTick(clock)).sent,1);
  assert.equal(sent.at(-1).data.beanId,'豆B');
  assert.equal((await server.runReminderTick(clock)).sent,0);
  assert.equal((await api('reminders',carol)).status,200);
  assert.equal((await (await api('reminders',carol)).json()).enabled,false);
  assert.equal((await api('logout',bob,'POST')).status,200);
  assert.equal((await api('reminders',bob)).status,401);
});
