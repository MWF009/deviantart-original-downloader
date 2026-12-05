import json, re, pathlib

# 用真实页面的 state，改造成「已登录 + 有原文件链接」，验证「作者原文件」这条路和登录标签
html = pathlib.Path(r"C:\Users\MWF009\AppData\Local\Temp\da_page2.html").read_text(encoding="utf-8", errors="replace")
m = None
for cand in re.finditer(r"<script\b[^>]*>(.*?)</script>", html, re.S):
    if "__INITIAL_STATE__" in cand.group(1):
        m = cand
        break
block = m.group(1)

marker = '__INITIAL_STATE__ = JSON.parse("'
i = block.index(marker) + len(marker)
out = []
n = len(block)
while i < n:
    ch = block[i]
    if ch == "\\":
        out.append(block[i] + block[i + 1]); i += 2; continue
    if ch == '"':
        break
    out.append(ch); i += 1
esc = "".join(out)


def unesc(s):
    r = []
    i = 0
    BS = chr(92)
    while i < len(s):
        c = s[i]
        if c != BS:
            r.append(c); i += 1; continue
        nx = s[i + 1] if i + 1 < len(s) else ""
        if nx == "u":
            r.append(chr(int(s[i + 2:i + 6], 16))); i += 6; continue
        r.append({"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f"}.get(nx, nx)); i += 2
    return "".join(r)


state = json.loads(unesc(esc))
sess = state["@@publicSession"]
sess["isLoggedIn"] = True
sess["user"]["username"] = "radianteld"

devs = state["@@entities"]["deviation"]
exts = state["@@entities"]["deviationExtended"]
dev = list(devs.values())[0]
ext = list(exts.values())[0]
dev["isDownloadable"] = True
ext["download"] = {
    "url": "http://127.0.0.1:8766/file/test.jpg",
    "width": 2000,
    "height": 3000,
    "filesize": 3028226,
    "type": "jpeg",
}
ext["downloadRestrictions"] = {"remaining": 12, "resetInterval": "week"}

json_text = json.dumps(state, ensure_ascii=False)
escaped = json_text.replace("\\", "\\\\").replace('"', '\\"')
script = 'window.__INITIAL_STATE__ = JSON.parse("%s");' % escaped

outdir = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\test\harness2")
outdir.mkdir(parents=True, exist_ok=True)
page = """<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>logged-in harness</title>
<style>body{margin:0;background:#0f1012;color:#ccc;font:14px/1.6 sans-serif;padding:24px}</style></head>
<body>
<h1 style="font-size:18px;color:#fff">harness2 · 已登录 + 有原文件链接</h1>
<script>
// 脚本猫接口的替身：GM_xmlhttpRequest 走 fetch，GM_download 故意不给（正好验证「整块拉」这条主路）
window.GM_getValue = function (k, d) { return d; };
window.GM_setValue = function () {};
window.GM_xmlhttpRequest = function (o) {
  fetch(o.url, { headers: o.headers || {}, credentials: "include" })
    .then(function (r) {
      if (o.responseType === "arraybuffer") {
        return r.arrayBuffer().then(function (b) { return { status: r.status, response: b }; });
      }
      return r.text().then(function (t) { return { status: r.status, responseText: t }; });
    })
    .then(function (res) { if (o.onload) o.onload(res); })
    .catch(function (e) { if (o.onerror) o.onerror(e); });
};
</script>
<script>%s</script>
<script src="../../deviantart-original-downloader.user.js"></script>
</body></html>
""" % script
(outdir / "index.html").write_text(page, encoding="utf-8")
print("written:", outdir / "index.html")
