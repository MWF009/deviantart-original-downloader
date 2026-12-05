"""真下载一遍 items.json 里每个 URL，核对尺寸/字节是否与脚本声明的一致。"""
import json, sys, urllib.request

items = json.load(open(r"C:\Users\Mwf009\Documents\deviantart-original-downloader\test\items.json".replace("Mwf009", "MWF009"), encoding="utf-8"))
opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": "http://127.0.0.1:7897", "https": "http://127.0.0.1:7897"}))
opener.addheaders = [("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0"),
                     ("Referer", "https://www.deviantart.com/")]

def dims(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    i = 2
    while i < len(data) - 9:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in (0xC0, 0xC1, 0xC2, 0xC3):
            h = int.from_bytes(data[i + 5:i + 7], "big")
            w = int.from_bytes(data[i + 7:i + 9], "big")
            return w, h
        seglen = int.from_bytes(data[i + 2:i + 4], "big")
        i += 2 + seglen
    return None, None

fails = 0
for it in items:
    try:
        r = opener.open(it["url"], timeout=120)
        data = r.read()
        w, h = dims(data)
        ok_size = (it["bytes"] is None) or (len(data) == it["bytes"])
        ok_dims = (w, h) == (it["width"], it["height"])
        status = "OK " if (ok_size and ok_dims) else "BAD"
        if status == "BAD":
            fails += 1
        print(f'{status} {it["label"]:<6} http={r.status} bytes={len(data):>8} (声明 {it["bytes"]}) dims={w}x{h} (声明 {it["width"]}x{it["height"]}) type={r.headers.get("Content-Type")}')
    except Exception as e:
        fails += 1
        print(f'ERR {it["label"]:<6} {e}')

print()
print("全部一致" if fails == 0 else f"不一致 {fails} 项")
sys.exit(0 if fails == 0 else 1)
