import re, pathlib, sys

src = pathlib.Path(r"C:\Users\MWF009\AppData\Local\Temp\da_page2.html")
html = src.read_text(encoding="utf-8", errors="replace")

m = None
for cand in re.finditer(r"<script\b[^>]*>(.*?)</script>", html, re.S):
    if "__INITIAL_STATE__" in cand.group(1):
        m = cand
        break
assert m, "没找到内嵌状态脚本"
block = m.group(1).replace("</script", "<\\/script")

out = pathlib.Path(r"C:\Users\MWF009\Documents\工具\deviantart-downloader\test\harness")
out.mkdir(parents=True, exist_ok=True)

page = """<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>DOA Tina Shower Back | DeviantArt</title>
<style>body{margin:0;background:#0f1012;color:#ccc;font:14px/1.6 sans-serif;padding:24px}</style></head>
<body>
<h1 style="font-size:18px;color:#fff">harness · DOA Tina Shower Back</h1>
<p style="color:#777">真实 SSR 状态的本地复刻，用来渲染面板（脚本猫接口用空实现占位）。</p>
<script>%s</script>
<script src="../../deviantart-original-downloader.user.js"></script>
</body></html>
""" % block
(out / "index.html").write_text(page, encoding="utf-8")
print("written:", out / "index.html", len(page), "chars")
