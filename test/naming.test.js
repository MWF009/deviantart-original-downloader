// 命名去重 + 登录状态解析（2.11.0 的两个修复点）
const mod = require("../deviantart-original-downloader.user.js");

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures += 1; console.log("  ✗ " + msg); }
  else console.log("  ✓ " + msg);
}

// ── 1. 变体文件名为纯数字时，名字不能塌成同一个 ──
function makeMedia(pretty) {
  return {
    baseUri: "https://images-wixmp-ed30a86b8c4ca887773594c2.wixmp.com/f/x/" + pretty + ".jpg",
    prettyName: pretty,
    token: ["tok"],
    types: [{ t: "full", w: 1000, h: 1500 }]
  };
}

const dev = {
  deviationId: 111,
  url: "https://www.deviantart.com/someone/art/Tina-Shower-111",
  title: "Tina Shower",
  isDownloadable: false,
  media: makeMedia("tina_shower_by_someone_dabc123")
};
const ext = {
  additionalMedia: [
    { position: 1, filename: "1.jpg", media: makeMedia("v1"), width: 1000, height: 1500 },
    { position: 2, filename: "2.jpg", media: makeMedia("v2"), width: 1000, height: 1500 },
    { position: 3, filename: "IMG_7964.jpeg", media: makeMedia("v3"), width: 1000, height: 1500 }
  ]
};
const user = { username: "someone" };

const model = mod.buildItems({ id: "111", dev: dev, ext: ext, user: user }, { prefix: false });
const names = model.items.map((it) => mod.fileNameFor(it, it.options[0]));
console.log("=== 变体命名 ===");
names.forEach((n) => console.log("    " + n));
check(new Set(names).size === names.length, "文件名两两不同（" + names.length + " 个）");
check(names[0] === "Tina Shower.jpg", "主图仍是标题：" + names[0]);
check(names[1] === "Tina Shower 1.jpg", "数字原名的变体用序号：" + names[1]);
check(names[3] === "Tina Shower IMG 7964.jpg", "有可读原名的变体保留原名：" + names[3]);

// ── 2. 撞名兜底：两个变体都叫同一名字时补序号 ──
const dev2 = Object.assign({}, dev, { deviationId: 222, url: "https://www.deviantart.com/someone/art/Dup-222" });
const ext2 = {
  additionalMedia: [
    { position: 1, filename: "cover.jpg", media: makeMedia("c1"), width: 800, height: 800 },
    { position: 2, filename: "cover.jpg", media: makeMedia("c2"), width: 800, height: 800 }
  ]
};
const model2 = mod.buildItems({ id: "222", dev: dev2, ext: ext2, user: user }, { prefix: false });
const names2 = model2.items.map((it) => mod.fileNameFor(it, it.options[0]));
console.log("=== 撞名兜底 ===");
names2.forEach((n) => console.log("    " + n));
check(new Set(names2).size === names2.length, "撞名被拆开（" + names2.join(" / ") + "）");

// ── 3. 登录状态：从 __INITIAL_STATE__ 的 @@publicSession 读出来 ──
const fakeState = {
  "@@publicSession": {
    isLoggedIn: true,
    csrfToken: "csrf-abc",
    user: { username: "radianteld" }
  },
  "@@HEAD": {}
};
const json = JSON.stringify(fakeState);
const escaped = json.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const html =
  "<scr" + "ipt>window.__INITIAL_STATE__ = JSON.parse(\"" + escaped + "\");</scr" + "ipt>" +
  "<scr" + "ipt>window.__CSRF_TOKEN__ = 'csrf-abc'</scr" + "ipt>";

const parsed = mod.readStateFromHtmlText(html);
console.log("=== 登录状态解析 ===");
check(!!parsed.state, "HTML 文本里读到了 state");
check(!!parsed.session && parsed.session.isLoggedIn === true, "isLoggedIn = true");
check(parsed.session.username === "radianteld", "username = " + (parsed.session && parsed.session.username));
check(parsed.csrf === "csrf-abc", "csrf = " + parsed.csrf);

const anon = mod.readStateFromHtmlText(
  "<scr" + "ipt>window.__INITIAL_STATE__ = JSON.parse(\"" +
  JSON.stringify({ "@@publicSession": { isLoggedIn: false, user: { username: "anonymous" } } }).replace(/\"/g, '\\"') +
  "\");</scr" + "ipt>"
);
check(anon.session && anon.session.isLoggedIn === false, "未登录能识别成 false");

// ── 4. 该不该自己重抓页面 ──
console.log("=== 需要重抓页面的判断 ===");
check(mod.wantsFreshRead({ dev: { isDownloadable: true }, ext: {} }) === true, "可下载但没链接 → 重抓");
check(mod.wantsFreshRead({ dev: { isMature: true }, ext: {} }) === true, "成人内容没链接 → 重抓");
check(mod.wantsFreshRead({ dev: { isDownloadable: true }, ext: { download: { url: "https://x/y.jpg" } } }) === false, "已有链接 → 不重抓");
check(mod.wantsFreshRead({ dev: {}, ext: {} }) === false, "既不可下载也不成人 → 不重抓");

console.log(failures === 0 ? "\n全部通过" : "\n失败 " + failures + " 项");
process.exit(failures === 0 ? 0 : 1);
