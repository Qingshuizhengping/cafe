import {roastAge, flavorState, unitCost} from './journal.mjs';

const num = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2});
const day = new Intl.DateTimeFormat('zh-CN', {month:'2-digit',day:'2-digit'});
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
const element = (tag, cls, content) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (content != null) el.textContent = String(content);
  return el;
};

export function spatialSelection(records, selectedId, previousIndex = 0) {
  if (!records.length) return -1;
  const found = records.findIndex(record => record.id === selectedId);
  return found >= 0 ? found : clamp(previousIndex,0,records.length-1);
}
export function spatialWindow(length,index,radius=7) {
  return Array.from({length: Math.max(0,Math.min(length,index+radius+1)-Math.max(0,index-radius))},
    (_,i)=> Math.max(0,index-radius)+i);
}
/** Critically damped spring; integrates analytically, independent of frame rate. */
export function spatialSpring(position,velocity,target,dt,omega=19){
  const y=position-target, c=velocity+omega*y, decay=Math.exp(-omega*Math.max(0,dt));
  return {position:target+(y+c*dt)*decay,velocity:(velocity-omega*c*dt)*decay};
}
export function spatialFling(position,velocity,index,length){
  if(length<=0)return -1;
  const projected=position+clamp(velocity,-8,8)*.065, diff=projected-index;
  const target=Math.abs(diff)>.32&&Math.abs(diff)<.5?index+Math.sign(diff):Math.round(projected);
  return clamp(target,Math.max(0,index-2),Math.min(length-1,index+2));
}
/* Position is expressed in card-spacing units. A linear center makes the card
   track the pointer directly; progressively compressed outer cards form the arc. */
export function spatialPose(delta){
  const abs=Math.abs(delta), focus=Math.max(0,1-abs);
  const arc=abs<=1?abs:1+2.2*(1-Math.exp(-(abs-1)/2.2));
  const outer=1-focus;
  return {position:Math.sign(delta)*arc,focus,
    angle:-6*focus-Math.sign(delta)*(33+Math.min(Math.max(0,abs-1),5)*5)*outer,
    scale:Math.max(.68,1-.13*Math.min(abs,1)-.048*Math.max(0,abs-1)),
    opacity:Math.max(.35,1-.11*abs),tilt:1.2*Math.sign(delta)*outer,
    vertical:-Math.min(abs,4)*5.5};
}export function spatialFacts(record, now=new Date()) {
  const v=record.values;
  const age=roastAge(v.roastDate,now);
  const notes=[...(record.tastings??[])].filter(n=>Number.isFinite(Number(n.at))).sort((a,b)=>Number(b.at)-Number(a.at));
  const last=notes[0], p=last?.params??{};
  return {
    name:v.name, origin:[v.country,v.region].filter(Boolean).join(' · ')||v.origin||v.roaster||'产地未填写',
    roaster:v.roaster||'', roast:v.roast||'烘焙未填写', flavors:v.flavors||'尚未记录风味',
    age:age!=null&&age>=0?age:null, remaining:Number(v.remaining), weight:Number(v.weight),
    phase: Number(v.remaining)>0?flavorState(v,now).label:'已用完',
    type:Array.isArray(v.components)&&v.components.length?'拼配咖啡豆':v.category||'咖啡豆',
    cost:unitCost(v), notes,last, equipment:p.equipment||'',dose:last?.dose,water:p.water,ratio:p.ratio||(p.water>0&&last?.dose>0?'1:'+num.format(Number(p.water)/Number(last.dose)):''),duration:p.duration
  };
}
function action(label,cls,fn){
  const b=element('button',cls,label);b.type='button';b.addEventListener('click',fn);return b;
}
function metric(label,value,unit){
  const wrap=element('div','spatial-metric');
  wrap.append(element('span','spatial-label',label));
  const strong=element('strong','',value);
  if(unit)strong.append(element('small','',unit));
  wrap.append(strong);return wrap;
}
function amount(value){return value!=null&&Number.isFinite(Number(value))?num.format(Number(value)):'—';}

// View mode is a device-local UI preference, not part of any bean/account data.
const SPATIAL_VIEW_KEY='doudang.archive.view-mode.v1';
export function readSpatialView(storage){
  try {return (storage??globalThis.localStorage).getItem(SPATIAL_VIEW_KEY)==='spatial'?'spatial':'list';}
  catch {return 'list';}
}
export function saveSpatialView(mode,storage){
  const next=mode==='spatial'?'spatial':'list';
  try {(storage??globalThis.localStorage).setItem(SPATIAL_VIEW_KEY,next);}
  catch {}
  return next;
}
export function createSpatialArchive(root,{onDetail,onBrew,onAdd,onMode,onDeduct,onUndoDeduct}){
  let mode=readSpatialView(),records=[],index=0,selectedId=null,gesture=null,ignoreClickUntil=0,wheelAt=0;
  let visual=0,velocity=0,frameId=0,lastFrame=0,hasPainted=false;
  let themePaused=false,resumeSpring=false,pausedThemeAnimations=[];
  const cards=new Map(), reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let badge=null,empty=null,detailAnimation=null;
  let width=0,narrow=true,step=100,range=4,lastWindow=-999,dragFrame=0; const lookup=new Map();
  const library=root.closest('#library'), entries=document.getElementById('entries');
  const toggle=document.getElementById('spatial-view-toggle');
  const filterToggle=document.getElementById('spatial-filter-toggle');
  let filtersOpen=false;
  function applyFilters(){
    filterToggle.hidden=mode!=='spatial';
    filterToggle.setAttribute('aria-expanded',String(filtersOpen));
    library.dataset.spatialFilters=filtersOpen?'open':'closed';
  }
  filterToggle.addEventListener('click',()=>{filtersOpen=!filtersOpen;applyFilters();if(filtersOpen)document.getElementById('library-search').focus({preventScroll:true});});
  const stage=element('div','spatial-stage');
  stage.setAttribute('role','region');stage.setAttribute('aria-label','空间豆仓，左右滑动筛选豆卡');
  const deck=element('div','spatial-deck');stage.append(deck);
  const cap=element('div','spatial-caption');cap.append(element('span','','BEAN ARCHIVE'),element('span','','空间豆仓'));
  stage.append(cap);
  const previous=action('‹','spatial-arrow spatial-prev',()=>move(-1));
  const next=action('›','spatial-arrow spatial-next',()=>move(1));
  previous.setAttribute('aria-label','上一颗咖啡豆');next.setAttribute('aria-label','下一颗咖啡豆');
  const indicator=element('div','spatial-indicator');
  indicator.setAttribute('aria-live','polite');
  const rail=element('div','spatial-rail');rail.append(previous,indicator,next);
  const detail=element('section','spatial-detail');
  detail.setAttribute('aria-label','选中咖啡豆详情');
  const notice=element('p','spatial-notice');notice.setAttribute('role','status');
  root.append(stage,rail,detail,notice);
  function setMode(nextMode){
    mode=saveSpatialView(nextMode);library.dataset.view=mode;root.hidden=mode!=='spatial';
    entries.hidden=mode==='spatial';toggle.textContent=mode==='spatial'?'列表视图':'空间视图';
    toggle.setAttribute('aria-pressed',String(mode==='spatial'));
    applyFilters();onMode?.(mode);if(mode==='spatial')paint();
  }
  toggle.addEventListener('click',()=>setMode(mode==='spatial'?'list':'spatial'));
  function halt(){if(frameId)cancelAnimationFrame(frameId);frameId=0;lastFrame=0;}
  function sizeStage(){
    if(themePaused)return;
    const measured=stage.clientWidth;
    if(!measured||measured===width)return;
    width=measured;narrow=width<680;
    step=narrow?Math.max(94,Math.min(118,width*.305)):Math.max(132,Math.min(180,width*.19));
    range=narrow?3:5;lastWindow=-999;
    if(records.length&&mode==='spatial'){syncCards(true);layout();}
  }
  function layout(){
    const perspective=narrow?820:1050;
    for(const card of cards.values()){
      const delta=card._index-visual,pose=spatialPose(delta);
      const x=step*pose.position;
      // Transform and opacity are compositor-friendly. No per-frame layout reads,
      // DOM replacement, gradients, blur, custom-property/filter updates or text shaping.
      const transform='translate3d(calc(-50% + '+x.toFixed(2)+'px),calc(-50% + '+pose.vertical.toFixed(2)+'px),0) perspective('+perspective+'px) rotateY('+pose.angle.toFixed(2)+'deg) rotateZ('+pose.tilt.toFixed(2)+'deg) scale('+pose.scale.toFixed(4)+')';
      if(card._transform!==transform){card.style.transform=transform;card._transform=transform;}
      const opacity=pose.opacity.toFixed(3);if(card._opacity!==opacity){card.style.opacity=opacity;card._opacity=opacity;}
      const rank=String(200-Math.round(Math.abs(delta)*10));if(card._rank!==rank){card.style.zIndex=rank;card._rank=rank;}
      const blue=pose.focus.toFixed(3);if(card._blueOpacity!==blue){card._blue.style.opacity=blue;card._blueOpacity=blue;}
      const lit=pose.focus>.58;
      if(card._lit!==lit){card._lit=lit;card.style.color=lit?'#f2f8ff':'#101923';}
    }
  }  function upsert(i,updateContent=false){
    const r=records[i];if(!r)return;
    let card=cards.get(r.id);
    if(!card){
      card=action('','spatial-card',()=>{if(performance.now()<ignoreClickUntil)return;const current=lookup.get(r.id);if(current===index&&!frameId&&Math.abs(visual-index)<.02)onDetail(records[current]);else if(current!==undefined)select(current);});
      card.dataset.beanId=r.id;card._blue=element('span','spatial-card-blue');card.append(card._blue);card.style.left='50%';cards.set(r.id,card);deck.append(card);updateContent=true;
    }
    card._index=i;if(card.dataset.index!==String(i))card.dataset.index=String(i);const current=String(i===index);if(card.getAttribute('aria-current')!==current)card.setAttribute('aria-current',current);if(card.tabIndex!==(i===index?0:-1))card.tabIndex=i===index?0:-1;
    if(updateContent){
      const f=spatialFacts(r);
      card.setAttribute('aria-label',f.name+'，'+f.origin+'，余量 '+amount(f.remaining)+' 克');
      const content=element('span','spatial-card-content');
      content.append(element('span','spatial-card-no',String(i+1).padStart(2,'0')),element('span','spatial-card-label',f.roast),element('strong','spatial-card-name',f.name),element('span','spatial-card-origin',f.origin));
      const bar=element('span','spatial-card-bar');const fill=element('i');fill.style.width=(f.weight>0?clamp(f.remaining/f.weight*100,0,100):0)+'%';bar.append(fill);
      content.append(bar,element('span','spatial-card-remaining',amount(f.remaining)+' g'));
      card.querySelector('.spatial-card-content')?.remove();card.append(content);
    }
  }
  function syncCards(prune=false,updateContent=false){
    const center=clamp(Math.round(visual),0,Math.max(0,records.length-1));
    if(!prune&&!updateContent&&lastWindow===center&&cards.has(selectedId))return;
    lastWindow=center;
    const wanted=new Set([...spatialWindow(records.length,center,range),...spatialWindow(records.length,index,range)]);
    const wantedIds=new Set([...wanted].map(i=>records[i]?.id).filter(Boolean));
    for(const [id,card] of cards)if(!lookup.has(id)||((prune||cards.size>2*range+4)&&!wantedIds.has(id))){card.remove();cards.delete(id);}
    for(const i of [...wanted].sort((a,b)=>a-b))upsert(i,updateContent);
  }
  function refreshSelection(){
    for(const card of cards.values()){
      const active=card._index===index;
      if(card.getAttribute('aria-current')!==String(active))card.setAttribute('aria-current',String(active));
      card.tabIndex=active?0:-1;
    }
  }  function tick(t){
    frameId=0;
    if(themePaused){resumeSpring=true;return;}
    if(mode!=='spatial'||!records.length||reduced.matches){visual=index;velocity=0;layout();return;}
    const dt=lastFrame?Math.min(.15,(t-lastFrame)/1000):1/60;lastFrame=t;
    const next=spatialSpring(visual,velocity,index,dt);visual=next.position;velocity=next.velocity;
    syncCards();layout();
    if(Math.abs(visual-index)<.002&&Math.abs(velocity)<.025){visual=index;velocity=0;lastFrame=0;syncCards(true);layout();return;}
    frameId=requestAnimationFrame(tick);
  }
  function animateTo(){
    if(themePaused){resumeSpring=true;return;}
    if(reduced.matches||!hasPainted){halt();visual=index;velocity=0;syncCards(true);layout();return;}
    syncCards();layout();if(!frameId){lastFrame=0;frameId=requestAnimationFrame(tick);}
  }
  function select(i,focus=false){
    if(!records.length)return;
    const previousIndex=index;index=clamp(i,0,records.length-1);selectedId=records[index].id;notice.textContent='';
    // Leave existing nodes and their transforms alive; only the target changes.
    lastWindow=-999;syncCards();refreshSelection();renderSummary(previousIndex!==index);animateTo();
    if(focus)cards.get(selectedId)?.focus({preventScroll:true});
  }
  function move(delta,focus=false){select(index+delta,focus);}
  function spacing(){return step;}
  function rubber(value){const max=records.length-1;return value<0?value*.25:value>max?max+(value-max)*.25:value;}
  stage.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary||records.length<2)return;
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,time:performance.now(),start:visual,active:false,speed:0};
  });
  stage.addEventListener('pointermove',e=>{
    if(!gesture||gesture.id!==e.pointerId)return;
    const g=gesture,dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.active){
      if(Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)*1.12){gesture=null;return;}
      if(Math.abs(dx)<6||Math.abs(dx)<Math.abs(dy)*1.15)return;
      halt();g.start=visual+(Math.sign(dx)*6/spacing());g.active=true;g.speed=0;stage.classList.add('is-dragging');
      try{stage.setPointerCapture(e.pointerId);}catch{}
    }
    const now=performance.now(),dt=Math.max(.005,(now-g.time)/1000);
    const instantaneous=-(e.clientX-g.lastX)/spacing()/dt;
    g.speed=.72*g.speed+.28*clamp(instantaneous,-8,8);g.lastX=e.clientX;g.time=now;
    visual=rubber(g.start-dx/spacing());if(!dragFrame)dragFrame=requestAnimationFrame(()=>{dragFrame=0;syncCards();layout();});
    if(e.cancelable)e.preventDefault();
  });
  function finishDrag(e,cancel=false){
    if(!gesture||gesture.id!==e.pointerId)return;
    const g=gesture;gesture=null;if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}stage.classList.remove('is-dragging');layout();
    if(!g.active){
      // Some touch engines deliver a coalesced release without pointermove.
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      if(!cancel&&Math.abs(dx)>36&&Math.abs(dx)>Math.abs(dy)*1.3){ignoreClickUntil=performance.now()+350;move(dx<0?1:-1);}
      return;
    }
    ignoreClickUntil=performance.now()+380;
    const recent=performance.now()-g.time<100;
    velocity=cancel||!recent?0:clamp(g.speed,-8,8);
    const target=cancel?index:spatialFling(visual,velocity,index,records.length);
    try{stage.releasePointerCapture(e.pointerId);}catch{}
    select(target);
  }
  stage.addEventListener('pointerup',e=>finishDrag(e));
  stage.addEventListener('pointercancel',e=>finishDrag(e,true));
  stage.addEventListener('lostpointercapture',e=>{if(e.target===stage&&gesture?.active)finishDrag(e,true);});
  stage.addEventListener('wheel',e=>{
    const x=e.shiftKey?e.deltaY:e.deltaX;if(!e.shiftKey&&Math.abs(x)<Math.abs(e.deltaY)||Math.abs(x)<12)return;
    e.preventDefault();if(performance.now()-wheelAt<180)return;wheelAt=performance.now();move(x>0?1:-1);
  },{passive:false});
  stage.addEventListener('keydown',e=>{
    const moves={ArrowLeft:-1,ArrowRight:1};if(e.key in moves){e.preventDefault();move(moves[e.key],true);}
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();select(e.key==='Home'?0:records.length-1,true);}
  });
  // Hold the existing compositor pose during theme snapshots; never jump to the target.
  document.addEventListener('doudang:theme-wash-start',()=>{
    if(themePaused||mode!=='spatial'||root.hidden)return;
    themePaused=true;
    resumeSpring=!!frameId||Math.abs(visual-index)>.002;
    halt();
    if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0;}
    pausedThemeAnimations=[...detail.getAnimations(),...(badge?.getAnimations()??[])].filter(a=>a.playState==='running');
    pausedThemeAnimations.forEach(a=>a.pause());
  });
  document.addEventListener('doudang:theme-wash-end',()=>{
    if(!themePaused)return;
    themePaused=false;
    const resume=resumeSpring;resumeSpring=false;
    pausedThemeAnimations.forEach(a=>{if(a.playState==='paused')a.play();});pausedThemeAnimations=[];
    sizeStage();
    if(resume&&mode==='spatial'&&records.length)animateTo();
  });
  const resizeObserver=new ResizeObserver(sizeStage);resizeObserver.observe(stage);
  reduced.addEventListener('change',()=>{if(reduced.matches){halt();visual=index;velocity=0;layout();}});
  function renderSummary(animated=false){
    detail.replaceChildren();previous.disabled=index<=0;next.disabled=index<0||index>=records.length-1;
    if(index<0||!records.length){detail.hidden=true;return;}
    detail.hidden=false;indicator.textContent=String(index+1).padStart(2,'0')+' / '+String(records.length).padStart(2,'0');
    const r=records[index],f=spatialFacts(r);
    if(!badge){badge=action('','spatial-float',()=>{if(performance.now()>=ignoreClickUntil&&records[index])onDetail(records[index]);});deck.append(badge);}
    badge.setAttribute('aria-label','查看 '+f.name+' 详情');
    badge.replaceChildren(element('span','spatial-float-head','当前豆档  ↗'),element('strong','',f.name),element('span','',f.roast),element('span','spatial-float-flavors',f.flavors));    const main=element('div','spatial-detail-main'), heading=element('div','spatial-detail-title');
    heading.append(element('span','spatial-eyebrow','SELECTED RECORD'),element('h2','',f.name),element('p','spatial-flavors',f.flavors),element('p','spatial-origin',[f.origin,f.roaster,f.type].filter(Boolean).join(' · ')));
    const phase=element('span','spatial-phase',f.phase);heading.append(phase);
    const deduct=action('','spatial-deduct',()=>onDeduct?.(r));
    deduct.dataset.beanId=r.id;
    deduct.setAttribute('aria-label','减豆：'+f.name);
    deduct.disabled=!(f.remaining>0);
    deduct.append(element('span','spatial-deduct-symbol','−'),element('span','spatial-deduct-label','减豆'));
    const deductControls=element('div','spatial-deduct-controls');deductControls.append(deduct);
    if(r.undoDeduction&&onUndoDeduct){
      const undo=action('撤销','spatial-deduct-undo',()=>onUndoDeduct(r.id,undo));
      undo.setAttribute('aria-label','撤销 '+f.name+' 最近一次减豆');
      deductControls.append(undo);
    }
    heading.append(deductControls);
    const stats=element('div','spatial-stats');stats.append(metric('剩余',amount(f.remaining),'g'),metric('养豆',f.age??'—',f.age!=null?'天':''),metric('单克价',f.cost==null?'—':f.cost.toFixed(2),f.cost==null?'':'元/g'));
    main.append(heading,stats);detail.append(main);
    const recent=element('div','spatial-recent');recent.append(element('span','spatial-eyebrow','最近冲煮 / 品鉴'));
    if(f.last){const recentData=element('div','spatial-recent-data');recentData.append(metric('器具',f.equipment||'未填写',''),metric('粉水比',f.ratio||'—',''),metric('粉量',amount(f.dose),'g'),metric('水量',amount(f.water),'g'));if(Number(f.duration)>0){const secs=Math.round(Number(f.duration));recentData.append(metric('总时长',Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0'),''));}recent.append(recentData);}
    else recent.append(element('p','spatial-muted','还没有冲煮记录。从这颗豆开始你的第一杯。'));
    if(f.notes.length){const timeline=element('ol','spatial-timeline');for(const note of f.notes.slice(0,5).reverse()){const li=element('li','',day.format(new Date(note.at)));timeline.append(li);}recent.append(timeline);}
    detail.append(recent);
    const actions=element('div','spatial-actions');
    actions.append(action('查看完整豆档','spatial-secondary',()=>onDetail(r)),
      action('开始冲煮','spatial-primary',()=>{notice.textContent=onBrew(r)||'';}));
    detail.append(actions);
    if(animated&&!reduced.matches){
      detailAnimation?.cancel();detailAnimation=detail.animate([{opacity:.82,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:190,easing:'cubic-bezier(.2,.8,.2,1)'});
      badge.animate([{opacity:.64,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)'});
    }

  }
  function paint(){
    if(mode!=='spatial'){halt();return;}
    halt();velocity=0;visual=index;
    if(index<0||!records.length){
      for(const card of cards.values())card.remove();cards.clear();badge?.remove();badge=null;
      stage.classList.add('spatial-empty');indicator.textContent='0 份豆档';previous.disabled=next.disabled=true;
      if(!empty){empty=element('div','spatial-empty-content');empty.append(element('h2','','你的咖啡档案，从这里开始'),element('p','','添加一颗咖啡豆，就能在这里浏览玻璃豆卡。'),action('＋ 添加咖啡豆','spatial-primary',onAdd));deck.append(empty);}
      detail.hidden=true;hasPainted=false;return;
    }
    empty?.remove();empty=null;stage.classList.remove('spatial-empty');sizeStage();
    syncCards(true,true);layout();renderSummary(false);hasPainted=true;
  }
  function update(next){
    records=next;lookup.clear();records.forEach((r,i)=>lookup.set(r.id,i));lastWindow=-999;index=spatialSelection(records,selectedId,index);selectedId=records[index]?.id??null;
    setVisibility();paint();
  }
  function setVisibility(){library.dataset.view=mode;root.hidden=mode!=='spatial';entries.hidden=mode==='spatial';toggle.textContent=mode==='spatial'?'列表视图':'空间视图';toggle.setAttribute('aria-pressed',String(mode==='spatial'));applyFilters();}
  setVisibility();
  return {update,setMode};
}
