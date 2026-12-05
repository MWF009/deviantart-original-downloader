// 元数据旁挂：buildItems 提取标题/作者/日期/浏览数，extractTags 宽松取标签
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const m = require(path.join(__dirname, "..", "deviantart-original-downloader.user.js"));

// 1. 从真实 fixture 提元数据
const html = fs.readFileSync(path.join(__dirname, "fixtures", "plain.html"), "utf8");
const state = m.readStateFromHtmlText(html).state;
const id = Object.keys(state["@@entities"].deviation)[0];
const parsed = m.pickDeviation(state, id, null);
const model = m.buildItems(parsed, { prefix: false });
const meta = m.metadataFor(model);

assert.strictEqual(meta.title, "Texture Tutorial", "标题");
assert.strictEqual(meta.author, "Sadir89", "作者");
assert.strictEqual(meta.deviationId, "98704966", "作品 id");
assert.ok(/^https:\/\//.test(meta.url), "链接");
assert.ok(meta.publishedTime, "发布日期");
assert.ok(meta.stats && meta.stats.views > 0, "浏览数");

// 2. extractTags 宽松探测
assert.deepStrictEqual(m.extractTags({}, { tags: [{ name: "a" }, { tag_name: "b" }, "c"] }), ["a", "b", "c"], "对象/字符串混合");
assert.deepStrictEqual(m.extractTags({}, {}), [], "无 tags 返回空数组");
assert.deepStrictEqual(m.extractTags({ tags: "不是数组" }, {}), [], "非数组返回空数组");

console.log("全部通过：元数据提取 + 标签宽松探测");
