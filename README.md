# 亿卡通 · Android 版 v1.1.0

WebView 原生壳 + 网页版 v1.3 全部功能。网页端保持原样，原生层补齐系统集成；不需要电脑也能构建（GitHub Actions 或本机 Gradle）。

## v1.1 重构要点

| 模块 | 说明 |
| --- | --- |
| 架构 | `MainActivity` 拆分为 Compose 宿主 + `NativeBridge` + `AppPrefs` + `DownloadHelper` + `NotificationHelper` + `LocalTranslator` + `UrlPolicy`，不再把所有逻辑塞在一个文件里 |
| 网页对话框 | 实现 `onJsAlert/onJsConfirm/onJsPrompt`。网页版清缓存、清空收藏、退出站点登录、弱网批量下载确认都依赖 `confirm()`，此前会被 WebView 默认取消 |
| 通知 | 网页的 `Notification` API 桥接为原生通知（下载渠道、点击回到 App）；注入页面可见性，App 退到后台时批量下载完成通知能正常触发；Android 13+ 走系统授权 |
| 返回键 | 先关闭角色详情 / 各弹窗，再走 WebView 历史，最后才退出 |
| 剪贴板 | 网页“复制设定”走原生 ClipboardManager；`getClipboard` 给网页读取 |
| 下载 | 系统 `DownloadManager` 落到 `Download/亿卡通/`；导出接口失败时的 blob 回退由 JS 拦截后经 MediaStore 保存（Android 10+ 无需存储权限） |
| 离线 | App 内置 `assets/offline.html`：首次打开无网络或主页面加载失败时展示，重试按钮经原生重新加载 |
| 外链 | 同源留在壳内；`target="_blank"` 和其它站点交系统浏览器，`file/content/javascript` 等不安全 scheme 一律拦截 |
| 主题 | 网页 `meta[theme-color]` 变化时同步状态栏 / 导航栏颜色和图标明暗；无白闪、无暗色闪白 |
| 设置 | 网页「设置」底部自动注入「安卓版」分组，可打开原生面板：服务器地址、sharecode、端侧离线翻译开关、通知设置 |
| 备份恢复 | 备份收藏、网页设置、偏好与 API Key（含服务器配置、端侧翻译开关）为 JSON；恢复时校验文件来源并确认覆盖，切换站点后也能恢复 |
| 端侧翻译 | 修复 ML Kit 只下载源语言模型的旧问题，改为 `downloadModelIfNeeded()` 同时准备源/目标语言包；无 GMS/失败自动回退服务端 |
| 安全 | 移除失效的本地卡文件关联（网页版没有导入能力）；关闭云备份；明文仅允许 localhost，其余必须 HTTPS |
| 构建 | 补齐 Gradle Wrapper（`gradlew` + wrapper jar），CI 与本地命令统一为 `./gradlew assembleDebug` |

## 功能范围

- 多站点分块浏览：WyvernChat / TavernCard / RisuRealm / 像素酒馆，全部站点或单站切换。
- 列表 / 详情端侧缓存、翻译缓存、离线浏览与离线库（网页版 v1.3 行为，原生壳无需重复实现）。
- 中文翻译：列表与详情自动翻译，支持免费接口或任意 OpenAI 兼容大模型；原生 ML Kit 离线翻译优先。
- 收藏、SillyTavern V2 标准角色卡导出（PNG / JSON）、每日推荐、批量下载任务区、站点登录模块、Token 与余额。
- 网页版保持“只浏览，不聊天”的范围边界；酒馆接口预留 `features.tavern` 仍由网页端控制。

## 与网页版的衔接

应用默认加载 `https://ac3c30403b410bf20.app.workbuddy.host`（`BuildConfig.DEFAULT_BASE_URL`）并附带 `sharecode`。网页版代码不改，原生通过以下两条通道衔接：

1. `window.AndroidBridge`：`isNative`、`translateAsync`、`saveBase64`、`getClipboard`、`setClipboard`、`notify`、`notificationPermission`、`requestNotificationPermission`、`setThemeColor`、`openExternal`、`openSettings`、`backupData`、`restoreData`、`retryLoad`、`getVersionName`、`toast`。
2. document-start 注入的引导脚本：通知 / 可见性 / 剪贴板 / blob 下载 / 外链 / 返回键 / 设置入口 / 主题同步。

## 构建

### GitHub Actions

推送到 `main` / `master` 或手动运行 `Build APK`，在 Artifacts 下载 `yikatong-debug-apk`。

### 本地

```bash
./gradlew assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

用 Android Studio 打开根目录也可以直接 Run。需要 JDK 17、Android SDK Platform 34；如果配置了 `ANDROID_HOME` 或 `local.properties` 的 `sdk.dir` 即可。

在 arm64 Linux / 手机上本地构建时，Google 的 `aapt2` 只有 x86_64 版本，需要替换为 arm64 版（如社区维护的 [android-sdk-tools](https://github.com/lzhiyong/android-sdk-tools)），然后用参数指定：

```bash
./gradlew assembleDebug \
  -Pandroid.aapt2FromMavenOverride=/opt/android-sdk/build-tools/34.0.0/aapt2
```

`gradle.properties` 里把 Gradle 堆限制在 1536m 并采用 in-process Kotlin 编译，是为了让内存较小的手机也能构建；在电脑/CI 上不影响功能。

### 改默认站点

优先在 App 的「设置 → 安卓版设置」里改（立即生效，不用重装）。要改内置默认值，编辑 `app/build.gradle.kts` 的 `DEFAULT_BASE_URL` / `DEFAULT_SHARE_CODE` 后重新构建。

本机调试网页版时，可在电脑或手机的 Linux 环境里 `node server.js`（默认 `http://127.0.0.1:8787`），再把 App 服务器地址设为 `http://127.0.0.1:8787`。`localhost` / `127.0.0.1` 是唯一允许明文 HTTP 的地址；其它地址必须 HTTPS。

## 数据与权限

- 收藏、网页设置、偏好与 API Key 存在 WebView 的 localStorage，跟随服务器地址（不同站点各自独立）。
- 原生只保存服务器地址、sharecode、端侧翻译开关、通知是否询问过等壳配置，不读取 API Key。
- 备份文件包含明文 API Key，请在可信位置保存；恢复会覆盖当前收藏与网页设置。
- 权限：`INTERNET`、`ACCESS_NETWORK_STATE`、`POST_NOTIFICATIONS`（Android 13+ 运行时授权）、`WRITE_EXTERNAL_STORAGE`（仅 Android 9 及以下）。
- 应用关闭云备份（`allowBackup=false`），`usesCleartextTraffic=false`。

## 目录结构

```
yikatong-android/
├── app/src/main/java/com/yikatong/app/
│   ├── MainActivity.kt          Compose 宿主 + WebView + 对话框/返回/下载/备份
│   ├── NativeBridge.kt          window.AndroidBridge
│   ├── JsBootstrap.kt           document-start 注入脚本
│   ├── AppPrefs.kt              壳配置
│   ├── DownloadHelper.kt        DownloadManager 与文件名
│   ├── NotificationHelper.kt    通知渠道与权限状态
│   ├── LocalTranslator.kt       ML Kit 端侧翻译
│   ├── UrlPolicy.kt             URL 校验与白名单
│   ├── NativeSettingsSheet.kt   Compose 设置面板
│   └── YkTheme.kt               主题色
├── app/src/main/assets/offline.html
├── app/src/main/res/…           图标 / 主题 / 网络安全配置 / 通知图标
├── .github/workflows/build-apk.yml
└── gradle/wrapper/…
```

## 已知边界 / 后续路线

1. 推荐榜“批量下载”仍由网页服务端生成文件（网页版契约），在「下载管理」里点下载或导出时由原生落到 `Download/亿卡通/`；批量完成通知已原生化（需要 App 进程仍在运行；强制停止 App 后网页端的轮询不会继续）。
2. 端侧翻译依赖 GMS 的 ML Kit；无 GMS 设备自动回退服务端，后续可换 llama.cpp 量化模型（引擎已独立成 `LocalTranslator`）。
3. 本地 `.json` / `.png` 角色卡导入仍依赖网页版后续提供导入流程；当前 App 不再声明无实现的文件关联。
4. 应用仍为 debug 签名构建；正式发布需生成 release keystore 并配置 `signingConfigs`（不要把 keystore 提交到仓库）。
5. 离线库、翻译中转、推荐计算等仍由网页版服务端提供；App 默认连接线上站点，也支持本机 `http://127.0.0.1:8787`。把 Node 服务/离线库整体打包进 APK 需要后续单独做本机后端与 Node 运行时，本轮未实现。
