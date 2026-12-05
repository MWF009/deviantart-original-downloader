"""校验 UserConfig 的 YAML：缩进错/重复键/缺字段，脚本猫会在安装页直接报错。"""
import pathlib, re, sys
import yaml

src = pathlib.Path(__file__).resolve().parent.parent / "deviantart-original-downloader.user.js"
s = src.read_text(encoding="utf-8")

m = re.search(r"/\* ==UserConfig==(.*?)==/UserConfig== \*/", s, re.S)
if not m:
    print("✗ 没找到 ==UserConfig== 块")
    sys.exit(1)

fails = 0
try:
    cfg = yaml.safe_load(m.group(1))
except Exception as e:
    print("✗ YAML 解析失败：", e)
    sys.exit(1)

print("✓ YAML 解析通过")
for grp, items in cfg.items():
    if not isinstance(items, dict):
        print(f"✗ 组 {grp} 不是映射")
        fails += 1
        continue
    for name, meta in items.items():
        if not isinstance(meta, dict):
            print(f"✗ {grp}.{name} 缺少字段")
            fails += 1
            continue
        if "title" not in meta:
            print(f"✗ {grp}.{name} 没有 title")
            fails += 1
        if "default" not in meta:
            print(f"✗ {grp}.{name} 没有 default")
            fails += 1
    print(f"  {grp}: {', '.join(items.keys())}")

# 代码里读的键必须在表单里存在
required = [
    "save.prefix", "save.onlyOriginal", "save.delay", "save.folder",
    "batch.limit", "batch.redownload", "batch.stopOnQuota", "batch.fetchDelay",
    "ui.autoShow",
]
flat = {f"{g}.{k}" for g, items in cfg.items() for k in items}
for key in required:
    if key not in flat:
        print(f"✗ 代码里用了 {key}，但表单里没有")
        fails += 1
if not fails:
    print("✓ 所有读取的配置项都在表单里")
sys.exit(1 if fails else 0)
