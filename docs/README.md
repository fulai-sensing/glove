# FULAI Tactile Glove Documentation

Open `index.html` directly in a browser, or publish this directory on any static web server. No package installation or build step is needed. Stylesheets, scripts, images, and Word documents use relative paths. The live calibration catalog and JSON downloads require the hosted website and an internet connection. ZIP downloads are generated in the browser from the current OSS files.

## Files

### 从 OSS 更新 C++ SDK

把公开发布的 ZIP 放入 `fulai_sensing_glove/cpp_sdk/`。网页加载时自动读取目录，也可点击“刷新列表”。子目录中的 ZIP 也会显示；同一目录保留多个版本时会全部列出。沿用 `fulai-tactile-sdk-版本号-系统-架构-编译器.zip` 命名可识别版本和平台；所有包均为同一可识别版本时，标题显示该版本。其他 ZIP 按原名展示，不猜测版本。

首次上线：发布更新后的 `docs/`，将 `ops/sdk-public-read-policy.json` 的两个 Statement 合并进对应 bucket 的现有策略（不要覆盖其他授权），并允许网站来源跨域 GET。该示例只允许列举上述前缀和下载其中对象，不开放全桶列表或上传权限。若使用 CDN，需转发查询参数且不缓存目录清单；若覆盖同名包，请确保 CDN 按版本查询参数区分缓存或刷新该对象。目录请求失败时不会回退到过期链接。

### 从 OSS 更新手册与产品概览

将 `downloads/` 中六份 Word 原件按现有文件名上传到 OSS 的 `fulai_sensing_glove/documents/`。英文文件为 `manual.docx`、`capacitive.docx` 和 `piezoresistive.docx`。中文文件为 `manual-zh.docx`、`capacitive-zh.docx` 和 `piezoresistive-zh.docx`。

网站发布本次更新后，六份 Word 即为在线正文的维护来源，不需要后台或额外的 JSON 清单。浏览器一次加载当前语言的三份文档，更新全部章节、页内目录、全文搜索、图片、表格、首页产品指标、产品卡片、型号对比、版本信息和下载链接。侧栏沿用原有分组、名称、图标、顺序和“入门”标记；新增的手册章节放入末尾的“补充章节”，没有新增章节时不显示此分组。原有章节被删除后仍保留熟悉的导航入口，页面提示该章节已不在当前手册中，不继续显示旧正文；补充章节删除后移除对应入口。网站通用操作提示、品牌和导航框架仍由网页维护。

为这六个对象提供公开读取；`ops/documents-public-read-policy.json` 给出仅允许读取文档目录的策略示例，将其中 Statement 合并进 bucket 现有策略。此功能不需要列举 bucket，也不需要前端访问密钥。在 OSS / CDN 的 CORS 配置中允许实际网站来源使用 GET、HEAD，并暴露 `ETag`、`Last-Modified`。暴露响应头可避免未变化的文件重复下载；无法读取这些头时会下载并比较内容。

更新时覆盖对应语言的同名文件即可。网站打开时同步，保持可见时每 60 秒检查一次，切回浏览器标签时也会检查；“源文档”页的“检查更新”可立即重读。请求有 25 秒超时。更新失败时显示失败文档名称并保留本次会话最后成功的同语言内容；首次加载失败则使用网站随附副本。语言切换会取消旧语言请求，避免串入另一种语言的正文。直接双击 `index.html`（file://）只显示离线副本，请通过 HTTP/HTTPS 验证自动更新。

缓存配置：文档建议使用 `Cache-Control: no-cache`，CDN 必须回源转发查询参数并按完整查询参数区分缓存，或对 `documents/` 禁用缓存。若 CDN 忽略查询参数，覆盖文件后需刷新该对象的 CDN 缓存。浏览器无法绕过忽略查询参数且持续返回旧对象的 CDN。

文档格式约定：

- 手册各章使用 Word“标题 1”（支持基于标题样式的自定义样式），小节使用“标题 2/3”。旧章节根据标题内容保留常用链接；新编号章节自动生成 `#manual-chapter-编号`，附录支持 A–Z。仅改字号或加粗的普通段落不会被当作章节。
- 产品概览按 Word 原顺序显示。型号对比读取第一行以“参数”或“Parameter”开头的规格表，支持两列“参数 / 规格”和四列的两组“参数 / 规格”；同语言相同参数名对应到一行，不对缺失参数作推断。
- 版本从封面或概览末尾的“软件 / Software … Vx.y.z”读取，日期读取该区域的日期文字。缺少可识别信息时显示“当前发布文档”，不会沿用旧版本号。版本信息以 Word 实际内容为准，不推断文件名或上传时间。
- 图片使用内嵌 PNG、JPEG、GIF 或 WebP。网站保留文字、表格和图片的阅读结构，不保证逐页复刻 Word 排版。

首页保持旧版短简介、三项产品指标和双列产品卡片；OSS 更新只填充指标数值，不将手册长段正文或版本卡片插入首页。章节页保留旧版页头、字体、字号、段落间距、表格和图片组件。同步状态及手动检查入口放在“源文档”页。

验证步骤：先上传六份文件并配置权限和 CORS，发布更新后的 `docs/`；进入“源文档”页应显示“文档已同步 · 3/3”。在手册中加入唯一一句文字、修改版本号并覆盖上传，点击“检查更新”，确认正文、全文搜索和版本随之改变；增加一个“标题 1”章节验证目录。分别切换中文和 English 验证两套文档。

浏览器回归：`node --test docs/tests/oss-documents.test.cjs`（需要 Playwright，默认使用安装的 Edge，可通过 `PLAYWRIGHT_CHANNEL` 指定浏览器）。测试用本地 Word 模拟 OSS，覆盖六份文件、同名替换、增删章节、搜索、型号对比、图片、语言隔离和失败回退；线上权限与 CDN 仍需用实际站点验证。

- `index.html` — complete English content, with the two product overviews and all 17 manual chapters and two appendices.
- `css/styles.css` — responsive layouts and print styles.
- `js/app.js` — chapter navigation, local full-text search, image preview, clipboard actions, checklist, and print options.
- `js/i18n.js` — browser-language detection, manual language selection, and local preference storage.
- `js/zh.js` — Chinese translations for the English HTML and interactive messages.
- `img/` — deduplicated, losslessly converted source illustrations and a local favicon.
- `downloads/` — source Word documents, Chinese product overviews, and the Chinese V1.1.6 manual. Keep these documents for the existing download links.
- `data/calibration-files.json` — OSS listing endpoint and prefix only. There is no maintained list of filenames.
- `js/calibration-catalog.js` — read-only ListObjectsV2 client, including pagination, URL decoding and prefix validation.
- `downloads/calibration/` and `downloads/calibration.zip` — legacy backups; not used by the website, generator, or browser tests.

Chapter 7.1 and Source documents load their file lists directly from OSS. New uploads, replacements and deletions appear on page load, manual refresh, entry to the download chapters, return to a visible browser tab, or the 60-second refresh while either chapter is visible. Only JSON objects under `fulai_sensing_glove/calibration/` are included, including subdirectories. Files are sorted by name. Both pickers share selection and search independently. Deleted or replaced objects lose their old selection.

Single-file downloads preserve the original bytes and filename. Multiple-file and Download all actions fetch the currently listed JSON files and build a ZIP in the browser. The old uploaded ZIP is never used, so new files cannot be omitted due to an outdated bundle. No calibration data is uploaded by the website. A failed list refresh is explicitly shown and disables downloading from the previous listing until refreshed successfully. A failed file request aborts packaging instead of returning a partial archive. The version is not inferred from filenames or parent folders; rows show the hand inferred from the filename and the listed file size. A hand that cannot be inferred is labeled Calibration file.

Public visitors need `oss:ListObjects` restricted to the configured prefix and `oss:GetObject` for that directory, including future files, plus GET CORS access from the actual website origins. No access keys belong in the browser. The code does not modify OSS policy or upload objects. CDN configurations must forward listing query parameters and avoid cached listings; same-name object overwrites may also require CDN cache invalidation.

After the one-time configuration and site deployment, uploading JSON files to OSS is the entire publication workflow. No manifest editing, ZIP upload, generator run or Git commit is needed for file changes. `python docs/scripts/sync-calibration-downloads.py` only regenerates the two empty picker shells if their presentation or endpoint/prefix changes. It does not read original files, build a ZIP, or access the network. Local HTML and no-JavaScript views explain that the live catalog requires the website and JavaScript.

Browser tests use small independent fixtures in `tests/fixtures/` and mocked OSS listings; those fixtures are not a production file list. Live permissions must be verified separately.

The full document remains readable without JavaScript. When JavaScript is enabled, navigation displays one chapter at a time. Chapter and figure links use URL fragments and support browser Back and Forward. Search runs entirely in the browser and does not upload content. Checklist state is saved locally when browser storage is available.

## Bundled offline content scope

The product overviews are dated 24 October 2026 and describe software V1.1.3. Capacitive hardware is V1.0; piezoresistive hardware is V3.2. The detailed FULAI manual is dated 4 November 2026 and covers software V1.1.6 with glove hardware V3.0–V3.4.

Source differences are explained in the model comparison and source notes. They include recording duration, CSV organization, interface language, and exported shear units. The capacitive overview contains inconsistent fingertip spatial resolution values; both are retained and explicitly identified. Capacitive hardware V1.0 compatibility with the detailed manual is not assumed.

The HTML is the editable content source. Update `index.html` for content changes; search indexes its rendered text automatically. Keep existing IDs when possible to preserve direct links.

The language selector offers only 中文 and English. Without a saved manual selection, the browser's first preferred language determines the selected value: `zh` and its regional variants select Simplified Chinese; English and unsupported languages select English. Browser language changes are followed until the user makes a manual selection. Manual selections persist in local storage when available. Legacy `auto` preferences and unknown stored values use browser detection, without adding an option to the selector. Missing Chinese translations fall back to the original English. Update the English-to-Chinese dictionary in `js/zh.js` when changing content. In Chinese mode, manual figures use the Chinese screenshots from the supplied V1.1.6 manual and the user manual download points to the Chinese DOCX. Code samples, protocol fields, and source documents without a Chinese counterpart retain their original content. Without JavaScript, the complete English guide remains available.

The sensing-region and workflow illustrations in both product overviews also switch to Chinese, including their enlarged previews. The workflow images retain each model's original data rate (240 Hz for capacitive and 100 Hz for piezoresistive). Rebuild these localized WebP assets with `python docs/scripts/localize-overview-images.py` on Windows with Pillow and Microsoft YaHei installed; the script replaces only text areas in the original images.

For browser regression checks, make Playwright available to Node and run `node --test docs/tests/language.test.cjs`. Set `PLAYWRIGHT_CHANNEL=msedge` or `chrome` to use an installed browser instead of Playwright's bundled Chromium. This is only needed for development; the site has no runtime dependencies.
