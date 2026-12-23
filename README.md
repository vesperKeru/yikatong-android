# 亿卡通 · Android 版

WebView 原生壳 + 前端复用网页版全部功能。本项目无需本地安装 Android SDK 也能出 APK（见下方「自动构建」）。

## 功能

| 模块 | 说明 |
| --- | --- |
| 内核 | WebView 加载亿卡通线上站点，内置 `sharecode`，打开即用 |
| 下载 | 导出角色卡自动经系统 `DownloadManager` 落到 `Download/亿卡通/`，带通知 |
| JS 桥 | `window.AndroidBridge`：`saveBase64`（导出兜底写入）、`getClipboard`、`toast`、`translateBatch`（端侧翻译预留） |
| 链接分流 | 站内链接（workbuddy.host / wyvern.chat / taverncard.com / risuai / xstavern）留在壳内，其余走系统浏览器 |
| 文件关联 | 可从系统"文件"或微信里直接用亿卡通打开 `.json` / `.png` 角色卡 |
| 离线翻译 | **已实现**：ML Kit 端上翻译（本地模型，TFLite 自动启用 GPU/NPU 加速），首次使用自动下载语言包（约 30MB/语言），之后完全离线、零 token 消耗；自动语言识别，外语→中文；无 GMS 设备自动回退服务端翻译 |

## 目录结构

```
yikatong-android/
├── app/
│   ├── build.gradle.kts          # 依赖与 DEFAULT_URL 配置
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── java/com/yikatong/app/
│       │   ├── MainActivity.kt   # WebView 壳 + 下载 + 链接分流
│       │   └── Bridge.kt（同文件内）# JS 桥
│       └── res/                  # 图标 / 主题 / 网络安全白名单
├── .github/workflows/build-apk.yml
└── gradle/wrapper/gradle-wrapper.properties
```

## 自动构建（推荐）

1. 把本目录推到一个 GitHub 仓库；
2. Actions 会自动运行 `Build APK`；
3. 构建完成后在 Artifacts 里下载 `yikatong-debug-apk`，传到手机安装即可。

## 本地构建

```bash
cd yikatong-android
gradle wrapper            # 首次执行生成 gradlew（需本机已装 Gradle 或 Android Studio）
./gradlew assembleDebug   # 产物：app/build/outputs/apk/debug/app-debug.apk
```

也可直接用 Android Studio 打开本目录，Run 即可。

## 改站点地址

`app/build.gradle.kts` 里的 `DEFAULT_URL`，改完重新构建。

## 后续迭代路线

1. **无 GMS 设备翻译**：华为等无 Google Play Services 的机型上 ML Kit 不可用，可接 MLKit 独立分发版或 llama.cpp 量化模型（`LocalTranslator` 已做成独立引擎类，替换实现即可，前端零改动）。
2. **离线打包**：把网页版 `public/` 静态资源打包进 `assets/`，配合本地 API 代理实现完全离线浏览离线卡库。
3. **签名发布**：生成 release keystore 后加 `signingConfigs`，出正式版 APK。
