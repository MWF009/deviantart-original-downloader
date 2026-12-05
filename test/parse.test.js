// 用真实归档页面驱动解析层：验证「挑对作品 / 挑对文件 / 文件名对」
const fs = require("fs");
const path = require("path");
const mod = require("../deviantart-original-downloader.user.js");

const cases = [
  {
    name: "多图作品（4 个变体）",
    file: process.env.DA_MULTI || path.join(__dirname, "fixtures", "multi-media.html"),
    id: "1109583380",
    url: "https://www.deviantart.com/anastasia-berry/art/Eyes-Brushes-1109583380",
    expect: { author: "anastasia-berry", items: 5, multi: true },
    names: [
      "Anastasia-berry Eyes Brushes.jpg",
      "Anastasia-berry Eyes Brushes 1 10 Brushes.jpg",
      "Anastasia-berry Eyes Brushes 11 20 Brushes.jpg",
      "Anastasia-berry Eyes Brushes 21 30 Brushes.jpg",
      "Anastasia-berry Eyes Brushes Jinx.jpg"
    ]
  },
  {
    name: "普通可下载作品",
    file: process.env.DA_AMB || path.join(__dirname, "fixtures", "downloadable.html"),
    id: "1166682597",
    url: "https://www.deviantart.com/wlop/art/Ambassador-1166682597",
    expect: { author: "wlop", items: 1, multi: false },
    names: ["wlop Ambassador.jpg"]
  },
  {
    name: "不可下载作品（相关作品干扰多）",
    file: process.env.DA_PLAIN || path.join(__dirname, "fixtures", "plain.html"),
    id: "834059736",
    url: "https://www.deviantart.com/wlop/art/14-Material-Metal-Jewelry-Glass-834059736",
    expect: { author: "wlop", items: 1, multi: false },
    names: ["wlop 14 Material Metal Jewelry Glass.jpg"]
  }
];

let failures = 0;
function check(cond, msg) {
  if (!cond) {
    failures += 1;
    console.log("  ✗ " + msg);
  } else {
    console.log("  ✓ " + msg);
  }
}

// 命名规则单独验一遍
console.log("=== 文件名规则 ===");
check(mod.slugFromUrl("https://www.deviantart.com/radianteld/art/Beach-Flowers-II-773429072") === "Beach-Flowers-II", "slug = Beach-Flowers-II");
check(mod.titleFromUrl("https://www.deviantart.com/radianteld/art/Beach-Flowers-II-773429072") === "Beach Flowers II", "标题 = Beach Flowers II");
check(mod.slugFromUrl("https://example.com/x") === "", "非作品地址返回空");
check(mod.titleFromUrl("", "Fallback Name") === "Fallback Name", "无 slug 时用兜底名");

const out = [];

for (const c of cases) {
  console.log("\n=== " + c.name + " ===");
  if (!c.file || !fs.existsSync(c.file)) {
    console.log("  ! 缺少页面样本：" + c.file);
    failures += 1;
    continue;
  }
  const html = fs.readFileSync(c.file, "utf8");
  const fakeDoc = { querySelectorAll: () => [{ textContent: html }] };
  const parsedState = mod.readInitialState(fakeDoc);
  check(!!parsedState && !!parsedState.state, "读到 __INITIAL_STATE__");
  if (!parsedState || !parsedState.state) continue;

  const parsed = mod.pickDeviation(parsedState.state, c.id, c.url);
  check(!!parsed, "在实体表里找到目标作品 " + c.id);
  if (!parsed) continue;
  check(parsed.id === c.id, "作品 id 是 " + c.id + "（不是相关作品）");

  const model = mod.buildItems(parsed, { prefix: true });
  check(String(model.author).toLowerCase() === c.expect.author, "作者 = " + model.author);
  check(model.isMultiMedia === c.expect.multi, "多图标记 = " + model.isMultiMedia);
  check(model.items.length === c.expect.items, "文件行数 = " + model.items.length + "（期望 " + c.expect.items + "）");

  const names = [];
  for (const item of model.items) {
    const best = item.options[0];
    check(!!best, item.label + " 有可下载版本");
    if (!best) continue;
    check(/^https:\/\/[^\s]+$/.test(best.url), item.label + " URL 形状正常");
    check(!/undefined|null/.test(best.url), item.label + " URL 不含 undefined/null");
    check(!!(best.width && best.height), item.label + " 有尺寸 " + best.width + "×" + best.height);
    const fname = mod.fileNameFor(item, best);
    check(/^[^\\/:*?"<>|]+$/.test(fname), item.label + " 文件名合法：" + fname);
    names.push(fname);
    out.push({
      case: c.name, label: item.label, quality: best.quality, note: best.note,
      width: best.width, height: best.height, bytes: best.bytes,
      filename: fname, url: best.url, altCount: item.options.length
    });
  }
  if (c.names) {
    check(JSON.stringify(names) === JSON.stringify(c.names), "文件名与预期一致\n      实际：" + names.join(" / "));
  }
}

fs.writeFileSync(path.join(__dirname, "items.json"), JSON.stringify(out, null, 2));
console.log("\n结果已写入 items.json，共 " + out.length + " 条");
console.log(failures === 0 ? "\n全部通过" : "\n失败 " + failures + " 项");
process.exit(failures === 0 ? 0 : 1);
