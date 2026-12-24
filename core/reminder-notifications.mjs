const $=id=>document.getElementById(id);
function decodeKey(value){
  const s=value.replace(/-/g,'+').replace(/_/g,'/');
  return Uint8Array.from(atob(s+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
}
const dateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
export function installReminderSettings(account,{openBean,openLibrary}) {
  const toggle=$('reminder-switch'),activate=$('reminder-device'),detail=$('reminder-status');
  let state=null,busy=false,marking=false,lastVisit='',refreshing=false,generation=0;
  const support=Boolean(window.isSecureContext&&navigator.serviceWorker&&window.PushManager&&window.Notification);
  const permission=()=>support?Notification.permission:'unsupported';
  const api=new URL('../api/account/',import.meta.url);
  async function request(path,method='GET',body){
    if(!account.user) throw Error('请先登录账号。');
    const r=await fetch(new URL(path,api),{method,credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'X-Cafe-Account':account.user.id,...(body!==undefined?{'Content-Type':'application/json'}:{})},
      ...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
    const value=await r.json().catch(()=>({}));
    if(!r.ok) throw Error(value.message||'通知服务暂不可用。');
    return value;
  }
  function render(message){
    const enabled=!!state?.enabled;
    toggle.setAttribute('aria-checked',String(enabled));
    toggle.disabled=busy||!account.user||!state||(!enabled&&(!support||!state.configured||permission()==='denied'));
    activate.hidden=!(enabled&&support&&state?.configured&&!state.subscribed&&permission()!=='denied');
    activate.disabled=busy;
    detail.textContent=message||(!account.user?'登录后可跨设备收到赏味期通知。':!state?'正在读取通知设置…':!state.configured?'服务器通知服务暂未启用。':!support?'此客户端暂不支持系统推送，请在支持 Web Push 的浏览器中使用豆档。':permission()==='denied'?'此设备的系统通知权限已关闭，可从系统或浏览器设置恢复。':enabled?(state.subscribed?'此设备已订阅系统通知。':'账号提醒已开启，点击下方按钮开启此设备的通知。'):'关闭中。开启后将按计划提醒。');
  }
  async function refresh(){
    if(!account.user||refreshing||busy){render();return;}
    refreshing=true;
    const current=generation;
    try{const next=await request('reminders');if(current===generation&&!busy){state=next;render();}}
    catch{if(current===generation&&!busy)render(state?'网络暂不可用，显示上次确认的设置。':'暂时无法读取通知设置，联网后重试。');}
    finally{refreshing=false;}
  }
  async function markVisit(){
    if(!account.user||document.hidden||marking)return;
    const day=dateFormatter.format(new Date());
    if(lastVisit===day)return;
    marking=true;
    try{await request('reminders/visit','POST');lastVisit=day;}
    catch{}finally{marking=false;}
  }
  async function enable(){
    if(busy||!state?.configured||!support)return;
    busy=true; generation++; render('正在开启通知…');
    try{
      // Must invoke from the explicit tap, before any awaited server request.
      const granted=Notification.permission==='granted'?'granted':await Notification.requestPermission();
      if(granted!=='granted')throw Error('未获得系统通知权限，未开启。');
      const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('通知组件尚未就绪，请重新打开豆档再试。')),10000))]);
      const key=decodeKey(state.publicKey);
      let sub=await reg.pushManager.getSubscription();
      if(sub?.options?.applicationServerKey && String(new Uint8Array(sub.options.applicationServerKey))!==String(key)){
        await sub.unsubscribe();sub=null;
      }
      if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      state=await request('reminders/subscribe','POST',{subscription:sub.toJSON()});
      render('此设备已开启系统通知。');
    }catch(e){render(e.message||'开启通知未成功。');}
    finally{busy=false;render(detail.textContent);}
  }
  async function disable(){
    if(busy)return;
    busy=true;generation++;render('正在关闭通知…');
    try{state=await request('reminders','PUT',{enabled:false});render('已关闭，所有设备均不再推送。');}
    catch(e){render('未能确认关闭，请联网重试。');}
    finally{busy=false;render(detail.textContent);}
  }
  toggle.addEventListener('click',()=>void (state?.enabled?disable():enable()));
  activate.addEventListener('click',()=>void enable());
  $('nav-data-page').addEventListener('click',()=>void refresh());
  const visible=()=>{if(!document.hidden){void markVisit();void refresh();}};
  window.addEventListener('pageshow',visible);
  window.addEventListener('online',visible);
  document.addEventListener('visibilitychange',visible);
  setInterval(()=>void markVisit(),30000);
  render();void markVisit();void refresh();
  function handle(target){if(target?.beanId){if(!openBean(target.beanId))openLibrary();}else openLibrary();}
  navigator.serviceWorker?.addEventListener('message',event=>{
    if(event.data?.type==='doudang:reminder')handle(event.data);
  });
  const url=new URL(location.href);
  if(url.searchParams.get('reminder')==='1'){
    handle({beanId:url.searchParams.get('bean')});url.searchParams.delete('reminder');url.searchParams.delete('bean');
    history.replaceState(history.state,'',url.href);
  }
}
