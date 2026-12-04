/* 閃耀之星第十六屆 · 面試評審平台 · 評審端
   登入 → 載入（只下載本人時段的面試同學）→ 時間表／同學簡報／評分 → 每次改動自動儲存。
   網絡中斷時評分先存於本機，回復後自動補傳；同學資料只暫存於本分頁，關閉分頁即清除。 */
(function(){
"use strict";
const API=window.GEF_API,IV=window.IV,esc=IV.esc,fmt=IV.fmt;
const $=s=>document.querySelector(s);
const S={me:null,uid:null,isAdmin:false,settings:{},rubric:IV.DEFAULT_RUBRIC,students:[],byId:{},priv:{},scores:{},exists:{},pending:{},offline:false,openAnchors:{},ack:false,lastAct:IV.nowMs(),lastSid:null,liveKey:"",needLogin:false};
const view=$("#view");
const TAGS=["有具體例子","表達清晰","思考有深度","熱誠投入","回答較表面","較為緊張","與申請表相符","需大會跟進"];
let syncTimer=null,syncing=false,toastTimer=null;

/* ---------- 小工具 ---------- */
function show(id){["login","app","loading"].forEach(k=>$("#"+k).classList.toggle("hidden",k!==id));}
function toast(msg){let t=$(".toast");if(!t){t=document.createElement("div");t.className="toast";document.body.appendChild(t);}t.textContent=msg;t.classList.remove("hidden");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.add("hidden"),2200);}
function photoSrc(p){if(!p)return "";const u=p.startsWith("data:")?p:"data:image/jpeg;base64,"+p;return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(u)?u:"";}
function pendKey(){return "iv_pending_"+S.uid;}
function cacheKey(){return "iv_cache_"+S.uid;}
function loadPending(){try{return JSON.parse(localStorage.getItem(pendKey())||"{}");}catch(e){return {};}}
function savePending(){try{const o={};for(const k in S.pending)o[k]=S.scores[k];localStorage.setItem(pendKey(),JSON.stringify(o));}catch(e){}}
function blankRow(sid){return {user_id:S.uid,student_id:sid,scores:{},verdict:null,comment:"",other:"",recused:false,asked:[]};}
function rowOf(sid){return S.scores[sid]||blankRow(sid);}
/* 鎖定時未及上傳的評分：不丟棄，留在這部裝置（iv_held_），大會解鎖後自動補傳 */
function heldKey(){return "iv_held_"+S.uid;}
function loadHeld(){try{return JSON.parse(localStorage.getItem(heldKey())||"{}");}catch(e){return {};}}
function saveHeld(o){try{if(Object.keys(o).length)localStorage.setItem(heldKey(),JSON.stringify(o));else localStorage.removeItem(heldKey());}catch(e){}}
async function reloadMyScores(){try{const sc=await API.selectAll("iv_scores","select=*&user_id=eq."+S.uid);S.scores={};S.exists={};(sc||[]).forEach(r=>{S.scores[r.student_id]=r;S.exists[r.student_id]=1;});return true;}catch(e){return false;}}
function restoreHeld(){const h=loadHeld(),ids=Object.keys(h).filter(k=>S.byId[k]);if(!ids.length||S.settings.locked)return 0;
  ids.forEach(k=>{S.scores[k]=h[k];S.pending[k]=1;});savePending();saveHeld({});S.held=0;return ids.length;}
function isEmptyRow(r){return !r.recused&&!r.verdict&&!r.comment&&!r.other&&!(r.asked&&r.asked.length)&&!Object.keys(r.scores||{}).length;}
function canScore(){return !!S.me&&S.me.scoring!==false&&!S.settings.locked;}
function setSync(state){const el=$("#sync");el.className="sync"+(state==="busy"?" busy":state==="off"?" off":"");
  el.textContent=state==="busy"?"儲存中…":state==="off"?"離線：已存本機":(S.settings.locked?"已鎖定":"已儲存");}

/* ---------- 儲存 ---------- */
function setRow(sid,patch){
  if(!canScore())return;
  const r=Object.assign({},rowOf(sid),patch);
  S.scores[sid]=r;S.pending[sid]=1;savePending();setSync("busy");
  clearTimeout(syncTimer);syncTimer=setTimeout(sync,650);
}
async function sync(){
  if(syncing){clearTimeout(syncTimer);syncTimer=setTimeout(sync,800);return;}
  const ids=Object.keys(S.pending);if(!ids.length){setSync("ok");return;}
  syncing=true;
  const sent={},rows=[];
  for(const sid of ids){const r=S.scores[sid];sent[sid]=JSON.stringify(r);
    if(isEmptyRow(r)&&!S.exists[sid])continue; // 空白紀錄不上傳
    rows.push({user_id:S.uid,student_id:sid,scores:r.scores||{},verdict:r.verdict||null,comment:r.comment||"",other:r.other||"",recused:!!r.recused,asked:r.asked||[]});}
  try{
    if(rows.length)await API.upsert("iv_scores",rows,"user_id,student_id");
    rows.forEach(r=>S.exists[r.student_id]=1);
    for(const sid of ids){if(JSON.stringify(S.scores[sid])===sent[sid])delete S.pending[sid];} // 傳送期間再有改動的，留待下一輪
    savePending();S.offline=false;
    if(Object.keys(S.pending).length){setSync("busy");clearTimeout(syncTimer);syncTimer=setTimeout(sync,400);}else setSync("ok");
  }catch(e){
    const net=(e instanceof TypeError)||/Failed to fetch|NetworkError|Load failed|network/i.test(String(e&&e.message||""));
    if(e&&(e.status===403||e.code==="42501")){ // 權限問題（例如大會已鎖定）：重新讀取設定
      await refreshSettings();
      if(S.settings.locked){const h=loadHeld();Object.keys(S.pending).forEach(k=>h[k]=S.scores[k]);saveHeld(h);S.held=Object.keys(h).length;
        S.pending={};savePending();await reloadMyScores();setSync("ok");toast("大會已鎖定評分，未能再修改");route();}
      else{setSync("off");clearTimeout(syncTimer);syncTimer=setTimeout(sync,8000);}
    }else if(e&&!net&&(e.status===401||!e.status)){ // 登入逾時：評分留在本機，請評審重新登入
      S.needLogin=true;setSync("off");$("#sync").textContent="請重新登入";
      if(!document.querySelector("#reloginBtn")){const a=document.activeElement;if(!(a&&a.tagName==="TEXTAREA"))route();}
    }else{S.offline=true;setSync("off");clearTimeout(syncTimer);syncTimer=setTimeout(sync,8000);}
  }finally{syncing=false;}
}
window.addEventListener("online",()=>{if(S.uid)sync();});
window.addEventListener("beforeunload",e=>{if(Object.keys(S.pending).length){e.preventDefault();e.returnValue="";}});

/* ---------- 載入 ---------- */
async function refreshSettings(){
  try{const r=await API.req("iv_settings?select=*&id=eq.1");if(r&&r[0]){const was=!!S.settings.locked,wf=!!S.settings.show_finance;S.settings=r[0];S.rubric=IV.rubricOf(S.settings);
    if(!!S.settings.show_finance!==wf){try{const pv=await API.selectAll("iv_private","select=id,data");S.priv={};pv.forEach(x=>S.priv[x.id]=x.data);}catch(e){S.priv={};}}
    if(was!==!!S.settings.locked)setSync("ok");return true;}}catch(e){}
  return false;
}
async function load(){
  show("loading");$("#loadingMsg").textContent="正在載入面試資料…";$("#loadingErr").textContent="";$("#retryBtn").classList.add("hidden");
  const sess=API.session();S.uid=sess.user.id;
  try{const m0=await API.req("iv_judges?select=*&user_id=eq."+S.uid);
    if(m0&&m0[0]&&m0[0].active&&m0[0].must_change){S.me=m0[0];showSetPw();return;}}catch(e){}
  try{
    const [me,set,studs,priv,sc,ack]=await Promise.all([
      API.req("iv_judges?select=*&user_id=eq."+S.uid),
      API.req("iv_settings?select=*&id=eq.1"),
      API.selectAll("iv_students","select=id,ord,session,slot,data&order=ord.asc"),
      API.selectAll("iv_private","select=id,data").catch(()=>[]),
      API.selectAll("iv_scores","select=*&user_id=eq."+S.uid),
      API.req("iv_ack?select=user_id&user_id=eq."+S.uid).catch(()=>[])
    ]);
    S.ack=!!(ack&&ack[0]);
    S.me=(me&&me[0])||null;S.settings=(set&&set[0])||{};
    if(!S.me||!S.me.active){ // 不在面試評審名單：看看是否初選平台的管理員
      let adm=false;try{const p=await API.req("profiles?select=role,active,display_name&user_id=eq."+S.uid);adm=!!(p&&p[0]&&p[0].active&&p[0].role==="admin");if(adm)S.adminName=p[0].display_name;}catch(e){}
      if(!adm){API.logout();show("login");$("#loginErr").textContent="此帳號未獲安排擔任面試評審。如有疑問請聯絡大會。";return;}
      S.me=null;S.isAdmin=true;
    }else S.isAdmin=S.me.role==="admin";
    S.students=studs||[];S.priv={};(priv||[]).forEach(x=>S.priv[x.id]=x.data);
    S.scores={};S.exists={};(sc||[]).forEach(r=>{S.scores[r.student_id]=r;S.exists[r.student_id]=1;});
    try{sessionStorage.setItem(cacheKey(),JSON.stringify({me:S.me,isAdmin:S.isAdmin,settings:S.settings,students:S.students,priv:S.priv,scores:S.scores,adminName:S.adminName,ack:S.ack}));}catch(e){}
    S.offline=false;
  }catch(e){
    if(e&&(e.status===401||/未登入|refresh|expired|invalid/i.test(String(e.message||"")))&&navigator.onLine!==false){API.logout();show("login");$("#loginErr").textContent="登入已逾時，請重新登入。";return;}
    let c=null;try{c=JSON.parse(sessionStorage.getItem(cacheKey())||"null");}catch(_){}
    if(!c){$("#loadingMsg").textContent="未能載入資料";$("#loadingErr").textContent=(e&&e.message)||"請檢查網絡連線";$("#retryBtn").classList.remove("hidden");return;}
    Object.assign(S,{me:c.me,isAdmin:c.isAdmin,settings:c.settings,students:c.students,priv:c.priv,scores:c.scores,adminName:c.adminName,ack:!!c.ack});
    S.exists={};Object.keys(S.scores).forEach(k=>S.exists[k]=1);S.offline=true;
  }
  S.rubric=IV.rubricOf(S.settings);S.byId={};S.students.forEach(s=>S.byId[s.id]=s);
  const pend=loadPending();S.pending={};
  for(const sid in pend){if(S.byId[sid]){S.scores[sid]=pend[sid];S.pending[sid]=1;}} // 本機未上傳的改動優先
  S.held=Object.keys(loadHeld()).filter(k=>S.byId[k]).length;if(S.held&&!S.settings.locked)restoreHeld();
  $("#who").textContent=S.me?S.me.display_name:(S.adminName||"管理員");
  show("app");setSync(S.offline?"off":"ok");setupWm();S.lastAct=IV.nowMs();S.needLogin=false;
  if(S.me&&!S.ack)showWelcome();
  if(Object.keys(S.pending).length)sync();
  if(!location.hash)location.hash="#/";
  route();
  if(!S.timers){S.timers=1;
    setInterval(async()=>{const lk=!!S.settings.locked,sf=!!S.settings.show_finance,rb=JSON.stringify(S.settings.rubric||{});
      const ab=JSON.stringify(S.settings.absent||[]);
      const ok=await refreshSettings();if(ok&&lk&&!S.settings.locked&&S.held&&restoreHeld()){toast("大會已解鎖，正在補傳你之前未及上傳的評分");sync();}
      if(ok&&(lk!==!!S.settings.locked||sf!==!!S.settings.show_finance||rb!==JSON.stringify(S.settings.rubric||{})||ab!==JSON.stringify(S.settings.absent||[]))){const a=document.activeElement;if(!(a&&a.tagName==="TEXTAREA"))route();}},45000);
    setInterval(()=>{if((location.hash==="#/"||location.hash==="")&&document.activeElement.id!=="search")renderSchedule(true);},60000);
    setInterval(tickLive,1000);setInterval(idleCheck,30000);
    setInterval(()=>{if(S.uid&&!S.needLogin)IV.syncClock(API);},15*60000);}
  IV.syncClock(API).then(()=>{S.liveKey="";tickLive();if(location.hash==="#/"||!location.hash)renderSchedule(true);});
  tickLive();
}

/* ---------- 路由 ---------- */
function route(){
  const h=location.hash||"#/";
  if(S.lastSid&&h!=="#/s/"+encodeURIComponent(S.lastSid)){const r=S.scores[S.lastSid],st=S.byId[S.lastSid];
    if(r&&st&&!r.recused){const sc=scOf(st,r);if(sc.done>0&&!sc.complete)toast(st.data.name+"：尚有 "+(sc.total-sc.done)+" 項未評");}S.lastSid=null;}
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("on",t.dataset.go===h||(h.startsWith("#/s/")&&t.dataset.go==="#/")));
  document.querySelector(".nav-foot")&&document.querySelector(".nav-foot").remove();
  document.querySelector(".jump")&&document.querySelector(".jump").remove();
  keepAwake(h.startsWith("#/s/"));
  if(h.startsWith("#/s/"))renderStudent(decodeURIComponent(h.slice(4)));
  else if(h==="#/mine")renderMine();
  else if(h==="#/guide")renderGuide();
  else renderSchedule();
}
window.addEventListener("hashchange",()=>{route();window.scrollTo(0,0);S.liveKey="";tickLive();});

/* ---------- 計時列：全自動，按真實時間與時間表比較（毋須任何人操作） ---------- */
function scOf(s,row){return IV.interviewScore(row&&row.scores,S.rubric,(s&&s.data&&s.data.na)||[]);}
function isAbsent(s){return (S.settings.absent||[]).indexOf(s.id)>=0;}
function stateOf(s){return IV.slotState(s.slot);}
function tickLive(){
  const bar=$("#liveBar");
  if(!S.uid||$("#app").classList.contains("hidden")||!S.students.length){bar.classList.add("hidden");S.liveKey="";return;}
  const cs=IV.clockState(S.students);
  if(!cs.onDay){bar.classList.add("hidden");S.liveKey="";return;}
  const h=location.hash,vid=h.indexOf("#/s/")===0?decodeURIComponent(h.slice(4)):null,v=vid?S.byId[vid]:null,pc=v?IV.pace(v,cs.clock):null;
  let cls="",who="",tm="",pct=null,open=null,lbl="現在 "+cs.clock.hm;
  if(v){ // 正在看某位同學：顯示這位同學相對時間表的進度
    who="#"+v.id+" "+v.data.name;
    if(pc.state==="on"){pct=pc.elapsed/pc.dur*100;tm="尚餘 "+IV.mmss(pc.remain);if(pc.remain<=120000)cls="warn";}
    else if(pc.state==="late"){pct=100;const end=v.slot.split("-")[1];
      if(pc.min<2){cls="warn";tm="時間到（原定 "+end+" 完）";}else{cls="over";tm="比時間表慢 "+pc.min+" 分鐘";}
      if(cs.cur&&cs.cur.id!==v.id)open=cs.cur;else if(!cs.cur&&cs.next&&cs.next.id!==v.id&&cs.untilNext<120000)open=cs.next;}
    else{pct=0;tm="比時間表快 "+pc.min+" 分鐘（原定 "+v.slot.split("-")[0]+"）";}
  }else if(cs.cur){who="按時間表：#"+cs.cur.id+" "+cs.cur.data.name;pct=cs.elapsed/cs.dur*100;tm="尚餘 "+IV.mmss(cs.remain);open=cs.cur;if(cs.remain<=120000)cls="warn";}
  else if(cs.next){const m=Math.ceil(cs.untilNext/60000);who=(cs.prev?"小休 · ":"")+"下一位 "+cs.next.slot.split("-")[0]+"：#"+cs.next.id+" "+cs.next.data.name;tm=m>=60?Math.floor(m/60)+" 小時 "+(m%60)+" 分鐘後":m+" 分鐘後";open=cs.next;}
  else{who="今日面試時段已完結";tm="";}
  const key=[vid,who,open?open.id:"",pct===null].join("|");
  if(S.liveKey!==key){S.liveKey=key;
    bar.innerHTML=`<div class="in"><span class="lbl"></span><span class="who2">${esc(who)}</span>${pct===null?'<span style="flex:1"></span>':'<div class="bar"><i></i></div>'}<span class="tm"></span>${open?`<button class="btn" data-open="${esc(open.id)}">${v?"時間表現在：":""}${esc(open.data.name)} ›</button>`:""}</div>`;}
  bar.className="livebar"+(cls?" "+cls:"");
  const th=document.querySelector(".top");if(th&&th.offsetHeight&&S.topH!==th.offsetHeight){S.topH=th.offsetHeight;bar.style.top=S.topH+"px";}
  bar.querySelector(".lbl").textContent=lbl;bar.querySelector(".tm").textContent=tm;
  const fill=bar.querySelector(".bar i");if(fill)fill.style.width=Math.max(0,Math.min(100,pct))+"%";
}

/* ---------- 浮水印、閒置自動登出、首次登入歡迎及保密確認 ---------- */
function setupWm(){
  const el=$("#wm");if(!S.me){el.classList.add("hidden");return;}
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="200"><text x="12" y="112" transform="rotate(-22 180 100)" font-size="17" font-family="sans-serif" fill="#16233f">${esc(S.me.display_name)} · 機密 · 請勿外傳</text></svg>`;
  el.style.backgroundImage='url("data:image/svg+xml;utf8,'+encodeURIComponent(svg)+'")';el.classList.remove("hidden");
}
["click","keydown","touchstart","scroll"].forEach(ev=>window.addEventListener(ev,()=>{S.lastAct=IV.nowMs();},{passive:true,capture:true}));
/* 評審看着同學簡報時保持螢幕常亮（手機通常半分鐘就自動鎖屏） */
let wakeLock=null;
async function keepAwake(on){
  try{if(on){if(!wakeLock&&navigator.wakeLock&&document.visibilityState==="visible"){wakeLock=await navigator.wakeLock.request("screen");wakeLock.addEventListener("release",()=>{wakeLock=null;});}}
    else if(wakeLock){const w=wakeLock;wakeLock=null;await w.release();}}catch(e){wakeLock=null;}
}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&S.uid&&(location.hash||"").indexOf("#/s/")===0)keepAwake(true);});
async function doLogout(msg){
  try{await sync();}catch(e){}
  try{sessionStorage.removeItem(cacheKey());if(msg)sessionStorage.setItem("iv_msg",msg);}catch(_){}
  API.logout();location.hash="";location.reload();
}
function idleCheck(){if(S.uid&&API.session()&&IV.nowMs()-S.lastAct>30*60000)doLogout("閒置超過 30 分鐘，已自動登出。你的評分已儲存，重新登入即可繼續。");}
/* 首次登入（或大會重設密碼後）：必須先設定自己的密碼，才可看到同學資料 */
function showSetPw(){
  show("loading");$("#loadingMsg").textContent="";
  const w=$("#welcome"),C=window.GEF_CONFIG||{};
  w.innerHTML=`<form class="box" id="pwForm" autocomplete="on"><div class="stripes"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <h1>${esc(S.me.display_name)}，請先設定你自己的密碼</h1>
    <div class="muted">你剛才用的是大會的預設密碼。為保障同學的個人資料，請設定一個只有你知道的密碼，之後才會顯示面試資料。</div>
    <input type="text" name="username" autocomplete="username" value="${esc(S.me.username)}" style="display:none">
    <label class="field" style="margin-top:14px"><span>新密碼（最少 6 個字）</span><input id="np1" type="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label class="field"><span>再輸入一次</span><input id="np2" type="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label class="small muted" style="display:flex;gap:6px;align-items:center;margin:-4px 0 12px"><input type="checkbox" id="npShow"> 顯示密碼</label>
    <div class="conf" style="margin:0 0 12px"><b>請記住這個密碼。</b>午膳後或換裝置時要用它重新登入。萬一忘記，請找大會職員，一分鐘內可以重設。</div>
    <button class="btn primary block" id="npBtn" type="submit">儲存密碼並繼續</button>
    <div class="err" id="npErr" role="alert"></div>
    <div class="small" style="margin-top:10px;text-align:center"><a href="#" id="npOut">不是你？按此登出</a></div></form>`;
  w.classList.remove("hidden");
  $("#npShow").onchange=e=>{$("#np1").type=$("#np2").type=e.target.checked?"text":"password";};
  $("#npOut").onclick=e=>{e.preventDefault();w.classList.add("hidden");w.innerHTML="";API.logout();location.hash="";location.reload();};
  $("#pwForm").onsubmit=async e=>{
    e.preventDefault();const a=$("#np1").value,b=$("#np2").value,er=$("#npErr"),btn=$("#npBtn");er.textContent="";
    if(a.length<6){er.textContent="密碼最少要 6 個字";return;}
    if(a!==b){er.textContent="兩次輸入的密碼不一樣，請再輸入";return;}
    if(/^\s|\s$/.test(a)){er.textContent="密碼前後不要有空格";return;}
    btn.disabled=true;btn.textContent="儲存中…";
    try{
      await API.req("iv_judges?select=user_id&user_id=eq."+S.uid); // 確保登入憑證未過期
      const r=await fetch(String(C.SUPABASE_URL||"").replace(/\/$/,"")+"/auth/v1/user",{method:"PUT",headers:{apikey:C.SUPABASE_ANON_KEY,Authorization:"Bearer "+API.session().access_token,"Content-Type":"application/json"},body:JSON.stringify({password:a})});
      if(!r.ok){const j=await r.json().catch(()=>({})),m=String(j.msg||j.message||j.error_description||j.error||""),code=String(j.error_code||j.code||"");
        if(!(/same_password/i.test(code)||/different from the old/i.test(m))){ // 「與現有密碼相同」＝上一次其實已儲存成功，可繼續
          er.textContent=/weak|at least|characters|short/i.test(m+code)?"這個密碼太簡單或太短，請換一個（最少 6 個字）":(/rate|too many/i.test(m+code)||r.status===429)?"操作太頻密，請等一分鐘再試":"未能儲存密碼："+(m||("錯誤 "+r.status));return;}}
      try{await API.req("rpc/iv_password_changed",{method:"POST",body:{}});}
      catch(e2){er.textContent=/預設密碼不同/.test(String(e2.message))?"新密碼不可以與預設密碼相同，請換一個":/尚未開放/.test(String(e2.message))?"評審登入尚未開放，請稍候或聯絡大會職員":"密碼已儲存，但未能完成確認："+e2.message+"。請再按一次。";return;}
      w.classList.add("hidden");w.innerHTML="";toast("密碼已設定");await load();
    }catch(e1){const net=(e1 instanceof TypeError)||/fetch|network/i.test(String(e1&&e1.message||""));er.textContent=net?"連不上伺服器，請檢查網絡後再按一次":"未能儲存："+(e1&&e1.message||"");}
    finally{btn.disabled=false;btn.textContent="儲存密碼並繼續";}
  };
  setTimeout(()=>{try{$("#np1").focus();}catch(_){}},50);
}
function showWelcome(){
  const w=$("#welcome");
  w.innerHTML=`<div class="box"><div class="stripes"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <h1>${esc(S.me.display_name)}，歡迎</h1><div class="muted">感謝你擔任第十六屆「閃耀之星」面試評審。開始前請花半分鐘看看以下內容。</div>
    <div class="steps">
      <div class="step"><i>1</i><div><b>面試前</b>：在時間表按同學名字，看「30 秒速覽」和「面試可留意」。</div></div>
      <div class="step"><i>2</i><div><b>面試期間</b>：「★ 建議先問」是為你預留的一條題目（每位評審不同）；按題目可放大顯示。其餘題目和你自己的問題都歡迎。</div></div>
      <div class="step"><i>3</i><div><b>面試後</b>：五個項目各按一個 1–5 的數字，選「入選／待定／落選」。<b>不用按提交</b>，系統會自動儲存，鎖定前可隨時修改。</div></div>
    </div>
    <div class="conf"><b>保密聲明</b><ul class="dots" style="margin-top:4px"><li>本平台載有同學的個人資料（包括家庭情況），只供我以面試評審身份於評審期間使用。</li><li>我不會截圖、轉發或向評審團以外人士透露任何同學的資料或評分內容。</li><li>如我認識某位同學、其家庭或學校，我會就該同學申報迴避。</li></ul></div>
    <button class="btn primary block" id="ackBtn">我明白並同意保密，開始評審</button>
    <div class="small muted" style="margin-top:8px;text-align:center">請全日使用同一部裝置。字體太小可在右上角「選單」放大；用法及評分準則可隨時在「評審指南」重溫。</div></div>`;
  w.classList.remove("hidden");
  $("#ackBtn").onclick=async()=>{const b=$("#ackBtn");b.disabled=true;
    try{await API.upsert("iv_ack",[{user_id:S.uid,version:"v1"}],"user_id");S.ack=true;}catch(e){} // 未能記錄（例如離線）：下次登入再確認
    w.classList.add("hidden");w.innerHTML="";S.lastAct=IV.nowMs();};
}

function banners(){
  let b="";
  if(S.settings.locked)b+=`<div class="banner lock">大會已鎖定評分：現在只可查看，不能修改。</div>`;
  if(S.settings.locked&&S.held)b+=`<div class="banner warn" id="heldBox"><b>你有 ${S.held} 位同學的評分在鎖定前未及上傳。</b>這些評分已保留在這部裝置，並未遺失；請通知大會職員，解鎖後會自動補傳。</div>`;
  if(!S.me)b+=`<div class="banner info">你以管理員身份瀏覽，未列入面試評審名單，不能評分。<a href="interview-admin.html">前往後台 ›</a></div>`;
  else if(S.me.scoring===false)b+=`<div class="banner info">此帳號設定為「只管理、不評分」。</div>`;
  if(S.needLogin)b+=`<div class="banner lock"><b>登入已逾時。</b>你的評分已安全存在這部裝置；請重新登入，登入後會自動上傳。 <button class="btn sm" id="reloginBtn">重新登入</button></div>`;
  else if(S.offline)b+=`<div class="banner warn">現時離線：你的評分已存在這部裝置，網絡回復後會自動上傳。請勿關閉此分頁。</div>`;
  return b;
}
function statusOf(s){
  const r=S.scores[s.id];
  if(r&&r.recused)return {cls:"rec",html:`<span class="chip">已申報迴避</span>`};
  const sc=scOf(s,r);
  if(sc.complete)return {cls:"done",html:`<span class="chip ok">已評分</span> <b class="num">${fmt(sc.scaled,1)}</b>`+(r.verdict?` <span class="small muted">${esc(r.verdict)}</span>`:"")};
  if(sc.done>0)return {cls:"part",html:`<span class="chip warn">未評完 ${sc.done}/${sc.total}</span>`};
  if(isAbsent(s))return {cls:"abs",html:`<span class="chip">缺席</span>`};
  return {cls:"",html:`<span class="chip">未評分</span>`};
}

/* ---------- 時間表 ---------- */
let filterText="";
function renderSchedule(keep){
  const sy=keep?window.scrollY:0;
  const list=S.students.filter(s=>{if(!filterText)return true;const d=s.data;return (s.id+d.name+(d.name_en||"")+d.school+(d.cat||"")).toLowerCase().includes(filterText.toLowerCase());});
  const present=S.students.filter(s=>!isAbsent(s)||(S.scores[s.id]&&scOf(s,S.scores[s.id]).done>0));
  const done=present.filter(s=>{const r=S.scores[s.id];return r&&(r.recused||scOf(s,r).complete);}).length;
  const cs=IV.clockState(S.students),nowS=cs.onDay?cs.cur:null;
  const todo=S.students.filter(s=>{const r=S.scores[s.id];if(r&&r.recused)return false;const sc=scOf(s,r);if(sc.complete)return false;if(sc.done>0)return true;return !isAbsent(s)&&stateOf(s)==="past";});
  let html=banners();
  if(todo.length&&canScore())html+=`<div class="banner warn todo"><b>尚有 ${todo.length} 位未評完：</b>${todo.slice(0,10).map(s=>`<button class="btn sm" data-open="${esc(s.id)}">#${esc(s.id)} ${esc(s.data.name)}</button>`).join("")}${todo.length>10?"…":""}</div>`;
  if(S.me&&present.length&&done===present.length&&!todo.length)html+=`<div class="banner ok" id="allDone"><b>你已完成全部 ${present.length} 位同學的評分，謝謝你。</b>大會鎖定評分前，你仍可隨時回來修改。</div>`;
  else if(S.me&&!todo.length&&cs.onDay&&!cs.cur){ // 一個時段剛完結：告訴評審該時段已齊全
    const amL=present.filter(s=>s.session==="AM"),pmL=present.filter(s=>s.session==="PM"),fin=l=>l.length&&l.every(s=>{const r=S.scores[s.id];return r&&(r.recused||scOf(s,r).complete);});
    if(fin(amL)&&pmL.length&&!fin(pmL))html+=`<div class="banner ok" id="amDone"><b>上午 ${amL.length} 位同學已全部評完。</b>下午時段 ${esc(pmL[0].slot.split("-")[0])} 開始。</div>`;}
  html+=`<div class="kpis">
    <div class="kpi"><span>今日面試同學</span><b>${present.length}</b>${present.length<S.students.length?`<span>另有 ${S.students.length-present.length} 位缺席</span>`:""}</div>
    <div class="kpi"><span>我已完成</span><b>${done}<small class="muted" style="font-size:.5em"> / ${present.length}</small></b></div>
    <div class="kpi"><span>${nowS?"按時間表現正面試":"面試日期"}</span><b style="font-size:1.1em">${nowS?esc(nowS.data.name)+`<br><button class="btn sm accent" data-open="${esc(nowS.id)}">開啟簡報 ›</button>`:esc(IV.EVENT.date)}</b></div>
  </div>`;
  html+=`<div class="toolbar"><input class="search" id="search" placeholder="搜尋姓名、編號或學校" value="${esc(filterText)}"></div>`;
  for(const sess of ["AM","PM"]){
    const ls=list.filter(s=>s.session===sess);if(!ls.length)continue;
    html+=`<div class="sec-h"><h2>${sess==="AM"?"上午時段":"下午時段"}</h2><span class="cnt">${ls.length} 人 · ${esc(ls[0].slot.split("-")[0])}–${esc(ls[ls.length-1].slot.split("-")[1])}</span></div><div class="list">`;
    let prevEnd=null;
    for(const s of ls){
      const [a,b]=s.slot.split("-");
      if(prevEnd&&prevEnd!==a&&!filterText)html+=`<div class="break">小休 ${esc(prevEnd)}–${esc(a)}</div>`;
      prevEnd=b;
      const st=statusOf(s),d=s.data,ss=stateOf(s);
      html+=`<button class="row ${ss}" data-open="${esc(s.id)}">
        <div class="time">${esc(a)}<small>–${esc(b)}</small></div>
        ${photoSrc(d.photo)?`<img class="ph" alt="" src="${photoSrc(d.photo)}">`:`<div class="ph"></div>`}
        <div><div class="nm"><span class="id">#${esc(s.id)}</span>${esc(d.name)} ${ss==="now"?'<span class="chip gold">按時間表現在</span>':""}</div>
          <div class="meta">${esc(d.school)} · ${esc(d.grade||"")} <span class="chip">${esc(d.cat||"")}</span></div>
          <div class="tagline">${esc(d.tag||"")}</div></div>
        <div class="status">${st.html}</div></button>`;
    }
    html+=`</div>`;
  }
  if(!list.length)html+=`<p class="muted">找不到相符的同學。</p>`;
  view.innerHTML=html;
  if(keep)window.scrollTo(0,sy);
  const se=$("#search");se.addEventListener("input",()=>{filterText=se.value;const pos=se.selectionStart;renderSchedule(true);const n=$("#search");n.focus();n.setSelectionRange(pos,pos);});
}

/* ---------- 同學簡報及評分 ---------- */
function qBlock(d,i,first,row){
  const q=d.q[i];if(!q)return "";const asked=(row.asked||[]).includes(i);
  return `<div class="q ${first?"first":""} ${asked?"asked":""}" data-q="${i}"><div><div class="qt">${esc(q.t)}</div>
    <span class="dim">${first?"★ 建議先問 · ":""}有助評估：${esc(IV.DIM_LABEL[q.d]||"其他")}</span></div>
    <button class="ask" data-ask="${i}">${asked?"✓ 已問":"標記已問"}</button></div>`;
}
function scorePanelHTML(s,row){
  const R=S.rubric,dis=!canScore()||row.recused;
  let html=`<div class="card score-panel" id="scorePanel"><h3><span class="k gold">評</span>評分<span class="r">每項 1–5 級 · 自動儲存<button class="modebtn" id="modeBtn">${document.body.classList.contains("compact")?"顯示說明":"精簡顯示"}</button></span></h3>`;
  if(row.recused)html+=`<div class="banner info" style="margin-bottom:8px">你已就這位同學申報迴避，毋須評分；你的分數不會計入這位同學的結果。</div>`;
  let lastG="";
  const na=(s.data&&s.data.na)||[];
  for(const it of R.items){
    const v=row.scores&&row.scores[it.key];
    if(na.indexOf(it.key)>=0){html+=`<div class="item"><div class="lab"><b>${esc(it.label)}</b><span class="w">佔 ${esc(it.weight)}%</span></div><div class="anchor" style="display:block">這一項對這位同學<b>不適用</b>（申請檔案內沒有相關資料），毋須評分；系統會按其餘項目的比例計算。</div></div>`;continue;}
    if(it.group&&it.group!==lastG){html+=`<div class="small muted" style="margin-top:${lastG?"10":"0"}px;font-weight:700;letter-spacing:.04em">${esc(it.group)}</div>`;lastG=it.group;}
    html+=`<div class="item" data-item="${esc(it.key)}"><div class="lab"><b>${esc(it.label)}</b><span class="w">佔 ${esc(it.weight)}%</span><button class="why" data-why="${esc(it.key)}">各級說明</button></div>
      <div class="hint">${esc(it.hint||"")}</div>
      <div class="lv">${[1,2,3,4,5].map(n=>`<button data-lv="${n}" class="${v===n?"on":""}" ${dis?"disabled":""} aria-label="${esc(it.label)} ${n} 級">${n}</button>`).join("")}</div>
      <div class="anchor ${v?"":"empty"}" data-anchor>${v?`<b>${v} 級：</b>${esc((it.anchors||[])[v-1]||"")}`:"按數字評分；1 最低、5 最高"}</div>
      <ul class="anchors-all ${S.openAnchors[it.key]?"":"hidden"}" data-all>${(it.anchors||[]).map((a,i)=>`<li><b>${i+1}</b><span>${esc(a)}</span></li>`).join("")}</ul></div>`;
  }
  html+=`<div class="totals" id="totals"></div>`;
  html+=`<div class="item"><div class="lab"><b>整體建議</b><span class="w">供委員會參考，不計入分數</span></div>
    <div class="verdict">${(R.verdicts||["入選","待定","落選"]).map(v=>`<button data-v="${esc(v)}" class="${row.verdict===v?"on":""}" ${dis?"disabled":""}>${esc(v)}</button>`).join("")}</div></div>
    <div class="item"><div class="lab"><b>評語</b><span class="w">選填</span></div><textarea id="cmt" placeholder="這位同學令你印象最深的是甚麼？" ${dis?"disabled":""}>${esc(row.comment||"")}</textarea>
      <div class="tags" id="tags">${TAGS.map(t=>`<button data-tag="${esc(t)}" class="${(row.comment||"").split("；").includes(t)?"on":""}" ${dis?"disabled":""}>${esc(t)}</button>`).join("")}</div></div>
    <div class="item"><div class="lab"><b>其他考慮因素</b><span class="w">選填</span></div><textarea id="oth" placeholder="例如：與申請表不符之處、需大會跟進的事項" ${dis?"disabled":""}>${esc(row.other||"")}</textarea></div>
    <div class="recuse"><div class="small muted">如你認識這位同學或其家庭、學校，或有其他利益關係，請申報迴避。</div>
      <button class="btn sm ${row.recused?"accent":""}" id="recuseBtn" ${!canScore()?"disabled":""}>${row.recused?"取消迴避":"申報迴避"}</button></div></div>`;
  return html;
}
function totalsHTML(s,row){
  const R=S.rubric,sc=scOf(s,row),mi=IV.maxInterview(R);
  return `<div class="tot main" style="grid-column:1/4"><span>面試評分${sc.complete?(sc.prorated?"（按適用項目比例計算）":""):`（已評 ${sc.done}/${sc.total} 項）`}</span><b>${sc.complete?fmt(sc.scaled,1):sc.done?fmt(sc.score,1):"—"}</b><span>/ ${mi}${sc.complete?"":sc.done?"（未評完）":""}</span></div>`;
}
function renderStudent(sid){
  const s=S.byId[sid];if(!s){location.hash="#/";return;}
  const d=s.data,row=rowOf(sid),idx=S.students.indexOf(s),prev=S.students[idx-1],next=S.students[idx+1];
  const seat=S.me?String(S.me.seat):"",picks=(d.picks&&d.picks[seat])||[];
  const pickList=picks.length?picks:[0,1,2].filter(i=>d.q&&d.q[i]);
  const pv=S.priv[sid],ss=stateOf(s);S.lastSid=sid;
  let html=banners();
  if(isAbsent(s))html+=`<div class="banner info">大會已標記這位同學<b>缺席</b>，毋須評分。</div>`;
  html+=`<div class="s-head">${photoSrc(d.photo)?`<img class="ph" alt="" src="${photoSrc(d.photo)}">`:`<div class="ph"></div>`}
    <div><h1>${esc(d.name)}<span class="en">${esc(d.name_en||"")}</span></h1>
      <div class="line">${esc(d.school)} · ${esc(d.grade||"")}</div>
      <div class="chips"><span class="chip gold">#${esc(sid)}</span><span class="chip info">面試範疇：${esc(d.cat||"")}</span>
        ${d.groups&&d.groups.length?`<span class="chip">申請表提名：${esc(d.groups.join("、"))}</span>`:""}
        ${pv&&pv.support?`<span class="chip ${pv.support==="無"?"":"warn"}">學校填報資助：${esc(pv.support==="無"?"無":pv.support)}</span>`:""}
        ${(d.flags||[]).map(f=>`<span class="chip danger">${esc(f)}</span>`).join("")}</div></div>
    <div class="slot"><span class="small muted">${s.session==="AM"?"上午":"下午"}第 ${esc(d.seq||"")} 位</span><b>${esc(s.slot)}</b></div></div>`;
  html+=`<div class="s-grid"><div>`;
  html+=`<div class="card"><h3><span class="k">30</span>30 秒速覽</h3><div class="tagline-big">${esc(d.tag||"")}</div><ul class="dots">${(d.sum||[]).map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>`;
  html+=`<div class="card"><h3><span class="k" style="background:var(--warn)">!</span>面試可留意</h3><ul class="dots look">${(d.look||[]).map(x=>`<li class="${x.startsWith("【重要】")?"imp":""}">${esc(x)}</li>`).join("")}</ul></div>`;
  html+=`<div class="card" id="qCard"><h3><span class="k teal">問</span>參考提問<span class="r">可按需要改用自己的說法</span></h3>
    ${d.warm?`<div class="warm"><b>暖場：</b>${esc(d.warm)}</div>`:""}
    <div id="qPicks">${pickList.map((i,n)=>qBlock(d,i,n===0&&picks.length>0,row)).join("")}</div>
    <details id="qAll"><summary>全部 ${d.q?d.q.length:0} 條參考題（按評分項目分類）</summary><div id="qAllBody">${allQHTML(d,row)}</div></details></div>`;
  html+=`<div class="card"><h3><span class="k">文</span>申請資料摘要<span class="r">摘自申請表</span></h3>
    <div class="two"><div class="gist"><b>自薦文章要點</b>${esc(d.essay||"—")}</div><div class="gist"><b>推薦人評語要點</b>${esc(d.rec||"—")}</div></div>
    <details style="margin-top:12px"><summary>主要獎項（${(d.awards||[]).length} 項，按層級及名次排序）</summary>
      <table class="aw"><tr><th>年份</th><th>賽事</th><th>成績</th><th>層級</th></tr>${(d.awards||[]).map(a=>`<tr><td class="nowrap">${esc(a.y||"")}</td><td>${esc(a.e||"")}</td><td>${esc(a.h||"")}</td><td class="nowrap">${esc(a.lv||"")}</td></tr>`).join("")}</table>
      <div class="small muted" style="margin-top:6px">層級為初選時按主辦機構及賽事範圍的保守分類，只供參考。</div></details>
    ${(d.acts||[]).length?`<details><summary>活動及服務（${d.acts.length} 項）</summary><ul class="dots small">${d.acts.map(a=>`<li>${esc(a)}</li>`).join("")}</ul></details>`:""}
    <details><summary>自薦文章全文${d.essay_chars?`（約 ${d.essay_chars} 字）`:""}</summary><div class="orig">${esc(d.essay_text||"（沒有資料）")}</div></details>
    <details><summary>推薦人評語全文</summary><div class="orig">${esc(d.rec_text||"（申請檔案內沒有推薦評語文字）")}</div></details>
    <div class="small muted" style="margin-top:10px">速覽、要點及參考提問由 AI 根據申請表內容整理（編號及姓名已由程式與面試名單逐一核對），只作輔助；如與申請表原文有出入，以原文為準。AI 不評分、不排名。</div></div>`;
  html+=`</div><div>${scorePanelHTML(s,row)}</div></div>`;
  view.innerHTML=html;
  $("#totals").innerHTML=totalsHTML(s,row);
  const foot=document.createElement("div");foot.className="nav-foot";
  foot.innerHTML=`<div class="in"><button class="btn" ${prev?`data-open="${esc(prev.id)}"`:"disabled"}>‹ ${prev?esc(prev.data.name):"已是第一位"}</button>
    <div class="mid">${idx+1} / ${S.students.length} · <a href="#/">返回時間表</a></div>
    <button class="btn primary nx" ${next?`data-open="${esc(next.id)}"`:`data-go="#/mine"`}>${next?esc(next.data.name)+" ›":"查看我的評分 ›"}</button></div>`;
  document.body.appendChild(foot);
  const j=document.createElement("button");j.className="btn accent jump";j.textContent="↓ 評分";j.onclick=()=>$("#scorePanel").scrollIntoView({behavior:"smooth",block:"start"});document.body.appendChild(j);
  if("IntersectionObserver" in window){const io=new IntersectionObserver(en=>{if(!document.body.contains(j)){io.disconnect();return;}j.style.visibility=en[0].isIntersecting?"hidden":"visible";},{rootMargin:"-120px 0px -160px 0px"});io.observe($("#scorePanel"));}
  bindStudent(s);
}
function allQHTML(d,row){
  let h="";
  for(const dim of ["P","V","A","N","C"]){
    const ids=(d.q||[]).map((q,i)=>q.d===dim?i:-1).filter(i=>i>=0);if(!ids.length)continue;
    h+=`<div class="small muted" style="margin:10px 0 2px;font-weight:700">${esc(IV.DIM_LABEL[dim])}</div>`+ids.map(i=>qBlock(d,i,false,row)).join("");
  }
  return h;
}
function bindStudent(s){
  const sid=s.id,d=s.data;
  const panel=$("#scorePanel");
  panel.addEventListener("click",e=>{
    if(e.target.id==="modeBtn"){const c=document.body.classList.toggle("compact");try{localStorage.setItem("iv_compact",c?"1":"0");}catch(_){}e.target.textContent=c?"顯示說明":"精簡顯示";return;}
    const tg=e.target.closest("[data-tag]");
    if(tg&&!tg.disabled){const ta=$("#cmt"),parts=ta.value.split("；").map(x=>x.trim()).filter(Boolean),i=parts.indexOf(tg.dataset.tag);
      if(i>=0)parts.splice(i,1);else parts.push(tg.dataset.tag);ta.value=parts.join("；");setRow(sid,{comment:ta.value});tg.classList.toggle("on",i<0);return;}
    const why=e.target.closest("[data-why]");
    if(why){const k=why.dataset.why;S.openAnchors[k]=!S.openAnchors[k];why.closest(".item").querySelector("[data-all]").classList.toggle("hidden",!S.openAnchors[k]);return;}
    const lv=e.target.closest("[data-lv]");
    if(lv&&!lv.disabled){
      const item=lv.closest(".item"),key=item.dataset.item,n=+lv.dataset.lv,row=rowOf(sid),sc=Object.assign({},row.scores);
      if(sc[key]===n)return; // 同一級別再按沒有作用（避免連按兩下誤把分數取消）
      sc[key]=n;
      setRow(sid,{scores:sc});
      item.querySelectorAll("[data-lv]").forEach(b=>b.classList.toggle("on",sc[key]===+b.dataset.lv));
      const it=S.rubric.items.find(x=>x.key===key),an=item.querySelector("[data-anchor]");
      an.classList.toggle("empty",!sc[key]);an.innerHTML=sc[key]?`<b>${sc[key]} 級：</b>${esc((it.anchors||[])[sc[key]-1]||"")}`:"按數字評分；1 最低、5 最高";
      $("#totals").innerHTML=totalsHTML(s,rowOf(sid));return;
    }
    const v=e.target.closest("[data-v]");
    if(v&&!v.disabled){const row=rowOf(sid),nv=v.dataset.v;if(row.verdict===nv)return;setRow(sid,{verdict:nv});
      panel.querySelectorAll("[data-v]").forEach(b=>b.classList.toggle("on",nv===b.dataset.v));return;}
    if(e.target.id==="recuseBtn"){
      const row=rowOf(sid);
      if(!row.recused&&!confirm("確定就這位同學申報迴避？\n\n迴避後你毋須為他／她評分，你的分數不會計入這位同學的結果。之後可隨時取消。"))return;
      setRow(sid,{recused:!row.recused});renderStudent(sid);return;
    }
  });
  const c=$("#cmt"),o=$("#oth");
  c&&c.addEventListener("input",()=>{setRow(sid,{comment:c.value});const parts=c.value.split("；").map(x=>x.trim());document.querySelectorAll("#tags [data-tag]").forEach(b=>b.classList.toggle("on",parts.includes(b.dataset.tag)));});
  o&&o.addEventListener("input",()=>setRow(sid,{other:o.value}));
  function toggleAsked(i){
    if(!canScore()){toast("現在不能修改");return null;}
    const row=rowOf(sid),asked=(row.asked||[]).slice(),p=asked.indexOf(i);
    if(p>=0)asked.splice(p,1);else asked.push(i);
    setRow(sid,{asked});
    document.querySelectorAll(`#qCard .q[data-q="${i}"]`).forEach(el=>{el.classList.toggle("asked",p<0);el.querySelector(".ask").textContent=p<0?"✓ 已問":"標記已問";});
    return p<0;
  }
  $("#qCard").addEventListener("click",e=>{
    const a=e.target.closest("[data-ask]");if(a){toggleAsked(+a.dataset.ask);return;}
    const qt=e.target.closest(".q .qt");
    if(qt){const i=+qt.closest(".q").dataset.q,q=d.q[i],o=document.createElement("div");o.className="bigq";
      const isAsked=()=>(rowOf(sid).asked||[]).includes(i);
      o.innerHTML=`<div><div class="t">${esc(q.t)}</div><div class="d">有助評估：${esc(IV.DIM_LABEL[q.d]||"其他")}</div><div class="acts"><button class="btn ${isAsked()?"on":""}" data-m>${isAsked()?"✓ 已問":"標記已問"}</button><button class="btn" data-c>關閉</button></div></div>`;
      document.body.appendChild(o);
      o.addEventListener("click",ev=>{const m=ev.target.closest("[data-m]");
        if(m){const r=toggleAsked(i);if(r!==null){m.classList.toggle("on",r);m.textContent=r?"✓ 已問":"標記已問";}return;}
        o.remove();});
    }
  });
}

/* ---------- 我的評分 ---------- */
function renderMine(){
  const R=S.rubric;let html=banners();
  const rows=S.students.map(s=>{const r=S.scores[s.id]||{};const sc=scOf(s,r);return {s,r,sc};});
  const comp=rows.filter(x=>x.sc.complete&&!x.r.recused),vals=comp.map(x=>x.sc.scaled);
  const mean=vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
  const cnt=v=>rows.filter(x=>x.r.verdict===v&&!x.r.recused).length;
  html+=`<div class="kpis"><div class="kpi"><span>已完成評分</span><b>${comp.length}<small class="muted" style="font-size:.5em"> / ${S.students.filter(s=>!isAbsent(s)).length}</small></b></div>
    <div class="kpi"><span>我的平均分（滿分 ${IV.maxInterview(R)}）</span><b>${fmt(mean,1)}</b></div>
    <div class="kpi"><span>最高 ／ 最低</span><b>${vals.length?fmt(Math.max(...vals),1)+" ／ "+fmt(Math.min(...vals),1):"—"}</b></div>
    <div class="kpi"><span>建議入選 ／ 待定 ／ 落選</span><b>${cnt("入選")} ／ ${cnt("待定")} ／ ${cnt("落選")}</b></div></div>
    <p class="small muted">這頁只顯示你自己的評分，方便完場前檢視前後是否一致；鎖定前可隨時修改。大會約選出 ${esc(S.settings.target||25)} 位得獎生，最終結果由評審團商議決定。</p>
    <div class="toolbar"><button class="btn sm" id="sortOrd">按面試次序</button><button class="btn sm" id="sortScore">按我的分數</button></div>`;
  if(mineSort==="score")rows.sort((a,b)=>(b.sc.complete?b.sc.scaled:-1)-(a.sc.complete?a.sc.scaled:-1));
  html+=`<div class="tablewrap"><table class="grid"><tr><th>時間</th><th>編號</th><th>姓名</th><th>範疇</th>${R.items.map(it=>`<th class="c" title="${esc(it.label)}">${esc(it.label.length>5?it.label.slice(0,5)+"…":it.label)}</th>`).join("")}<th class="r">小計</th><th>建議</th><th>評語</th></tr>`;
  for(const x of rows){const d=x.s.data;
    html+=`<tr class="click" data-open="${esc(x.s.id)}"><td>${esc(x.s.slot.split("-")[0])}</td><td>${esc(x.s.id)}</td><td><b>${esc(d.name)}</b></td><td>${esc(d.cat||"")}</td>
      ${R.items.map(it=>`<td class="c">${x.r.recused?"—":((x.s.data.na||[]).indexOf(it.key)>=0?'<span class="muted small">不適用</span>':(x.r.scores&&x.r.scores[it.key])||"")}</td>`).join("")}
      <td class="r">${x.r.recused?'<span class="chip">迴避</span>':x.sc.done?`<b>${fmt(x.sc.complete?x.sc.scaled:x.sc.score,1)}</b>${x.sc.complete?"":' <span class="chip warn">未完</span>'}`:isAbsent(x.s)?'<span class="chip">缺席</span>':""}</td><td>${esc(x.r.verdict||"")}</td><td class="wrap small">${esc((x.r.comment||"").slice(0,40))}</td></tr>`;}
  html+=`</table></div>`;
  view.innerHTML=html;
  $("#sortOrd").onclick=()=>{mineSort="ord";renderMine();};$("#sortScore").onclick=()=>{mineSort="score";renderMine();};
}
let mineSort="ord";

/* ---------- 評審指南 ---------- */
function renderGuide(){
  const R=S.rubric,mi=IV.maxInterview(R),mf=IV.maxFinance(R);
  view.innerHTML=`<div class="guide">${banners()}
  <h2 style="margin-top:4px">三步完成一位同學</h2>
  <div class="card"><ul class="dots">
    <li><b>面試前半分鐘</b>：在「時間表」按同學名字，看「30 秒速覽」和「面試可留意」。</li>
    <li><b>面試期間</b>：「參考提問」最上面一條是為你預留的建議題（每位評審不同，避免重複發問）；其餘題目可自由選用，或完全用自己的問題。問過的可按「標記已問」作備忘。</li>
    <li><b>面試後一分鐘</b>：每項按 1–5 評分，選「整體建議」，有需要寫一兩句評語。系統即時儲存，毋須按任何「提交」鍵。</li>
  </ul></div>
  <h2>幾個小工具</h2>
  <div class="card"><ul class="dots">
    <li><b>頂部深色計時列</b>：全自動，按真實時間與面試時間表比較。打開某位同學的簡報時，顯示這位同學尚餘多少時間（剩 2 分鐘轉色）；如面試進度比時間表快或慢了，會顯示相差多少分鐘。</li>
    <li><b>按題目放大</b>：參考提問按一下會全屏放大，方便照着問。</li>
    <li><b>精簡顯示</b>：評分欄右上角可切換，收起說明文字，五個項目一屏完成。</li>
    <li><b>評語快捷詞</b>：評語欄下方的詞語按一下即加入，不用打字。</li>
    <li><b>選單</b>：放大字體、重新載入、登出。閒置 30 分鐘會自動登出以保障同學私隱，重新登入即可繼續。</li>
  </ul></div>
  <h2>評分準則</h2>
  <p>沿用基金歷屆面試評分表的架構：${esc([...new Set(R.items.map(i=>i.group))].join("、"))}合共 ${mi}%${mf?`；「${esc(R.finance.label)}」${mf}% 由大會按申請表資料另行計算，評審毋須評分`:""}。每項分 1–5 級，按「各級說明」的行為描述評分。</p>
  <div class="tablewrap"><table class="grid"><tr><th>項目</th><th class="r">比重</th><th>5 級（最高）是怎樣的</th></tr>
    ${R.items.map(it=>`<tr><td><b>${esc(it.label)}</b><br><span class="small muted">${esc(it.group||"")}</span></td><td class="r">${esc(it.weight)}%</td><td class="wrap">${esc((it.anchors||[])[4]||"")}</td></tr>`).join("")}
    ${mf?`<tr><td><b>${esc(R.finance.label)}</b></td><td class="r">${mf}%</td><td class="wrap">${esc(R.finance.note||"")}（${Object.entries(R.finance.levels||{}).map(([k,v])=>esc(k==="無"?"無資助":k)+" "+Math.round(mf*v/5)+" 分").join("；")}）</td></tr>`:""}
  </table></div>
  <h2>評分尺度示例</h2>
  <div class="card"><p class="small muted">以「處理逆境的表現」為例。評審問：「可以說一次你遇到困難的經歷嗎？」以下三個回答是<b>虛構示例</b>，用來對齊各評審的尺度。</p>
    <div class="ex"><b>1</b><div>「我沒有遇過甚麼困難。」<div class="small muted">未能舉出例子。</div></div></div>
    <div class="ex"><b>3</b><div>「練習很辛苦，有時很想放棄，但我堅持下去，最後也做到了。」<div class="small muted">有困難，也有應對，但只是一般性的「堅持」，沒有具體做了甚麼。</div></div></div>
    <div class="ex"><b>5</b><div>「比賽前一個月我扭傷了腳。我和教練改了訓練表，那幾星期只練上身和看自己的比賽錄影。看錄影時我發現自己起步太急，所以現在每次熱身都多做十分鐘。」<div class="small muted">具體困難＋自己的應對行動＋反思和改變，三者俱備。留意：這個回答得 5 級是因為行動與反思，不是因為傷得重。</div></div></div>
    <p class="small muted">同一道理適用於其他項目：<b>愈具體、愈是同學自己做過和想過的，級別愈高</b>；口才流利但內容空泛，不應高分。</p></div>
  <h2>評分小提示</h2>
  <div class="card"><ul class="dots">
    <li><b>逐項獨立評分</b>：口才好不等於每一項都高分。「潛能」看證據，「逆境」看行動與反思，不看困難有多嚴重。</li>
    <li><b>用足 1–5</b>：3 級代表「達到一般入圍水平」。全日保持同一把尺，完場前可到「我的評分」檢視。</li>
    <li><b>寬緊不同不要緊</b>：系統會按每位評審的整體寬緊作校正，並同時列出原始平均，供評審團商議。</li>
    <li><b>申報迴避</b>：如認識同學、其家庭或學校，請在該同學的評分欄底按「申報迴避」。</li>
    <li><b>不確定時</b>：把疑問寫在「其他考慮因素」，交評審團討論。</li>
  </ul></div>
  <h2>與小學生面談</h2>
  <div class="card"><ul class="dots">
    <li>同學只有十歲上下，面對多位評審容易緊張。先用一條「暖場」題，讓他們開口。</li>
    <li>一次只問一件事，用開放式問題（「可以說說……」），問完多等幾秒；想不到答案時可換個說法，而不是代答。</li>
    <li>請同學舉<b>具體例子</b>：「那一次是怎樣的？」比「你是不是很堅毅？」更能分辨真實經歷。</li>
    <li>家境只按申請表資料計算。<b>請勿要求同學交代家庭收入、父母婚姻或病情等細節</b>；同學主動提及時，聆聽便可。標有「【重要】」的提示請務必留意。</li>
    <li>有讀寫或言語困難的同學，重內容、不重流暢；可讓他們示範或描述作品。</li>
    <li>每位同學不多於十分鐘：建議每位評審問一條，由主持控制時間。</li>
  </ul></div>
  <h2>關於 AI 整理的內容</h2>
  <div class="card"><p>「30 秒速覽」、要點及參考提問由 AI 根據同學的申請表（自薦文章、推薦評語、活動及獎項紀錄）整理；編號及姓名已由程式與面試名單逐一核對。它的作用是替評審省下翻表時間，把心思留給與同學交流。</p>
    <ul class="dots"><li>AI <b>不評分、不排名、不作入選建議</b>；所有判斷由評審作出。</li><li>如與申請表原文有出入，以原文為準（每位同學頁底可展開文章及評語全文）。</li><li>參考提問按不同評審的專業背景分配，目的是讓評審團合起來問得更闊、更深；題目只是起點，歡迎追問。</li></ul></div>
  <h2>資料保密</h2>
  <div class="card"><p>本頁內容屬同學的個人資料，只供獲委任的面試評審於評審期間使用。請勿截圖、轉發或向評審團以外人士透露。面試完結後大會將鎖定評分，並於評審期後刪除雲端的同學資料。</p></div>
  </div>`;
}

/* ---------- 事件 ---------- */
document.addEventListener("click",e=>{
  if(e.target.id==="reloginBtn"){try{sessionStorage.setItem("iv_msg","請重新登入；你未上傳的評分仍在這部裝置，登入後會自動上傳。");}catch(_){}API.logout();location.reload();return;}
  const go=e.target.closest("[data-go]");if(go){location.hash=go.dataset.go;return;}
  const op=e.target.closest("[data-open]");if(op){location.hash="#/s/"+encodeURIComponent(op.dataset.open);return;}
});
$("#menuBtn").addEventListener("click",()=>{
  const big=document.body.classList.contains("big");
  const d=document.createElement("div");d.className="drawer";
  d.innerHTML=`<div class="panel" style="width:min(360px,100%)"><button class="btn sm x" data-x>關閉</button><h2 style="margin-bottom:14px">選單</h2>
    <p class="muted small">${esc(S.me?S.me.display_name+"（"+S.me.username+"）":S.adminName||"管理員")}<br>${S.me?({AM:"上午時段",PM:"下午時段",ALL:"全日"}[S.me.session]||""):""}</p>
    <p><button class="btn block" id="mBig">${big?"回復標準字體":"放大字體"}</button></p>
    <p><button class="btn block" id="mReload">重新載入資料</button></p>
    ${S.isAdmin?`<p><a class="btn block accent" href="interview-admin.html">後台（管理員）›</a></p>`:""}
    <p><button class="btn block danger" id="mOut">登出</button></p>
    <p class="small muted">同步狀態：${esc($("#sync").textContent)}${Object.keys(S.pending).length?`（尚有 ${Object.keys(S.pending).length} 項待上傳）`:""}</p></div>`;
  document.body.appendChild(d);
  d.addEventListener("click",async ev=>{
    if(ev.target===d||ev.target.closest("[data-x]")){d.remove();return;}
    if(ev.target.id==="mBig"){document.body.classList.toggle("big");try{localStorage.setItem("iv_big",document.body.classList.contains("big")?"1":"");}catch(_){}d.remove();}
    if(ev.target.id==="mReload"){d.remove();await sync();load();}
    if(ev.target.id==="mOut"){
      if(Object.keys(S.pending).length){await sync();if(Object.keys(S.pending).length&&!confirm("仍有評分未上傳（可能因為離線）。這些評分已存在這部裝置，下次用同一帳號在這部裝置登入時會自動上傳。\n\n確定現在登出？"))return;}
      d.remove();doLogout(null);
    }
  });
});
const LOGIN={open:null};
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();const b=$("#loginBtn"),er=$("#loginErr");er.textContent="";b.disabled=true;b.textContent="登入中…";
  try{const sel=$("#whoSel"),useSel=!$("#whoField").classList.contains("hidden")&&sel.value&&sel.value!=="__other";
    const u=(useSel?sel.value:$("#u").value).trim(),pw=$("#p").value;
    if(!u){er.textContent=$("#whoField").classList.contains("hidden")?"請輸入帳號":"請先選擇你的名字";return;}
    try{await API.login(u,pw);}catch(e1){const bad=/invalid|credentials/i.test(String(e1&&e1.message||""));
      if(bad&&LOGIN.open===false){await loadLoginList();if(LOGIN.open)await API.login(u,pw.trim());else throw e1;} // 登入頁是開放前打開的：重新檢查是否已到開放時間，再試一次
      else if(bad&&pw.trim()!==pw)await API.login(u,pw.trim()); // 密碼前後誤加空格（手機鍵盤常見）：自動去掉再試一次
      else throw e1;}
    try{localStorage.setItem("iv_user",u);}catch(_){}
    $("#p").value="";$("#showPw").checked=false;$("#p").type="password";await load();}
  catch(err){const m=String(err&&err.message||"");er.textContent=/rate limit|too many|429/i.test(m)?"登入次數太頻密，請等一分鐘再試":/invalid|credentials/i.test(m)?("密碼不正確。請留意大小寫，可勾選「顯示密碼」核對"+(LOGIN.open===false?"；評審登入尚未開放，預設密碼暫時未能使用":"；首次登入請用大會提供的預設密碼，忘記密碼請找大會職員")+"。"):/fetch|network/i.test(m)?"連不上伺服器，請檢查網絡":"未能登入："+m;show("login");}
  finally{b.disabled=false;b.textContent="登入";}
});
$("#retryBtn").addEventListener("click",()=>load());

/* ---------- 啟動 ---------- */
try{if(localStorage.getItem("iv_big"))document.body.classList.add("big");}catch(e){}
try{const c=localStorage.getItem("iv_compact");if(c==="1"||(c===null&&window.innerWidth<700))document.body.classList.add("compact");}catch(e){}
$("#showPw").addEventListener("change",e=>{$("#p").type=e.target.checked?"text":"password";});
try{const lu=localStorage.getItem("iv_user");if(lu&&!$("#u").value)$("#u").value=lu;}catch(e){}
/* 登入頁的名字選單：由資料庫提供評審名單（只有名字，沒有任何同學資料）。讀不到名單時，仍可自行輸入帳號。 */
async function loadLoginList(){
  const C=window.GEF_CONFIG||{};
  try{
    const r=await fetch(String(C.SUPABASE_URL||"").replace(/\/$/,"")+"/rest/v1/rpc/iv_login_list",{method:"POST",headers:{apikey:C.SUPABASE_ANON_KEY,"Content-Type":"application/json"},body:"{}"});
    if(!r.ok)return;const d=await r.json();if(!d||!d.judges||!d.judges.length)return;
    LOGIN.open=!!d.open;
    const sel=$("#whoSel");let last="";try{last=(localStorage.getItem("iv_user")||"").toLowerCase();}catch(e){}
    sel.innerHTML='<option value="">— 請選擇 —</option>'+d.judges.map(j=>`<option value="${esc(j.u)}">${esc(j.name)}</option>`).join("")+'<option value="__other">其他帳號（自行輸入）</option>';
    const key=($("#u").value||"").trim().toLowerCase()||last,hit=d.judges.find(j=>String(j.u).toLowerCase()===key); // 已輸入或上次用過的帳號優先
    sel.value=hit?hit.u:(key?"__other":"");
    const upd=()=>{const other=sel.value==="__other";$("#uField").classList.toggle("hidden",!other);if(!other&&sel.value)$("#u").value=sel.value;};
    sel.onchange=()=>{upd();$("#loginErr").textContent="";if(sel.value&&sel.value!=="__other")$("#p").focus();};
    $("#whoField").classList.remove("hidden");upd();
    const hint=$("#loginHint");hint.classList.remove("hidden");
    let when="";try{if(d.opens_at)when=new Intl.DateTimeFormat("zh-HK",{timeZone:"Asia/Hong_Kong",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(d.opens_at));}catch(e){}
    hint.textContent=d.open?"首次登入：請輸入大會提供的預設密碼，登入後會請你設定自己的密碼。忘記密碼請找大會職員。":"評審登入"+(when?"將於 "+when+" 開放":"尚未開放")+"；屆時請用大會提供的預設密碼登入。";
  }catch(e){}finally{window.__ivListDone=true;}
}
loadLoginList();

try{const m=sessionStorage.getItem("iv_msg");if(m){$("#loginErr").textContent=m;sessionStorage.removeItem("iv_msg");}}catch(e){}
if(!API||!API.configured()){show("loading");$("#loadingMsg").textContent="尚未設定伺服器（config.js）";}
else if(API.session())load();
else show("login");
})();
