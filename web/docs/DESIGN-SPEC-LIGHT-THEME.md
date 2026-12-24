# 亿卡通 · 明亮主题视觉设计规范 v1.0

> 目标：更现代、明亮的双主题体系（明亮为默认）。明亮主题保留品牌紫 + 一抹粉/金的"酒馆气质"，用 2024-2026 主流手法呈现：暖调纸感底色、大圆角、柔和彩色阴影、适度玻璃拟态、克制的品牌渐变。
> 约束：纯原生 CSS，变量驱动；变量名尽量兼容现有 `styles.css`，可直接替换。

---

## 一、设计原则（4 条）

1. **纸感暖白，而非冷灰**。明亮底色带轻微紫罗兰暖调（HSL 260 附近，饱和度极低），呼应酒馆/二次元的柔软气质；避免纯 `#FFF` 大面积铺底造成的"工具感"与纯灰底的"后台感"。
2. **一个主色，一个渐变，其余靠层级**。品牌紫 `#7C5CFF` 是唯一主导色；品牌渐变（紫→粉）只出现在 3 个地方：主按钮、品牌标识、今日推荐区标题装饰。强调一律用 `accent-soft` 淡紫底 + 紫字，不叠加渐变。
3. **阴影有颜色，圆角有等级**。明亮主题下阴影必须带紫色调（`rgba(58,42,111,…)`），灰黑阴影会显脏；圆角分 5 级（8/12/16/22/999），卡片 16、弹窗 22，杜绝无圆角直角。
4. **图片区用暗色 scrim，界面区用亮色 surface**。封面图上的渐变遮罩、头像描边、收藏按钮底在两套主题里保持"暗"，保证图上文字/图标的可读性；其余界面元素全部走主题变量。
5. **避免清单**：不用纯黑文字（用紫墨色 `#221D38`）；不用大面积实色色块背景（用 soft 淡色）；玻璃模糊不超过 `blur(16px)` 且必须配 1px 亮边框；不做 neon 发光、不做全屏渐变横幅、卡片阴影不叠加多层重投影。

---

## 二、色彩系统

### 2.1 明亮主题推导

| 角色 | 取值 | 说明 |
|---|---|---|
| 页面底 `bg` | `#F7F5FB`（HSL 256 38% 97%） | 暖紫纸感白，比纯白低 3% 亮度 |
| 卡片表面 `surface` | `#FFFFFF` | 与底色形成 1 级浮起，靠阴影+边框区分 |
| 次表面 `surface-2` | `#F4F2FA` | 输入框、pill、内嵌块的底 |
| 三级表面 `surface-3` | `#EBE8F4` | hover 加深、code 底 |
| 正文 `text` | `#221D38`（HSL 252 31% 17%） | 紫墨色，对白底对比度 ≈ 13.9:1 |
| 次要文字 `text-soft` | `#4A4462` | 长文正文（角色卡设定内容），≈ 8.2:1 |
| 弱文字 `muted` | `#6E6884` | 简介、meta，≈ 5.2:1（AA 达标） |
| 最弱 `dim` | `#9A94AE` | 占位符、页脚 |
| 主色 `accent` | `#7C5CFF`（HSL 253 100% 68%） | 图标/链接/焦点；白底对比 ≈ 3.6:1，仅用于非正文 |
| 主色实底 `accent-strong` | `#6C3EF5` | 按钮底/选中态；白字对比 ≈ 5.4:1（AA） |
| 品牌渐变 | `135deg, #7C5CFF → #EA6EAE` | 紫→粉，二次元柔和感 |
| 金色 `gold` | 文字用 `#B45309`（≈ 5.0:1），填充用 `#F59E0B` | 收藏星标填充仍用 `#F59E0B`，图上可读 |
| 危险 `danger` | 文字 `#DC3D43` / 填充 `#E5484D` / 淡底 `rgba(229,72,77,.10)` | R18 角标在图上仍用高饱和实底 |
| 成功 `green` | 文字 `#17945C` / 填充 `#22C55E` | 在线状态点、登录成功徽章 |

### 2.2 语义层级规则

- **选中态**一律 = `accent-soft` 底 + `accent-strong` 文字/边框；只有"站点 pill"和"排序 seg"两个最高频筛选器允许 `accent-strong` 实底 + 白字。
- **R18 / 危险**：图上角标用 `rgba(229,72,77,.92)` 实底白字；界面内按钮用淡底 + 红字。
- **收藏星标**：亮/暗主题均用 `#F59E0B` 填充（图上唯一允许的高饱和金），按钮底用 scrim 半透明黑。

### 2.3 深色主题（保留可选）

沿用现有紫夜基调并微调：底色从 `#0b0a12` 提到 `#0E0C17`（蓝紫倾向更明确），卡片 `#171423`，accent 在暗底下提亮为 `#A78BFA`（深底对比更好）。所有语义变量成对提供，组件层零改动即可切换。

---

## 三、字体与排印（移动端优先）

字体栈不变：`-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif`。

| Token | 字号 | 字重 | 行高 | 用途 |
|---|---|---|---|---|
| `--fs-3xl` 26px | 750 | 1.25 | 详情页标题（大屏） |
| `--fs-2xl` 21px | 700 | 1.3 | 详情页标题（现值，移动端保留） |
| `--fs-xl` 17px | 700 | 1.35 | 区块标题（今日推荐 h2、站点块 h2） |
| `--fs-lg` 15px | 650 | 1.4 | 弹窗标题、卡片名（大屏） |
| `--fs-base` 14px | 400/500 | 1.55 | 正文基准（body） |
| `--fs-md` 13px | 500/600 | 1.5 | 按钮、seg、卡片名（移动端）、字段正文 |
| `--fs-sm` 12px | 400/500 | 1.5 | 简介、pill、chip、meta |
| `--fs-xs` 11px | 400/600 | 1.45 | 角标、来源标、页脚、mini-tag |

规则：
- 中文字重只用 4 档：400 / 500 / 600 / 700（避免 650/750 在部分安卓字体上回退异常，渐变处可保留 650 等值 600）。
- 行高：标题 1.3，正文 1.55~1.7（角色卡设定长文用 1.7）。
- 全站不小于 11px；卡片简介移动端最小 12px。
- 字间距：仅品牌副标题和 uppercase 分组标题用 `letter-spacing: .8~1.2px`，正文一律 0。

---

## 四、布局与间距（8pt 网格）

- 基准单位 **4px**，常用阶：4 / 8 / 12 / 16 / 20 / 24 / 32 / 40（`--space-1` ~ `--space-8`）。
- 容器：`max-width: 1280px` 不变；页面左右 padding 移动端 12px、桌面 16px（维持现状）。
- 卡片网格：桌面 4 列 gap 16 / ≤1060px 3 列 gap 14 / ≤760px 2 列 gap 12；卡片内 padding 统一 12px（移动端 10px）。
- 分区（今日推荐、站点块之间）统一 24px 垂直间距（现为 18/26px，统一为 `--space-5` 24px 附近，视觉更整）。
- 顶栏高度 60px、工具条吸顶偏移（`--top-h` / 移动端 101px）机制不变。

---

## 五、关键组件视觉规范

### 5.1 顶栏（玻璃拟态主场景）
- 背景 `--glass`（亮：`rgba(255,255,255,.72)`）+ `backdrop-filter: blur(16px)` + 底部 1px `--border`。
- 搜索框：`surface-2` 底、radius 12、高 40px；聚焦时 `border-color: accent` + `--ring`（3px 紫色柔光圈），底色不变（亮主题下变灰反而显脏）。
- 图标按钮 38×38、radius 12；hover/active = `surface-2` 底 + `text` 色图标；徽章用 `accent-strong` 实底白字，收藏徽章可用金。

### 5.2 站点切换 pill / 排序 seg
- pill：高 30px、radius 999、`surface` 底 + 1px `--border`（亮主题下比现在的 surface-2 更"贴纸"感）；active = `accent-strong` 实底白字 + `--shadow-accent`。
- seg：容器 `surface-2` 底 radius 12，选中项白底（亮主题）+ `--shadow-sm` —— 这是 2024 主流 segmented 控件做法，比"选中项变紫底"更现代。

### 5.3 角色卡卡片（重点）
- 容器：`surface` 白底、radius 16、1px `--border`、默认 `--shadow-sm`。
- **hover（仅桌面）**：`translateY(-3px)` + `border-color: accent-border` + `--shadow`（带紫色调）；不做缩放。
- 封面：4/3，radius 顶部继承；`cover-shade` 渐变改为 `linear-gradient(180deg, rgba(20,14,40,0) 40%, rgba(20,14,40,.62) 100%)` —— 两主题共用暗 scrim（亮主题下白底卡片配暗色图底反而对比清晰）。
- 头像：56×56、radius 14、3px 白描边（两主题统一用 `#FFFFFF` 描边，亮主题天然成立，暗主题比 surface 描边更利落）+ `--shadow-sm`；占位 fallback 同规格，底色 `--surface-3`、字色改用 `--accent-strong`（原金色在白底上偏脏）。
- 收藏星标：30×30、scrim 底 `rgba(20,14,40,.45)` + blur(8px)、radius 10；点亮 `#F59E0B`。
- 名称 `--fs-md` 650（移动端）/ `--fs-lg`（桌面）；简介 `--fs-sm` muted 两行截断；mini-tag：`surface-2` 底 + `text-soft` 字色（原 `#bcb3d6` 硬编码必须替换）。
- 底部 foot：去掉上边框，改为 8px 上间距 + `dim` 色 11px（亮主题下分割线让小卡片显碎）。

### 5.4 今日推荐区（品牌感唯一释放区）
- 外层不做整块渐变底。标题行前加 8×24 圆角短条，填充 `--gradient-brand`，即可建立"今日推荐"专属识别。
- 横滑 item：158px 宽、radius 14、白卡同卡片规范；`di-reason` 推荐理由用 `accent-strong`。
- "换一批"chip 保持现有样式。

### 5.5 模态弹窗（详情抽屉 / 设置 / 下载 / 离线库）
- backdrop：`--backdrop`（亮 `rgba(28,22,54,.40)`）+ blur(6px)。
- 居中弹窗：`surface` 白底、radius 22、`--shadow-lg`、去边框（亮主题白卡 + 大阴影已足够分层）；头部 16px padding + 底部 1px `--border`。
- 详情抽屉：宽度 `min(680px,100%)` 不变；hero 底部渐变与卡片 scrim 同规格；hero 内文字白色（图上区域，主题无关）；正文区字段卡 `surface` 底改 `surface-2` 内嵌感（亮主题下"白卡套白卡"需层级差），正文长文字 `--text-soft`、行高 1.7。
- 导出选项行：`surface-2` 底 radius 12，hover = `accent-softer` 底 + `accent-border` 边。

### 5.6 按钮体系
| 类型 | 默认 | hover | 说明 |
|---|---|---|---|
| primary | `accent-strong` 白字，radius 12，36px 高 | 加深至 `#5B2FE0` + `--shadow-accent` | 全站唯一实底色按钮 |
| secondary | `surface` 底 + 1px `--border-strong` + `text` | `surface-2` 底 | 亮主题下"白底描边按钮"更现代 |
| ghost | `surface-2` 底 + `muted` 字 | `text` 字 + `surface-3` 底 | 工具条内动作 |
| danger | `danger-soft` 底 + 1px 红边 + `danger` 字 | 底加深至 .16 | 破坏性操作 |
- 统一 `:active { transform: scale(.97) }`；focus-visible 一律 `--ring`。

### 5.7 输入框 / 下拉
- 36px 高、radius 12、`surface-2` 底、1px `--border`；focus = `accent` 边 + `--ring`；placeholder `--dim`。textarea（cookie 输入）同规格。

### 5.8 状态栏 / toast
- 状态行：pulse 点改 `green`（在线）系；文字 `--muted` 12px。
- toast：**亮主题用深底反色**（`#221D38` 底 + `#F2EFFA` 字 + radius 14 + `--shadow-lg`），是 2024 主流做法且在白页面上最醒目；暗主题沿用 `surface-3` 底。

### 5.9 骨架屏
- 亮主题 shimmer：`linear-gradient(90deg, #F1EEF8 25%, #FAF8FE 50%, #F1EEF8 75%)`（紫灰系，不用纯灰）；暗主题沿用现有值。动画 1.4s 不变。

---

## 六、动效规范

| 场景 | 时序 | 曲线 |
|---|---|---|
| 颜色/边框/底色过渡 | 180ms | ease |
| 卡片 hover 浮起、pill 选中 | 200ms | cubic-bezier(.2,.8,.2,1) |
| 弹窗入场（fade + scale 0.96→1 / 抽屉 slide） | 240ms | cubic-bezier(.2,.8,.2,1) |
| 关闭弹窗 | 160ms | ease-in |
| toast 入场 | 200ms 上滑 8px | 同上 |
| 收藏星标点亮 | 200ms scale 1→1.25→1 | 弹一下（keyframes pop） |

- 全局统一 `--ease-out: cubic-bezier(.2,.8,.2,1)`、`--dur-fast:150ms / --dur-base:200ms / --dur-slow:300ms`。
- 骨架屏 shimmer、pulse 保留；新增 `@media (prefers-reduced-motion: reduce)` 关闭位移与 shimmer。
- 微交互只做三处：星标 pop、下载进度条 width 过渡（已有）、刷新按钮 spin（已有）。不添加视差/浮动装饰动画。

---

## 七、CSS 变量表（可直接替换）

### 7.1 `:root` —— 明亮主题（默认）

```css
:root {
  /* ===== 页面与表面 ===== */
  --bg: #F7F5FB;              /* 页面底：暖紫纸感白 */
  --bg-soft: #F1EEF8;         /* 骨架屏底 / 分区底 */
  --surface: #FFFFFF;         /* 卡片 / 弹窗 / pill */
  --surface-2: #F4F2FA;       /* 输入框 / 内嵌块 / ghost 按钮 */
  --surface-3: #EBE8F4;       /* hover 加深 / code 底 */
  --surface-hover: #F7F5FD;   /* 列表行 hover */

  /* ===== 文本 ===== */
  --text: #221D38;            /* 主文字（紫墨色） */
  --text-soft: #4A4462;       /* 长文正文 / 设定内容 */
  --muted: #6E6884;           /* 次要：简介、meta、hint */
  --dim: #9A94AE;             /* 占位符、页脚、最弱 */
  --on-accent: #FFFFFF;       /* 主色实底上的文字 */

  /* ===== 边框 ===== */
  --border: rgba(34, 29, 56, .08);
  --border-strong: rgba(34, 29, 56, .16);
  --accent-border: rgba(124, 92, 255, .35);   /* 选中/聚焦态边框 */

  /* ===== 品牌主色 ===== */
  --accent: #7C5CFF;          /* 图标 / 链接 / 焦点 */
  --accent-strong: #6C3EF5;   /* 实底按钮 / 选中态（白字 AA 达标） */
  --accent-strong-hover: #5B2FE0;
  --accent-soft: rgba(124, 92, 255, .10);     /* 选中底 / 徽章底 */
  --accent-softer: rgba(124, 92, 255, .06);   /* 更淡的 hover 底 */
  --gradient-brand: linear-gradient(135deg, #7C5CFF, #EA6EAE);

  /* ===== 语义色 ===== */
  --gold: #B45309;            /* 金色·文字（AA） */
  --gold-strong: #F59E0B;     /* 金色·填充：星标、离线点、进度条 */
  --gold-soft: rgba(245, 158, 11, .12);
  --danger: #DC3D43;
  --danger-strong: #E5484D;
  --danger-soft: rgba(229, 72, 77, .10);
  --green: #17945C;
  --green-strong: #22C55E;
  --green-soft: rgba(34, 197, 94, .12);

  /* ===== 玻璃层 / 遮罩 ===== */
  --glass: rgba(255, 255, 255, .72);          /* 顶栏 / 工具条 */
  --glass-strong: rgba(255, 255, 255, .85);   /* 吸顶滚动加深态 */
  --backdrop: rgba(28, 22, 54, .40);          /* 弹窗遮罩 */
  --scrim: rgba(20, 14, 40, .62);             /* 封面图暗色 scrim（两主题共用） */
  --scrim-btn: rgba(20, 14, 40, .45);         /* 图上按钮底（星标/关闭） */

  /* ===== 阴影 / 焦点 ===== */
  --shadow-sm: 0 1px 2px rgba(34, 29, 56, .05), 0 2px 8px rgba(34, 29, 56, .06);
  --shadow: 0 4px 16px rgba(58, 42, 111, .10), 0 12px 32px rgba(58, 42, 111, .08);
  --shadow-lg: 0 8px 24px rgba(58, 42, 111, .14), 0 24px 60px rgba(58, 42, 111, .16);
  --shadow-accent: 0 4px 14px rgba(124, 92, 255, .30);
  --ring: 0 0 0 3px rgba(124, 92, 255, .22);

  /* ===== 圆角 ===== */
  --radius-xs: 8px;
  --radius-sm: 12px;
  --radius: 16px;             /* 兼容现有 --radius 用途（卡片） */
  --radius-lg: 22px;          /* 弹窗 */
  --radius-full: 999px;

  /* ===== 排印 ===== */
  --font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif;
  --fs-xs: 11px; --fs-sm: 12px; --fs-md: 13px; --fs-base: 14px;
  --fs-lg: 15px; --fs-xl: 17px; --fs-2xl: 21px; --fs-3xl: 26px;

  /* ===== 间距（8pt 网格，4px 基准） ===== */
  --space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px;
  --space-5: 24px; --space-6: 32px; --space-7: 40px; --space-8: 64px;

  /* ===== 动效 ===== */
  --ease-out: cubic-bezier(.2, .8, .2, 1);
  --dur-fast: 150ms; --dur-base: 200ms; --dur-slow: 300ms;

  /* ===== 其它 ===== */
  --scrollbar-thumb: rgba(34, 29, 56, .18);
  --top-h: 60px;
}
```

### 7.2 `[data-theme="dark"]` —— 深色主题覆盖

```css
[data-theme="dark"] {
  /* ===== 页面与表面 ===== */
  --bg: #0E0C17;
  --bg-soft: #0B0A12;
  --surface: #171423;
  --surface-2: #1F1B30;
  --surface-3: #282345;
  --surface-hover: #221E33;

  /* ===== 文本 ===== */
  --text: #F2EFFA;
  --text-soft: #D8D2E8;       /* 即原硬编码 #d8d2e8 */
  --muted: #A39CBB;
  --dim: #736C8C;
  --on-accent: #FFFFFF;

  /* ===== 边框 ===== */
  --border: rgba(255, 255, 255, .08);
  --border-strong: rgba(255, 255, 255, .16);
  --accent-border: rgba(167, 139, 250, .45);

  /* ===== 品牌主色 ===== */
  --accent: #A78BFA;
  --accent-strong: #8B5CF6;
  --accent-strong-hover: #9A70FF;
  --accent-soft: rgba(167, 139, 250, .14);
  --accent-softer: rgba(167, 139, 250, .08);
  --gradient-brand: linear-gradient(135deg, #8B5CF6, #D97FB0);

  /* ===== 语义色 ===== */
  --gold: #F5B942;
  --gold-strong: #F59E0B;
  --gold-soft: rgba(245, 185, 66, .14);
  --danger: #F87171;
  --danger-strong: #F0424B;
  --danger-soft: rgba(248, 113, 113, .14);
  --green: #4ADE80;
  --green-strong: #4ADE80;
  --green-soft: rgba(74, 222, 128, .14);

  /* ===== 玻璃层 / 遮罩 ===== */
  --glass: rgba(14, 12, 23, .72);
  --glass-strong: rgba(14, 12, 23, .84);
  --backdrop: rgba(5, 4, 10, .66);
  --scrim: rgba(20, 14, 40, .62);
  --scrim-btn: rgba(10, 8, 20, .55);

  /* ===== 阴影 / 焦点 ===== */
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, .3), 0 2px 8px rgba(0, 0, 0, .25);
  --shadow: 0 12px 32px rgba(0, 0, 0, .38);
  --shadow-lg: 0 24px 60px rgba(0, 0, 0, .5);
  --shadow-accent: 0 4px 14px rgba(139, 92, 246, .35);
  --ring: 0 0 0 3px rgba(167, 139, 250, .28);

  /* ===== 动效 / 其它 ===== */
  --scrollbar-thumb: rgba(255, 255, 255, .16);
  --top-h: 60px;
  /* 圆角、排印、间距、ease/dur 与亮主题一致，无需覆盖 */
}
```

### 7.3 现有硬编码颜色 → 变量映射表（迁移必查）

| 现有硬编码 | 位置 | 替换为 |
|---|---|---|
| `rgba(11,10,18,.84)` / `.78` | 顶栏、工具条背景 | `var(--glass)`（滚动后可切 `--glass-strong`） |
| `rgba(5,4,10,.72/.74)` | detail/modal backdrop | `var(--backdrop)` |
| `rgba(11,10,18,.72) → .8` 渐变 | cover-shade、di-shade、detail-cover-fade | `var(--scrim)` 构成的渐变 |
| `rgba(11,10,18,.62)` | card-fav、detail-close 底 | `var(--scrim-btn)` |
| `#ddd3ff` / `#d8ccff` | filter-chip、detail badges、detail-progress、interest-tag 文字 | `var(--accent-strong)`（亮）自动切深 |
| `#bcb3d6` / `#c7bfdd` | mini-tag、detail-tag 文字 | `var(--text-soft)` |
| `#d8d2e8` | field-content、greeting-item 文字 | `var(--text-soft)` |
| `#e4dcff` | hint code 文字 | `var(--text-soft)` |
| `#fde9b8` | xs-login-hint 文字 | `var(--gold)` |
| `rgba(167,139,250,.3~.5)` 各处边框 | filter-chip、detail-badges 等 | `var(--accent-border)` |
| `rgba(248,113,113,…)` / `rgba(245,185,66,…)` / `rgba(74,222,128,…)` | 各徽章淡底 | `--danger-soft` / `--gold-soft` / `--green-soft` |
| `#9a70ff`（primary hover） | `.btn.primary:hover` | `var(--accent-strong-hover)` |
| body::before 两个 radial-gradient | 全局氛围光 | 亮：`rgba(124,92,255,.10)` + `rgba(245,158,11,.07)`；暗：维持现值（用 `--glow-1/--glow-2` 两个变量收编） |
| `#0d0b16`（index.html theme-color / 品牌描边） | meta、SVG | theme-color 需 JS 随主题切换；SVG 品牌渐变两主题通用，保留 |

---

## 八、实现优先级建议

1. **P0 · 换变量表 + 清理硬编码（收益最大，约占 80% 视觉效果）**：将 7.1/7.2 两张表写入 `styles.css` 顶部，按 7.3 映射表把散落的硬编码色全部替换为变量。这一步完成后明亮主题即"基本成立"，且暗主题一键切换零成本。`body::before` 氛围光、cover-shade、玻璃顶栏三处必须同步改，否则亮主题会"漏黑"。
2. **P1 · 卡片与顶栏精修**：白卡 + 紫调阴影 + hover 规范（5.3）、玻璃顶栏与搜索框 ring（5.1）、seg 改"选中项白底浮起"（5.2）。这是用户停留最久的区域，直接决定"现代感"。
3. **P1 · 主题切换机制**：`document.documentElement.dataset.theme` + localStorage + `<meta theme-color>` 动态更新 + 初始无闪烁内联脚本；默认 light。
4. **P2 · 今日推荐区 / 按钮体系 / toast 反色**：渐变短条、primary 渐变可选升级、toast 深底反色。
5. **P3 · 动效与无障碍**：统一 `--ease-out/--dur-*`、星标 pop、`prefers-reduced-motion`、focus-visible ring 全覆盖。
6. **P3 · 安卓 App / PWA 一致性**：manifest `theme_color`/`background_color` 随默认主题更新为 `#F7F5FB`；splash 图适配亮底。

> 风险提示：唯一需要回归测试的是"图上元素"（cover-shade、头像描边、星标、R18 角标、来源标）——它们刻意不随主题变化，逐站检查四站封面明暗差异下文字可读性即可。
