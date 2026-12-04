# -*- coding: utf-8 -*-
"""iv_admin.py — 閃耀之星面試評審平台的管理腳本（在 Scarlett 的電腦執行；需要 Supabase 密鑰）

密鑰沿用初選平台的本機檔案（不入 repo、不貼到對話）：工作檔_個資/帳號/supabase.env
  SUPABASE_URL=https://xxxx.supabase.co
  SUPABASE_SERVICE_ROLE_KEY=（sb_secret_ 開頭，或舊式 service_role）
  EMAIL_DOMAIN=gef16.invalid

用法（在 輸出/ 下執行；<env> = 工作檔_個資/帳號/supabase.env）：
  python3 -I 面試平台_v1/tools/iv_admin.py -      init-xlsx <roster.json> <帳號.xlsx>   由評審名單產生帳號表（密碼欄留空）
  python3 -I 面試平台_v1/tools/iv_admin.py -      genpw     <帳號.xlsx>                 為密碼欄空白的帳號隨機產生初始密碼（只寫入 Excel，不顯示）
  python3 -I 面試平台_v1/tools/iv_admin.py -      cards     <帳號.xlsx> <網址> <登入卡.html> [二維碼.svg]  產生可列印的評審登入卡（含密碼，只放本機）
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  check                                 只讀檢查：資料表是否已建立、各表筆數、未登入能否讀到資料
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  import    <iv_data_v1.json>           匯入／更新 39 位面試同學的簡報資料及資助狀況（不影響評分紀錄）
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  accounts  <帳號.xlsx>                 按 Excel 建立面試評審帳號；已存在的帳號只更新設定，不改密碼
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  smoke     <帳號.xlsx>                 上線驗收：以三個評審帳號的身份實測讀寫權限（不使用密碼；測試資料即時清除）
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  backup    <備份.json>                 把全部評分、委員會決定及設定下載到本機備份
  python3 -I 面試平台_v1/tools/iv_admin.py <env>  purge                                 評審期完結：清除雲端的面試同學資料及相片（保留編號、評分及委員會決定）
"""
import sys, json, secrets, urllib.request, urllib.error, urllib.parse

HEAD_ROW = 4
COLS = ["座號", "帳號（登入名稱）", "顯示名稱", "時段", "角色", "參與評分", "初始密碼", "狀態", "備註"]
SESS = {"上午": "AM", "下午": "PM", "全日": "ALL", "AM": "AM", "PM": "PM", "ALL": "ALL"}
SESS_ZH = {"AM": "上午", "PM": "下午", "ALL": "全日"}

def env(path):
    d = {}
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1); d[k.strip()] = v.strip()
    return d

def call(E, method, path, body=None, headers=None, key=None):
    k = key if key is not None else E["SUPABASE_SERVICE_ROLE_KEY"]
    h = {"apikey": k, "Content-Type": "application/json"}
    if not k.startswith("sb_"): h["Authorization"] = "Bearer " + k   # 舊式 JWT 密鑰要同時放 Authorization；新式 sb_secret_ 只放 apikey
    h.update(headers or {})
    req = urllib.request.Request(E["SUPABASE_URL"].rstrip("/") + path, method=method, headers=h,
                                 data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"))
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            t = r.read().decode("utf-8"); return r.status, (json.loads(t) if t else None), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace"), {}

def upsert(E, table, rows, conflict, size=10):
    for i in range(0, len(rows), size):
        st, res, _ = call(E, "POST", f"/rest/v1/{table}?on_conflict={conflict}", rows[i:i + size], {"Prefer": "resolution=merge-duplicates,return=minimal"})
        if st >= 300: raise SystemExit(f"{table} 寫入失敗（{st}）：{res}")

def count(E, table, key=None):
    st, res, hd = call(E, "GET", f"/rest/v1/{table}?select=*&limit=1", headers={"Prefer": "count=exact"}, key=key)
    if st >= 300: return st, None
    cr = hd.get("Content-Range") or hd.get("content-range") or ""
    return st, (int(cr.split("/")[-1]) if "/" in cr and cr.split("/")[-1].isdigit() else len(res or []))

# ---------- 帳號表（Excel） ----------
def init_xlsx(roster_path, xlsx):
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment
    R = json.load(open(roster_path, encoding="utf-8"))["judges"]
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "帳號"
    ws["A1"] = "閃耀之星第十六屆 · 面試評審平台帳號表（機密，勿外傳）"; ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = "黃色格可自行填改。初始密碼欄留空的帳號，可執行 genpw 隨機產生；「沿用現有帳號」者不需填密碼。改完後執行 accounts 同步到平台。"
    for c, name in enumerate(COLS, 1):
        cell = ws.cell(row=HEAD_ROW, column=c, value=name); cell.font = Font(bold=True, color="FFFFFF"); cell.fill = PatternFill("solid", fgColor="16233F"); cell.alignment = Alignment(horizontal="center")
    for r, j in enumerate(sorted(R, key=lambda x: x["seat"]), HEAD_ROW + 1):
        vals = [j["seat"], j["username"], j["display_name"], SESS_ZH[j["session"]], "管理員＋評審" if j.get("role") == "admin" else "評審", "是" if j.get("scoring", True) else "否",
                "" if not j.get("existing") else "（沿用現有帳號及密碼）", "啟用", j.get("note", "")]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(row=r, column=c, value=v)
            if c in (3, 4, 6, 7, 8): cell.fill = PatternFill("solid", fgColor="FFF7D6")
    for col, w in zip("ABCDEFGHI", [7, 20, 22, 8, 14, 10, 24, 8, 40]): ws.column_dimensions[col].width = w
    wb.save(xlsx); print(f"已建立帳號表：{xlsx}（{len(R)} 個帳號，密碼欄留空）")

def read_accounts(xlsx):
    import openpyxl
    ws = openpyxl.load_workbook(xlsx, data_only=True)["帳號"]
    head = [c.value for c in ws[HEAD_ROW]]; idx = {h: i for i, h in enumerate(head)}
    out = []
    for row in ws.iter_rows(min_row=HEAD_ROW + 1, values_only=True):
        u = row[idx["帳號（登入名稱）"]]
        if not u: continue
        pw = row[idx["初始密碼"]]; pw = "" if pw is None else str(pw).strip()
        out.append({"seat": int(row[idx["座號"]] or 0), "username": str(u).strip(), "display_name": str(row[idx["顯示名稱"]]).strip(),
                    "session": SESS.get(str(row[idx["時段"]]).strip(), "ALL"), "role": "admin" if "管理員" in str(row[idx["角色"]]) else "judge",
                    "scoring": str(row[idx["參與評分"]]).strip() != "否", "password": "" if pw.startswith("（") else pw, "active": str(row[idx["狀態"]]).strip() == "啟用"})
    return out

def genpw(xlsx):
    import openpyxl
    wb = openpyxl.load_workbook(xlsx); ws = wb["帳號"]
    head = [c.value for c in ws[HEAD_ROW]]; ci = head.index("初始密碼") + 1; ui = head.index("帳號（登入名稱）") + 1
    letters, digits, n = "abcdefghjkmnpqrstuvwxyz", "23456789", 0   # 避開容易混淆的字（l、o、i、0、1）
    for r in range(HEAD_ROW + 1, ws.max_row + 1):
        if not ws.cell(row=r, column=ui).value: continue
        v = ws.cell(row=r, column=ci).value
        if v is None or str(v).strip() == "":
            ws.cell(row=r, column=ci, value="".join(secrets.choice(letters) for _ in range(4)) + "".join(secrets.choice(digits) for _ in range(4))); n += 1
    wb.save(xlsx); print(f"已為 {n} 個帳號產生初始密碼（4 個小寫字母＋4 個數字），只寫入 Excel，沒有顯示於畫面。")

def cards(xlsx, url, out, qr=None):
    import html, os
    A = read_accounts(xlsx); e = html.escape
    qr_svg = open(qr, encoding="utf-8").read() if qr and os.path.exists(qr) else ""
    qr_box = ('<div class="qr">' + qr_svg + '<span>掃描開啟</span></div>') if qr_svg else ""
    parts = []
    for a in A:
        if not a["active"]: continue
        pw = a["password"] or "（沿用你原有的密碼）"
        parts.append(f"""<div class="c"><div class="l"><div class="t">「閃耀之星」面試評審 · 登入資料</div><div class="n">{e(a['display_name'])}<span>座號 {a['seat']} · {SESS_ZH[a['session']]}</span></div>
<table><tr><th>帳號</th><td class="m b">{e(a['username'])}</td></tr><tr><th>密碼</th><td class="m b">{e(pw)}</td></tr></table></div>{qr_box}
<div class="u">網址：<span class="m">{e(url)}</span></div>
<div class="f">手機、平板或電腦均可使用；評分自動儲存。請勿把帳號借予他人。完成後請把本卡交回大會。</div></div>""")
    doc = f"""<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><title>面試評審登入卡（機密）</title>
<style>body{{font-family:"PingFang HK","Noto Sans TC","Microsoft JhengHei",sans-serif;margin:14mm;color:#16233f}}
.g{{display:grid;grid-template-columns:1fr 1fr;gap:7mm}}.c{{border:1.5px solid #16233f;border-radius:4mm;padding:5mm;break-inside:avoid;display:grid;grid-template-columns:1fr auto;gap:2mm 4mm;align-items:start}}
.qr{{text-align:center}}.qr svg{{width:27mm;height:27mm;display:block}}.qr span{{font-size:8pt;color:#6b7385}}.u,.f{{grid-column:1/3}}.u{{font-size:9pt;color:#6b7385}}.u .m{{font-size:9pt;color:#16233f}}
.t{{font-size:10pt;color:#6b7385}}.n{{font-size:17pt;font-weight:700;margin:2mm 0 3mm}}.n span{{display:block;font-size:10pt;font-weight:500;color:#6b7385}}
table{{border-collapse:collapse;width:100%}}th{{text-align:left;font-weight:500;color:#6b7385;width:14mm;font-size:10pt;padding:1.2mm 0}}
.m{{font-family:Menlo,Consolas,monospace;font-size:12pt;word-break:break-all}}.b{{font-weight:700;font-size:15pt;letter-spacing:.06em}}.f{{font-size:9pt;color:#6b7385}}
@media print{{body{{margin:10mm}}}}</style><h3>面試評審登入卡（機密：列印後請即刪除本檔）</h3><div class="g">{''.join(parts)}</div></html>"""
    open(out, "w", encoding="utf-8").write(doc); print(f"已產生登入卡：{out}（{len(parts)} 張；含密碼，請只在本機列印）")

# ---------- 雲端 ----------
TABLES = ["iv_judges", "iv_students", "iv_private", "iv_scores", "iv_committee", "iv_settings", "iv_audit", "iv_ack"]

def do_check(E):
    ok = True
    for t in TABLES:
        st, n = count(E, t)
        if n is None: ok = False; print(f"  ✗ {t}：讀不到（{st}）——資料表可能尚未建立，請先在 Supabase SQL Editor 執行 schema_interview.sql")
        else: print(f"  ✓ {t}：{n} 筆")
    try:
        import os
        pub = None
        for cand in ("config.js", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "config.js")):
            if os.path.exists(cand):
                import re
                m = re.search(r'SUPABASE_ANON_KEY:\s*"([^"]+)"', open(cand, encoding="utf-8").read()); pub = m.group(1) if m else None; break
        if pub:
            for t in ["iv_students", "iv_private", "iv_scores", "iv_judges"]:
                st, res, _ = call(E, "GET", f"/rest/v1/{t}?select=*&limit=1", key=pub)
                leak = st < 300 and isinstance(res, list) and len(res) > 0
                print(f"  {'✗ 未登入竟然讀到資料！' if leak else '✓ 未登入讀不到'} {t}（HTTP {st}）"); ok = ok and not leak
        else: print("  （找不到 config.js，略過「未登入能否讀到資料」的檢查）")
    except Exception as ex: print("  未登入檢查出錯：", ex)
    print("檢查完成：" + ("全部正常" if ok else "有項目需要處理"))

def _pub_key():
    import os, re
    for cand in ("config.js", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "config.js")):
        if os.path.exists(cand):
            m = re.search(r'SUPABASE_ANON_KEY:\s*"([^"]+)"', open(cand, encoding="utf-8").read())
            if m: return m.group(1)
    return None

def do_smoke(E, xlsx):
    """上線驗收：以三個面試評審帳號（全日／上午／下午各一）的身份，實測資料庫權限。
    不使用任何密碼：由管理員介面為該帳號簽發一次性登入憑證。測試寫入的評分會即時刪除。"""
    pub = _pub_key()
    if not pub: raise SystemExit("找不到 config.js（需要公開金鑰）")
    st0, n0 = count(E, "iv_scores")
    if n0 is None: raise SystemExit("讀不到 iv_scores：資料表可能尚未建立")
    if n0 > 0: raise SystemExit(f"雲端已有 {n0} 筆評分紀錄：為免影響真實評分，面試開始後不可執行 smoke。")
    dom = E.get("EMAIL_DOMAIN", "gef16.invalid"); A = [a for a in read_accounts(xlsx) if a["role"] == "judge" and a["active"]]
    picks = [next((a for a in A if a["session"] == k), None) for k in ("ALL", "AM", "PM")]
    ok_all = True
    def chk(cond, name, extra=""):
        nonlocal ok_all
        ok_all = ok_all and bool(cond); print(("  ✓ " if cond else "  ✗ ") + name + ((" → " + str(extra)[:120]) if (extra and not cond) else ""))
    def user_call(tok, method, path, body=None, prefer=None):
        h = {"apikey": pub, "Authorization": "Bearer " + tok, "Content-Type": "application/json"}
        if prefer: h["Prefer"] = prefer
        req = urllib.request.Request(E["SUPABASE_URL"].rstrip("/") + path, method=method, headers=h, data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"))
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                t = r.read().decode("utf-8"); return r.status, (json.loads(t) if t else None)
        except urllib.error.HTTPError as e: return e.code, e.read().decode("utf-8", "replace")
    st, studs, _ = call(E, "GET", "/rest/v1/iv_students?select=id,session&order=ord.asc")
    am = [x["id"] for x in studs if x["session"] == "AM"]; pm = [x["id"] for x in studs if x["session"] == "PM"]
    for a in picks:
        if not a: continue
        email = f"{a['username'].lower()}@{dom}"; print(f"評審 {a['username']}（{SESS_ZH[a['session']]}）")
        st, res, _ = call(E, "POST", "/auth/v1/admin/generate_link", {"type": "magiclink", "email": email})
        if st >= 300 or not isinstance(res, dict): chk(False, "簽發一次性登入憑證", res); continue
        th = res.get("hashed_token") or (res.get("properties") or {}).get("hashed_token")
        req = urllib.request.Request(E["SUPABASE_URL"].rstrip("/") + "/auth/v1/verify", method="POST", headers={"apikey": pub, "Content-Type": "application/json"},
                                     data=json.dumps({"type": "magiclink", "token_hash": th}).encode("utf-8"))
        try:
            with urllib.request.urlopen(req, timeout=60) as r: sess = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e: chk(False, "以評審身份登入", e.read().decode("utf-8", "replace")); continue
        tok = sess.get("access_token"); uid = (sess.get("user") or {}).get("id"); chk(bool(tok and uid), "以評審身份登入（不經密碼）")
        if not tok: continue
        st, me0, _ = call(E, "GET", f"/rest/v1/iv_judges?select=must_change&user_id=eq.{uid}"); gated = bool(me0 and me0[0].get("must_change"))
        if gated:   # 尚未自設密碼：在資料庫層面一律看不到同學資料
            st, g1 = user_call(tok, "GET", "/rest/v1/iv_students?select=id&limit=3"); st2, g2 = user_call(tok, "GET", "/rest/v1/iv_private?select=id&limit=3")
            chk(st == 200 and g1 == [] and g2 == [], "未設定自己密碼前，讀不到任何同學資料", (g1, g2))
            st, g3 = user_call(tok, "GET", "/rest/v1/iv_judges?select=username,must_change"); chk(st == 200 and len(g3) == 1 and g3[0]["must_change"] is True, "評審端讀到「須先設定密碼」的標記", g3)
            if a is picks[0] or not any(picks[:picks.index(a)]):   # 只做一次：預設密碼、自設密碼的機制
                st, r20, _ = call(E, "POST", "/rest/v1/rpc/iv_reset_pw", {"target": uid}); chk(st == 200 and r20 == 1, "管理功能可把評審密碼設為預設密碼（資料庫函數）", (st, r20))
                rnd = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(14))
                st, r21 = user_call(tok, "PUT", "/auth/v1/user", {"password": rnd}); chk(st == 200, "評審可自行設定新密碼（登入服務接受）", (st, r21))
                rq = urllib.request.Request(E["SUPABASE_URL"].rstrip("/") + "/auth/v1/token?grant_type=refresh_token", method="POST", headers={"apikey": pub, "Content-Type": "application/json"}, data=json.dumps({"refresh_token": sess.get("refresh_token")}).encode("utf-8"))
                try:
                    with urllib.request.urlopen(rq, timeout=60) as r: s2 = json.loads(r.read().decode("utf-8"))
                    tok2 = s2.get("access_token"); st, r24 = user_call(tok2, "GET", "/rest/v1/iv_judges?select=username") if tok2 else (0, None)
                    chk(bool(tok2) and st == 200 and len(r24) == 1, "設定密碼後，原有登入狀態可繼續續期（評審不會被登出）", (st, r24))
                    if tok2: tok = tok2
                except urllib.error.HTTPError as e2: chk(False, "設定密碼後，原有登入狀態可繼續續期（評審不會被登出）", e2.read().decode("utf-8", "replace"))
                st, s0, _ = call(E, "GET", "/rest/v1/iv_settings?select=login_open&id=eq.1")
                st, r22 = user_call(tok, "POST", "/rest/v1/rpc/iv_password_changed", {})
                if s0 and s0[0]["login_open"]:
                    chk(st == 200 and r22 is True, "設定新密碼後解除限制", (st, r22))
                    call(E, "PATCH", f"/rest/v1/iv_judges?user_id=eq.{uid}", {"must_change": True, "pw_set_at": None}, {"Prefer": "return=minimal"})
                else: chk(st >= 400 and "尚未開放" in str(r22), "評審登入未開放前，不能解除「首次登入」限制", (st, r22))
                rnd2 = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(16))
                st, r23, _ = call(E, "PUT", f"/auth/v1/admin/users/{uid}", {"password": rnd2}); chk(st == 200, "測試後已把該帳號密碼換成新的隨機密碼（沒有人知道）", (st, r23))
            call(E, "PATCH", f"/rest/v1/iv_judges?user_id=eq.{uid}", {"must_change": False}, {"Prefer": "return=minimal"})   # 暫時解除，以便測試其餘權限；完成後還原
        want = len(studs) if a["session"] == "ALL" else len(am) if a["session"] == "AM" else len(pm)
        st, r1 = user_call(tok, "GET", "/rest/v1/iv_judges?select=username,session"); chk(st == 200 and len(r1) == 1 and r1[0]["username"] == a["username"], "只讀到自己的帳號資料", r1)
        st, r2 = user_call(tok, "GET", "/rest/v1/iv_students?select=id,session"); chk(st == 200 and len(r2) == want, f"讀到本時段 {want} 位同學", (st, len(r2) if isinstance(r2, list) else r2))
        st, r2b = user_call(tok, "GET", "/rest/v1/iv_students?select=id,data&limit=1"); d0 = (r2b[0]["data"] if st == 200 and r2b else {})
        chk(bool(d0.get("name") and d0.get("q") and len(d0["q"]) == 10 and d0.get("photo")), "同學簡報內容齊全（姓名、相片、10 條提問）")
        st, r3 = user_call(tok, "GET", "/rest/v1/iv_private?select=id"); chk(st == 200 and len(r3) in (want, 0), "資助狀況只限本時段（或已關閉顯示）", r3)
        st, r4 = user_call(tok, "GET", "/rest/v1/students?select=id&limit=3"); chk(st >= 400 or r4 == [], "讀不到初選的 229 人資料", r4)
        st, r5 = user_call(tok, "GET", "/rest/v1/iv_scores?select=user_id"); chk(st == 200 and all(x["user_id"] == uid for x in r5), "只讀到自己的評分", r5)
        st, r6 = user_call(tok, "GET", "/rest/v1/iv_committee?select=student_id"); chk(st >= 400 or r6 == [], "讀不到委員會決定")
        st, r7 = user_call(tok, "GET", "/rest/v1/iv_settings?select=locked,show_finance,target,absent&id=eq.1"); chk(st == 200 and len(r7) == 1, "讀到設定（鎖定狀態等）", r7)
        user_call(tok, "PATCH", "/rest/v1/iv_settings?id=eq.1", {"locked": True}, "return=minimal")
        st, r8, _ = call(E, "GET", "/rest/v1/iv_settings?select=locked&id=eq.1"); chk(r8 and r8[0]["locked"] is False, "評審不能鎖定或更改設定", r8)
        sid = (am if a["session"] != "PM" else pm)[0]; other = (pm if a["session"] == "AM" else am)[0]
        row = {"user_id": uid, "student_id": sid, "scores": {"p1": 3, "p2": 3, "p3": 3, "p4": 3, "r1": 3}, "verdict": "待定", "comment": "（上線驗收測試，將即時刪除）", "other": "", "recused": False, "asked": []}
        st, r9 = user_call(tok, "POST", "/rest/v1/iv_scores?on_conflict=user_id,student_id", [row], "resolution=merge-duplicates,return=minimal"); chk(st < 300, "可為本時段同學寫入評分", r9)
        st, r10 = user_call(tok, "GET", f"/rest/v1/iv_scores?select=scores&student_id=eq.{sid}"); chk(st == 200 and len(r10) == 1 and r10[0]["scores"].get("p1") == 3, "寫入後讀回正確", r10)
        bad = dict(row); bad["scores"] = {"p1": 9}
        st, r11 = user_call(tok, "POST", "/rest/v1/iv_scores?on_conflict=user_id,student_id", [bad], "resolution=merge-duplicates,return=minimal"); chk(st >= 400, "資料庫拒絕 1–5 以外的分數", r11)
        if a["session"] != "ALL":
            o = dict(row); o["student_id"] = other
            st, r12 = user_call(tok, "POST", "/rest/v1/iv_scores?on_conflict=user_id,student_id", [o], "resolution=merge-duplicates,return=minimal"); chk(st >= 400, "不能為另一時段的同學評分", r12)
        st, r15 = user_call(tok, "POST", "/rest/v1/rpc/iv_now", {})
        try:
            import datetime, re as _re
            sv = datetime.datetime.fromisoformat(_re.sub(r"(\.\d{1,6})\d*", lambda m: (m.group(1) + "000000")[:7], str(r15)).replace("Z", "+00:00"))
            off = abs((sv - datetime.datetime.now(datetime.timezone.utc)).total_seconds())
        except Exception: off = None
        chk(st == 200 and off is not None and off < 120, "讀到伺服器時間（供計時列校正裝置時鐘）", (st, r15))
        if a is picks[0] or not any(picks[:picks.index(a)]):   # 只做一次：鎖定後評審不能再改
            try:
                call(E, "PATCH", "/rest/v1/iv_settings?id=eq.1", {"locked": True}, {"Prefer": "return=minimal"})
                lk = dict(row); lk["scores"] = {"p1": 5, "p2": 5, "p3": 5, "p4": 5, "r1": 5}
                st, r16 = user_call(tok, "POST", "/rest/v1/iv_scores?on_conflict=user_id,student_id", [lk], "resolution=merge-duplicates,return=minimal")
                chk(st == 403 or "42501" in str(r16), "鎖定後資料庫拒絕評審修改（並回覆權限錯誤，評審端據此顯示「已鎖定」）", (st, r16))
                st, r17 = user_call(tok, "GET", f"/rest/v1/iv_scores?select=scores&student_id=eq.{sid}"); chk(st == 200 and r17 and r17[0]["scores"].get("p1") == 3, "鎖定期間分數維持不變", r17)
            finally:
                call(E, "PATCH", "/rest/v1/iv_settings?id=eq.1", {"locked": False}, {"Prefer": "return=minimal"})
            st, r18, _ = call(E, "GET", "/rest/v1/iv_settings?select=locked&id=eq.1"); chk(r18 and r18[0]["locked"] is False, "已回復為開放評分", r18)
        st, r13 = user_call(tok, "DELETE", f"/rest/v1/iv_scores?student_id=eq.{sid}&user_id=eq.{uid}", None, "return=minimal"); chk(st < 300, "已刪除測試評分")
        st, had, _ = call(E, "GET", f"/rest/v1/iv_ack?select=user_id&user_id=eq.{uid}")
        st, r14 = user_call(tok, "POST", "/rest/v1/iv_ack?on_conflict=user_id", [{"user_id": uid, "version": "v1"}], "resolution=merge-duplicates,return=minimal"); chk(st < 300, "可記錄保密確認", r14)
        if gated: call(E, "PATCH", f"/rest/v1/iv_judges?user_id=eq.{uid}", {"must_change": True, "pw_set_at": None}, {"Prefer": "return=minimal"})
        if not had: call(E, "DELETE", f"/rest/v1/iv_ack?user_id=eq.{uid}", headers={"Prefer": "return=minimal"})   # 清除測試留下的確認紀錄，讓評審明早照常看到歡迎頁
        call(E, "DELETE", f"/rest/v1/iv_audit?user_id=eq.{uid}&action=like.iv_scores*", headers={"Prefer": "return=minimal"}) # 清除測試留下的操作紀錄（開始時已確認沒有任何真實評分）
    st, n = count(E, "iv_scores"); chk(n == 0, f"驗收後雲端沒有殘留測試評分（iv_scores＝{n}）")
    st, res, _ = call(E, "GET", "/rest/v1/iv_students?select=id&limit=1", key=pub); chk(st >= 400 or res == [], "未登入讀不到面試同學資料")
    st, res, _ = call(E, "POST", "/rest/v1/rpc/iv_login_list", {}, key=pub)
    chk(st == 200 and isinstance(res, dict) and len(res.get("judges", [])) == len([x for x in read_accounts(xlsx) if x["active"]]) and set(res["judges"][0].keys()) == {"seat", "name", "u", "session"}, "登入頁名單：未登入可讀到評審名字（只有座號、名字、帳號、時段）", res if not isinstance(res, dict) else list(res.keys()))
    st, res, _ = call(E, "GET", "/rest/v1/iv_secret?select=*", key=pub); chk(st >= 400 or res == [], "未登入讀不到預設密碼設定", res)
    st, res, _ = call(E, "POST", "/rest/v1/rpc/iv_open_login", {}, key=pub); chk(st >= 400, "未登入不能開放評審登入", res)
    print("上線驗收：" + ("全部合格" if ok_all else "有項目不合格，請勿使用，先告訴 Claude"))
    if not ok_all: sys.exit(2)

def do_import(E, path):
    D = json.load(open(path, encoding="utf-8"))
    upsert(E, "iv_students", D["students"], "id", size=6)
    upsert(E, "iv_private", D["private"], "id", size=20)
    st, n = count(E, "iv_students")
    print(f"已匯入 {len(D['students'])} 位面試同學（上午 {sum(1 for s in D['students'] if s['session']=='AM')}、下午 {sum(1 for s in D['students'] if s['session']=='PM')}）及資助狀況 {len(D['private'])} 筆；雲端現有 iv_students {n} 筆")
    if n != len(D["students"]): print("⚠ 雲端筆數與檔案不同：可能有舊資料，請告訴 Claude")

def list_users(E):
    users, page = [], 1
    while True:
        st, res, _ = call(E, "GET", f"/auth/v1/admin/users?page={page}&per_page=100")
        if st >= 300: raise SystemExit(f"讀取帳號失敗（{st}）：{res}")
        batch = res.get("users", []) if isinstance(res, dict) else []
        users += batch
        if len(batch) < 100: return users
        page += 1

def do_accounts(E, xlsx):
    dom = E.get("EMAIL_DOMAIN", "gef16.invalid")
    existing = {u["email"]: u["id"] for u in list_users(E)}
    A = read_accounts(xlsx); rows = []
    names = [a["username"].lower() for a in A]
    if len(names) != len(set(names)): raise SystemExit("帳號表內有重複的帳號名稱")
    for a in A:  # 先全部檢查，確定沒有問題才開始建立
        email = f"{a['username'].lower()}@{dom}"
        if email not in existing and len(a["password"]) < 6: raise SystemExit(f"帳號 {a['username']} 是新帳號，但初始密碼空白或少於 6 個字；請先填寫或執行 genpw")
    for a in A:
        email = f"{a['username'].lower()}@{dom}"; uid = existing.get(email)
        if not uid:
            st, res, _ = call(E, "POST", "/auth/v1/admin/users", {"email": email, "password": a["password"], "email_confirm": True})
            if st >= 300: raise SystemExit(f"建立 {a['username']} 失敗（{st}）：{res}")
            uid = res["id"]; print(f"已建立 {a['username']}（{a['display_name']}）")
        else: print(f"已存在 {a['username']}（{a['display_name']}）：只更新面試評審設定，不改密碼")
        rows.append({"user_id": uid, "username": a["username"], "display_name": a["display_name"], "seat": a["seat"], "session": a["session"], "role": a["role"], "scoring": a["scoring"], "active": a["active"]})
    upsert(E, "iv_judges", rows, "user_id", size=20)
    print(f"完成：面試評審名單 {len(rows)} 個帳號")

def do_move(E, sid, session, slot):
    """把一位同學調到另一個時段／時間（例如上午遲到，改在下午面試）。只改時間表，不影響已有的評分。"""
    import re
    if session not in ("AM", "PM") or not re.match(r"^\d\d:\d\d-\d\d:\d\d$", slot): sys.exit("用法：move <同學編號> <AM|PM> <HH:MM-HH:MM>")
    st, rows, _ = call(E, "GET", "/rest/v1/iv_students?select=id,ord,session,slot&order=ord.asc")
    if st != 200: sys.exit(f"讀取失敗（{st}）：{rows}")
    cur = [r for r in rows if r["id"] == sid]
    if not cur: sys.exit("找不到同學編號 " + sid)
    others = [r for r in rows if r["id"] != sid]
    key = lambda r: (0 if r["session"] == "AM" else 1, r["slot"])
    me = {"id": sid, "session": session, "slot": slot}
    order = sorted(others + [me], key=key)
    print(f"#{sid}：{cur[0]['session']} {cur[0]['slot']} → {session} {slot}")
    st, body, _ = call(E, "PATCH", "/rest/v1/iv_students?id=eq." + sid, {"session": session, "slot": slot}, {"Prefer": "return=minimal"})
    if st not in (200, 204): sys.exit(f"更新失敗（{st}）：{body}")
    for i, r in enumerate(order, 1):   # 重新編排次序，令時間表按時間先後顯示
        old = next((x["ord"] for x in rows if x["id"] == r["id"]), None)
        if old != i: call(E, "PATCH", "/rest/v1/iv_students?id=eq." + r["id"], {"ord": i}, {"Prefer": "return=minimal"})
    print("完成。評審端重新整理（或等一分鐘）後會見到新時間表。")

def do_firstlogin(E, pw, auto_open):
    """設定「選名字＋預設密碼＋首次登入必須自設密碼」：預設密碼只存入資料庫內部（網站讀不到），
    並把尚未自設密碼的評審標記為「首次登入須設定密碼」。預設密碼要到「開放評審登入」後才生效。"""
    if len(pw) < 6: sys.exit("預設密碼最少 6 個字")
    st, res, _ = call(E, "POST", "/rest/v1/iv_secret?on_conflict=id", [{"id": 1, "default_pw": pw, "auto_open_at": auto_open}], {"Prefer": "resolution=merge-duplicates,return=minimal"})
    if st >= 300: sys.exit(f"未能儲存預設密碼設定（{st}）：{res}——請先在 Supabase 執行最新的 schema_interview.sql")
    st, res, _ = call(E, "PATCH", "/rest/v1/iv_judges?role=neq.admin&pw_set_at=is.null", {"must_change": True}, {"Prefer": "return=minimal"})
    if st >= 300: sys.exit(f"未能標記評審（{st}）：{res}")
    do_loginstate(E)

def do_loginstate(E):
    st, s, _ = call(E, "GET", "/rest/v1/iv_settings?select=login_open,login_opened_at&id=eq.1")
    st, j, _ = call(E, "GET", "/rest/v1/iv_judges?select=seat,username,role,must_change,pw_set_at,active&order=seat.asc")
    st, x, _ = call(E, "GET", "/rest/v1/iv_secret?select=auto_open_at&id=eq.1")
    print("評審登入：" + ("已開放（" + str(s[0].get("login_opened_at")) + "）" if s and s[0]["login_open"] else "尚未開放") + "；自動開放時間：" + (str(x[0]["auto_open_at"]) if x else "未設定"))
    for r in j or []:
        print(f"  {r['seat']:>2} {r['username']:<9} " + ("管理員（沿用原有密碼）" if r["role"] == "admin" else ("待首次登入（預設密碼）" if r["must_change"] else "已自設密碼 " + str(r.get("pw_set_at") or ""))))

def do_openlogin(E):
    st, res, _ = call(E, "POST", "/rest/v1/rpc/iv_open_login", {})
    if st >= 300: sys.exit(f"未能開放（{st}）：{res}")
    print(f"已開放評審登入；{res} 個帳號套用預設密碼"); do_loginstate(E)

def do_forcedefault(E):
    """後備方案：如資料庫函數套用的預設密碼登不入，改由登入服務的管理介面直接設定（必定兼容）。
    只影響尚未自設密碼的評審；同時把評審登入標記為已開放。"""
    st, x, _ = call(E, "GET", "/rest/v1/iv_secret?select=default_pw&id=eq.1")
    if not x: sys.exit("尚未設定預設密碼（請先執行 firstlogin）")
    st, j, _ = call(E, "GET", "/rest/v1/iv_judges?select=user_id,username&must_change=eq.true&active=eq.true&role=neq.admin")
    n = 0
    for r in j or []:
        st, res, _ = call(E, "PUT", f"/auth/v1/admin/users/{r['user_id']}", {"password": x[0]["default_pw"]})
        if st >= 300: print(f"  ✗ {r['username']}（{st}）{str(res)[:80]}")
        else: n += 1
    call(E, "PATCH", "/rest/v1/iv_settings?id=eq.1", {"login_open": True, "login_opened_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()}, {"Prefer": "return=minimal"})
    print(f"已經由管理介面為 {n} 個帳號設定預設密碼，並開放評審登入。"); do_loginstate(E)

def do_resetpw(E, username):
    st, j, _ = call(E, "GET", "/rest/v1/iv_judges?select=user_id,display_name,role&username=eq." + urllib.parse.quote(username))
    if not j: sys.exit("找不到帳號 " + username)
    if j[0]["role"] == "admin": sys.exit("管理員帳號不在此重設")
    st, res, _ = call(E, "POST", "/rest/v1/rpc/iv_reset_pw", {"target": j[0]["user_id"]})
    if st >= 300: sys.exit(f"未能重設（{st}）：{res}")
    print(f"已把 {username} 的密碼重設為預設密碼；對方再登入時須重新設定自己的密碼。")

def do_backup(E, out):
    D = {}
    for t in ["iv_scores", "iv_committee", "iv_settings", "iv_judges", "iv_ack"]:
        st, res, _ = call(E, "GET", f"/rest/v1/{t}?select=*&limit=5000")
        if st >= 300: raise SystemExit(f"讀取 {t} 失敗（{st}）：{res}")
        D[t] = res
    json.dump(D, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已備份：評分 {len(D['iv_scores'])} 筆、委員會決定 {len(D['iv_committee'])} 筆 → {out}")

def do_purge(E):
    ok = input("確定清除雲端的面試同學資料及相片？（評分及委員會決定會保留）請輸入「確定清除」：")
    if ok.strip() != "確定清除": print("已取消"); return
    st, res, _ = call(E, "GET", "/rest/v1/iv_students?select=id,ord,session,slot")
    rows = [{"id": r["id"], "ord": r["ord"], "session": r["session"], "slot": r["slot"], "data": {"purged": True}} for r in (res or [])]
    upsert(E, "iv_students", rows, "id", size=50)
    upsert(E, "iv_private", [{"id": r["id"], "data": {"purged": True}} for r in rows], "id", size=50)
    print(f"已清除 {len(rows)} 位面試同學的資料及相片；評分紀錄及委員會決定保留")

if __name__ == "__main__":
    if len(sys.argv) < 3: print(__doc__); sys.exit(1)
    cmd = sys.argv[2]
    if cmd == "init-xlsx": init_xlsx(sys.argv[3], sys.argv[4])
    elif cmd == "genpw": genpw(sys.argv[3])
    elif cmd == "cards": cards(sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6] if len(sys.argv) > 6 else None)
    else:
        E = env(sys.argv[1])
        if cmd == "check": do_check(E)
        elif cmd == "import": do_import(E, sys.argv[3])
        elif cmd == "accounts": do_accounts(E, sys.argv[3])
        elif cmd == "smoke": do_smoke(E, sys.argv[3])
        elif cmd == "move": do_move(E, sys.argv[3], sys.argv[4], sys.argv[5])
        elif cmd == "firstlogin": do_firstlogin(E, sys.argv[3], sys.argv[4])
        elif cmd == "loginstate": do_loginstate(E)
        elif cmd == "openlogin": do_openlogin(E)
        elif cmd == "resetpw": do_resetpw(E, sys.argv[3])
        elif cmd == "forcedefault": do_forcedefault(E)
        elif cmd == "backup": do_backup(E, sys.argv[3])
        elif cmd == "purge": do_purge(E)
        else: print(__doc__)
