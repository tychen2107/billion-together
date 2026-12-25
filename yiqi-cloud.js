/* 億起有錢：獨立的雲端帳本，不寫入小金庫或雲朵記帳；收入橋接獨立處理。 */
(() => {
 'use strict';
 const cfg={
      apiKey: "AIzaSyAx6o-ShErgtyJF2Dtrm_ZVfY4JyUOowqI",
      authDomain: "little-vault-tyc.firebaseapp.com",
      projectId: "little-vault-tyc",
      storageBucket: "little-vault-tyc.firebasestorage.app",
      messagingSenderId: "150118678621",
      appId: "1:150118678621:web:dc969ae6b5a6991059cdb4"
    };
 const sdk='https://www.gstatic.com/firebasejs/11.0.2/';
 const prefix='yiqi-cloud-sync-v1:', activeKey=prefix+'active';
 const dbPath='yiqiLedgerAccounts';
 const partSize=160000,maxParts=12;
 const storage=localStorage;
 const copy=x=>JSON.parse(JSON.stringify(x));
 const signature=x=>JSON.stringify(x);
 const same=(a,b)=>signature(a)===signature(b);
 const has=d=>count(d)>0||!same(d.prefs,defaults);
 const count=d=>d.ledger.goals.length+d.ledger.loans.length+d.ledger.homes.length;
 const validId=uid=>typeof uid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(uid);
 function validate(input){
  if(input?.format!=='yiqi-sync-v1'||!input.ledger||!input.prefs)throw Error('雲端帳本格式不正確，未覆蓋任何資料。');
  return {format:'yiqi-sync-v1',ledger:parseBackup(signature(input.ledger)),prefs:readPrefs(signature(input.prefs))};
 }
 const ui=id=>document.getElementById('yiqi-cloud-'+id);
 const proposed=(ledger,settings)=>validate({format:'yiqi-sync-v1',ledger,prefs:settings});
 const parse=(key,fallback)=>{const raw=storage.getItem(key);return raw===null?fallback:JSON.parse(raw)};
 const guest=()=>proposed(parse(storageKey,blank()),readPrefs(storage.getItem(prefsKey)));
 const keyOf=uid=>prefix+'account:'+uid;
 function load(uid){
  const state=parse(keyOf(uid),null);
  if(!state)return null;
  if(!Number.isSafeInteger(state.rev)||state.rev<0||typeof state.stamp!=='string'||typeof state.dirty!=='boolean')throw Error('本機帳本格式無法讀取。');
  return {...state,data:validate(state.data)};
 }
 let uid=null, cache=null, onlineUser=null, auth=null, api=null, fs=null, db=null, loading=null, authKnown=false;
 let busy=false, timer, lastTry=0, issue='', collision=false, tabStale=false, freshRead=false, generation=0;
 const panel=ui('panel'),opener=ui('open');
 function repaint(){
  const title=uid?'雲端帳本':'本機帳本';
  let status=issue;
  if(!status){
   status=busy?'處理中…':uid?(collision?'其他裝置也有修改，兩邊的資料都保留。':
    cache?.dirty?(navigator.onLine?'已存在本機，等待同步。':'離線中，已存在本機，連線後會補同步。'):
    cache?.savedAt?(freshRead?'已同步：':'上次確認同步：')+new Date(cache.savedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):
    '雲端帳本尚未完成第一次同步。'):onlineUser?'已登入，但仍在本機帳本。請按「開啟同步」。':'資料只在這個瀏覽器。登入不會自動上傳。';
  }
  ui('badge').textContent=uid?(collision||tabStale?'☁ 請檢查':cache?.dirty?'☁ 待同步':freshRead?'☁ 已同步':'☁ 雲端帳本'):'☁ 本機帳本';
  ui('title').textContent=title+' · 雲端同步';
  ui('identity').textContent=onlineUser?.email|| (uid?'離線使用已啟用的帳本':'尚未登入');
  ui('status').textContent=status;
  ui('login').hidden=Boolean(onlineUser);
  ui('enable').hidden=!onlineUser||Boolean(uid);
  ui('now').hidden=!uid||collision||tabStale;
  ui('resolve').hidden=!uid||!collision||tabStale;
  ui('reload').hidden=!tabStale;
  ui('recover').hidden=!uid||!storage.getItem(prefix+'recovery:'+uid);
  ui('logout').hidden=!(onlineUser||uid);
  for(const name of ['login','enable','now','resolve','logout'])ui(name).disabled=busy;
  if(!busy&&authKnown&&uid&&onlineUser?.uid===uid)queueMicrotask(()=>window.yiqiRefreshIncomeGoals?.());
 }
 function view(snapshot){
  if(dialog.open)dialog.close();
  data=copy(snapshot.ledger);prefs=copy(snapshot.prefs);locked=false;
  renderHomePreferences();render();repaint();
 }
 function write(next, expected){
  if(expected&&load(uid)?.stamp!==expected.stamp)throw Error('另一個分頁已修改帳本。請重新整理後再操作。');
  const entry={...next,stamp:crypto.randomUUID()};
  storage.setItem(keyOf(uid),JSON.stringify(entry));
  cache=entry;
  return entry;
 }
 function report(e){
  const code=e?.code||'';
  if(code==='permission-denied')issue='雲端尚無權限，資料仍保留本機。請確認 Firebase 規則已發布。';
  else if(code==='auth/unauthorized-domain')issue='這個網址尚未獲准使用 Google 登入。';
  else if(code==='auth/popup-blocked'||code==='auth/operation-not-supported-in-this-environment')issue='登入視窗被擋住了，請用 Chrome 開啟億起有錢後再試。';
  else if(code==='auth/popup-closed-by-user'||code==='auth/cancelled-popup-request')issue='未完成登入，帳本沒有變更。';
  else if(e?.name==='QuotaExceededError')issue='本機空間不足。請先下載 JSON 備份，不要清除網站資料。';
  else issue=e?.message||'暫時無法連線，請稍後再試。';
  repaint();
 }
 function loadSDK(){
  if(loading)return loading;
  loading=Promise.all([import(sdk+'firebase-app.js'),import(sdk+'firebase-auth.js'),import(sdk+'firebase-firestore.js')]).then(([appAPI,authAPI,firestore])=>{
   const app=appAPI.initializeApp(cfg,'yiqi-ledger');
   api=authAPI;fs=firestore;auth=api.getAuth(app);db=fs.getFirestore(app);
   api.onAuthStateChanged(auth,u=>{
    authKnown=true;
    onlineUser=u||null;freshRead=false;issue='';
    if(uid&&u?.uid!==uid)switchToGuest();
    repaint();
    if(uid&&u?.uid===uid)schedule(100);
   },report);
  }).catch(e=>{loading=null;throw e});
  return loading;
 }
 function refs(id){
  const head=fs.doc(db,dbPath,id);
  return {head,part:i=>fs.doc(db,dbPath,id,'parts',String(i))};
 }
 function version(s){
  if(!s.exists())return null;
  const h=s.data();
  if(h.schema!==1||!Number.isSafeInteger(h.rev)||h.rev<1||!Number.isInteger(h.parts)||h.parts<1||h.parts>maxParts)
   throw Error('雲端備份格式無法確認，沒有覆蓋本機帳本。');
  return h;
 }
 async function remote(id,known){
  const r=refs(id);
  for(let tries=0;tries<3;tries++){
   const head=version(await fs.getDocFromServer(r.head));
   if(!head||head.rev===known)return {head,data:null};
   const pieces=await Promise.all(Array.from({length:head.parts},(_,i)=>fs.getDocFromServer(r.part(i))));
   const again=version(await fs.getDocFromServer(r.head));
   if(again?.rev!==head.rev)continue;
   if(pieces.some(p=>!p.exists()||p.data().rev!==head.rev||typeof p.data().text!=='string'))throw Error('雲端備份不完整，沒有覆蓋本機帳本。');
   return {head,data:validate(JSON.parse(pieces.map(p=>p.data().text).join('')))};
  }
  throw Error('另一個裝置正在同步，請稍後再試。');
 }
 function split(text){
  const parts=[];
  for(let i=0;i<text.length;){
   let j=Math.min(i+partSize,text.length);
   const c=text.charCodeAt(j-1);
   if(j<text.length&&c>=0xd800&&c<=0xdbff)j--;
   parts.push(text.slice(i,j));i=j;
  }
  if(parts.length>maxParts)throw Error('帳本超過雲端備份容量。資料已留在本機，請下載 JSON 備份。');
  return parts;
 }
 async function push(id,sent,isCurrent){
  const data=split(signature(sent.data)),r=refs(id);
  return fs.runTransaction(db,async tx=>{
   const head=version(await tx.get(r.head));
   if(!isCurrent())throw Error('帳本已切換，本次沒有寫入。');
   if((head?.rev||0)!==sent.rev){const e=Error('cloud-conflict');e.code='ledger-conflict';throw e}
   const rev=sent.rev+1;
   data.forEach((text,i)=>tx.set(r.part(i),{rev,text}));
   for(let i=data.length;i<(head?.parts||0);i++)tx.delete(r.part(i));
   tx.set(r.head,{schema:1,rev,parts:data.length,updatedAt:fs.serverTimestamp()});
   return rev;
  });
 }
 function editing(){return dialog.open||Boolean(document.querySelector('#file')?.files[0]);}
 function schedule(ms=950){
  clearTimeout(timer);
  if(uid&&!collision&&!tabStale)timer=setTimeout(sync,ms);
 }
 async function sync(){
  if(busy||!uid||!cache||!authKnown||onlineUser?.uid!==uid||!navigator.onLine||collision||tabStale)return repaint();
  const id=uid,epoch=generation, sent=cache, isCurrent=()=>uid===id&&onlineUser?.uid===id&&generation===epoch;
  lastTry=Date.now();busy=true;issue='';repaint();
  try{
   if(load(id)?.stamp!==sent.stamp){markStale();return}
   if(sent.dirty){
    const rev=await push(id,sent,isCurrent);
    if(!isCurrent())return;
    const latest=cache;
    write({...latest,rev,dirty:!same(latest.data,sent.data),savedAt:Date.now()},latest);
    freshRead=true;
   }else{
    const peek=await remote(id,sent.rev);
    if(!isCurrent()||cache.stamp!==sent.stamp)return;
    if(load(id)?.stamp!==sent.stamp){markStale();return}
    if(!peek.head&&sent.rev>0){collision=true;issue='找不到原有雲端帳本，本機資料未改。';return}
    if(peek.head?.rev<sent.rev){collision=true;issue='雲端版本異常，本機資料未改。';return}
    if(peek.data){
     if(editing()){issue='雲端有更新；結束目前編輯後會再確認。';return}
     write({data:peek.data,rev:peek.head.rev,dirty:false,savedAt:Date.now()},sent);
     view(peek.data);
    }
    freshRead=Boolean(peek.head);
   }
  }catch(e){
   if(!isCurrent())return;
   if(e.code==='ledger-conflict'){
    try{
     const newest=await remote(id);
     if(!isCurrent())return;
     if(newest.head&&same(newest.data,cache.data)){
      write({...cache,rev:newest.head.rev,dirty:false,savedAt:Date.now()},cache);freshRead=true;
     }else collision=true;
    }catch(err){report(err)}
   }else if(e.message.includes('另一個分頁已修改帳本'))markStale();
   else report(e);
  }finally{
   busy=false;repaint();
   if(isCurrent()&&!issue&&cache.dirty&&!collision&&!tabStale)schedule(450);
  }
 }
 function markStale(){tabStale=true;freshRead=false;issue='另一個分頁已更新帳本。這個分頁不會覆寫，請重新整理。';repaint()}
 function activate(id,state){
  storage.setItem(activeKey,id);
  uid=id;cache=state;generation++;collision=false;tabStale=false;issue='';freshRead=false;view(cache.data);
 }
 function switchToGuest(remove=true){
  if(remove)storage.removeItem(activeKey);uid=null;cache=null;generation++;collision=false;tabStale=false;freshRead=false;issue='';
  loadStored(storage.getItem(storageKey));
  prefs=readPrefs(storage.getItem(prefsKey));tab=prefs.order[0];renderHomePreferences();render();repaint();
 }
 function snapshotFromPage(nextData,nextPrefs,restoring=false){
  if(!uid)return null;
  const next=proposed(nextData,nextPrefs);
  if(tabStale||load(uid)?.stamp!==cache?.stamp){
   markStale();
   throw Error('另一個分頁已更新帳本，未儲存這次變更。請重新整理。');
  }
  if(!same(next,cache.data)){
   if(restoring)storage.setItem(prefix+'recovery:'+uid,signature(cache.data));
   write({...cache,data:next,dirty:true},cache);
   freshRead=false;issue='';schedule();
  }
  repaint();return true;
 }
 window.yiqiCloud={
  save:snapshotFromPage,
  active:()=>Boolean(uid),
  navigationEpoch:()=>generation,
  incomeIdentity:()=>{const google=authKnown&&uid&&onlineUser?.uid===uid&&onlineUser.providerData?.find(p=>p.providerId==='google.com')?.uid;return typeof google==='string'&&/^\d{5,40}$/.test(google)?google:null},
  incomeReady:()=>Boolean(authKnown&&uid&&onlineUser?.uid===uid&&!busy&&!collision&&!tabStale&&(freshRead||cache?.dirty)),
  guard:()=>uid ? uid+':'+generation+':'+cache?.stamp : storage.getItem(storageKey),
 };
 function jsonDownload(snapshot,name){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(snapshot.ledger,null,1)],{type:'application/json'}));
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
 }
 function openCloud(){repaint();if(!panel.open)panel.showModal();if(navigator.onLine&&!authKnown)loadSDK().catch(report);if(uid&&!cache?.dirty&&Date.now()-lastTry>3500)schedule(50)}
 opener.onclick=openCloud;
 ui('close').onclick=()=>panel.close();
 panel.addEventListener('close',()=>queueMicrotask(()=>window.yiqiRefreshIncomeGoals?.()));
 ui('login').onclick=async()=>{
  if(busy)return;
  busy=true;issue='';repaint();
  try{
   await loadSDK();
   const provider=new api.GoogleAuthProvider();
   provider.setCustomParameters({prompt:'select_account'});
   await api.signInWithPopup(auth,provider);
  }catch(e){report(e)}finally{busy=false;repaint()}
 };
 ui('enable').onclick=async()=>{
  if(!onlineUser||uid||busy||!navigator.onLine)return;
  const id=onlineUser.uid;
  if(!validId(id))return;
  if(editing()){issue='請先完成或取消目前的記帳／編輯，再開啟同步。';repaint();return}
  busy=true;issue='';repaint();
  try{
   const old=load(id), device=guest();
   const found=await remote(id);
   if(onlineUser?.uid!==id||uid||editing()||!same(device,guest())||load(id)?.stamp!==old?.stamp)
    throw Error('本機帳本或登入狀態已變更，請重新開啟同步。');
   let state=old;
   if(old){
    if(!confirm('開啟這個 Google 帳號在本機的雲端帳本？訪客帳本仍保留。'))return;
   }else if(found.head){
    if(has(device)&&!same(found.data,device)&&!confirm('雲端已有 '+count(found.data)+' 本帳，本機有 '+count(device)+' 本帳。切換到雲端帳本？訪客資料仍保留，不會自動合併或上傳。'))return;
    state={data:found.data,rev:found.head.rev,dirty:false,savedAt:Date.now(),stamp:crypto.randomUUID()};
    storage.setItem(keyOf(id),signature(state));
   }else{
    if(has(device)&&!confirm('把這台裝置的 '+count(device)+' 本帳、明細和首頁設定複製到這個 Google 帳號？原本的本機訪客帳本會保留。'))return;
    state={data:device,rev:0,dirty:true,savedAt:0,stamp:crypto.randomUUID()};
    storage.setItem(keyOf(id),signature(state));
   }
   activate(id,state);
   schedule(150);
  }catch(e){report(e)}finally{busy=false;repaint()}
 };
 ui('now').onclick=()=>{clearTimeout(timer);if(!navigator.onLine){issue='目前離線，資料仍保存在本機。';repaint()}else sync()};
 ui('logout').onclick=async()=>{
  if(busy)return;
  if(cache?.dirty&&!confirm('有變更還沒同步，登出後會留在這台裝置。下次用同一個帳號再繼續。確定登出？'))return;
  busy=true;issue='';repaint();
  try{
   if(auth)await api.signOut(auth);
   else if(uid&&navigator.onLine){await loadSDK();await api.signOut(auth)}
   else if(uid)throw Error('請連線後登出。');
   switchToGuest();
  }catch(e){report(e)}finally{busy=false;repaint()}
 };
 ui('resolve').onclick=async()=>{
  if(!uid||!collision||busy||!navigator.onLine)return;
  if(editing()){issue='請先完成目前的編輯，再處理同步衝突。';repaint();return}
  const id=uid,stamp=cache.stamp;
  busy=true;issue='';repaint();
  try{
   const newest=await remote(id);
   if(!newest.head)throw Error('目前沒有可讀取的雲端帳本，已保留本機版本。');
   if(uid!==id||cache.stamp!==stamp||load(id)?.stamp!==stamp)throw Error('帳本已變更，請重新檢查。');
   if(!confirm('先下載本機版本的 JSON，再決定是否切換到雲端？雲端有 '+count(newest.data)+' 本帳；不會把本機變更自動蓋到雲端。'))return;
   jsonDownload(cache.data,'億起有錢_同步衝突_本機備份.json');
   if(!confirm('確認備份已下載完成後，切換到雲端帳本？未同步的版本會保留在復原下載區。'))return;
   storage.setItem(prefix+'recovery:'+id,signature(cache.data));
   write({data:newest.data,rev:newest.head.rev,dirty:false,savedAt:Date.now()},cache);
   collision=false;freshRead=true;view(cache.data);
  }catch(e){report(e)}finally{busy=false;repaint()}
 };
 ui('recover').onclick=()=>{
  if(!uid)return;
  try{const d=parse(prefix+'recovery:'+uid,null);if(!d)throw Error('目前沒有另外保留的復原檔。');jsonDownload(validate(d),'億起有錢_復原備份.json')}catch(e){report(e)}
 };
 ui('reload').onclick=()=>location.reload();
 addEventListener('storage',e=>{
  if(uid&&e.key===keyOf(uid)){try{if(load(uid)?.stamp!==cache?.stamp)markStale()}catch(error){markStale()}}
  if(uid&&e.key===activeKey&&e.newValue!==uid)switchToGuest(false);
 });
 addEventListener('online',()=>{issue='';if(uid&&!authKnown)loadSDK().catch(report);schedule(120);repaint()});
 addEventListener('offline',()=>{freshRead=false;repaint()});
 addEventListener('focus',()=>{if(Date.now()-lastTry>8000)schedule(200)});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-lastTry>8000)schedule(200)});
 setInterval(()=>{if(!document.hidden&&Date.now()-lastTry>25000)sync()},30000);
 try{
  const selected=storage.getItem(activeKey);
  if(validId(selected)){
   const saved=load(selected);
   if(saved){activate(selected,saved);tab=prefs.order[0];render();if(navigator.onLine)loadSDK().catch(report)}
  }
 }catch(e){report(e)}
 repaint();
})();
