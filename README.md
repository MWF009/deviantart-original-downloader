# DeviantArt 原图下载器

脚本猫（ScriptCat）用户脚本。在 DeviantArt 作品页下载**作者上传的原文件**（多图作品的每个变体单独下），画廊 / 收藏页可整页批量。

装好脚本猫后点这里安装 → **[deviantart-original-downloader.user.js](https://raw.githubusercontent.com/MWF009/deviantart-original-downloader/main/deviantart-original-downloader.user.js)**

## 装

1. 装脚本猫（ScriptCat）：<https://docs.scriptcat.org/>。
2. 打开上面的安装链接，在脚本猫里确认安装。
3. 打开任意作品页，右下角出现面板。

## 文件名

从作品地址取标题：`…/art/Beach-Flowers-II-773429072` → `Beach Flowers II.jpg`。

- 单图 → `标题.jpg`
- 多图作品会把每个变体都下下来，文件名各自区分、不会撞。
- 设置里可加作者前缀 → `radianteld_Beach Flowers II.jpg`

面板每行下面显示最终文件名，下载前看得到。

## 批量下载

打开一屏很多张小缩略图的列表页（作者的画廊、收藏夹、收藏集——网址里带 gallery / favourites / collection 字样），右下角面板会变成批量模式：

- 「加载更多」：滚到底，把新出现的作品收进来。
- 「自动翻到底」：一直滚，直到全部加载完。
- 「下载本轮（N）」：开始整批下载。

## 设置

| 项 | 默认 | 说明 |
|---|---|---|
| 文件名加作者前缀 | 关 | 打开 → `radianteld_Beach Flowers II.jpg` |
| 按作者/画廊建子文件夹 | 关 | 存到 `DeviantArt/<作者>/<画廊>/` |
| 只下原文件 | 关 | 只要作者上传的原文件，不要站方压缩过的版本 |
| 旁挂元数据 .json | 关 | 下载时顺带存一个同名 .json，记标题/作者/日期/标签 |
| 下载间隔 | 900 毫秒 | 两个文件之间 |
| 每页最多处理几张 | 30 | 批量下载，上限 200 |

两个提醒：打开子文件夹后，脚本猫设置里若勾了「每次询问保存位置」会逐文件弹窗，记得关掉；下载过的作品会标灰跳过，可在菜单里清空记录（换浏览器会丢）。

出问题时，菜单里「复制诊断信息」复制一份发给作者即可。

## License

MIT。脚本只取站方已公开提供的文件，版权归原作者。
