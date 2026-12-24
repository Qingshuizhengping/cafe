import webPush from 'web-push';
import {createHash} from 'node:crypto';

const formatter = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
export function chinaClock(now = Date.now()) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(now)).map(({type,value})=>[type,value]));
  return {date:parts.year+'-'+parts.month+'-'+parts.day,hour:Number(parts.hour),minute:Number(parts.minute)};
}
const DAY=86400000;
const fail=(status,message)=>Object.assign(new Error(message),{status});
export function dueBeans(records, date) {
  const today=Date.parse(date);
  if (!Array.isArray(records)||!Number.isFinite(today)) return [];
  const result=[];
  for (const bean of records) {
    const v=bean?.values;
    if (!v || !(Number(v.remaining)>0) || ['冷冻','在途'].includes(v.storage)) continue;
    const raw=Date.parse(v.roastDate);
    if (!Number.isFinite(raw) || new Date(raw).toISOString().slice(0,10)!==v.roastDate) continue;
    const start=v.rest==null||v.rest===''?7:Number(v.rest);
    const end=v.freshDays==null||v.freshDays===''?60:Number(v.freshDays);
    if (!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<start) continue;
    const age=Math.round((today-raw)/DAY);
    if(age<0) continue;
    // One day per milestone, not a repeated reminder every day a bean is ready.
    const kind=age===Math.ceil(start)?'ready':age===Math.ceil(end)-3&&age>=start&&age<=end?'ending':null;
    if (kind) result.push({id:String(bean.id),name:String(v.name??'咖啡豆').trim().slice(0,70)||'咖啡豆',kind});
  }
  return result;
}
export function reminderPayload(beans,date,slot) {
  const ready=beans.filter(x=>x.kind==='ready'),ending=beans.filter(x=>x.kind==='ending');
  const part=(items,ending)=>items.length===1?items[0].name+(ending?'距参考赏味期结束还有 3 天':'已进入参考赏味期'):items.length?items.length+' 款咖啡豆'+(ending?'即将结束参考赏味期':'已进入参考赏味期'):'';
  return {title:'豆档 · 赏味期提醒',body:[part(ready,false),part(ending,true)].filter(Boolean).join('；')+'。',beanId:beans.length===1?beans[0].id:null,tag:'doudang-reminder-'+date+'-'+slot};
}
function validateSubscription(raw) {
  if (!raw || typeof raw.endpoint!=='string'|| raw.endpoint.length>2048) throw fail(400,'通知订阅无效。');
  let url;try{url=new URL(raw.endpoint);}catch{throw fail(400,'通知订阅地址无效。');}
  const h=url.hostname.toLowerCase();
  const allowed=h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h==='web.push.apple.com'||h.endsWith('.push.apple.com')||h==='notify.windows.com'||h.endsWith('.notify.windows.com');
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||!allowed) throw fail(400,'暂不支持此浏览器的通知服务。');
  const validKey=(value,len)=>typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value)&&Buffer.from(value,'base64url').length===len;
  const p256dh=raw.keys?.p256dh,auth=raw.keys?.auth;
  if(!validKey(p256dh,65)||Buffer.from(p256dh,'base64url')[0]!==4||!validKey(auth,16)) throw fail(400,'通知加密密钥无效。');
  return {endpoint:url.href,keys:{p256dh,auth}};
}

export function createReminderService({db, publicKey, privateKey, subject, sender, now=Date.now}) {
  const configured=Boolean(publicKey&&(sender||privateKey&&subject));
  if(configured&&!sender) sender=(subscription,payload)=>webPush.sendNotification(subscription,JSON.stringify(payload),{
    vapidDetails:{publicKey,privateKey,subject}, TTL:3600,urgency:'normal',timeout:15000
  });
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminder_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0, last_visit_date TEXT
    );
    CREATE TABLE IF NOT EXISTS reminder_subscriptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_token TEXT NOT NULL, subscription TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reminder_by_user ON reminder_subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS reminder_by_session ON reminder_subscriptions(session_token);
    CREATE TABLE IF NOT EXISTS reminder_deliveries (
      subscription_id TEXT NOT NULL, day TEXT NOT NULL, slot INTEGER NOT NULL,
      PRIMARY KEY (subscription_id,day,slot)
    );
  `);
  const get=db.prepare('SELECT enabled,last_visit_date FROM reminder_preferences WHERE user_id=?');
  const preferences=db.prepare('INSERT INTO reminder_preferences(user_id,enabled) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled');
  const visit=db.prepare('INSERT INTO reminder_preferences(user_id,last_visit_date) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_visit_date=excluded.last_visit_date');
  const lookup=db.prepare('SELECT id FROM reminder_subscriptions WHERE user_id=? AND session_token=? LIMIT 1');
  const byId=db.prepare('SELECT id FROM reminder_subscriptions WHERE id=? AND user_id=?');
  const count=db.prepare('SELECT count(*) n FROM reminder_subscriptions WHERE user_id=?');
  const upsert=db.prepare('INSERT INTO reminder_subscriptions(id,user_id,session_token,subscription,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,session_token=excluded.session_token,subscription=excluded.subscription,created_at=excluded.created_at');
  const remove=db.prepare('DELETE FROM reminder_subscriptions WHERE id=?');
  const removeSession=db.prepare('DELETE FROM reminder_subscriptions WHERE session_token=?');
  const prune=db.prepare('DELETE FROM reminder_subscriptions WHERE session_token NOT IN (SELECT token FROM sessions WHERE expires>?)');
  const pruneDelivery=db.prepare('DELETE FROM reminder_deliveries WHERE day<?');
  const candidates=db.prepare(`SELECT rs.id,rs.user_id,rs.subscription,u.data FROM reminder_subscriptions rs
    JOIN reminder_preferences rp ON rp.user_id=rs.user_id AND rp.enabled=1
    JOIN sessions s ON s.token=rs.session_token AND s.user_id=rs.user_id AND s.expires>?
    JOIN users u ON u.id=rs.user_id`);
  const claim=db.prepare('INSERT OR IGNORE INTO reminder_deliveries VALUES(?,?,?)');
  function status(userId,token) {
    return {configured,enabled:!!get.get(userId)?.enabled,subscribed:!!lookup.get(userId,token),publicKey:configured?publicKey:null};
  }
  function subscribe(userId,token,body) {
    if(!configured) throw fail(503,'服务器暂未配置系统推送。');
    const sub=validateSubscription(body?.subscription);
    const id=createHash('sha256').update(sub.endpoint).digest('hex');
    db.transaction(()=>{
      prune.run(now());
      if(!byId.get(id,userId)&&count.get(userId).n>=12) throw fail(429,'已达到通知设备数量上限。请退出旧设备后重试。');
      upsert.run(id,userId,token,JSON.stringify(sub),now());
      preferences.run(userId,1);
    })();
    return status(userId,token);
  }
  function setEnabled(userId,token,enabled) {
    if(enabled!==false) throw fail(400,'开启通知需先授权并订阅本设备。');
    preferences.run(userId,0);
    return status(userId,token);
  }
  let busy=false;
  async function tick(time=now()) {
    const {date,hour,minute}=chinaClock(time);
    if(!configured||busy||![9,18].includes(hour)||minute>=5) return {sent:0};
    busy=true;
    let sent=0,failed=0;
    try {
      prune.run(time);
      pruneDelivery.run(new Date(Date.parse(date)-14*DAY).toISOString().slice(0,10));
      for (const row of candidates.all(time)) {
        const p=get.get(row.user_id);
        if(!p?.enabled||(hour===18&&p.last_visit_date===date)) continue;
        let beans;try{beans=dueBeans(JSON.parse(row.data).records,date);}catch{continue;}
        if(!beans.length||!claim.run(row.id,date,hour).changes) continue;
        try { await sender(JSON.parse(row.subscription),reminderPayload(beans,date,hour));sent++; }
        catch(error) {
          failed++;
          if([404,410].includes(error.statusCode)) remove.run(row.id);
        }
      }
      return {sent,failed};
    } finally {busy=false;}
  }
  return {status,subscribe,setEnabled,visit(userId){visit.run(userId,chinaClock(now()).date);},logout(token){removeSession.run(token);},tick,configured};
}
