# -*- coding: utf-8 -*-
"""make_print.py — 產生紙本後備（網絡或裝置出問題時使用；輸出含學生個資，只放「工作檔_個資」）

用法（在 輸出/ 下執行）：
  python3 -I 面試平台_v1/tools/make_print.py 工作檔_個資/面試/iv_data_v1.json 面試平台_v1/tools/rubric_default.json 工作檔_個資/面試/列印
產出：
  面試評審簡報_列印版.html   封面（評分準則）＋每位同學一頁（速覽、留意事項、參考提問、要點）
  面試評分表_列印版.html     上午、下午各一份（橫向 A4），每位評審一份，手寫 1–5 級
用瀏覽器開啟後「列印 → 另存為 PDF」即可。
"""
import sys, json, os, html

e = html.escape
DIM = {"P": "潛能、表現、成績", "V": "願景", "A": "處理逆境", "N": "發展需要", "C": "品格與其他考慮"}
CSS = """
*{box-sizing:border-box}body{font-family:"PingFang HK","Noto Sans CJK TC","Noto Sans TC","Microsoft JhengHei",sans-serif;color:#16233f;margin:0;font-size:10.5pt;line-height:1.5}
.page{page-break-after:always;padding:0}.page:last-child{page-break-after:auto}
h1{font-size:16pt;margin:0 0 2mm}h2{font-size:12pt;margin:4mm 0 1.5mm;border-bottom:1.5px solid #16233f;padding-bottom:.8mm}
.hd{display:grid;grid-template-columns:22mm 1fr auto;gap:4mm;align-items:center;border:1.5px solid #16233f;border-radius:3mm;padding:3mm}
.hd img{width:22mm;height:28mm;object-fit:cover;border-radius:2mm}.hd .nm{font-size:17pt;font-weight:700;letter-spacing:.05em}.hd .en{font-size:9.5pt;color:#6b7385;margin-left:2mm}
.hd .slot{text-align:right;font-weight:700;font-size:13pt}.hd .slot small{display:block;font-weight:500;color:#6b7385;font-size:9pt}
.chip{display:inline-block;border:1px solid #b9b2a2;border-radius:99px;padding:0 2mm;font-size:8.5pt;margin-right:1.5mm}
.tag{font-weight:700;font-size:11.5pt;margin:1mm 0}ul{margin:0;padding-left:5mm}li{margin:.6mm 0}
.imp{font-weight:700}.two{display:grid;grid-template-columns:1fr 1fr;gap:3mm}.box{border:1px solid #d5cfc0;border-radius:2mm;padding:2mm 2.5mm;font-size:9.5pt}
.box b{display:block;color:#6b7385;font-size:8.5pt}.q{display:grid;grid-template-columns:5mm 1fr;gap:1mm;margin:.9mm 0;font-size:10pt}.q i{font-style:normal;border:1px solid #16233f;width:3.6mm;height:3.6mm;margin-top:1.1mm;border-radius:.6mm}
.dim{font-size:8.5pt;color:#6b7385;font-weight:700;margin-top:1.6mm}.warm{font-size:10pt;margin-bottom:1mm}.ft{font-size:7.5pt;color:#6b7385;margin-top:2mm}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #16233f;padding:1.2mm 1.5mm;vertical-align:middle}th{background:#eee9dd;font-size:9pt}
.sheet td{height:7.7mm;font-size:9.5pt}.sheet .w{width:13mm}.rub td{font-size:8.6pt;vertical-align:top}.small{font-size:8.5pt;color:#6b7385}
@page{size:A4;margin:11mm}@page land{size:A4 landscape;margin:9mm}.land{page:land}
"""

def cls(x): return "imp" if x.startswith("【重要】") else ""

def brief(D, R):
    items = R["items"]; fin = R.get("finance", {})
    cover = f"""<div class="page"><h1>第十六屆（2026–2027）「閃耀之星」才華拓展獎學金 · 面試評審簡報</h1>
<div class="small">2026 年 12 月 5 日 · 中華基督教會協和小學（長沙灣）· 紙本後備版（正常情況請使用網上平台）· 機密：只供面試評審使用，完場後請交回大會</div>
<h2>評分準則（每項 1–5 級）</h2><table class="rub"><tr><th style="width:26mm">項目</th><th style="width:10mm">比重</th><th>1 級</th><th>3 級</th><th>5 級</th></tr>
{''.join(f"<tr><td><b>{e(i['label'])}</b><br><span class='small'>{e(i.get('group',''))}</span></td><td style='text-align:center'>{i['weight']}%</td><td>{e(i['anchors'][0])}</td><td>{e(i['anchors'][2])}</td><td>{e(i['anchors'][4])}</td></tr>" for i in items)}
{f"<tr><td><b>{e(fin['label'])}</b></td><td style='text-align:center'>{fin['weight']}%</td><td colspan='3'>{e(fin.get('note',''))}</td></tr>" if fin.get('enabled') else ''}</table>
<h2>評分小提示</h2><ul><li><b>逐項獨立評分</b>：口才好不等於每一項都高分。「潛能」看證據，「逆境」看行動與反思，不看困難有多嚴重。</li><li><b>用足 1–5</b>：3 級代表「達到一般入圍水平」；全日保持同一把尺。</li><li>如認識同學、其家庭或學校，請在評分表該行寫「迴避」。</li></ul>
<h2>與小學生面談</h2><ul><li>先用一條「暖場」題讓同學開口；一次只問一件事，問完多等幾秒。</li><li>請同學舉<b>具體例子</b>（「那一次是怎樣的？」）。</li><li><b>請勿要求同學交代家庭收入、父母婚姻或病情等細節</b>；標有「【重要】」的提示請務必留意。</li><li>有讀寫或言語困難的同學，重內容、不重流暢。</li><li>每位同學不多於十分鐘：建議每位評審問一條。</li></ul>
<h2>關於本簡報</h2><ul><li>速覽、要點及參考提問由 AI 根據申請表整理（編號及姓名已由程式與面試名單逐一核對），只作輔助；如與申請表原文有出入，以原文為準。AI 不評分、不排名。</li><li>參考提問按評分項目分類，□ 可用來標記已問；歡迎改用自己的說法或追問。</li></ul></div>"""
    pages = [cover]
    for s in D["students"]:
        d = s["data"]; qs = d["q"]
        img = ('<img src="' + d["photo"] + '">') if d.get("photo") else "<div></div>"
        qh = ""
        for dim in "PVANC":
            sub = [q for q in qs if q["d"] == dim]
            if sub: qh += f"<div class='dim'>{DIM[dim]}</div>" + "".join(f"<div class='q'><i></i><span>{e(q['t'])}</span></div>" for q in sub)
        pages.append(f"""<div class="page"><div class="hd">{img}
<div><span class="nm">{e(d['name'])}</span><span class="en">{e(d.get('name_en',''))}</span><div>{e(d['school'])} · {e(d['grade'])}</div>
<div style="margin-top:1mm"><span class="chip">#{s['id']}</span><span class="chip">面試範疇：{e(d['cat'])}</span><span class="chip">申請表提名：{e('、'.join(d.get('groups',[])))}</span>{''.join(f'<span class="chip"><b>{e(f)}</b></span>' for f in d.get('flags',[]))}</div></div>
<div class="slot"><small>{'上午' if s['session']=='AM' else '下午'}第 {d['seq']} 位</small>{s['slot']}</div></div>
<h2>30 秒速覽</h2><div class="tag">{e(d['tag'])}</div><ul>{''.join(f'<li>{e(x)}</li>' for x in d['sum'])}</ul>
<h2>面試可留意</h2><ul>{''.join(f'<li class="{cls(x)}">{e(x)}</li>' for x in d['look'])}</ul>
<h2>參考提問</h2><div class="warm"><b>暖場：</b>{e(d.get('warm',''))}</div>{qh}
<h2>申請資料摘要</h2><div class="two"><div class="box"><b>自薦文章要點</b>{e(d['essay'])}</div><div class="box"><b>推薦人評語要點</b>{e(d['rec'])}</div></div>
<div class="ft">機密 · 只供面試評審使用 · AI 整理內容只作輔助，以申請表原文為準</div></div>""")
    return f"<!DOCTYPE html><html lang='zh-Hant'><meta charset='utf-8'><title>面試評審簡報（列印版）</title><style>{CSS}</style>{''.join(pages)}</html>"

def sheet(D, R, P):
    items = R["items"]; fin = R.get("finance", {}); sup = {p["id"]: p["data"].get("support", "") for p in P}
    fin_on = bool(fin.get("enabled")); out = []
    head_items = "".join("<th class='w'>" + e(i["label"]) + "<br>" + str(i["weight"]) + "%</th>" for i in items)
    head_fin = ("<th style='width:22mm'>資助狀況<br><span style='font-weight:400'>（" + str(fin.get("weight", "")) + "% 自動計）</span></th>") if fin_on else ""
    for sess, zh in (("AM", "上午"), ("PM", "下午")):
        rows = [s for s in D["students"] if s["session"] == sess]; body = ""
        for s in rows:
            d = s["data"]; sp = sup.get(s["id"], "")
            fin_cell = ("<td style='font-size:8.3pt;text-align:center;white-space:nowrap'>" + e("無" if sp == "無" else sp) + "</td>") if fin_on else ""
            body += ("<tr><td>" + s["slot"].split("-")[0] + "</td><td>" + s["id"] + "</td><td><b>" + e(d["name"]) + "</b></td><td style='font-size:8.3pt'>" + e(d["school"])
                     + "</td><td style='font-size:8.3pt'>" + e(d["cat"]) + "</td>" + "<td></td>" * len(items) + fin_cell + "<td></td><td></td></tr>")
        out.append("<div class='page land'><h1 style='font-size:13pt'>第十六屆「閃耀之星」才華拓展獎學金 · 面試評分表（" + zh + "時段，" + str(len(rows)) + " 人）</h1>"
                   "<div style='display:flex;gap:10mm;margin:1mm 0 2mm'><span>評審姓名：＿＿＿＿＿＿＿＿＿＿</span><span>簽署：＿＿＿＿＿＿＿＿＿＿</span>"
                   "<span class='small'>每項填 1–5 級（1 最低、5 最高）；準則見簡報封面。認識同學請寫「迴避」。</span></div>"
                   "<table class='sheet'><thead><tr><th style='width:15mm'>時間</th><th style='width:9mm'>編號</th><th style='width:19mm'>姓名</th><th style='width:46mm'>學校</th><th style='width:21mm'>範疇</th>"
                   + head_items + head_fin + "<th style='width:22mm'>入選／待定／落選</th><th>評語／其他考慮因素</th></tr></thead>" + body
                   + "</table><div class='ft'>計分：面試分＝Σ 比重 × 級別 ÷ 5（由大會輸入系統計算）· 機密 · 完場後請交回大會</div></div>")
    return "<!DOCTYPE html><html lang='zh-Hant'><meta charset='utf-8'><title>面試評分表（列印版）</title><style>" + CSS + "</style>" + "".join(out) + "</html>"

if __name__ == "__main__":
    if len(sys.argv) != 4: print(__doc__); sys.exit(1)
    D = json.load(open(sys.argv[1], encoding="utf-8")); R = json.load(open(sys.argv[2], encoding="utf-8")); os.makedirs(sys.argv[3], exist_ok=True)
    a = os.path.join(sys.argv[3], "面試評審簡報_列印版.html"); b = os.path.join(sys.argv[3], "面試評分表_列印版.html")
    open(a, "w", encoding="utf-8").write(brief(D, R)); open(b, "w", encoding="utf-8").write(sheet(D, R, D["private"]))
    print(f"已產生：{a}（{len(D['students'])+1} 頁）\n已產生：{b}（上午、下午各一份）")
