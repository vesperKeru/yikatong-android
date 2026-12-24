'use strict';
/* ============================================================
   亿卡通 · 内置酒馆聊天逻辑（vanilla JS，零依赖）
   依据 docs/TAVERN-UX-SPEC.md v1.0 + TAVERN-VISUAL-SPEC.md v1.0。
   数据全部存本机 localStorage：会话/导入卡/设置/分享码，Key 不出本机（经服务端代理转发时仅在请求体内）。
   ============================================================ */

/* ---------- 1. 基础：常量 / 分享码 / 小工具 ---------- */
const TAV_LS_SETTINGS = 'yk_tavern_settings_v1';
const TAV_LS_CARDS = 'yk_tavern_cards_v1';     // 本地导入的角色卡
const TAV_LS_SESSIONS = 'yk_tavern_sessions_v1'; // 全部会话
const TAV_LS_SHARECODE = 'yk_sharecode_v1';    // 分享码持久化（与主站 SHARE_CODE 同源）
const LS_SITE_SETTINGS = 'wyvern_zh_settings_v1'; // 主站设置（只读 theme）
const LS_SITE_FAVS = 'wyvern_zh_favs_v1';      // 主站收藏（只读）
const TAV_SESSION_BYTES_LIMIT = 350 * 1024;    // 单会话容量警戒 → 截断提示导出
const TAV_TOTAL_BYTES_WARN = 3.5 * 1024 * 1024; // 总占用警戒（约 70% 配额）
const TAV_KEEP_MSGS_ON_TRUNC = 60;

// 分享码：URL 有就回写 localStorage，没有就读 localStorage（与主站 withShare 同一取值逻辑）
let SHARE_CODE = new URLSearchParams(location.search).get('sharecode') || '';
if (SHARE_CODE) {
  try { localStorage.setItem(TAV_LS_SHARECODE, SHARE_CODE); } catch (_) {}
} else {
  try { SHARE_CODE = localStorage.getItem(TAV_LS_SHARECODE) || ''; } catch (_) {}
}
function withShare(path) {
  if (!SHARE_CODE) return path;
  const i = path.indexOf('?');
  return i < 0 ? `${path}?sharecode=${encodeURIComponent(SHARE_CODE)}` : `${path}&sharecode=${encodeURIComponent(SHARE_CODE)}`;
}

const $ = (id) => document.getElementById(id);
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function uid() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

let toastTimer;
function toast(msg) {
  const el = $('tavToast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}
function announce(text) {
  const el = $('tavSrLive');
  if (!el) return;
  el.hidden = false;
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 30);
}

const themeMq = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  let t = 'light';
  try {
    const s = JSON.parse(localStorage.getItem(LS_SITE_SETTINGS) || '{}');
    t = s.theme || 'light';
  } catch (_) {}
  const dark = t === 'dark' || (t === 'auto' && themeMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#0E0C17' : '#F7F5FB';
}
if (themeMq.addEventListener) {
  themeMq.addEventListener('change', () => applyTheme());
}

function fmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return hm;
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
}
function isMobile() {
  return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

/* ---------- 2. 状态与存储 ---------- */
const TAV_DEFAULTS = {
  baseUrl: '', model: 'deepseek-chat', apiKey: '',
  temperature: 0.7, maxTokens: 1024, contextTurns: 20,
  stream: true, userName: '你', enterSend: true,
};
let tavSettings = { ...TAV_DEFAULTS };
let sessions = [];            // 全部会话（数组）
let importedCards = [];       // 本地导入卡
let currentView = 'home';     // 'home' | 'chat'
let currentSessionId = '';
let expandedGroups = new Set();
let openPanelName = null;     // 'cards' | 'settings' | 'menu' | 'export' | null
let internalNav = false;      // 顶部返回键是否可用 history.back()
let exitArmedUntil = 0;       // 双击退出窗口
let storageBlocked = false;   // QuotaExceeded 后暂停写入
let drawerTab = 'site';
let drawerCards = [];         // 站内搜索结果
let drawerPage = 1;
let drawerHasMore = false;
let drawerSearchSeq = 0;

function loadAll() {
  try {
    const s = JSON.parse(localStorage.getItem(TAV_LS_SETTINGS) || '{}');
    tavSettings = { ...TAV_DEFAULTS, ...(s && typeof s === 'object' ? s : {}) };
    tavSettings.temperature = Math.min(2, Math.max(0, Number(tavSettings.temperature) || 0.7));
    tavSettings.maxTokens = Math.min(8192, Math.max(16, Number(tavSettings.maxTokens) || 1024));
    tavSettings.contextTurns = Math.min(100, Math.max(2, Number(tavSettings.contextTurns) || 20));
  } catch (_) {}
  try {
    const arr = JSON.parse(localStorage.getItem(TAV_LS_SESSIONS) || '[]');
    sessions = Array.isArray(arr) ? arr : [];
  } catch (_) { sessions = []; }
  try {
    const arr = JSON.parse(localStorage.getItem(TAV_LS_CARDS) || '[]');
    importedCards = Array.isArray(arr) ? arr : [];
  } catch (_) { importedCards = []; }
}
function persistSessions() {
  if (storageBlocked) return;
  try {
    localStorage.setItem(TAV_LS_SESSIONS, JSON.stringify(sessions));
  } catch (err) {
    if (err && /quota/i.test(err.name || '')) {
      storageBlocked = true;
      toast('本机存储空间已满：本轮消息未保存，请清理或导出旧会话');
    }
  }
}
// 单会话 350KB 截断：保留首条（开场白）+ 最近 60 条，插入灰色收纳提示；截断前提示导出
function persistSession(s) {
  if (!s) return persistSessions();
  s.updatedAt = Date.now();
  if (JSON.stringify(s).length > TAV_SESSION_BYTES_LIMIT) {
    const real = s.msgs.filter((m) => !m.isNote);
    const head = real.slice(0, 1);
    const tail = real.slice(-TAV_KEEP_MSGS_ON_TRUNC);
    const cut = real.length - tail.length - head.length;
    if (cut > 0) {
      s.msgs = [...head, { id: uid(), role: 'assistant', isNote: true, content: `更早的 ${cut} 条消息已收纳（导出可见完整记录）`, t: Date.now() }, ...tail];
      toast('会话过长，早期消息已收纳。建议导出 JSON 备份完整记录');
    }
  }
  persistSessions();
}
function tavernBytes() {
  let n = 0;
  for (const k of [TAV_LS_SETTINGS, TAV_LS_CARDS, TAV_LS_SESSIONS, TAV_LS_SHARECODE]) {
    try { n += (localStorage.getItem(k) || '').length * 2; } catch (_) {}
  }
  return n;
}
function fmtBytes(b) {
  b = Number(b) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
function getSession(id) { return sessions.find((s) => s.id === id) || null; }

/* ---------- 3. 角色卡：取值 / 头像 / 归一化 ---------- */
function favMap() {
  try {
    const f = JSON.parse(localStorage.getItem(LS_SITE_FAVS) || '{}');
    return f && typeof f === 'object' ? f : {};
  } catch (_) { return {}; }
}
function avatarSrc(card) {
  const a = card && card.avatar;
  if (!a) return '';
  if (/^data:/i.test(a)) return a;
  if (/^https?:\/\//i.test(a)) return withShare(`/api/image?u=${encodeURIComponent(a)}&w=160`);
  return '';
}
// 兼容 V2 {spec,data} 与旧版顶层字段
function normalizeCard(raw, meta) {
  let d = raw;
  if (d && d.spec === 'chara_card_v2' && d.data) d = d.data;
  else if (d && d.data && d.data.name) d = d.data;
  const out = {
    id: (meta && meta.id) || (d && d.id) || '',
    source: (meta && meta.source) || (d && d.source) || 'local',
    name: (d && d.name) || '',
    description: (d && d.description) || '',
    personality: (d && d.personality) || '',
    scenario: (d && d.scenario) || '',
    first_mes: (d && d.first_mes) || '',
    mes_example: (d && d.mes_example) || '',
    alternate_greetings: (d && Array.isArray(d.alternate_greetings)) ? d.alternate_greetings : [],
    avatar: (d && d.avatar) || '',
    creator: (d && d.creator) || '',
  };
  if (out.creator && typeof out.creator === 'object') out.creator = out.creator.displayName || '';
  return out;
}
async function tavApiGet(path) {
  const res = await fetch(withShare(path));
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.error || j.detail || msg; } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}
// 站内 / 收藏卡 → 完整卡（快照缺关键字段时拉详情）
async function resolveFullCard(snapshot) {
  const c = normalizeCard(snapshot, { id: snapshot.id, source: snapshot.source || 'wyvern' });
  const needFull = !c.description && !c.first_mes && c.id && c.source !== 'local';
  if (needFull) {
    try {
      const src = ['wyvern', 'taverncard', 'risu', 'xstavern'].includes(c.source) ? c.source : 'wyvern';
      const full = await tavApiGet(`/api/card/${encodeURIComponent(c.id)}?source=${encodeURIComponent(src)}`);
      return normalizeCard(full, { id: c.id, source: src });
    } catch (_) {
      return c; // 拉不到就按快照能用多少用多少
    }
  }
  return c;
}

/* ---------- 4. 本地导入：PNG tEXt chunk 解析 + JSON ---------- */
function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}
// 浏览器端小型 PNG chunk 解析器：找 tEXt 关键字 chara（兜底 ccv3）
function parsePngCard(buf) {
  const dv = new DataView(buf);
  if (buf.byteLength < 24 || dv.getUint32(0) !== 0x89504e47) throw new Error('不是有效的 PNG 图片');
  let pos = 8;
  let chara = null, ccv3 = null;
  while (pos + 12 <= buf.byteLength) {
    const len = dv.getUint32(pos, false);
    let type = '';
    for (let i = 0; i < 4; i++) type += String.fromCharCode(dv.getUint8(pos + 4 + i));
    if (type === 'tEXt') {
      const data = new Uint8Array(buf, pos + 8, len);
      let nul = -1;
      for (let i = 0; i < data.length; i++) { if (data[i] === 0) { nul = i; break; } }
      if (nul > 0) {
        let kw = '';
        for (let i = 0; i < nul; i++) kw += String.fromCharCode(data[i]);
        let val = '';
        for (let i = nul + 1; i < data.length; i++) val += String.fromCharCode(data[i]);
        if (kw === 'chara') chara = val;
        else if (kw === 'ccv3') ccv3 = val;
      }
    }
    if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = chara || ccv3;
  if (!raw) throw new Error('不是有效的角色卡：未找到内嵌角色数据（可能只是普通图片）');
  try {
    return JSON.parse(b64ToUtf8(raw));
  } catch (_) {
    try { return JSON.parse(raw); } catch (_) { throw new Error('角色卡数据损坏：base64/JSON 解析失败'); }
  }
}
// 头像压到 128px dataURL，省 localStorage 空间
function shrinkAvatar(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      try {
        const size = 128;
        const scale = Math.min(size / im.width, size / im.height, 1);
        const w = Math.max(1, Math.round(im.width * scale));
        const h = Math.max(1, Math.round(im.height * scale));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(im, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', 0.82));
      } catch (_) { resolve(''); }
      URL.revokeObjectURL(url);
    };
    im.onerror = () => { resolve(''); URL.revokeObjectURL(url); };
    im.src = url;
  });
}
function saveImportedCard(rawCard, avatarData) {
  const c = normalizeCard(rawCard, { id: 'local_' + Date.now().toString(36), source: 'local' });
  if (!c.name) throw new Error('缺少 name 字段');
  const exist = importedCards.find((x) => x.name === c.name);
  if (exist) {
    toast('已存在同名导入卡，使用已有版本');
    return exist;
  }
  if (!c.first_mes && !c.description) throw new Error('缺少 name 与 first_mes 字段');
  if (avatarData) c.avatar = avatarData;
  const legacy = !rawCard || !(rawCard.spec === 'chara_card_v2' && rawCard.data) ? '（旧版格式：personality/scenario 等字段可能缺失，对话效果可能打折）' : '';
  importedCards.unshift({ ...c, importedAt: Date.now() });
  try { localStorage.setItem(TAV_LS_CARDS, JSON.stringify(importedCards)); } catch (_) {}
  if (legacy) toast('已按旧版格式导入' + legacy);
  return c;
}
async function importFile(file) {
  const name = (file.name || '').toLowerCase();
  try {
    let raw;
    if (name.endsWith('.png') || file.type === 'image/png') {
      const buf = await file.arrayBuffer();
      raw = parsePngCard(buf);
    } else {
      const text = await file.text();
      try { raw = JSON.parse(text); } catch (_) { throw new Error('JSON 解析失败：文件已损坏'); }
    }
    let avatar = '';
    if (file.type === 'image/png') avatar = await shrinkAvatar(file);
    const card = saveImportedCard(raw, avatar);
    renderDrawer();
    openChatWithCard(card);
  } catch (err) {
    toast('导入失败：' + err.message);
  }
}

/* ---------- 5. 提示词组装（SillyTavern 简化版）+ 宏替换 ---------- */
function macroValue(name) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  if (name === 'date') return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  if (name === 'time') return `${p(d.getHours())}:${p(d.getMinutes())}`;
  return '';
}
function applyMacros(text, charName) {
  const user = tavSettings.userName || '你';
  return String(text || '')
    .replace(/\{\{char\}\}/gi, charName || '角色')
    .replace(/\{\{user\}\}/gi, user)
    .replace(/\{\{date\}\}/gi, () => macroValue('date'))
    .replace(/\{\{time\}\}/gi, () => macroValue('time'))
    .replace(/\{\{random:([^}]*)\}\}/gi, (_, list) => {
      const opts = String(list).split(',').map((x) => x.trim()).filter(Boolean);
      return opts.length ? opts[Math.floor(Math.random() * opts.length)] : '';
    });
}
function buildSystemPrompt(card) {
  const user = tavSettings.userName || '你';
  const parts = [];
  parts.push(`You are "${card.name}", and "${user}" is the user interacting with you. Stay in character as ${card.name} and write ${card.name}'s next reply only, never write for the user.`);
  if (card.description) parts.push(`【角色设定】\n${card.description}`);
  if (card.personality) parts.push(`【性格特点】\n${card.personality}`);
  if (card.scenario) parts.push(`【场景设定】\n${card.scenario}`);
  const exRaw = String(card.mes_example || '');
  if (exRaw.trim()) {
    const blocks = exRaw.split(/<START>/i).map((b) => b.trim()).filter(Boolean);
    if (blocks.length) parts.push(`【对话示例】\n${blocks.join('\n\n')}`);
  }
  return parts.join('\n\n');
}
// 组装发给模型的消息：system + 按设置轮数截取最近历史
function buildApiMessages(session) {
  const msgs = [];
  msgs.push({ role: 'system', content: buildSystemPrompt(session.card || {}) });
  const real = session.msgs.filter((m) => !m.isNote && !m.error && (m.role === 'user' || m.role === 'assistant'));
  const turnMsgs = Math.max(2, Number(tavSettings.contextTurns) || 20) * 2;
  const hist = real.slice(-turnMsgs);
  for (const m of hist) msgs.push({ role: m.role, content: m.content });
  if (!hist.length) msgs.push({ role: 'user', content: '(开始对话)' });
  return msgs;
}
function apiReady() {
  return !!(tavSettings.baseUrl && tavSettings.model);
}

/* ---------- 6. 流式对话：SSE 解析 + rAF 合帧 ---------- */
let gen = null; // { session, controller, buf, chunkCount, committed, fading, nodes, raf, lastTokenAt, watchdog }

function apiErrorMsg(status, upstreamMsg) {
  const s = String(status || '');
  const m = String(upstreamMsg || '');
  if (s === '401' || s === '403') return 'API Key 无效或无权限，请检查设置';
  if (s === '402' || /insufficient_quota|余额|balance/i.test(m)) return '账户余额不足，请前往服务商充值';
  if (s === '404') return '接口地址或模型名称不存在，请检查设置';
  if (s === '429') return '请求过于频繁，稍等几秒再重试';
  if (s.startsWith('5')) return `服务暂时不可用（${s}），稍后重试`;
  return upstreamMsg || `请求失败（${s || '未知错误'}）`;
}
async function tavPost(path, body) {
  const res = await fetch(withShare(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      msg = j.message || j.error || msg;
    } catch (_) {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
// SSE 流式请求（经服务端代理），onDelta 逐 token 回调
async function tavStreamRequest(body, onDelta, signal) {
  const res = await fetch(withShare('/api/tavern-chat/completions'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.message || j.error || msg; } catch (_) {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const j = JSON.parse(payload);
        const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (delta) onDelta(delta);
      } catch (_) { /* 忽略不完整行 */ }
    }
  }
}
// 首条消息渲染与流式更新
function msgsScroller() { return $('tavMsgs'); }
function nearBottom() {
  const el = msgsScroller();
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}
function scrollBottom() {
  try { msgsScroller().scrollTop = msgsScroller().scrollHeight; } catch (_) {}
}

/* ---------- 7. 发送 / 停止 / 重新生成 ---------- */
function setSendMode(streaming) {
  const btn = $('tavSendBtn');
  btn.classList.toggle('stopping', streaming);
  btn.title = streaming ? '停止' : '发送';
  btn.setAttribute('aria-label', streaming ? '停止' : '发送');
  $('tavSendIcon').hidden = streaming;
  $('tavStopIcon').hidden = !streaming;
  updateSendEnabled();
}
function updateSendEnabled() {
  const btn = $('tavSendBtn');
  if (btn.classList.contains('stopping')) { btn.disabled = false; return; }
  btn.disabled = !$('tavInput').value.trim();
}
function markFailureStreak(session) {
  session.failStreak = (session.failStreak || 0) + 1;
}
function clearFailureStreak(session) { session.failStreak = 0; }

async function startGeneration(session, placeholderMsg) {
  if (gen) { toast('等当前回复完成'); return; }
  const controller = new AbortController();
  const nodes = placeholderMsg._nodes; // 渲染时挂上的 DOM 引用
  // 流式三件套：等待首 token 的三点 → 首 token 后的光标 + 淡入 span（互斥切换）
  const bubble = nodes.bubble;
  const typing = document.createElement('span');
  typing.className = 'tav-typing';
  typing.setAttribute('aria-label', '对方正在输入');
  typing.innerHTML = '<i></i><i></i><i></i>';
  const fade = document.createElement('span');
  fade.className = 'tav-chunk';
  const cursor = document.createElement('span');
  cursor.className = 'tav-cursor';
  bubble.appendChild(typing);
  bubble.appendChild(fade);
  bubble.appendChild(cursor);
  nodes.typing = typing;
  nodes.fade = fade;
  nodes.cursor = cursor;
  gen = {
    session, controller, placeholderMsg,
    buf: '', pending: [], committed: '', fading: '',
    chunkCount: 0, raf: 0, nodes,
    firstTokenAt: 0, lastTokenAt: 0, watchdog: 0, stopped: false, failed: false,
    follow: nearBottom(),
  };
  setSendMode(true);
  announce(`${session.card.name} 正在回复`);
  gen.watchdog = setTimeout(() => { if (!gen.firstTokenAt) abortGeneration(new Error('timeout')); }, 60000);
  const kickRaf = () => {
    if (gen.raf) return;
    gen.raf = requestAnimationFrame(() => {
      gen.raf = 0;
      if (!gen || !gen.nodes) return;
      // 每 5 个 chunk 合并进常驻文本节点，最近的保持淡入 span（内容不丢失）
      if (gen.chunkCount >= 5) {
        gen.committed += gen.fading + gen.pending.join('');
        gen.fading = '';
        gen.pending = [];
        gen.chunkCount = 0;
        gen.nodes.text.textContent = gen.committed;
      } else {
        gen.fading += gen.pending.join('');
        gen.pending = [];
        gen.nodes.fade.textContent = gen.fading;
      }
      if (gen.follow) scrollBottom();
    });
  };
  const onDelta = (chunk) => {
    if (!gen || gen.stopped) return;
    if (!gen.firstTokenAt) {
      gen.firstTokenAt = Date.now();
      if (gen.nodes.typing && gen.nodes.typing.parentNode) gen.nodes.typing.parentNode.removeChild(gen.nodes.typing);
      clearTimeout(gen.watchdog);
    }
    gen.lastTokenAt = Date.now();
    clearTimeout(gen.watchdog);
    gen.watchdog = setTimeout(() => abortGeneration(new Error('timeout')), 60000);
    gen.pending.push(chunk);
    gen.chunkCount++;
    kickRaf();
  };
  try {
    if (tavSettings.stream) {
      await tavStreamRequest({
        baseUrl: tavSettings.baseUrl, apiKey: tavSettings.apiKey, model: tavSettings.model,
        messages: buildApiMessages(session), temperature: tavSettings.temperature, maxTokens: tavSettings.maxTokens,
      }, onDelta, controller.signal);
    } else {
      const data = await tavPost('/api/tavern-chat/completions', {
        baseUrl: tavSettings.baseUrl, apiKey: tavSettings.apiKey, model: tavSettings.model,
        messages: buildApiMessages(session), temperature: tavSettings.temperature,
        maxTokens: tavSettings.maxTokens, stream: false,
      });
      const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (content) onDelta(content);
    }
    finishGeneration('done');
  } catch (err) {
    if (gen && gen.stopped && (err.name === 'AbortError' || /abort/i.test(String(err.message || '')))) {
      finishGeneration('stopped');
    } else {
      gen.failed = true;
      failGeneration(err);
    }
  }
}
function abortGeneration(reasonErr) {
  if (!gen) return;
  if (reasonErr && reasonErr.message === 'timeout') {
    gen.timedOut = true;
    try { gen.controller.abort(); } catch (_) {}
    // 超时按错误处理
    return;
  }
  gen.stopped = true;
  try { gen.controller.abort(); } catch (_) {}
}
function stopStreaming() {
  if (!gen) return;
  gen.stopped = true;
  try { gen.controller.abort(); } catch (_) {}
}
// 组装最终文本并落库
function collectGenText() {
  return gen.committed + gen.fading + gen.pending.join('');
}
function finishGeneration(mode) {
  if (!gen) return;
  clearTimeout(gen.watchdog);
  if (gen.raf) cancelAnimationFrame(gen.raf);
  const g = gen;
  gen = null;
  const text = collectGenText();
  const m = g.placeholderMsg;
  m.content = text;
  if (mode === 'stopped') m.stopped = true;
  if (g.nodes && g.nodes.bubble) {
    // 移除打字点 / 光标，写最终文本
    if (g.nodes.typing && g.nodes.typing.parentNode) g.nodes.typing.parentNode.removeChild(g.nodes.typing);
    if (g.nodes.cursor && g.nodes.cursor.parentNode) g.nodes.cursor.parentNode.removeChild(g.nodes.cursor);
    g.nodes.text.textContent = text;
    if (g.nodes.fade && g.nodes.fade.parentNode) g.nodes.fade.parentNode.removeChild(g.nodes.fade);
    if (m.stopped) {
      const note = document.createElement('span');
      note.className = 'tav-stopped-note';
      note.textContent = '（已停止）';
      g.nodes.bubble.appendChild(note);
    }
  }
  delete m._nodes;
  clearFailureStreak(g.session);
  persistSession(g.session);
  setSendMode(false);
  announce('回复完成');
  renderChatFooterState();
}
function failGeneration(err) {
  const g = gen;
  gen = null;
  clearTimeout(g.watchdog);
  if (g.raf) cancelAnimationFrame(g.raf);
  const session = g.session;
  const m = g.placeholderMsg;
  let msg;
  if (g.timedOut || (err && err.name === 'AbortError' && !g.stopped)) msg = '响应超时，服务可能繁忙';
  else if (err && err.status) msg = apiErrorMsg(err.status, err.message);
  else if (err && /Failed to fetch|NetworkError|网络/i.test(String(err.message || ''))) msg = '网络连接失败，请检查网络';
  else msg = err && err.message ? err.message : '未知错误';
  m.error = true;
  m.content = msg;
  delete m._nodes;
  markFailureStreak(session);
  persistSession(session);
  setSendMode(false);
  announce('请求失败：' + msg);
  renderMessages(session);
  renderChatFooterState();
}

function sendUserMessage() {
  const input = $('tavInput');
  const text = input.value.trim();
  if (!text) return;
  const session = getSession(currentSessionId);
  if (!session) return;
  if (!apiReady()) {
    toast('先在设置里填好 API 信息');
    openPanel('settings');
    return;
  }
  if (gen) { toast('等当前回复完成'); return; }
  input.value = '';
  autoGrowInput();
  const um = { id: uid(), role: 'user', content: applyMacros(text, session.card.name), t: Date.now() };
  session.msgs.push(um);
  const am = { id: uid(), role: 'assistant', content: '', t: Date.now() };
  session.msgs.push(am);
  persistSession(session);
  // 此时 real 末两位是 [um, am]：um 的 prev 是倒数第三条，am 的 prev 是 um
  appendMessageNode(session, um, lastRealMsg(session.msgs, 3));
  appendMessageNode(session, am, um);
  setChatEmptyState(session);
  if (nearBottom()) scrollBottom();
  startGeneration(session, am);
}
function lastRealMsg(msgs, offsetFromEnd) {
  const real = msgs.filter((m) => !m.isNote && !m.error);
  return real[real.length - offsetFromEnd] || null;
}
function regenerateLast() {
  const session = getSession(currentSessionId);
  if (!session || gen) return;
  const real = session.msgs.filter((m) => !m.isNote && !m.error);
  const last = real[real.length - 1];
  if (!last || last.role !== 'assistant') return;
  const idx = session.msgs.indexOf(last);
  session.msgs.splice(idx, 1);
  persistSession(session);
  renderMessages(session);
  const am = { id: uid(), role: 'assistant', content: '', t: Date.now() };
  session.msgs.push(am);
  appendMessageNode(session, am, lastRealMsg(session.msgs, 2));
  scrollBottom();
  startGeneration(session, am);
}

/* ---------- 8. 消息渲染 ---------- */
function noteEl(m) {
  const row = document.createElement('div');
  row.className = 'tav-msg role compact';
  const col = document.createElement('div');
  col.className = 'tav-msg-col';
  const b = document.createElement('div');
  b.className = 'tav-bubble';
  b.style.cssText = 'background:var(--surface-2);border:1px dashed var(--border-strong);box-shadow:none;color:var(--muted);font-size:var(--fs-sm);';
  b.textContent = m.content;
  col.appendChild(b);
  row.appendChild(col);
  return row;
}
function appendMessageNode(session, m, prevReal) {
  const list = msgsScroller();
  const compact = prevReal && prevReal.role === m.role && (m.t - prevReal.t) < 3 * 60 * 1000;
  const row = document.createElement('div');
  row.className = 'tav-msg ' + (m.role === 'user' ? 'user' : 'role') + (compact ? ' compact' : '');
  row.dataset.mid = m.id;
  row.tabIndex = 0;

  if (m.isNote) {
    list.appendChild(noteEl(m));
    return;
  }
  // 头像：只有角色侧带头像；连续消息隐藏头像但保留占位宽度
  const av = document.createElement('div');
  av.className = 'tav-msg-avatar';
  if (m.role === 'assistant') {
    const src = avatarSrc(session.card);
    if (src && !compact) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit;';
      av.appendChild(img);
      av.classList.add('show-avatar');
    } else if (!src && !compact) {
      av.classList.add('is-fallback', 'show-avatar');
      av.textContent = (session.card.name || '?').trim().slice(0, 1) || '?';
    }
  }
  row.appendChild(av);

  const col = document.createElement('div');
  col.className = 'tav-msg-col';
  if (m.greeting) {
    const tag = document.createElement('div');
    tag.className = 'tav-greet-tag';
    tag.textContent = '开场白';
    col.appendChild(tag);
  }
  const bubble = document.createElement('div');
  bubble.className = 'tav-bubble' + (m.error ? ' error' : '');
  const text = document.createElement('span');
  if (m.error) {
    bubble.textContent = '请求失败：' + m.content + ' ';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tav-retry-btn';
    btn.textContent = m.content.indexOf('请检查设置') >= 0 ? '去设置' : '重试';
    btn.addEventListener('click', () => {
      if (btn.textContent === '去设置') { openPanel('settings'); return; }
      retryFailed(session, m);
    });
    bubble.appendChild(btn);
    if ((session.failStreak || 0) >= 3) {
      const hint = document.createElement('div');
      hint.className = 'tav-hint-line';
      hint.textContent = '连续失败，建议用设置里的「测试连接」检查配置';
      bubble.appendChild(hint);
    }
  } else {
    text.textContent = m.content;
    bubble.appendChild(text);
    if (m.stopped) {
      const note = document.createElement('span');
      note.className = 'tav-stopped-note';
      note.textContent = '（已停止）';
      bubble.appendChild(note);
    }
  }
  col.appendChild(bubble);
  if (!compact) {
    const tl = document.createElement('div');
    tl.className = 'tav-time-line';
    tl.textContent = fmtTime(m.t);
    col.appendChild(tl);
  }
  row.appendChild(col);
  attachMsgInteractions(row, session, m, bubble);
  list.appendChild(row);
  m._nodes = { row, bubble, text };
}
function retryFailed(session, m) {
  if (gen) return;
  const idx = session.msgs.indexOf(m);
  if (idx >= 0) session.msgs.splice(idx, 1);
  persistSession(session);
  renderMessages(session);
  const am = { id: uid(), role: 'assistant', content: '', t: Date.now() };
  session.msgs.push(am);
  appendMessageNode(session, am, lastRealMsg(session.msgs, 2));
  scrollBottom();
  startGeneration(session, am);
}
function renderMessages(session) {
  const list = msgsScroller();
  list.innerHTML = '';
  // 长会话窗口化：>300 条只挂载最近 100 条
  const real = session.msgs;
  const start = real.length > 300 ? real.length - 100 : 0;
  if (start > 0) {
    const head = noteEl({ content: `更早的 ${start} 条消息已收纳（导出可见完整记录）` });
    list.appendChild(head);
  }
  let prev = null;
  for (let i = start; i < real.length; i++) {
    appendMessageNode(session, real[i], real[i].isNote ? null : prev);
    if (!real[i].isNote) prev = real[i];
  }
  renderChatFooterState();
}
function setChatEmptyState(session) {
  const empty = $('tavChatEmpty');
  const real = session.msgs.filter((m) => !m.isNote);
  if (real.length) { empty.hidden = true; return; }
  empty.hidden = false;
  $('tavChatEmptyTitle').textContent = '打个招呼吧';
  $('tavChatEmptyDesc').textContent = `输入任意内容开始与 ${session.card.name} 的对话`;
  $('tavChatEmptyBtn').hidden = true;
}
function renderChatFooterState() {
  const session = getSession(currentSessionId);
  const bar = $('tavNetBar');
  if (!navigator.onLine) { bar.hidden = false; } else { bar.hidden = true; }
  updateSendEnabled();
}

/* ---------- 9. 消息操作条（长按 / 悬停） ---------- */
let abTarget = null; // { sessionId, msgId }
let longPressTimer = 0;
let pendingDeleteId = '';

function closeActionBar() {
  $('tavActionBar').hidden = true;
  abTarget = null;
}
function buildActionBar(session, m, bubbleEl) {
  const real = session.msgs.filter((x) => !x.isNote && !x.error);
  const last = real[real.length - 1];
  const bar = $('tavActionBar');
  bar.innerHTML = '';
  const mk = (label, title, danger, fn, disabled) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-btn' + (danger ? ' danger' : '');
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (disabled) b.disabled = true;
    else b.addEventListener('click', (e) => { e.stopPropagation(); closeActionBar(); fn(); });
    bar.appendChild(b);
  };
  mk('⧉', '复制', false, async () => {
    try { await navigator.clipboard.writeText(m.content); toast('已复制'); }
    catch (_) { toast('复制失败，请手动选择文本'); }
  });
  mk('✎', '编辑', false, () => startEdit(session, m, bubbleEl));
  mk('↻', '重新生成', false, () => {
    if (gen) { toast('等当前回复完成'); return; }
    regenerateLast();
  }, gen || !last || last.id !== m.id || m.role !== 'assistant' || m.error);
  mk('✕', '删除', true, () => {
    if (pendingDeleteId === m.id) {
      pendingDeleteId = '';
      const idx = session.msgs.indexOf(m);
      if (idx >= 0) session.msgs.splice(idx, 1);
      persistSession(session);
      renderMessages(session);
      toast('已删除');
    } else {
      pendingDeleteId = m.id;
      toast('再点一次确认删除');
      setTimeout(() => { if (pendingDeleteId === m.id) pendingDeleteId = ''; }, 3000);
    }
  });
  return bar;
}
function showActionBar(session, m, bubbleEl, x, y) {
  const bar = buildActionBar(session, m, bubbleEl);
  bar.hidden = false;
  const rect = bar.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = Math.min(Math.max(8, x), vw - rect.width - 8);
  let top = y - rect.height - 8;
  if (top < 8) top = Math.min(y + 12, vh - rect.height - 8);
  bar.style.top = top + 'px';
  bar.style.left = left + 'px';
  bar.style.right = 'auto';
}
function attachMsgInteractions(row, session, m, bubbleEl) {
  // 桌面 hover：气泡上方浮现
  row.addEventListener('mouseenter', () => {
    if (isMobile() || gen) return;
    const r = bubbleEl.getBoundingClientRect();
    showActionBar(session, m, bubbleEl, r.left + 20, r.top);
  });
  row.addEventListener('mouseleave', () => {
    if (isMobile()) return;
    closeActionBar();
  });
  // 移动端长按 400ms：按压点弹出
  let sx = 0, sy = 0, moved = false;
  row.addEventListener('touchstart', (e) => {
    if (gen) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; moved = false;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      if (!moved) showActionBar(session, m, bubbleEl, sx, sy);
    }, 400);
  }, { passive: true });
  row.addEventListener('touchmove', () => { moved = true; clearTimeout(longPressTimer); }, { passive: true });
  row.addEventListener('touchend', () => clearTimeout(longPressTimer), { passive: true });
  // 键盘等价路径：聚焦后 Alt+Enter 呼出
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      const r = bubbleEl.getBoundingClientRect();
      showActionBar(session, m, bubbleEl, r.left + 20, r.top);
    }
  });
}
// 行内编辑：气泡原位变 textarea，保存后更新消息（不自动重发）
function startEdit(session, m, bubbleEl) {
  const old = m.content;
  bubbleEl.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'tav-edit-box';
  const ta = document.createElement('textarea');
  ta.className = 'tav-edit-area';
  ta.value = old;
  box.appendChild(ta);
  const btns = document.createElement('div');
  btns.className = 'tav-edit-btns';
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '保存';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn secondary'; cancel.textContent = '取消';
  btns.appendChild(save); btns.appendChild(cancel);
  box.appendChild(btns);
  bubbleEl.appendChild(box);
  ta.focus();
  cancel.addEventListener('click', () => renderMessages(session));
  save.addEventListener('click', () => {
    const v = ta.value;
    if (!v.trim()) { toast('内容不能为空'); return; }
    m.content = v;
    m.edited = true;
    persistSession(session);
    renderMessages(session);
    if (m.role === 'assistant') toast('编辑将作为后续对话的上下文');
  });
}
document.addEventListener('click', (e) => {
  if (!$('tavActionBar').hidden && !e.target.closest('.tav-actionbar') && !e.target.closest('.tav-msg')) closeActionBar();
});
msgsScroller().addEventListener('scroll', () => {
  closeActionBar();
  // 滚动跟随：仅用户在底部 80px 内才自动滚底
  if (gen) gen.follow = nearBottom();
  $('tavBottomChip').hidden = !gen || nearBottom();
}, { passive: true });
$('tavBottomChip').addEventListener('click', () => {
  scrollBottom();
  if (gen) gen.follow = true;
  $('tavBottomChip').hidden = true;
});
window.addEventListener('online', () => renderChatFooterState());
window.addEventListener('offline', () => { renderChatFooterState(); announce('网络已断开'); });

/* ---------- 10. 会话管理 ---------- */
function cardKeyOf(card) { return `${card.source}|${card.id}`; }
function newSessionFromCard(card) {
  const s = {
    id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    cardKey: cardKeyOf(card),
    cardId: card.id,
    cardName: card.name,
    cardAvatar: avatarSrc(card),
    name: '默认对话',
    card: {
      name: card.name,
      description: card.description || '',
      personality: card.personality || '',
      scenario: card.scenario || '',
      mes_example: card.mes_example || '',
      avatar: card.avatar || '',
    },
    msgs: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    failStreak: 0,
  };
  if (card.first_mes) {
    s.msgs.push({
      id: uid(), role: 'assistant',
      content: applyMacros(card.first_mes, card.name),
      t: Date.now(), greeting: true,
    });
  }
  sessions.unshift(s);
  persistSession(s);
  return s;
}
async function openChatWithCard(card) {
  const full = card.source === 'local' ? card : await resolveFullCard(card);
  const key = cardKeyOf(full);
  const existing = sessions
    .filter((s) => s.cardKey === key)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (existing) {
    enterChat(existing.id);
    closePanel(true);
    return existing;
  }
  const s = newSessionFromCard(full);
  closePanel(true);
  enterChat(s.id);
  return s;
}
function enterChat(id) {
  currentSessionId = id;
  internalNav = true;
  location.hash = '#/chat/' + id;
  renderRoute();
}
function goHome() {
  currentSessionId = '';
  internalNav = true;
  location.hash = '#/';
  renderRoute();
}
function sessionPreview(s) {
  const real = s.msgs.filter((m) => !m.isNote && !m.error);
  const last = real[real.length - 1];
  if (!last) return '（空会话）';
  return (last.role === 'user' ? '你：' : '') + String(last.content || '').replace(/\s+/g, ' ').slice(0, 40);
}
function renderHome() {
  const wrap = $('tavSessionGroups');
  const empty = $('tavHomeEmpty');
  wrap.innerHTML = '';
  const groups = new Map();
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!groups.has(s.cardKey)) groups.set(s.cardKey, []);
    groups.get(s.cardKey).push(s);
  }
  if (!groups.size) {
    empty.hidden = false;
    $('tavHomeEmptyTitle').textContent = apiReady()
      ? '选择一张角色卡开始对话'
      : '先在设置里填好 API 信息';
    $('tavHomeEmptyDesc').textContent = apiReady()
      ? '站内挑选，或导入本地 PNG / JSON 角色卡'
      : '支持 DeepSeek 等 OpenAI 兼容接口，Key 只存本机';
    return;
  }
  empty.hidden = true;
  for (const [key, list] of groups) {
    const head = list[0];
    const g = document.createElement('div');
    g.className = 'tav-group' + (expandedGroups.has(key) ? '' : ' closed');
    const gh = document.createElement('button');
    gh.type = 'button';
    gh.className = 'tav-group-head';
    const src = head.cardAvatar;
    const avHtml = src
      ? `<img src="${esc(src)}" alt="" onerror="this.style.display='none'">`
      : `<span class="tav-av-fb">${esc((head.cardName || '?').trim().slice(0, 1) || '?')}</span>`;
    gh.innerHTML = `${avHtml}<span class="tav-group-title">${esc(head.cardName)}</span><span class="tav-group-badge">${list.length}</span><span class="tav-group-arrow">▾</span>`;
    gh.setAttribute('aria-expanded', expandedGroups.has(key) ? 'true' : 'false');
    gh.addEventListener('click', () => {
      if (expandedGroups.has(key)) expandedGroups.delete(key);
      else expandedGroups.add(key);
      renderHome();
    });
    const body = document.createElement('div');
    body.className = 'tav-group-body';
    for (const s of list) {
      const row = document.createElement('div');
      row.className = 'tav-session-row' + (s.id === currentSessionId ? ' active' : '');
      row.innerHTML = `
        <div class="tav-session-main">
          <div class="tav-session-name">${esc(s.name)}</div>
          <div class="tav-session-preview">${esc(sessionPreview(s))}</div>
        </div>
        <span class="tav-session-time">${esc(fmtTime(s.updatedAt))}</span>`;
      row.tabIndex = 0;
      row.addEventListener('click', () => enterChat(s.id));
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'tav-session-more';
      more.textContent = '⋯';
      more.title = '会话操作';
      more.setAttribute('aria-label', '会话操作');
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        openSessionMenu(s.id, row.querySelector('.tav-session-name'));
      });
      row.appendChild(more);
      attachRowRename(row, s);
      body.appendChild(row);
    }
    g.appendChild(gh);
    g.appendChild(body);
    wrap.appendChild(g);
  }
}
// 行内重命名：点名字区（非按钮区）双击触发；菜单重命名走 startRenameSession
function attachRowRename(row, s) {
  const nameEl = row.querySelector('.tav-session-name');
  nameEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    inlineRename(s, nameEl, () => renderHome());
  });
}
function inlineRename(s, nameEl, done) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = s.name;
  input.style.cssText = 'flex:1;min-width:0;height:30px;padding:0 8px;border-radius:8px;border:1px solid var(--accent);background:var(--surface-2);color:var(--text);outline:none;';
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const v = input.value.trim();
    if (v && v !== s.name) { s.name = v; toast('已重命名'); }
    persistSessions();
    done();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') done();
  });
  input.addEventListener('blur', commit);
}
function deleteSessionFlow(s) {
  if (pendingDeleteId === s.id) {
    pendingDeleteId = '';
    sessions = sessions.filter((x) => x.id !== s.id);
    persistSessions();
    toast(`已删除「${s.name}」`);
    if (currentSessionId === s.id) goHome();
    else renderRoute();
  } else {
    pendingDeleteId = s.id;
    const count = s.msgs.filter((m) => !m.isNote).length;
    toast(`删除「${s.name}」及其 ${count} 条消息？再点一次确认（不可撤销）`);
    setTimeout(() => { if (pendingDeleteId === s.id) pendingDeleteId = ''; }, 4000);
  }
}
function clearSessionMsgs(s) {
  if (!confirm('清空后历史不可恢复，开场白会重新填入。确定清空？')) return;
  s.msgs = [];
  if (s.card && s.card.name) {
    const card = importedCards.find((c) => cardKeyOf(c) === s.cardKey) || null;
    const fm = card && card.first_mes;
    if (fm) s.msgs.push({ id: uid(), role: 'assistant', content: applyMacros(fm, s.card.name), t: Date.now(), greeting: true });
  }
  persistSession(s);
  if (currentSessionId === s.id) renderMessages(s);
  renderHome();
  toast('已清空消息');
}
function branchSession(s) {
  const branches = sessions.filter((x) => x.cardKey === s.cardKey).length;
  const ns = JSON.parse(JSON.stringify(s));
  ns.id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  ns.name = `分支 ${branches + 1}`;
  ns.createdAt = Date.now();
  ns.updatedAt = Date.now();
  ns.failStreak = 0;
  for (const m of ns.msgs) m.id = uid();
  sessions.unshift(ns);
  persistSession(ns);
  toast('已创建分支会话');
  enterChat(ns.id);
}

/* ---------- 11. 导出（JSON / Markdown） ---------- */
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
async function deliverBlob(blob, filename) {
  // 优先服务端落盘拿真实 HTTP 链接（WebView 兼容），失败回退本地 blob 下载
  try {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const saved = await tavPost('/api/export/save', { filename, base64: btoa(bin) });
    const a = document.createElement('a');
    a.href = withShare(saved.url);
    a.download = saved.name || filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  } catch (_) {}
  downloadBlob(blob, filename);
}
function exportSessionJson(s) {
  const payload = {
    app: 'yikatong-tavern', exported_at: new Date().toISOString(),
    session: { id: s.id, name: s.name, created_at: new Date(s.createdAt).toISOString() },
    card: s.card, messages: s.msgs.map((m) => ({ role: m.role, content: m.content, t: new Date(m.t).toISOString(), greeting: !!m.greeting })),
  };
  deliverBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `tavern_${s.cardName}_${s.name}.json`.replace(/[\\/:*?"<>|\s]+/g, '_'));
}
function exportSessionMd(s) {
  const lines = [`### ${s.cardName} · ${s.name}`, '', `> 导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const m of s.msgs) {
    if (m.isNote) { lines.push(`> ${m.content}`); continue; }
    lines.push(m.role === 'user' ? `**${tavSettings.userName || '你'}**：${m.content}` : `**${s.cardName}**：${m.content}`, '');
  }
  deliverBlob(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }),
    `tavern_${s.cardName}_${s.name}.md`.replace(/[\\/:*?"<>|\s]+/g, '_'));
}

/* ---------- 12. 路由 / 面板 / 返回键 ---------- */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const m = h.match(/^chat\/(.+)$/);
  if (m) return { view: 'chat', sid: m[1] };
  return { view: 'home' };
}
function renderRoute() {
  const r = parseHash();
  const home = $('tavHome'), chat = $('tavChat');
  $('tavTopAvatar').hidden = true;
  if (r.view === 'chat') {
    const s = getSession(r.sid);
    if (!s) { location.hash = '#/'; return; }
    currentView = 'chat';
    currentSessionId = s.id;
    home.hidden = true;
    chat.hidden = false;
    $('tavInputbar').style.visibility = 'visible';
    $('tavTopName').textContent = s.cardName;
    const src = s.cardAvatar;
    if (src) { $('tavTopAvatar').src = src; $('tavTopAvatar').hidden = false; }
    renderMessages(s);
    setChatEmptyState(s);
    scrollBottom();
  } else {
    currentView = 'home';
    currentSessionId = '';
    home.hidden = false;
    chat.hidden = true;
    $('tavInputbar').style.visibility = 'hidden';
    $('tavTopName').textContent = '酒馆聊天';
    renderHome();
  }
}
window.addEventListener('hashchange', () => { renderRoute(); });
window.addEventListener('popstate', () => {
  if (openPanelName) { closePanel(false); return; } // 物理返回键先关面板
  const r = parseHash();
  // 聊天中输入未发送：双击退出保护（2 秒窗口）
  if (currentView === 'chat' && r.view !== 'chat' && $('tavInput').value.trim() && Date.now() > exitArmedUntil) {
    exitArmedUntil = Date.now() + 2000;
    history.pushState(null, '', '#/chat/' + currentSessionId);
    toast('输入内容未发送，再按一次退出');
    return;
  }
  renderRoute();
});
function openPanel(name) {
  if (openPanelName) closePanel(false);
  openPanelName = name;
  const ov = $(name === 'cards' ? 'tavCardsOverlay' : name === 'settings' ? 'tavSettingsOverlay' : name === 'menu' ? 'tavMenuOverlay' : 'tavExportOverlay');
  if (!ov) return;
  ov.hidden = false;
  if (name === 'settings') syncSettingsUI();
  if (name === 'cards') { renderDrawer(); }
  history.pushState({ tavPanel: name }, '');
  setTimeout(() => {
    const f = ov.querySelector('input, button');
    if (f) { try { f.focus(); } catch (_) {} }
  }, 60);
}
function closePanel(invokeBack) {
  if (!openPanelName) return;
  const name = openPanelName;
  openPanelName = null;
  const ov = $(name === 'cards' ? 'tavCardsOverlay' : name === 'settings' ? 'tavSettingsOverlay' : name === 'menu' ? 'tavMenuOverlay' : 'tavExportOverlay');
  if (ov) ov.hidden = true;
  if (invokeBack && history.state && history.state.tavPanel) {
    try { history.back(); } catch (_) {}
  }
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('tavActionBar').hidden) { closeActionBar(); return; }
  if (openPanelName) { closePanel(true); }
});
for (const el of document.querySelectorAll('[data-tav-close]')) {
  el.addEventListener('click', () => closePanel(true));
}

/* ---------- 13. 设置面板 ---------- */
function syncSettingsUI() {
  $('tavSetBaseUrl').value = tavSettings.baseUrl || '';
  $('tavSetModel').value = tavSettings.model || '';
  $('tavSetApiKey').value = tavSettings.apiKey || '';
  $('tavSetTemp').value = String(tavSettings.temperature);
  $('tavTempVal').textContent = String(tavSettings.temperature);
  $('tavSetMaxTokens').value = String(tavSettings.maxTokens);
  $('tavSetTurns').value = String(tavSettings.contextTurns);
  $('tavSetStream').checked = tavSettings.stream !== false;
  $('tavSetEnterSend').checked = tavSettings.enterSend !== false;
  $('tavSetUserName').value = tavSettings.userName || '你';
  const badge = $('tavTestBadge');
  badge.hidden = true;
  const bytes = tavernBytes();
  $('tavStorageStat').textContent = `${sessions.length} 个会话 / ${fmtBytes(bytes)}`;
  const warn = $('tavStorageWarn');
  if (bytes > TAV_TOTAL_BYTES_WARN) { warn.hidden = false; } else { warn.hidden = true; }
}
function saveTavSettings() {
  try { localStorage.setItem(TAV_LS_SETTINGS, JSON.stringify(tavSettings)); } catch (_) {}
}
function bindSettings() {
  $('tavSetBaseUrl').addEventListener('input', (e) => { tavSettings.baseUrl = e.target.value.trim(); saveTavSettings(); });
  $('tavSetBaseUrl').addEventListener('blur', (e) => {
    const v = e.target.value.trim();
    e.target.style.borderColor = v && !/^https?:\/\//i.test(v) ? 'var(--danger)' : '';
  });
  $('tavSetModel').addEventListener('input', (e) => { tavSettings.model = e.target.value.trim(); saveTavSettings(); });
  $('tavSetApiKey').addEventListener('input', (e) => { tavSettings.apiKey = e.target.value.trim(); saveTavSettings(); });
  $('tavKeyToggle').addEventListener('click', () => {
    const inp = $('tavSetApiKey');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('tavKeyToggle').textContent = show ? '隐藏' : '显示';
  });
  $('tavSetTemp').addEventListener('input', (e) => {
    tavSettings.temperature = Number(e.target.value);
    $('tavTempVal').textContent = e.target.value;
    saveTavSettings();
  });
  $('tavSetMaxTokens').addEventListener('blur', (e) => {
    tavSettings.maxTokens = Math.min(8192, Math.max(16, Number(e.target.value) || 1024));
    e.target.value = String(tavSettings.maxTokens);
    saveTavSettings();
  });
  $('tavSetTurns').addEventListener('blur', (e) => {
    tavSettings.contextTurns = Math.min(100, Math.max(2, Number(e.target.value) || 20));
    e.target.value = String(tavSettings.contextTurns);
    saveTavSettings();
  });
  $('tavSetStream').addEventListener('change', (e) => { tavSettings.stream = e.target.checked; saveTavSettings(); });
  $('tavSetEnterSend').addEventListener('change', (e) => { tavSettings.enterSend = e.target.checked; saveTavSettings(); });
  $('tavSetUserName').addEventListener('input', (e) => { tavSettings.userName = e.target.value.trim() || '你'; saveTavSettings(); });
  // 测试连接：发一条 max_tokens=8 的最小请求验证（经服务端代理）
  $('tavTestBtn').addEventListener('click', async () => {
    const btn = $('tavTestBtn');
    const badge = $('tavTestBadge');
    if (!tavSettings.baseUrl || !tavSettings.model) {
      badge.hidden = false;
      badge.className = 'auth-badge warn';
      badge.textContent = '请先填写接口地址与模型名称';
      return;
    }
    btn.disabled = true;
    btn.textContent = '测试中…';
    try {
      const data = await tavPost('/api/tavern-chat/completions', {
        baseUrl: tavSettings.baseUrl, apiKey: tavSettings.apiKey, model: tavSettings.model,
        messages: [{ role: 'user', content: 'Hi' }], temperature: 0, maxTokens: 8, stream: false,
      });
      const reply = data && data.choices && data.choices[0] && data.choices[0].message;
      badge.hidden = false;
      badge.className = 'auth-badge ok';
      badge.textContent = reply ? `连接成功 · 模型 ${tavSettings.model} 可用` : '连接成功 · 但响应格式异常，请检查模型名称';
    } catch (err) {
      badge.hidden = false;
      badge.className = 'auth-badge bad';
      badge.textContent = '连接失败：' + (err.status ? apiErrorMsg(err.status, err.message) : (err.message || '无法访问该地址'));
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  });
  $('tavClearAllBtn').addEventListener('click', () => {
    if (!sessions.length) { toast('暂无会话'); return; }
    if (!confirm(`清空全部 ${sessions.length} 个会话？此操作不可撤销，建议先导出重要记录。`)) return;
    sessions = [];
    persistSessions();
    syncSettingsUI();
    toast('已清空全部会话');
  });
  $('tavFullTavernBtn').addEventListener('click', async () => {
    if (!SHARE_CODE) { toast('需要分享码才能进入完整版酒馆'); return; }
    try {
      const d = await tavPost('/api/tavern/enter', { sharecode: SHARE_CODE });
      window.open(d.url || '/tavern/', '_blank');
    } catch (err) {
      toast(err.message === '分享码不正确' ? '分享码不正确' : (err.message || '进入失败'));
    }
  });
}

/* ---------- 14. 角色选择抽屉 ---------- */
function bindDrawer() {
  $('tavCardTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tavtab]');
    if (!b) return;
    drawerTab = b.dataset.tavtab;
    $('tavCardTabs').querySelectorAll('.seg').forEach((x) => x.classList.toggle('active', x === b));
    $('tavCardSearchWrap').hidden = drawerTab !== 'site';
    if (drawerTab === 'site' && !drawerCards.length) loadDrawerCards(true);
    renderDrawer();
  });
  let searchTimer;
  $('tavCardSearch').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadDrawerCards(true), 300); // 300ms 防抖
  });
  $('tavCardMoreBtn').addEventListener('click', () => loadDrawerCards(false));
  $('tavImportFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) importFile(f);
  });
}
async function loadDrawerCards(reset) {
  const seq = ++drawerSearchSeq;
  if (reset) { drawerPage = 1; drawerCards = []; }
  const q = $('tavCardSearch').value.trim();
  try {
    const data = await tavApiGet(`/api/cards?q=${encodeURIComponent(q)}&page=${drawerPage}&limit=24`);
    if (seq !== drawerSearchSeq) return;
    drawerCards = reset ? (data.results || []) : drawerCards.concat(data.results || []);
    drawerHasMore = !!data.hasMore;
    drawerPage++;
    renderDrawer();
  } catch (err) {
    if (seq !== drawerSearchSeq) return;
    if (!drawerCards.length) {
      $('tavCardList').innerHTML = `<p class="tav-load-note">加载失败：${esc(err.message)}</p>`;
    } else {
      toast('加载更多失败：' + err.message);
    }
  }
}
function miniCardHtml(c, opts) {
  const src = avatarSrc(c);
  const av = src
    ? `<img src="${esc(src)}" alt="" onerror="this.style.display='none'">`
    : `<span class="tav-av-fb">${esc((c.name || '?').trim().slice(0, 1) || '?')}</span>`;
  const footBtns = opts.deletable
    ? `<button class="tav-card-del" data-delcard="${esc(c.id)}">删除</button><button class="tav-card-chat" data-chatcard="${esc(c.id)}" data-chatsrc="local">开始对话</button>`
    : `<button class="tav-card-chat" data-chatcard="${esc(c.id)}" data-chatsrc="${esc(c.source || 'site')}">开始对话</button>`;
  return `<div class="tav-card" data-carditem="${esc(c.id)}">
    <div class="tav-card-head">${av}<span class="tav-card-name" title="${esc(c.name)}">${esc(c.name || '未命名')}</span></div>
    <div class="tav-card-snippet">${esc((c.zh_snippet || c.snippet || c.description || '暂无简介').slice(0, 60))}</div>
    <div class="tav-card-foot"><span class="tav-card-tag">${esc(opts.tag || '')}</span>${footBtns}</div>
  </div>`;
}
function drawerFindCard(id, source) {
  if (source === 'local') return importedCards.find((c) => c.id === id) || null;
  if (source === 'fav') {
    const snap = favMap()[id];
    return snap ? normalizeCard(snap, { id, source: snap.source || 'wyvern' }) : null;
  }
  return drawerCards.find((c) => c.id === id) || null;
}
function renderDrawer() {
  const list = $('tavCardList');
  const moreBtn = $('tavCardMoreBtn');
  list.innerHTML = '';
  if (drawerTab === 'local') {
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'tav-import-card';
    importBtn.innerHTML = '＋ 导入本地角色卡<span>支持 SillyTavern PNG / JSON（V2 与旧版）</span>';
    importBtn.addEventListener('click', () => $('tavImportFile').click());
    list.appendChild(importBtn);
    for (const c of importedCards) {
      const div = document.createElement('div');
      div.innerHTML = miniCardHtml(c, { deletable: true, tag: '已导入' });
      list.appendChild(div.firstElementChild);
    }
    if (!importedCards.length) {
      const note = document.createElement('p');
      note.className = 'tav-load-note';
      note.textContent = '还没有导入的角色卡';
      list.appendChild(note);
    }
    moreBtn.hidden = true;
    return;
  }
  if (drawerTab === 'fav') {
    const favs = Object.entries(favMap()).map(([id, snap]) => normalizeCard(snap, { id, source: snap.source || 'wyvern' }));
    if (!favs.length) {
      list.innerHTML = '<p class="tav-load-note">还没有收藏，去站内挑一张吧</p>';
      moreBtn.hidden = true;
      return;
    }
    for (const c of favs) {
      const div = document.createElement('div');
      div.innerHTML = miniCardHtml(c, { tag: '收藏' });
      list.appendChild(div.firstElementChild);
    }
    moreBtn.hidden = true;
    return;
  }
  // 站内
  if (!drawerCards.length) {
    list.innerHTML = '<p class="tav-load-note">正在加载角色卡…</p>';
    loadDrawerCards(true);
    return;
  }
  for (const c of drawerCards) {
    const div = document.createElement('div');
    div.innerHTML = miniCardHtml(c, { tag: c.source || '站内' });
    list.appendChild(div.firstElementChild);
  }
  moreBtn.hidden = !drawerHasMore;
}
$('tavCardList').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-delcard]');
  if (del) {
    importedCards = importedCards.filter((c) => c.id !== del.dataset.delcard);
    try { localStorage.setItem(TAV_LS_CARDS, JSON.stringify(importedCards)); } catch (_) {}
    renderDrawer();
    toast('已删除导入卡（会话保留）');
    return;
  }
  const chat = e.target.closest('[data-chatcard]');
  if (chat) {
    const c = drawerFindCard(chat.dataset.chatcard, chat.dataset.chatsrc);
    if (!c) { toast('角色卡数据缺失'); return; }
    toast('正在准备会话…');
    await openChatWithCard(c);
  }
});

/* ---------- 15. 会话菜单（聊天顶栏 / 会话列表行） ---------- */
function openSessionMenu(sid, renameTargetEl) {
  const s = getSession(sid);
  if (!s) return;
  $('tavMenuTitle').textContent = `${s.cardName} · ${s.name}`;
  openPanel('menu');
  $('tavMenuRename').onclick = () => {
    closePanel(true);
    const target = renameTargetEl || (currentSessionId === s.id && currentView === 'chat' ? $('tavTopName') : null);
    if (target) inlineRename(s, target, () => renderRoute());
  };
  $('tavMenuBranch').onclick = () => { closePanel(true); branchSession(s); };
  $('tavMenuSwitch').onclick = () => { closePanel(true); goHome(); };
  $('tavMenuExport').onclick = () => {
    closePanel(true);
    if (!s.msgs.filter((m) => !m.isNote).length) { toast('空会话无可导出内容'); return; }
    openPanel('export');
    $('tavExportJson').onclick = () => { closePanel(true); exportSessionJson(s); };
    $('tavExportMd').onclick = () => { closePanel(true); exportSessionMd(s); };
  };
  $('tavMenuClear').onclick = () => { closePanel(true); clearSessionMsgs(s); };
  $('tavMenuDelete').onclick = () => { closePanel(true); deleteSessionFlow(s); };
}

/* ---------- 16. 输入栏 / 顶栏事件 ---------- */
function autoGrowInput() {
  const ta = $('tavInput');
  ta.style.height = 'auto';
  ta.style.height = Math.min(120, Math.max(40, ta.scrollHeight)) + 'px';
}
function bindChrome() {
  $('tavInput').addEventListener('input', () => { autoGrowInput(); updateSendEnabled(); });
  $('tavInput').addEventListener('compositionstart', () => { tavComposing = true; });
  $('tavInput').addEventListener('compositionend', () => { tavComposing = false; });
  $('tavInput').addEventListener('keydown', (e) => {
    // 移动端 Enter 一律换行；桌面 Enter 发送、Shift+Enter 换行；输入法组合中不发送
    if (e.key !== 'Enter' || e.shiftKey || isMobile() || tavComposing || !tavSettings.enterSend) return;
    e.preventDefault();
    sendUserMessage();
  });
  $('tavSendBtn').addEventListener('click', () => {
    if ($('tavSendBtn').classList.contains('stopping')) { stopStreaming(); return; }
    sendUserMessage();
  });
  $('tavBackBtn').addEventListener('click', () => {
    if (currentView === 'chat') {
      if (internalNav && history.length > 1) { try { history.back(); } catch (_) { goHome(); } }
      else goHome();
    } else {
      const qs = SHARE_CODE ? '?sharecode=' + encodeURIComponent(SHARE_CODE) : '';
      location.href = '/' + qs;
    }
  });
  $('tavHomeBtn').addEventListener('click', () => goHome());
  $('tavSettingsBtn').addEventListener('click', () => openPanel('settings'));
  $('tavTopTitle').addEventListener('click', () => {
    if (currentView === 'chat' && currentSessionId) openSessionMenu(currentSessionId, true);
  });
  $('tavNewChatBtn').addEventListener('click', () => openPanel('cards'));
  $('tavEmptyPickBtn').addEventListener('click', () => openPanel('cards'));
  $('tavEmptySetupBtn').addEventListener('click', () => openPanel('settings'));
  // 键盘弹出适配：visualViewport 实测高度写入 #tavApp（禁依赖 100vh 变化猜测）
  const vv = window.visualViewport;
  if (vv && vv.addEventListener) {
    vv.addEventListener('resize', () => {
      try {
        $('tavApp').style.height = vv.height + 'px';
        if (nearBottom()) scrollBottom();
      } catch (_) {}
    });
  }
}
let tavComposing = false;

/* ---------- 17. 启动 ---------- */
async function boot() {
  applyTheme();
  loadAll();
  bindChrome();
  bindSettings();
  bindDrawer();
  renderRoute();
  // 入口 B：/tavern.html?card=<id>&source=<src> 直达该角色会话（无会话自动创建）
  const params = new URLSearchParams(location.search);
  const cardId = params.get('card');
  if (cardId) {
    const source = params.get('source') || 'wyvern';
    try {
      const src = ['wyvern', 'taverncard', 'risu', 'xstavern'].includes(source) ? source : 'wyvern';
      const full = await tavApiGet(`/api/card/${encodeURIComponent(cardId)}?source=${encodeURIComponent(src)}`);
      await openChatWithCard(normalizeCard(full, { id: cardId, source: src }));
    } catch (err) {
      toast('角色卡加载失败：' + err.message);
    }
  }
  // 注册 SW（与主站一致）
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
  // yk-bridge 看门狗：酒馆页脚本启动完成（与 app.js 同一约定）
  try { if (typeof window.__ykAppReady === 'function') window.__ykAppReady(); } catch (_) {}
}
boot();
