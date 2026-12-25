'use strict';
const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const form = document.querySelector('#form');
const storageKey = 'yiqi-finance-v1';
const blank = () => ({version:1,goals:[],loans:[],homes:[]});
let data = blank();
let locked = false;
let storedRaw = null;
let tab = 'goals';
let submit;
let editorDirty=false, recordManagerBack=null;
const names = {goals:'存錢目標',loans:'貸款',homes:'購屋帳本'};
const repaymentOptions=[['','未設定'],['annuity','本息平均攤還'],['equalPrincipal','本金平均攤還'],['other','其他']];
const repaymentLabel=loan=>repaymentOptions.find(([key])=>key===loan.repayment)?.[1] ?? '';
function rocDate(value) {
  if (!value) return '';
  const [year,month,day]=value.split('-');
  return [Number(year)-1911,month,...(day?[day]:[])].join('/');
}
function isoDate(value,monthOnly=false) {
  if (!value) return '';
  const parts=/^(?:民國\s*)?(\d{1,4})[.\/-](\d{1,2})(?:[.\/-](\d{1,2}))?$/.exec(value);
  if (!parts || Boolean(parts[3])===monthOnly) throw new Error(monthOnly?'請輸入民國年月，例如 115/12':'請輸入民國日期，例如 115/12/13');
  const year=Number(parts[1])+(parts[1].length===4 && !value.startsWith('民國')?0:1911);
  const month=Number(parts[2]), day=Number(parts[3] ?? 1);
  if (month<1 || month>12 || day<1 || day>new Date(Date.UTC(year,month,0)).getUTCDate()) throw new Error('請輸入有效日期');
  const prefix=String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0');
  return monthOnly?prefix:prefix+'-'+String(day).padStart(2,'0');
}
const graceLabel=loan=>loan.graceEnd?'寬限期 '+(loan.graceStart?rocDate(loan.graceStart.slice(0,7))+' ～ ':'至 ')+rocDate(loan.graceEnd.slice(0,7)):'';
const prefsKey='yiqi-home-preferences-v1';
const defaults={order:Object.keys(names),title:'億起有錢',subtitle:'想存的、要還的、買房花的，都有數。'};
let prefs=defaults;
function readPrefs(raw){
  try {
    const value=JSON.parse(raw);
    if (!value || !Array.isArray(value.order) || value.order.length!==3 ||
        new Set(value.order).size!==3 || value.order.some(key=>!Object.hasOwn(names,key))) return defaults;
    return {order:value.order,title:typeof value.title==='string' && value.title.trim()?value.title.slice(0,24):defaults.title,
      subtitle:typeof value.subtitle==='string'?value.subtitle.slice(0,64):defaults.subtitle};
  } catch {return defaults;}
}
function renderHomePreferences(){
  document.querySelector('nav').innerHTML=prefs.order.map(key=>'<button type="button" data-tab="'+key+'">'+names[key]+'</button>').join('');
  const title=document.querySelector('#home-title');
  const isDefault=prefs.title===defaults.title;
  title.classList.toggle('custom-title',!isDefault);
  document.querySelector('#custom-title').textContent=isDefault?'':prefs.title;
  const subtitle=document.querySelector('#home-subtitle');
  subtitle.textContent=prefs.subtitle;
  subtitle.hidden=!prefs.subtitle;
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const money = amount => 'NT$' + Number(amount===0?0:amount).toLocaleString('zh-TW');
const date = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2);
const sum = rows => rows.reduce((total,row) => total + row.amount,0);
const ordered = rows => [...rows].sort((a,b) => b.date.localeCompare(a.date));
const item = (type,key) => data[type].find(x => x.id === key);
const goalPrefix='cloud-ledger-goal-income-v1:',goalApproval='cloud-ledger-goal-income-approved-v1:',goalRequest='cloud-ledger-goal-income-request-v1:';
const googleGoalId=()=>window.yiqiCloud?.incomeIdentity?.()||null;
const validGoalKey=k=>typeof k==='string'&&k.length>0&&k.length<=80;
const validGoalOwner=k=>typeof k==='string'&&/^\d{5,40}$/.test(k);
const validGoalDate=k=>typeof k==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(k)&&Number.isFinite(Date.parse(k))&&new Date(k).toISOString().slice(0,10)===k;
const closedGoal=g=>Boolean(g?.closedOn);
const canCloseGoal=g=>Boolean(g&&!closedGoal(g)&&!g.home&&!g.entries.some(r=>r.home));
const validIncomeLink=l=>Boolean(l&&validGoalOwner(l.owner)&&validGoalKey(l.category)&&validGoalDate(l.from)&&typeof l.label==='string');
function closeSavingGoal(g,on){
 if(!canCloseGoal(g))throw new Error('此目標不能結案');
 if(g.start+sum(g.entries)!==0)throw new Error('請先將目前可用金額取出至零，再結案。');
 if(g.entries.some(r=>r.date>on))throw new Error('仍有未到期的存取紀錄，請先確認日期。');
 if(!validGoalDate(on))throw new Error('結案日期有誤');
 if(g.incomeLink){g.closedIncomeLink={...g.incomeLink};g.incomeVirtual=true;delete g.incomeLink}
 g.closedOn=on;
}
function createSuccessor(goals,previous,{name,target,deadline,note,carry,from,who,newId}){
 if(!closedGoal(previous))throw new Error('請先結案原目標');
 const next={id:newId,name,target,deadline,note,start:0,home:'',entries:[]};
 if(carry){
  const l=previous.closedIncomeLink;
  if(!validIncomeLink(l)||l.owner!==who)throw new Error('請使用相同 Google 帳號連動');
  if(!validGoalDate(from)||from<previous.closedOn)throw new Error('認列日期不能早於原目標結案日');
  if(goals.some(g=>!closedGoal(g)&&g.incomeLink?.owner===who&&g.incomeLink.category===l.category))throw new Error('這個收入分類已連動其他目標');
  next.incomeVirtual=true;next.incomeLink={...l,from};
 }
 return next;
}
const virtualGoal=g=>Boolean(g?.incomeVirtual||g?.incomeLink||g?.entries.some(r=>r.incomeSource));
function goalSource(who){
 try{
  if(!who||localStorage.getItem(goalApproval+who)!=='1')return null;
  const x=JSON.parse(localStorage.getItem(goalPrefix+who));
  if(x?.version!==1||x.googleId!==who||!Array.isArray(x.categories)||!Array.isArray(x.rows))return null;
  const categories=x.categories.filter(c=>c&&validGoalKey(c.key)&&typeof c.label==='string'&&c.label.length<=24);
  const rows=x.rows.filter(r=>r&&/^m:[1-9]\d{0,15}$/.test(r.id)&&validGoalKey(r.category)&&validGoalDate(r.date)&&Number.isSafeInteger(r.amount)&&r.amount>0&&r.amount<=99999999);
  return {categories,rows,selected:Array.isArray(x.selected)?x.selected:[]};
 }catch{return null}
}
function requestGoalIncome(who,initial=false){
 if(!who)return;
 const selected=[...new Set(data.goals.filter(g=>!closedGoal(g)&&g.incomeLink?.owner===who).map(g=>g.incomeLink.category))].sort();
 const key=goalRequest+who, value=JSON.stringify(selected);
 if(selected.length||initial||localStorage.getItem(key)!==null){
  if(localStorage.getItem(key)!==value)localStorage.setItem(key,value);
 }
}
function goalIncomeAdditions(goals,who,source,today){
 const used=new Set(goals.flatMap(g=>g.entries.filter(r=>r.incomeOwner===who).map(r=>r.incomeSource)));
 const additions=[];
 for(const g of goals){
  const link=g.incomeLink;
  if(closedGoal(g)||!link||link.owner!==who||g.home||g.entries.some(r=>r.home))continue;
  for(const r of source.rows){
   if(r.category!==link.category||r.date<link.from||r.date>today||used.has(r.id))continue;
   used.add(r.id);
   additions.push({goal:g.id,row:{id:'income:'+who+':'+r.id,amount:r.amount,date:r.date,note:'雲朵・'+(source.categories.find(c=>c.key===r.category)?.label||link.label),incomeSource:r.id,incomeOwner:who,incomeCategory:r.category}});
  }
 }
 return additions;
}
let goalSyncError='',goalStatusStamp='';
function refreshGoalIncome(){
 if(locked||dialog.open||document.querySelector('#yiqi-cloud-panel')?.open||!window.yiqiCloud?.incomeReady?.())return;
 const who=googleGoalId();if(!who)return;
 try{
  requestGoalIncome(who);
  const source=goalSource(who);
  const adds=source?goalIncomeAdditions(data.goals,who,source,date()):[];
  goalSyncError='';
  const stamp=JSON.stringify([who,source?.selected,data.goals.map(g=>g.incomeLink)]),changed=stamp!==goalStatusStamp;goalStatusStamp=stamp;
  if(adds.length)save(next=>{for(const {goal,row} of adds)next.goals.find(g=>g.id===goal).entries.push(row)});
  else if(changed&&tab==='goals')render();
 }catch(e){goalSyncError='收入連動未完成，請重新整理。';if(tab==='goals')render()}
}
window.yiqiRefreshIncomeGoals=refreshGoalIncome;
addEventListener('storage',e=>{if(!e.key||e.key.startsWith(goalPrefix)||e.key.startsWith(goalApproval))refreshGoalIncome()});
addEventListener('focus',refreshGoalIncome);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshGoalIncome()});
dialog.addEventListener('close',()=>queueMicrotask(refreshGoalIncome));
const currentMonth = () => date().slice(0,7);
const dateInMonth = (month, day) => {
  const [year,m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year,m,0)).getUTCDate();
  return month + '-' + String(Math.min(day,last)).padStart(2,'0');
};
const loanRefunds = payment => payment.refunds ?? [];
const receivedRefunds = payment => loanRefunds(payment).filter(r=>r.status==='received');
const paymentNet = payment => payment.amount-sum(receivedRefunds(payment));
const hasPrincipal = payment => payment.principalKnown ?? (payment.extra || payment.principal>0);
const principalNet = payment => payment.principal-sum(receivedRefunds(payment).filter(r=>r.kind==='principal'));
const interestNet = payment => payment.amount-payment.principal-sum(receivedRefunds(payment).filter(r=>r.kind==='interest'));
const refundKinds = [['unknown','未分類'],['principal','退本金'],['interest','退利息']];
function validRefundAmounts(payment) {
  const refunds=loanRefunds(payment);
  return sum(refunds)<=payment.amount &&
    sum(refunds.filter(r=>r.kind==='principal'))<=payment.principal &&
    sum(refunds.filter(r=>r.kind==='interest'))<=(hasPrincipal(payment)?payment.amount-payment.principal:0);
}
function parseBackup(raw) {
  const parsed = JSON.parse(raw);
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  const validText = value => typeof value === 'string';
  const validDate = value => validText(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const row = r => r && validText(r.id) && Number.isSafeInteger(r.amount) && validDate(r.date) && validText(r.note);
  const unique = rows => new Set(rows.map(r => r.id)).size === rows.length;
  const entries = (rows, check) => Array.isArray(rows) && rows.every(r => row(r) && check(r)) && unique(rows);
  const base = x => x && validText(x.id) && validText(x.name) && validText(x.note);
  if (parsed?.version !== 1 ||
      !Array.isArray(parsed.goals) || !parsed.goals.every(x => base(x) && (x.target === null || (nonnegative(x.target) && x.target > 0)) && nonnegative(x.start) && validText(x.deadline) && entries(x.entries, r => r.amount !== 0)) || !unique(parsed.goals) ||
      !Array.isArray(parsed.homes) || !parsed.homes.every(x => base(x) && entries(x.entries, r => nonnegative(r.amount) && validText(r.label) && ['paid','pending','cancelled','refund','refundPending'].includes(r.status) && validText(r.parent))) || !unique(parsed.homes) ||
      !Array.isArray(parsed.loans) || !parsed.loans.every(x => base(x) && ['房貸','信貸','其他'].includes(x.kind) && nonnegative(x.original) && nonnegative(x.balance) && validText(x.balanceDate) && (x.remainingTerms === undefined || (nonnegative(x.remainingTerms) && x.remainingTerms<=1200)) && validText(x.bank) && nonnegative(x.payment) && Number.isInteger(x.day) && x.day >= 1 && x.day <= 31 && nonnegative(x.years) && nonnegative(x.remind) && nonnegative(x.extraGoal) && validText(x.home) && (x.repayment === undefined || repaymentOptions.some(([key])=>key===x.repayment)) && (x.graceStart === undefined || x.graceStart === '' || validDate(x.graceStart)) && (x.graceEnd === undefined || x.graceEnd === '' || validDate(x.graceEnd)) && (!x.graceStart || (x.graceEnd && x.graceStart<=x.graceEnd)) && Array.isArray(x.rates) && x.rates.every(r => validDate(r.date) && Number.isFinite(r.rate) && r.rate >= 0) && entries(x.entries, r => nonnegative(r.amount) && nonnegative(r.principal) && r.principal <= r.amount && typeof r.extra === 'boolean' && validText(r.period) && (r.principalKnown === undefined || typeof r.principalKnown === 'boolean') && (r.refunds === undefined || (entries(r.refunds, e=>e.amount>0 && ['pending','received'].includes(e.status) && refundKinds.some(([kind])=>kind===e.kind)) && validRefundAmounts(r))))) || !unique(parsed.loans)) throw new Error('備份格式有誤');
  if (parsed.goals.some(x => x.home && !parsed.homes.some(h => h.id === x.home) || x.entries.some(r => r.home && !parsed.homes.some(h => h.id === r.home && h.entries.some(e => e.goalEntry === r.id)))) ||
      parsed.loans.some(x => (x.home && !parsed.homes.some(h => h.id === x.home)) || new Set(x.entries.filter(r => !r.extra).map(r => r.period)).size !== x.entries.filter(r => !r.extra).length) ||
      parsed.homes.some(h => h.entries.some(r => ['refund','refundPending'].includes(r.status) && !h.entries.some(p => p.id === r.parent && p.status === 'paid')) || h.entries.some(r => r.status === 'paid' && sum(h.entries.filter(child => child.parent === r.id)) > r.amount))) throw new Error('備份內的關聯或金額有誤');
  const claims=new Set(), active=new Set();
  for(const g of parsed.goals){
    if(virtualGoal(g)&&(g.home||g.entries.some(r=>r.home)))throw new Error('收入連動目標不能連結購屋帳本');
    if(g.closedOn!==undefined){
      if(!validGoalDate(g.closedOn)||g.incomeLink||g.start+sum(g.entries)!==0||g.home||g.entries.some(r=>r.home||r.date>g.closedOn))throw new Error('結案紀錄有誤');
    }
    if(g.closedIncomeLink!==undefined&&(!closedGoal(g)||!validIncomeLink(g.closedIncomeLink)))throw new Error('歷史連動設定有誤');
    if(g.incomeLink){
      const l=g.incomeLink, k=l.owner+':'+l.category;
      if(!validGoalOwner(l.owner)||!validGoalKey(l.category)||!validGoalDate(l.from)||typeof l.label!=='string'||active.has(k))throw new Error('收入連動設定有誤');
      active.add(k);
    }
    for(const r of g.entries)if(r.incomeSource!==undefined){
      const k=r.incomeOwner+':'+r.incomeSource;
      if(!validGoalOwner(r.incomeOwner)||!/^m:[1-9]\d{0,15}$/.test(r.incomeSource)||r.amount<=0||!validGoalKey(r.incomeCategory)||claims.has(k))throw new Error('收入來源紀錄有誤');
      claims.add(k);
    }
  }
  return parsed;
}
function save(change) {
  if (locked) throw new Error('請先還原備份');
  const next = structuredClone(data);
  change(next);
  if (window.yiqiCloud?.save(next,prefs)==null) {
    const latest = localStorage.getItem(storageKey);
    if (latest !== storedRaw) throw new Error('另一個視窗已更新資料，請重新整理後再操作');
    const serialized = JSON.stringify(next);
    localStorage.setItem(storageKey,serialized);
    storedRaw = serialized;
  }
  data = next;
  render();
}
const btn = (label,action,key='',record='',primary=false) => '<button type="button" '+(primary?'class="primary" ':'')+'data-act="'+action+'" data-key="'+esc(key)+'" data-record="'+esc(record)+'">'+esc(label)+'</button>';
const details = (label,html,expanded=false) => html ? '<details'+(expanded?' open':'')+'><summary>'+label+'</summary>'+html+'</details>' : '';
const note = value => value ? '<p class="meta muted">'+esc(value)+'</p>' : '';
function ledgerRow(dateText,label,value,content='',actions='',children='',status='',notes={}) {
  const controls=actions?'<template class="ledger-controls" data-date="'+esc(dateText)+'" data-label="'+esc([label,status].filter(Boolean).join(' · '))+'" data-amount="'+esc(value)+'" data-note="'+esc(notes.below || notes.inline || '')+'">'+actions+'</template>':'';
  return '<div class="entry ledger-entry"><div class="ledger-line"><time datetime="'+esc(dateText)+'" aria-label="民國 '+esc(rocDate(dateText))+'">'+esc(rocDate(dateText))+'</time>'+
    '<span class="ledger-label">'+esc(label)+(status?' <span class="ledger-status">· '+esc(status)+'</span>':'')+
    (notes.inline?'<span class="ledger-inline-note"> · '+esc(notes.inline)+'</span>':'')+'</span>'+
    '<div class="ledger-end"><b class="money">'+esc(value)+'</b>'+'</div></div>'+
    (notes.below || content?'<div class="ledger-note-line"><div class="ledger-secondary">'+content+(notes.below?'<span>'+esc(notes.below)+'</span>':'')+'</div></div>':'')+controls+children+'</div>';
}
const cardMenu=()=>'<button type="button" class="card-ledger-menu" data-act="manageRecords" aria-label="管理明細">⋯</button>';
const total = html => '<div class="card-total">'+html+'</div>';
const goalYearChoice=new Map();
function goalYears(g){
 return [...new Set([date().slice(0,4),...g.entries.map(r=>r.date.slice(0,4)),...(g.closedOn?[g.closedOn.slice(0,4)]:[])])].sort().reverse();
}
function goalYearStats(g,year){
 const rows=year==='all'?g.entries:g.entries.filter(r=>r.date.startsWith(year+'-'));
 const deposits=sum(rows.filter(r=>r.amount>0)), withdrawals=-sum(rows.filter(r=>r.amount<0));
 return {rows,deposits,withdrawals,net:deposits-withdrawals};
}
function goalYearBody(g,year){
 const {rows,deposits,withdrawals,net}=goalYearStats(g,year);
 return '<div class="goal-year-totals"><span>存入 <b>'+money(deposits)+'</b></span><span>取出 <b>'+money(withdrawals)+'</b></span><span>淨存入 <b>'+money(net)+'</b></span></div>'+
   (g.start?'<p class="meta muted">起始已存 '+money(g.start)+'（未列入年度存入）</p>':'')+
   (rows.length?ordered(rows).map(r=>ledgerRow(r.date,r.incomeSource?'連動存入':r.amount>0?'存入':r.home?'付購屋款':'取出',money(r.amount),'',
     closedGoal(g)||r.incomeSource?'':r.home?btn('編輯','expense',r.home,item('homes',r.home).entries.find(e=>e.goalEntry===r.id).id):btn('編輯','move',g.id,r.id),'','',{inline:r.note})).join(''):'<p class="meta muted">此期間沒有存取紀錄。</p>');
}
function goalDetails(g){
 const years=goalYears(g);
 const saved=goalYearChoice.get(g.id), year=years.includes(saved)?saved:'all';
 return '<details class="goal-details" data-goal-detail="'+esc(g.id)+'"><summary>年度統計／存取明細</summary><label class="goal-year-filter">年度<select data-goal-year="'+esc(g.id)+'" aria-label="查詢年度"><option value="all">全部</option>'+years.map(y=>'<option value="'+esc(y)+'" '+(y===year?'selected':'')+'>'+esc(Number(y)-1911)+' 年</option>').join('')+'</select></label><div class="goal-year-body">'+goalYearBody(g,year)+'</div></details>';
}
function closedGoalCard(g){
 const deposits=g.start+sum(g.entries.filter(r=>r.amount>0));
 return '<article class="card goal-card goal-closed-card"><div class="row goal-heading"><h3>'+esc(g.name)+'</h3><small>已結案</small></div><div class="goal-sync-summary"><span>'+esc(rocDate(g.closedOn))+'</span><span>累積存入 '+money(deposits)+'</span></div>'+
   (g.note?'<p class="goal-note muted">'+esc(g.note)+'</p>':'')+
   (g.closedIncomeLink?'<p class="meta muted">原連動：'+esc(g.closedIncomeLink.label)+'</p>':'')+
   '<div class="actions">'+btn('開啟新目標','newGoalPhase',g.id)+'</div>'+goalDetails(g)+'</article>';
}
function goalCard(g) {
  if(closedGoal(g))return closedGoalCard(g);
  const available = g.start + sum(g.entries);
  const spent = -sum(g.entries.filter(r => r.home));
  const prepared = available + spent;
  const virtual=virtualGoal(g), l=g.incomeLink;
  const imported=g.entries.filter(r=>r.incomeSource);
  const source=l&&l.owner===googleGoalId()?goalSource(l.owner):null;
  const status=l?(l.owner!==googleGoalId()?'請以相同 Google 帳號登入':!source||!source.selected.includes(l.category)?'等待雲朵授權／開啟':goalSyncError||'已連動 '+l.label):'已停止連動';
  const hasTarget = g.target !== null;
  const progress = hasTarget ? Math.max(0,Math.min(100,prepared/g.target*100)) : 0;
  const remaining = Math.max(0,g.target-prepared);
  const monthly = g.deadline && g.deadline >= date() && remaining
    ? Math.ceil(remaining / Math.max(1,Math.ceil((Date.parse(g.deadline)-Date.parse(date()))/86400000/30.44))) : 0;
  return '<article class="card goal-card'+(virtual?' goal-income-card':'')+'"><div class="row goal-heading"><h3>'+esc(g.name)+'</h3>'+btn('編輯','goal',g.id)+'</div>'+
    (virtual?'<div class="goal-sync-summary"><span>'+esc(status)+'</span><span class="goal-sync-month">本月連動 '+money(sum(imported.filter(r=>r.date.startsWith(currentMonth()))))+'</span></div>':'')+
    (hasTarget ? '<p class="meta muted">'+(spent?'已準備':'已存')+' '+money(prepared)+' ／ 目標 '+money(g.target)+'</p>'+
    '<div class="progress" role="progressbar" aria-label="存錢進度" aria-valuenow="'+Math.floor(progress)+'"><span style="width:'+progress+'%"></span></div>'+
    total(remaining?'<p>距離目標剩下</p><p class="metric">'+money(remaining)+'</p>':'<p class="metric done">目標達成 ✦</p>') : total('<p class="meta muted">'+(virtual?'目前可用':'累積已存')+'</p><p class="metric">'+money(prepared)+'</p>'))+
    (virtual?'<div class="goal-movements"><span>累積存入 <b>'+money(g.start+sum(g.entries.filter(r=>r.amount>0)))+'</b></span><span>已取出 <b>'+money(-sum(g.entries.filter(r=>r.amount<0)))+'</b></span></div>':'')+
    (g.home?'<p class="meta">手上可用 '+money(available)+' · '+esc(item('homes',g.home)?.name)+'</p>':'')+
    (hasTarget && g.deadline?'<p class="meta muted">目標日期 '+esc(rocDate(g.deadline))+(monthly?' · 每月約需存 '+money(monthly):'')+'</p>':'')+(g.note?'<p class="goal-note muted">'+esc(g.note)+'</p>':'')+
    '<div class="actions">'+btn('存一筆','move',g.id,'in',true)+btn('取出','move',g.id,'out')+(g.home?btn('從這裡付購屋款','move',g.id,'house'):'')+(!g.home&&!g.entries.some(r=>r.home)?btn(l?'連動設定':'連動收入','incomeLink',g.id):'')+(g.entries.some(r=>!r.incomeSource)?cardMenu():'')+'</div>'+
    goalDetails(g)+'</article>';
}
const inGrace = (loan,on) => Boolean(loan.graceEnd && (!loan.graceStart || loan.graceStart.slice(0,7)<=on.slice(0,7)) && on.slice(0,7)<=loan.graceEnd.slice(0,7));
function estimatePayment(loan,period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(loan.balanceDate)) return null;
  const due=dateInMonth(period,loan.day);
  if (due<loan.balanceDate) return null;
  const rate=ordered(loan.rates).find(row=>row.date<=due);
  if (!rate) return null;
  const last=loan.balanceDate.slice(0,7);
  const intervening=loan.entries.filter(r=>!r.extra && r.date<due && r.period<period);
  const cursor=new Date(last+'-01T00:00:00Z');
  while (cursor.toISOString().slice(0,7)<period) {
    const month=cursor.toISOString().slice(0,7);
    const scheduled=dateInMonth(month,loan.day);
    if (scheduled>loan.balanceDate && !inGrace(loan,scheduled) &&
        !intervening.some(r=>r.period===month && hasPrincipal(r))) return null;
    cursor.setUTCMonth(cursor.getUTCMonth()+1);
  }
  const movements=loan.entries.filter(r=>r.date>loan.balanceDate && r.date<due && (r.extra || r.period<period));
  if (movements.some(r=>!hasPrincipal(r) && !inGrace(loan,dateInMonth(r.period,loan.day)))) return null;
  const refunds=loan.entries.filter(r=>r.date<due && (r.extra || r.period<period)).flatMap(receivedRefunds)
    .filter(r=>r.date>loan.balanceDate && r.date<due);
  if (refunds.some(r=>r.kind==='unknown')) return null;
  const balance=loan.balance-movements.reduce((n,r)=>n+r.principal,0)+sum(refunds.filter(r=>r.kind==='principal'));
  if (balance<=0) return null;
  const monthlyRate=rate.rate/1200;
  const interest=Math.round(balance*monthlyRate);
  const grace=inGrace(loan,due);
  if (grace) return {due,rate:rate.rate,principal:0,interest,amount:interest,grace};
  const terms=loan.remainingTerms-intervening.filter(r=>r.date>loan.balanceDate && !inGrace(loan,dateInMonth(r.period,loan.day))).length;
  if (!Number.isInteger(terms) || terms<1 || !['annuity','equalPrincipal'].includes(loan.repayment)) return null;
  const monthly=monthlyRate ? balance*monthlyRate/(-Math.expm1(-terms*Math.log1p(monthlyRate))) : balance/terms;
  const principal=terms===1?balance:Math.min(balance,Math.max(0,Math.round(loan.repayment==='equalPrincipal'?balance/terms:monthly-balance*monthlyRate)));
  return {due,rate:rate.rate,principal,interest,amount:principal+interest,grace};
}
function forecastLine(estimate){
  return '本期試算'+(estimate.grace?'（寬限期）':'')+' · 年利率 '+estimate.rate+'% · 本金 '+money(estimate.principal)+' · 利息 '+money(estimate.interest);
}
const principalAndInterest = payment => hasPrincipal(payment)
  ? '本金 '+money(principalNet(payment))+' · 利息 '+money(interestNet(payment))
  : '本金、利息待補登';
function loanBalance(loan,asOf=date()) {
  const snapshot=loan.balanceDate && loan.balanceDate<=asOf ? loan.balanceDate : '';
  const eligible=loan.entries.filter(row=>row.date<=asOf);
  const paid=eligible.filter(row=>row.date>snapshot);
  const refunds=eligible.flatMap(receivedRefunds).filter(row=>row.date>snapshot && row.date<=asOf);
  const balance=(snapshot?loan.balance:loan.original)-paid.reduce((total,row)=>total+row.principal,0)+sum(refunds.filter(row=>row.kind==='principal'));
  const incomplete=paid.some(row=>!hasPrincipal(row)) || refunds.some(row=>row.kind==='unknown') || balance<0;
  return {amount:Math.max(0,balance),caption:incomplete?'有本息或退款明細待補':snapshot?'依 '+rocDate(snapshot)+' 本金紀錄及後續入帳':'依原始金額及已登錄本金估算'};
}
const kindInTitle=loan=>loan.kind==='房貸'?/房貸|房屋貸款|房屋抵押貸款/.test(loan.name):
  loan.kind==='信貸'?/信貸|信用貸款/.test(loan.name):loan.name.includes(loan.kind);
function gracePeriodLine(loan,now) {
  if (!loan.graceEnd) return '';
  const month = value => rocDate(value.slice(0,7));
  const range = loan.graceStart ? month(loan.graceStart)+' ～ '+month(loan.graceEnd) : '至 '+month(loan.graceEnd);
  const expired = now.slice(0,7)>loan.graceEnd.slice(0,7);
  return '<p class="meta muted grace-period"><span>寬限期</span> '+(expired?'<s aria-label="已結束的寬限期 '+range+'">'+range+'</s>':'<span>'+range+'</span>')+'</p>';
}
function loanCard(l) {
  const period = currentMonth();
  const paid = l.entries.find(r => r.period === period && !r.extra);
  const now = date();
  const estimate=paid?null:estimatePayment(l,period);
  const due = dateInMonth(period,l.day);
  const dueDays = Math.round((Date.parse(due)-Date.parse(now))/86400000);
  const rate = [...l.rates].filter(r => r.date <= now).sort((a,b)=>b.date.localeCompare(a.date))[0];
  const remaining=loanBalance(l,now);
  const extra = l.entries.filter(r=>r.extra).reduce((n,r)=>n+principalNet(r),0);
  return '<article class="card"><div class="row"><h3>'+esc(l.name)+'</h3>'+btn('編輯','loan',l.id)+'</div>'+
    '<p class="meta muted loan-facts">'+[kindInTitle(l)?'':l.kind,'每月 '+l.day+' 日',l.bank,l.years?l.years+' 年':'',rate?'利率 '+rate.rate+'%':''].filter(Boolean).map(value=>'<span>'+esc(value)+'</span>').join('')+
    (l.repayment?'<span class="repayment-method">'+esc(repaymentLabel(l))+'</span>':'')+'</p>'+
    gracePeriodLine(l,now)+
    '<div class="loan-balances"><div><span>原始貸款金額</span><b class="money">'+money(l.original)+'</b></div>'+
    '<div><span>剩餘貸款本金</span><b class="money">'+money(remaining.amount)+'</b></div></div><p class="meta muted">'+esc(remaining.caption)+'</p>'+
    total('<p>'+'本期'+(paid?'已繳':estimate?'預估':'待繳')+'</p><p class="metric">'+money(paid ? paymentNet(paid) : estimate?.amount ?? l.payment)+'</p>')+
    (paid?'<p class="meta muted">'+principalAndInterest(paid)+'</p>':'')+
    (estimate?'<p class="meta muted">'+forecastLine(estimate)+'</p>':'')+
    (!paid && dueDays <= l.remind?'<p class="meta done">'+(dueDays<0?'已過預定繳款日':dueDays===0?'今天預定扣款':'距扣款日 '+dueDays+' 天')+' · '+rocDate(due)+'</p>':'')+
    (l.extraGoal?'<p class="meta">額外還本目標 '+money(l.extraGoal)+' · 已還 '+money(extra)+'</p>':'')+note(l.note)+
    '<div class="actions">'+btn(paid?'編輯本期':'確認已繳','payment',l.id,paid?.id ?? '',true)+btn('補登／額外還本','payment',l.id,'history')+btn('記利率','rate',l.id)+(l.entries.length || l.rates.length?cardMenu():'')+'</div>'+
    details('繳款明細',ordered(l.entries).map(r=>{
      const refunds=loanRefunds(r);
      const refundRows=ordered(refunds).map(e=>ledgerRow(e.date,e.kind==='unknown'?'退款':refundKinds.find(([kind])=>kind===e.kind)[1],money(e.amount),'',
        btn('編輯退款','loanRefund',l.id,r.id+'/'+e.id)+(e.status==='pending'?btn('確認收到','loanRefundReceived',l.id,r.id+'/'+e.id):''),'',e.status==='received'?'已收到':'待退款',{below:e.note})).join('');
      return ledgerRow(r.date,r.extra?'額外還本':'繳款',money(r.amount),
        '<span>'+principalAndInterest(r)+'</span>'+
        (refunds.length?'<span>已退 '+money(sum(receivedRefunds(r)))+' · 實付 '+money(paymentNet(r))+'</span>':''),
        btn('編輯','payment',l.id,r.id)+(sum(refunds)<r.amount?btn('記退款','loanRefund',l.id,r.id):''),refundRows,'已繳',{below:r.note});
    }).join(''))+
    details('利率紀錄',ordered(l.rates).map(r=>ledgerRow(r.date,'利率生效',r.rate+'%','',btn('編輯','rate',l.id,r.date))).join(''))+'</article>';
}
function homeCard(h) {
  const loans = data.loans.filter(l=>l.home===h.id);
  const payments = loans.flatMap(l=>l.entries.map(r=>({...r,amount:paymentNet(r),gross:r.amount,refunds:loanRefunds(r),loanId:l.id,label:l.name})));
  const paid = sum(h.entries.filter(r=>r.status==='paid'))-sum(h.entries.filter(r=>r.status==='refund'))+sum(payments);
  const pending = h.entries.filter(r=>r.status==='pending').sort((a,b)=>a.date.localeCompare(b.date));
  const upcoming = pending[0];
  return '<article class="card"><div class="row"><h3>'+esc(h.name)+'</h3>'+'<div class="house-tools">'+btn('編輯','home',h.id)+btn('刪除房屋','deleteHome',h.id)+'</div></div>'+total('<p class="meta">實際已付</p><p class="metric">'+money(paid)+'</p>')+
    (upcoming?'<p class="meta">下一筆待付 '+esc(rocDate(upcoming.date))+' · '+esc(upcoming.label)+' '+money(upcoming.amount)+'</p>':'')+note(h.note)+
    '<div class="actions">'+btn('記一筆支出','expense',h.id,'',true)+loans.map(l=>btn(l.name,'openLoan',l.id)).join('')+(h.entries.length || payments.length?cardMenu():'')+'</div>'+
    ordered(h.entries.filter(r=>!r.parent)).map(r=>{
      const children=ordered(h.entries.filter(e=>e.parent===r.id));
      const refundRows=children.map(e=>ledgerRow(e.date,'退款',money(e.amount),'',btn('編輯退款','refund',h.id,e.id)+
        (e.status==='refundPending'?btn('確認收到','settle',h.id,e.id):''),'',e.status==='refund'?'已收到':'待退款',{below:e.note})).join('');
      return ledgerRow(r.date,r.label,money(r.amount),'',
        btn('編輯','expense',h.id,r.id)+(r.status==='pending'?btn('確認付款','settle',h.id,r.id)+btn('取消付款','cancel',h.id,r.id):'')+
        (r.status==='paid' && sum(children)<r.amount?btn('記退款','refund',h.id,r.id):''),refundRows,({paid:'已付',pending:'待付',cancelled:'已取消'}[r.status]),{below:r.note});
    }).join('')+details('已繳房貸',ordered(payments).map(r=>ledgerRow(r.date,r.label,money(r.amount),'',btn('編輯','payment',r.loanId,r.id)+
      (sum(r.refunds)<r.gross?btn('記退款','loanRefund',r.loanId,r.id):''),'',
      '已繳')).join(''),true)+'</article>';
}
function render() {
  reconcileYiqiNavigation();
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===tab));
  if (locked) {
    main.innerHTML='<p class="notice">無法讀取本機資料。可先用「資料備份」保留現有資料，或使用已確認的備份還原。</p>';
    return;
  }
  const hasPayments = data.loans.some(l=>!l.entries.some(r=>r.period===currentMonth() && !r.extra)) || data.homes.some(h=>h.entries.some(r=>r.status==='pending'));
  const overview = tab==='goals' && hasPayments
    ? '<aside class="notice"><div class="row"><b>接下來要付</b></div>'+
      data.loans.filter(l=>!l.entries.some(r=>r.period===currentMonth() && !r.extra))
        .map(l=>'<p class="meta">'+esc(l.name)+' · '+rocDate(dateInMonth(currentMonth(),l.day))+' · '+money(estimatePayment(l,currentMonth())?.amount ?? l.payment)+'</p>').join('')+
      data.homes.flatMap(h=>h.entries.filter(r=>r.status==='pending').map(r=>({...r,homeName:h.name})))
        .sort((a,b)=>a.date.localeCompare(b.date)).slice(0,3)
        .map(r=>'<p class="meta">'+esc(r.homeName)+' · '+esc(r.label)+' · '+esc(rocDate(r.date))+' · '+money(r.amount)+'</p>').join('')+
      '<div class="actions">'+btn('查看貸款','tab','loans')+btn('查看購屋帳本','tab','homes')+'</div></aside>' : '';
  const config = {
    goals:['新增目標','goal','先開一本想存的帳，例如旅費或加班費。目標金額可以晚點再填。',goalCard],
    loans:['新增貸款','loan','新增房貸或信貸，記下每期繳款。',loanCard],
    homes:['新增房屋','home','先新增房屋，就可以記訂金、裝潢和退款。',homeCard]
  }[tab];
  const openGoals=new Set([...main.querySelectorAll('details[data-goal-detail][open]')].map(e=>e.dataset.goalDetail));
  const archiveOpen=Boolean(main.querySelector('.goal-archive[open]'));
  const activeGoals=data.goals.filter(g=>!closedGoal(g)), archivedGoals=data.goals.filter(closedGoal).sort((a,b)=>b.closedOn.localeCompare(a.closedOn));
  const archive=archivedGoals.length?'<details class="goal-archive"'+(archiveOpen?' open':'')+'><summary>已結案（'+archivedGoals.length+'）</summary>'+archivedGoals.map(goalCard).join('')+'</details>':'';
  main.innerHTML=overview+'<div class="bar"><h2>'+names[tab]+'</h2>'+'<button type="button" class="sketch-add" data-act="'+config[1]+'" data-key="" data-record="" aria-label="'+config[0]+'" title="'+config[0]+'"></button>'+'</div>'+
    (tab==='goals'?(activeGoals.length?activeGoals.map(goalCard).join(''):'<div class="empty">'+config[2]+'</div>')+archive:(data[tab].length?data[tab].map(config[3]).join(''):'<div class="empty">'+config[2]+'</div>'));
  for(const el of main.querySelectorAll('details[data-goal-detail]'))if(openGoals.has(el.dataset.goalDetail))el.open=true;
  restoreYiqiDetails();
}
const field = (key,label,value='',type='text',attrs='') => '<label>'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
const num = (key,label,value='',min=0,step=1,max='') => field(key,label,value,'number','required min="'+min+'" step="'+step+'" '+(max?'max="'+max+'"':''));
function rocField(key,label,value,monthOnly,required,auto=false) {
  const shown=rocDate(value);
  return field(key,label+'・民國',shown,'text',
    'inputmode="numeric" data-roc="'+(monthOnly?'month':'day')+'" placeholder="'+(monthOnly?'115/12':'115/12/13')+'" '+
    (auto?'data-auto-date="'+esc(shown)+'" ':'')+(required?'required':''));
}
const dayField = (key,label,value,required=true) => rocField(key,label,value ?? date(),false,required,value===undefined);
const monthField = (key,label,value='',required=false,auto=false) => rocField(key,label,value,true,required,auto);

function formatTypedRoc(raw,monthOnly) {
  // Explicit separators in a complete, manually entered date are respected.
  if (!/^\d+$/.test(raw) && !/^\d{3}\/\d{3,4}$/.test(raw) && !/^\d{3}\/\d{2}\/\d{1,2}$/.test(raw)) return raw;
  const digits=raw.replaceAll('/','');
  if (digits.length>(monthOnly?5:7)) return raw;
  return [digits.slice(0,3),digits.slice(3,5),digits.slice(5)].filter(Boolean).join('/');
}
form.addEventListener('click',event=>{
  const input=event.target;
  if (!input.matches('[data-auto-date]') || input.value!==input.dataset.autoDate || input.dataset.dateTouched) return;
  input.value='';
  input.dataset.dateTouched='yes';
});
form.addEventListener('focusout',event=>{
  const input=event.target;
  if (!input.matches('[data-auto-date]') || input.value || !input.dataset.dateTouched) return;
  input.value=input.dataset.autoDate;
  delete input.dataset.dateTouched;
});
form.addEventListener('input',event=>{
  const input=event.target;
  if (!input.matches('[data-roc]') || event.isComposing) return;
  const raw=input.value;
  const formatted=formatTypedRoc(raw,input.dataset.roc==='month');
  if (formatted===raw) return;
  const digitsBefore=raw.slice(0,input.selectionStart).replace(/\D/g,'').length;
  input.value=formatted;
  let caret=0, digits=0;
  while (digits<digitsBefore && caret<formatted.length) {
    if (formatted[caret++]!=='/') digits++;
  }
  input.setSelectionRange(caret,caret);
});
const memo = value => '<label>備註<textarea name="note">'+esc(value)+'</textarea></label>';
const select = (key,label,options,value='') => '<label>'+label+'<select name="'+key+'">'+options.map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
const houses = value => select('home','連結購屋帳本', [['','暫不連結'],...data.homes.map(h=>[h.id,h.name])],value);
const amt = (f,key) => Number(f.get(key) ?? 0);
const dateKeys=new Set(['date','deadline','balanceDate']);
const monthKeys=new Set(['period','graceStart','graceEnd']);
const val = (f,key) => {
  const raw=String(f.get(key) ?? '').trim();
  return dateKeys.has(key) || monthKeys.has(key)?isoDate(raw,monthKeys.has(key)):raw;
};
function requiredName(f,key) {
  const value = val(f,key);
  if (!value) throw new Error('請填寫名稱');
  return value;
}
function openLedgerEditor(title,html,handler) {
  editorDirty=false;recordManagerBack=null;
  document.querySelector('#form-title').textContent = title;
  const fields=document.querySelector('#fields');
  fields.onclick=null;
  fields.innerHTML = html;
  document.querySelector('#form-save').hidden=false;
  document.querySelector('#error').textContent = '';
  submit = handler;
  if(!dialog.open)dialog.showModal();
}
function replace(rows,key,value) {
  const index = rows.findIndex(r=>r.id===key);
  if (index<0) rows.push(value);
  else rows[index]=value;
}
const record = (f,key) => ({id:key || id(),amount:amt(f,'amount'),date:val(f,'date'),note:val(f,'note')});
const categories = ['訂金','頭期款','工程款','交屋款','代書費','稅費','裝潢','家具家電','其他'];
function openRecordManager(card) {
  const refs=[...card.querySelectorAll('template.ledger-controls')].sort((a,b)=>b.dataset.date.localeCompare(a.dataset.date))
    .flatMap(row=>[...row.content.querySelectorAll('button')].map(button=>({row:row.dataset,button})));
  const choices=[...new Set(refs.map(ref=>ref.button.textContent))];
  const fields=document.querySelector('#fields');
  function menu(){
    fields.innerHTML='<div class="record-picker">'+choices.map((label,index)=>'<button type="button" data-kind="'+index+'">'+esc(label)+'</button>').join('')+'</div>';
  }
  const managerScope=()=>window.yiqiCloud?.guard()??storedRaw;
  const initialScope=managerScope();
  let kind=null;
  function rows(index){
      kind=index;
      const label=choices[index];
      fields.innerHTML='<button type="button" data-back>返回選操作</button><div class="record-picker">'+refs.map(({row,button},index)=>
        button.textContent===label?'<button type="button" data-choice="'+index+'"><span>'+esc(rocDate(row.date))+'</span><span>'+esc(row.label)+
        (row.note?'<small>'+esc(row.note)+'</small>':'')+'</span><b class="money">'+esc(row.amount)+'</b></button>':'').join('')+'</div>';
  }
  function manager(index=null){
    document.querySelector('#delete-record').hidden=true;
    openLedgerEditor('管理明細','',()=>{});
    document.querySelector('#form-save').hidden=true;
    kind=index;
    if(index===null)menu();else rows(index);
    fields.onclick=event=>{
      const choice=event.target.closest('[data-kind],[data-choice],[data-back]');
      if (!choice) return;
      if(choice.hasAttribute('data-back')){kind=null;menu();return;}
      if(choice.hasAttribute('data-kind')){rows(Number(choice.dataset.kind));return;}
      const selected=refs[Number(choice.dataset.choice)];
      if(selected){
        const previousKind=kind;
        dialog.close();handleRecordAction(selected.button.dataset);
        if(dialog.open)recordManagerBack=()=>{
          if(managerScope()!==initialScope){dialog.close();return;}
          manager(previousKind);
        };
      }
    };
  }
  manager();
}
main.addEventListener('change',event=>{
  const select=event.target.closest('select[data-goal-year]');if(!select)return;
  const g=item('goals',select.dataset.goalYear);if(!g)return;
  const year=goalYears(g).includes(select.value)?select.value:'all';
  goalYearChoice.set(g.id,year);
  select.closest('.goal-details').querySelector('.goal-year-body').innerHTML=goalYearBody(g,year);
});
main.addEventListener('click',event=>{
  const button=event.target.closest('[data-act]');
  if (!button) return;
  if (button.dataset.act==='manageRecords') {const card=button.closest('article');if(!card.querySelector('template.ledger-controls')){alert('此期間沒有可編輯的明細，可切換年度查詢。');return}openRecordManager(card);return;}
  handleRecordAction(button.dataset);
});
function handleRecordAction({act,key,record:rkey}) {
  const g=item('goals',key), l=item('loans',key), h=item('homes',key);
  const [paymentId,refundId]=rkey.split('/');
  const refundPayment=l?.entries.find(r=>r.id===paymentId);
  const oldLoanRefund=refundPayment && loanRefunds(refundPayment).find(r=>r.id===refundId);
  if (act==='tab') { navigateYiqiTab(key); return; }
  // Old phases are immutable; keep source IDs to prevent importing them again.
  if(closedGoal(g)&&['goal','move','incomeLink','closeGoal'].includes(act))return;
  if(act==='closeGoal'&&g){
    if(!canCloseGoal(g))return;
    try{
      if(g.start+sum(g.entries)!==0)throw new Error('請先將目前可用金額取出至零，再結案。');
      const who=googleGoalId(), source=g.incomeLink?.owner===who?goalSource(who):null;
      if(source&&goalIncomeAdditions(data.goals,who,source,date()).some(a=>a.goal===g.id)){
        refreshGoalIncome();throw new Error('還有未認列的收入，請先確認連動金額，再結案。');
      }
      const warning=g.incomeLink&&(!source||!source.selected.includes(g.incomeLink.category))?'\n目前尚未確認最新收入連動，請確認雲朵已記錄完整。':'';
      if(!confirm('確定結案「'+g.name+'」？將保留全部紀錄並停止收入連動。'+warning))return;
      save(next=>closeSavingGoal(next.goals.find(x=>x.id===g.id),date()));
      try{requestGoalIncome(who)}catch{}
    }catch(e){alert(e.message)}
    return;
  }
  if(act==='newGoalPhase'&&closedGoal(g)){
    document.querySelector('#delete-record').hidden=true;
    const previous=g.closedIncomeLink;
    const carryFields=previous?select('carry','收入連動',[['yes','沿用 '+previous.label],['no','暫不連動']],'yes')+dayField('date','開始認列日期',date())+'<p class="meta muted">請使用相同 Google 帳號。認列日期不可早於原目標結案日；已認列的收入不會重複存入。</p>':'';
    openLedgerEditor('開啟新目標',field('name','目標名稱',g.name,'text','required maxlength="80"')+field('target','目標金額（選填）','','number','min="1" step="1"')+dayField('deadline','目標日期（選填）','',false)+carryFields+memo(''),f=>{
      const name=requiredName(f,'name'), carry=Boolean(previous)&&val(f,'carry')==='yes', from=carry?val(f,'date'):'', who=googleGoalId();
      if(carry&&who!==previous.owner)throw new Error('請使用相同 Google 帳號開啟收入連動');
      save(next=>next.goals.push(createSuccessor(next.goals,next.goals.find(x=>x.id===g.id),{name,target:val(f,'target')?amt(f,'target'):null,deadline:val(f,'deadline'),note:val(f,'note'),carry,from,who,newId:id()})));
      try{requestGoalIncome(who)}catch{}
    });
    return;
  }
  const removals = {
    goal: g && {label:'存錢目標',detail:'存取明細會一起刪除，已記入購屋帳本的付款會保留。若重新連動原收入，可能再次認列。',change(next) {
      for (const home of next.homes) {
        for (const entry of home.entries) {
          if (g.entries.some(row=>row.id===entry.goalEntry)) delete entry.goalEntry;
        }
      }
      next.goals=next.goals.filter(x=>x.id!==key);
    }},
    loan: l && {label:'貸款',detail:'繳款和利率紀錄會一起刪除，購屋帳本也會扣除帶入的繳款。',change(next) {
      next.loans=next.loans.filter(x=>x.id!==key);
    }},
    home: h && {label:'購屋帳本',detail:'支出和退款會一起刪除。相連的貸款及存取紀錄會保留並解除連結。',change(next) {
      for (const goal of next.goals) {
        if (goal.home===key) goal.home='';
        for (const row of goal.entries) if (row.home===key) delete row.home;
      }
      for (const loan of next.loans) if (loan.home===key) loan.home='';
      next.homes=next.homes.filter(x=>x.id!==key);
    }},
    move: g?.entries.some(r=>r.id===rkey && !r.home && !r.incomeSource) && {label:'存取紀錄',change(next) {
      const goal=next.goals.find(x=>x.id===key);
      goal.entries=goal.entries.filter(r=>r.id!==rkey);
      if (goal.start+sum(goal.entries)<0) throw new Error('刪除後可用金額會小於零，請先調整相關取出紀錄。');
    }},
    rate: l?.rates.some(r=>r.date===rkey) && {label:'利率紀錄',change(next) {
      const loan=next.loans.find(x=>x.id===key);
      loan.rates=loan.rates.filter(r=>r.date!==rkey);
    }},
    payment: l?.entries.some(r=>r.id===rkey) && {label:'繳款紀錄',detail:'相連的購屋帳本會同步更新。',change(next) {
      const loan=next.loans.find(x=>x.id===key);
      loan.entries=loan.entries.filter(r=>r.id!==rkey);
    }},
    loanRefund: oldLoanRefund && {label:'貸款退款',detail:'實付和連結的購屋帳本會重新計算。',change(next) {
      const payment=next.loans.find(x=>x.id===key).entries.find(r=>r.id===paymentId);
      payment.refunds=loanRefunds(payment).filter(r=>r.id!==refundId);
    }},
    expense: h?.entries.some(r=>r.id===rkey && !r.parent) && {label:'支出',detail:'這筆支出的退款也會一起刪除。若曾從存錢目標付款，可用金額會加回。',change(next) {
      const home=next.homes.find(x=>x.id===key);
      const entry=home.entries.find(r=>r.id===rkey);
      if (entry.goalEntry) {
        for (const goal of next.goals) goal.entries=goal.entries.filter(r=>r.id!==entry.goalEntry);
      }
      home.entries=home.entries.filter(r=>r.id!==rkey && r.parent!==rkey);
    }},
    refund: h?.entries.some(r=>r.id===rkey && r.parent) && {label:'退款紀錄',change(next) {
      const home=next.homes.find(x=>x.id===key);
      home.entries=home.entries.filter(r=>r.id!==rkey);
    }}
  };
  if (act==='deleteHome') {
    const removal=removals.home;
    if (removal && confirm('確定刪除「'+h.name+'」？'+removal.detail)) {
      try {save(removal.change);} catch (error) {alert(error.message);}
    }
    return;
  }
  const deletion=removals[act];
  const deleteButton=document.querySelector('#delete-record');
  deleteButton.hidden=!deletion;
  deleteButton.onclick=()=>{
    if (!deletion || !confirm('確定刪除'+deletion.label+'？'+(deletion.detail ?? ''))) return;
    try {
      save(deletion.change);
      dialog.close();
    } catch(error) {
      document.querySelector('#error').textContent=error.message;
    }
  };
  if(act==='incomeLink'&&g){
    deleteButton.hidden=true;
    const who=googleGoalId();
    if(!who){alert('請使用相同 Google 帳號連動，並開啟億起有錢的雲端同步。');return}
    if(g.home||g.entries.some(r=>r.home)){alert('購屋帳本不能連動收入分類。');return}
    try{
      if(localStorage.getItem(goalRequest+who)===null){
        if(!confirm('允許億起有錢讀取同帳號的指定收入，作為存錢紀錄？'))return;
        requestGoalIncome(who,true);
      }
      const source=goalSource(who);
      if(!source&&!g.incomeLink){alert('請在同一個瀏覽器開啟雲朵記帳，至備份／設定允許「億起有錢」，再回來選擇收入分類。');return}
      const options=(source?.categories||[]).filter(c=>!data.goals.some(x=>x.id!==g.id&&x.incomeLink?.owner===who&&x.incomeLink.category===c.key));
      const old=g.incomeLink;
      if(old&&!options.some(c=>c.key===old.category))options.unshift({key:old.category,label:old.label});
      openLedgerEditor('連動收入',
        '<p class="meta muted">請使用相同 Google 帳號連動。取出只扣減此目標的可用金額，不會記入雲朵支出。已帶入的紀錄會保留；如來源修改或刪除，請自行調整。</p>'+
        (options.length?select('category','收入分類',options.map(c=>[c.key,c.label]),old?.category||'加班費')+dayField('date','開始認列日期',old?.from||date())+'<p class="meta muted">若已手動存過同一筆收入，請選擇之後的日期，避免重複。</p>':'<p>等待雲朵提供收入分類。</p>')+
        (old?'<button type="button" id="stop-goal-income">停止連動</button>':''),f=>{
          if(googleGoalId()!==who||!goalSource(who))throw new Error('請先確認同帳號及雲朵授權');
          const category=val(f,'category'), selected=options.find(c=>c.key===category), from=val(f,'date');
          if(!selected||!validGoalDate(from))throw new Error('請選擇收入分類及日期');
          if(data.goals.some(x=>x.id!==g.id&&x.incomeLink?.owner===who&&x.incomeLink.category===category))throw new Error('已連動至其他目標');
          save(next=>{const goal=next.goals.find(x=>x.id===g.id);goal.incomeVirtual=true;goal.incomeLink={owner:who,category,label:selected.label,from}});
          requestGoalIncome(who);
        });
      if(!options.length||!source)document.querySelector('#form-save').hidden=true;
      const stop=document.querySelector('#stop-goal-income');
      if(stop)stop.onclick=()=>{if(confirm('停止連動？已存入的紀錄會保留。'))try{save(next=>{delete next.goals.find(x=>x.id===g.id).incomeLink});requestGoalIncome(who);dialog.close()}catch(e){alert(e.message)}};
    }catch(e){alert(e.message)}
    return;
  }
  if (act==='goal') {
    openLedgerEditor(g?'編輯目標':'新增目標',field('name','目標名稱',g?.name,'text','required maxlength="80"')+field('target','目標金額（選填）',g?.target ?? '','number','min="1" step="1"')+num('start','起始已存金額',g?.start ?? 0)+dayField('deadline','目標日期（選填）',g?.deadline ?? '',false)+(virtualGoal(g)?'<p class="meta muted">此存錢目標不連結購屋帳本。</p>':houses(g?.home))+memo(g?.note)+(canCloseGoal(g)?'<button type="button" id="close-saving-goal" class="goal-close-action">結案</button><p class="meta muted">可用餘額須為零。結案後保留紀錄並停止收入連動。</p>':''),f=>save(next=>{
      const start=amt(f,'start'), entries=g?.entries ?? [];
      if (start+sum(entries)<0) throw new Error('起始金額不足以保留現有取出紀錄');
      const home=val(f,'home');
      if (g && home!==g.home && entries.some(r=>r.home)) throw new Error('這個目標已有購屋付款紀錄');
      replace(next.goals,key,{...g,id:key||id(),name:requiredName(f,'name'),target:val(f,'target') ? amt(f,'target') : null,start,deadline:val(f,'deadline'),home,note:val(f,'note'),entries});
    }));
    const finish=document.querySelector('#close-saving-goal');
    if(finish)finish.onclick=()=>{if(g.start+sum(g.entries)!==0){document.querySelector('#error').textContent='請先取出至零，再結案。';return}dialog.close();handleRecordAction({act:'closeGoal',key:g.id,record:''})};
  }
  if (act==='move') {
    const old=g.entries.find(r=>r.id===rkey);
    if(old?.incomeSource)return;
    const house=rkey==='house';
    const out=house || rkey==='out' || old?.amount<0;
    openLedgerEditor(old?'編輯存取':house?'付購屋款':out?'取出':'存一筆',
      (house?select('label','支出分類',categories.map(x=>[x,x])):'')+
      num('amount','金額',old?Math.abs(old.amount):'',1)+
      (!old && rkey==='out' && g.start+sum(g.entries)>0?'<button type="button" id="fill-available">花光了</button>':'')+dayField('date','日期',old?.date)+memo(old?.note),f=>save(next=>{
        const goal=next.goals.find(x=>x.id===key);
        const row=record(f,old?.id);
        if(out) row.amount=-row.amount;
        const available=goal.start+sum(goal.entries.filter(r=>r.id!==old?.id))+row.amount;
        if (available<0) throw new Error('手上可用金額不足');
        if (house) {
          const home=next.homes.find(x=>x.id===goal.home);
          home.entries.push({...row,id:id(),amount:-row.amount,label:val(f,'label'),status:'paid',parent:'',goalEntry:row.id});
          row.home=home.id;
        }
        replace(goal.entries,old?.id,row);
      }));
    const fillAvailable=document.querySelector('#fill-available');
    if (fillAvailable) fillAvailable.onclick=()=>{
      form.elements.amount.value=g.start+sum(g.entries);
    };
  }
  if (act==='loan') {
    openLedgerEditor(l?'編輯貸款':'新增貸款',field('name','貸款名稱',l?.name,'text','required maxlength="80" placeholder="例如：新家、台企銀・新家"')+
      select('kind','種類',['房貸','信貸','其他'].map(x=>[x,x]),l?.kind)+field('bank','銀行',l?.bank)+
      num('original','貸款金額',l?.original,1)+num('years','貸款年限（未知填 0）',l?.years ?? 0)+
      select('repayment','還款方式',repaymentOptions,l?.repayment)+
      monthField('graceStart','寬限期開始月（選填）',l?.graceStart?.slice(0,7) ?? '')+monthField('graceEnd','寬限期結束月（選填）',l?.graceEnd?.slice(0,7) ?? '')+
      num('payment','每期預計扣款',l?.payment)+num('day','每月繳款日',l?.day ?? 15,1,1,31)+
      num('remind','提前幾天在 App 內提醒',l?.remind ?? 3,0,1,31)+
      (l?'':field('rate','目前利率 %（選填）','','number','min="0" step="0.001"'))+
      num('balance','剩餘本金紀錄',l?.balance ?? 0)+dayField('balanceDate','本金紀錄日期（選填）',l?.balanceDate ?? '',false)+
      num('remainingTerms','該日剩餘本金攤還期數（不含寬限期，未知填 0）',l?.remainingTerms ?? 0,0,1,1200)+
      num('extraGoal','額外還本目標（選填，0 表示未設定）',l?.extraGoal ?? 0)+houses(l?.home)+memo(l?.note),
      f=>save(next=>{
        const startMonth=val(f,'graceStart'), endMonth=val(f,'graceEnd');
        if ([startMonth,endMonth].some(month=>month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) throw new Error('請輸入有效的寬限期年月');
        if (startMonth && (!endMonth || endMonth<startMonth)) throw new Error('請填寫寬限期結束月，且不能早於開始月');
        const graceStart=startMonth?startMonth+'-01':'';
        const graceEnd=endMonth?dateInMonth(endMonth,31):'';
        const rates=l?.rates ?? [];
        if (!l && val(f,'rate')) rates.push({date:date(),rate:amt(f,'rate')});
        replace(next.loans,key,{id:key||id(),name:requiredName(f,'name'),repayment:val(f,'repayment'),graceStart,graceEnd,kind:val(f,'kind'),bank:val(f,'bank'),original:amt(f,'original'),years:amt(f,'years'),payment:amt(f,'payment'),day:amt(f,'day'),remind:amt(f,'remind'),balance:amt(f,'balance'),balanceDate:val(f,'balanceDate'),remainingTerms:amt(f,'remainingTerms'),extraGoal:amt(f,'extraGoal'),home:val(f,'home'),note:val(f,'note'),entries:l?.entries ?? [],rates});
      }));
  }
  if (act==='rate') {
    const old=l.rates.find(r=>r.date===rkey);
    openLedgerEditor(old?'編輯利率':'記利率',num('rate','年利率 %',old?.rate ?? '',0,0.001)+dayField('date','生效日',old?.date),f=>save(next=>{
      const rates=next.loans.find(x=>x.id===key).rates;
      const on=val(f,'date'), rate=amt(f,'rate');
      const existing=rates.find(r=>r.date===on);
      if (old && old.date!==on && existing) throw new Error('該生效日已有利率紀錄');
      const row=rates.find(r=>r.date===old?.date) ?? existing;
      if (row) Object.assign(row,{date:on,rate}); else rates.push({date:on,rate});
    }));
  }
  if (act==='payment') {
    const old=l.entries.find(r=>r.id===rkey);
    const historical=rkey==='history' || old;
    const preset=historical?null:estimatePayment(l,currentMonth());
    openLedgerEditor(old?'編輯繳款':historical?'補登／額外還本':'確認已繳',
      (historical?select('extra','種類',[['no','每期繳款'],['yes','額外還本']],old?.extra?'yes':'no'):'')+
      monthField('period','繳款期別',old?.period || currentMonth(),true,!old)+
      num('amount','實際扣款',old?.amount ?? preset?.amount ?? l.payment)+field('principal','其中本金（選填）',old && hasPrincipal(old) ? old.principal : preset?.principal ?? '','number','min="0" step="1"')+
      (!old?'<div class="actions"><button type="button" id="fill-loan-estimate">帶入本期試算</button></div><p id="loan-estimate" class="meta muted" aria-live="polite">'+
        (preset?forecastLine(preset)+'。已帶入估計值，可核對後修改。':'')+'</p>':'')+
      '<p class="meta muted">本金可從銀行的房貸繳款明細或攤還表查到。若本次扣款只有本金和利息，扣款減本金就是利息。</p>'+
      dayField('date','實際繳款日',old?.date)+memo(old?.note),f=>save(next=>{
        const rows=next.loans.find(x=>x.id===key).entries;
        const row={...record(f,old?.id),period:val(f,'period'),extra:val(f,'extra')==='yes'};
        row.principalKnown=Boolean(val(f,'principal')) || row.extra;
        row.principal=val(f,'principal') ? amt(f,'principal') : row.extra ? row.amount : 0;
        if (row.principal>row.amount) throw new Error('本金不能超過實際扣款');
        if (old?.refunds) row.refunds=old.refunds;
        if (!validRefundAmounts(row)) throw new Error('扣款或本金金額不足以保留既有退款，請先調整退款明細');
        if (!row.extra && rows.some(r=>r.id!==row.id && !r.extra && r.period===row.period)) throw new Error('這一期已記過，可在繳款明細編輯');
        replace(rows,old?.id,row);
      }));
    if (!old) document.querySelector('#fill-loan-estimate').onclick=()=>{
      const label=document.querySelector('#loan-estimate');
      let estimate;
      try {estimate=form.elements.extra?.value==='yes'?null:estimatePayment(l,isoDate(form.elements.period.value,true));}
      catch(error){label.textContent=error.message;return;}
      if (!estimate) {
        label.textContent='此期無法試算。請確認編輯貸款中的本金紀錄、日期、利率和剩餘攤還期數，並補齊中間各期本金。';
        return;
      }
      form.elements.amount.value=estimate.amount;
      form.elements.principal.value=estimate.principal;
      label.textContent=forecastLine(estimate)+'。已帶入估計值，可核對後修改。';
    };
  }
  if (act==='loanRefund' || act==='loanRefundReceived') {
    const payment=refundPayment;
    const old=oldLoanRefund;
    const remaining=payment.amount-sum(loanRefunds(payment).filter(r=>r.id!==old?.id));
    const receiving=act==='loanRefundReceived';
    openLedgerEditor(receiving?'確認收到退款':old?'編輯貸款退款':'記貸款退款',
      (receiving?'<p class="meta">收到退款 '+money(old.amount)+'</p>':
        select('status','退款狀態',[['received','已收到'],['pending','待退款']],old?.status)+
        select('kind','退款項目',hasPrincipal(payment)?refundKinds:refundKinds.slice(0,1),old?.kind)+
        num('amount','退款金額',old?.amount ?? '',1,1,remaining))+
      dayField('date','退款日期',receiving?undefined:old?.date)+memo(old?.note),f=>save(next=>{
        const changed=next.loans.find(x=>x.id===key).entries.find(r=>r.id===paymentId);
        changed.refunds ??= [];
        const row=receiving?{...old,status:'received',date:val(f,'date'),note:val(f,'note')}:
          {...record(f,old?.id),kind:val(f,'kind'),status:val(f,'status')};
        replace(changed.refunds,old?.id,row);
        if (!validRefundAmounts(changed)) throw new Error('退款金額超過這期扣款或該退款項目的金額');
      }));
  }
  if (act==='home') {
    openLedgerEditor(h?'編輯房屋':'新增房屋',field('name','房屋名稱',h?.name,'text','required maxlength="80"')+memo(h?.note),f=>save(next=>{
      replace(next.homes,key,{id:key||id(),name:requiredName(f,'name'),note:val(f,'note'),entries:h?.entries ?? []});
    }));
  }
  if (act==='openLoan') {
    navigateYiqiTab('loans');
    const card=[...main.querySelectorAll('[data-act="loan"]')].find(button=>button.dataset.key===key)?.closest('article');
    card?.scrollIntoView({block:'start'});
  }
  if (act==='expense') {
    const old=h.entries.find(r=>r.id===rkey);
    const children=h.entries.filter(r=>r.parent===old?.id);
    openLedgerEditor(old?'編輯支出':'記一筆支出',select('label','分類',categories.map(x=>[x,x]),old?.label)+
      select('status','狀態',(children.length || old?.goalEntry)?[['paid','已付']]:[['paid','已付'],['pending','待付'],['cancelled','已取消']],old?.status)+
      num('amount','金額',old?.amount,Math.max(1,sum(children)))+dayField('date','付款日期',old?.date)+memo(old?.note),f=>save(next=>{
        const row={...record(f,old?.id),label:val(f,'label'),status:val(f,'status'),parent:''};
        if (row.amount<sum(children)) throw new Error('付款不能低於已記錄的退款');
        if (old?.goalEntry) {
          const goal=next.goals.find(x=>x.entries.some(e=>e.id===old.goalEntry));
          const withdrawal=goal.entries.find(e=>e.id===old.goalEntry);
          if (goal.start+sum(goal.entries)-withdrawal.amount-row.amount<0) throw new Error('存錢目標的可用金額不足');
          Object.assign(withdrawal,{amount:-row.amount,date:row.date,note:row.note});
          row.goalEntry=old.goalEntry;
        }
        replace(next.homes.find(x=>x.id===key).entries,old?.id,row);
      }));
  }
  if (act==='refund') {
    const selected=h.entries.find(r=>r.id===rkey);
    const old=selected.parent?selected:null;
    const parent=old?h.entries.find(r=>r.id===old.parent):selected;
    const limit=parent.amount-sum(h.entries.filter(r=>r.parent===parent.id && r.id!==old?.id));
    openLedgerEditor(old?'編輯退款':'記退款',select('status','退款狀態',[['refund','已收到'],['refundPending','待退款']],old?.status)+
      num('amount','退款金額',old?.amount ?? limit,1,1,limit)+dayField('date','退款日期',old?.date)+memo(old?.note),f=>save(next=>{
        replace(next.homes.find(x=>x.id===key).entries,old?.id,{...record(f,old?.id),label:parent.label,status:val(f,'status'),parent:parent.id});
      }));
  }
  if (act==='settle' || act==='cancel') {
    const row=h.entries.find(r=>r.id===rkey);
    openLedgerEditor(act==='cancel'?'取消待付款':row.status==='pending'?'確認付款':'確認收到退款',
      act==='cancel'?memo(row.note):dayField('date','入帳日')+memo(row.note),f=>save(next=>{
        const changed=next.homes.find(x=>x.id===key).entries.find(r=>r.id===rkey);
        changed.status=act==='cancel'?'cancelled':row.status==='pending'?'paid':'refund';
        changed.date=val(f,'date') || changed.date;
        changed.note=val(f,'note');
      }));
  }
}
form.addEventListener('submit',event=>{
  event.preventDefault();
  try {
    submit(new FormData(form));
    dialog.close();
  } catch(error) {
    document.querySelector('#error').textContent=error.message || '儲存失敗';
  }
});
document.querySelector('#close').onclick=()=>closeYiqiEditor();
document.querySelector('#home-settings').onclick=()=>{
  const namesList=Object.entries(names);
  const positions=['第一個（開啟時顯示）','第二個','第三個'];
  const deleteButton=document.querySelector('#delete-record');
  deleteButton.hidden=true;
  deleteButton.onclick=null;
  openLedgerEditor('首頁設定',field('title','首頁標題',prefs.title,'text','maxlength="24" placeholder="億起有錢"')+
    field('subtitle','副標題（可留空）',prefs.subtitle,'text','maxlength="64"')+
    prefs.order.map((key,index)=>select('position'+index,positions[index],namesList,key)).join('')+
    '<div class="actions"><button type="button" id="reset-home-settings">填入預設值</button></div>',
    values=>{
      const next={title:val(values,'title')||defaults.title,subtitle:val(values,'subtitle'),
        order:positions.map((_,index)=>val(values,'position'+index))};
      if (new Set(next.order).size!==3 || next.order.some(key=>!Object.hasOwn(names,key))) {
        throw new Error('三個欄位請各選一個不同的分頁。');
      }
      if (window.yiqiCloud?.save(data,next)==null) localStorage.setItem(prefsKey,JSON.stringify(next));
      prefs=next;
      tab=prefs.order[0];
      resetYiqiNavigation();
      renderHomePreferences();
      render();
    });
  document.querySelector('#reset-home-settings').onclick=()=>{
    form.elements.title.value=defaults.title;
    form.elements.subtitle.value=defaults.subtitle;
    defaults.order.forEach((key,index)=>{form.elements['position'+index].value=key;});
    document.querySelector('#error').textContent='';
  };
};
document.querySelector('nav').onclick=event=>{
  const b=event.target.closest('[data-tab]');
  if(b)navigateYiqiTab(b.dataset.tab);
};
document.querySelector('#backup').onclick=()=>{
  if (locked && storedRaw===null) return;
  const contents=locked?storedRaw:JSON.stringify(data,null,2);
  const url=URL.createObjectURL(new Blob([contents],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url;a.download='yiqi-'+(locked?'recovery-':'')+rocDate(date()).replaceAll('/','-')+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
const file=document.querySelector('#file');
document.querySelector('#restore').onclick=()=>file.click();
file.onchange=async()=>{
  try {
    const selected=file.files[0];
    if (!selected) return;
    const scope=window.yiqiCloud?.guard()??storedRaw;
    const restored=parseBackup(await selected.text());
    const stillCurrent=()=>scope===(window.yiqiCloud?.guard()??storedRaw);
    const connected=Boolean(window.yiqiCloud?.active());
    if (!stillCurrent()) throw new Error('帳本已更新，請重新選取備份檔');
    const message=connected?'以這份備份取代目前雲端帳本？這也會同步到其他裝置。覆蓋前版本會留在這台裝置的雲端同步視窗供下載。':'以這份備份取代目前資料？';
    if (!confirm(message)) return;
    if (!stillCurrent()) throw new Error('帳本已更新，請重新選取備份檔');
    if (window.yiqiCloud?.save(restored,prefs,true)==null) {
      if (localStorage.getItem(storageKey)!==storedRaw) throw new Error('另一個視窗已更新資料，請重新整理後再操作');
      const serialized=JSON.stringify(restored);
      localStorage.setItem(storageKey,serialized);
      storedRaw=serialized;
    }
    data=restored;locked=false;render();
  } catch(error) {
    alert(error.message || '無法還原');
  } finally {file.value='';}
};
const install=document.querySelector('#install');
let installPrompt;
addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();installPrompt=event;install.hidden=false;
});
install.onclick=async()=>{
  const prompt=installPrompt;
  installPrompt=null;install.hidden=true;
  await prompt?.prompt();
};
addEventListener('appinstalled',()=>{install.hidden=true;installPrompt=null;});
addEventListener('storage',event=>{
  if (window.yiqiCloud?.active()) return;
  if (event.key===prefsKey) {
    prefs=readPrefs(event.newValue);
    renderHomePreferences();
    render();
    return;
  }
  if (event.key!==storageKey || dialog.open) return;
  loadStored(event.newValue);
  render();
});
function loadStored(raw) {
  storedRaw=raw;
  try {
    data=raw===null?blank():parseBackup(raw);
    locked=false;
  } catch {
    locked=true;
  }
}
// Navigation only: no ledger or cloud data is written by Back.
let yiqiTrail=[], yiqiDetails=[], yiqiTab=tab, yiqiRoot=prefs.order[0], yiqiEpoch=0;
let yiqiGuardRemoving=false, yiqiGuardPending=false,handling=false,activeDepth=0;
const yiqiMarker='yiqiBack30',token=Math.random().toString(36).slice(2);
const yiqiCloudPanel=document.querySelector('#yiqi-cloud-panel');
function resetYiqiNavigation(){
  yiqiTrail=[];yiqiDetails=[];yiqiTab=tab;yiqiRoot=prefs.order[0];
  yiqiEpoch=window.yiqiCloud?.navigationEpoch?.()??0;
  recordManagerBack=null;
}
function reconcileYiqiNavigation(){
  if(yiqiEpoch!==(window.yiqiCloud?.navigationEpoch?.()??0)){
    resetYiqiNavigation();
    for(const d of main.querySelectorAll('details[open]'))d.open=false;
  }
  if(yiqiRoot!==prefs.order[0]||yiqiTab!==tab)resetYiqiNavigation();
}
function yiqiDetailKey(d){
  if(d.classList.contains('goal-archive'))return 'archive';
  if(d.dataset.goalDetail)return 'goal:'+d.dataset.goalDetail;
  const card=d.closest('article');
  const owner=card?.querySelector('[data-act="loan"],[data-act="home"]');
  return owner?owner.dataset.act+':'+owner.dataset.key+':'+[...card.querySelectorAll('details')].indexOf(d):null;
}
function restoreYiqiDetails(){
  for(const d of main.querySelectorAll('details'))if(yiqiDetails.includes(yiqiDetailKey(d)))d.open=true;
}
function navigateYiqiTab(next){
  reconcileYiqiNavigation();
  if(!Object.hasOwn(names,next)||tab===next)return;
  if(next===prefs.order[0])yiqiTrail=[];
  else yiqiTrail.push({tab,details:[...yiqiDetails],scroll:window.scrollY});
  yiqiDetails=[];tab=yiqiTab=next;
  // Do not transfer disclosure state from the previous page.
  for(const d of main.querySelectorAll('details[open]'))d.open=false;
  render();window.scrollTo(0,0);syncYiqiGuard();
}
function closeYiqiEditor(){
  if(editorDirty&&!confirm('尚未儲存的修改將會放棄，確定返回？'))return;
  editorDirty=false;
  if(recordManagerBack){const back=recordManagerBack;recordManagerBack=null;back();return;}
  const previous=document.querySelector('#fields [data-back]');
  if(previous){previous.click();return;}
  dialog.close();
}
function yiqiOpenDetails(){
  return [...main.querySelectorAll('details[open]')].filter(d=>yiqiDetails.includes(yiqiDetailKey(d))&&!d.parentElement?.closest('details:not([open])'));
}
function depth(){
 const core=tab===prefs.order[0]?0:Math.max(1,yiqiTrail.length);
 const manager=dialog.open?(recordManagerBack?3:document.querySelector('#fields [data-back]')?2:1):0;
 return core+yiqiOpenDetails().length+manager+(yiqiCloudPanel?.open?1:0);
}
function historyDepth(){const s=history.state;return s?.[yiqiMarker]===token&&Number.isSafeInteger(s.backDepth)?s.backDepth:0;}
function goDepth(delta){if(delta){yiqiGuardRemoving=true;history.go(delta);}}
function alignYiqi(){
 if(yiqiGuardRemoving||handling)return;
 const want=depth(),current=historyDepth();activeDepth=current;
 if(want<current){goDepth(want-current);return;}
 for(let level=current+1;level<=want;level++){history.pushState({...history.state,[yiqiMarker]:token,backDepth:level},'');activeDepth=level;}
}
function syncYiqiGuard(){reconcileYiqiNavigation();alignYiqi();}
function queueYiqiGuard(){
  if(yiqiGuardPending)return;
  yiqiGuardPending=true;queueMicrotask(()=>{yiqiGuardPending=false;syncYiqiGuard();});
}
function backYiqiLayer(){
  if(dialog.open){closeYiqiEditor();return;}
  if(yiqiCloudPanel?.open){yiqiCloudPanel.close();return;}
  const open=yiqiOpenDetails();
  const top=yiqiDetails.slice().reverse().map(key=>open.find(d=>yiqiDetailKey(d)===key)).find(Boolean);
  if(top){
    // Close the innermost visible child first.
    const target=open.filter(d=>top.contains(d)).at(-1)||top;
    target.open=false;yiqiDetails=yiqiDetails.filter(key=>key!==yiqiDetailKey(target));return;
  }
  if(tab!==prefs.order[0]){
    const previous=yiqiTrail.pop();
    tab=yiqiTab=previous?.tab??prefs.order[0];
    yiqiDetails=previous?.details??[];
    for(const d of main.querySelectorAll('details[open]'))d.open=false;
    render();window.scrollTo(0,previous?.scroll??0);
  }
}
window.addEventListener('popstate',()=>{
 const landed=historyDepth(),prior=activeDepth;activeDepth=landed;
 if(yiqiGuardRemoving){yiqiGuardRemoving=false;syncYiqiGuard();return;}
 if(landed>=prior){syncYiqiGuard();return;}
 handling=true;try{reconcileYiqiNavigation();backYiqiLayer();}finally{handling=false;}
 const want=depth();if(want>landed&&want<=prior){goDepth(want-landed);return;}
 syncYiqiGuard();
 });
window.addEventListener('pageshow',queueYiqiGuard);
main.addEventListener('click',event=>{
  const summary=event.target.closest('summary');
  if(!summary)return;
  const d=summary.parentElement;
  if(d.tagName!=='DETAILS')return;
  const key=yiqiDetailKey(d);
  if(!key)return;
  yiqiDetails=yiqiDetails.filter(x=>x!==key);
  if(!d.open)yiqiDetails.push(key);
  // The native summary toggles after the click listener.
  setTimeout(queueYiqiGuard,0);
});
for(const type of ['input','change'])form.addEventListener(type,()=>{if(dialog.open)editorDirty=true;});
form.addEventListener('click',event=>{
  if(event.target.closest('#reset-home-settings,#fill-available,#fill-loan-estimate'))editorDirty=true;
});
dialog.addEventListener('cancel',event=>{event.preventDefault();closeYiqiEditor();queueYiqiGuard();});
dialog.addEventListener('close',()=>{if(!dialog.open){editorDirty=false;recordManagerBack=null;}queueYiqiGuard();});
yiqiCloudPanel?.addEventListener('close',queueYiqiGuard);
new MutationObserver(queueYiqiGuard).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
try {
  loadStored(localStorage.getItem(storageKey));
  prefs=readPrefs(localStorage.getItem(prefsKey));
  tab=prefs.order[0];
} catch {
  locked=true;
}
if ('serviceWorker' in navigator && location.protocol!=='file:') navigator.serviceWorker.register('./sw.js').catch(console.error);
renderHomePreferences();
render();
