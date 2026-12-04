/* 閃耀之星第十六屆 · 面試評審平台 · 共用設定及計分（評審端與後台共用，確保兩邊算法一致）
   不含任何學生資料。評分表可在後台「評分表設定」即時修改；此處只是預設值。 */
(function(){
"use strict";
const EVENT={date:"2026-12-05",title:"第十六屆（2026–2027）「閃耀之星」才華拓展獎學金 · 面試評審",venue:"中華基督教會協和小學（長沙灣）"};

/* 預設評分表：沿用基金歷屆「入圍面試評分表」的架構及比重
   潛能和表述 45%（四個細項）＋ 推薦人評語 30% ＋ 經濟、家境和需要 25%（按學校勾選自動計算）。
   每項 1–5 級，附行為描述（錨點），讓不同評審用同一把尺。 */
const DEFAULT_RUBRIC={
  version:1,
  items:[
    {key:"p1",group:"潛能和表述",label:"潛能、表現、成績",weight:15,dim:"P",
     hint:"同學能否具體說明自己在提名範疇做過甚麼、怎樣進步。看證據與理解，不看口才。",
     anchors:["未能說明與提名範疇相關的表現","以參與為主；說不清自己的角色或進步","表現穩定、投入；但對自己才華的說明較表面","成就具體可信；能說出自己做了甚麼、怎樣進步","高水平成就，並能清楚說明過程與自己的角色；理解或技藝超越同齡，進步軌跡持續"]},
    {key:"p2",group:"潛能和表述",label:"願景",weight:10,dim:"V",
     hint:"對自己才華的將來有沒有想法：目標是否具體、與才華是否一致、有沒有下一步。",
     anchors:["未能說出想法","只泛述「努力讀書」「報答父母」，與才華無關","有方向但籠統（例如「做運動員」「做醫生」），沒有步驟","目標具體，且與才華一致；尚欠步驟，或未想到對家庭／社會的承擔","目標具體（領域＋階段）、與才華一致、知道下一步，並想到對家庭或社會的承擔"]},
    {key:"p3",group:"潛能和表述",label:"處理逆境的表現",weight:10,dim:"A",
     hint:"只看面對困難時的行動與反思，不看困難本身有多嚴重。",
     anchors:["未能舉出例子","只描述困難，沒有應對","有困難，也有一般性的應對（「堅持」「努力」）","有具體困難與具體行動；反思較薄","具體困難＋自己的應對行動＋反思或改變，三者俱備"]},
    {key:"p4",group:"潛能和表述",label:"發展有關範疇的需要",weight:10,dim:"N",
     hint:"獎學金對這位同學的才華發展有多關鍵：用途是否具體、是否對準才華、現時資源限制是甚麼。",
     anchors:["未能說明需要或用途","用途與才華發展關係不大","用途籠統（「買器材」「報課程」）","用途具體，且與才華發展直接相關；未說明現時的限制","用途具體（項目＋原因）、對準才華發展，並說明現時資源限制如何阻礙發展"]},
    {key:"r1",group:"推薦人評語",label:"就讀學校的推薦評語",weight:30,dim:"R",
     hint:"看推薦人有沒有親身觀察的具體事例；面試所見與評語是否一致。套語不加分。",
     anchors:["空白或欠推薦評語","以套語為主（「品學兼優」「積極參與」），沒有具體內容","有評價，但事例籠統","有一個親身觀察的具體事例＋評價；與面試所見大致相符","至少兩個親身觀察的具體事例＋對潛能的判斷＋說明學生需要；與面試所見一致"]}
  ],
  finance:{enabled:true,weight:25,label:"經濟、家境和需要",
           note:"按學校在申請表勾選的資助狀況自動計算，評審毋須評分（沿用初選與評審委員會確認的做法）。",
           levels:{"綜援":5,"書簿費全免":4,"書簿費半免":3,"無":0}},
  verdicts:["入選","待定","落選"]
};

const DIM_LABEL={P:"潛能、表現、成績",V:"願景",A:"處理逆境",N:"發展需要",C:"品格與其他考慮"};

function rubricOf(settings){
  const r=settings&&settings.rubric;
  if(r&&Array.isArray(r.items)&&r.items.length)return r;
  return DEFAULT_RUBRIC;
}
function maxInterview(rubric){return rubric.items.reduce((a,it)=>a+(+it.weight||0),0);}
function maxFinance(rubric){return rubric.finance&&rubric.finance.enabled?(+rubric.finance.weight||0):0;}
/* 一位評審對一位同學的面試分：Σ 比重 × 級別 ÷ 5。
   na＝對這位同學不適用的項目（例如申請檔案沒有推薦評語）：不用評、不計入完成度。
   scaled＝按已評項目的比重推算至滿分（五項全評時與 score 相同）；
   usable＝可計入匯總：已評完所有適用項目，或漏評但已評項目的比重達滿分的一半。 */
function interviewScore(scores,rubric,na){
  na=na||[];let sum=0,done=0,total=0,wDone=0;
  for(const it of rubric.items){
    if(na.indexOf(it.key)>=0)continue;total++;
    const v=scores?scores[it.key]:null,w=+it.weight||0;
    if(v>=1&&v<=5){sum+=w*v/5;done++;wDone+=w;}
  }
  const max=maxInterview(rubric),complete=total>0&&done===total;
  const scaled=wDone>0?Math.round(sum/wDone*max*100)/100:null;
  return {score:Math.round(sum*100)/100,scaled,done,total,complete,prorated:wDone>0&&wDone<max-1e-9,usable:done>0&&(complete||wDone>=max*0.5)};
}
function financeLevel(support,rubric){
  const f=rubric.finance;if(!f||!f.enabled)return null;
  const lv=f.levels?f.levels[support]:undefined;
  return (lv===undefined||lv===null)?null:+lv;
}
function financePoints(support,rubric){
  const lv=financeLevel(support,rubric);
  if(lv===null)return null;
  return Math.round(maxFinance(rubric)*lv/5*100)/100;
}
/* 寬緊校正：加法模型  分數 = 整體平均 + 同學效應 a + 評審寬緊 b  的最小平方估計（交替求平均至收斂）。
   pts=[{j:評審,s:同學,v:分數}]；評分少於 minN 位的評審不作校正（b=0）；b 以「有校正的評審」平均為 0 作基準。 */
function fitAdditive(pts,minN){
  minN=minN||3;const nJ={},a={},b={};
  pts.forEach(p=>{nJ[p.j]=(nJ[p.j]||0)+1;b[p.j]=0;a[p.s]=0;});
  const mu=pts.length?pts.reduce((x,p)=>x+p.v,0)/pts.length:0;
  for(let it=0;it<200;it++){
    const sa={},ca={};pts.forEach(p=>{sa[p.s]=(sa[p.s]||0)+(p.v-mu-b[p.j]);ca[p.s]=(ca[p.s]||0)+1;});
    for(const s in sa)a[s]=sa[s]/ca[s];
    const sb={},cb={};pts.forEach(p=>{sb[p.j]=(sb[p.j]||0)+(p.v-mu-a[p.s]);cb[p.j]=(cb[p.j]||0)+1;});
    const adj=[];let delta=0;
    for(const j in b){if(nJ[j]>=minN){const nb=sb[j]/cb[j];delta=Math.max(delta,Math.abs(nb-b[j]));b[j]=nb;adj.push(j);}else b[j]=0;}
    if(adj.length){const mb=adj.reduce((x,j)=>x+b[j],0)/adj.length;adj.forEach(j=>b[j]-=mb);}
    if(it>5&&delta<1e-9)break;
  }
  const sa={},ca={};pts.forEach(p=>{sa[p.s]=(sa[p.s]||0)+(p.v-b[p.j]);ca[p.s]=(ca[p.s]||0)+1;});
  const adjMean={};for(const s in sa)adjMean[s]=sa[s]/ca[s];
  return {mu,a,b,nJ,adjMean};
}
/* 評審團信度（由加法模型的方差分量估計；有缺格時為近似值）：
   σe²＝殘差方差；σs²＝同學之間的真實差異（已扣除誤差）；
   單一評審信度＝σs²÷(σs²+σe²)；評審團平均分信度＝σs²÷(σs²+σe²÷k)，k＝每位同學平均獲多少位評審評分；
   SEM＝評審團平均分的標準誤＝√(σe²÷k)。 */
function reliability(pts,fit){
  const S={},J={};pts.forEach(p=>{S[p.s]=(S[p.s]||0)+1;J[p.j]=1;});
  const nS=Object.keys(S).length,nJ=Object.keys(J).length,N=pts.length,df=N-nS-nJ+1;
  if(nS<3||nJ<2||df<5)return null;
  let sse=0;pts.forEach(p=>{const r=p.v-fit.mu-(fit.a[p.s]||0)-(fit.b[p.j]||0);sse+=r*r;});
  const ve=sse/df,as=Object.keys(S).map(s=>fit.a[s]||0),ma=as.reduce((x,y)=>x+y,0)/nS;
  const va=as.reduce((x,y)=>x+(y-ma)*(y-ma),0)/(nS-1);
  const invk=Object.values(S).reduce((x,k)=>x+1/k,0)/nS,k=1/invk;
  const vs=Math.max(0,va-ve*invk);
  const bs=Object.keys(J).map(j=>fit.b[j]||0),mb=bs.reduce((x,y)=>x+y,0)/nJ,vb=nJ>1?bs.reduce((x,y)=>x+(y-mb)*(y-mb),0)/(nJ-1):0;
  return {icc1:vs+ve>0?vs/(vs+ve):null,icck:vs+ve/k>0?vs/(vs+ve/k):null,sem:Math.sqrt(ve/k),sdResid:Math.sqrt(ve),sdStudent:Math.sqrt(vs),sdJudge:Math.sqrt(vb),k,nS,nJ,N};
}
function pearson(x,y){const n=x.length;if(n<3)return null;const mx=x.reduce((a,b)=>a+b,0)/n,my=y.reduce((a,b)=>a+b,0)/n;let sxy=0,sxx=0,syy=0;
  for(let i=0;i<n;i++){sxy+=(x[i]-mx)*(y[i]-my);sxx+=(x[i]-mx)*(x[i]-mx);syy+=(y[i]-my)*(y[i]-my);}return sxx>0&&syy>0?sxy/Math.sqrt(sxx*syy):null;}
/* 各評分項目的表現：平均級別、標準差、給 5 級的比例、鑑別度（該項與其餘各項合計的相關） */
function itemStats(rows,rubric){ // rows＝已評完的 scores 物件陣列
  return rubric.items.map(it=>{
    const v=rows.map(r=>r[it.key]),rest=rows.map(r=>rubric.items.reduce((a,o)=>a+(o.key===it.key?0:r[o.key]),0)),n=v.length;
    const m=n?v.reduce((a,b)=>a+b,0)/n:null,sd=n>1?Math.sqrt(v.reduce((a,b)=>a+(b-m)*(b-m),0)/(n-1)):null;
    const dist=[1,2,3,4,5].map(l=>v.filter(x=>x===l).length);
    return {key:it.key,label:it.label,n,mean:m,sd,dist,top:n?dist[4]/n:null,disc:rubric.items.length>1?pearson(v,rest):null};
  });
}
/* 全自動計時（毋須任何人操作）：只按真實時間與面試時間表比較。
   clockState＝按時間表現在輪到誰／下一位是誰；pace＝某位同學相對時間表是準時、快了還是慢了。 */
function clockState(students){
  const c=hkNow();if(c.date!==EVENT.date||!students||!students.length)return {onDay:false,clock:c};
  let cur=null,next=null,prev=null;
  for(const s of students){const t=slotSec(s.slot);if(c.sec>=t[0]&&c.sec<t[1])cur=s;else if(c.sec<t[0]){if(!next)next=s;}else prev=s;}
  const o={onDay:true,clock:c,cur,next,prev};
  if(cur){const t=slotSec(cur.slot);o.remain=(t[1]-c.sec)*1000;o.elapsed=(c.sec-t[0])*1000;o.dur=(t[1]-t[0])*1000;}
  if(next)o.untilNext=(slotSec(next.slot)[0]-c.sec)*1000;
  return o;
}
function pace(student,clock){
  if(!student||!clock)return null;const t=slotSec(student.slot);
  if(clock.sec<t[0])return {state:"early",min:Math.ceil((t[0]-clock.sec)/60)};
  if(clock.sec>=t[1])return {state:"late",min:Math.floor((clock.sec-t[1])/60)};
  return {state:"on",remain:(t[1]-clock.sec)*1000,elapsed:(clock.sec-t[0])*1000,dur:(t[1]-t[0])*1000};
}
function mmss(ms){const neg=ms<0,t=Math.floor(Math.abs(ms)/1000);return (neg?"+":"")+Math.floor(t/60)+":"+String(t%60).padStart(2,"0");}
function fmt(n,d){if(n===null||n===undefined||isNaN(n))return "—";return (+n).toFixed(d===undefined?1:d);}
function esc(s){return String(s===null||s===undefined?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
/* 香港時間（不受裝置時區影響）。nowOffset 只供離線預覽及測試模擬時間，正式使用時為 0。 */
let nowOffset=0;try{nowOffset=+sessionStorage.getItem("iv_now_offset")||0;}catch(e){}
/* 裝置時鐘校正：以伺服器時間為準。相差少於 10 秒不理會；讀不到伺服器時間則沿用裝置時鐘。 */
let skew=0;
function nowMs(){return Date.now()+nowOffset+skew;}
function setSkew(ms){skew=(isFinite(ms)&&Math.abs(ms)>=10000&&Math.abs(ms)<86400000*2)?Math.round(ms):0;return skew;}
async function syncClock(api){
  try{const t0=Date.now(),r=await api.req("rpc/iv_now",{method:"POST",body:{}}),t1=Date.now(),sv=Date.parse(typeof r==="string"?r.replace(/(\.\d{3})\d+/,"$1"):"");
    if(sv&&t1-t0<5000)return setSkew(sv-(t0+t1)/2);}catch(e){}
  return skew;
}
function setNowOffset(ms){nowOffset=+ms||0;try{if(nowOffset)sessionStorage.setItem("iv_now_offset",String(nowOffset));else sessionStorage.removeItem("iv_now_offset");}catch(e){}}
function hkNow(){
  const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Hong_Kong",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).formatToParts(new Date(nowMs()));
  const g=k=>p.find(x=>x.type===k).value;
  let h=g("hour");if(h==="24")h="00";
  return {date:`${g("year")}-${g("month")}-${g("day")}`,hm:`${h}:${g("minute")}`,sec:(+h)*3600+(+g("minute"))*60+(+g("second"))};
}
function hmSec(hm){const a=String(hm).split(":");return (+a[0])*3600+(+a[1])*60;}
function slotSec(slot){const a=String(slot).split("-");return [hmSec(a[0]),hmSec(a[1])];}
function slotState(slot){ // slot "09:00-09:10" → past / now / next
  const n=hkNow();if(n.date!==EVENT.date)return "";
  const t=slotSec(slot);
  if(n.sec<t[0])return "next";if(n.sec>=t[1])return "past";return "now";
}
/* ---------- 數學建模：把握度與情景分析（決策輔助；不替評審團作決定） ---------- */
function rng32(seed){let a=seed>>>0;return function(){a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
function topSet(items,N){ // items:[{id,score}] → 首 N 位的 id（同分按 id 排，結果固定）
  const o=items.filter(x=>x.score!==null&&isFinite(x.score)).slice().sort((x,y)=>y.score-x.score||String(x.id).localeCompare(String(y.id)));
  const s={};o.slice(0,N).forEach(x=>s[x.id]=1);return s;
}
/* 入選把握度：每位同學的分數都有量度誤差（se）。按誤差大小重覆模擬 M 次「如果換一批同樣水平的評審」，
   統計每位同學有多少次排在首 N 位。固定亂數種子，所以同一批數據每次算出來的結果相同。 */
function topProb(items,N,M,seed){
  const it=items.filter(x=>x.score!==null&&isFinite(x.score)),n=it.length,cnt=new Array(n).fill(0),rnd=rng32(seed||161616),v=new Array(n),idx=new Array(n);
  M=M||4000;
  for(let m=0;m<M;m++){
    for(let i=0;i<n;i++){let u1=rnd(),u2=rnd();if(u1<1e-12)u1=1e-12;v[i]=it[i].score+(it[i].se||0)*Math.sqrt(-2*Math.log(u1))*Math.cos(2*Math.PI*u2);idx[i]=i;}
    idx.sort((x,y)=>v[y]-v[x]);for(let k=0;k<Math.min(N,n);k++)cnt[idx[k]]++;
  }
  const out={};it.forEach((x,i)=>out[x.id]=cnt[i]/M);return out;
}
window.IV={topSet,topProb,rng32,syncClock,setSkew,skew:()=>skew,fitAdditive,reliability,itemStats,pearson,clockState,pace,slotSec,nowMs,setNowOffset,mmss,EVENT,DEFAULT_RUBRIC,DIM_LABEL,rubricOf,maxInterview,maxFinance,interviewScore,financeLevel,financePoints,fmt,esc,hkNow,slotState};
})();
