// ==UserScript==
// @name         DeviantArt 原图下载器（原文件 / 多图变体 / 画廊批量）
// @namespace    https://github.com/MWF009/deviantart-original-downloader
// @version      2.13.1
// @description  在 DeviantArt 下载作者上传的原文件：作品页取 download 原图，多图作品的每个变体单独取；画廊/收藏页可整页批量
// @author       MWF009
// @license      MIT
// @homepageURL  https://github.com/MWF009/deviantart-original-downloader
// @supportURL   https://github.com/MWF009/deviantart-original-downloader/issues
// @downloadURL  https://raw.githubusercontent.com/MWF009/deviantart-original-downloader/main/deviantart-original-downloader.user.js
// @updateURL    https://raw.githubusercontent.com/MWF009/deviantart-original-downloader/main/deviantart-original-downloader.user.js
// @match        https://www.deviantart.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        CAT_userConfig
// @grant        window.onurlchange
// @connect      www.deviantart.com
// @connect      deviantart.com
// @connect      wixmp.com
// @noframes
// @run-at       document-end
// ==/UserScript==

/* ==UserConfig==
save:
  prefix:
    title: 文件名加作者前缀
    description: 关掉就是「Beach Flowers II.jpg」；打开是「radianteld_Beach Flowers II.jpg」
    type: checkbox
    default: false
  onlyOriginal:
    title: 只下原文件
    description: 打开后，拿不到作者原文件的条目直接跳过，不下载重采样版本
    type: checkbox
    default: false
  delay:
    title: 下载间隔
    description: 两个文件之间等多久（毫秒）
    type: number
    default: 900
    min: 0
    max: 10000
    unit: ms
  folder:
    title: 按作者/画廊建子文件夹
    description: 默认关。打开会存到 DeviantArt/<作者>/<画廊>/，但会改用浏览器下载接口
    type: checkbox
    default: false
  metadata:
    title: 旁挂元数据 .json
    description: 下载作品时顺带存一个同名 .json，记录标题、作者、发布日期、标签
    type: checkbox
    default: false
batch:
  limit:
    title: 每页最多处理几张
    type: number
    default: 30
    min: 1
    max: 200
  redownload:
    title: 重下已经下过的
    description: 关着的话，以前下载过的作品会标「已下过」并跳过
    type: checkbox
    default: false
  stopOnQuota:
    title: 配额用完就停
    description: 原文件配额耗尽时停止本轮，不继续下载重采样版；关掉则继续
    type: checkbox
    default: true
  fetchDelay:
    title: 批量读取间隔
    description: 两张作品之间读数据的间隔（毫秒），太密集会被限速
    type: number
    default: 600
    min: 0
    max: 10000
    unit: ms
ui:
  autoShow:
    title: 进入页面时自动展开
    type: checkbox
    default: true
==/UserConfig== */

(function () {
  "use strict";

  var LOG = "[DA原图]";
  var TIMEOUT_FETCH = 60000; // 单次下载 60 秒
  var TIMEOUT_INIT = 20000; // 读作品数据 20 秒

  // ──────────────────────────────────────────────────────────
  // 一、纯数据层（可在 Node 里测）
  // ──────────────────────────────────────────────────────────

  function unescapeJsString(src) {
    var out = "";
    var i = 0;
    var n = src.length;
    while (i < n) {
      var ch = src.charAt(i);
      if (ch !== "\\") {
        out += ch;
        i += 1;
        continue;
      }
      var nx = src.charAt(i + 1);
      if (nx === "u") {
        out += String.fromCharCode(parseInt(src.substr(i + 2, 4), 16));
        i += 6;
        continue;
      }
      switch (nx) {
        case "n": out += "\n"; break;
        case "r": out += "\r"; break;
        case "t": out += "\t"; break;
        case "b": out += "\b"; break;
        case "f": out += "\f"; break;
        default: out += nx;
      }
      i += 2;
    }
    return out;
  }

  function extractEscapedJson(src, marker) {
    var start = src.indexOf(marker);
    if (start < 0) return null;
    var i = start + marker.length;
    var out = "";
    while (i < src.length) {
      var ch = src.charAt(i);
      if (ch === "\\") {
        out += src.charAt(i) + src.charAt(i + 1);
        i += 2;
        continue;
      }
      if (ch === '"') return out;
      out += ch;
      i += 1;
    }
    return null;
  }

  /** 从一段 HTML 文本里取出 __INITIAL_STATE__、CSRF 令牌与登录状态 */
  function readStateFromHtmlText(text) {
    var out = { state: null, csrf: "", session: null };
    text = String(text || "");
    if (!text) return out;

    var ci = text.indexOf("__CSRF_TOKEN__ = '");
    if (ci >= 0) {
      var cs = ci + "__CSRF_TOKEN__ = '".length;
      var ce = text.indexOf("'", cs);
      if (ce > cs) out.csrf = text.substring(cs, ce);
    }

    var escaped = extractEscapedJson(text, '__INITIAL_STATE__ = JSON.parse("');
    if (escaped) {
      try {
        out.state = JSON.parse(unescapeJsString(escaped));
      } catch (err) {
        console.error(LOG, "解析 __INITIAL_STATE__ 失败", err);
      }
    }
    out.session = sessionFrom(out.state);
    if (!out.csrf && out.session && out.session.csrf) out.csrf = out.session.csrf;
    return out;
  }

  /** DA 把登录状态放在 @@publicSession：isLoggedIn / user.username / csrfToken */
  function sessionFrom(state) {
    var s = state && state["@@publicSession"];
    if (!s || typeof s !== "object") return null;
    var user = s.user || {};
    return {
      isLoggedIn: !!s.isLoggedIn,
      username: user.username || "",
      csrf: s.csrfToken || ""
    };
  }

  /** 从页面里的内联脚本取出 __INITIAL_STATE__ 与 CSRF 令牌 */
  function readInitialState(doc) {
    var scripts = doc.querySelectorAll("script:not([src])");
    var text = "";

    for (var i = 0; i < scripts.length; i++) {
      var t = (scripts[i] && scripts[i].textContent) || "";
      if (t.indexOf("__INITIAL_STATE__") >= 0 || t.indexOf("__CSRF_TOKEN__") >= 0) text += "\n" + t;
    }
    var out = readStateFromHtmlText(text);
    // 极端兜底：状态被拼进别的节点时，扫整页文本
    if (!out.state && !out.csrf && doc.documentElement) {
      out = readStateFromHtmlText(doc.documentElement.textContent || "");
    }
    return out;
  }

  function pickDeviation(state, wantId, loc) {
    var ent = (state && state["@@entities"]) || {};
    var devs = ent.deviation || {};
    var exts = ent.deviationExtended || {};
    var extIds = Object.keys(exts);

    var id = wantId ? String(wantId) : extIds.length ? extIds[0] : null;
    var dev = id ? devs[id] : null;
    var ext = id ? exts[id] : null;

    if (!dev && extIds.length) {
      id = String(extIds[0]);
      dev = devs[id] || null;
      ext = exts[id] || null;
    }
    if (!dev && loc) {
      var here = String(loc).split("?")[0].split("#")[0];
      var keys = Object.keys(devs);
      for (var i = 0; i < keys.length; i++) {
        var d = devs[keys[i]];
        if (d && d.url && String(d.url).split("?")[0].split("#")[0] === here) {
          id = keys[i];
          dev = d;
          ext = exts[id] || null;
          break;
        }
      }
    }
    if (!dev) return null;

    var user = null;
    if (dev.author && typeof dev.author === "object") user = dev.author;
    else if (ent.user && ent.user[dev.author]) user = ent.user[dev.author];

    return { id: String(dev.deviationId || id), dev: dev, ext: ext || {}, user: user || {} };
  }

  /** 把 init 接口的返回包成和 __INITIAL_STATE__ 一样的形状 */
  function stateFromInitApi(json) {
    var dev = (json && json.deviation) || json;
    if (!dev) return null;
    var id = String(dev.deviationId);
    var ext = dev.extended || dev.deviationExtended || dev;

    var userTable = {};
    var author = dev.author;
    if (author && typeof author === "object") {
      if (author.userId) userTable[author.userId] = author;
      dev.author = author.userId;
    }
    var devTable = {}; devTable[id] = dev;
    var extTable = {}; extTable[id] = ext;
    return { "@@entities": { deviation: devTable, deviationExtended: extTable, user: userTable } };
  }

  function toInt(v) {
    var n = parseInt(v, 10);
    return isFinite(n) ? n : null;
  }

  function extFromUrl(url) {
    if (!url) return "";
    var m = String(url).split("?")[0].split("#")[0].match(/\.([a-zA-Z0-9]{1,6})$/);
    return m ? m[1].toLowerCase() : "";
  }

  function withToken(url, tokens, index) {
    if (!url) return "";
    var tok = tokens && index >= 0 && tokens[index] ? tokens[index] : "";
    return tok ? url + (url.indexOf("?") >= 0 ? "&" : "?") + "token=" + tok : url;
  }

  /**
   * 一个 media 能给到的所有版本，按「越原始越前」排：
   *   original  作者上传的原文件（download.url，只有主作品有）
   *   fullview  未经重采样的原尺寸文件
   *   resampled 站方重采样后的最大图
   */
  function candidatesFromMedia(media) {
    var list = [];
    if (!media || !media.baseUri) return list;

    var types = media.types || [];
    var tokens = media.token || [];
    var pretty = media.prettyName || "";
    var bestRaw = null, bestScaledClean = null, bestScaledBlur = null, bestVideo = null, bestDoc = null;

    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      if (t.b) {
        if (!bestVideo || (t.h || 0) > (bestVideo.h || 0)) bestVideo = t;
        continue;
      }
      if (t.s) {
        // 静态地址一般是 pdf/zip 之类；200×200 那种占位图不算
        var docExt = extFromUrl(t.s);
        if (/^(pdf|zip|psd|txt|epub|cbz|cbr|rar|7z)$/.test(docExt) || (t.h || 0) >= 600) {
          if (!bestDoc || (t.h || 0) > (bestDoc.h || 0)) bestDoc = t;
        }
        continue;
      }
      if (!t.c) {
        if (!bestRaw || (t.h || 0) > (bestRaw.h || 0)) bestRaw = t;
        continue;
      }
      if (t.c.indexOf("/v1/crop/") >= 0 || t.c.indexOf("/v1/fit/") >= 0) continue;

      var blurry = /blur_\d/.test(t.c);
      var cand = { w: t.w, h: t.h, c: t.c, r: t.r, blurred: blurry };
      if (blurry) {
        if (!bestScaledBlur || (cand.h || 0) > (bestScaledBlur.h || 0)) bestScaledBlur = cand;
      } else if (!bestScaledClean || (cand.h || 0) > (bestScaledClean.h || 0)) {
        bestScaledClean = cand;
      }

      var ss = t.ss || [];
      for (var j = 0; j < ss.length; j++) {
        var sub = ss[j];
        if (!sub.c) continue;
        var subBlur = /blur_\d/.test(sub.c);
        var subCand = { w: sub.w, h: sub.h, c: sub.c, r: t.r, blurred: subBlur };
        if (subBlur) {
          if (!bestScaledBlur || (subCand.h || 0) > (bestScaledBlur.h || 0)) bestScaledBlur = subCand;
        } else if (!bestScaledClean || (subCand.h || 0) > (bestScaledClean.h || 0)) {
          bestScaledClean = subCand;
        }
      }
    }

    // 清晰版优先；只有打码版时才退回打码版（并标明）
    var bestScaled = bestScaledClean || bestScaledBlur;

    if (bestRaw) {
      list.push({
        quality: "fullview",
        note: "原尺寸",
        width: bestRaw.w,
        height: bestRaw.h,
        bytes: toInt(bestRaw.f),
        url: withToken(media.baseUri, tokens, bestRaw.r),
        ext: extFromUrl(media.baseUri)
      });
    }
    if (bestScaled) {
      var scaledUrl = media.baseUri + String(bestScaled.c).split("<prettyName>").join(pretty);
      list.push({
        quality: "resampled",
        note: bestScaled.blurred ? "模糊图（需登录/开成人内容）" : "重采样",
        blurred: !!bestScaled.blurred,
        width: bestScaled.w,
        height: bestScaled.h,
        bytes: null,
        url: withToken(scaledUrl, tokens, bestScaled.r),
        ext: extFromUrl(scaledUrl)
      });
    }
    if (bestVideo) {
      list.push({
        quality: "video",
        note: "视频",
        width: bestVideo.w,
        height: bestVideo.h,
        bytes: toInt(bestVideo.f),
        url: withToken(bestVideo.b, tokens, bestVideo.r),
        ext: extFromUrl(bestVideo.b)
      });
    }
    if (bestDoc) {
      list.push({
        quality: "document",
        note: "文档",
        width: bestDoc.w,
        height: bestDoc.h,
        bytes: toInt(bestDoc.f),
        url: bestDoc.s,
        ext: extFromUrl(bestDoc.s) || (media.type || "")
      });
    }
    return list;
  }

  function sanitizeName(name) {
    return String(name == null ? "" : name)
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
      .replace(/\s+/g, " ")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, 90);
  }

  /** 变体原始文件名 → 可读词：1___10_Brushes.jpg → 1-10-Brushes；纯数字/空则不要 */
  function stemFromFilename(name) {
    if (!name) return "";
        var base = String(stripExt(name)).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    base = sanitizeName(base);
    if (!base || /^[0-9]+$/.test(base)) return "";
    return base.length > 24 ? base.slice(0, 24).replace(/-+$/, "") : base;
  }

function stripExt(name) {
    return String(name || "").replace(/\.[a-zA-Z0-9]{1,6}$/, "");
  }

  /** 从作品地址里取出 slug：…/art/Beach-Flowers-II-773429072 → "Beach-Flowers-II" */
  function slugFromUrl(url) {
    if (!url) return "";
    var m = String(url).match(/\/(?:art|view)\/([^/?#]+?)-(\d+)\/?(?:[?#].*)?$/);
    if (!m) return "";
    var slug = m[1];
    try { slug = decodeURIComponent(slug); } catch (e) {}
    return slug;
  }

  /** 从 prettyName 里取英文题名：beach_flowers_ii_by_radianteld_d773h4o → "beach flowers ii" */
  function asciiTitleFromPretty(pretty) {
    if (!pretty) return "";
    var s = String(pretty).replace(/\.[a-zA-Z0-9]{1,5}$/, "");
    s = s.replace(/_by_[a-zA-Z0-9-]+_[a-zA-Z0-9]+$/i, "");
    s = s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    if (/[^\u0000-\u007f]/.test(s)) return "";
    return s.split(" ").map(function (w, i) {
      if (/^(ii|iii|iv|vi|vii|viii)$/i.test(w)) return w.toUpperCase();
      if (i > 0 && /^(and|of|the|by|in|on|at|to|for|with|a|an)$/i.test(w)) return w.toLowerCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(" ");
  }

  /**
   * slug → 可读标题："Beach-Flowers-II" → "Beach Flowers II"
   * 中文界面下 DA 可能把 slug / 标题机翻成中文（"死于Kasumi手里剑Romance" 这种），
   * 这时改从 prettyName 取英文原名，保证同一件作品的每一行用同一个标题。
   */
  function titleFromUrl(url, fallback, prettyName) {
    var slug = slugFromUrl(url);
    var t = slug ? slug.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() : "";
    if (t && /[^\u0000-\u007f]/.test(t)) t = asciiTitleFromPretty(prettyName);
    if (!t) t = asciiTitleFromPretty(prettyName) || String(fallback || "");
    return sanitizeName(t);
  }

  /** 从 dev / extended 里宽松地取标签：结构不对就返回空数组，不报错 */
  function extractTags(dev, ext) {
    var tags = (ext && ext.tags) || (dev && dev.tags);
    if (!Array.isArray(tags)) return [];
    return tags.map(function (t) {
      if (typeof t === "string") return t;
      if (t && typeof t === "object") return t.name || t.tag_name || t.tagName || t.text || "";
      return "";
    }).filter(Boolean);
  }

  /**
   * 一张作品 → 若干可下载条目。
   * 主作品优先取 download.url（作者原文件，配额允许时）；
   * 变体优先取 additionalMedia 自带的 download，其次原尺寸，最后重采样。
   */
  function buildItems(parsed, opts) {
    opts = opts || {};
    var prefixAuthor = opts.prefix !== false;
    var dev = parsed.dev || {};
    var ext = parsed.ext || {};
    var user = parsed.user || {};

    var author = sanitizeName(user.username || "unknown");
    var authorPrefix = prefixAuthor ? author + " " : "";

    var locked = dev.tierAccess === "locked" || (dev.premiumFolderData && dev.premiumFolderData.hasAccess === false);

    var mainMedia = dev.media || {};
    var title = titleFromUrl(dev.url, dev.title || "deviation-" + parsed.id, mainMedia.prettyName);
    var baseName = authorPrefix + title;

    var items = [];
    var quota = ext.downloadRestrictions || dev.downloadRestrictions || null;
    var quotaRemaining = quota && typeof quota.remaining === "number" ? quota.remaining : null;
    var quotaOk = quotaRemaining === null || quotaRemaining > 0;

    var dl = ext.download || dev.download || null;
    var options = [];
    if (dl && dl.url && quotaOk) {
      options.push({
        quality: "original",
        note: "作者原文件",
        width: toInt(dl.width),
        height: toInt(dl.height),
        bytes: toInt(dl.filesize),
        url: dl.url,
        ext: (dl.type || extFromUrl(dl.url) || "").toLowerCase()
      });
    }
    if (!locked) options = options.concat(candidatesFromMedia(mainMedia));

    items.push({
      key: "main",
      label: "主图",
      position: 0,
      baseName: baseName,
      options: options,
      locked: !options.length
    });

    var additional = ext.additionalMedia || dev.additionalMedia || [];
    if (!Array.isArray(additional)) additional = [];
    for (var i = 0; i < additional.length; i++) {
      var a = additional[i] || {};
      var amedia = a.media || {};
      var pos = toInt(a.position);
      if (pos === null) pos = i + 1;

      var stem = stemFromFilename(a.filename);
      // 原名是纯数字（1.jpg / 2.png）时留不下可读词，用变体序号顶上，免得几个文件撞成同一个名字
      if (!stem && additional.length > 1) stem = String(pos);
      var variantBase = authorPrefix + title + (stem ? " " + stem : "");

      var vopts = [];
      // 变体自己的原文件（登录 + 允许下载时 DA 才会给）
      var vdl = a.download || a.downloadUrl || (amedia && (amedia.download || amedia.downloadUrl)) || null;
      if (typeof vdl === "string" && vdl.indexOf("http") === 0) vdl = { url: vdl };
      if (vdl && vdl.url && quotaOk && !locked) {
        vopts.push({
          quality: "original",
          note: "作者原文件",
          width: toInt(vdl.width) || toInt(a.width),
          height: toInt(vdl.height) || toInt(a.height),
          bytes: toInt(vdl.filesize) || toInt(a.filesize),
          url: vdl.url,
          ext: (vdl.type || extFromUrl(vdl.url) || "").toLowerCase()
        });
      }
      if (!locked) {
        var raw = candidatesFromMedia(amedia);
        // 声明尺寸用来判断是否被压过
        for (var r = 0; r < raw.length; r++) {
          var cand = raw[r];
          if (cand.quality === "resampled" && a.width && a.height && (cand.width < a.width || cand.height < a.height)) {
            cand.note = "重采样（小于原图 " + a.width + "×" + a.height + "）";
            cand.degraded = true;
          }
        }
        vopts = vopts.concat(raw);
      }

      items.push({
        key: "variant-" + pos,
        label: "变体 " + pos,
        position: pos,
        baseName: variantBase,
        options: vopts,
        declaredWidth: toInt(a.width),
        declaredHeight: toInt(a.height),
        locked: !vopts.length
      });
    }

        

    // 同一作品的文件名如果还撞在一起，补序号，别让浏览器存成「xxx (1).jpg」
    var usedNames = {};
    items.forEach(function (it) {
      var base = it.baseName;
      if (!usedNames[base]) { usedNames[base] = 1; return; }
      var n = 2;
      var cand = base + " " + n;
      while (usedNames[cand]) { n += 1; cand = base + " " + n; }
      usedNames[cand] = 1;
      it.baseName = cand;
    });

    var mainItem = items[0];
    var blurredOnly = items.length > 0 && items.every(function (it) {
      return !it.options.length || !!it.options[0].blurred;
    });
    var allOriginals = items.length > 0 && items.every(function (it) {
      return it.options.length && it.options[0].quality === "original";
    });
    return {
      id: parsed.id,
      title: dev.title || "",
      author: user.username || "",
      url: dev.url || "",
      isMultiMedia: !!dev.isMultiMedia,
      downloadable: !!dev.isDownloadable,
      isMature: !!dev.isMature,
      isBlocked: !!dev.isBlocked,
      blurredOnly: blurredOnly,
      allOriginals: allOriginals,
      hasOriginalFile: !!(mainItem.options[0] && mainItem.options[0].quality === "original"),
      locked: locked,
      quotaRemaining: quotaRemaining,
      quotaReset: quota && quota.resetInterval ? quota.resetInterval : "",
      publishedTime: dev.publishedTime || "",
      tags: extractTags(dev, ext),
      stats: dev.stats || null,
      items: items
    };
  }

  /** 作品 → 旁挂元数据（标题 / 作者 / 日期 / 链接 / 标签 / 浏览收藏数） */
  function metadataFor(model) {
    return {
      title: model.title || "",
      author: model.author || "",
      deviationId: String(model.id || ""),
      url: model.url || "",
      publishedTime: model.publishedTime || "",
      isMature: !!model.isMature,
      tags: model.tags || [],
      stats: model.stats || null
    };
  }

  function fileNameFor(item, option) {
    return item.baseName + "." + ((option.ext || "bin").toLowerCase());
  }

  /** 从页面状态里收集列表页的作品 id（画廊 / 收藏 / 搜索等） */
  function collectPageDeviations(state) {
    var ent = (state && state["@@entities"]) || {};
    var devs = ent.deviation || {};
    var users = ent.user || {};
    var streams = (state && state["@@streams"]) || {};
    var out = [];
    var seen = {};

    function push(id) {
      id = String(id);
      if (seen[id] || !devs[id]) return;
      seen[id] = true;
      var d = devs[id];
      var u = users[d.author] || users[String(d.author)] || {};
      var name = u.username || "";
      if (!name && d.url) {
        var m = String(d.url).match(/deviantart\.com\/([^/]+)\/art\//);
        if (m) name = m[1];
      }
      out.push({ id: id, title: d.title || "", author: name, url: d.url || "" });
    }

    Object.keys(streams).forEach(function (k) {
      var s = streams[k];
      var items = (s && s.items) || [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var id = it && typeof it === "object" ? it.deviationId || it.id || it.entityId : it;
        if (id) push(id);
      }
    });
    return out;
  }

  /** 页面上已经渲染出来的作品链接（DA 画廊是滚动加载，滚到底后才出现在 DOM 里） */
  function collectFromDom() {
    var out = [];
    var seen = {};
    var nodes = document.querySelectorAll('a[href*="/art/"]');
    for (var i = 0; i < nodes.length; i++) {
      var href = nodes[i].getAttribute("href") || "";
      var m = href.match(/\/(?:art|view)\/([^/?#]+?)-(\d+)\/?$/);
      if (!m) continue;
      var id = m[2];
      if (seen[id]) continue;
      seen[id] = true;
      var am = href.match(/deviantart\.com\/([^/]+)\/(?:art|view)\//);
      // 收藏夹等页面的缩略图链接里可能只有 <img>、没有文字，标题从 aria-label / title / img alt 兜底
      var linkText = (nodes[i].textContent || "").replace(/\s+/g, " ").trim();
      if (!linkText) linkText = nodes[i].getAttribute("aria-label") || nodes[i].getAttribute("title") || "";
      if (!linkText) {
        var img = nodes[i].querySelector("img");
        if (img) linkText = img.getAttribute("alt") || "";
      }
      // 缩略图 title 是「标题 by 作者」，去掉 by 后缀只留标题（作者名从 href 取，大小写不敏感）
      if (am && am[1] && linkText) {
        var bySuffix = " by " + am[1];
        var byIdx = linkText.toLowerCase().lastIndexOf(bySuffix.toLowerCase());
        if (byIdx > 0) linkText = linkText.slice(0, byIdx).trim();
      }
      out.push({
        id: id,
        title: linkText.slice(0, 60),
        author: am ? am[1] : "",
        url: href.indexOf("http") === 0 ? href.split("?")[0] : "https://www.deviantart.com" + href.split("?")[0]
      });
    }
    return out;
  }

  /** 合并新收集到的作品，按 id 去重，保持现有顺序 */
  function mergeDeviations(list) {
    var map = {};
    var arr = [];
    (state.pageDeviations || []).forEach(function (d) {
      if (!map[d.id]) { map[d.id] = true; arr.push(d); }
    });
    (list || []).forEach(function (d) {
      if (!map[d.id]) { map[d.id] = true; arr.push(d); }
    });
    state.pageDeviations = arr;
    return arr;
  }

  function isDeviationPath(pathname) {
    return /\/(?:art|view)\/[^/]*?-\d+\/?$/.test(pathname || "");
  }

  function deviationIdFromPath(pathname) {
    var m = String(pathname || "").match(/\/(?:art|view)\/[^/]*?-(\d+)\/?$/);
    if (m) return m[1];
    var m2 = String(pathname || "").match(/\/download\/(\d+)\//);
    return m2 ? m2[1] : null;
  }

  function isListingPath(pathname) {
    return /\/(?:gallery|favourites|collection)(?:\/|$)/.test(pathname || "");
  }

  // ──────────────────────────────────────────────────────────
  // 二、网络
  // ──────────────────────────────────────────────────────────

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error((label || "操作") + "超时"));
      }, ms);
      promise.then(function (v) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v);
      }, function (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  /** GET 二进制；非 2xx 或返回网页时报错（DA 出错时会回 HTML） */
  function requestBinary(url) {
    return new Promise(function (resolve, reject) {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("GM_xmlhttpRequest 不可用"));
        return;
      }
      GM_xmlhttpRequest({
        method: "GET",
        url: url,
        responseType: "arraybuffer",
        timeout: TIMEOUT_FETCH,
        headers: { Referer: "https://www.deviantart.com/" },
        onload: function (resp) {
          var body = resp.response;
          if (resp.status < 200 || resp.status >= 300 || !body || !body.byteLength) {
            reject(new Error("HTTP " + resp.status));
            return;
          }
          if (looksLikeHtml(body)) {
            reject(new Error("服务器返回网页而不是文件（多半年限过期或未登录）"));
            return;
          }
          if (body.byteLength < 2048) {
            reject(new Error("文件只有 " + body.byteLength + " 字节，像是错误页"));
            return;
          }
          resolve(body);
        },
        onerror: function (e) { reject(new Error("网络错误 " + (e && (e.error || e.errorText || "")))); },
        ontimeout: function () { reject(new Error("下载超时")); }
      });
    });
  }

  function looksLikeHtml(buf) {
    var head = "";
    var n = Math.min(buf.byteLength || 0, 200);
    var bytes = new Uint8Array(buf, 0, n);
    for (var i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
    var t = head.toLowerCase().replace(/^\s+/, "");
    return t.indexOf("<!doctype") === 0 || t.indexOf("<html") === 0 || t.indexOf("<?xml") === 0;
  }

  /** 用扩展的下载接口存盘（能跟随跳转、自带文件名） */
  function saveViaGmDownload(url, filename) {
    return new Promise(function (resolve, reject) {
      if (typeof GM_download !== "function") {
        reject(new Error("GM_download 不可用"));
        return;
      }
      var settled = false;
      function ok() { if (!settled) { settled = true; resolve(); } }
      function bad(msg) { if (!settled) { settled = true; reject(new Error(msg)); } }
      try {
        GM_download({
          url: url,
          name: filename,
          saveAs: false,
          conflictAction: "uniquify",
          timeout: TIMEOUT_FETCH,
          onload: ok,
          onerror: function (e) { bad((e && (e.error || e.details)) || "下载失败"); },
          ontimeout: function () { bad("下载超时"); }
        });
      } catch (err) {
        bad("调用下载接口失败：" + err.message);
      }
    });
  }

  function saveViaAnchor(buffer, filename, mime) {
    var blob = new Blob([buffer], { type: mime || "application/octet-stream" });
    var href = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = href;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      a.remove();
      URL.revokeObjectURL(href);
    }, 30000);
  }

  function mimeFromExt(ext) {
    switch (String(ext || "").toLowerCase()) {
      case "jpg": case "jpeg": return "image/jpeg";
      case "png": return "image/png";
      case "gif": return "image/gif";
      case "webp": return "image/webp";
      case "bmp": return "image/bmp";
      case "mp4": return "video/mp4";
      case "webm": return "video/webm";
      case "pdf": return "application/pdf";
      case "zip": return "application/zip";
      case "psd": return "image/vnd.adobe.photoshop";
      default: return "application/octet-stream";
    }
  }

  /** 旁挂元数据 .json：跟主图同名的 .json，记录标题/作者/日期/标签/浏览数 */
  function saveMetadata(model) {
    var item = model.items && model.items[0];
    if (!item) return;
    var json = JSON.stringify(metadataFor(model), null, 2);
    var filename = item.baseName + ".json";
    var conf = cfg();
    if (conf.folder) {
      var dir = folderPathFor(state.folderName);
      if (dir) filename = dir + "/" + filename;
    }
    saveViaAnchor(json, filename, "application/json");
  }

  /**
   * 一个文件：先整块拉（能核对字节），失败再用扩展下载接口兜底。
   * 两条路都有超时，绝不会停在「下载中」。
   */
  async function downloadOne(item, option, hooks) {
    hooks = hooks || {};
    var conf = cfg();
    var filename = fileNameFor(item, option);
    if (conf.folder) {
      var dir = folderPathFor(item.folderName || state.folderName);
      if (dir) filename = dir + "/" + filename;
    }

    function progress(done, total) {
      if (hooks.progress) hooks.progress(Math.min(100, Math.round((done / total) * 100)));
    }

    async function attemptBlob() {
      var buf = await withTimeout(requestBinary(option.url), TIMEOUT_FETCH + 10000, "下载");
      if (option.bytes && buf.byteLength !== option.bytes) {
        console.warn(LOG, "字节数与声明不符", filename, buf.byteLength, option.bytes);
      }
      saveViaAnchor(buf, filename, mimeFromExt(option.ext));
      return buf.byteLength;
    }

    async function attemptGm() {
      await withTimeout(saveViaGmDownload(option.url, filename), TIMEOUT_FETCH + 10000, "下载");
      return null;
    }

    var errors = [];

    // 只有要建子目录时才必须先走扩展下载接口（文件名要带路径）。
    // 其它情况一律整块拉：脚本猫的 GM_download 在 Edge 上会把我们给的文件名丢掉，存成 CDN 上的 UUID 名；
    // 它出错后又常常照样把文件下完，再兜底一次整块拉，同一张图就存了两遍。
    var preferGm = conf.folder;
    var order = preferGm ? [attemptGm, attemptBlob] : [attemptBlob, attemptGm];

    for (var i = 0; i < order.length; i++) {
      var tries = order[i] === attemptGm ? 1 : 2;
      for (var attempt = 0; attempt < tries; attempt++) {
        try {
          var size = await order[i]();
          if (hooks.done) hooks.done(size);
          return true;
        } catch (err) {
          errors.push(err.message);
          console.warn(LOG, "下载尝试失败（第 " + (attempt + 1) + " 次）", filename, err.message);
          if (attempt === 0) await sleep(1500);
        }
      }
    }
    if (hooks.fail) hooks.fail(errors.join("；"));
    return false;
  }

  /** 读作品数据：优先 init 接口（带 download 原文件），失败退回页面内嵌状态 */
  function fetchInitApi(deviationId, username, csrf) {
    return new Promise(function (resolve, reject) {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("GM_xmlhttpRequest 不可用"));
        return;
      }
      var url =
        "https://www.deviantart.com/_puppy/dadeviation/init?deviationid=" + encodeURIComponent(deviationId) +
        "&username=" + encodeURIComponent(username || "") +
        "&type=art&include_session=false" +
        (csrf ? "&csrf_token=" + encodeURIComponent(csrf) : "") +
        "&expand=deviation.related";

      GM_xmlhttpRequest({
        method: "GET",
        url: url,
        headers: { Accept: "application/json", Referer: "https://www.deviantart.com/" },
        responseType: "json",
        timeout: TIMEOUT_INIT,
        onload: function (resp) {
          var body = resp.response;
          if (typeof body === "string") {
            try { body = JSON.parse(body); } catch (e) { body = null; }
          }
          if (resp.status >= 200 && resp.status < 300 && body && body.deviation) resolve(body);
          else reject(new Error("init 接口 HTTP " + resp.status));
        },
        onerror: function () { reject(new Error("init 接口网络错误")); },
        ontimeout: function () { reject(new Error("init 接口超时")); }
      });
    });
  }

  /**
   * 重新抓一次当前页面的 HTML——等价于按 F5，但由脚本自己做。
   * 从别的页面点进来（SPA 跳转）时，页面里那份 __INITIAL_STATE__ 还是上一页的，
   * 而 init 接口又不带登录态，于是面板会以为你没登录。这里补一刀，把带登录状态的 SSR 数据取回来。
   */
  function fetchPageState(url) {
    return new Promise(function (resolve, reject) {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("GM_xmlhttpRequest 不可用"));
        return;
      }
      var target = String(url || location.href).split("#")[0];
      target += (target.indexOf("?") >= 0 ? "&" : "?") + "_daod=" + Date.now();
      GM_xmlhttpRequest({
        method: "GET",
        url: target,
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          Referer: "https://www.deviantart.com/"
        },
        timeout: TIMEOUT_INIT + 15000,
        onload: function (resp) {
          if (resp.status < 200 || resp.status >= 300 || !resp.responseText) {
            reject(new Error("重新读取页面 HTTP " + resp.status));
            return;
          }
          var parsed = readStateFromHtmlText(resp.responseText);
          if (!parsed.state) {
            reject(new Error("重新读取的页面里没有作品数据"));
            return;
          }
          resolve(parsed);
        },
        onerror: function () { reject(new Error("重新读取页面网络错误")); },
        ontimeout: function () { reject(new Error("重新读取页面超时")); }
      });
    });
  }

  /** 这个作品有没有拿到作者原文件链接 */
  function hasOriginalLink(parsed) {
    var dev = (parsed && parsed.dev) || {};
    var ext = (parsed && parsed.ext) || {};
    return !!((ext.download && ext.download.url) || (dev.download && dev.download.url));
  }

  /** 值得再抓一次页面的情况：本该有原文件、却没有链接（登录态没带上来 / SPA 旧状态） */
  function wantsFreshRead(parsed) {
    var dev = (parsed && parsed.dev) || {};
    return !hasOriginalLink(parsed) && (!!dev.isDownloadable || !!dev.isMature);
  }

  var FRESH_TTL = 60000; // 同一个地址一分钟内只重抓一次，别把页面刷成刷子

  /** 带缓存的重抓：同一页短时间内复用上次结果 */
  async function freshPageState(url, force) {
    var key = String(url || location.href).split("#")[0];
    var cached = state.freshCache && state.freshCache[key];
    if (!force && cached && Date.now() - cached.at < FRESH_TTL) return cached.data;
    var fresh = await fetchPageState(key).catch(function (err) {
      console.warn(LOG, "重新读取页面失败", err.message);
      return null;
    });
    if (fresh) {
      state.freshCache = state.freshCache || {};
      state.freshCache[key] = { at: Date.now(), data: fresh };
    }
    return fresh;
  }

  // ──────────────────────────────────────────────────────────
  // 三、界面
  // ──────────────────────────────────────────────────────────

  var CSS = `
#daod-panel{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:376px;max-height:74vh;display:flex;flex-direction:column;
 background:#161719;color:#e6e6e6;border:1px solid #33363b;border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.55);
 font:13px/1.5 "Segoe UI",-apple-system,"Microsoft YaHei",sans-serif;overflow:hidden}
#daod-panel.daod-collapsed{width:auto;max-height:none}
#daod-head{display:flex;align-items:center;gap:8px;padding:9px 12px;background:#1f2124;border-bottom:1px solid #33363b;cursor:move;user-select:none}
#daod-title{font-weight:600;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#daod-head button{background:transparent;border:0;color:#9aa0a6;cursor:pointer;font-size:15px;padding:0 4px;line-height:1}
#daod-head button:hover{color:#fff}
#daod-body{padding:8px 12px 12px;overflow:auto}
#daod-panel.daod-collapsed #daod-body,#daod-panel.daod-collapsed #daod-foot{display:none}
.daod-meta{color:#9aa0a6;font-size:12px;margin:2px 0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.daod-tip{color:#f0b43c;font-size:12px;margin:6px 0;line-height:1.5}
.daod-tip.bad{color:#ff8a8a}
.daod-err{color:#ff8080;font-size:11px;margin:2px 0 0;word-break:break-all}
.daod-row{border-top:1px solid #2a2c30;padding:8px 0}
.daod-row:first-of-type{border-top:0}
.daod-rowhead{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.daod-label{font-weight:600;color:#fff}
.daod-dim{color:#8f959c;font-size:12px}
.daod-q{font-size:11px;padding:1px 6px;border-radius:9px;background:#26323d;color:#7fd1ff;white-space:nowrap}
.daod-q.original{background:#1f3a28;color:#67e08a}
.daod-q.degraded{background:#3a2a1f;color:#ffb066}
.daod-q.blurred{background:#3a1f1f;color:#ff9a9a}
.daod-main{display:flex;align-items:center;gap:6px;margin-top:6px}
.daod-btn{flex:1;background:#05cc47;border:0;border-radius:6px;color:#06210f;font-weight:700;padding:6px 10px;cursor:pointer;font-size:12px}
.daod-btn:hover{background:#06e050}
.daod-btn:disabled{background:#3a3f45;color:#8b9096;cursor:default}
.daod-btn.ghost{flex:0 0 auto;background:#2a2d31;color:#c8cdd2;font-weight:500}
.daod-btn.ghost:hover{background:#35393e}
.daod-state{font-size:12px;min-width:44px;text-align:right;color:#8f959c}
.daod-state.done{color:#67e08a}
.daod-state.failed{color:#ff6b6b}
.daod-alt{margin-top:5px;font-size:11px;color:#8f959c}
.daod-alt a{color:#7fb8ff;text-decoration:none;cursor:pointer;margin-right:10px}
.daod-alt a:hover{text-decoration:underline}
.daod-file{margin-top:4px;font-size:11px;color:#6f767d;word-break:break-all}
#daod-foot{display:flex;gap:8px;padding:8px 12px;border-top:1px solid #33363b;background:#1a1c1f;flex-wrap:wrap}
.daod-progress{font-size:11px;color:#9aa0a6;padding:2px 0}
`;

  var state = {
    docState: { state: null, csrf: "" },
    model: null,
    currentId: null,
    ui: null,
    batch: null, // {ids, index, running}
    pageDeviations: null,
    folderName: "",
    doneMap: null,
    lastRun: null,
    freshCache: null
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function humanBytes(n) {
    if (!n || n <= 0) return "";
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    if (n >= 1024) return Math.round(n / 1024) + " KB";
    return n + " B";
  }

  /** 下载中显示已用秒数，避免看起来像卡死 */
  function startTicker(st) {
    var started = Date.now();
    if (st) st.textContent = "下载中…";
    var timer = setInterval(function () {
      if (st) st.textContent = "下载中 " + Math.round((Date.now() - started) / 1000) + "s";
    }, 1000);
    return { timer: timer };
  }

  function gmGet(key, fallback) {
    try {
      var v = typeof GM_getValue === "function" ? GM_getValue(key) : undefined;
      return v === undefined ? fallback : v;
    } catch (e) { return fallback; }
  }

  function gmSet(key, value) {
    try { if (typeof GM_setValue === "function") GM_setValue(key, value); } catch (e) {}
  }

  function cfg() {
    var delay = parseInt(gmGet("save.delay", 900), 10);
    var fetchDelay = parseInt(gmGet("batch.fetchDelay", 600), 10);
    var limit = parseInt(gmGet("batch.limit", 30), 10);
    return {
      prefix: gmGet("save.prefix", false) === true,
      onlyOriginal: gmGet("save.onlyOriginal", false) === true,
      delay: isFinite(delay) && delay >= 0 ? delay : 900,
      fetchDelay: isFinite(fetchDelay) && fetchDelay >= 0 ? fetchDelay : 600,
      limit: isFinite(limit) && limit > 0 ? limit : 30,
      folder: gmGet("save.folder", false) === true,
      metadata: gmGet("save.metadata", false) === true,
      redownload: gmGet("batch.redownload", false) === true,
      stopOnQuota: gmGet("batch.stopOnQuota", true) !== false
    };
  }

  /** 下载子目录：DeviantArt/<作者>/<画廊>/ */
  function folderPathFor(name) {
    if (!name) return "";
    var parts = String(name).split("/").map(function (x) { return sanitizeName(x); }).filter(Boolean);
    return parts.length ? "DeviantArt/" + parts.join("/") : "";
  }

  /** 当前页面对应的作者/画廊（画廊子文件夹页会带上文件夹名） */
  function folderNameFromLocation(author) {
    var parts = (typeof location !== "undefined" ? location.pathname : "").split("/").filter(Boolean);
    var who = author || parts[0] || "";
    if (parts.length >= 4 && /^(gallery|favourites|collection)$/.test(parts[1])) {
      var slug = "";
      try { slug = decodeURIComponent(parts[3]); } catch (e) { slug = parts[3]; }
      if (slug && !/^[0-9]+$/.test(slug)) who = who + "/" + slug;
    }
    return who;
  }

  var DONE_KEY = "done.map";

  function loadDoneMap() {
    var m = gmGet(DONE_KEY, null);
    return m && typeof m === "object" ? m : {};
  }

  function markDoneId(id) {
    var m = state.doneMap || loadDoneMap();
    m[String(id)] = Date.now();
    var keys = Object.keys(m);
    if (keys.length > 4000) {
      keys.sort(function (a, b) { return m[a] - m[b]; });
      keys.slice(0, keys.length - 4000).forEach(function (k) { delete m[k]; });
    }
    state.doneMap = m;
    gmSet(DONE_KEY, m);
  }

  function ensurePanel() {
    if (state.ui && document.body.contains(state.ui.panel)) return state.ui;

    var panel = el("div");
    panel.id = "daod-panel";

    var head = el("div");
    head.id = "daod-head";
    var title = el("span", null, "原图下载");
    title.id = "daod-title";
    var btnReload = el("button", null, "↻");
    btnReload.title = "重新读取";
    var btnFold = el("button", null, "—");
    btnFold.title = "收起 / 展开";
    head.appendChild(title);
    head.appendChild(btnReload);
    head.appendChild(btnFold);

    var body = el("div");
    body.id = "daod-body";
    var foot = el("div");
    foot.id = "daod-foot";

    panel.appendChild(head);
    panel.appendChild(body);
    panel.appendChild(foot);
    document.body.appendChild(panel);

    var ui = { panel: panel, head: head, title: title, body: body, foot: foot };

    btnFold.addEventListener("click", function () { panel.classList.toggle("daod-collapsed"); });
    btnReload.addEventListener("click", async function () {
      state.docState = readInitialState(document);
      state.model = null;
      state.currentId = null;
      // 面板要的「最新一份」是服务器现在给的，而不是页面里那份可能过期的状态
      var fresh = await freshPageState(location.href, true);
      if (fresh) state.docState = fresh;
      refresh(true);
    });

    var drag = null;
    head.addEventListener("mousedown", function (e) {
      if (e.target.tagName === "BUTTON") return;
      var rect = panel.getBoundingClientRect();
      drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
      panel.style.right = "auto"; panel.style.bottom = "auto";
      panel.style.left = rect.left + "px"; panel.style.top = rect.top + "px";
      e.preventDefault();
    });
    document.addEventListener("mousemove", function (e) {
      if (!drag) return;
      panel.style.left = Math.max(0, e.clientX - drag.dx) + "px";
      panel.style.top = Math.max(0, e.clientY - drag.dy) + "px";
    });
    document.addEventListener("mouseup", function () {
      if (!drag) return;
      drag = null;
      gmSet("panel.pos", { left: panel.style.left, top: panel.style.top });
    });
    var saved = gmGet("panel.pos", null);
    if (saved && saved.left && saved.top) {
      panel.style.right = "auto"; panel.style.bottom = "auto";
      panel.style.left = saved.left; panel.style.top = saved.top;
    }
    if (gmGet("ui.autoShow", true) === false) panel.classList.add("daod-collapsed");

    state.ui = ui;
    return ui;
  }

  function message(text, isError) {
    var ui = ensurePanel();
    ui.body.textContent = "";
    ui.body.appendChild(el("div", isError ? "daod-tip" : "daod-meta", text));
    ui.foot.textContent = "";
  }

  // ── 作品页 ──

  /** 面板顶上的登录状态：登录状态未知 / 未登录 / 已登录：xxx */
  function loginLabel() {
    var sess = state.docState && state.docState.session;
    if (!sess) return "登录状态未知";
    return sess.isLoggedIn ? "已登录" + (sess.username ? "：" + sess.username : "") : "未登录";
  }

  function renderSingle() {
    var ui = ensurePanel();
    var model = state.model;
    ui.body.textContent = "";
    ui.foot.textContent = "";
    if (!model) return;

    state.folderName = folderNameFromLocation(model.author);
    var doneMap = state.doneMap || (state.doneMap = loadDoneMap());
    var meta = el("div", "daod-meta");
    meta.textContent = loginLabel() + " · " + (model.author ? model.author + " · " : "") + (model.title || "");
    meta.title = model.title || "";
    ui.body.appendChild(meta);

    if (doneMap[model.id]) {
      var when = new Date(doneMap[model.id]);
      ui.body.appendChild(el("div", "daod-meta", "以前下载过这张（" + when.getFullYear() + "-" + (when.getMonth() + 1) + "-" + when.getDate() + "）"));
    }
    var usable = model.items.filter(function (i) { return i.options.length > 0; });

    if (model.locked) {
      ui.body.appendChild(el("div", "daod-tip bad", "这个作品受订阅/付费限制，拿不到清晰版本。"));
    } else if (model.blurredOnly) {
      ui.body.appendChild(
        el("div", "daod-tip bad", "这张是成人内容，现在拿到的是打码图。登录 DA、并在设置 → 浏览 → 显示成人内容 打开后刷新页面，才有清晰版。")
      );
    } else if (model.quotaRemaining !== null && model.quotaRemaining <= 0) {
      var resetLabel = { week: "本周", day: "今日", month: "本月" }[model.quotaReset] || "本周期";
      var mainBest = (model.items[0] && model.items[0].options[0]) || {};
      var quotaText =
        mainBest.quality === "fullview"
          ? "原文件下载配额已用完（" + resetLabel + "）。这张拿到的是原尺寸图——未经重采样，像素与作者上传的一致。"
          : "原文件下载配额已用完（" + resetLabel + "），现在只能拿重采样版。";
      ui.body.appendChild(el("div", "daod-tip", quotaText));
    } else if (!usable.length) {
      ui.body.appendChild(
        el("div", "daod-tip", "这件作品没有可下载的图片 / 视频 / 文档——可能是文学、文字或状态帖，脚本不下载这类。")
      );
    } else if (!model.hasOriginalFile) {
      var anyRaw = model.items.some(function (i) { return i.options.length && i.options[0].quality === "fullview"; });
      if (model.downloadable) {
        var sess = state.docState && state.docState.session;
        ui.body.appendChild(
          el("div", "daod-tip",
            sess && sess.isLoggedIn
              ? "登录状态正常，但这件作品的原文件链接没读出来。点 ↻ 重新读取一次；还是没有，就是作者限制了下载。"
              : "这是可下载作品。登录 DeviantArt 后点 ↻ 重新读取，才拿得到作者原文件。")
        );
      } else if (anyRaw) {
        ui.body.appendChild(el("div", "daod-tip", "作者未开放原文件下载，下面给的是未经重采样的原尺寸图。"));
      } else {
        ui.body.appendChild(el("div", "daod-tip", "作者未开放原文件下载，下面只有站方重采样版（通常约 1280 宽）。"));
      }
    }

    model.items.forEach(function (item) { ui.body.appendChild(renderRow(item, model)); });

    var btnAll = el("button", "daod-btn", usable.length > 1 ? "全部下载（" + usable.length + "）" : "下载");
    var btnCopy = el("button", "daod-btn ghost", "复制链接");
    btnAll.disabled = usable.length === 0;
    btnCopy.disabled = usable.length === 0;
    btnAll.addEventListener("click", function () { downloadModel(model, ui); });
    btnCopy.addEventListener("click", function () { copyLinks(model); });
    ui.foot.appendChild(btnAll);
    ui.foot.appendChild(btnCopy);
  }

  function renderRow(item, model) {
    var row = el("div", "daod-row");
    row.dataset.key = item.key;
    var head = el("div", "daod-rowhead");
    head.appendChild(el("span", "daod-label", item.label));

    if (!item.options.length) {
      head.appendChild(el("span", "daod-dim", "拿不到文件"));
      row.appendChild(head);
      return row;
    }

    var best = item.options[0];
    head.appendChild(el("span", "daod-dim", [best.width && best.height ? best.width + "×" + best.height : "", humanBytes(best.bytes)].filter(Boolean).join(" · ")));
    var q = el("span", "daod-q" + (best.quality === "original" ? " original" : best.blurred ? " blurred" : best.degraded ? " degraded" : ""), best.note);
    head.appendChild(q);
    row.appendChild(head);
    row.appendChild(el("div", "daod-file", fileNameFor(item, best)));

    var line = el("div", "daod-main");
    var btn = el("button", "daod-btn", "下载");
    var st = el("span", "daod-state");
    btn.addEventListener("click", async function () {
      btn.disabled = true;
      st.className = "daod-state";
      var ticker = startTicker(st);
      await downloadOne(item, best, {
        progress: function (p) { st.textContent = "下载中 " + p + "%"; },
        done: function (size) {
          clearInterval(ticker.timer);
          st.className = "daod-state done";
          st.textContent = size ? "已保存 " + humanBytes(size) : "已保存";
          btn.textContent = "再下载";
          btn.disabled = false;
          if (cfg().metadata && model && item.key === "main") saveMetadata(model);
        },
        fail: function (msg) {
          clearInterval(ticker.timer);
          st.className = "daod-state failed";
          st.textContent = "失败";
          row.appendChild(el("div", "daod-err", msg));
          btn.textContent = "重试";
          btn.disabled = false;
        }
      });
    });
    line.appendChild(btn);
    line.appendChild(st);
    row.appendChild(line);

    if (item.options.length > 1) {
      var alt = el("div", "daod-alt");
      alt.appendChild(document.createTextNode("其它版本："));
      item.options.slice(1).forEach(function (opt) {
        var a = el("a", null, opt.note + (opt.width ? " " + opt.width + "×" + opt.height : ""));
        a.addEventListener("click", function () { downloadOne(item, opt, {}); });
        alt.appendChild(a);
      });
      row.appendChild(alt);
    }
    return row;
  }

  async function downloadModel(model, ui) {
    var conf = cfg();
    var rows = ui.body.querySelectorAll(".daod-row");
    for (var i = 0; i < model.items.length; i++) {
      var item = model.items[i];
      if (!item.options.length) continue;
      var best = item.options[0];
      if (conf.onlyOriginal && best.quality !== "original") continue;
      var row = rows[i];
      var st = row && row.querySelector(".daod-state");
      var btn = row && row.querySelector(".daod-btn");
      if (btn) btn.disabled = true;
      var ticker = startTicker(st);
      await downloadOne(item, best, {
        progress: function (p) { if (st) st.textContent = "下载中 " + p + "%"; },
        done: function (size) {
          clearInterval(ticker.timer);
          if (st) { st.className = "daod-state done"; st.textContent = size ? humanBytes(size) : "已保存"; }
        },
        fail: function (msg) {
          clearInterval(ticker.timer);
          if (st) { st.className = "daod-state failed"; st.textContent = "失败"; }
          if (row) row.appendChild(el("div", "daod-err", msg));
        }
      });
      if (btn) btn.disabled = false;
      if (conf.delay) await sleep(conf.delay);
    }
    if (conf.metadata) saveMetadata(model);
  }

  function copyLinks(model) {
    var lines = [];
    model.items.forEach(function (item) {
      if (!item.options.length) return;
      lines.push(item.label + "\t" + fileNameFor(item, item.options[0]) + "\t" + item.options[0].url);
    });
    var text = lines.join("\n");
    if (typeof GM_setClipboard === "function") GM_setClipboard(text);
    else if (navigator.clipboard) navigator.clipboard.writeText(text).catch(function () {});
  }

  // ── 列表页 ──

  function renderList() {
    var ui = ensurePanel();
    ui.body.textContent = "";
    ui.foot.textContent = "";

    var list = state.pageDeviations || [];
    var conf = cfg();
    var status = state.statusById || (state.statusById = {});
    var doneMap = state.doneMap || (state.doneMap = loadDoneMap());
    var pending = list.filter(function (d) {
      if ((status[d.id] || {}).state === "done") return false;
      if (!conf.redownload && doneMap[d.id]) return false;
      return true;
    });
    var doneCount = list.length - pending.length;
    var todo = pending.slice(0, conf.limit);

    var meta = el(
      "div",
      "daod-meta",
      loginLabel() + " · 已识别 " + list.length + " 张 · 已完成 " + doneCount + " · 待处理 " + pending.length +
        (todo.length < pending.length ? "（本轮 " + todo.length + "）" : "") +
        (state.lastRun
          ? " · 上一轮 成功 " + state.lastRun.ok + " 失败 " + state.lastRun.fail +
            (state.lastRun.degraded ? " · " + state.lastRun.degraded + " 张只有重采样" : "") +
            (state.lastRun.quotaStop ? " · 配额用完提前停" : "")
          : "")
    );
    ui.body.appendChild(meta);
    ui.body.appendChild(el("div", "daod-tip", "画廊是滚动加载的：没显示全就点「加载更多」或「自动翻到底」。下载按轮进行，已完成的不再重复下。"));

    var listBox = el("div");
    list.forEach(function (d, i) {
      var row = el("div", "daod-row");
      row.dataset.id = d.id;
      var head = el("div", "daod-rowhead");
      head.appendChild(el("span", "daod-label", (i + 1) + ". " + (d.title || d.id).slice(0, 28)));
      head.appendChild(el("span", "daod-dim", d.author || ""));
      var st = el("span", "daod-state");
      var prev = status[d.id];
      if (prev) {
        st.className = "daod-state " + prev.state;
        st.textContent = prev.text || (prev.state === "done" ? "完成" : "失败");
      } else if (doneMap[d.id] && !conf.redownload) {
        st.className = "daod-state done";
        st.textContent = "已下过";
      }
      head.appendChild(st);
      row.appendChild(head);
      listBox.appendChild(row);
    });
    ui.body.appendChild(listBox);

    var btnStart = el("button", "daod-btn", pending.length ? "下载本轮（" + todo.length + "）" : "全部已完成");
    var btnMore = el("button", "daod-btn ghost", "加载更多");
    var btnAuto = el("button", "daod-btn ghost", "自动翻到底");
    var btnStop = el("button", "daod-btn ghost", "停止");
    btnStop.disabled = true;
    ui.foot.appendChild(btnStart);
    ui.foot.appendChild(btnMore);
    ui.foot.appendChild(btnAuto);
    ui.foot.appendChild(btnStop);

    // 往下滚一屏，等加载，再把新出现的作品收进来；返回新增数量
    async function loadMoreOnce() {
      var before = state.pageDeviations.length;
      window.scrollTo(0, Math.max(document.body.scrollHeight, document.documentElement.scrollHeight));
      await sleep(1200);
      // 有些页面是「加载更多」按钮而不是无限滚动
      var candidates = document.querySelectorAll("button, a");
      for (var i = 0; i < candidates.length; i++) {
        var node = candidates[i];
        if (node.closest && node.closest("#daod-panel")) continue;
        var text = (node.textContent || "").trim();
        if (/^(load more|show more|加载更多|显示更多|查看更多)/i.test(text)) {
          node.click();
          break;
        }
      }
      await sleep(2400);
      mergeDeviations(collectFromDom());
      return state.pageDeviations.length - before;
    }

    btnMore.addEventListener("click", async function () {
      if (state.batch && state.batch.running) return;
      btnMore.disabled = true;
      btnMore.textContent = "加载中…";
      await loadMoreOnce();
      renderList();
    });

    btnAuto.addEventListener("click", async function () {
      if (state.batch && state.batch.running) return;
      btnAuto.disabled = true;
      btnMore.disabled = true;
      btnStop.disabled = false;
      btnAuto.textContent = "翻页中…";
      state.batch = { running: true, stopped: false };
      for (var round = 0; round < 40; round++) {
        if (state.batch.stopped) break;
        var gained = await loadMoreOnce();
        if (!gained) break;
        if (state.pageDeviations.length >= 600) break;
      }
      state.batch.running = false;
      renderList();
    });

    btnStart.addEventListener("click", async function () {
      if (state.batch && state.batch.running) return;
      btnStart.disabled = true;
      btnStop.disabled = false;
      state.batch = { running: true, stopped: false };
      var okCount = 0, failCount = 0, degraded = 0, quotaStop = false;
      var batchNames = {}; // 跨作品去重：两个不同作品同名时补序号，别让浏览器存成「xxx (1).jpg」

      for (var i = 0; i < todo.length; i++) {
        if (state.batch.stopped) break;
        var d = todo[i];
        var row = listBox.querySelector('[data-id="' + d.id + '"]');
        var st = row && row.querySelector(".daod-state");
        state.folderName = folderNameFromLocation(d.author);
        if (st) { st.className = "daod-state"; st.textContent = "读取中…"; }
        try {
          var parsed = await loadDeviation(d.id, d.author, true).catch(function (err) {
            console.warn(LOG, "读原文件失败，用列表里的数据兜底", d.id, err.message);
            var ent = ((state.docState.state || {})["@@entities"]) || {};
            var dev = (ent.deviation || {})[d.id];
            if (!dev) throw err;
            return { id: d.id, dev: dev, ext: {}, user: (ent.user || {})[dev.author] || {}, fallbackOnly: true };
          });
          // 批量里也补一刀：init 接口没给原文件链接而作品本该能下，就抓一次作品页
          if (wantsFreshRead(parsed)) {
            var freshBatch = await freshPageState(d.url || parsed.dev.url, false);
            if (freshBatch) {
              var againBatch = pickDeviation(freshBatch.state, d.id, d.url);
              if (againBatch) parsed = againBatch;
            }
          }
          var model = buildItems(parsed, { prefix: conf.prefix });
          if (parsed.fallbackOnly && st) st.title = "没读到原文件链接，只能下站方版本";
          var mainBest = model.items[0] && model.items[0].options[0];
          var degradedHere = !!(model.downloadable && mainBest && mainBest.quality !== "original");
          if (degradedHere && conf.stopOnQuota && model.quotaRemaining === 0) {
            quotaStop = true;
            status[d.id] = { state: "failed", text: "配额用完，停" };
            if (st) { st.className = "daod-state failed"; st.textContent = "配额已用完，停"; }
            break;
          }
          var items = model.items.filter(function (it) { return it.options.length; });
          if (!items.length) throw new Error("没有可下载文件");
          if (st) st.textContent = "下载 " + items.length + " 个文件…";
          for (var k = 0; k < items.length; k++) {
            if (state.batch.stopped) break;
            var it = items[k];
            // 跨作品同名：第二个同名作品的文件名补序号，避免浏览器自动加 (1)
            if (batchNames[it.baseName]) {
              var bn = batchNames[it.baseName] + 1;
              batchNames[it.baseName] = bn;
              it.baseName = it.baseName + " " + bn;
            } else {
              batchNames[it.baseName] = 1;
            }
            if (conf.onlyOriginal && it.options[0].quality !== "original") {
              if (st) st.textContent = "跳过（无原文件）";
              continue;
            }
            await downloadOne(it, it.options[0], {});
            if (conf.delay) await sleep(conf.delay);
          }
          if (conf.metadata) saveMetadata(model);
          okCount += 1;
          if (degradedHere) degraded += 1;
          markDoneId(d.id);
          status[d.id] = { state: "done", text: "完成" };
          if (st) { st.className = "daod-state done"; st.textContent = "完成"; }
        } catch (err) {
          failCount += 1;
          status[d.id] = { state: "failed", text: "失败" };
          if (st) { st.className = "daod-state failed"; st.textContent = "失败"; }
          if (row) row.appendChild(el("div", "daod-err", err.message));
        }
        if (conf.fetchDelay) await sleep(conf.fetchDelay);
      }
      state.batch.running = false;
      state.lastRun = { ok: okCount, fail: failCount, degraded: degraded, quotaStop: quotaStop };
      renderList();
    });

    btnStop.addEventListener("click", function () {
      if (state.batch) state.batch.stopped = true;
      btnStop.disabled = true;
    });
  }

  // ──────────────────────────────────────────────────────────
  // 四、调度
  // ──────────────────────────────────────────────────────────

  async function loadDeviation(id, username, forceApi) {
    if (!state.docState.state) state.docState = readInitialState(document);

    if (!forceApi) {
      var parsed = pickDeviation(state.docState.state, id, location.href);
      if (parsed) return parsed;
    }

    var json = await fetchInitApi(id, username || "", state.docState.csrf).catch(async function (err) {
      console.warn(LOG, "init 首次失败，1.5 秒后重试", err.message);
      await sleep(1500);
      return fetchInitApi(id, username || "", state.docState.csrf);
    });
    var st = stateFromInitApi(json);
    var fromApi = pickDeviation(st, id, null);
    if (!fromApi) throw new Error("init 接口没有返回这个作品");
    return fromApi;
  }

  async function refresh(force) {
    var path = location.pathname;
    var single = isDeviationPath(path);
    var listing = !single && (isListingPath(path) || hasStreams());

    if (!single && !listing) {
      if (state.ui) state.ui.panel.style.display = "none";
      return;
    }

    var ui = ensurePanel();
    ui.panel.style.display = "";

    if (single) {
      var id = deviationIdFromPath(path);
      if (!force && state.currentId === id && state.model) {
        if (state.ui && document.body.contains(state.ui.panel)) return;
      }
      try {
        var parsed = await loadDeviation(id, (path.split("/")[1] || "").toLowerCase(), false);
        // 没有原文件链接、但作品本该能下：多半是 SPA 跳转带过来的旧状态 / 登录态没上来，自己再抓一次页面
        if (wantsFreshRead(parsed)) {
          var fresh = await freshPageState(location.href);
          if (fresh) {
            state.docState = fresh;
            var again = pickDeviation(fresh.state, id, location.href);
            if (again) parsed = again;
          }
        }
        state.model = buildItems(parsed, { prefix: cfg().prefix });
        state.currentId = id;
        renderSingle();
      } catch (err) {
        state.model = null;
        message("没读到这个作品的数据：" + err.message + "（点 ↻ 重新读取试试）", true);
      }
      return;
    }

    // 列表页
    if (!state.docState.state) state.docState = readInitialState(document);
    state.pageDeviations = [];
    state.statusById = {};
    state.lastRun = null;
    var list = mergeDeviations(collectPageDeviations(state.docState.state).concat(collectFromDom()));
    if (!list.length) {
      message("这一页没有识别到作品列表。", true);
      return;
    }
    renderList();
  }

  function hasStreams() {
    if (!state.docState.state) return false;
    var streams = state.docState.state["@@streams"] || {};
    return Object.keys(streams).length > 0;
  }

  function watchNavigation() {
    var lastHref = location.href;
    function changed() {
      if (location.href === lastHref) return;
      lastHref = location.href;
      setTimeout(function () { refresh(false); }, 400);
    }
    window.addEventListener("urlchange", changed);
    setInterval(changed, 1500);
  }

  /** 拼一份诊断信息，出问题时复制给作者，方便定位 */
  function diagnosticsText() {
    var lines = [];
    var meta = (typeof GM_info !== "undefined" && GM_info.script) ? GM_info.script : null;
    lines.push("DeviantArt 原图下载器" + (meta && meta.version ? " v" + meta.version : ""));
    if (typeof location !== "undefined") lines.push("URL: " + location.href);
    if (typeof navigator !== "undefined") lines.push("UA: " + navigator.userAgent);
    var sess = state.docState && state.docState.session;
    lines.push("登录: " + (sess ? (sess.isLoggedIn ? "已登录" + (sess.username ? ":" + sess.username : "") : "未登录") : "未知"));
    var dm = state.doneMap || loadDoneMap();
    lines.push("下载记录: " + Object.keys(dm).length + " 条");
    if (state.model) {
      lines.push("当前作品: " + state.model.id + " / " + (state.model.author || "-") + " / " + (state.model.title || "-") + " / " + state.model.items.length + " 条目");
      lines.push("可下载条目: " + state.model.items.filter(function (i) { return i.options.length; }).length);
    }
    if (state.lastRun) {
      lines.push("上一轮: 成功 " + state.lastRun.ok + " 失败 " + state.lastRun.fail +
        (state.lastRun.degraded ? " 降级 " + state.lastRun.degraded : "") +
        (state.lastRun.quotaStop ? " 配额停" : ""));
    }
    return lines.join("\n");
  }

  var booted = false;

  function boot() {
    if (booted) return;
    booted = true;
    if (typeof GM_addStyle === "function") GM_addStyle(CSS);
    else {
      var s = document.createElement("style");
      s.textContent = CSS;
      document.head.appendChild(s);
    }

    state.docState = readInitialState(document);

    try {
      GM_registerMenuCommand("重新读取本页", function () {
        state.docState = readInitialState(document);
        state.model = null;
        state.currentId = null;
        refresh(true);
      });
      GM_registerMenuCommand("设置（间隔 / 子文件夹 / 只下原文件 / 每页上限）", function () {
        if (typeof CAT_userConfig === "function") CAT_userConfig();
      });
      GM_registerMenuCommand("复制诊断信息", function () {
        var text = diagnosticsText();
        if (typeof GM_setClipboard === "function") GM_setClipboard(text);
        else if (navigator.clipboard) navigator.clipboard.writeText(text).catch(function () {});
      });
      GM_registerMenuCommand("清空下载记录（" + Object.keys(loadDoneMap()).length + " 条）", function () {
        gmSet(DONE_KEY, {});
        state.doneMap = {};
        state.statusById = {};
        state.lastRun = null;
        refresh(true);
      });
    } catch (e) {}

    watchNavigation();
    refresh(true);
  }

  if (typeof document !== "undefined" && document.body) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot, { once: true });
      // 页面第三方资源卡住时 DOMContentLoaded 可能迟迟不来，4 秒后自己上
      setTimeout(boot, 4000);
    } else {
      boot();
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      unescapeJsString: unescapeJsString,
      extractEscapedJson: extractEscapedJson,
      readInitialState: readInitialState,
      readStateFromHtmlText: readStateFromHtmlText,
      sessionFrom: sessionFrom,
      hasOriginalLink: hasOriginalLink,
      wantsFreshRead: wantsFreshRead,
      pickDeviation: pickDeviation,
      stateFromInitApi: stateFromInitApi,
      candidatesFromMedia: candidatesFromMedia,
      buildItems: buildItems,
      extractTags: extractTags,
      metadataFor: metadataFor,
      folderPathFor: folderPathFor,
            fileNameFor: fileNameFor,
      stemFromFilename: stemFromFilename,
      collectPageDeviations: collectPageDeviations,
      slugFromUrl: slugFromUrl,
      titleFromUrl: titleFromUrl,
      asciiTitleFromPretty: asciiTitleFromPretty,
      deviationIdFromPath: deviationIdFromPath,
      isDeviationPath: isDeviationPath,
      sanitizeName: sanitizeName
    };
  }
})();
