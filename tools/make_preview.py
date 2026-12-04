# -*- coding: utf-8 -*-
"""make_preview.py — 產生「離線預覽版」（雙擊即可在瀏覽器打開試用；不連接任何伺服器）

用途：上線前給 Scarlett 驗收介面、內容及流程；亦可用作向評審示範。
資料全部內嵌在檔案內（含學生個資），評分只存在這部電腦的瀏覽器——所以輸出只放「工作檔_個資」，不可外傳、不可上傳。

用法（在 輸出/ 下執行）：
  python3 -I 面試平台_v1/tools/make_preview.py 面試平台_v1/上傳到GitHub 工作檔_個資/面試/iv_data_v1.json 工作檔_個資/面試/roster_v1.json 工作檔_個資/面試/預覽
"""
import sys, os, json, re

STUB = r"""
/* 預覽版專用：在瀏覽器內模擬伺服器（登入、讀寫、時段及權限限制），資料只存在本機瀏覽器 */
(function(){
const DB=window.__PV__,LS="iv_preview_state_v3",SK="iv_preview_sess";
let st;try{st=JSON.parse(localStorage.getItem(LS)||"null");}catch(e){}
if(!st)st={scores:[],committee:[],settings:{id:1,locked:false,show_finance:true,rubric:{},target:25,absent:[]},judges:DB.judges,audit:[],ack:[]};
st.ack=st.ack||[];st.settings.absent=st.settings.absent||[];
function save(){try{localStorage.setItem(LS,JSON.stringify(st));}catch(e){}}
let sess=null;try{sess=JSON.parse(sessionStorage.getItem(SK)||"null");}catch(e){}
const me=()=>sess?st.judges.find(j=>j.user_id===sess.user.id):null;
const isAdmin=()=>{const m=me();return !!(m&&m.active&&m.role==="admin");};
const canSee=s=>{const m=me();return isAdmin()||(m&&m.active&&(m.session==="ALL"||m.session===s.session));};
function err(msg,status,code){const e=new Error(msg);e.status=status;e.code=code;return e;}
function rowsOf(t){
  if(!sess)throw err("未登入",401);
  if(t==="iv_judges")return isAdmin()?st.judges:st.judges.filter(j=>j.user_id===sess.user.id);
  if(t==="iv_students")return DB.students.filter(canSee);
  if(t==="iv_private")return (isAdmin()||st.settings.show_finance)?DB.private.filter(p=>canSee(DB.students.find(s=>s.id===p.id))):[];
  if(t==="iv_scores")return isAdmin()?st.scores:st.scores.filter(r=>r.user_id===sess.user.id);
  if(t==="iv_settings")return [st.settings];
  if(t==="iv_committee")return isAdmin()?st.committee:[];
  if(t==="iv_audit")return isAdmin()?st.audit.slice().reverse():[];
  if(t==="iv_ack")return isAdmin()?st.ack:st.ack.filter(a=>a.user_id===sess.user.id);
  return [];
}
function log(action,sid,detail){st.audit.push({id:st.audit.length+1,user_id:sess.user.id,action,student_id:sid||null,detail:JSON.parse(JSON.stringify(detail)),at:new Date().toISOString()});if(st.audit.length>600)st.audit.shift();}
async function req(path,opt){
  opt=opt||{};const method=opt.method||"GET",i=path.indexOf("?"),t=i<0?path:path.slice(0,i),q=new URLSearchParams(i<0?"":path.slice(i+1));
  await new Promise(r=>setTimeout(r,60));
  if(method==="GET"){
    let rows=rowsOf(t).slice();
    for(const [k,v] of q){if(["select","order","limit","on_conflict"].includes(k))continue;const m=/^eq\.(.*)$/.exec(v);if(m)rows=rows.filter(r=>String(r[k])===m[1]);}
    const o=q.get("order");if(o){const [c,d]=o.split(".");rows.sort((a,b)=>(a[c]>b[c]?1:a[c]<b[c]?-1:0)*(d==="desc"?-1:1));}
    const l=q.get("limit");if(l)rows=rows.slice(0,+l);
    return JSON.parse(JSON.stringify(rows));
  }
  if(method==="POST"&&t==="iv_scores"){
    const m=me();if(!m||!m.active)throw err("沒有權限",403,"42501");if(st.settings.locked)throw err("已鎖定",403,"42501");
    for(const r of opt.body){if(r.user_id!==sess.user.id)throw err("沒有權限",403,"42501");
      const s=DB.students.find(x=>x.id===r.student_id);if(!s||!canSee(s))throw err("沒有權限",403,"42501");
      for(const k in r.scores)if(![1,2,3,4,5].includes(r.scores[k]))throw err("評分必須是 1 至 5 的整數",400);
      const row=Object.assign({},r,{updated_at:new Date().toISOString()}),ix=st.scores.findIndex(x=>x.user_id===r.user_id&&x.student_id===r.student_id);
      if(ix>=0)st.scores[ix]=row;else st.scores.push(row);log("iv_scores:"+(ix>=0?"update":"insert"),r.student_id,row);}
    save();return null;
  }
  if(method==="POST"&&t==="iv_committee"){
    if(!isAdmin())throw err("沒有權限",403,"42501");
    for(const r of opt.body){const ix=st.committee.findIndex(x=>x.student_id===r.student_id);if(ix>=0)st.committee[ix]=r;else st.committee.push(r);log("iv_committee:"+(ix>=0?"update":"insert"),r.student_id,r);}
    save();return null;
  }
  if(method==="POST"&&t==="iv_ack"){for(const r of opt.body){if(r.user_id===sess.user.id&&!st.ack.some(a=>a.user_id===r.user_id))st.ack.push({user_id:r.user_id,version:r.version||"v1",at:new Date().toISOString()});}save();return null;}
  if(method==="PATCH"&&t==="iv_settings"){if(!isAdmin())return null;Object.assign(st.settings,opt.body);log("iv_settings:update",null,st.settings);save();return null;}
  if(method==="PATCH"&&t==="iv_judges"){if(!isAdmin())return null;const m=/^eq\.(.*)$/.exec(q.get("user_id")||"");const j=st.judges.find(x=>x.user_id===(m&&m[1]));if(j){delete opt.body.role;delete opt.body.username;Object.assign(j,opt.body);log("iv_judges:update",null,j);save();}return null;}
  return null;
}
window.GEF_CONFIG={SUPABASE_URL:"preview",SUPABASE_ANON_KEY:"preview",EMAIL_DOMAIN:"preview"};
window.GEF_API={
  login:async(u)=>{const j=st.judges.find(x=>x.username.toLowerCase()===String(u||"").trim().toLowerCase());if(!j)throw new Error("Invalid login credentials");sess={user:{id:j.user_id,email:j.username}};sessionStorage.setItem(SK,JSON.stringify(sess));return sess;},
  logout:()=>{sess=null;sessionStorage.removeItem(SK);},refresh:async()=>sess,req,
  selectAll:(t,qs)=>req(t+"?"+(qs||"select=*")),
  upsert:(t,rows)=>req(t,{method:"POST",body:rows}),
  patch:(t,f,b)=>req(t+"?"+f,{method:"PATCH",body:b}),
  del:async()=>null,session:()=>sess,configured:()=>true
};
/* 預覽工具列 */
window.addEventListener("DOMContentLoaded",()=>{
  const bar=document.createElement("div");
  bar.style.cssText="position:fixed;left:0;right:0;top:0;z-index:999;background:#7a5613;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:5px 10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap";
  bar.innerHTML='<span>離線預覽版：資料只在這部電腦，並非正式平台</span><select id="pvWho" style="font:inherit;color:#16233f;border-radius:6px;padding:2px 4px"><option value="">切換帳號…</option>'+st.judges.map(j=>'<option value="'+j.username+'">'+j.seat+'. '+j.display_name+'（'+({AM:"上午",PM:"下午",ALL:"全日"})[j.session]+(j.role==="admin"?"・管理員":"")+'）</option>').join("")+'</select>'
    +'<label style="display:flex;gap:4px;align-items:center">模擬時間 <input type="time" id="pvTime" style="font:inherit;color:#16233f;border-radius:6px;border:0;padding:1px 4px"></label><button id="pvReal" style="font:inherit;color:#16233f;background:#fff;border:0;border-radius:6px;padding:3px 8px;cursor:pointer">回到真實時間</button>'
    +'<button id="pvDemo" style="font:inherit;color:#16233f;background:#fff;border:0;border-radius:6px;padding:3px 8px;cursor:pointer">產生示範評分</button><button id="pvClear" style="font:inherit;color:#16233f;background:#fff;border:0;border-radius:6px;padding:3px 8px;cursor:pointer">清除預覽紀錄</button>';
  document.body.appendChild(bar);document.body.style.paddingTop=bar.offsetHeight+"px";
  document.querySelectorAll(".top").forEach(t=>t.style.top=bar.offsetHeight+"px");
  const lb=document.getElementById("liveBar");if(lb)lb.style.top=(bar.offsetHeight+57)+"px";
  const hint=document.querySelector("#loginForm .sub");if(hint)hint.innerHTML+='<br><b style="color:#a35f0b">預覽版：帳號輸入 judge01 至 judge09、judge11 或 scarlett（管理員），密碼隨意；或用頂部選單切換。</b>';
  /* 模擬時間：把系統時鐘調到面試日（2026-12-05）的指定時間，之後照常流動；只影響這個預覽分頁 */
  bar.querySelector("#pvTime").onchange=e=>{if(!e.target.value)return;window.IV.setNowOffset(Date.parse(window.IV.EVENT.date+"T"+e.target.value+":00+08:00")-Date.now());location.reload();};
  bar.querySelector("#pvReal").onclick=()=>{window.IV.setNowOffset(0);location.reload();};
  try{if(+sessionStorage.getItem("iv_now_offset"))bar.querySelector("#pvTime").value=window.IV.hkNow().hm;}catch(e){}
  bar.querySelector("#pvWho").onchange=async e=>{if(!e.target.value)return;await window.GEF_API.login(e.target.value);location.hash="";location.reload();};
  bar.querySelector("#pvClear").onclick=()=>{if(!confirm("清除這部電腦上的全部預覽評分及設定？"))return;localStorage.removeItem(LS);Object.keys(localStorage).filter(k=>k.startsWith("iv_pending_")).forEach(k=>localStorage.removeItem(k));sessionStorage.clear();location.hash="";location.reload();};
  bar.querySelector("#pvDemo").onclick=()=>{
    if(!confirm("為全部評審隨機產生示範評分（只作示範，與同學真實表現無關）？\n已有的預覽評分會保留。"))return;
    const keys=(window.IV.rubricOf(st.settings).items||[]).map(i=>i.key);let seed=20261205;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
    const base={};DB.students.forEach(s=>base[s.id]=2.4+rnd()*1.9);
    st.judges.forEach(j=>{if(j.scoring===false||!j.active)return;const bias=(rnd()-0.5)*1.1;
      DB.students.forEach(s=>{if(!(j.session==="ALL"||j.session===s.session))return;if(st.scores.some(x=>x.user_id===j.user_id&&x.student_id===s.id))return;
        const sc={};keys.forEach(k=>sc[k]=Math.max(1,Math.min(5,Math.round(base[s.id]+bias+(rnd()-0.5)*1.6))));const avg=keys.reduce((a,k)=>a+sc[k],0)/keys.length;
        st.scores.push({user_id:j.user_id,student_id:s.id,scores:sc,verdict:avg>=3.6?"入選":avg>=2.8?"待定":"落選",comment:"（示範評分）",other:"",recused:false,asked:[],updated_at:new Date().toISOString()});});});
    save();alert("已產生示範評分。");location.reload();
  };
});
})();
"""

def inline(site, name, db_json):
    html = open(os.path.join(site, name), encoding="utf-8").read()
    css = open(os.path.join(site, "interview.css"), encoding="utf-8").read()
    html = re.sub(r'<link rel="stylesheet"[^>]*>', lambda m: "<style>" + css + "</style>", html)
    def js(m):
        src = m.group(1).split("?")[0]
        if src == "config.js": return "<script>window.__PV__=" + db_json + ";</script>"
        if src == "api.js": return "<script>" + STUB + "</script>"
        return "<script>" + open(os.path.join(site, src), encoding="utf-8").read().replace("</script>", "<\\/script>") + "</script>"
    html = re.sub(r'<script src="([^"]+)"></script>', js, html)
    html = html.replace('href="interview-admin.html"', 'href="預覽_後台.html"').replace('href="interview.html"', 'href="預覽_評審端.html"')
    html = html.replace("interview.html#/s/", "預覽_評審端.html#/s/")
    return html

if __name__ == "__main__":
    if len(sys.argv) != 5: print(__doc__); sys.exit(1)
    site, data_path, roster_path, out = sys.argv[1:]
    D = json.load(open(data_path, encoding="utf-8")); R = json.load(open(roster_path, encoding="utf-8"))["judges"]
    judges = [{"user_id": "pv-%02d" % j["seat"], "username": j["username"], "display_name": j["display_name"], "seat": j["seat"], "session": j["session"],
               "role": j.get("role", "judge"), "scoring": j.get("scoring", True), "active": True} for j in sorted(R, key=lambda x: x["seat"])]
    db = json.dumps({"judges": judges, "students": D["students"], "private": D["private"]}, ensure_ascii=False).replace("</", "<\\/")
    os.makedirs(out, exist_ok=True)
    for src, dst in (("interview.html", "預覽_評審端.html"), ("interview-admin.html", "預覽_後台.html")):
        open(os.path.join(out, dst), "w", encoding="utf-8").write(inline(site, src, db))
        print("已產生：" + os.path.join(out, dst))
    print("用 Chrome 或 Safari 直接打開「預覽_評審端.html」即可試用（毋須上網）。檔案內含學生個資，請勿外傳。")
