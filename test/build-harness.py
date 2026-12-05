import re, os, pathlib

src = pathlib.Path(r"C:\Users\MWF009\Documents\deviantart-original-downloader\test\fixtures\multi-media.html")
html = src.read_text(encoding="utf-8", errors="replace")

# 找出包含 __INITIAL_STATE__ 的那个 <script> 整块
m = None
for cand in re.finditer(r"<script\b[^>]*>(.*?)</script>", html, re.S):
    if "__INITIAL_STATE__" in cand.group(1):
        m = cand
        break
assert m, "没找到内嵌状态脚本"
block = m.group(1)
print("state script chars:", len(block))
# 防御：块内若含 </script 会提前闭合
block = block.replace("</script", "<\\/script")

outdir = pathlib.Path(r"C:\Users\MWF009\Documents\deviantart-original-downloader\test\art\Eyes-Brushes-1109583380")
outdir.mkdir(parents=True, exist_ok=True)

page = """<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>harness</title>
<style>body{margin:0;background:#0f1012;color:#ccc;font:14px/1.6 sans-serif;padding:24px}
h1{font-size:18px;color:#fff}p{color:#888}</style></head>
<body>
<h1>DeviantArt 原图下载器 · 渲染自测</h1>
<p>本页只放了一份真实的 __INITIAL_STATE__（2026-09 归档的多图作品），加上脚本本体，用来看面板是否画得出来。</p>
<script type="text/plain" id="da-state-script">""" + block + """</script>
<script src="../../../deviantart-original-downloader.user.js"></script>
</body></html>
"""
(outdir / "index.html").write_text(page, encoding="utf-8")
print("written:", outdir / "index.html")
