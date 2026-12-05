# DeviantArt 原图下载器

脚本猫 / 篡改猴用户脚本。在 DeviantArt 作品页取**作者上传的原文件**（多图作品的每个变体单独取），在画廊 / 收藏页可整页批量。

装好脚本管理器后点这里安装 → **[deviantart-original-downloader.user.js](https://raw.githubusercontent.com/MWF009/deviantart-original-downloader/main/deviantart-original-downloader.user.js)**

## 装

1. 装一个脚本管理器：[脚本猫（ScriptCat）](https://docs.scriptcat.org/) 或 篡改猴（Tampermonkey）。
2. 打开上面那条安装链接，在脚本管理器里确认安装即可（也可以手动新建脚本，把 `deviantart-original-downloader.user.js` 的内容贴进去保存）。
3. 打开作品页，右下角出现面板。

## 文件名

从作品地址里取标题段：

```
https://www.deviantart.com/radianteld/art/Beach-Flowers-II-773429072
                                              └────┬────┘
                                             Beach Flowers II
```

- 单图作品 → `Beach Flowers II.jpg`
- 多图作品：主图就是标题，变体是「标题 + 它自己的原始文件名」，全部用空格分隔，不加序号：
  `DOA Kasumi Shuriken Romance.jpg`
  `DOA Kasumi Shuriken Romance Kasumi Night Y.jpg`
  `DOA Kasumi Shuriken Romance Kasumi Night Z.jpg`
- 原始文件名里的下划线和横杠一律换成空格（`1___10_Brushes` → `1 10 Brushes`）。
- 原始文件名是**纯数字**（`1.jpg`、`2.png`）时没有可读词可留，改用变体序号：`DOA Tina Shower Back 2.jpg`。
- 万一还是撞名（两个变体同名），后面的补序号：`Dup cover.jpg` / `Dup cover 2.jpg`。
- 设置里可打开「加作者前缀」→ `radianteld_Beach Flowers II.jpg`

面板每行下面会直接显示最终文件名，下载前就看得到。

## 三个质量等级

| 标记 | 来源 | 说明 |
|---|---|---|
| `作者原文件` | `download.url` | 作者上传的原始文件，受 DA 每周配额限制，需登录 |
| `原尺寸` | `types[].fullview`（无变换） | 未经重采样，像素与作者上传一致 |
| `重采样` | `types[].fullview`（带 `/v1/...`） | 站方重新编码/缩过，作者没开放下载时只能到此 |
| `模糊图` | 变换路径里带 `blur_数字` | 成人内容且当前未登录/未开成人内容，拿到的是打码图 |

## 为什么有些图特别糊

DA 对 `isMature` 的作品会给未登录、或没开「显示成人内容」的访客**打码**：所有尺寸的 URL 里都带 `blur_171` 这种参数，连正文里那张 `<img>` 也是。这种糊不是分辨率问题，是服务器直接加了模糊，任何下载工具都拿不到清晰版——只能登录并开启成人内容后重新取一次。脚本会检测 `blur_`，优先选清晰版本，全都带 blur 时在面板顶标红说明。

**关键事实**：作者没勾「允许下载」的作品，原文件**任何人**都拿不到——直接请求原始 `baseUri` 返回 403（实测）。这时面板会写「作者未开放原文件下载」并给出站方能给的最大尺寸，而不是假装拿到了原图。

## 画廊批量

在 `/gallery/`、`/favourites/`、`/collection/` 页，面板变成队列：

> 作品地址后面的 `?file=1` 之类只是「查看器打开第几个文件」，面板会把这件作品的所有文件都列出来。
>
1. 列出页面已经渲染出来的作品（打开时通常只有前 20~24 张）。
2. 「加载更多」：滚到底 + 等加载，把新出现的作品收进来；「自动翻到底」：连滚 40 轮直到不再增加。
3. 「下载原图（N）」→ 逐个读 `/_puppy/dadeviation/init` 拿原文件链接 → 下载 → 下一个。超过「每页最多处理几张」（默认 30）的部分这轮不处理，改大即可（上限 200）。
3. 每行显示「读取中 / 下载 N 个文件 / 完成 / 失败(原因)」，可随时「停止」。
4. 读不到原文件链接时（网络被限速等），会用列表里已有的图片数据兜底，并在行上注明。

## 修掉的坑

- **卡在「下载中」**：原来只有 `GM_xmlhttpRequest` 的 timeout，`GM_download` 一旦不回调和就一直挂着。现在两条路都有 60 秒超时、外层再包一层 watchdog、失败重试一次；面板显示「下载中 12s」，不会像卡死。
- **错误页被当图片存**：DA 未登录/配额满时返回 HTML，现在按 Content-Type 和首字节判定，直接报「服务器返回网页而不是文件」。
- **CSRF**：init 接口必须带当前页面的 `__CSRF_TOKEN__`，跨页复用的旧 token 会 400。
- **选错作品**：`@@entities.deviation` 里塞了几十张「相关作品」，按页面地址里的 id 精确取，不取第一个。
- **面板不出来**：DA 页面常有几个第三方资源卡住，`document-idle` 迟迟不触发。改成 `document-end`，并且 4 秒兜底启动。
- **只认 24 张**：原来只读 `__INITIAL_STATE__` 的 stream，滚动加载出来的拿不到。现在同时扫 DOM 里的作品链接，按 id 合并去重。
- **文件名变成一串 UUID**（2.11.0）：原文件地址（`/download/…`）以前优先走 `GM_download`，而脚本猫在 Edge 上会把传进去的 `name` 丢掉，直接按 CDN 地址存成 `1e13cab9-….jpg`。现在只有打开「按作者建子文件夹」时才走 `GM_download`，其它一律整块拉 + `<a download>` 存盘，名字由脚本给。
- **同一张图存了好几份**（2.11.0）：`GM_download` 报错时文件其实已经下完，再兜底整块拉就多存一份，文件名还带 `(1)`、`(2)`。现在 `GM_download` 只试一次、不重试，整块拉才是主路。
- **每次都要按 F5 才显示登录状态**（2.11.0）：从别的页面点进作品页（DA 是 SPA 跳转）时，页面里那份 `__INITIAL_STATE__` 还是上一页的，而 `init` 接口又不带登录态，面板就以为你没登录。现在面板会自己重抓一次当前页面的 HTML（等价于 F5，60 秒内只抓一次），并从 `@@publicSession` 读 `isLoggedIn` / 用户名，直接显示在面板顶上。

## 设置（脚本猫「设置」页）

| 项 | 默认 | 说明 |
|---|---|---|
| 文件名加作者前缀 | 关 | 打开 → `radianteld_Beach Flowers II.jpg` |
| 按作者/画廊建子文件夹 | 开 | 存到 `DeviantArt/<作者>/<画廊>/`；关掉就平铺 |
| 重下已经下过的 | 关 | 关着时，以前下过的作品标灰「已下过」并跳过 |
| 只下原文件 | 关 | 打开后跳过重采样版本 |
| 下载间隔 | 900 ms | 两个文件之间 |
| 每页最多处理几张 | 30 | 画廊批量 |
| 批量读取间隔 | 600 ms | 两张作品之间读数据 |

菜单里还有「复制诊断信息」：出问题时复制一份（版本 / 登录态 / 当前作品 / 上一轮结果）发给作者，方便定位。

## 子文件夹与去重

- 目录格式：`DeviantArt/<作者>/<画廊>/<标题>.jpg`；画廊子文件夹页会多一层文件夹名。
- 建目录只能走浏览器下载接口（`GM_download`），所以**打开子文件夹后下载改走 `GM_download`**。如果脚本猫设置里勾了「每次询问保存位置」，会逐文件弹窗，记得关掉。
- 下载过的作品 id 记在脚本存储（上限 4000 条，最旧的自动淘汰），跨会话有效。菜单里有「清空下载记录」。

## 原理

作品数据在两个地方：

1. 页面 HTML 里 `window.__INITIAL_STATE__ = JSON.parse("…")`（手动反转义，不 eval）。
2. `GET /_puppy/dadeviation/init?deviationid=…&username=…&type=art&include_session=false&csrf_token=…` —— 匿名也能读，且带 `extended.download` 原文件地址与 `extended.additionalMedia`（多图变体）。

`media.types[]`：`c` 为空 = 未变换的原尺寸；有 `c` = 重采样（`/v1/crop/`、`/v1/fit/` 会改构图，跳过）；`token[]` 是分级访问令牌，`types[].r` 指出用第几个。

登录状态在 `__INITIAL_STATE__` 的 `@@publicSession` 里（`isLoggedIn`、`user.username`、`csrfToken`）。SPA 跳转后页面里那份状态是旧的、`init` 接口又不带登录态，所以面板发现「本该有原文件却没有」时会自己 GET 一次当前地址（带 `Cache-Control: no-cache` 和 `_daod=时间戳`，60 秒内复用），拿到服务器现在给的那份 SSR 数据。

## 测试

```
node test/parse.test.js      # 三份真实页面 → 7 个文件，校验 id/尺寸/文件名
node test/naming.test.js     # 变体命名去重 + @@publicSession 登录状态 + 重抓页面的判断
python test/verify-urls.py   # 真下载 7 个 URL，比对字节数与像素
```

`test/fixtures/` 是 2026-08/09/10 的 Wayback 快照（普通作品 / 可下载作品 / 多图作品）。

面板本身也能离线看：`python test/make_harness.py` 把一份真实 `__INITIAL_STATE__` 拼成本地页面，`python test/serve_harness.py` 起在 8765，用浏览器打开 `/radianteld/art/<任意作品>` 就能看渲染效果（`make_harness2.py` / `serve_harness2.py` 是「已登录 + 有原文件」的版本，8766）。

## 已知缺口（下次可以接着做，按价值排）

1. ~~配额耗尽后整轮静默降级~~ **已做（2.10.0）**：设置里「配额用完就停」默认开——某张作品读出来 `quotaRemaining === 0` 且拿不到原文件时，本轮停在这里，行上写「配额已用完，停」，收尾报「N 张只有重采样 · 配额用完提前停」。关掉这个开关就继续降级下载。
2. **模糊判定只认路径里的 `blur_`**：如果 DA 改用 token 里的 `blur` claim（正文 `<img>` 也可能只带 token），现在会漏判成正常图。
3. **收藏夹 / collection 页没实测**：`collectPageDeviations` 对 `/favourites/` 用的是同一套 stream 解析，只在 `/gallery/` 上验过。收藏夹有自己的滚动容器，`window.scrollTo` 可能滚不动。
4. **完成判定偏松**：整块下载那条路在 `a.click()` 之后就算成功，文件被浏览器拦下/取消也会标绿。`GM_download` 那条有 `onload`，blob 那条没有。
5. ~~同名作品会撞名~~ **已做（2.12.0）**：跨作品同名时脚本自己补序号，不再靠浏览器加 `(1)`（作品内部撞名 2.11.0 已修）。
6. **视频作品 (`types[].b`) 没实测**：代码有分支，没跑过真实视频 deviation。
7. ~~文学/日记类作品直接跳过~~ **已做（2.12.0）**：这类作品现在明确提示「没有可下载的图片/视频/文档」，不再被误报成「未开放原文件下载」。

## 和同类工具比缺的

- `gallery-dl` 那种**清单式队列**（每次跑完写一份 manifest，中断后按清单续），现在的续跑靠脚本存储里的 id 表，换浏览器就没了。
- **元数据旁挂**（`.json` 存标题/作者/发布日/tags），适合以后整理。
- **按 gallery 分目录**——做过，又因为要改走 `GM_download` 而默认关掉了。

## License

MIT，见 [LICENSE](LICENSE)。

脚本只取 DeviantArt 站方已经提供给访客的文件——作者没开放下载的作品，它不会（也做不到）绕过限制。下载下来的作品版权仍归作者，请遵守 DeviantArt 的使用条款。
