# 亿卡通（网页版 v1.3）

多站点酒馆角色卡中文浏览器（WyvernChat / TavernCard / RisuRealm / 像素酒馆），非官方工具，仅读取公开接口。

## 运行

```bash
cd wyvern-zh
bash start-all.sh       # 推荐：同时启动 SillyTavern（酒馆，:8788，崩溃自动重启）与网页版（:8787）
# 或仅网页版：
node server.js          # 或 bash start.sh；酒馆不可达时 /tavern/* 会优雅返回「酒馆未启动」页
```

默认地址：`http://127.0.0.1:8787/`。零第三方运行依赖（网页版仅 Node 标准库，建议 Node >= 18；酒馆为独立克隆的 SillyTavern，见 `tavern/`，其依赖已自含）。酒馆经 `/tavern/*` 反向代理访问（含 WebSocket 流式转发），带 sharecode 才放行；SillyTavern 配置见 `tavern/config.yaml`（listen=true、port=8788、whitelistMode=false、basicAuthMode=false、autorun 关闭、enableCorsProxy=true）。**安全提示：SillyTavern 只应通过本服务的 /tavern 反代并带分享码访问，不要把 8788 端口直接暴露公网。**

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址；仅本机使用可设 `127.0.0.1` |
| `WYVERN_API` | `https://api.wyvern.chat` | 上游公开接口 |
| `DEBUG` | 空 | 设为 `1` 打印请求日志 |

## 功能范围

- **多站点分块浏览**：首页按站点分成 WyvernChat、TavernCard、RisuRealm、像素酒馆四个区块，可切换「全部站点」总览或进入单个站点；区块内可独立加载更多，详情页可直达原站下载角色卡，自动下载也可指定来源站点。前三家均为公开接口、免登录、直连响应快；像素酒馆为国内中文原创卡集市（中国香港节点），列表与简介免登录浏览，完整人设与下载需先在「站点登录」模块登录（账户余额 ≥ $1），登录后自动经 auth 代理拉取完整卡并可正常导出标准 V2。
- **五层缓存（自动缓存图像与简介）**：① 服务端图片磁盘缓存（`cache/images/`，上限 600 张）；② 列表数据端侧缓存（参数指纹 key，10 分钟 TTL + stale-while-revalidate：命中不显示骨架屏、后台校新、「已更新到最新」闪现提示）；③ 详情数据端侧缓存（含已译字段，二次打开秒开 + 「正在核对最新」）；④ 翻译缓存（服务端持久化，设置页可见条目数）；⑤ 应用外壳 SW precache。SW 策略：`/api/image` cache-first 写回（800 条上限淘汰，失败返回占位图）、`/api/cards` 等 JSON network-first 写回（离线回退附 `x-yikatong-cached` 标记）、导航请求兜底 `offline.html`。设置页「数据与缓存」组提供自动缓存开关、容量统计（端侧数据 / 图片 / 翻译条目 / 总占用，接近配额 90% 金色警示）、策略选择与一键清理。
- **离线可用**：断网时列表 / 详情自动回退端侧缓存（卡片标注「已缓存」chip），顶栏下方出现持久离线条；浏览过的内容离线仍可看、可搜、可导出；恢复连接自动同步。
- **批量下载任务区**：下载管理弹窗新增五态任务行（排队中 ○ / 下载中 ● / 重试中 ↻ / 已完成 ✓ / 失败 ✕，图标+文字双编码），失败自动重试 2 次（退避 2s/8s）、行内 [重试] 与「重试全部失败」、弱网自动降并发并提示、断点续传恢复条（已完成的自动跳过）、任务可取消（已完成文件保留）、顶栏 N/M 进度徽章、后台完成系统通知（首次 ≥10 张任务时请求授权）。点击行展开来源 / 错误详情。
- **酒馆聊天（SillyTavern 已接入）**：站点行末尾「进入酒馆」pill 与详情页「去酒馆聊天」按钮先 `POST /api/tavern/enter` 凭分享码校验并种 `yk_tavern_share` HttpOnly cookie（一天有效），再整页跳转 `/tavern/`（SillyTavern 完整独立 UI，支持流式输出）。v18 起不再依赖 URL query 携带分享码（部署网关会剥 query）；代理侧 cookie 优先、query 兜底（本地直连调试可用）。发布命令 `bash start-all.sh` 同时拉起酒馆（:8788，崩溃自动重启）与网页版（:8787）。仅网页版启动时酒馆不可达会优雅返回「酒馆未启动」页，`/api/tavern/status` 实时探测可达性。
- **浏览与检索**：最新 / 热门排序、关键词搜索、标签多选筛选（438 个标签中文对照）、分页加载。
- **中文翻译**：列表自动翻译名称与简介；详情自动翻译全部字段，支持「显示中文 / 显示原文」切换；保留 `{{user}}` 等占位符；翻译结果写入导出 JSON 的 `zh` 字段。
- **翻译引擎**：免费公开接口（Google 系列 + MyMemory 兜底）、任意 OpenAI 兼容大模型接口（DeepSeek 等，Key 仅存浏览器 localStorage）；外部接口限流时自动降级为离线简译并提示。
- **收藏与导出**：本地收藏、收藏页签、**SillyTavern V2 标准角色卡导出**（`spec: "chara_card_v2"`、`spec_version: "2.0"`；PNG 的 `tEXt/chara` 元数据块置于 `IDAT` 之前，可直接导入酒馆 / SillyTavern / RisuAI；同时支持 V2 JSON 与含原文/译文备份的标准 V2 JSON）、一键复制。导出前自动确保详情已完整加载，避免导出空设定卡。
- **每日推荐与标签偏好**：按日期种子结合用户标签权重生成每日推荐，记录浏览/收藏/导出行为学习偏好，支持「换一批」与重置。
- **推荐榜自动下载**：可配置下载目录（相对项目根目录）、自动下载开关与数量（默认 20，1–100），自动把推荐榜角色卡保存为 V2 PNG + JSON；「下载管理」可查看、下载或删除文件。
- **Token 与余额**：统计翻译 token 消耗与调用次数（今日 / 累计），支持查询 OpenAI 兼容接口的账户余额（如 DeepSeek `/user/balance`）。
- **双主题 UI（明亮默认）**：暖紫纸感明亮主题为默认，深色主题可选、支持「跟随系统」；`<head>` 内联防白闪脚本（深色用户刷新无白闪），`<meta theme-color>` 与 manifest 随主题同步；全部颜色走 CSS 变量（组件层零硬编码色值），正文对比度 WCAG AA 达标；`prefers-reduced-motion` 全局降级、focus-visible 紫色柔光圈全覆盖、弹窗焦点困留。
- **刷新**：顶栏刷新按钮 + 移动端下拉刷新；「加载更多」带加载状态与失败重试。
- **图片代理**：仅允许白名单图源，经 `wsrv.nl` 代理并缓存到 `cache/images/`，避免直连被重置；内存 LRU 300 张、磁盘上限 600 张。
- **离线库**：读取 `data/*.jsonl` 实现本地检索与分页；在线接口失败时自动回退。
- **PWA**：manifest（亮色 `theme_color #F7F5FB`）+ Service Worker v14（图像 cache-first / JSON network-first 写回 / `offline.html` 导航兜底；图像缓存独立 `yikatong-img-v14` 可单独清理）。

- **独立站点登录模块**：顶栏「站点登录」入口，与免登录三站完全隔离；内置像素酒馆（账号密码 / Cookie 导入）与自定义 HTTPS 站点（Cookie 导入），支持登录态校验、站点余额查询、退出登录与受白名单限制的已登录代理。凭据仅存服务端 `data/auth-sessions.json`（权限 0600），不回传浏览器。

不做聊天、群聊、角色创建与社区功能。

## 抓取离线库

```bash
node crawl.js --pages 5 --limit 24
# 参数：--start N --delay ms --sort created_at|popular --order desc|asc
#       --q 关键词 --tags a,b --out data/cards.jsonl --slim
```

JSONL 按 `id` 去重，可断点续抓，并生成同名 `.meta.json` 统计。抓取后在顶栏「离线库」入口或数据源按钮切换。

## 目录结构

```
wyvern-zh/
├── server.js                HTTP 服务与路由
├── crawl.js                 公开角色卡抓取脚本
├── lib/
│   ├── config.js            环境变量与常量
│   ├── http.js              带超时/重试的请求工具
│   ├── wyvern.js            上游接口 + 严格字段白名单（slimCard / fullCard）
│   ├── tags-zh.js           标签中文词典与成人标记判断
│   ├── translate.js         免费/LLM 翻译、分段合批、占位符保护、缓存与降级
│   ├── images.js            图片白名单代理与缓存
│   ├── auth.js              独立站点登录模块（会话持久化、校验、受控代理）
│   ├── features.js          功能开关（酒馆等，翻转即上线）
│   └── offline.js           JSONL 离线库检索
├── public/
│   ├── index.html / styles.css / app.js
│   ├── offline.html         SW 导航兜底离线页（内联 CSS，无 JS 依赖）
│   ├── manifest.webmanifest / sw.js / icon-192.png / icon-512.png
├── tools/make_icons.py      PWA 图标生成（仅构建时需要 Pillow）
├── data/                    离线库 JSONL 输出目录
└── cache/                   自动生成：translate.json、images/
```

## 本地接口契约（安卓版可复用）

| 接口 | 说明 |
| --- | --- |
| `GET /api/health` | 服务状态、离线库与缓存统计 |
| `GET /api/sources` | 可用免登录站点列表（含 `features` 开关） |
| `GET /api/features` | 功能开关（`{ tavern: false }`，翻转即上线，前端零改动） |
| `POST /api/tavern/enter` | 酒馆入场：body `{ sharecode }` 校验通过后种 `yk_tavern_share` HttpOnly cookie 并返回 `{ ok, url }`；失败 403 |
| `GET /api/tavern/status` | 酒馆状态（真实探测本机 SillyTavern 可达性） |
| `GET\|POST /api/tavern/*` | 酒馆业务路由 stub，未开放一律 503 |
| `GET /api/cache/stats` | 图片磁盘缓存（张数/字节）与翻译缓存条目统计 |
| `POST /api/cache/clear-images` | 清空服务端图片磁盘缓存 |
| `POST /api/cache/clear` | 清空翻译缓存 |
| `GET /api/auth/sites` | 登录模块站点与脱敏登录状态（不含凭据） |
| `POST /api/auth/login` | `{ site, method, username, password, cookie, baseUrl }` 登录并保存凭据 |
| `POST /api/auth/verify` / `logout` / `balance` | 校验登录态 / 退出并清除凭据 / 查询站点余额 |
| `GET\|POST /api/auth/proxy?site=&path=` | 使用已登录凭据访问该站白名单 `/api/*` 路径 |
| `GET /api/cards?q=&tags=&sort=&order=&page=&limit=&source=` | 角色卡列表，`source=auto\|offline\|wyvern\|taverncard\|risu\|xstavern` |
| `GET /api/card/:id?source=` | 按指定站点获取角色详情 |
| `GET /api/card/:id?source=` | 角色详情（白名单字段，不含 `secrets` 等内部字段） |
| `GET /api/tags` | 标签与中文对照 `labels` |
| `POST /api/translate` | `{ texts, engine, llm }` → `{ translations, engine, cached, total, offline }` |
| `GET /api/image?u=&w=` | 图片代理与缓存 |
| `GET /api/offline` | 离线库统计 |
| `POST /api/cache/clear` | 清空翻译缓存 |
| `GET /api/recommend?weights=&offset=&count=&source=` | 每日推荐（按标签权重排序，可按站点） |
| `GET /api/usage` | 翻译 token 消耗统计 |
| `POST /api/balance` | 查询大模型账户余额 |
| `GET /api/downloads` | 下载目录、文件列表与任务进度 |
| `POST /api/downloads/config` | 设置下载目录、自动下载开关与数量 |
| `POST /api/downloads/run` | 启动推荐榜批量下载（`serial` 弱网串行；失败自动重试 2 次退避 2s/8s；已落盘文件自动跳过） |
| `POST /api/downloads/cancel` | 取消进行中的下载任务（已完成文件保留） |
| `POST /api/downloads/retry` | `{ id, source }` 单张失败重试 |
| `POST /api/downloads/card` | 保存单张角色卡到下载目录 |
| `GET/DELETE /api/downloads/file/:name` | 下载 / 删除单个文件 |
| `POST /api/export/save` | 保存前端生成的角色卡字节并返回真实 HTTP 下载链接 |

安卓版审核通过后可直接复用这套后端接口与字段白名单，前端换成原生界面或 WebView 外壳。

## 安全与限制

- `fullCard()` 严格白名单输出，绝不转发 `secrets`、`secretFields`、`moderation_events` 等内部字段。
- 登录模块凭据仅写服务端 `data/auth-sessions.json`（0600），任何接口都不返回 Cookie 或密码；自定义站点仅允许公网 HTTPS，代理路径限定白名单 `/api/*`，防止 SSRF；登录态失效最多保留 30 天。
- 服务默认无鉴权，仅适合本机 / 可信局域网，不要暴露公网；如暴露请设置 `HOST=127.0.0.1` 并加反向代理鉴权。
- 免费翻译为非官方网页接口，可能限速或失效；稳定翻译建议配置大模型 Key。
- 修改前端静态资源后须同步更新 `public/sw.js` 的 `CACHE_NAME`、`SHELL` 列表与 `index.html` 的 `?v=`。

## 审核后安卓版衔接建议

1. 复用 `lib/` 全部后端模块与 `/api/*` 契约，保证字段白名单与翻译占位符逻辑一致；
2. 安卓端优先做原生 Kotlin + WebView/Compose 外壳，或直接将 PWA 封装为 APK；
3. 收藏、设置与 API Key 迁移到安卓本地存储；补齐离线库预置与后台抓取；
4. 保持“只浏览、不聊天”的范围边界。
