/* 閃耀之星第十六屆 · 面試評審平台 · 後台（只限管理員）
   即時進度｜匯總及委員會決定（原始平均與寬緊校正並列）｜評審設定｜評分表設定｜操作紀錄｜鎖定及匯出 */
(function(){
"use strict";
const API=window.GEF_API,IV=window.IV,esc=IV.esc,fmt=IV.fmt;
const $=s=>document.querySelector(s);
const A={uid:null,judges:[],students:[],priv:{},scores:[],committee:{},settings:{},rubric:IV.DEFAULT_RUBRIC,tab:"progress",sort:{k:"rankAdj",dir:1},agg:null,timer:null,editing:false};
const view=$("#view");
function show(id){["login","app","loading"].forEach(k=>$("#"+k).classList.toggle("hidden",k!==id));}
function toast(msg){let t=$(".toast");if(!t){t=document.createElement("div");t.className="toast";document.body.appendChild(t);}t.textContent=msg;t.classList.remove("hidden");clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.add("hidden"),2400);}
function setSync(txt,cls){const el=$("#sync");el.textContent=txt;el.className="sync"+(cls?" "+cls:"");}
const sessLabel={AM:"上午",PM:"下午",ALL:"全日"};
function naOf(sid){const s=A.students.find(x=>x.id===sid);return (s&&s.data.na)||[];}
function scOf(sid,scores){return IV.interviewScore(scores,A.rubric,naOf(sid));}
function isAbsent(sid){return (A.settings.absent||[]).indexOf(sid)>=0;}

/* ---------- 載入 ---------- */
async function loadAll(first){
  try{
    if(first){
      const [me,prof]=await Promise.all([API.req("iv_judges?select=*&user_id=eq."+A.uid).catch(()=>[]),API.req("profiles?select=role,active&user_id=eq."+A.uid).catch(()=>[])]);
      const ok=(me&&me[0]&&me[0].active&&me[0].role==="admin")||(prof&&prof[0]&&prof[0].active&&prof[0].role==="admin");
      if(!ok){API.logout();show("login");$("#loginErr").textContent="此帳號不是管理員。";return false;}
      const [st,pv]=await Promise.all([API.selectAll("iv_students","select=id,ord,session,slot,data&order=ord.asc"),API.selectAll("iv_private","select=id,data")]);
      A.students=st.map(s=>{const d=Object.assign({},s.data);delete d.photo;return {id:s.id,ord:s.ord,session:s.session,slot:s.slot,data:d};}); // 後台不需要相片
      A.priv={};pv.forEach(x=>A.priv[x.id]=x.data);
    }
    const [jd,sc,cm,set]=await Promise.all([API.selectAll("iv_judges","select=*&order=seat.asc"),API.selectAll("iv_scores","select=*"),API.selectAll("iv_committee","select=*"),API.req("iv_settings?select=*&id=eq.1")]);
    A.judges=jd;A.scores=sc;A.committee={};cm.forEach(c=>A.committee[c.student_id]=c);A.settings=(set&&set[0])||{};A.rubric=IV.rubricOf(A.settings);
    A.agg=aggregate();
    const n=IV.hkNow();setSync("已更新 "+n.hm);return true;
  }catch(e){setSync("更新失敗","off");if(first){$("#loadingMsg").textContent="未能載入";$("#loadingErr").textContent=(e&&e.message)||"";}return false;}
}

/* ---------- 匯總計算 ----------
   面試分：每位評審 Σ 比重 × 級別 ÷ 5（只計已評完全部項目、且沒有申報迴避的評分）。
   原始平均：各評審面試分的平均。
   寬緊校正：以加法模型  分數 = 整體平均 + 同學效應 + 評審寬緊  作最小平方估計，
             把每位評審的寬緊（平均比其他人高或低多少）扣除後再取平均。
             全日評審同時評上、下午兩批同學，令上午與下午的分數可以放在同一把尺上比較。
             評分少於 3 位的評審不作校正（寬緊視為 0）。 */
function aggregate(){
  const R=A.rubric,J=A.judges.filter(j=>j.scoring!==false&&j.active),jset={};J.forEach(j=>jset[j.user_id]=j);
  const pts=[],per={},recused={},partial={},pror={};
  for(const r of A.scores){
    if(!jset[r.user_id])continue;
    if(r.recused){(recused[r.student_id]=recused[r.student_id]||[]).push(r.user_id);continue;}
    const sc=scOf(r.student_id,r.scores);
    if(!sc.usable){if(sc.done>0)(partial[r.student_id]=partial[r.student_id]||[]).push(r.user_id);continue;} // 已評比重不足一半：不計
    if(!sc.complete)(pror[r.student_id]=pror[r.student_id]||[]).push(r.user_id); // 漏評個別項目：按比例推算
    pts.push({j:r.user_id,s:r.student_id,v:sc.scaled,verdict:r.verdict});
    (per[r.student_id]=per[r.student_id]||[]).push({j:r.user_id,v:sc.scaled,verdict:r.verdict});
  }
  const fit=IV.fitAdditive(pts,3),mu=fit.mu,b={},nJ=fit.nJ;J.forEach(j=>b[j.user_id]=fit.b[j.user_id]||0);
  const rel=IV.reliability(pts,fit);
  const complete=A.scores.filter(r=>jset[r.user_id]&&!r.recused&&IV.interviewScore(r.scores,R).complete&&!IV.interviewScore(r.scores,R).prorated).map(r=>r.scores);
  const items=IV.itemStats(complete,R);
  const mf=IV.maxFinance(R);
  const rows=A.students.map(s=>{
    const list=per[s.id]||[],n=list.length,raw=n?list.reduce((x,p)=>x+p.v,0)/n:null;
    const adj=n?list.reduce((x,p)=>x+(p.v-b[p.j]),0)/n:null;
    const sd=n>1?Math.sqrt(list.reduce((x,p)=>x+Math.pow(p.v-raw,2),0)/(n-1)):null;
    const pv=A.priv[s.id]||{},fin=mf?IV.financePoints(pv.support,R):null;
    const absent=isAbsent(s.id),expected=absent&&!n?0:J.filter(j=>j.session==="ALL"||j.session===s.session).length-((recused[s.id]||[]).length);
    const vc={"入選":0,"待定":0,"落選":0};list.forEach(p=>{if(p.verdict)vc[p.verdict]=(vc[p.verdict]||0)+1;});
    return {s,n,expected,raw,adj,sd,fin,support:pv.support,sex:pv.sex||"",totRaw:raw===null?null:raw+(fin||0),totAdj:adj===null?null:adj+(fin||0),vc,recused:(recused[s.id]||[]).length,partial:(partial[s.id]||[]).length,prorated:(pror[s.id]||[]).length,absent,na:naOf(s.id)};
  });
  const rank=(key,out)=>{const o=rows.filter(r=>r[key]!==null).sort((x,y)=>y[key]-x[key]);o.forEach((r,i)=>{r[out]=(i>0&&Math.abs(o[i-1][key]-r[key])<1e-9)?o[i-1][out]:i+1;});rows.filter(r=>r[key]===null).forEach(r=>r[out]=null);};
  rank("totRaw","rankRaw");rank("totAdj","rankAdj");rank("adj","rankInt");
  const jstat=J.map(j=>{const v=pts.filter(p=>p.j===j.user_id).map(p=>p.v),n=v.length,m=n?v.reduce((x,y)=>x+y,0)/n:null;
    const sd=n>1?Math.sqrt(v.reduce((x,y)=>x+Math.pow(y-m,2),0)/(n-1)):null;return {j,n,mean:m,sd,b:b[j.user_id]||0,adjusted:(nJ[j.user_id]||0)>=3};});
  return {rows,jstat,J,mu,nPts:pts.length,rel,items,pts,fit};
}
function flagsOf(r){
  const f=[],mi=IV.maxInterview(A.rubric),t=A.settings.target||25;
  if(r.sd!==null&&r.sd>=mi*0.12)f.push(["評審意見分歧","warn"]);
  if(r.rankRaw&&r.rankAdj&&Math.abs(r.rankRaw-r.rankAdj)>=4)f.push(["校正後排名變動 "+Math.abs(r.rankRaw-r.rankAdj)+" 位","info"]);
  if(r.rankAdj&&r.rankAdj>t-3&&r.rankAdj<=t+3)f.push(["分界線附近",""]);
  if(r.rankAdj&&r.rankInt&&r.rankAdj-r.rankInt>=8)f.push(["面試分排名第 "+r.rankInt+"，計入家境後第 "+r.rankAdj,"info"]);
  if(r.n&&r.n<r.expected)f.push(["尚欠 "+(r.expected-r.n)+" 位評審","danger"]);
  if(r.recused)f.push([r.recused+" 位迴避",""]);
  if(r.absent)f.push(["缺席","danger"]);
  if(r.na&&r.na.length)f.push([r.na.map(k=>(A.rubric.items.find(i=>i.key===k)||{}).label||k).join("、")+"不適用，按其餘項目比例計算","warn"]);
  if(r.prorated)f.push([r.prorated+" 份評分漏評個別項目，已按比例推算","warn"]);
  if(r.partial)f.push([r.partial+" 份評分未評完，暫不計入","danger"]);
  (r.s.data.flags||[]).forEach(x=>f.push([x,"gold"]));
  return f;
}

/* ---------- 各分頁 ---------- */
function render(){
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("on",t.dataset.tab===A.tab));
  ({progress:renderProgress,summary:renderSummary,delib:renderDelib,quality:renderQuality,model:renderModel,judges:renderJudges,settings:renderSettings,audit:renderAudit})[A.tab]();
}
function lockBanner(){return A.settings.locked?`<div class="banner lock">評分已鎖定：評審不能再修改。可在「評分表及設定」解鎖。</div>`:"";}

/* 尚欠的評分：某位同學已有評審評分（即已面試），而另一位應評的評審仍未評完。缺席同學、已申報迴避者不計。
   時段已過但未有任何評審評分的同學另列（面試可能延遲或同學缺席），不當作評審欠分。 */
function isDue(s){const st=IV.slotState(s.slot);return st==="past"||(st===""&&IV.hkNow().date>IV.EVENT.date);}
function oweCalc(){
  const J=A.agg.J,smap={},out=[],wait=[],seen={};A.scores.forEach(r=>smap[r.user_id+"|"+r.student_id]=r);
  for(const s of A.students){const ab=isAbsent(s.id),miss=[];let started=0;
    for(const j of J){if(!(j.session==="ALL"||j.session===s.session))continue;const r=smap[j.user_id+"|"+s.id];if(r&&r.recused)continue;
      const sc=scOf(s.id,r&&r.scores);if(sc.done)started++;if(!sc.complete)miss.push({j,s});}
    seen[s.id]=started>0;
    if(started>0)miss.forEach(m=>out.push(m));else if(isDue(s)&&!ab&&miss.length)wait.push(s);}
  out.wait=wait;out.seen=seen;return out;
}
function oweText(list){const by={};list.forEach(o=>{(by[o.j.user_id]=by[o.j.user_id]||{j:o.j,ids:[]}).ids.push(o.s.id);});
  return Object.values(by).map(x=>x.j.display_name+" "+x.ids.length+" 位（"+x.ids.slice(0,6).map(i=>"#"+i).join("、")+(x.ids.length>6?"…":"")+"）").join("；");}
function renderProgress(){
  const g=A.agg,R=A.rubric,J=g.J,smap={};A.scores.forEach(r=>smap[r.user_id+"|"+r.student_id]=r);
  let expect=0,done=0,dueEx=0,dueDone=0;const owe={},oweList=oweCalc();J.forEach(j=>owe[j.user_id]=0);oweList.forEach(o=>owe[o.j.user_id]++);
  let body="";
  for(const sess of ["AM","PM"]){
    const ls=A.students.filter(s=>s.session===sess);if(!ls.length)continue;
    body+=`<tr><th colspan="${J.length+5}" style="background:var(--ink);color:#fff">${sess==="AM"?"上午時段":"下午時段"}</th></tr>`;
    for(const s of ls){
      let cells="",c=0,ex=0;
      for(const j of J){
        if(!(j.session==="ALL"||j.session===s.session)){cells+=`<td class="c"><span class="cell na">·</span></td>`;continue;}
        const r=smap[j.user_id+"|"+s.id];
        if(r&&r.recused){cells+=`<td class="c"><span class="cell rec">迴</span></td>`;continue;}
        ex++;const sc=scOf(s.id,r&&r.scores);
        if(sc.complete){c++;cells+=`<td class="c"><span class="cell done">${fmt(sc.scaled,0)}</span></td>`;}
        else if(sc.done)cells+=`<td class="c"><span class="cell part">${sc.done}/${sc.total}</span></td>`;
        else cells+=`<td class="c"><span class="cell ${oweList.seen[s.id]?"miss":""}"></span></td>`;
      }
      const ab=isAbsent(s.id);if(ab&&!c)ex=0;
      expect+=ex;done+=c;if(oweList.seen[s.id]){dueEx+=ex;dueDone+=c;}const ss=IV.slotState(s.slot);
      body+=`<tr class="click ${ss==="now"?"alt":""}" data-detail="${esc(s.id)}" style="${ab?"opacity:.55":""}"><td>${esc(s.slot.split("-")[0])}</td><td>${esc(s.id)}</td><td><b>${esc(s.data.name)}</b> ${ab?'<span class="chip danger">缺席</span>':""}</td>${cells}<td class="r"><b>${c}</b> / ${ex}</td><td><button class="btn sm" data-absent="${esc(s.id)}">${ab?"取消缺席":"標記缺席"}</button></td></tr>`;
    }
  }
  const act=J.filter(j=>A.scores.some(r=>r.user_id===j.user_id)).length;
  const lc=A.settings.login_open?"":`<div class="banner warn" id="loginClosed"><b>評審登入尚未開放。</b>到預定時間會自動開放；如要提早，請到「評審」頁按「立即開放評審登入」。</div>`;
  view.innerHTML=lockBanner()+lc+paceHTML()+`<div class="kpis">
    <div class="kpi"><span>已完成評分（人次）</span><b>${done}<small class="muted" style="font-size:.5em"> / ${expect}</small></b></div>
    <div class="kpi"><span>全日完成率</span><b>${expect?Math.floor(done/expect*100):0}%</b></div>
    <div class="kpi"><span>已面試同學的評分</span><b style="color:${dueEx&&dueDone<dueEx?"var(--warn)":"inherit"}">${dueDone}<small class="muted" style="font-size:.5em"> / ${dueEx}${dueEx&&dueDone>=dueEx?" 齊全":""}</small></b></div>
    <div class="kpi"><span>已開始評分的評審</span><b>${act}<small class="muted" style="font-size:.5em"> / ${J.length}</small></b></div></div>
    ${oweList.length?`<div class="banner warn" id="oweBox"><b>尚欠評分 ${oweList.length} 份</b>（同學已面試，但以下評審未評完）：${esc(oweText(oweList))}。評審離場前請提醒補回。</div>`:(dueEx?`<div class="banner ok" id="oweBox">已面試的同學，各評審的評分全部齊全。</div>`:"")}
    ${oweList.wait.length?`<div class="banner info" id="waitBox"><b>時段已過但未有任何評審評分：</b>${oweList.wait.slice(0,8).map(x=>"#"+esc(x.id)+" "+esc(x.data.name)+"（原定 "+esc(x.slot.split("-")[0])+"）").join("、")}${oweList.wait.length>8?"…":""}。面試可能仍在進行或延遲；如同學缺席，請在下表按「標記缺席」。</div>`:""}
    <div class="toolbar"><button class="btn sm" id="refBtn">立即更新</button><span class="small muted">每 20 秒自動更新。格內數字＝該評審的面試分（滿分 ${IV.maxInterview(R)}）；「迴」＝申報迴避；「·」＝不在該時段。按一行可看各評審的評分及評語。</span></div>
    <div class="tablewrap"><table class="grid"><tr><th>時間</th><th>編號</th><th>姓名</th>${J.map(j=>`<th class="c" title="${esc(j.username)}">${esc(j.seat)}<br><span class="small">${esc(j.display_name.slice(0,3))}</span></th>`).join("")}<th class="r">完成</th><th></th></tr>
      <tr class="owe"><td colspan="3" class="small muted">尚欠（位）</td>${J.map(j=>`<td class="c">${owe[j.user_id]?`<span class="cell miss"><b>${owe[j.user_id]}</b></span>`:'<span class="cell na">✓</span>'}</td>`).join("")}<td></td><td></td></tr>${body}</table></div>`;
  A.owe=oweList.map(o=>({u:o.j.username,name:o.j.display_name,sid:o.s.id}));
  $("#refBtn").onclick=async()=>{await loadAll(false);render();};
  view.querySelectorAll("[data-absent]").forEach(b=>b.onclick=async e=>{e.stopPropagation();
    const sid=b.dataset.absent,cur=(A.settings.absent||[]).slice(),ix=cur.indexOf(sid),st=A.students.find(x=>x.id===sid);
    if(ix<0&&!confirm("把 #"+sid+" "+st.data.name+" 標記為缺席？\n\n評審端會顯示「缺席」，不再提示評審為這位同學評分；之後可取消。"))return;
    if(ix>=0)cur.splice(ix,1);else cur.push(sid);
    try{await API.patch("iv_settings","id=eq.1",{absent:cur});await loadAll(false);render();toast(ix>=0?"已取消缺席":"已標記缺席");}catch(err){toast("未能儲存："+err.message);}});
}

/* ---------- 面試進度（全自動，毋須任何人操作） ----------
   時間表進度：按真實時間看現在輪到誰。
   實際進度：由評分情況推算——過半數應評的評審已為某同學評分，即視為該同學已面試完畢；
   第一位未達此數的同學，就是現正面試（或下一位）的同學。兩者比較即知進度快了還是慢了。 */
function actualProgress(){
  const g=A.agg;let last=null;
  for(const s of A.students){const r=g.rows.find(x=>x.s.id===s.id);if(!r||r.absent)continue;
    if(r.expected>0&&r.n>=Math.ceil(r.expected/2)){last=s;continue;}
    return {cur:s,last};}
  return {cur:null,last};
}
function paceHTML(){
  const cs=IV.clockState(A.students),ap=actualProgress();
  if(!cs.onDay)return `<div class="card"><h3><span class="k gold">時</span>面試進度</h3><div class="muted">今天不是面試日（${esc(IV.EVENT.date)}），面試當日這裡會自動顯示時間表進度與實際進度的比較。</div></div>`;
  const sched=cs.cur?`#${esc(cs.cur.id)} ${esc(cs.cur.data.name)}（${esc(cs.cur.slot)}）`:cs.next?`${cs.prev?"小休；":"未開始；"}下一位 ${esc(cs.next.slot.split("-")[0])} #${esc(cs.next.id)} ${esc(cs.next.data.name)}`:"今日時段已完結";
  let chip='<span class="chip">—</span>',act="尚未有評分";
  if(!ap.cur){act="全部同學已有過半數評審評分";chip='<span class="chip ok">全部完成</span>';}
  else{act=`#${esc(ap.cur.id)} ${esc(ap.cur.data.name)}（原定 ${esc(ap.cur.slot)}）`+(ap.last?`<div class="small muted">已評完至 #${esc(ap.last.id)} ${esc(ap.last.data.name)}</div>`:"");
    const pc=IV.pace(ap.cur,cs.clock);
    /* 評審通常在面試尾段或剛完結時評分：若剛評完的正是時間表上現在（或小休前剛完）的同學，屬準時，不算「快了」 */
    const onTrack=ap.last?((cs.cur&&cs.cur.id===ap.last.id)||(!cs.cur&&cs.prev&&cs.prev.id===ap.last.id)):(!cs.cur&&!cs.prev);
    if(pc.state==="early"&&ap.last)act=`下一位 #${esc(ap.cur.id)} ${esc(ap.cur.data.name)}（原定 ${esc(ap.cur.slot.split("-")[0])}）<div class="small muted">已評完至 #${esc(ap.last.id)} ${esc(ap.last.data.name)}</div>`;
    chip=pc.state==="on"||(pc.state==="early"&&onTrack)?'<span class="chip ok" style="font-size:1em">大致準時</span>':pc.state==="early"?`<span class="chip info" style="font-size:1em">比時間表快約 ${pc.min} 分鐘</span>`:pc.min<3?'<span class="chip ok" style="font-size:1em">大致準時</span>':`<span class="chip ${pc.min>=10?"danger":"warn"}" style="font-size:1em">比時間表慢約 ${pc.min} 分鐘</span>`;}
  return `<div class="card" style="border-color:var(--gold);background:var(--gold-bg)"><h3><span class="k gold">時</span>面試進度<span class="r">全自動：按真實時間與評分情況推算，毋須任何人操作</span></h3>
    <div style="display:grid;grid-template-columns:auto 1fr 1fr auto;gap:18px;align-items:center">
      <div><div class="small muted">現在</div><div class="num" style="font-size:1.9em;font-weight:700">${esc(cs.clock.hm)}</div></div>
      <div><div class="small muted">按時間表</div><div style="font-weight:700">${sched}</div></div>
      <div><div class="small muted">實際進度（現正／下一位面試）</div><div style="font-weight:700">${act}</div></div>
      <div>${chip}</div></div></div>`;
}

function renderSummary(){
  const g=A.agg,R=A.rubric,mi=IV.maxInterview(R),mf=IV.maxFinance(R),t=A.settings.target||25;
  const rows=g.rows.slice(),k=A.sort.k,dir=A.sort.dir;
  const val=r=>k==="name"?r.s.data.name:k==="id"?r.s.id:k==="ord"?r.s.ord:k==="dec"?((A.committee[r.s.id]||{}).decision||"~"):r[k];
  rows.sort((x,y)=>{const a=val(x),b=val(y);if(a===null||a===undefined)return 1;if(b===null||b===undefined)return -1;return (a>b?1:a<b?-1:0)*dir;});
  const nWin=Object.values(A.committee).filter(c=>c.decision==="得獎").length,nAlt=Object.values(A.committee).filter(c=>c.decision==="後備").length;
  const th=(key,label,cls)=>`<th class="sortable ${cls||""}" data-sort="${key}">${label}${A.sort.k===key?(A.sort.dir>0?" ▲":" ▼"):""}</th>`;
  let body="";
  for(const r of rows){
    const d=r.s.data,c=A.committee[r.s.id]||{},fl=flagsOf(r);
    body+=`<tr class="${c.decision==="得獎"?"sel":c.decision==="後備"?"alt":""}">
      <td class="r"><b>${r.rankAdj||"—"}</b></td><td class="r muted">${r.rankRaw||"—"}</td><td class="r muted">${r.rankInt||"—"}</td>
      <td>${esc(r.s.id)}</td><td class="click" data-detail="${esc(r.s.id)}"><b style="color:var(--accent);cursor:pointer">${esc(d.name)}</b></td>
      <td><select class="dec" data-dec="${esc(r.s.id)}"><option value=""></option>${["得獎","後備","未入選"].map(o=>`<option ${c.decision===o?"selected":""}>${o}</option>`).join("")}</select></td><td class="wrap small" style="min-width:150px">${esc(d.school)}</td>
      <td class="small">${esc(d.cat||"")}</td><td class="c small">${esc(sessLabel[r.s.session])}</td>
      <td class="c">${r.n}<span class="muted small">/${r.expected}</span></td>
      <td class="r">${fmt(r.raw,1)}</td><td class="r"><b>${fmt(r.adj,1)}</b></td>
      ${mf?`<td class="r" title="${esc(r.support||"")}">${r.fin===null?"—":fmt(r.fin,0)}</td><td class="r">${fmt(r.totRaw,1)}</td><td class="r"><b>${fmt(r.totAdj,1)}</b></td>`:""}
      <td class="r small">${fmt(r.sd,1)}</td>
      <td class="c small nowrap"><span style="color:var(--ok)">${r.vc["入選"]}</span> / <span style="color:var(--warn)">${r.vc["待定"]}</span> / <span class="muted">${r.vc["落選"]}</span></td>
      <td class="wrap small">${fl.map(f=>`<span class="chip ${f[1]}">${esc(f[0])}</span>`).join(" ")}</td>
      <td><input class="inline-in" style="width:150px" data-note="${esc(r.s.id)}" value="${esc(c.note||"")}" placeholder="備註"></td></tr>`;
  }
  view.innerHTML=lockBanner()+`<div class="kpis">
    <div class="kpi"><span>委員會已定「得獎」</span><b>${nWin}<small class="muted" style="font-size:.5em"> / 目標 ${t}</small></b></div>
    <div class="kpi"><span>後備</span><b>${nAlt}</b></div>
    <div class="kpi"><span>有效評分（人次）</span><b>${g.nPts}</b></div>
    <div class="kpi"><span>全體平均面試分</span><b>${fmt(g.mu,1)}<small class="muted" style="font-size:.5em"> / ${mi}</small></b></div></div>
    <div class="banner info"><b>怎樣讀這張表：</b>「面試平均」是各評審面試分的平均；「校正」已扣除每位評審的寬緊差異（上午和下午的評審組合不同，校正後才可放在一起比較）。${mf?`「總分」＝面試分＋家境分（${mf}%，按學校勾選自動計算）。`:""}「排名（只計面試）」不計家境分，供對照：家境分最多相差 ${mf} 分，足以大幅改變排名。系統只提供排序和標示，<b>得獎名單由評審團決定</b>，請在「委員會決定」欄選擇。</div>
    <div class="toolbar"><button class="btn sm" id="refBtn">立即更新</button><button class="btn sm" id="csv1">匯出匯總表（CSV）</button><button class="btn sm" id="csv2">匯出全部評分明細（CSV）</button>
      <button class="btn sm" id="autoBtn">按校正排名預填首 ${t} 位為「得獎」</button><span class="small muted">預填只是起點，可逐位修改。</span></div>
    <div class="tablewrap"><table class="grid"><tr>${th("rankAdj","排名<br>（校正）","r")}${th("rankRaw","排名<br>（原始）","r")}${th("rankInt","排名<br>（只計面試）","r")}${th("id","編號")}${th("name","姓名")}${th("dec","委員會決定")}<th>學校</th><th>範疇</th>${th("ord","時段","c")}<th class="c">評審數</th>
      ${th("raw","面試平均<br>/"+mi,"r")}${th("adj","面試校正<br>/"+mi,"r")}${mf?`${th("fin","家境<br>/"+mf,"r")}${th("totRaw","總分<br>原始","r")}${th("totAdj","總分<br>校正","r")}`:""}${th("sd","分歧<br>(標準差)","r")}<th class="c">入選/待定/落選</th><th>標示</th><th>備註</th></tr>${body}</table></div>`;
  $("#refBtn").onclick=async()=>{await loadAll(false);render();};
  $("#csv1").onclick=exportSummary;$("#csv2").onclick=exportDetail;
  $("#autoBtn").onclick=async()=>{
    if(!confirm(`把校正排名首 ${t} 位預填為「得獎」？\n\n只會填寫「委員會決定」仍然空白的同學；已有決定的不會更改。`))return;
    const up=g.rows.filter(r=>r.rankAdj&&r.rankAdj<=t&&!(A.committee[r.s.id]||{}).decision).map(r=>({student_id:r.s.id,decision:"得獎",note:(A.committee[r.s.id]||{}).note||"",updated_by:A.uid}));
    if(!up.length){toast("沒有需要預填的同學");return;}
    try{await API.upsert("iv_committee",up,"student_id");await loadAll(false);render();toast("已預填 "+up.length+" 位");}catch(e){toast("未能儲存："+e.message);}
  };
}
async function saveCommittee(sid,patch){
  const cur=A.committee[sid]||{student_id:sid,decision:null,note:""};
  const row={student_id:sid,decision:("decision" in patch?patch.decision:cur.decision)||null,note:("note" in patch?patch.note:cur.note)||"",updated_by:A.uid};
  try{await API.upsert("iv_committee",[row],"student_id");A.committee[sid]=row;setSync("已儲存");return true;}catch(e){toast("未能儲存："+e.message);return false;}
}


/* ---------- 決議會議模式（投影用） ---------- */
const HAN="甲乙丙丁戊己庚辛壬癸子丑寅卯";
function anonName(j){const ix=A.agg.J.findIndex(x=>x.user_id===j.user_id);return "評審"+(HAN[ix]||ix+1);}
function renderDelib(){
  const g=A.agg,t=A.settings.target||25,mi=IV.maxInterview(A.rubric),mf=IV.maxFinance(A.rubric),hide=A.hideNames!==false;
  const basis=A.basis==="int"&&mf?"int":"tot",RK=basis==="int"?"rankInt":"rankAdj",SC=basis==="int"?"adj":"totAdj";
  const ranked=g.rows.filter(r=>r[RK]).sort((a,b)=>a[RK]-b[RK]),un=g.rows.filter(r=>!r[RK]);
  const dec=r=>(A.committee[r.s.id]||{}).decision||"";
  const nWin=ranked.concat(un).filter(r=>dec(r)==="得獎").length,nAlt=g.rows.filter(r=>dec(r)==="後備").length,nNo=g.rows.filter(r=>dec(r)==="未入選").length;
  const isBorder=r=>r[RK]>t-3&&r[RK]<=t+3,isSplit=r=>r.sd!==null&&r.sd>=mi*0.12;
  const groups=[["分界線附近（第 "+(t-2)+" 至 "+(t+3)+" 名）——建議先討論",ranked.filter(isBorder)],["評審意見分歧較大",ranked.filter(r=>!isBorder(r)&&isSplit(r))],
    ["排名較前",ranked.filter(r=>!isBorder(r)&&!isSplit(r)&&r[RK]<=t-3)],["排名較後",ranked.filter(r=>!isBorder(r)&&!isSplit(r)&&r[RK]>t+3)],["未有評分（包括缺席）",un]];
  const cut=ranked[t-1]&&ranked[t]?(ranked[t-1][SC]+ranked[t][SC])/2:null;
  const card=r=>{const d=r.s.data,c=dec(r),tot=r[SC],max=basis==="int"?mi:mi+mf,vt=r.vc["入選"]+r.vc["待定"]+r.vc["落選"];
    return `<div class="dcard ${c==="得獎"?"win":c==="後備"?"alt":c==="未入選"?"no":""}" data-sid="${esc(r.s.id)}">
      <div class="drank">${r[RK]||"—"}</div>
      <div class="dmain"><div class="dname" data-detail="${esc(r.s.id)}">${esc(d.name)} <span class="small muted">#${esc(r.s.id)}</span> ${(d.flags||[]).map(f=>`<span class="chip gold">${esc(f)}</span>`).join("")}${r.absent?'<span class="chip danger">缺席</span>':""}${r.na&&r.na.length?'<span class="chip warn">部分項目不適用</span>':""}</div>
        <div class="small muted">${esc(d.school)} · ${esc(d.grade||"")} · ${esc(d.cat||"")} · ${esc(sessLabel[r.s.session])}</div>
        <div class="dbar"><i style="width:${tot===null?0:Math.max(2,tot/max*100)}%"></i>${cut!==null?`<u style="left:${cut/max*100}%"></u>`:""}</div>
        <div class="small">${d.tag?esc(d.tag):""}</div></div>
      <div class="dnum"><b>${fmt(tot,1)}</b><span>${basis==="int"?"面試分（校正）":"總分（校正）"}</span><span class="small muted">面試 ${fmt(r.adj,1)}${mf?" ＋ 家境 "+(r.fin===null?"—":fmt(r.fin,0)):""}</span>${mf?`<span class="small ${Math.abs((r.rankAdj||0)-(r.rankInt||0))>=8?"":"muted"}" style="${Math.abs((r.rankAdj||0)-(r.rankInt||0))>=8?"color:var(--accent);font-weight:700":""}">總分第 ${r.rankAdj||"—"}・面試第 ${r.rankInt||"—"}</span>`:""}</div>
      <div class="dvote"><span class="small muted">評審建議（${r.n} 位）</span><div class="vbar">${vt?`<i class="v1" style="flex:${r.vc["入選"]}"></i><i class="v2" style="flex:${r.vc["待定"]}"></i><i class="v3" style="flex:${r.vc["落選"]}"></i>`:""}</div>
        <span class="small">入選 ${r.vc["入選"]}・待定 ${r.vc["待定"]}・落選 ${r.vc["落選"]}</span>${r.sd!==null?`<span class="small muted">分歧 ±${fmt(r.sd,1)}</span>`:""}</div>
      <div class="dbtn">${["得獎","後備","未入選"].map(o=>`<button data-setdec="${o}" class="${c===o?"on":""}">${o}</button>`).join("")}</div></div>`;};
  view.innerHTML=lockBanner()+`<div class="delib">
    <div class="dhead"><div><h1>評審團決議</h1><div class="muted">系統只提供排序及標示；得獎名單由評審團決定。按同學姓名可看各評審的評分及評語。</div></div>
      <div class="dkpi ${nWin===t?"full":nWin>t?"over":""}"><b>${nWin}</b><span>/ ${t} 得獎</span></div><div class="dkpi sm"><b>${nAlt}</b><span>後備</span></div><div class="dkpi sm"><b>${nNo}</b><span>未入選</span></div><div class="dkpi sm"><b>${g.rows.length-nWin-nAlt-nNo}</b><span>未決定</span></div></div>
    <div class="toolbar"><button class="btn sm" id="fsBtn">全螢幕</button><label class="small"><input type="checkbox" id="hideNames" ${hide?"checked":""}> 隱藏評審姓名（明細以「評審甲、乙…」顯示）</label>
      ${mf?`<label class="small">排序依據 <select class="dec" id="basisSel"><option value="tot" ${basis==="tot"?"selected":""}>總分（面試＋家境 ${mf}%）</option><option value="int" ${basis==="int"?"selected":""}>只計面試分</option></select></label>`:""}
      <button class="btn sm" id="autoBtn2">把目前排序首 ${t} 位預填為「得獎」</button>${g.rel?`<span class="small muted">評審團平均分的誤差約 ±${fmt(g.rel.sem*1.96,1)} 分：總分相差少於這個數的同學，統計上難分高下，宜靠討論決定。</span>`:""}</div>
    ${mf?`<div class="banner info">家境分按學校勾選自動計算（無資助 0 分、綜援 ${mf} 分），相差最多 ${mf} 分；同學之間面試分的差距通常小於此數。每張卡右方同時列出「總分排名」和「面試分排名」，兩者相差大的以藍色標示，可用「排序依據」切換對照。採用哪一個依據，由評審團決定。</div>`:""}
    ${groups.filter(x=>x[1].length).map(x=>`<h2 class="dsec">${esc(x[0])}<span class="cnt">${x[1].length} 位</span></h2>${x[1].map(card).join("")}`).join("")}</div>`;
  $("#fsBtn").onclick=()=>{const el=document.documentElement;if(document.fullscreenElement)document.exitFullscreen();else el.requestFullscreen&&el.requestFullscreen();};
  $("#hideNames").onchange=e=>{A.hideNames=e.target.checked;};
  if($("#basisSel"))$("#basisSel").onchange=e=>{A.basis=e.target.value;renderDelib();};
  $("#autoBtn2").onclick=async()=>{
    if(!confirm(`按「${basis==="int"?"只計面試分":"總分"}」排序，把首 ${t} 位預填為「得獎」？只會填寫仍未有決定的同學。`))return;
    const up=g.rows.filter(r=>r[RK]&&r[RK]<=t&&!dec(r)).map(r=>({student_id:r.s.id,decision:"得獎",note:(A.committee[r.s.id]||{}).note||"",updated_by:A.uid}));
    if(!up.length){toast("沒有需要預填的同學");return;}
    try{await API.upsert("iv_committee",up,"student_id");await loadAll(false);render();toast("已預填 "+up.length+" 位");}catch(e){toast("未能儲存："+e.message);}
  };
  view.querySelector(".delib").addEventListener("click",async e=>{
    const b=e.target.closest("[data-setdec]");if(!b)return;const sid=b.closest("[data-sid]").dataset.sid,cur=(A.committee[sid]||{}).decision,v=cur===b.dataset.setdec?null:b.dataset.setdec;
    if(await saveCommittee(sid,{decision:v})){const y=window.scrollY;renderDelib();window.scrollTo(0,y);}
  });
}

/* ---------- 信度及公平性 ---------- */
function groupStats(keyFn,label,order){
  const g=A.agg,m={};
  g.rows.forEach(r=>{const k=keyFn(r);if(k===null||k===undefined||k==="")return;(m[k]=m[k]||[]).push(r);});
  const keys=Object.keys(m).sort((a,b)=>order?order.indexOf(a)-order.indexOf(b):m[b].length-m[a].length);
  const avg=(l,f)=>{const v=l.map(f).filter(x=>x!==null&&x!==undefined);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
  const anyDec=Object.values(A.committee).some(c=>c.decision==="得獎"),mi=IV.maxInterview(A.rubric);
  return `<div class="card"><h3>${esc(label)}</h3><div class="tablewrap" style="border:0"><table class="grid"><tr><th>組別</th><th class="r">人數</th><th class="r">面試平均（校正）</th><th style="min-width:160px"></th><th class="r">總分平均（校正）</th>${anyDec?'<th class="r">得獎</th><th class="r">得獎比例</th>':""}</tr>
    ${keys.map(k=>{const l=m[k],a=avg(l,r=>r.adj),t=avg(l,r=>r.totAdj),w=l.filter(r=>(A.committee[r.s.id]||{}).decision==="得獎").length;
      return `<tr><td><b>${esc(k)}</b></td><td class="r">${l.length}</td><td class="r">${fmt(a,1)}</td><td><div class="dbar" style="margin:0"><i style="width:${a===null?0:a/mi*100}%"></i></div></td><td class="r">${fmt(t,1)}</td>${anyDec?`<td class="r">${w}</td><td class="r">${Math.round(w/l.length*100)}%</td>`:""}</tr>`;}).join("")}</table></div></div>`;
}
function renderQuality(){
  const g=A.agg,rel=g.rel,R=A.rubric,mi=IV.maxInterview(R);
  const band=v=>v===null?"—":v>=0.9?"優良":v>=0.75?"良好":v>=0.5?"中等":"偏低";
  const maxB=Math.max(1,...g.jstat.map(x=>Math.abs(x.b)));
  let html=`<div class="guide" style="max-width:1100px"><h2 style="margin-top:0">評審團信度</h2>`;
  if(!rel)html+=`<div class="banner info">評分數量未足夠計算信度（需要至少 3 位同學獲 2 位或以上評審完成評分）。面試進行中會自動更新。</div>`;
  else html+=`<div class="kpis"><div class="kpi"><span>評審團平均分信度</span><b>${fmt(rel.icck,2)}</b><span>${band(rel.icck)}（1 為完全一致）</span></div>
      <div class="kpi"><span>單一評審信度</span><b>${fmt(rel.icc1,2)}</b><span>只靠一位評審時的可靠程度</span></div>
      <div class="kpi"><span>平均分的誤差範圍</span><b>±${fmt(rel.sem*1.96,1)}</b><span>分（95%，滿分 ${mi}）</span></div>
      <div class="kpi"><span>有效評分</span><b>${rel.N}</b><span>${rel.nS} 位同學 × 平均 ${fmt(rel.k,1)} 位評審</span></div></div>
    <div class="card"><p><b>怎樣讀：</b>「評審團平均分信度」回答的是：如果換另一批同樣水平的評審，同學的排序會有多相似。${fmt(rel.icck,2)} 屬${band(rel.icck)}水平。
      「誤差範圍」表示每位同學的面試平均分大約有 ±${fmt(rel.sem*1.96,1)} 分的不確定；排名相鄰而分數相差少於此數的同學，不宜單憑分數分高下——這正是「決議模式」把分界線附近的同學列出來討論的原因。</p>
      <p class="small muted">計算方法：以加法模型（分數＝整體平均＋同學效應＋評審寬緊＋誤差）分解方差；同學之間的真實差異 SD ${fmt(rel.sdStudent,1)} 分、評審寬緊 SD ${fmt(rel.sdJudge,1)} 分、誤差 SD ${fmt(rel.sdResid,1)} 分。信度＝同學差異方差 ÷（同學差異方差＋誤差方差 ÷ 評審人數），即組內相關係數（一致性型）。上、下午評審組合不同，有缺格，數值為近似值。</p></div>`;
  html+=`<h2>各評審的寬緊</h2><div class="card"><p class="small muted">正數＝整體較寬（給分較高），負數＝較嚴。匯總表的「校正」已扣除這個差異，所以寬緊不同不影響公平。評分少於 3 位的評審暫不校正。</p>
    ${g.jstat.map(x=>`<div class="sev"><span class="nm">${esc(x.j.seat)}. ${esc(x.j.display_name)}</span><div class="track"><i class="${x.b>=0?"pos":"neg"}" style="${x.b>=0?"left:50%":"right:50%"};width:${x.adjusted?Math.abs(x.b)/maxB*48:0}%"></i></div><span class="num">${x.adjusted?(x.b>0?"+":"")+fmt(x.b,1):"—"}</span><span class="small muted">已評 ${x.n}・平均 ${fmt(x.mean,1)}・SD ${fmt(x.sd,1)}</span></div>`).join("")}</div>`;
  html+=`<h2>各評分項目的表現</h2><div class="tablewrap"><table class="grid"><tr><th>項目</th><th class="r">比重</th><th class="r">平均級別</th><th class="r">標準差</th><th>1–5 級分布</th><th class="r">給 5 級比例</th><th class="r">鑑別度</th><th>解讀</th></tr>
    ${g.items.map(it=>{const w=(R.items.find(i=>i.key===it.key)||{}).weight,mx=Math.max(1,...it.dist);
      const note=!it.n?"":it.top>0.5?"過半數給 5 級：這一項可能太容易拿高分":it.sd!==null&&it.sd<0.6?"評分集中：這一項分辨不到同學":it.disc!==null&&it.disc<0.2?"與其他項目關係弱：量度的可能是另一種特質":"正常";
      return `<tr><td><b>${esc(it.label)}</b></td><td class="r">${esc(w)}%</td><td class="r">${fmt(it.mean,2)}</td><td class="r">${fmt(it.sd,2)}</td><td><div class="hist">${it.dist.map((n,i)=>`<i title="${i+1} 級：${n}" style="height:${Math.round(n/mx*26)+2}px"></i>`).join("")}</div></td><td class="r">${it.top===null?"—":Math.round(it.top*100)+"%"}</td><td class="r">${fmt(it.disc,2)}</td><td class="small">${esc(note)}</td></tr>`;}).join("")}</table></div>
    <p class="small muted">鑑別度＝該項級別與其餘各項合計的相關係數；越高代表這一項越能分辨整體表現較強和較弱的同學。</p>`;
  html+=`<h2>公平性檢視</h2><div class="banner info">這一部分是「鏡子」，不是目標：它不建議任何組別應佔多少名額，只讓評審團看見分數在不同組別之間的分布。各組人數少（部分只有幾位），差異可以純屬偶然，請勿過度解讀。</div>
    ${groupStats(r=>sessLabel[r.s.session]+"時段","時段（上午、下午的評審組合不同；校正後兩個時段應大致相若）",["上午時段","下午時段"])}
    ${groupStats(r=>String(r.s.data.cat||"").split("／")[0],"面試範疇（多於一個範疇的同學按第一個計）")}
    ${groupStats(r=>r.s.data.grade,"年級",["小四","小五","小六"])}
    ${groupStats(r=>r.support==="無"?"無資助":r.support,"資助狀況（學校勾選）——留意：總分已包含家境分，「無資助」組在總分上先天少 15 至 25 分",["綜援","書簿費全免","書簿費半免","無資助"])}
    ${groupStats(r=>r.sex,"性別（按申請資料；部分為推斷）",["女","男"])}
    <p class="small muted">名單構成：39 位入圍面試同學中，${(()=>{const c={};g.rows.forEach(r=>{const k=String(r.s.data.cat||"").split("／")[0];c[k]=(c[k]||0)+1;});return Object.entries(c).sort((a,b)=>b[1]-a[1]).map(([k,n])=>esc(k)+" "+n+" 位").join("、");})()}。</p></div>`;
  view.innerHTML=html;
}

/* ---------- 數學建模：入選把握度、排名依據情景、評審穩健性（決策輔助） ---------- */
function modelCalc(){
  const g=A.agg,R=A.rubric,mf=IV.maxFinance(R),N=Math.max(1,+A.settings.target||25),rel=g.rel;
  const rows=g.rows.filter(r=>r.adj!==null&&r.n>0);
  if(!rel||rows.length<=N)return {ready:false,N,n:rows.length};
  const basis=A.basis==="int"||!mf?"int":"tot",fin=r=>basis==="tot"?(r.fin||0):0;
  const cur=rows.map(r=>({id:r.s.id,score:r.adj+fin(r),se:rel.sdResid/Math.sqrt(r.n)}));
  const P=IV.topProb(cur,N,4000,161616),inNow=IV.topSet(cur,N);
  // 情景一：家境分比重由 0 至現行滿分
  const ws=mf?[0,.2,.4,.6,.8,1]:[0],wsets=ws.map(w=>IV.topSet(rows.map(r=>({id:r.s.id,score:r.adj+(r.fin||0)*w})),N));
  const wDiff=wsets.map(S=>rows.filter(r=>!!S[r.s.id]!==!!wsets[wsets.length-1][r.s.id]).length/2);
  // 情景二：逐一抽走一位評審，重新校正及排名
  const loj=[];
  for(const j of g.J){const sub=g.pts.filter(p=>p.j!==j.user_id);if(sub.length===g.pts.length||sub.length<10)continue;
    const f=IV.fitAdditive(sub,3),acc={};sub.forEach(p=>{const a=acc[p.s]=acc[p.s]||{t:0,n:0};a.t+=p.v-(f.b[p.j]||0);a.n++;});
    const S=IV.topSet(rows.filter(r=>acc[r.s.id]).map(r=>({id:r.s.id,score:acc[r.s.id].t/acc[r.s.id].n+fin(r)})),N);
    loj.push({j,S,diff:rows.filter(r=>!!S[r.s.id]!==!!inNow[r.s.id]).length/2});}
  const out=rows.map(r=>{const id=r.s.id,p=P[id],wIn=wsets.filter(S=>S[id]).length,lIn=loj.filter(x=>x.S[id]).length;
    const wState=wIn===wsets.length?"in":wIn===0?"out":"mix",lState=!loj.length?"na":lIn===loj.length?"in":lIn===0?"out":"mix";
    const firstW=wState==="mix"?ws.filter((w,i)=>!!wsets[i][id]).map(w=>Math.round(w*mf)):null;
    let verdict="talk";if(p>=.95&&lState!=="mix"&&lState!=="out")verdict="in";else if(p<=.05&&lState!=="mix"&&lState!=="in")verdict="out";
    return {r,id,score:r.adj+fin(r),se:rel.sdResid/Math.sqrt(r.n),p,inNow:!!inNow[id],wState,firstW,lState,verdict};
  }).sort((x,y)=>y.score-x.score);
  out.forEach((x,i)=>x.rank=i+1);
  return {ready:true,N,basis,mf,rel,rows:out,ws:ws.map(w=>Math.round(w*mf)),wDiff,loj,maxLoj:loj.length?Math.max(...loj.map(x=>x.diff)):0,
    nIn:out.filter(x=>x.verdict==="in").length,nOut:out.filter(x=>x.verdict==="out").length,nTalk:out.filter(x=>x.verdict==="talk").length,
    wMix:out.filter(x=>x.wState==="mix")};
}
function renderModel(){
  const m=modelCalc(),mi=IV.maxInterview(A.rubric);A.model=m;
  let html=`<div class="guide" style="max-width:1180px"><h2 style="margin-top:0">數學建模：這份名單有多可靠？</h2>
    <p class="muted" style="margin-top:-4px">排名只是一個數字；這一頁用模型回答評審團真正關心的三條問題。模型只提供把握度和情景比較，<b>得獎名單由評審團決定</b>。</p>`;
  if(!m.ready){view.innerHTML=html+`<div class="banner info">評分數量未足夠建立模型（現有 ${m.n} 位同學有評分；需要多於得獎名額 ${m.N} 位，並有足夠評審完成評分）。面試進行中會自動更新。</div></div>`;return;}
  const pct=p=>p>=.995?"≥99%":p<=.005?"≤1%":Math.round(p*100)+"%";
  const vchip={in:'<span class="chip ok">把握高 · 入選</span>',out:'<span class="chip">把握高 · 不入選</span>',talk:'<span class="chip warn">建議討論</span>'};
  html+=`<div class="toolbar"><label class="small">排名依據 <select id="mBasis" class="dec">${m.mf?`<option value="tot" ${m.basis==="tot"?"selected":""}>總分（面試＋家境 ${m.mf}%）</option>`:""}<option value="int" ${m.basis==="int"?"selected":""}>只計面試分</option></select></label>
    <span class="small muted">得獎名額 ${m.N} 位（可在「評分表及設定」更改）</span></div>
  <div class="kpis">
    <div class="kpi"><span>① 把握高 · 入選</span><b style="color:var(--ok)">${m.nIn}</b><span>位：無論怎樣看都在首 ${m.N} 位</span></div>
    <div class="kpi"><span>建議討論</span><b style="color:var(--warn)">${m.nTalk}</b><span>位：分數差距小於量度誤差</span></div>
    <div class="kpi"><span>把握高 · 不入選</span><b>${m.nOut}</b><span>位</span></div>
    <div class="kpi"><span>② 家境分比重的影響</span><b>${m.mf?m.wMix.length:"—"}</b><span>${m.mf?`位同學的去留取決於家境分佔多少`:"評分表沒有家境分"}</span></div>
    <div class="kpi"><span>③ 抽走任何一位評審</span><b>${m.loj.length?m.maxLoj:"—"}</b><span>${m.loj.length?"名單最多變動的人數":"評審數目不足"}</span></div></div>
  <div class="card"><b>怎樣讀：</b>
    <ul class="dots" style="margin-top:6px">
    <li><b>① 入選把握度</b>：每位同學的平均分都有誤差（評審團平均分的誤差約 ±${fmt(1.96*m.rel.sem,1)} 分）。模型按這個誤差模擬 4,000 次「換一批同樣水平的評審再評一次」，數出每位同學有多少次排在首 ${m.N} 位。90% 以上可以放心；50% 上下代表與鄰近同學其實分不出高低，值得用商議時間。</li>
    ${m.mf?`<li><b>② 家境分比重情景</b>：把家境分的滿分由 0 分逐步調到現行的 ${m.mf} 分，看名單怎樣變。「視乎比重」的同學，其去留其實是一個政策選擇，不是面試表現的差別。</li>`:""}
    <li><b>③ 評審穩健性</b>：逐一抽走一位評審，重新校正寬緊及排名。如果某位同學的去留只取決於某一位評審，會標示出來。</li></ul></div>`;
  if(m.mf)html+=`<div class="card"><h3><span class="k gold">②</span>家境分比重情景<span class="r">與現行（滿分 ${m.mf} 分）比較，首 ${m.N} 位名單有多少位不同</span></h3>
    <div class="tablewrap"><table class="grid" id="wTable"><tr><th>家境分滿分</th>${m.ws.map(w=>`<th class="c">${w} 分${w===m.mf?"（現行）":w===0?"（只計面試）":""}</th>`).join("")}</tr>
    <tr><td>名單變動人數</td>${m.wDiff.map(d=>`<td class="c"><b>${d}</b></td>`).join("")}</tr></table></div>
    ${m.wMix.length?`<p class="small" style="margin-top:8px"><b>去留視乎比重的 ${m.wMix.length} 位：</b>${m.wMix.map(x=>`#${esc(x.id)} ${esc(x.r.s.data.name)}（${esc(x.r.support==="無"?"無資助":x.r.support||"—")}；家境分滿分為 ${x.firstW.join("、")} 分時入選）`).join("；")}</p>`:`<p class="small muted" style="margin-top:8px">在這批數據下，家境分比重不影響首 ${m.N} 位名單。</p>`}</div>`;
  html+=`<div class="card"><h3><span class="k">①</span>逐位同學的把握度<span class="r">依「${m.basis==="tot"?"總分":"面試分"}（校正）」排序；虛線以上為首 ${m.N} 位</span></h3>
    <div class="tablewrap"><table class="grid" id="mTable"><tr><th class="r">排名</th><th>同學</th><th class="r">${m.basis==="tot"?"總分":"面試分"}</th><th class="r">誤差</th><th style="width:230px">入選把握度</th>${m.mf?"<th>家境分比重</th>":""}<th>抽走一位評審</th><th>模型判斷</th></tr>
    ${m.rows.map(x=>`<tr class="click" data-detail="${esc(x.id)}" style="${x.rank===m.N?"border-bottom:2px dashed var(--gold)":""}"><td class="r"><b>${x.rank}</b></td><td><b>${esc(x.r.s.data.name)}</b> <span class="muted small">#${esc(x.id)}</span></td>
      <td class="r">${fmt(x.score,1)}</td><td class="r muted">±${fmt(1.96*x.se,1)}</td>
      <td><div class="pbar"><i style="width:${Math.round(x.p*100)}%;background:${x.p>=.95?"var(--ok)":x.p<=.05?"#c9c3b4":"#e0a94a"}"></i></div><span class="pnum">${pct(x.p)}</span></td>
      ${m.mf?`<td class="small">${x.wState==="in"?"全部情景入選":x.wState==="out"?"全部情景不入選":'<span class="chip warn">視乎比重</span>'}</td>`:""}
      <td class="small">${x.lState==="na"?"—":x.lState==="in"?"穩定入選":x.lState==="out"?"穩定不入選":'<span class="chip warn">會改變</span>'}</td><td>${vchip[x.verdict]}</td></tr>`).join("")}</table></div>
    <p class="small muted" style="margin-top:8px">方法：以加法模型（分數＝整體平均＋同學實力＋評審寬緊＋誤差）估計每位同學的校正分及其標準誤（誤差 SD ${fmt(m.rel.sdResid,1)} 分 ÷ √評審數）；把握度以蒙地卡羅模擬 4,000 次計算（固定亂數種子，結果可重現）；評審穩健性為逐一剔除一位評審後重新估計。模擬假設各同學的誤差互相獨立、近似常態，數值為近似值。「把握高」＝把握度 ≥95%（或 ≤5%）而且抽走任何一位評審結果不變。</p></div></div>`;
  view.innerHTML=html;
  $("#mBasis").onchange=e=>{A.basis=e.target.value;render();};
  view.querySelectorAll("[data-detail]").forEach(t=>t.onclick=()=>openDetail(t.dataset.detail));
}

function renderJudges(){
  const g=A.agg,st={};g.jstat.forEach(x=>st[x.j.user_id]=x);
  const open=!!A.settings.login_open,pend=A.judges.filter(j=>j.active&&j.must_change),setN=A.judges.filter(j=>j.active&&j.role!=="admin"&&!j.must_change).length,allN=A.judges.filter(j=>j.active&&j.role!=="admin").length;
  const hm=t=>{try{return new Intl.DateTimeFormat("zh-HK",{timeZone:"Asia/Hong_Kong",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(t));}catch(e){return "";}};
  view.innerHTML=`<div class="card" id="loginCard" style="border-color:${open?"var(--line)":"var(--gold)"};background:${open?"#fff":"var(--gold-bg)"}">
    <h3><span class="k ${open?"":"gold"}">登</span>評審登入<span class="r">評審在登入頁選自己的名字，首次用預設密碼登入，之後必須設定自己的密碼</span></h3>
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
      ${open?`<span class="chip ok" style="font-size:1em">已開放${A.settings.login_opened_at?"（"+esc(hm(A.settings.login_opened_at))+"）":""}</span><span>已設定自己密碼：<b>${setN}</b> / ${allN} 位${pend.length?"；尚未登入："+esc(pend.map(j=>j.display_name).join("、")):""}</span>`
            :`<span class="chip warn" style="font-size:1em">尚未開放</span><span id="openAt">到預定時間會自動開放；未開放前，預設密碼不能使用。</span><button class="btn primary" id="openLoginBtn">立即開放評審登入</button>`}
    </div>
    <div class="small muted" style="margin-top:8px">評審忘記了自己設定的密碼：在下表按該評審的「重設密碼」，對方即可再用預設密碼登入並重新設定。預設密碼只由大會口頭或在紙本告知評審，不會在網站顯示。</div></div>
  <div class="banner info">可即時更改評審的時段、是否評分及啟用狀態（例如有評審臨時全日出席，把「時段」改為全日，對方重新載入即可看到另一時段的同學）。</div>
  <div class="tablewrap"><table class="grid"><tr><th>座號</th><th>顯示名稱</th><th>帳號</th><th>密碼</th><th>時段</th><th class="c">評分</th><th class="c">啟用</th><th>角色</th><th class="r">已評</th><th class="r">平均分</th><th class="r">標準差</th><th class="r">寬緊（＋較寬）</th></tr>
  ${A.judges.map(j=>{const x=st[j.user_id]||{};return `<tr><td><input class="inline-in" type="number" style="width:64px" data-j="${j.user_id}" data-f="seat" value="${esc(j.seat)}"></td>
    <td><input class="inline-in" style="width:220px" data-j="${j.user_id}" data-f="display_name" value="${esc(j.display_name)}"></td><td class="muted">${esc(j.username)}</td>
    <td class="nowrap">${j.role==="admin"?'<span class="muted small">沿用原有</span>':(j.must_change?`<span class="chip ${open?"warn":""}">${open?"未登入（預設密碼）":"待開放"}</span>`:`<span class="chip ok">已設定${j.pw_set_at?" "+esc(hm(j.pw_set_at)):""}</span>`)+` <button class="btn sm" data-resetpw="${j.user_id}">重設密碼</button>`}</td>
    <td><select class="dec" data-j="${j.user_id}" data-f="session">${["AM","PM","ALL"].map(o=>`<option value="${o}" ${j.session===o?"selected":""}>${sessLabel[o]}</option>`).join("")}</select></td>
    <td class="c"><input type="checkbox" data-j="${j.user_id}" data-f="scoring" ${j.scoring!==false?"checked":""}></td>
    <td class="c"><input type="checkbox" data-j="${j.user_id}" data-f="active" ${j.active?"checked":""}></td><td>${j.role==="admin"?"管理員":"評審"}</td>
    <td class="r">${x.n||0}</td><td class="r">${fmt(x.mean,1)}</td><td class="r">${fmt(x.sd,1)}</td><td class="r">${x.adjusted?(x.b>0?"+":"")+fmt(x.b,1):'<span class="muted small">未校正</span>'}</td></tr>`;}).join("")}
  </table></div><p class="small muted">「寬緊」＝該評審的評分整體上比全體評審高（＋）或低（－）多少分；匯總表的「校正」欄已把這個差異扣除。評分少於 3 位的評審暫不校正。這一頁只供管理員參考，評審之間互相看不到對方的評分。</p>`;
  const ob=$("#openLoginBtn");
  if(ob){ob.onclick=async()=>{if(!confirm("立即開放評審登入？\n\n開放後，尚未設定自己密碼的評審可用預設密碼登入（登入後必須立即設定自己的密碼）。建議在評審到場前才開放。"))return;
      ob.disabled=true;try{const n=await API.req("rpc/iv_open_login",{method:"POST",body:{}});await loadAll(false);render();toast("已開放評審登入（"+n+" 個帳號套用預設密碼）");}catch(e){ob.disabled=false;toast("未能開放："+e.message);}};
    API.req("rpc/iv_login_list",{method:"POST",body:{}}).then(d=>{const el=$("#openAt");if(el&&d&&d.opens_at){el.textContent="將於 "+new Intl.DateTimeFormat("zh-HK",{timeZone:"Asia/Hong_Kong",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(d.opens_at))+" 自動開放；未開放前，預設密碼不能使用。";}
      if(d&&d.open&&!A.settings.login_open)loadAll(false).then(render);}).catch(()=>{});}
  view.querySelectorAll("[data-resetpw]").forEach(b=>b.onclick=async()=>{const j=A.judges.find(x=>x.user_id===b.dataset.resetpw);
    if(!confirm("把「"+j.display_name+"」的密碼重設為預設密碼？\n\n對方現有的密碼會失效；他／她要用預設密碼再登入，並重新設定自己的密碼。已有的評分不受影響。"))return;
    b.disabled=true;try{await API.req("rpc/iv_reset_pw",{method:"POST",body:{target:j.user_id}});await loadAll(false);render();toast("已重設「"+j.display_name+"」的密碼為預設密碼");}catch(e){b.disabled=false;toast("未能重設："+e.message);}});
}

function renderSettings(){
  const R=JSON.parse(JSON.stringify(A.rubric)),s=A.settings,hasScores=A.scores.length>0;
  view.innerHTML=`<div class="guide" style="max-width:980px">
  <h2 style="margin-top:0">評審期控制</h2>
  <div class="card">
    <div class="form-row"><div><b>鎖定評分</b><div class="small muted">鎖定後評審只可查看</div></div><div><button class="btn ${s.locked?"accent":"danger"}" id="lockBtn">${s.locked?"解鎖，容許評審修改":"鎖定評分"}</button> <span class="chip ${s.locked?"danger":"ok"}">${s.locked?"現已鎖定":"現正開放評分"}</span></div></div>
    <div class="form-row"><div><b>向評審顯示資助狀況</b><div class="small muted">基金歷屆面試評分表均列出學校勾選的資助狀況</div></div><div><label><input type="checkbox" id="showFin" ${s.show_finance?"checked":""}> 顯示「學校填報資助」及家境分（關閉後評審端完全讀不到這項資料；後台仍照常計算）</label></div></div>
    <div class="form-row"><div><b>得獎名額（目標）</b></div><div><input type="number" id="target" class="inline-in" style="width:100px" value="${esc(s.target||25)}"> <button class="btn sm" id="saveCtl">儲存</button></div></div>
  </div>
  <h2>評分表</h2>
  <div class="banner ${hasScores?"warn":"info"}">${hasScores?"已有評審開始評分。修改比重或文字會即時影響所有計分；<b>刪除項目會令該項已評的分數不再計算</b>。面試進行期間請避免更改。":"可在面試開始前按大會最終準則修改項目名稱、比重及各級說明；評審端重新載入後即時生效。"}</div>
  <div id="rubricEd"></div>
  <div class="toolbar"><button class="btn" id="addItem">＋ 新增評分項目</button><button class="btn primary" id="saveRubric">儲存評分表</button><button class="btn" id="resetRubric">回復預設（基金沿用架構）</button><span class="small muted" id="wsum"></span></div>
  </div>`;
  const ed=$("#rubricEd");
  function draw(){
    ed.innerHTML=R.items.map((it,i)=>`<div class="card" data-i="${i}"><div class="form-row"><b>項目 ${i+1}</b><div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" data-k="label" value="${esc(it.label)}" style="flex:2;min-width:180px" placeholder="項目名稱">
      <input type="text" data-k="group" value="${esc(it.group||"")}" style="flex:1;min-width:120px" placeholder="所屬大項"><input type="number" data-k="weight" value="${esc(it.weight)}" style="width:90px" title="比重（%）"><button class="btn sm danger" data-del="${i}">刪除</button></div></div>
      <div class="form-row"><span class="small muted">評分提示</span><input type="text" data-k="hint" value="${esc(it.hint||"")}"></div>
      ${[0,1,2,3,4].map(n=>`<div class="form-row"><span class="small muted">${n+1} 級說明</span><input type="text" data-a="${n}" value="${esc((it.anchors||[])[n]||"")}"></div>`).join("")}</div>`).join("")+
    `<div class="card"><div class="form-row"><b>${esc(R.finance.label)}</b><div><label><input type="checkbox" id="finOn" ${R.finance.enabled?"checked":""}> 計入總分</label>　比重 <input type="number" id="finW" class="inline-in" style="width:80px" value="${esc(R.finance.weight)}"> %
      <div class="small muted" style="margin-top:6px">按學校勾選自動計算（級別 0–5）：${Object.keys(R.finance.levels).map(k=>`${esc(k==="無"?"無資助":k)} <input type="number" min="0" max="5" class="inline-in" style="width:60px" data-fl="${esc(k)}" value="${esc(R.finance.levels[k])}">`).join("　")}</div></div></div></div>`;
    sum();
  }
  function sum(){const w=R.items.reduce((a,i)=>a+(+i.weight||0),0),f=R.finance.enabled?(+R.finance.weight||0):0;$("#wsum").textContent=`比重合計：面試 ${w}% ＋ 家境 ${f}% ＝ ${w+f}%`+(w+f===100?"":"（不是 100%，仍可儲存，總分滿分將為 "+(w+f)+"）");}
  ed.addEventListener("input",e=>{
    const card=e.target.closest("[data-i]");
    if(card){const it=R.items[+card.dataset.i];if(e.target.dataset.k){it[e.target.dataset.k]=e.target.dataset.k==="weight"?(+e.target.value||0):e.target.value;}
      if(e.target.dataset.a!==undefined){it.anchors=it.anchors||[];it.anchors[+e.target.dataset.a]=e.target.value;}}
    if(e.target.id==="finOn")R.finance.enabled=e.target.checked;
    if(e.target.id==="finW")R.finance.weight=+e.target.value||0;
    if(e.target.dataset.fl!==undefined)R.finance.levels[e.target.dataset.fl]=Math.max(0,Math.min(5,+e.target.value||0));
    sum();
  });
  ed.addEventListener("click",e=>{const d=e.target.closest("[data-del]");if(!d)return;if(R.items.length<=1){toast("最少保留一個項目");return;}
    if(!confirm("刪除這個評分項目？"+(hasScores?"\n\n已有評審評分：這一項已評的分數將不再計算。":"")))return;R.items.splice(+d.dataset.del,1);draw();});
  $("#addItem").onclick=()=>{let n=1;while(R.items.some(i=>i.key==="x"+n))n++;R.items.push({key:"x"+n,group:"其他",label:"新項目",weight:0,dim:"C",hint:"",anchors:["","","","",""]});draw();};
  $("#resetRubric").onclick=()=>{if(!confirm("回復為預設評分表？（未儲存前不會生效）"))return;const d=JSON.parse(JSON.stringify(IV.DEFAULT_RUBRIC));R.items=d.items;R.finance=d.finance;R.verdicts=d.verdicts;draw();};
  $("#saveRubric").onclick=async()=>{
    if(R.items.some(i=>!String(i.label||"").trim())){toast("項目名稱不可空白");return;}
    if(hasScores&&!confirm("已有評審開始評分，確定更改評分表？"))return;
    try{await API.patch("iv_settings","id=eq.1",{rubric:R});await loadAll(false);toast("評分表已儲存");render();}catch(e){toast("未能儲存："+e.message);}
  };
  $("#lockBtn").onclick=async()=>{
    const to=!s.locked;let ow=[];if(to){try{await loadAll(false);ow=oweCalc();}catch(e){}}
    if(!confirm(to?(ow.length?"注意：尚有 "+ow.length+" 份評分未完成 —— "+oweText(ow)+"。\n鎖定後他們不能再補回（可再解鎖）。\n\n":"")+(ow.wait&&ow.wait.length?"另有 "+ow.wait.length+" 位同學未有任何評審評分（"+ow.wait.slice(0,6).map(x=>"#"+x.id).join("、")+"）；如屬缺席請先標記缺席。\n\n":"")+"鎖定後，所有評審只可查看、不能再修改評分。確定鎖定？":"解鎖後評審可再修改評分。確定解鎖？"))return;
    try{await API.patch("iv_settings","id=eq.1",{locked:to});await loadAll(false);render();toast(to?"已鎖定":"已解鎖");}catch(e){toast("未能儲存："+e.message);}
  };
  $("#saveCtl").onclick=async()=>{try{await API.patch("iv_settings","id=eq.1",{show_finance:$("#showFin").checked,target:Math.max(1,+$("#target").value||25)});await loadAll(false);toast("已儲存");render();}catch(e){toast("未能儲存："+e.message);}};
  $("#showFin").onchange=()=>$("#saveCtl").click();
  draw();
}

async function renderAudit(){
  view.innerHTML=`<p class="muted">載入中…</p>`;
  try{
    const rows=await API.req("iv_audit?select=*&order=id.desc&limit=400");
    const jn={};A.judges.forEach(j=>jn[j.user_id]=j.display_name);const sn={};A.students.forEach(s=>sn[s.id]=s.data.name);
    const act={"iv_scores:insert":"新增評分","iv_scores:update":"修改評分","iv_scores:delete":"刪除評分","iv_committee:insert":"委員會決定","iv_committee:update":"修改委員會決定","iv_committee:delete":"刪除委員會決定","iv_settings:update":"更改設定","iv_judges:update":"更改評審設定"};
    const brief=r=>{const d=r.detail||{};if(r.action.startsWith("iv_scores")){const sc=scOf(d.student_id,d.scores);return (d.recused?"申報迴避":"面試分 "+(sc.done?fmt(sc.complete?sc.scaled:sc.score,1):"—")+"（"+sc.done+"/"+sc.total+" 項）")+(d.verdict?"；建議："+d.verdict:"");}
      if(r.action.startsWith("iv_committee"))return (d.decision||"（清除）")+(d.note?"；"+d.note:"");
      if(r.action.startsWith("iv_settings"))return "鎖定："+(d.locked?"是":"否")+"；顯示資助："+(d.show_finance?"是":"否")+"；名額："+d.target+((d.absent||[]).length?"；缺席："+d.absent.join("、"):"");
      if(r.action.startsWith("iv_judges"))return (d.display_name||"")+"；時段 "+(sessLabel[d.session]||"")+"；評分 "+(d.scoring?"是":"否")+"；啟用 "+(d.active?"是":"否");return "";};
    view.innerHTML=`<p class="small muted">最近 400 項操作（由資料庫自動記錄，不可修改）。</p><div class="tablewrap"><table class="grid"><tr><th>時間（香港）</th><th>操作者</th><th>動作</th><th>同學</th><th>內容</th></tr>
      ${rows.map(r=>`<tr><td>${esc(new Date(r.at).toLocaleString("zh-HK",{timeZone:"Asia/Hong_Kong",hour12:false}))}</td><td>${esc(jn[r.user_id]||(r.user_id?"管理員":"系統"))}</td><td>${esc(act[r.action]||r.action)}</td><td>${esc(r.student_id?r.student_id+" "+(sn[r.student_id]||""):"")}</td><td class="wrap small">${esc(brief(r))}</td></tr>`).join("")}</table></div>`;
  }catch(e){view.innerHTML=`<p class="err">未能載入操作紀錄：${esc(e.message)}</p>`;}
}

/* ---------- 同學明細 ---------- */
function openDetail(sid){
  const s=A.students.find(x=>x.id===sid);if(!s)return;const R=A.rubric,r=A.agg.rows.find(x=>x.s.id===sid),jn={};A.judges.forEach(j=>jn[j.user_id]=j);
  const anon=A.tab==="delib"&&A.hideNames!==false,nm=j=>anon?anonName(j):j.seat+". "+j.display_name;
  const list=A.scores.filter(x=>x.student_id===sid&&jn[x.user_id]&&(!anon||A.agg.J.some(j=>j.user_id===x.user_id))).sort((a,b)=>jn[a.user_id].seat-jn[b.user_id].seat);
  const bmap={};A.agg.jstat.forEach(x=>bmap[x.j.user_id]=x);
  const d=document.createElement("div");d.className="drawer";
  d.innerHTML=`<div class="panel"><button class="btn sm x" data-x>關閉</button>
    <h2>#${esc(sid)} ${esc(s.data.name)}</h2><p class="muted">${esc(s.data.school)} · ${esc(s.data.grade||"")} · ${esc(s.data.cat||"")} · ${esc(sessLabel[s.session])} ${esc(s.slot)}</p>
    <div class="kpis"><div class="kpi"><span>面試平均／校正</span><b>${fmt(r.raw,1)} ／ ${fmt(r.adj,1)}</b></div><div class="kpi"><span>家境分（${esc(r.support==="無"?"無資助":r.support||"—")}）</span><b>${r.fin===null?"—":fmt(r.fin,0)}</b></div><div class="kpi"><span>總分（校正）· 排名</span><b>${fmt(r.totAdj,1)} · ${r.rankAdj||"—"}</b></div></div>
    <p><a class="btn sm" href="interview.html#/s/${encodeURIComponent(sid)}" target="_blank" rel="noopener">開啟同學簡報 ›</a></p>
    <div class="tablewrap"><table class="grid"><tr><th>評審</th>${R.items.map(it=>`<th class="c" title="${esc(it.label)}">${esc(it.label.slice(0,4))}</th>`).join("")}<th class="r">面試分</th><th class="r">扣除寬緊</th><th>建議</th></tr>
    ${list.map(x=>{const sc=scOf(sid,x.scores),b=bmap[x.user_id];return `<tr><td>${esc(nm(jn[x.user_id]))}</td>${x.recused?`<td class="c" colspan="${R.items.length}"><span class="chip">申報迴避</span></td><td></td><td></td><td></td>`:
      R.items.map(it=>`<td class="c">${naOf(sid).indexOf(it.key)>=0?'<span class="muted small">不適用</span>':(x.scores&&x.scores[it.key])||""}</td>`).join("")+`<td class="r">${sc.usable?fmt(sc.scaled,1):sc.done?fmt(sc.score,1):""}${sc.complete?"":sc.usable?' <span class="chip warn">按比例</span>':' <span class="chip warn">未完</span>'}</td><td class="r">${sc.usable&&b?fmt(sc.scaled-b.b,1):""}</td><td>${esc(x.verdict||"")}</td>`}</tr>`;}).join("")||`<tr><td colspan="${R.items.length+4}" class="muted">暫未有評分</td></tr>`}
    </table></div>
    <h3 style="margin:16px 0 6px">評語及其他考慮因素</h3>
    ${list.filter(x=>x.comment||x.other).map(x=>`<div class="card"><b>${esc(anon?anonName(jn[x.user_id]):jn[x.user_id].display_name)}</b>${x.comment?`<div>${esc(x.comment)}</div>`:""}${x.other?`<div class="small" style="color:var(--warn)">其他考慮：${esc(x.other)}</div>`:""}</div>`).join("")||`<p class="muted">暫未有評語</p>`}
    </div>`;
  document.body.appendChild(d);d.addEventListener("click",e=>{if(e.target===d||e.target.closest("[data-x]"))d.remove();});
}

/* ---------- 匯出 ---------- */
function csv(rows){return "﻿"+rows.map(r=>r.map(c=>{c=c===null||c===undefined?"":String(c);return /[",\n]/.test(c)?'"'+c.replace(/"/g,'""')+'"':c;}).join(",")).join("\r\n");}
function download(name,text){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/csv;charset=utf-8"}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},500);}
function stamp(){const n=IV.hkNow();return n.date.replace(/-/g,"")+"_"+n.hm.replace(":","");}
function exportSummary(){
  const R=A.rubric,g=A.agg,rows=g.rows.slice().sort((a,b)=>(a.rankAdj||999)-(b.rankAdj||999));
  const out=[["排名（校正）","排名（原始）","排名（只計面試）","編號","姓名","學校","年級","面試範疇","時段","面試時間","評審數","應評審數","迴避","面試平均","面試校正","資助狀況","家境分","總分（原始）","總分（校正）","分歧（標準差）","建議入選","建議待定","建議落選","標示","委員會決定","備註"]];
  rows.forEach(r=>{const d=r.s.data,c=A.committee[r.s.id]||{};out.push([r.rankAdj,r.rankRaw,r.rankInt,r.s.id,d.name,d.school,d.grade,d.cat,sessLabel[r.s.session],r.s.slot,r.n,r.expected,r.recused,fmt(r.raw,2),fmt(r.adj,2),r.support==="無"?"無資助":r.support,r.fin===null?"":r.fin,fmt(r.totRaw,2),fmt(r.totAdj,2),fmt(r.sd,2),r.vc["入選"],r.vc["待定"],r.vc["落選"],flagsOf(r).map(f=>f[0]).join("；"),c.decision||"",c.note||""]);});
  out.push([]);out.push(["計分方法","面試分＝Σ 各項比重×級別÷5；校正＝以加法模型（分數＝整體平均＋同學效應＋評審寬緊）扣除各評審寬緊後的平均；家境分按學校勾選自動計算；排名只供參考，得獎名單由評審團決定。"]);
  out.push(["評分表",R.items.map(i=>i.label+" "+i.weight+"%").join("；")+(R.finance.enabled?"；"+R.finance.label+" "+R.finance.weight+"%":"")]);
  download("閃耀之星面試_匯總_"+stamp()+".csv",csv(out));
}
function exportDetail(){
  const R=A.rubric,jn={};A.judges.forEach(j=>jn[j.user_id]=j);const sn={};A.students.forEach(s=>sn[s.id]=s);
  const out=[["編號","姓名","時段","評審座號","評審","迴避",...R.items.map(i=>i.label+"（"+i.weight+"%）"),"面試分（滿分按比例）","已評完","整體建議","評語","其他考慮因素","最後更新（香港時間）"]];
  A.scores.slice().sort((a,b)=>(sn[a.student_id]?sn[a.student_id].ord:0)-(sn[b.student_id]?sn[b.student_id].ord:0)||((jn[a.user_id]||{}).seat||0)-((jn[b.user_id]||{}).seat||0)).forEach(x=>{
    const s=sn[x.student_id],j=jn[x.user_id];if(!s||!j)return;const sc=scOf(s.id,x.scores);
    out.push([s.id,s.data.name,sessLabel[s.session],j.seat,j.display_name,x.recused?"是":"",...R.items.map(i=>naOf(s.id).indexOf(i.key)>=0?"不適用":(x.scores&&x.scores[i.key])||""),sc.usable?fmt(sc.scaled,2):"",sc.complete?"是":sc.usable?"按比例推算":"否",x.verdict||"",x.comment||"",x.other||"",new Date(x.updated_at).toLocaleString("zh-HK",{timeZone:"Asia/Hong_Kong",hour12:false})]);});
  download("閃耀之星面試_評分明細_"+stamp()+".csv",csv(out));
}

/* ---------- 事件 ---------- */
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-tab]");if(t){A.tab=t.dataset.tab;render();window.scrollTo(0,0);return;}
  const so=e.target.closest("[data-sort]");if(so){const k=so.dataset.sort;if(A.sort.k===k)A.sort.dir*=-1;else A.sort={k,dir:(k==="name"||k==="id"||k==="ord"||k==="rankAdj"||k==="rankRaw"||k==="rankInt"||k==="dec")?1:-1};render();return;}
  const dt=e.target.closest("[data-detail]");if(dt&&!e.target.closest("select,input")){openDetail(dt.dataset.detail);return;}
});
document.addEventListener("change",async e=>{
  const el=e.target;
  if(el.dataset.dec!==undefined){if(await saveCommittee(el.dataset.dec,{decision:el.value||null})){const tr=el.closest("tr");tr.className=el.value==="得獎"?"sel":el.value==="後備"?"alt":"";
    const n=Object.values(A.committee).filter(c=>c.decision==="得獎").length;const k=document.querySelector(".kpi b");if(k&&A.tab==="summary")k.innerHTML=`${n}<small class="muted" style="font-size:.5em"> / 目標 ${A.settings.target||25}</small>`;}return;}
  if(el.dataset.note!==undefined){await saveCommittee(el.dataset.note,{note:el.value});return;}
  if(el.dataset.j){const f=el.dataset.f,v=el.type==="checkbox"?el.checked:f==="seat"?(+el.value||0):el.value;
    if(f==="display_name"&&!String(v).trim()){toast("名稱不可空白");return;}
    try{await API.patch("iv_judges","user_id=eq."+el.dataset.j,{[f]:v});await loadAll(false);toast("已儲存");if(A.tab==="judges"&&f!=="display_name"&&f!=="seat")render();}catch(err){toast("未能儲存："+err.message);}return;}
});
document.addEventListener("focusin",e=>{if(e.target.matches("input,select,textarea"))A.editing=true;});
document.addEventListener("focusout",()=>{A.editing=false;});
$("#outBtn").addEventListener("click",()=>{API.logout();location.reload();});
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();const b=$("#loginBtn"),er=$("#loginErr");er.textContent="";b.disabled=true;
  try{await API.login($("#u").value,$("#p").value);$("#p").value="";await start();}
  catch(err){er.textContent=/invalid|credentials/i.test(String(err.message))?"帳號或密碼不正確":"未能登入："+err.message;show("login");}
  finally{b.disabled=false;}
});
async function start(){
  show("loading");A.uid=API.session().user.id;
  if(!(await loadAll(true)))return;
  show("app");render();
  IV.syncClock(API).then(()=>{if(A.tab==="progress")render();});
  if(!A.clockTimer)A.clockTimer=setInterval(()=>IV.syncClock(API),15*60000);
  if(!A.timer)A.timer=setInterval(async()=>{if(document.hidden||A.editing||document.querySelector(".drawer"))return;if(!A.settings.login_open){try{await API.req("rpc/iv_login_list",{method:"POST",body:{}});}catch(e){}} // 到了預定時間即自動開放評審登入
    if(A.tab==="progress"||A.tab==="summary"||A.tab==="quality"||A.tab==="model"||(A.tab==="judges"&&!A.settings.login_open)){const y=window.scrollY;if(await loadAll(false)){render();window.scrollTo(0,y);}}},20000);
}
window.IV_ADMIN_STATE=()=>A;
if(!API||!API.configured()){show("loading");$("#loadingMsg").textContent="尚未設定伺服器（config.js）";}
else if(API.session())start().catch(()=>{API.logout();show("login");});
else show("login");
})();
