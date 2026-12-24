# 亿卡通 · 内置酒馆聊天模块 视觉设计规范 v1.0

> 定位：内置酒馆聊天界面（移动端优先 PWA，vanilla JS，大量手机 WebView 用户）。
> 本规范只做视觉定义，不写业务代码；所有颜色字面量仅出现在下方 token 表，组件层一律引用变量。
> 依据：`public/styles.css`（实际变量名）+ `docs/DESIGN-SPEC-LIGHT-THEME.md` v1.0。

---

## 一、设计原则（5 条）

1. **沉浸但不出戏**。消息区直接铺在页面底色 `--bg` 上（不加第二层"聊天容器"），复用现有玻璃顶栏 + 底部玻璃输入栏，前后两块玻璃夹住中间纸感底色，形成"对话沉浸感"。不做 SillyTavern 式暗黑复刻 UI。
2. **颜色用层级说话，不用色块轰炸**。全模块只有一个实底色：用户气泡 `accent-strong` 系（亮紫/深紫），其余一切（角色气泡、输入框、抽屉、设置面板）全部走 `surface` 层级。品牌渐变 `--gradient-brand` 在本模块只允许出现 1 处：发送按钮。
3. **气泡圆角带"方向感"**。气泡 16px 圆角 + 靠头像一侧收 6px，形成微妙的指向性，代替 SillyTavern 的直角楼层框。
4. **流式输出是"活的文字"，不是"加载中"**。流式光标是一条 2px 紫色竖线在文末呼吸，等待首 token 时才出现三点打字动画；两者不并存。
5. **避免清单**：不做气泡阴影叠加（只给 `--shadow-sm` 且仅角色气泡有）；不做头像大圆环发光；不做每字符打字机 delay 动画（WebView 上会卡）；时间戳不用 `--dim`（装饰色，不达 AA）；禁止任何 `inset:` 简写与 CSS 嵌套。

---

## 二、设计 Token

### 2.1 直接复用的现有变量（禁止重定义）

`--bg` `--bg-soft` `--surface` `--surface-2` `--surface-3` `--text` `--text-soft` `--muted`
`--border` `--border-strong` `--accent` `--accent-strong` `--accent-strong-hover` `--accent-soft` `--accent-softer` `--accent-border`
`--glass` `--glass-fallback` `--backdrop` `--backdrop-fallback` `--avatar-ring`
`--shadow-sm` `--shadow` `--shadow-lg` `--shadow-accent` `--ring`
`--radius-xs`(8) `--radius-sm`(12) `--radius`(16) `--radius-lg`(22) `--radius-full`(999)
`--fs-*` `--space-1..8` `--ease-out` `--dur-fast/base/slow` `--top-h` `--toast-bg` `--toast-fg` `--scrollbar-thumb`

> 注意：正文色是 `--text`（紫墨 #221D38），不存在 `--fg`；引用时以 `styles.css` 为准。

### 2.2 新增酒馆专用 token（追加到 `:root` 与 `[data-theme="dark"]`）

```css
:root {
  /* ===== 酒馆 · 聊天气泡 ===== */
  --tav-bubble-user-bg: var(--accent-strong);        /* 用户气泡实底 #6C3EF5 */
  --tav-bubble-user-fg: #FFFFFF;                     /* 白字，对比 ≈5.4:1 AA */
  --tav-bubble-role-bg: var(--surface);              /* 角色气泡 = 卡片白 */
  --tav-bubble-role-fg: var(--text-soft);            /* 长文正文色，≈8.2:1 */
  --tav-bubble-role-border: var(--border);
  /* ===== 酒馆 · 流式 / 打字 ===== */
  --tav-stream-cursor: var(--accent-strong);         /* 流式光标 */
  --tav-typing-dot: var(--accent-strong);            /* 打字三点 */
  --tav-stream-chunk-fade: 150ms;                    /* 追加文本淡入时长 */
  /* ===== 酒馆 · 结构 ===== */
  --tav-msg-avatar-ring: var(--avatar-ring);         /* 头像描边 2px */
  --tav-time: var(--muted);                          /* 时间戳（AA 达标才可用） */
  --tav-quote-bar: var(--accent-border);             /* 引用楼层左侧竖条 */
  --tav-input-bar-bg: var(--glass);                  /* 底部输入栏玻璃底 */
  --tav-input-bar-bg-fallback: var(--glass-fallback);
  --tav-field-bg: var(--surface-2);                  /* 输入框内底 */
  /* ===== 酒馆 · 操作条 ===== */
  --tav-actionbar-bg: var(--surface);
  --tav-actionbar-border: var(--border-strong);
}

[data-theme="dark"] {
  /* 用户气泡单独调深：dark 下 --accent-strong(#8B5CF6) 对白字仅 ≈4.2:1 不达标，
     换 #7C3AED 后白字对比 ≈5.7:1 AA 达标 */
  --tav-bubble-user-bg: #7C3AED;
  --tav-bubble-user-fg: #FFFFFF;
  --tav-bubble-role-bg: var(--surface);              /* #171423 */
  --tav-bubble-role-fg: var(--text-soft);
  --tav-bubble-role-border: var(--border);
  --tav-stream-cursor: var(--accent);                /* #A78BFA，暗底更亮 */
  --tav-typing-dot: var(--accent);
  --tav-msg-avatar-ring: var(--avatar-ring);
  --tav-time: var(--muted);
  --tav-quote-bar: var(--accent-border);
  --tav-input-bar-bg: var(--glass);
  --tav-input-bar-bg-fallback: var(--glass-fallback);
  --tav-field-bg: var(--surface-2);
  --tav-actionbar-bg: var(--surface-2);
  --tav-actionbar-border: var(--border-strong);
}
```

### 2.3 错误 / 状态（复用语义色，不新增）

| 场景 | 底 | 边 | 文字 |
|---|---|---|---|
| 请求失败气泡 | `--danger-soft` | `1px solid --danger-border` | `--danger` |
| API 测试成功徽章 | `--green-soft` | `--green-border` | `--green` |
| 余额不足/离线提示 | `--gold-soft` | `--gold-border` | `--gold` |

---

## 三、布局规范

### 3.1 手机竖屏（≤760px，主场景）

```
┌────────────────────────────┐
│ 顶栏 56px（玻璃）           │ ← 返回 ‹ | 角色名+头像 | ⚙ 设置
├────────────────────────────┤
│                            │
│ 消息区  flex:1             │ ← 直接铺 --bg，无二层容器
│   左右 padding 12px        │
│   列底 16px 顶 12px        │
│                            │
├────────────────────────────┤
│ 输入栏（玻璃，sticky bottom）│ ← 输入框 + 发送/停止
│  padding-bottom 加安全区    │
└────────────────────────────┘
```

- 整体用 `height: 100dvh` 的 flex column（`dvh` 需兜底：先写 `height: 100vh;` 再写 `height: 100dvh;`，老 WebView 读前者）。
- 顶栏高 56px，结构与现有 `.topbar` 一致：`--glass` 底 + `blur(16px)` + 底部 1px `--border`；返回按钮复用 `.icon-btn`（38×38）。
- 输入栏：`position: sticky/fixed; top:auto; right:0; bottom:0; left:0;`（**禁用 `inset:` 简写**），`--glass` 底 + 上边 1px `--border`；内边距 `12px` + `calc(12px + env(safe-area-inset-bottom, 0px))`，env 前先写一行 `padding-bottom: 12px;` 兜底。
- 消息列：满宽（消息区左右 padding 12px），气泡自身限制 `max-width: 78%`。

### 3.2 桌面 / 横屏（>760px）

- 消息列与输入栏内容共用同一约束：`max-width: 820px; margin: 0 auto;`（聊天应用惯例 720–860px 区间，取中值；820px 下 78% 气泡 ≈ 640px，长段落阅读舒适）。
- 顶栏内部、输入栏内部同样包一层 820px 容器，保证三段对齐成一根"中轴"。
- 消息区左右 padding 提升到 16px；输入框高度 36px→40px。
- hover 生效：消息行 hover 显示操作条（见 §4.6）。

### 3.3 键盘弹出（WebView 关键场景）

- 监听 `visualViewport` resize 时把输入栏吸在可视区底部；禁止依赖 100vh 变化猜测。
- 输入框 `font-size: 16px`（防 iOS Safari 聚焦自动放大，本模块例外于 `--fs-base`）。

---

## 四、组件视觉规范

### 4.1 消息气泡

```css
.tav-msg { display: flex; gap: var(--space-2); padding: 4px 0; align-items: flex-end; }
.tav-msg.user { flex-direction: row-reverse; }

.tav-msg-avatar {
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: var(--radius-sm); object-fit: cover;
  border: 2px solid var(--tav-msg-avatar-ring);
  background: var(--surface-3); box-shadow: var(--shadow-sm);
}
/* 无头像 fallback：同规格占位块，居中显示角色名首字 */
.tav-msg-avatar.is-fallback {
  display: grid; place-items: center;
  font-size: 15px; font-weight: 700; color: var(--accent-strong);
}

.tav-bubble {
  max-width: 78%;
  padding: 10px 14px;
  border-radius: var(--radius);            /* 16px */
  font-size: var(--fs-base); line-height: 1.65;
  word-break: break-word; white-space: pre-wrap;
}
/* 靠头像一侧收 6px，形成方向感 */
.tav-msg.user  .tav-bubble { border-bottom-right-radius: 6px; }
.tav-msg.role  .tav-bubble { border-bottom-left-radius: 6px; }

/* 角色气泡 */
.tav-msg.role .tav-bubble {
  background: var(--tav-bubble-role-bg);
  color: var(--tav-bubble-role-fg);
  border: 1px solid var(--tav-bubble-role-border);
  box-shadow: var(--shadow-sm);
}
/* 用户气泡（模块内唯一实底色） */
.tav-msg.user .tav-bubble {
  background: var(--tav-bubble-user-bg);
  color: var(--tav-bubble-user-fg);
  box-shadow: none;
}
/* 用户气泡内引用文本降为半透明白 */
.tav-msg.user .tav-quote { color: rgba(255,255,255,.82); border-color: rgba(255,255,255,.35); }
```

- 头像：**只有角色气泡带头像**；用户侧不显示头像（省宽度、更现代），布局仍 row-reverse 对齐 flex-end。
- 时间戳：气泡下方独立一行，`font-size: var(--fs-xs); color: var(--tav-time);`，跟随气泡对齐侧，上边距 2px。连续同一角色消息（间隔 <3 分钟）省略头像与时间戳，仅留 `margin-top: 2px` 的紧凑堆叠。
- 气泡内引用楼层：左侧 3px `--tav-quote-bar` 竖条 + `--surface-2` 底（用户气泡内用半透明白）+ 圆角 `var(--radius-xs)` + `padding: 6px 10px`，文字 `--fs-sm`。

### 4.2 流式输出中

```css
/* 首token 前的等待：三点打字动画（挂在角色气泡内） */
.tav-typing { display: inline-flex; gap: 5px; padding: 14px 16px; }
.tav-typing i {
  width: 6px; height: 6px; border-radius: 50%;
  background: var(--tav-typing-dot);
  animation: tav-typing 1.2s infinite;
}
.tav-typing i:nth-child(2) { animation-delay: .15s; }
.tav-typing i:nth-child(3) { animation-delay: .3s; }

/* 流式文本末尾的光标：2px 紫色竖线，与文字基线等高 */
.tav-cursor {
  display: inline-block; width: 2px; height: 1.1em;
  margin-left: 2px; vertical-align: text-bottom;
  background: var(--tav-stream-cursor); border-radius: 1px;
  animation: tav-blink 1s step-end infinite;
}

/* 追加 chunk 的淡入：只对新增节点，不做全气泡重绘动画 */
.tav-chunk { animation: fadein var(--tav-stream-chunk-fade) ease; }  /* 复用现有 fadein */
```

- 打字三点与流式光标互斥：收到首个 token 立即移除 `.tav-typing` 节点，挂 `.tav-cursor`；`stop` 后移除光标。
- 流式期间禁止给气泡加任何 box-shadow/边框动画（避免 WebView 每帧重绘）。

### 4.3 角色选择页 / 抽屉

- 入口：顶栏「开始聊天」进入时显示全屏角色选择抽屉；详情页「开始聊天」直达对话。
- 手机端 = 底部抽屉：`position: fixed; top:auto; right:0; bottom:0; left:0;`，`max-height: 82vh; border-radius: var(--radius-lg) var(--radius-lg) 0 0; background: var(--bg);`，顶部居中放 40×5 `--border-strong` 抓手条。桌面端 = 右侧滑入抽屉（复用 `.detail-panel` 结构：`width: min(680px, 100%)`）。
- 卡片列表：**直接复用现有 `.card` 网格组件**（`--surface` 底、radius 16、`--shadow-sm`、封面 4/3 padding 占位 + `@supports aspect-ratio` 升级、头像 56×56 白描边、`.mini-tag`、`.card-foot`），每卡右下角替换「开始对话」ghost 小按钮（高 30px、`--accent-soft` 底 + `--accent-strong` 字）。本地导入入口为列表首位的虚线卡：`border: 1.5px dashed var(--border-strong)`、`--surface-2` 底、居中 "＋ 导入本地角色卡"。
- 抽屉搜索框复用 `.search-wrap` 规格（40px 高、`--surface-2` 底、focus `--ring`）。

### 4.4 API 设置面板

- 容器：复用 `.modal`（`--surface` 底、radius 22、`--shadow-lg`）+ `.setting-group` 分组标题（uppercase、`--accent-strong`）。
- 字段：**直接复用 `.field`**（label `--fs-sm --muted` + input 36px 高、`--surface-2` 底、radius 12、focus `accent` 边 + `--ring`）。
  - 接口地址（type=url，placeholder `https://api.deepseek.com/v1`）
  - 模型名称（text，placeholder `deepseek-chat`）
  - API Key（type=password，placeholder `sk-...`，右侧"显示"文字按钮）
  - 最大回复 tokens（number）与温度（range：`accent-color: var(--accent-strong)`）
- 开关：**复用 `.switch-row`**（流式输出、上下文携带条数上限等）。
- 「测试连接」：`.btn secondary` 小按钮 + 结果徽章复用 `.auth-badge.ok/.warn/.off` 规格与语义色。
- 提示文案复用 `.hint`；API Key 相关提示强调"仅保存在本机"。

### 4.5 空状态

复用 `.empty-state` 结构：`--empty-emoji` 40px（取 ✦ 或酒杯符号，`--accent` 色）+ 标题 `--text` + 描述 `--fs-md --muted` + 主按钮。三种空态文案：
- 未选角色："选择一张角色卡开始对话"（按钮 → 打开选择抽屉）
- 无消息："打个招呼吧"（按钮 → 填入角色 greeting）
- API 未配置："先在设置里填好 API 信息"（按钮 → 打开设置面板）

### 4.6 消息操作条（长按 / 悬停）

```css
.tav-actionbar {
  display: flex; gap: 2px; padding: 4px;
  background: var(--tav-actionbar-bg);
  border: 1px solid var(--tav-actionbar-border);
  border-radius: var(--radius-full);
  box-shadow: var(--shadow-lg);
}
.tav-actionbar .icon-btn { width: 32px; height: 32px; border-radius: var(--radius-full); color: var(--muted); }
.tav-actionbar .icon-btn:hover { background: var(--surface-3); color: var(--text); }
.tav-actionbar .icon-btn.danger:hover { background: var(--danger-soft); color: var(--danger); }
```

- 动作：↻ 重新生成（仅最后一条角色消息）、✎ 编辑（用户消息）、⧉ 复制、✕ 删除（danger 色，二次确认用 toast）。
- 触发：桌面 hover 消息行后在气泡上方 4px 浮现；移动端长按 400ms 在按压点弹出（`position: fixed`，四向定位，禁止 `inset:`）。
- 重新生成进行中：该按钮进入 `disabled` 态（`color: var(--dim)`）。

### 4.7 错误提示

```css
.tav-bubble.error {
  background: var(--danger-soft);
  border: 1px solid var(--danger-border);
  color: var(--danger);
  font-size: var(--fs-md);
}
```

- 内容格式："请求失败：{原因}" + 行内「重试」文字按钮（`--danger` 色、下划线、700 字重，复用 `.toast button` 的行内按钮模式）。
- 网络中断在输入栏上方插一条 sticky 横幅，复用 `.weak-net-bar` 规格（`--gold-soft` 底 + `--gold-border` 边 + `--gold` 字，`--fs-sm`）。

### 4.8 输入栏

```css
.tav-inputbar {
  position: fixed; top: auto; right: 0; bottom: 0; left: 0;
  background: var(--tav-input-bar-bg);
  backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
  border-top: 1px solid var(--border);
}
.tav-inputbar-inner { max-width: 820px; margin: 0 auto; padding: 10px 12px 12px; display: flex; gap: var(--space-2); align-items: flex-end; }
.tav-input {
  flex: 1; min-height: 40px; max-height: 120px; padding: 10px 14px;
  border-radius: var(--radius); background: var(--tav-field-bg);
  border: 1px solid var(--border); outline: none; resize: none;
  font-size: 16px; line-height: 1.5; color: var(--text);
}
.tav-input:focus { border-color: var(--accent); box-shadow: var(--ring); }
.tav-input::placeholder { color: var(--dim); }
```

- 发送按钮：40×40 圆形（`--radius-full`），**唯一允许 `--gradient-brand` 的位置**，图标白色 20px；`:active { transform: scale(.93) }`；hover 加 `--shadow-accent`。
- 流式期间发送按钮原地切换为「停止」：变为 `--danger-soft` 底 + `--danger` 边框 + `--danger` 色方形图标（■），尺寸不变。桌面上输入框 Enter 发送、Shift+Enter 换行；移动端 `enterkeyhint="send"`。
- 禁用态（无内容/API 未配置）：`opacity: .45; pointer-events: none` 之外的正常 DOM 保留，便于读屏提示。

---

## 五、动效规范

```css
/* 消息进入：气泡+头像整体 240ms 上浮淡入 */
@keyframes tav-msg-in {
  from { opacity: 0; transform: translateY(10px) scale(.98); }
  to   { opacity: 1; transform: none; }
}
.tav-msg { animation: tav-msg-in 240ms var(--ease-out); }

/* 流式光标呼吸 */
@keyframes tav-blink { 0%, 55% { opacity: 1; } 56%, 100% { opacity: 0; } }

/* 打字三点 */
@keyframes tav-typing {
  0%, 60%, 100% { transform: translateY(0); opacity: .4; }
  30% { transform: translateY(-4px); opacity: 1; }
}

/* 抽屉入场：手机底部滑入 / 桌面右侧滑入，240ms */
@keyframes tav-sheet-in { from { transform: translateY(100%); } to { transform: none; } }
@keyframes tav-drawer-in { from { transform: translateX(8%); opacity: .5; } to { transform: none; opacity: 1; } }
```

| 场景 | 时序 | 曲线 |
|---|---|---|
| 消息进入 | 240ms | `--ease-out` |
| chunk 淡入 | 150ms | ease（复用 `fadein`） |
| 光标闪烁 | 1s step-end 循环 | — |
| 打字三点 | 1.2s 循环，延迟 0/.15s/.3s | — |
| 抽屉/面板入场 | 240ms | `--ease-out` |
| 发送⇄停止切换 | 150ms | ease |

**降级（必须）**：

```css
@media (prefers-reduced-motion: reduce) {
  .tav-msg { animation: none; }
  .tav-typing i { animation: none; opacity: 1; }   /* 三点静态常显 */
  .tav-cursor { animation: none; }                 /* 光标静态实心 */
  .tav-chunk { animation: none; }
}
```

 WebView 性能红线：动画只允许 `opacity` / `transform` 两属性；流式高频追加时不得触发 layout 动画；`will-change` 仅允许出现在抽屉 transform 上。

---

## 六、深浅双主题速查表

| 元素 | Light | Dark |
|---|---|---|
| 消息区底 | `--bg` #F7F5FB | `--bg` #0E0C17 |
| 用户气泡 | `--accent-strong` #6C3EF5 + 白字（≈5.4:1） | #7C3AED + 白字（≈5.7:1） |
| 角色气泡 | `--surface` #FFFFFF + `--text-soft`（≈8.2:1） | `--surface` #171423 + `--text-soft`（≈10:1） |
| 气泡边框 | `--border` rgba(34,29,56,.08) | `--border` rgba(255,255,255,.08) |
| 时间戳 | `--muted` #6E6884（5.2:1） | `--muted` #A39CBB（≈7.5:1） |
| 头像描边 | `--avatar-ring` #FFFFFF，2px | 同左 |
| 光标 / 打字点 | `--accent-strong` #6C3EF5 | `--accent` #A78BFA |
| 顶栏 / 输入栏 | `--glass` rgba(255,255,255,.72) | `--glass` rgba(14,12,23,.72) |
| 输入框底 | `--surface-2` #F4F2FA | `--surface-2` #1F1B30 |
| 发送按钮 | `--gradient-brand` 紫→粉 | `--gradient-brand` 紫→粉（dark 变体） |
| 停止按钮 | `--danger-soft` 底 + `--danger` | 同左（dark 变体） |
| 错误气泡 | `--danger-soft` / `--danger` #DC3D43 | `--danger-soft` / `--danger` #F87171 |
| 操作条 | `--surface` + `--shadow-lg` | `--surface-2` + `--shadow-lg` |
| 抽屉底 | `--bg` | `--bg` |
| theme-color | #F7F5FB | #0E0C17（沿用现有 JS 切换逻辑） |

---

## 七、WebView 兼容硬约束（实现时逐条自查）

1. **禁止 `inset:` 简写**。所有全屏/fixed 定位必须写 `top/right/bottom/left` 四向（现有代码已是此风格，如 `.modal-overlay`、`.detail-overlay`）。
2. **backdrop-filter 必须 @supports 包裹 + 纯色降级**，复用现有模式：

```css
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .tav-topbar, .tav-inputbar { backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .tav-topbar, .tav-inputbar { background: var(--tav-input-bar-bg-fallback); }
}
```

3. **避免 aspect-ratio 依赖**：角色选择抽屉复用 `.card-cover` 的"padding-top: 75% 兜底 + @supports 升级"双写模式；聊天模块本身不出现任何 aspect-ratio。
4. **禁止 CSS 嵌套语法**（`&`）：全部平铺选择器。
5. **禁止 `inset` / `text-wrap: balance` / `:has()` / `overflow: clip` / `dvh` 单独使用**：`dvh` 只能跟在 `100vh` 后做渐进增强；`:has()` 若需用必须配 JS class 兜底。
6. **flex gap** 沿用现有用法（项目已依赖），不新增 grid `subgrid`。
7. **滚动性能**：消息区容器 `overscroll-behavior: contain; -webkit-overflow-scrolling: touch;`；新消息滚底用 `scrollTop = scrollHeight` 而非 `scrollIntoView({smooth})`（老 WebView 不识别参数会抛错，需 try/catch）。
8. **长文本安全**：气泡内 `word-break: break-word; overflow-wrap: anywhere;` 防超长英文/URL 撑破。

---

## 八、无障碍

- **对比度已验算**（WCAG AA 正文 ≥4.5:1）：用户气泡白字 5.4:1（light）/ 5.7:1（dark）；角色气泡 `--text-soft` ≥8:1 双主题；时间戳 `--muted` 5.2:1（light）/ 7.5:1（dark）；错误文字 `--danger` 于 `--danger-soft` 底 ≈4.7:1（light）。唯一例外 `--dim` 仅限 placeholder 与禁用态。
- **焦点态**：全部复用全站 `:focus-visible { box-shadow: var(--ring) }` 覆盖，酒馆新增可交互元素（气泡操作按钮、发送/停止、抽屉卡片）不得另造焦点样式。
- **读屏语义**：消息列表 `role="log" aria-live="polite"`（流式输出只播报"正在回复"，完成后整条播报，避免每 chunk 触发朗读）；打字三点容器 `aria-label="对方正在输入"`；发送/停止为同一按钮切换时更新 `aria-label` 与 `title`；操作条按钮必须带 `aria-label`（纯图标）。
- **触控目标**：所有可点元素 ≥36×36（气泡操作条 32px 图标允许，因其有 pill 扩展热区 padding 4px）。
- 长按操作必须同时提供等价键盘/读屏路径（focus 消息行后 Alt+Enter 呼出操作条，或提供"更多"按钮兜底）。

---

## 九、实现优先级建议

1. **P0**：token 表写入 styles.css（§2.2）+ 布局骨架（顶栏/消息区/输入栏三段玻璃结构）+ 消息气泡双主题。
2. **P1**：流式三件套（打字点→光标→chunk 淡入）+ 发送⇄停止切换。
3. **P1**：角色选择抽屉（复用 .card 网格）+ API 设置面板（复用 .field/.switch-row）。
4. **P2**：操作条、错误气泡、空状态、引用楼层。
5. **P3**：动效降级、aria 语义、visualViewport 键盘适配回归。

> 回归重点：真机 WebView 检查①无 backdrop-filter 机器上输入栏可读性（fallback 实底）；②键盘弹起时输入栏不遮挡；③流式长输出滚动不抖动。
