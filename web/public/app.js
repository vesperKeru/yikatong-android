'use strict';

const $ = (id) => document.getElementById(id);
const APP_VER = '20'; // v20：语法降级 ES2018（老 WebView 内核 < Chrome 80 可解析）+ 接入 yk-bridge 桥接/诊断层
// HTML/JS 版本错配自愈：script src 不含 ?v=APP_VER 时强制刷新一次（sessionStorage 防循环）
function checkScriptVersion() {
  try {
    const appScript = document.querySelector('script[src*="app.js"]');
    const src = (appScript && appScript.src) || '';
    if (src.includes('v=' + APP_VER)) return false;
    if (sessionStorage.getItem('yk_ver_reload')) return false; // 已尝试过，不再循环刷新
    sessionStorage.setItem('yk_ver_reload', '1');
    const u = new URL(location.href);
    u.searchParams.set('v', APP_VER);
    u.searchParams.set('ts', String(Date.now()));
    location.replace(u.pathname + u.search + u.hash); // 保留 sharecode 等原有 query
  } catch (_) {}
  return false; // 即使刷新失败也继续初始化，不阻塞
}
const SHARE_CODE = new URLSearchParams(location.search).get('sharecode') || '';
function withShare(path) {
  if (!SHARE_CODE) return path;
  const i = path.indexOf('?');
  return i < 0
    ? `${path}?sharecode=${encodeURIComponent(SHARE_CODE)}`
    : `${path}&sharecode=${encodeURIComponent(SHARE_CODE)}`;
}
const LS_SETTINGS = 'wyvern_zh_settings_v1';
const LS_FAVS = 'wyvern_zh_favs_v1';
const LS_WEIGHTS = 'wyvern_zh_weights_v1';
/* 端侧缓存（L2 列表 / L3 详情），写入时附带 schema 版本与时间戳 */
const CACHE_SCHEMA = 'v1';
const LS_CACHE_L2 = 'wyvern_zh_cache_l2_v1';
const LS_CACHE_L3 = 'wyvern_zh_cache_l3_v1';
const LS_CACHE_MISC = 'wyvern_zh_cache_misc_v1'; // 每日推荐 / 标签 / 站点列表
const CACHE_TTL = 10 * 60 * 1000;          // L2 列表缓存有效期：10 分钟
const CACHE_TTL_DETAIL = 24 * 60 * 60 * 1000; // L3 详情缓存有效期
const CACHE_TTL_DAILY = 6 * 60 * 60 * 1000;   // 每日推荐：6 小时
const CACHE_TTL_META = 24 * 60 * 60 * 1000;   // 标签 / 站点列表：24 小时
const CACHE_MAX_ENTRIES = 40;
const SW_IMAGE_CACHE = 'yikatong-img-v18'; // 与 sw.js 图像缓存同名，便于单独清理

const FIELD_LABELS = [
  ['tagline', '一句话简介'], ['description', '角色设定'], ['personality', '性格特点'],
  ['scenario', '场景设定'], ['first_mes', '开场白'], ['mes_example', '对话示例'],
  ['creator_notes', '创作者备注'], ['character_note', '角色备注'],
  ['visual_description', '外观描述'], ['alternate_greetings', '备选开场'],
];

const DEFAULT_SETTINGS = {
  engine: 'free',
  llm: { baseUrl: '', model: 'deepseek-chat', apiKey: '' },
  autoList: true, autoDetail: true, showCover: true,
  theme: 'light', autoCache: true, cachePolicy: 'smart', // 明亮为绝对默认
};

const state = {
  q: '', tags: [], sort: 'created_at', page: 1, hasMore: false, total: 0,
  cards: [], tagLabels: {}, topTags: [], daily: [], dailyOffset: 0,
  source: 'live', favOnly: false, favorites: {}, weights: {}, weightDay: '',
  settings: { ...DEFAULT_SETTINGS },
  detail: null, detailZh: {}, detailTranslated: false, detailShowZh: true, detailReady: false,
  loading: false, listTransSeq: 0, detailTransSeq: 0,
  downloadConfig: { dir: 'downloads', auto: false, count: 20 },
  downloadPoll: null,
  sites: [], activeSource: 'all', sections: {}, detailSource: 'wyvern',
  authSites: [], authMethod: {}, authInput: {},
  features: { tavern: false },          // /api/features 下发的功能开关
  offlineNow: !navigator.onLine,        // 真实离线状态
  lastListStatus: '',                   // SWR 校新完成后恢复用
  expandedTasks: new Set(),             // 任务区展开行
  listAbort: null,                      // 列表翻译打断控制器
  detailAbort: null,                    // 详情翻译打断控制器
  detailTranslating: false,             // 详情翻译进行中（按钮变「停止翻译」）
};

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadLocal() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
    state.settings = { ...DEFAULT_SETTINGS, ...s, llm: { ...DEFAULT_SETTINGS.llm, ...(s.llm || {}) } };
  } catch (_) {}
  try {
    const f = JSON.parse(localStorage.getItem(LS_FAVS) || '{}');
    state.favorites = f && typeof f === 'object' ? f : {};
  } catch (_) {}
  try {
    const w = JSON.parse(localStorage.getItem(LS_WEIGHTS) || '{}');
    state.weights = w.weights && typeof w.weights === 'object' ? w.weights : {};
    state.weightDay = w.day || todayStr();
    if (state.weightDay !== todayStr()) {
      for (const k of Object.keys(state.weights)) state.weights[k] = Math.round(state.weights[k] * 0.9 * 10) / 10;
      state.weightDay = todayStr();
      saveWeights();
    }
  } catch (_) {}
}

function saveSettings() { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); }
function saveFavs() { localStorage.setItem(LS_FAVS, JSON.stringify(state.favorites)); updateFavUI(); }
function saveWeights() { localStorage.setItem(LS_WEIGHTS, JSON.stringify({ day: state.weightDay, weights: state.weights })); renderInterestTags(); }

/* ---------- 主题模块（明亮默认 / 深色可选 / 跟随系统） ---------- */
const themeMq = window.matchMedia('(prefers-color-scheme: dark)');
function resolvedTheme() {
  const t = state.settings.theme || 'light'; // 未设置时绝对默认明亮
  return t === 'auto' ? (themeMq.matches ? 'dark' : 'light') : t;
}
function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === 'dark' ? '#0E0C17' : '#F7F5FB';
}
function setTheme(opt) {
  state.settings.theme = opt;
  saveSettings();
  applyTheme();
}
if (themeMq.addEventListener) {
  themeMq.addEventListener('change', () => { if ((state.settings.theme || 'light') === 'auto') applyTheme(); });
}

/* ---------- 端侧缓存模块（L2 列表 / L3 详情，stale-while-revalidate） ---------- */
function connWeak() {
  try {
    const c = navigator.connection;
    if (!c) return false;
    return c.effectiveType === '2g' || c.effectiveType === 'slow-2g' || (c.rtt && c.rtt > 1000);
  } catch (_) { return false; }
}
function cacheAllowed() {
  if (!state.settings.autoCache) return false;
  if (state.settings.cachePolicy === 'wifi') {
    try {
      const c = navigator.connection;
      if (c && c.type && !['wifi', 'ethernet'].includes(c.type)) return false;
    } catch (_) {}
  }
  return true;
}
function cacheRead(lsKey, key, ttl) {
  try {
    const store = JSON.parse(localStorage.getItem(lsKey) || '{}');
    const e = store[key];
    if (!e || e.schema !== CACHE_SCHEMA) return null;
    const d = e && typeof e.data === 'object' && e.data !== null ? e.data : null;
    if (!d) return null;
    if (Array.isArray(d.results) && !d.results.length) return null; // 空结果不算有效缓存
    if (Array.isArray(d.sources) && !d.sources.length) return null;
    if (ttl && Date.now() - e.t > ttl) return { ...e, stale: true };
    return e;
  } catch (_) { return null; }
}
function cacheWrite(lsKey, key, data, extra = {}) {
  if (!cacheAllowed()) return;
  try {
    const store = JSON.parse(localStorage.getItem(lsKey) || '{}');
    store[key] = { schema: CACHE_SCHEMA, t: Date.now(), data, ...extra };
    const entries = Object.entries(store).sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
    while (entries.length > CACHE_MAX_ENTRIES) entries.shift();
    localStorage.setItem(lsKey, JSON.stringify(Object.fromEntries(entries)));
  } catch (_) {} // quota 超限静默吞掉，绝不影响主流程
}

/* ---------- 离线条（只在真实离线时出现） ---------- */
function setOfflineBar() {
  const bar = $('offlineBar');
  if (!state.offlineNow) { bar.hidden = true; return; }
  $('offlineBarText').textContent = '离线中 · 可浏览已缓存的角色卡，恢复连接后自动同步';
  bar.hidden = false;
}
window.addEventListener('offline', () => {
  state.offlineNow = true;
  setOfflineBar();
  renderTaskListFromState();
});
window.addEventListener('online', () => {
  state.offlineNow = false;
  const bar = $('offlineBar');
  if (!bar.hidden) {
    $('offlineBarText').textContent = '已恢复连接';
    setTimeout(() => { bar.hidden = true; }, 600);
  }
  toast('网络恢复，继续下载');
  renderTaskListFromState();
});

function addWeight(tags, delta) {
  if (!Array.isArray(tags) || !tags.length) return;
  for (const t of tags.slice(0, 12)) {
    const cur = Number(state.weights[t] || 0);
    state.weights[t] = Math.max(-10, Math.min(50, Math.round((cur + delta) * 10) / 10));
  }
  saveWeights();
}

function topWeights(n = 10) {
  return Object.entries(state.weights).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const BLANK_IMG = 'data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
function imgUrl(url, w = 320) {
  if (!url || !/^https?:\/\//i.test(url)) return BLANK_IMG;
  return withShare(`/api/image?u=${encodeURIComponent(url)}&w=${w}`);
}
function tagZh(tag) { return state.tagLabels[tag] || tag; }

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}
// 带「可点击动作」的 toast（如手动下载链接），停留时间更长
function toastAction(msg, linkHtml, ms = 10000) {
  const el = $('toast');
  el.innerHTML = `${esc(msg)} ${linkHtml}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

async function api(path, opts = {}) {
  const res = await fetch(withShare(path), opts);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.error || j.detail || msg; } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}
function postJson(path, body, opts = {}) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...opts });
}
// fetch 因 abort 抛出的错误（AbortError）——调用方静默走「已停止」分支
function isAbortError(err) {
  return !!(err && (err.name === 'AbortError' || err.code === 20 || /abort/i.test(String(err.message || ''))));
}

function llmReady() {
  const s = state.settings;
  return s.engine === 'llm' && !!(s.llm.baseUrl && s.llm.apiKey);
}
function translatePayload() {
  return llmReady() ? { engine: 'llm', llm: state.settings.llm } : { engine: 'free' };
}

/* ---------- 端侧本地翻译（安卓原生壳） ----------
 * Android WebView 壳内置 ML Kit 本地模型翻译（首次下载语言包后完全离线，硬件加速）。
 * 有原生桥时优先走本地翻译，零 token 消耗；失败或网页环境自动回退服务端通道。 */
let nativeCbSeq = 0;
function isNativeShell() {
  try { return !!(window.AndroidBridge && AndroidBridge.isNative && AndroidBridge.isNative()); }
  catch (_) { return false; }
}
function nativeTranslate(texts, signal) {
  return new Promise((resolve) => {
    if (!isNativeShell()) return resolve(null);
    if (signal && signal.aborted) return resolve(null); // 已打断：提前返回
    const cb = '__ykT' + (++nativeCbSeq);
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (_) {} }
      resolve(v);
    };
    const onAbort = () => finish(null); // 打断：丢弃原生回调结果
    if (signal) { try { signal.addEventListener('abort', onAbort); } catch (_) {} }
    window[cb] = (json) => {
      if (done) return;
      done = true;
      if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (_) {} }
      try { resolve(signal && signal.aborted ? null : (Array.isArray(json) ? json : null)); } catch (_) { resolve(null); }
    };
    try {
      AndroidBridge.translateAsync(JSON.stringify(texts), cb);
      // 超时 60s（含首次语言包下载时间），超时回退服务端
      setTimeout(() => finish(null), 60000);
    } catch (_) { finish(null); }
  });
}
async function translateTexts(texts, signal) {
  const native = await nativeTranslate(texts, signal);
  if (signal && signal.aborted) throw new DOMException('翻译已停止', 'AbortError');
  if (native && native.length === texts.length) return { translations: native, native: true };
  return postJson('/api/translate', { texts, ...translatePayload() }, { signal });
}

function setStatus(text, kind = '') {
  $('statusLine').innerHTML = kind === 'loading'
    ? `<span class="pulse"></span><span>${esc(text)}</span>`
    : `<span class="${kind}">${esc(text)}</span>`;
}
// 状态行 + 内嵌「停止」按钮（不占新行）；后续任何 setStatus 会自然替换掉它
function setStatusStop(text, onStop) {
  const line = $('statusLine');
  line.innerHTML = `<span class="pulse"></span><span>${esc(text)}</span><button type="button" class="stop-btn">停止</button>`;
  const stopBtn = line.querySelector('.stop-btn');
  if (stopBtn) stopBtn.addEventListener('click', onStop);
}

function showSkeleton() {
  const one = `<div class="card skeleton"><div class="card-cover"></div><div class="card-body"><div class="sk-line w80"></div><div class="sk-line w60"></div><div class="sk-line"></div><div class="sk-line w40"></div></div></div>`;
  $('cardGrid').innerHTML = one.repeat(8);
  $('emptyState').hidden = true;
  $('loadMoreWrap').hidden = true;
}

function updateFavUI() {
  const n = Object.keys(state.favorites).length;
  $('favCount').textContent = n;
  $('favCount').hidden = n === 0;
  $('favTabBtn').classList.toggle('active', state.favOnly);
  $('settingFavCount').textContent = n;
}
function updateSourceUI() {
  const isOff = state.source === 'offline';
  $('sourceLabel').textContent = isOff ? '离线库' : '在线';
  $('sourceBtn').classList.toggle('offline', isOff);
  $('offlineBtn').classList.toggle('active', isOff);
  $('translateToggle').classList.toggle('active', state.settings.autoList);
}

function cardHtml(c) {
  const id = esc(c.id);
  const zhName = c.zh_name || c.name;
  const zhSnippet = c.zh_snippet || c.snippet;
  const fav = !!state.favorites[c.id];
  const cover = state.settings.showCover;
  const bg = cover && c.backgroundURL ? `<img class="bg bg-loaded" src="${imgUrl(c.backgroundURL, 420)}" loading="lazy" alt="" onerror="this.style.display='none'">` : '';
  const blur = cover ? `<img class="blur-bg" src="${imgUrl(c.avatar, 160)}" loading="lazy" alt="" onerror="this.style.display='none'">` : '';
  const tags = (c.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${esc(tagZh(t))}</span>`).join('');
  const date = c.created_at ? c.created_at.slice(0, 10) : '';
  const site = c.source || state.source || 'wyvern';
  const siteInfo = state.sites.find((s) => s.id === site) || { name: site, accent: '#a78bfa' };
  return `<article class="card" data-id="${id}" data-source="${esc(site)}">
    <div class="card-cover">
      ${blur}${bg}
      <div class="cover-shade"></div>
      <span class="card-source" style="border-color:${esc(siteInfo.accent)}88">${esc(siteInfo.name)}</span>
      ${c.is_adult ? '<span class="adult-badge">成人</span>' : ''}
      <button class="card-fav ${fav ? 'on' : ''}" data-fav="${id}" title="${fav ? '取消收藏' : '收藏'}" aria-label="收藏">${fav ? '★' : '☆'}</button>
      ${c.avatar && /^https?:\/\//i.test(c.avatar)
        ? `<img class="avatar" src="${imgUrl(c.avatar, 160)}" loading="lazy" alt="${esc(zhName)}" onerror="this.style.opacity='0'">`
        : `<span class="avatar-fallback">${esc((zhName || c.name || '?').trim().slice(0, 1) || '?')}</span>`}
    </div>
    <div class="card-body">
      <div class="card-name" title="${esc(c.name)}">${esc(zhName)}</div>
      ${zhName !== c.name ? `<div class="card-orig">${esc(c.name)}</div>` : ''}
      <div class="card-snippet">${esc(zhSnippet || '暂无角色设定简介')}</div>
      <div class="card-tags">${tags}</div>
      <div class="card-foot">
        <span>♥ ${Number(c.likes) || 0}</span>
        <span>${Number(c.token_count) ? (c.token_count >= 1000 ? (c.token_count / 1000).toFixed(1) + 'k' : c.token_count) + ' tok' : ''}</span>
        ${state.offlineNow ? '<span class="chip">▦ 已缓存</span>' : ''}
        <span>${esc(date)}</span>
      </div>
    </div>
  </article>`;
}

function renderCards() {
  const grid = $('cardGrid');
  if (!state.cards.length) {
    grid.innerHTML = '';
    $('emptyState').hidden = false;
    $('loadMoreWrap').hidden = true;
    if (state.favOnly) {
      $('emptyIcon').textContent = '☆';
      $('emptyTitle').textContent = '还没有收藏';
      $('emptyDesc').textContent = '点击角色卡右上角的星标即可收藏到本地';
      $('emptyAction').hidden = true;
    } else {
      $('emptyIcon').textContent = '✦';
      $('emptyTitle').textContent = '没有找到角色卡';
      $('emptyDesc').textContent = state.source === 'offline' ? '离线库中没有匹配的卡片，试试其它关键词或切换在线数据' : '换个关键词或取消部分标签筛选试试';
      $('emptyAction').hidden = false;
    }
    return;
  }
  grid.innerHTML = state.cards.map(cardHtml).join('');
  $('emptyState').hidden = true;
  $('loadMoreWrap').hidden = !state.hasMore;
}

function renderFilters() {
  const row = $('activeFilters');
  const chips = [];
  if (state.favOnly) chips.push('<span class="filter-chip">我的收藏</span>');
  for (const t of state.tags) chips.push(`<span class="filter-chip">${esc(tagZh(t))}<b data-rmtag="${esc(t)}">×</b></span>`);
  if (state.q) chips.push(`<span class="filter-chip">搜索：${esc(state.q)}</span>`);
  row.innerHTML = chips.length ? chips.join('') + '<button class="clear-filter" id="clearFiltersBtn">清空筛选</button>' : '';
  row.hidden = !chips.length;
  document.querySelectorAll('.tag-pill').forEach((el) => el.classList.toggle('selected', state.tags.includes(el.dataset.tag)));
}

function renderTagRow() {
  $('tagRow').innerHTML = (state.topTags || []).map((t) =>
    `<button class="tag-pill" data-tag="${esc(t.tag)}" title="${esc(t.tag)} · ${t.count} 张">${esc(t.zh || tagZh(t.tag))}</button>`
  ).join('');
}

async function loadTags() {
  const cached = cacheRead(LS_CACHE_MISC, 'tags', CACHE_TTL_META);
  if (cached) {
    applyTagsData(cached.data);
    revalidateTags();
    return;
  }
  try {
    const data = await api('/api/tags');
    cacheWrite(LS_CACHE_MISC, 'tags', data);
    applyTagsData(data);
  } catch (_) {
    const any = cacheRead(LS_CACHE_MISC, 'tags', 0);
    if (any) { applyTagsData(any.data); return; }
    $('tagRow').innerHTML = '';
  }
}
function applyTagsData(data) {
  state.tagLabels = data.labels || {};
  state.topTags = data.top || [];
  renderTagRow();
  renderFilters();
}
function revalidateTags() {
  api('/api/tags').then((data) => {
    cacheWrite(LS_CACHE_MISC, 'tags', data);
    if (JSON.stringify(data.top || []) !== JSON.stringify(state.topTags)
      || JSON.stringify(data.labels || {}) !== JSON.stringify(state.tagLabels)) {
      applyTagsData(data);
    }
  }).catch(() => {});
}

function setLoadMoreBusy(busy) {
  $('loadMoreBtn').disabled = busy;
  $('loadMoreBtn').textContent = busy ? '加载中…' : '加载更多';
}

function cardSignature(cards) {
  return JSON.stringify((cards || []).map((c) => [c.id, c.likes, c.zh_name || c.name, c.zh_snippet || c.snippet]));
}

function applyListResult(data, { append = false } = {}) {
  const newCards = data.results || [];
  state.cards = append ? state.cards.concat(newCards) : newCards;
  state.hasMore = !!data.hasMore;
  state.total = data.total || state.cards.length;
  renderCards();
  renderFilters();
}

async function loadCards(reset = true) {
  if (state.loading) return;
  state.loading = true;
  $('siteSections').hidden = true;
  $('cardGrid').hidden = false;
  $('tagRow').hidden = state.source === 'offline';
  if (reset) { state.page = 1; state.cards = []; }

  const params = new URLSearchParams({
    q: state.q, tags: state.tags.join(','), sort: state.sort,
    order: 'desc', page: String(state.page), limit: '24', source: state.source,
  });
  const ck = `cards|${params.toString()}`;
  const cached = reset && state.source !== 'offline' ? cacheRead(LS_CACHE_L2, ck, CACHE_TTL) : null;

  // L2 命中：立即渲染缓存列表，不显示骨架屏，后台静默校新（stale-while-revalidate）
  if (reset && cached) {
    applyListResult(cached.data);
    setLoadMoreBusy(false);
    updateSourceUI();
    if (state.favOnly) applyFavOnly();
    if (cached.stale) {
      setStatus('缓存数据 · 正在刷新…', 'loading');
    } else {
      setStatus('缓存秒开 · 正在检查更新…', 'loading');
    }
    state.loading = false;
    revalidateCards(params, ck);
    return;
  }

  if (reset) { showSkeleton(); setStatus(state.offlineNow ? '离线中，尝试获取缓存数据…' : '正在获取角色卡…', 'loading'); }
  else { setLoadMoreBusy(true); setStatus('正在加载更多…', 'loading'); }

  try {
    const data = await api(`/api/cards?${params}`);
    if (reset && state.source !== 'offline') cacheWrite(LS_CACHE_L2, ck, data);
    applyListResult(data, { append: !reset });
    const srcNote = data.source === 'offline' ? '离线库 · ' : (data.fallback ? '在线接口不可用，已回退离线库 · ' : '');
    state.lastListStatus = `${srcNote}共 ${state.total} 张角色卡 · 当前 ${state.cards.length} 张`;
    setStatus(state.lastListStatus);
    if (state.favOnly) applyFavOnly();
    else if (state.settings.autoList && data.results.length) translateListCards(data.results);
    if (data.fallback) toast('在线接口不可用，已自动切换到离线库');
  } catch (err) {
    if (reset) {
      // 请求失败（含离线）：有缓存则回退渲染缓存数据
      const anyCache = cacheRead(LS_CACHE_L2, ck, 0);
      if (anyCache) {
        applyListResult(anyCache.data);
        if (state.favOnly) applyFavOnly();
        setStatus(`离线中 · 显示缓存的 ${state.cards.length} 张角色卡`, 'offline');
      } else {
        state.cards = [];
        $('cardGrid').innerHTML = '';
        $('emptyState').hidden = false;
        $('emptyIcon').textContent = '!';
        $('emptyTitle').textContent = '加载失败';
        $('emptyDesc').textContent = err.message + '（可点击右上角刷新重试）';
        $('emptyAction').hidden = true;
        setStatus('加载失败：' + err.message, 'warn');
      }
    } else {
      state.page--;
      toast('加载更多失败：' + err.message + '，请重试');
      setStatus('加载更多失败，可再次点击「加载更多」', 'warn');
    }
  } finally {
    state.loading = false;
    setLoadMoreBusy(false);
    updateSourceUI();
    setOfflineBar();
  }
}

// 后台校新：有更新就地差异更新并闪现提示，无变化则静默标注缓存来源
function revalidateCards(params, ck) {
  api(`/api/cards?${params}`).then((data) => {
    cacheWrite(LS_CACHE_L2, ck, data);
    if (cardSignature(data.results) !== cardSignature(state.cards)) {
      applyListResult(data);
      if (state.favOnly) applyFavOnly();
      else if (state.settings.autoList && state.cards.length) translateListCards(state.cards);
      setStatus('已更新到最新');
      setTimeout(() => { if (!state.loading) setStatus(state.lastListStatus); }, 1500);
    } else {
      setStatus(`已加载 ${state.total} 张角色卡 · 数据来自本地缓存`);
    }
  }).catch(() => {
    if (state.offlineNow) setStatus(`离线中 · 显示缓存的 ${state.cards.length} 张角色卡`, 'offline');
    else setStatus('网络不佳，仍显示缓存数据', 'warn');
  });
}

/* ---------- 多站点区块 ---------- */
async function loadSources() {
  const cached = cacheRead(LS_CACHE_MISC, 'sources', CACHE_TTL_META);
  if (cached) {
    // 命中：直接用缓存站点列表（loadSections 可立即渲染），后台静默校新
    state.sites = cached.data.sources || [];
    revalidateSources();
    return;
  }
  try {
    const d = await api('/api/sources');
    state.sites = d.sources || [];
    cacheWrite(LS_CACHE_MISC, 'sources', { sources: state.sites });
  } catch (_) { state.sites = []; }
}
function revalidateSources() {
  api('/api/sources').then((d) => {
    const sites = d.sources || [];
    cacheWrite(LS_CACHE_MISC, 'sources', { sources: sites });
    if (JSON.stringify(sites) !== JSON.stringify(state.sites)) {
      state.sites = sites;
      const secBox = $('siteSections');
      if (state.activeSource === 'all' && secBox && !secBox.hidden) renderSections();
    }
  }).catch(() => {});
}
function sectionHtml(site) {
  const sec = state.sections[site.id] || { cards: [], page: 1, hasMore: false, loading: false, total: 0 };
  return `<section class="site-block" data-site="${esc(site.id)}">
    <div class="site-block-head">
      <h2><span class="site-dot" style="background:${esc(site.accent)}"></span>${esc(site.name)}</h2>
      <p>${esc(site.desc)}</p>
      <span class="site-count">${sec.total ? '约 ' + sec.total + ' 张' : ''}</span>
    </div>
    <div class="grid">${sec.cards.length ? sec.cards.map(cardHtml).join('') : `<p class="hint">${esc(sec.error || '暂无角色卡')}</p>`}</div>
    <div class="site-block-foot">
      ${sec.hasMore ? `<button class="btn secondary" data-more-site="${esc(site.id)}" ${sec.loading ? 'disabled' : ''}>${sec.loading ? '加载中…' : '加载更多 ' + esc(site.name)}</button>` : ''}
      <button class="btn ghost" data-open-site="${esc(site.id)}">查看全部 ${esc(site.name)} →</button>
    </div>
  </section>`;
}
function renderSections() {
  $('siteSections').innerHTML = state.sites.map(sectionHtml).join('');
  $('siteSections').hidden = state.activeSource !== 'all';
}
async function fetchSections() {
  const results = await Promise.all(state.sites.map(async (s) => {
    try {
      const d = await api(`/api/cards?source=${encodeURIComponent(s.id)}&page=1&limit=8&sort=${state.sort}&q=${encodeURIComponent(state.q)}`);
      return [s.id, { cards: d.results || [], page: 1, hasMore: !!d.hasMore, loading: false, total: d.total || 0 }];
    } catch (err) {
      return [s.id, { cards: [], page: 1, hasMore: false, loading: false, total: 0, error: err.message }];
    }
  }));
  return Object.fromEntries(results);
}

function sectionSnapshot() {
  // 当前 sections 的持久化视角（剔除 loading 等瞬态字段，键序与 fetchSections 一致）
  const snap = {};
  for (const s of state.sites) {
    const sec = state.sections[s.id];
    if (sec) snap[s.id] = { cards: sec.cards, page: sec.page, hasMore: sec.hasMore, loading: false, total: sec.total, ...(sec.error ? { error: sec.error } : {}) };
  }
  return snap;
}

function applySectionsData(data) {
  for (const [id, sec] of Object.entries(data || {})) state.sections[id] = sec;
  renderSections();
  if (state.settings.autoList) {
    for (const s of state.sites) {
      const sec = state.sections[s.id];
      if (sec && sec.cards && sec.cards.length) translateListCards(sec.cards);
    }
  }
}

function sectionsStatus() {
  const ok = Object.values(state.sections).filter((s) => s.cards.length).length;
  return `已加载 ${ok} 个站点 · 可选择区块进入该站点浏览或下载`;
}

// 后台校新：内容有变化才重渲染（stale-while-revalidate）
function revalidateSections(key) {
  fetchSections().then((data) => {
    cacheWrite(LS_CACHE_L2, key, data);
    if (JSON.stringify(data) !== JSON.stringify(sectionSnapshot())) {
      applySectionsData(data);
      state.lastListStatus = sectionsStatus();
      setStatus('已更新到最新');
      setTimeout(() => { if (!state.loading) setStatus(state.lastListStatus); }, 1500);
    } else {
      setStatus(`${sectionsStatus()} · 数据来自本地缓存`);
    }
  }).catch(() => {
    if (state.offlineNow) setStatus('离线中 · 显示缓存的站点区块', 'offline');
    else setStatus('网络不佳，仍显示缓存数据', 'warn');
  });
}

async function loadSections() {
  if (!state.sites.length) await loadSources();
  const box = $('siteSections');
  box.hidden = false;
  $('cardGrid').innerHTML = '';
  $('loadMoreWrap').hidden = true;
  $('emptyState').hidden = true;
  $('tagRow').hidden = true;
  const key = `sections|${state.sort}|${state.q || ''}`;
  const cached = state.source !== 'offline' ? cacheRead(LS_CACHE_L2, key, CACHE_TTL) : null;

  // L2 命中：立即渲染缓存区块（无骨架屏），后台静默校新
  if (cached) {
    applySectionsData(cached.data);
    setStatus(cached.stale ? '缓存数据 · 正在刷新…' : '缓存秒开 · 正在检查更新…', 'loading');
    revalidateSections(key);
    return;
  }

  box.innerHTML = state.sites.map((s) => `<section class="site-block"><div class="site-block-head"><h2><span class="site-dot" style="background:${esc(s.accent)}"></span>${esc(s.name)}</h2><p>${esc(s.desc)}</p></div><div class="grid">${'<div class="card skeleton"><div class="card-cover"></div><div class="card-body"><div class="sk-line w80"></div><div class="sk-line w60"></div></div></div>'.repeat(4)}</div></section>`).join('');
  setStatus(state.offlineNow ? '离线中，尝试获取缓存数据…' : '正在加载各站点角色卡…', 'loading');
  try {
    const data = await fetchSections();
    cacheWrite(LS_CACHE_L2, key, data);
    applySectionsData(data);
    setStatus(sectionsStatus());
  } catch (err) {
    // 失败（含离线）：有缓存则回退渲染缓存区块
    const any = cacheRead(LS_CACHE_L2, key, 0);
    if (any) {
      applySectionsData(any.data);
      setStatus('离线中 · 显示缓存的站点区块', 'offline');
    } else {
      box.innerHTML = `<section class="site-block"><p class="hint">加载失败：${esc(err.message)}（可点击右上角刷新重试）</p></section>`;
      setStatus('加载失败：' + err.message, 'warn');
    }
  }
}
async function loadMoreSection(siteId) {
  const sec = state.sections[siteId];
  if (!sec || sec.loading) return;
  sec.loading = true; renderSections();
  try {
    const d = await api(`/api/cards?source=${encodeURIComponent(siteId)}&page=${sec.page + 1}&limit=8&sort=${state.sort}&q=${encodeURIComponent(state.q)}`);
    sec.cards = sec.cards.concat(d.results || []);
    sec.page++;
    sec.hasMore = !!d.hasMore;
    if (state.settings.autoList && d.results && d.results.length) translateListCards(d.results);
  } catch (err) { toast('加载更多失败：' + err.message); }
  finally { sec.loading = false; renderSections(); }
}
function reloadCurrentView(reset = true) {
  if (state.activeSource === 'all' && !state.favOnly) loadSections();
  else loadCards(reset);
}
function setActiveSite(siteId) {
  state.activeSource = siteId;
  document.querySelectorAll('.site-pill').forEach((b) => b.classList.toggle('active', b.dataset.source === siteId));
  $('siteSections').hidden = siteId !== 'all';
  $('cardGrid').hidden = siteId === 'all';
  $('tagRow').hidden = siteId === 'all' || state.source === 'offline';
  if (siteId === 'all') {
    $('loadMoreWrap').hidden = true;
    loadSections();
  } else {
    state.source = siteId;
    loadCards(true);
  }
}

function applyFavOnly() {
  state.cards = state.cards.filter((c) => state.favorites[c.id]);
  renderCards();
  setStatus(`已收藏 ${state.cards.length} 张角色卡`);
  if (state.settings.autoList && state.cards.length) translateListCards(state.cards);
}

async function translateListCards(cards) {
  const seq = ++state.listTransSeq;
  const texts = [], slots = [];
  cards.forEach((c, ci) => {
    if (c.source === 'xstavern') return; // 像素酒馆本身就是中文内容，无需翻译
    if (c.zh_name && c.zh_snippet) return;
    if (!c.zh_name && c.name) { slots.push({ ci, field: 'zh_name' }); texts.push(c.name); }
    if (!c.zh_snippet && c.snippet) { slots.push({ ci, field: 'zh_snippet' }); texts.push(c.snippet); }
  });
  if (!texts.length) return;
  if (state.settings.engine === 'llm' && !llmReady()) toast('大模型未配置完整，暂用免费翻译');
  const abort = new AbortController();
  state.listAbort = abort;
  setStatusStop(`正在翻译 ${texts.length} 段文字…`, () => stopListTranslate(seq, abort));
  try {
    const data = await translateTexts(texts, abort.signal);
    if (seq !== state.listTransSeq) return; // 已被停止或被新一轮覆盖
    const tr = data.translations || [];
    slots.forEach((s, i) => { cards[s.ci][s.field] = tr[i] || ''; });
    renderCards();
    if (state.activeSource === 'all') renderSections();
    setStatus(`${state.source === 'offline' ? '离线库 · ' : ''}共 ${state.total} 张角色卡 · 已翻译 ${texts.length} 段`);
    loadUsage();
    persistZhIntoStore(); // 译文写回 L2 缓存，下次命中直接是译文
    if (data.offline) toast('免费翻译接口限流，已用离线简译；可在设置中配置大模型');
  } catch (err) {
    if (seq !== state.listTransSeq) return;           // 已停止：静默（状态行已提示）
    if (isAbortError(err)) { setStatus('已停止翻译'); return; } // fetch 打断：不报错
    setStatus('自动翻译失败，可稍后重试（不影响浏览原文）', 'warn');
  } finally {
    if (state.listAbort === abort) state.listAbort = null;
  }
}
// 停止列表翻译：递增 seq 使结果失效（保留已翻译的部分，不整体回滚）+ abort
function stopListTranslate(seq, abort) {
  if (state.listTransSeq === seq) state.listTransSeq++;
  try { abort.abort(); } catch (_) {}
  state.listAbort = null;
  setStatus('已停止翻译（已翻译的部分保留）');
}

// 把内存中已翻译的 zh_name/zh_snippet 写回 L2 缓存对应条目
// 覆盖单站 loadCards（data.results）与 sections（data[site].cards）两种形状
function persistZhIntoStore() {
  if (!cacheAllowed()) return;
  try {
    const store = JSON.parse(localStorage.getItem(LS_CACHE_L2) || '{}');
    // 以 source:id 为键建立当前已翻译卡片的索引
    const index = {};
    const addToIndex = (c) => {
      if (c && c.id && (c.zh_name || c.zh_snippet)) {
        const src = c.source || state.source || 'wyvern';
        (index[src] = index[src] || {})[c.id] = c;
      }
    };
    state.cards.forEach(addToIndex);
    for (const sec of Object.values(state.sections)) ((sec && sec.cards) || []).forEach(addToIndex);
    let dirty = false;
    for (const e of Object.values(store)) {
      if (!e || typeof e.data !== 'object' || !e.data) continue;
      const lists = [];
      if (Array.isArray(e.data.results)) lists.push(e.data.results);
      for (const v of Object.values(e.data)) {
        if (v && typeof v === 'object' && Array.isArray(v.cards)) lists.push(v.cards);
      }
      for (const list of lists) {
        for (const c of list) {
          if (!c || !c.id) continue;
          const hit = (index[c.source || 'wyvern'] || {})[c.id];
          if (hit && (c.zh_name !== hit.zh_name || c.zh_snippet !== hit.zh_snippet)) {
            c.zh_name = hit.zh_name;
            c.zh_snippet = hit.zh_snippet;
            dirty = true;
          }
        }
      }
    }
    if (dirty) localStorage.setItem(LS_CACHE_L2, JSON.stringify(store));
  } catch (_) {}
}

/* ---------- 每日推荐 ---------- */
function dailyKey(offset) {
  return `daily|${JSON.stringify(state.weights)}|${offset}`;
}
function applyDailyData(data, offset) {
  state.daily = data.results || [];
  state.dailyOffset = offset;
  renderDaily();
  if (state.settings.autoList) translateDaily();
}
// 后台校新：保留已翻译字段，内容有变化才重渲染
function revalidateDaily(offset, key) {
  const weights = encodeURIComponent(JSON.stringify(state.weights));
  api(`/api/recommend?weights=${weights}&offset=${offset}&count=12`).then((data) => {
    const prev = new Map(state.daily.map((c) => [c.id, c]));
    const results = (data.results || []).map((c) => {
      const p = prev.get(c.id);
      return p && (p.zh_name || p.zh_snippet) ? { ...c, zh_name: p.zh_name || c.zh_name, zh_snippet: p.zh_snippet || c.zh_snippet } : c;
    });
    cacheWrite(LS_CACHE_MISC, key, { ...data, results });
    if (cardSignature(data.results) !== cardSignature(state.daily)) {
      applyDailyData({ ...data, results }, offset);
    }
  }).catch(() => {});
}
async function loadDaily(offset = 0) {
  const row = $('dailyRow');
  const weights = encodeURIComponent(JSON.stringify(state.weights));
  const key = dailyKey(offset);
  const cached = cacheRead(LS_CACHE_MISC, key, CACHE_TTL_DAILY);
  if (cached) {
    applyDailyData(cached.data, offset);
    revalidateDaily(offset, key);
    return;
  }
  row.innerHTML = '<div class="daily-skeleton"></div>'.repeat(6);
  try {
    const data = await api(`/api/recommend?weights=${weights}&offset=${offset}&count=12`);
    cacheWrite(LS_CACHE_MISC, key, data);
    applyDailyData(data, offset);
  } catch (err) {
    const any = cacheRead(LS_CACHE_MISC, key, 0);
    if (any) { applyDailyData(any.data, offset); return; }
    $('dailyReason').textContent = '推荐暂不可用';
    row.innerHTML = '';
  }
}

function renderDaily() {
  const row = $('dailyRow');
  const favs = topWeights(3).map(([t]) => tagZh(t));
  $('dailyReason').textContent = favs.length
    ? `根据你的偏好：${favs.join(' / ')} · ${(state.daily[0] && state.daily[0].date) || ''}`
    : `每日精选 · ${(state.daily[0] && state.daily[0].date) || ''}（浏览与收藏可训练偏好）`;
  row.innerHTML = state.daily.map((c) => {
    const cover = c.backgroundURL || c.avatar;
    const reason = (c.reasons || []).map(tagZh).slice(0, 2).join(' · ');
    return `<div class="daily-item" data-id="${esc(c.id)}">
      <div class="di-cover">
        <img src="${imgUrl(cover, 240)}" loading="lazy" alt="" onerror="this.style.opacity='0'">
        <div class="di-shade"></div>
        <img class="di-avatar" src="${imgUrl(c.avatar, 120)}" loading="lazy" alt="" onerror="this.style.opacity='0'">
      </div>
      <div class="di-body">
        <div class="di-name" title="${esc(c.name)}">${esc(c.zh_name || c.name)}</div>
        <div class="di-reason">${reason ? '✦ ' + esc(reason) : `♥ ${Number(c.likes) || 0}`}</div>
      </div>
    </div>`;
  }).join('');
}

async function translateDaily() {
  const items = state.daily.filter((c) => !c.zh_name && c.name).slice(0, 8);
  if (!items.length || !state.settings.autoList) return;
  try {
    const data = await translateTexts(items.map((c) => c.name));
    items.forEach((c, i) => { c.zh_name = data.translations[i] || ''; });
    renderDaily();
    loadUsage();
    // 译文写回每日推荐缓存，二次打开直接是译文
    try {
      const key = dailyKey(state.dailyOffset);
      const store = JSON.parse(localStorage.getItem(LS_CACHE_MISC) || '{}');
      const e = store[key];
      if (e && typeof e.data === 'object' && e.data && Array.isArray(e.data.results)) {
        const byId = new Map(state.daily.map((c) => [c.id, c]));
        e.data.results = e.data.results.map((c) => {
          const p = byId.get(c.id);
          return p && p.zh_name ? { ...c, zh_name: p.zh_name } : c;
        });
        localStorage.setItem(LS_CACHE_MISC, JSON.stringify(store));
      }
    } catch (_) {}
  } catch (_) {}
}

/* ---------- 详情 ---------- */
function detailSourceParam() {
  if (state.source === 'offline') return '?source=offline';
  return `?source=${encodeURIComponent(state.detailSource || 'wyvern')}`;
}

let detailSwrSeq = 0;

async function openDetail(id, source) {
  const site = source || state.source || 'wyvern';
  state.detailSource = ['wyvern', 'taverncard', 'risu', 'xstavern'].includes(site) ? site : 'wyvern';
  const secCards = Object.values(state.sections).flatMap((s) => s.cards || []);
  const cached = state.cards.find((c) => c.id === id && (c.source || state.source) === state.detailSource)
    || secCards.find((c) => c.id === id && c.source === state.detailSource)
    || state.favorites[id] || state.daily.find((c) => c.id === id);
  state.detail = cached ? { ...cached } : { id, name: '加载中…', source: state.detailSource };
  state.detailZh = {};
  state.detailTranslated = false;
  state.detailShowZh = true;
  state.detailReady = false;
  $('detailOverlay').hidden = false;
  document.body.style.overflow = 'hidden';
  renderDetail();

  const dk = `detail|${state.detailSource}|${id}`;
  const hit = state.source !== 'offline' ? cacheRead(LS_CACHE_L3, dk, CACHE_TTL_DETAIL) : null;
  if (hit && hit.data.card) {
    // L3 命中：立即渲染缓存详情，进度行提示「正在核对最新」
    state.detail = hit.data.card;
    state.detailReady = !hit.data.card.xs_needs_full;
    if (hit.data.zh && Object.keys(hit.data.zh).length) {
      state.detailZh = hit.data.zh;
      state.detailTranslated = true;
      state.detailShowZh = true;
    }
    renderDetail();
    const progress = $('detailProgress');
    progress.hidden = false;
    progress.innerHTML = state.offlineNow
      ? '<span class="pulse"></span><span>离线 · 显示的是上次浏览的内容</span>'
      : '<span class="pulse"></span><span>已缓存 · 正在核对最新…</span>';
    revalidateDetail(id, dk, state.offlineNow);
    return;
  }

  $('detailProgress').hidden = false;
  $('detailProgress').innerHTML = state.offlineNow
    ? '<span class="pulse"></span><span>离线中，尝试获取缓存数据…</span>'
    : '<span class="pulse"></span><span>正在加载角色详情…</span>';
  try {
    const full = await api(`/api/card/${encodeURIComponent(id)}${detailSourceParam()}`);
    state.detail = full;
    state.detailReady = !full.xs_needs_full;
    $('detailProgress').hidden = true;
    cacheWrite(LS_CACHE_L3, dk, { card: full, zh: {} });
    renderDetail();
    addWeight(allCardTags(full), 2);
    if (full.xs_needs_full) {
      const got = await tryLoadXsFull(id);
      if (got && state.settings.autoDetail) translateDetail();
    } else if (state.settings.autoDetail) translateDetail();
  } catch (err) {
    // 离线时回退到任何可用的 L3 缓存
    const anyHit = cacheRead(LS_CACHE_L3, dk, 0);
    if (anyHit && anyHit.data.card) {
      state.detail = anyHit.data.card;
      state.detailReady = !anyHit.data.card.xs_needs_full;
      if (anyHit.data.zh && Object.keys(anyHit.data.zh).length) {
        state.detailZh = anyHit.data.zh;
        state.detailTranslated = true;
      }
      renderDetail();
      $('detailProgress').hidden = false;
      $('detailProgress').innerHTML = '<span class="pulse"></span><span>离线 · 显示的是上次浏览的内容</span>';
      setTimeout(() => { $('detailProgress').hidden = true; }, 2500);
      return;
    }
    $('detailProgress').hidden = true;
    toast('详情加载失败：' + err.message);
  }
}

// 详情后台校新：内容有变就地替换，无变化静默移除进度行
function revalidateDetail(id, dk, offline) {
  const seq = ++detailSwrSeq;
  api(`/api/card/${encodeURIComponent(id)}${detailSourceParam()}`).then((full) => {
    if (seq !== detailSwrSeq || !state.detail || state.detail.id !== id) return;
    cacheWrite(LS_CACHE_L3, dk, { card: full, zh: state.detailZh });
    if (JSON.stringify(full) !== JSON.stringify(state.detail)) {
      state.detail = full;
      state.detailReady = !full.xs_needs_full;
      renderDetail();
    }
    $('detailProgress').hidden = true;
  }).catch(() => {
    if (seq !== detailSwrSeq) return;
    if (offline) {
      const progress = $('detailProgress');
      progress.innerHTML = '<span class="pulse"></span><span>离线 · 显示的是上次浏览的内容</span>';
      setTimeout(() => { progress.hidden = true; }, 2500);
    } else {
      $('detailProgress').hidden = true;
    }
  });
}

// 像素酒馆完整卡被登录墙保护：已登录时经服务端 auth 代理拉取标准卡数据并合并进详情
async function tryLoadXsFull(id) {
  const c = state.detail;
  if (!c || c.id !== id || c.source !== 'xstavern') return false;
  try {
    const d = await api(`/api/auth/proxy?site=xstavern&path=${encodeURIComponent('/api/marketplace.php?action=download&format=json&slug=' + id)}`);
    let card = d && (d.data || d.card) || d;
    if (card && card.spec === 'chara_card_v2' && card.data) card = card.data;
    if (!card || typeof card !== 'object') return false;
    for (const k of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes']) {
      if (card[k] && String(card[k]).trim()) c[k] = card[k];
    }
    if (Array.isArray(card.alternate_greetings) && card.alternate_greetings.length && !(c.alternate_greetings || []).length) {
      c.alternate_greetings = card.alternate_greetings;
    }
    if (Array.isArray(card.tags) && card.tags.length) c.tags = [...new Set([...(c.tags || []), ...card.tags])];
    c.xs_needs_full = false;
    state.detailReady = true;
    renderDetail();
    setStatus('已通过登录态获取像素酒馆完整角色卡');
    return true;
  } catch (_) {
    return false; // 未登录或拉取失败：保持简介视图，由导出动作引导登录
  }
}

function allCardTags(c) {
  if (!c) return [];
  return [...new Set([...(Array.isArray(c.tags) ? c.tags : []), ...(Array.isArray(c.community_tags) ? c.community_tags : [])])];
}

function closeDetail() {
  $('detailOverlay').hidden = true;
  document.body.style.overflow = '';
  state.detail = null;
  state.detailReady = false;
  state.detailTransSeq++;
}

// 导出前确保拿到完整角色卡（列表页只有精简信息，直接导出会得到空设定）
async function ensureDetailReady() {
  const c = state.detail;
  if (state.detailReady && c && !c.xs_needs_full && (c.description || c.first_mes)) return true;
  if (!c || !c.id) return false;
  if (c.source === 'xstavern' || state.detailSource === 'xstavern') {
    toast('正在通过登录态获取完整角色卡…');
    if (await tryLoadXsFull(c.id)) return true;
    closeDetail();
    openModal('auth');
    toast('像素酒馆完整卡需先登录（站点登录模块），且账户余额需 ≥ $1');
    return false;
  }
  toast('正在加载完整角色卡…');
  try {
    const full = await api(`/api/card/${encodeURIComponent(c.id)}${detailSourceParam()}`);
    state.detail = full;
    state.detailReady = !full.xs_needs_full;
    renderDetail();
    return state.detailReady;
  } catch (err) {
    toast('角色卡加载失败：' + err.message);
    return false;
  }
}

function fieldValue(card, key) {
  if (key === 'alternate_greetings') return Array.isArray(card.alternate_greetings) ? card.alternate_greetings.join('\n\n') : '';
  return card[key] || '';
}

function renderDetail() {
  const c = state.detail;
  if (!c) return;
  const listHit = state.cards.find((x) => x.id === c.id);
  const zhName = state.detailZh.name || (listHit && listHit.zh_name) || '';
  $('detailName').textContent = state.detailShowZh && zhName ? zhName : (c.name || '未命名角色');
  $('detailOrig').textContent = zhName && zhName !== c.name ? c.name : '';
  $('detailCreator').textContent = (c.creator && c.creator.displayName) ? `创作者：${c.creator.displayName}${c.creator.verified_creator ? ' ✓' : ''}` : '';
  const coverUrl = c.backgroundURL || c.avatar;
  $('detailCover').src = imgUrl(coverUrl, 1000);
  $('detailCover').style.filter = c.backgroundURL ? '' : 'blur(16px) brightness(.78) saturate(1.1)';
  $('detailCover').style.transform = c.backgroundURL ? '' : 'scale(1.15)';
  $('detailCover').onerror = function () { this.style.opacity = '0'; };
  $('detailAvatar').src = imgUrl(c.avatar, 320);
  $('detailAvatar').onerror = function () { this.style.opacity = '0'; };

  const siteInfo = state.sites.find((s) => s.id === (c.source || state.detailSource));
  const badges = [];
  if (siteInfo) badges.push(`<span class="site-detail-badge"><span class="site-dot" style="background:${esc(siteInfo.accent)}"></span>${esc(siteInfo.name)}</span>`);
  if (c.is_adult) badges.push('<span class="adult">成人内容</span>');
  if (c.chat_name) badges.push(`<span>称呼：${esc(c.chat_name)}</span>`);
  if (c.wyldfire_code) badges.push(`<span>Code ${esc(c.wyldfire_code)}</span>`);
  if (c.series) badges.push(`<span>系列：${esc(c.series)}</span>`);
  if (c.source === 'xstavern' && c.avg_rating) badges.push(`<span>评分 ${Number(c.avg_rating).toFixed(1)}</span>`);
  $('detailBadges').innerHTML = badges.join('');

  $('detailMeta').innerHTML = [
    `<span>♥ <b>${Number(c.likes) || 0}</b></span>`,
    `<span>令牌 <b>${Number(c.token_count) || 0}</b></span>`,
    `<span>NPC <b>${Number(c.npc_count) || 0}</b></span>`,
    `<span>更新 <b>${esc((c.updated_at || c.created_at || '').slice(0, 10))}</b></span>`,
  ].join('');
  $('detailTags').innerHTML = allCardTags(c).map((t) => `<span class="detail-tag">${esc(tagZh(t))}</span>`).join('');
  $('detailFavBtn').textContent = state.favorites[c.id] ? '★ 已收藏' : '☆ 收藏';
  const origBtn = $('detailOriginalBtn');
  if (c.original_download_url) { origBtn.href = c.original_download_url; origBtn.hidden = false; }
  else origBtn.hidden = true;
  $('detailTransBtn').textContent = state.detailTranslating
    ? '停止翻译'
    : (state.detailTranslated
      ? (state.detailShowZh ? '显示原文' : '显示中文')
      : '翻译全部');

  const xsHint = c.source === 'xstavern' && c.xs_needs_full
    ? `<div class="xs-login-hint"><p>该站把完整人设与开场白放在登录墙内，当前只显示公开简介。</p><div class="btn-row"><button class="btn primary" data-xs-login>去站点登录</button><button class="btn secondary" data-xs-retry>重新拉取</button></div></div>`
    : '';
  $('detailBody').innerHTML = xsHint + FIELD_LABELS.map(([key, label], idx) => {
    const raw = fieldValue(c, key);
    const zh = state.detailZh[key];
    const text = state.detailShowZh && zh ? zh : raw;
    const isLong = ['description', 'first_mes', 'mes_example', 'alternate_greetings'].includes(key);
    const closed = !isLong && idx > 2 ? ' closed' : '';
    const content = !raw
      ? '<span class="placeholder-text">（空）</span>'
      : esc(text) + (state.detailShowZh && zh && zh !== raw ? `<div class="orig-line">${esc(raw)}</div>` : '');
    return `<section class="field-card${closed}" data-field="${key}">
      <button class="field-head" data-toggle="${key}"><span>${esc(label)}</span><span class="trans-status">${zh ? '已译' : ''}</span><span class="arrow">▾</span></button>
      <div class="field-content">${key === 'alternate_greetings' && raw ? `<div class="greeting-list">${text.split('\n\n').map((g) => `<div class="greeting-item">${esc(g)}</div>`).join('')}</div>` : content}</div>
    </section>`;
  }).join('');
}

async function translateDetail(force = false) {
  const c = state.detail;
  if (!c) return;
  // 翻译进行中：按钮变为「停止翻译」，再点即打断
  if (state.detailTranslating) { stopDetailTranslate(); return; }
  if (c.source === 'xstavern' && !force) { toast('像素酒馆卡片本身是中文，无需翻译'); return; }
  if (state.detailTranslated && !force) {
    state.detailShowZh = !state.detailShowZh;
    renderDetail();
    return;
  }
  const seq = ++state.detailTransSeq;
  const items = [];
  if (c.name) items.push(['name', c.name]);
  for (const [key] of FIELD_LABELS) {
    const v = fieldValue(c, key);
    if (v && v.trim()) items.push([key, v]);
  }
  if (!items.length) return;
  const abort = new AbortController();
  state.detailAbort = abort;
  state.detailTranslating = true;
  $('detailTransBtn').textContent = '停止翻译';
  const progress = $('detailProgress');
  progress.hidden = false;
  progress.innerHTML = `<span class="pulse"></span><span>正在翻译 ${items.length} 个字段…</span><button type="button" class="stop-btn">停止</button>`;
  const stopBtnDetail = progress.querySelector('.stop-btn');
  if (stopBtnDetail) stopBtnDetail.addEventListener('click', () => stopDetailTranslate());
  try {
    const data = await translateTexts(items.map((x) => x[1]), abort.signal);
    if (seq !== state.detailTransSeq) return; // 已被停止/被新一轮覆盖
    const tr = data.translations || [];
    const zh = {};
    items.forEach(([key], i) => { zh[key] = tr[i] || ''; });
    state.detailZh = zh;
    state.detailTranslated = true;
    state.detailShowZh = true;
    // 译文写入 L3 详情缓存，二次打开时译文直接可用
    cacheWrite(LS_CACHE_L3, `detail|${state.detailSource}|${c.id}`, { card: c, zh });
    progress.hidden = true;
    renderDetail();
    loadUsage();
    toast(data.offline ? '翻译接口限流，已用离线简译；可配置大模型提升质量' : '翻译完成');
  } catch (err) {
    progress.hidden = true;
    if (isAbortError(err)) {
      // 打断不报错：保留原状（已有译文/原文界面不回滚）
      toast('已停止翻译');
    } else {
      toast('翻译失败：' + err.message);
    }
  } finally {
    if (seq === state.detailTransSeq) {
      state.detailTranslating = false;
      if (state.detailAbort === abort) state.detailAbort = null;
      $('detailTransBtn').textContent = state.detailTranslated
        ? (state.detailShowZh ? '显示原文' : '显示中文')
        : '翻译全部';
    }
    // seq 不匹配（已被 stopDetailTranslate 处理）时不碰按钮与标志位
  }
}
// 停止详情翻译：abort + 递增 seq + 恢复原文界面（保留已完成部分，不回滚）
function stopDetailTranslate() {
  state.detailTransSeq++;
  try { if (state.detailAbort) state.detailAbort.abort(); } catch (_) {}
  state.detailAbort = null;
  state.detailTranslating = false;
  $('detailProgress').hidden = true;
  $('detailTransBtn').textContent = state.detailTranslated
    ? (state.detailShowZh ? '显示原文' : '显示中文')
    : '翻译全部';
  toast('已停止翻译');
}

function toggleFavorite(id, cardSnapshot) {
  if (state.favorites[id]) {
    delete state.favorites[id];
    toast('已取消收藏');
  } else {
    const snap = cardSnapshot || state.cards.find((c) => c.id === id) || state.detail || { id };
    state.favorites[id] = snap;
    addWeight(allCardTags(snap), 5);
    toast('已加入收藏');
  }
  saveFavs();
  document.querySelectorAll(`[data-fav="${CSS.escape(id)}"]`).forEach((b) => {
    const on = !!state.favorites[id];
    b.classList.toggle('on', on);
    b.textContent = on ? '★' : '☆';
  });
  if (state.detail && state.detail.id === id) $('detailFavBtn').textContent = state.favorites[id] ? '★ 已收藏' : '☆ 收藏';
  if (state.favOnly) loadCards(true);
}

/* ---------- 真正角色卡导出（SillyTavern V2） ---------- */
function buildV2Card() {
  const c = state.detail;
  if (!c) return null;
  const zh = state.detailZh;
  const useZh = state.detailShowZh;
  const t = (key) => (useZh && zh[key] ? zh[key] : (c[key] || ''));
  const greetings = Array.isArray(c.alternate_greetings) ? c.alternate_greetings : [];
  const altZh = useZh && zh.alternate_greetings ? String(zh.alternate_greetings).split(/\n{2,}/) : [];
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: t('name') || c.name || '未命名角色',
      description: t('description'),
      personality: t('personality'),
      scenario: t('scenario'),
      first_mes: t('first_mes'),
      mes_example: t('mes_example'),
      creator_notes: t('creator_notes'),
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: greetings.map((g, i) => altZh[i] || g),
      tags: allCardTags(c).map(tagZh),
      creator: (c.creator && c.creator.displayName) || '',
      character_version: '',
      extensions: {
        wyvern_zh: {
          id: c.id, source: 'https://wyvern.chat', original_name: c.name || '',
          rating: c.rating || 'none', is_adult: !!c.is_adult,
          token_count: Number(c.token_count) || 0,
          zh_fields: useZh ? Object.keys(zh) : [],
        },
      },
    },
  };
}

function safeFileName(s) {
  return String(s || 'card').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 48) || 'card';
}
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function blobToBase64(blob) {
  return blob.arrayBuffer().then((ab) => {
    const bytes = new Uint8Array(ab);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}
// 优先走服务端真实 HTTP 下载链接（分享链接内 blob: 会被判为「链接无效」），失败回退本地 blob
// WebView 可能把 <a download> 点击静默吞掉：800ms 内未观察到下载信号时，toast 给出可点击的手动下载链接
function downloadConfirmedSignal(fn) {
  // 部分外壳处理下载时会触发 blur / visibilitychange，作为「下载已开始」的启发式信号
  const events = ['blur', 'visibilitychange', 'pagehide'];
  const cleanup = () => events.forEach((e) => window.removeEventListener(e, fn));
  events.forEach((e) => window.addEventListener(e, fn, { once: false }));
  return cleanup;
}
const isMobileShell = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

async function deliverBlob(blob, filename) {
  let saved = null;
  let viaServer = false;
  try {
    const base64 = await blobToBase64(blob);
    saved = await postJson('/api/export/save', { filename, base64 });
    viaServer = true;
  } catch (_) {
    // 服务端保存失败：回退本地 blob 下载（安卓壳的 JsBootstrap 会拦截 a[download]）
    downloadBlob(blob, filename);
    return false;
  }
  const url = withShare(saved.url);
  const a = document.createElement('a');
  a.href = url;
  a.download = saved.name;
  a.dataset.yikatongDownload = '1';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 800ms 下载确认看门狗：仅移动端外壳启用（桌面 Chromium 已验证下载正常）
  if (isMobileShell()) {
    let confirmed = false;
    const onSignal = () => { confirmed = true; };
    const cleanup = downloadConfirmedSignal(onSignal);
    setTimeout(() => {
      cleanup();
      if (!confirmed) {
        toastAction('如未开始下载，点此手动下载：', `<a href="${esc(url)}" download="${esc(saved.name)}" rel="noopener">${esc(saved.name)}</a>`);
      }
    }, 800);
  }
  return viaServer;
}
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function insertCharaChunk(png, b64) {
  const enc = new TextEncoder();
  const kw = enc.encode('chara\0');
  const val = enc.encode(b64);
  const bodyLen = kw.length + val.length;
  // 按 PNG 块结构定位第一个 IDAT 之前的位置，严格符合 SillyTavern V2 解析约定
  let pos = 8;
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  while (pos + 12 <= png.length) {
    const len = dv.getUint32(pos, false);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    if (type === 'IDAT' || type === 'IEND') break;
    pos += 12 + len;
  }
  const chunkLen = 12 + bodyLen;
  const out = new Uint8Array(png.length + chunkLen);
  out.set(png.subarray(0, pos), 0);
  const view = new DataView(out.buffer);
  view.setUint32(pos, bodyLen, false);
  out.set(enc.encode('tEXt'), pos + 4);
  out.set(kw, pos + 8);
  out.set(val, pos + 8 + kw.length);
  view.setUint32(pos + 8 + bodyLen, crc32(out.subarray(pos + 4, pos + 8 + bodyLen)), false);
  out.set(png.subarray(pos), pos + chunkLen);
  return out;
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = src;
  });
}

async function exportPngCard() {
  if (!(await ensureDetailReady())) return;
  const c = state.detail, v2 = buildV2Card();
  if (!c || !v2) return;
  toast('正在生成 PNG 角色卡…');
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 512, 512);
    grad.addColorStop(0, '#1e143a'); grad.addColorStop(1, '#0c0a16');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 512, 512);
    try {
      const im = await loadImage(imgUrl(c.avatar, 640));
      const scale = Math.min(512 / im.width, 512 / im.height);
      const w = im.width * scale, h = im.height * scale;
      ctx.drawImage(im, (512 - w) / 2, (512 - h) / 2, w, h);
    } catch (_) {}
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const png = new Uint8Array(await blob.arrayBuffer());
    const withChara = insertCharaChunk(png, utf8ToBase64(JSON.stringify(v2)));
    const ok = await deliverBlob(new Blob([withChara], { type: 'image/png' }), `${safeFileName(v2.data.name)}_${String(c.id).slice(0, 8)}.png`);
    addWeight(allCardTags(c), 6);
    closeModal('export');
    toast(ok ? '已导出 PNG 角色卡，同时存入下载目录' : '已导出 PNG 角色卡（本地下载）');
  } catch (err) {
    toast('PNG 生成失败：' + err.message);
  }
}

async function exportV2Json() {
  if (!(await ensureDetailReady())) return;
  const c = state.detail, v2 = buildV2Card();
  if (!c || !v2) return;
  const ok = await deliverBlob(new Blob([JSON.stringify(v2, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${safeFileName(v2.data.name)}_${String(c.id).slice(0, 8)}.json`);
  addWeight(allCardTags(c), 6);
  closeModal('export');
  toast(ok ? '已导出 V2 JSON 角色卡，同时存入下载目录' : '已导出 V2 JSON 角色卡（本地下载）');
}

async function exportRawJson() {
  if (!(await ensureDetailReady())) return;
  const c = state.detail, v2 = buildV2Card();
  if (!c || !v2) return;
  // 仍是标准 V2 可导入角色卡，仅在 extensions 中附带原文与译文备份
  const payload = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      ...v2.data,
      extensions: {
        ...(v2.data.extensions || {}),
        wyvern_zh: {
          ...((v2.data.extensions && v2.data.extensions.wyvern_zh) || {}),
          exported_at: new Date().toISOString(),
          raw: c,
          zh: state.detailZh,
        },
      },
    },
  };
  const ok = await deliverBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${safeFileName(v2.data.name)}_${String(c.id).slice(0, 8)}_full.json`);
  addWeight(allCardTags(c), 6);
  closeModal('export');
  toast(ok ? '已导出标准 V2 完整备份卡，同时存入下载目录' : '已导出标准 V2 完整备份卡（本地下载）');
}

async function saveDetailToDir() {
  if (!(await ensureDetailReady())) return;
  const c = state.detail;
  if (!c) return;
  try {
    const res = await postJson('/api/downloads/card', {
      card: c, zh: state.detailZh, showZh: state.detailShowZh,
    });
    addWeight(allCardTags(c), 6);
    toast(`已存入 ${res.dir}/（${res.png ? 'PNG + JSON' : 'JSON'}）`);
    loadDownloads();
  } catch (err) {
    toast('保存失败：' + err.message);
  }
}

async function copyDetail() {
  if (!(await ensureDetailReady())) return;
  const c = state.detail;
  if (!c) return;
  const lines = [`${state.detailShowZh && state.detailZh.name ? state.detailZh.name : c.name} (${c.name})`];
  for (const [key, label] of FIELD_LABELS) {
    const raw = fieldValue(c, key);
    if (!raw) continue;
    lines.push(`\n【${label}】\n${state.detailShowZh && state.detailZh[key] ? state.detailZh[key] : raw}`);
  }
  try { await navigator.clipboard.writeText(lines.join('\n')); toast('已复制到剪贴板'); }
  catch (_) { toast('复制失败，请手动选择文本'); }
}

/* ---------- 用量、余额、下载管理 ---------- */
async function loadUsage() {
  try {
    const u = await api('/api/usage');
    $('usageToday').textContent = u.todayUsage.total_tokens;
    $('usageTotal').textContent = u.total.total_tokens;
    $('usageCalls').textContent = u.total.calls;
    $('footerInfo').textContent = `服务正常 · 今日翻译 ${u.todayUsage.total_tokens} tok · 离线库 ${state.offlineCount || 0} 张`;
  } catch (_) {}
}

async function queryBalance() {
  if (!llmReady()) { $('balanceResult').textContent = '请先选择大模型引擎并填写接口地址与 API Key'; return; }
  $('balanceResult').textContent = '正在查询…';
  try {
    const data = await postJson('/api/balance', { baseUrl: state.settings.llm.baseUrl, apiKey: state.settings.llm.apiKey });
    if (!data.supported) { $('balanceResult').textContent = data.message; return; }
    if (data.balances) {
      $('balanceResult').textContent = data.balances.map((b) =>
        `${b.currency}: 总额 ${b.total} / 赠送 ${b.granted || 0} / 充值 ${b.topped_up || 0}`).join('；');
    } else {
      $('balanceResult').textContent = `总额 ${data.total} / 已用 ${data.used} / 可用 ${data.available}`;
    }
  } catch (err) {
    $('balanceResult').textContent = '查询失败：' + err.message;
  }
}

function renderInterestTags() {
  const el = $('interestTags');
  if (!el) return;
  const list = topWeights(10);
  el.innerHTML = list.length
    ? list.map(([t, w]) => `<span class="interest-tag">${esc(tagZh(t))}<small>${w}</small></span>`).join('')
    : '<span class="hint">暂无记录，多浏览、收藏或导出喜欢的角色卡即可生成偏好</span>';
}

async function loadDownloads() {
  try {
    const data = await api('/api/downloads');
    state.downloadConfig = data.config;
    state.downloadRunning = !!(data.state && data.state.running);
    $('downloadFileCount').textContent = data.files.length;
    $('downloadDirLabel').textContent = data.absDir + '/';
    $('downloadDirInput').value = data.config.dir;
    $('autoDownloadSwitch').checked = data.config.auto;
    $('downloadCountInput').value = data.config.count;
    $('downloadFileList').innerHTML = data.files.length
      ? data.files.map((f) => `<div class="file-row">
          <span class="fname" title="${esc(f.name)}">${esc(f.name)}</span>
          <span class="fsize">${(f.size / 1024).toFixed(0)} KB</span>
          <a href="${esc(withShare(f.url))}" download="${esc(f.name)}">下载</a>
          <button data-delfile="${esc(f.name)}">删除</button>
        </div>`).join('')
      : '<p class="hint">目录为空。点击「下载推荐榜」或打开角色详情点「存入下载目录」。</p>';
    updateDownloadProgress(data.state);
    renderTaskArea(data);
    return data;
  } catch (err) {
    $('downloadFileList').innerHTML = `<p class="hint">读取下载目录失败：${esc(err.message)}</p>`;
    return null;
  }
}

function renderTaskListFromState() {
  api('/api/downloads').then((d) => renderTaskArea(d)).catch(() => {});
}

const TASK_STATE_TEXT = {
  queued: '排队中', downloading: '下载中', retrying: '重试中',
  done: '已完成', failed: '失败', cancelled: '已取消',
};

function renderTaskRows(items) {
  return items.map((it) => {
    const expanded = state.expandedTasks.has(it.id);
    let note = '';
    if (it.status === 'retrying') note = ` · 第 ${it.attempts + 1} 次尝试`;
    else if (it.status === 'failed') note = ` · ${esc(String(it.error || '失败').slice(0, 22))} <button class="retry-btn" data-task-retry="${esc(it.id)}" data-task-src="${esc(it.source || '')}">重试</button>`;
    else if (it.status === 'done') note = it.skipped ? ' · 已存在，跳过' : (it.error ? ` · ${esc(it.error)}` : ' · PNG+JSON');
    return `<div class="task-row is-${esc(it.status)}" data-task-row="${esc(it.id)}" role="button" tabindex="0" aria-expanded="${expanded}">
      <span class="t-state" aria-hidden="true"></span>
      <span class="t-name">${esc(it.name)}</span>
      <span class="t-note">${TASK_STATE_TEXT[it.status] || esc(it.status)}${note}</span>
    </div>${expanded ? `<div class="task-detail">来源：${esc(it.source || '')} · id：${esc(it.id)}${it.error ? `<br>错误信息：${esc(it.error)}` : ''}${it.attempts ? `<br>已尝试 ${it.attempts + 1} 次` : ''}</div>` : ''}`;
  }).join('');
}

function renderTaskArea(d) {
  if (!d) return;
  const st = d.state || {};
  const items = st.items || [];
  const bar = $('taskBar'), summary = $('taskDoneSummary'), resume = $('resumeBar');
  const running = !!st.running;
  state.downloadRunning = running;
  $('weakNetBar').hidden = !st.serial;
  if (!items.length) {
    bar.hidden = true; summary.hidden = true; resume.hidden = true;
    $('taskList').innerHTML = '';
    return;
  }
  bar.hidden = false;
  if (running) {
    const active = items.filter((i) => i.status === 'downloading' || i.status === 'retrying').length;
    $('taskSummaryText').textContent = `已完成 ${st.done || 0} · 进行中 ${active} · 失败 ${st.failed || 0}`;
    $('taskCancelBtn').hidden = false;
    $('taskRetryFailedBtn').hidden = true;
    $('taskList').innerHTML = renderTaskRows(items);
    summary.hidden = true;
    resume.hidden = true;
  } else {
    $('taskCancelBtn').hidden = true;
    const interrupted = (st.done || 0) < (st.total || 0) && st.lastRun && st.lastRun.slice(0, 10) === todayStr();
    if (interrupted) {
      // 断点恢复条：一键续传，已完成的自动跳过
      $('taskSummaryText').textContent = `上次任务${st.cancelled ? '已取消' : '中断'}`;
      $('taskRetryFailedBtn').hidden = !(st.failed > 0);
      $('taskList').innerHTML = renderTaskRows(items);
      summary.hidden = true;
      resume.hidden = false;
      $('resumeBarText').textContent = `上次任务中断于 ${st.done || 0}/${st.total || 0}`;
    } else {
      // 任务完成后任务区折叠为一行摘要，保留至下次任务开始
      const fail = st.failed || 0;
      $('taskSummaryText').textContent = '';
      $('taskRetryFailedBtn').hidden = !(fail > 0);
      summary.hidden = false;
      summary.classList.toggle('all-failed', fail > 0 && fail >= (st.total || 0));
      summary.innerHTML = `上次任务：${st.done || 0}/${st.total || 0} 成功 · ${fail} 张失败${fail ? ' <button class="task-btn" data-task-retryall>重试失败项</button>' : ''}`;
      $('taskList').innerHTML = '';
      resume.hidden = true;
    }
  }
}

function updateDownloadProgress(st) {
  const bar = $('downloadProgressBar');
  const badge = $('downloadBadge');
  if (!st || (!st.running && !st.lastRun)) { bar.hidden = true; badge.hidden = true; return; }
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  bar.hidden = !st.running;
  bar.setAttribute('aria-valuenow', String(pct));
  $('downloadProgressFill').style.width = pct + '%';
  $('downloadProgressText').textContent = st.running
    ? `正在下载推荐榜 ${st.done} / ${st.total}（${pct}%）`
    : `上次任务：${st.done} / ${st.total} 张 · ${String(st.lastRun || '').slice(0, 16).replace('T', ' ')}`;
  if (st.running) {
    badge.hidden = false;
    badge.textContent = `${st.done}/${st.total}`;
    badge.classList.add('breath');
  } else {
    badge.hidden = true;
    badge.classList.remove('breath');
  }
  if (st.running && !state.downloadPoll) {
    state.downloadPoll = setInterval(async () => {
      const d = await api('/api/downloads').catch(() => null);
      if (!d) return;
      updateDownloadProgress(d.state);
      renderTaskArea(d);
      if (!d.state.running) {
        clearInterval(state.downloadPoll);
        state.downloadPoll = null;
        loadDownloads();
        const ok = d.state.done || 0, fail = d.state.failed || 0;
        toast(`批量下载完成：${ok} 张成功${fail ? `，${fail} 张失败，可重试失败项` : ''}`);
        notifyDownloadDone(ok, fail);
      }
    }, 2500);
  }
}

async function retryTask(id, source, btn) {
  if (btn) { btn.textContent = '重试中…'; btn.disabled = true; }
  try {
    const r = await postJson('/api/downloads/retry', { id, source });
    if (r.ok) { toast('重试成功，已保存到下载目录'); loadDownloads(); }
    else toast('重试失败：' + (r.error || '上游站点不可用'));
  } catch (err) {
    toast('重试失败：' + err.message);
  }
  if (btn) { btn.textContent = '重试'; btn.disabled = false; }
}

/* ---------- 完成通知（页面后台时走系统通知） ---------- */
function maybeRequestNotifyPermission(count) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default' && count >= 10 && !localStorage.getItem('yk_notify_asked')) {
    localStorage.setItem('yk_notify_asked', '1');
    toast('将请求通知权限，用于在下载完成时通知你');
    setTimeout(() => { try { Notification.requestPermission(); } catch (_) {} }, 1200);
  }
}
function notifyDownloadDone(okCount, failCount) {
  if (!('Notification' in window) || !document.hidden || Notification.permission !== 'granted') return;
  try {
    new Notification('亿卡通', { body: `${okCount} 张角色卡下载完成${failCount ? `，${failCount} 张失败` : ''}` });
  } catch (_) {}
}

async function runAutoDownload() {
  const countInput = $('downloadCountInput');
  let count = Math.min(100, Math.max(1, Number(countInput ? countInput.value : undefined) || state.downloadConfig.count));
  const weak = connWeak();
  if (weak && count > 20) {
    // 弱网确认条：仍要下载 / 改为 20 张
    const still = confirm(`当前网络较慢，建议减少下载数量（当前 ${count} 张）。确定＝仍下载 ${count} 张，取消＝改为 20 张。`);
    if (!still) count = 20;
  }
  maybeRequestNotifyPermission(count);
  try {
    const res = await postJson('/api/downloads/run', {
      count,
      source: (($('downloadSourceSelect') || {}).value) || 'wyvern',
      serial: weak, // 弱网降并发（服务端串行模式）
    });
    if (!res.started) {
      toast(`${res.reason || '下载任务已在进行中'}，可在下载管理查看`);
      openModal('downloads');
      return;
    }
    toast(`开始下载推荐榜 ${res.count} 张角色卡到 ${res.dir}/`);
    const d = await api('/api/downloads');
    updateDownloadProgress(d.state);
    renderTaskArea(d);
  } catch (err) { toast('启动下载失败：' + err.message); }
}

async function saveDownloadConfig() {
  try {
    const cfg = await postJson('/api/downloads/config', {
      dir: $('downloadDirInput').value.trim(),
      auto: $('autoDownloadSwitch').checked,
      count: Number($('downloadCountInput').value) || 20,
    });
    state.downloadConfig = cfg.config;
    toast('下载设置已保存');
    loadDownloads();
  } catch (err) { toast('保存失败：' + err.message); }
}

/* ---------- 设置弹窗 ---------- */
function syncSettingsUI() {
  const s = state.settings || { ...DEFAULT_SETTINGS };
  const llm = s.llm || { ...DEFAULT_SETTINGS.llm };
  // 每个区块独立 try/catch：局部 DOM/数据异常不影响其余设置项与其他弹窗
  safeRun('settings.engine', () => { const engineGroup = $('engineGroup'); if (engineGroup) engineGroup.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b.dataset.engine === s.engine)); });
  safeRun('settings.theme', () => { const themeGroup = $('themeGroup'); if (themeGroup) themeGroup.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b.dataset.themeOpt === (s.theme || 'light'))); });
  safeRun('settings.llm', () => {
    if ($('llmFields')) $('llmFields').hidden = s.engine !== 'llm';
    if ($('llmBaseUrl')) $('llmBaseUrl').value = llm.baseUrl || '';
    if ($('llmModel')) $('llmModel').value = llm.model || '';
    if ($('llmApiKey')) $('llmApiKey').value = llm.apiKey || '';
  });
  safeRun('settings.switches', () => {
    if ($('autoListSwitch')) $('autoListSwitch').checked = s.autoList;
    if ($('autoDetailSwitch')) $('autoDetailSwitch').checked = s.autoDetail;
    if ($('coverSwitch')) $('coverSwitch').checked = s.showCover;
    if ($('autoCacheSwitch')) $('autoCacheSwitch').checked = s.autoCache !== false;
    if ($('cachePolicySelect')) $('cachePolicySelect').value = s.cachePolicy || 'smart';
  });
  safeRun('settings.source', updateSourceUI);
  safeRun('settings.fav', updateFavUI);
  safeRun('settings.interest', renderInterestTags);
  safeRun('settings.usage', () => { loadUsage(); });
  safeRun('settings.downloads', () => { loadDownloads(); });
}

/* ---------- 设置页「数据与缓存」统计 ---------- */
function fmtBytes(b) {
  b = Number(b) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
function clientCacheBytes() {
  let bytes = 0;
  for (const k of [LS_CACHE_L2, LS_CACHE_L3]) {
    try { bytes += (localStorage.getItem(k) || '').length * 2; } catch (_) {}
  }
  return bytes;
}
function clientCacheCounts() {
  let n = 0;
  for (const k of [LS_CACHE_L2, LS_CACHE_L3]) {
    try { n += Object.keys(JSON.parse(localStorage.getItem(k) || '{}')).length; } catch (_) {}
  }
  return n;
}
async function refreshCacheStats() {
  try {
    $('cacheStatDataVal').textContent = `${clientCacheCounts()} 条 / ${fmtBytes(clientCacheBytes())}`;
  } catch (_) {}
  try {
    const st = await api('/api/cache/stats');
    $('cacheStatImgsVal').textContent = `${st.images.files} 张 / ${fmtBytes(st.images.bytes)}`;
    $('cacheStatTransVal').textContent = `${st.translate.entries} 条`;
    // 端侧占用并入总量；超过配额 90% 时金色警示
    const quota = (navigator.storage && navigator.storage.estimate) ? await navigator.storage.estimate().catch(() => null) : null;
    const total = st.images.bytes + clientCacheBytes();
    $('cacheStatTotalVal').textContent = fmtBytes(total);
    const grid = $('cacheStatGrid');
    if (quota && quota.quota && quota.usage / quota.quota > 0.9) {
      $('cacheStatTotal').classList.add('warn');
      $('cacheStatTotalVal').textContent = `${fmtBytes(total)} · 存储空间即将用尽，建议清理`;
    } else {
      $('cacheStatTotal').classList.remove('warn');
    }
  } catch (_) {}
}
async function clearImageCaches() {
  let n = 0;
  if ('caches' in window) {
    try { n = (await caches.open(SW_IMAGE_CACHE)).keys().length; await caches.delete(SW_IMAGE_CACHE); } catch (_) {}
  }
  let mb = 0;
  try {
    const r = await api('/api/cache/clear-images', { method: 'POST' });
    mb = (r.bytes / 1024 / 1024).toFixed(1);
  } catch (_) {}
  toast(`已清理图片缓存${mb ? `（${mb} MB）` : ''}`);
  refreshCacheStats();
}
async function clearAllCaches() {
  if (!confirm('确认清理全部缓存？将清空图片缓存、角色卡数据缓存与翻译缓存；不清收藏、设置与偏好。')) return;
  if ('caches' in window) {
    try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch (_) {}
  }
  try { localStorage.removeItem(LS_CACHE_L2); localStorage.removeItem(LS_CACHE_L3); } catch (_) {}
  try { await api('/api/cache/clear', { method: 'POST' }); await api('/api/cache/clear-images', { method: 'POST' }); } catch (_) {}
  toast('已清理全部缓存（收藏与设置保留）');
  refreshCacheStats();
}

/* ---------- 酒馆入口（data-feature="tavern"，SillyTavern 已接入 /tavern/ 反代） ---------- */
async function loadFeatures() {
  try {
    const d = await api('/api/features');
    state.features = d.features || { tavern: false };
  } catch (_) { state.features = { tavern: false }; } // 接口失败默认 false，不阻塞首页
  applyFeatureUI();
}
// v19：内置酒馆聊天模块成为唯一主入口，直接整页跳转 /tavern.html（会话与设置全在本地，不依赖服务端酒馆进程）。
// 详情页入口携带当前卡 id（?card=），酒馆页自动新建/进入该角色的会话；sharecode 经 query 传递并由酒馆页持久化。
function enterTavern(fromDetail) {
  if (!state.features.tavern) { toast('酒馆功能尚未开放，敬请期待'); return; }
  const params = new URLSearchParams();
  if (SHARE_CODE) params.set('sharecode', SHARE_CODE);
  if (fromDetail && state.detail && state.detail.id) {
    params.set('card', state.detail.id);
    if (state.detailSource) params.set('source', state.detailSource);
  }
  const qs = params.toString();
  location.href = '/tavern.html' + (qs ? '?' + qs : '');
}

// 外挂完整版酒馆（保留 v18 流程）：POST /api/tavern/enter 凭分享码种 HttpOnly cookie 后整页跳转。
// 仅作为次级入口（设置弹窗「完整版酒馆」组），与内置酒馆的会话、Key 互不相通。
async function enterFullTavern() {
  if (!state.features.tavern) { toast('酒馆功能尚未开放，敬请期待'); return; }
  if (state.enteringTavern) return; // 入场请求中，防重复点击
  state.enteringTavern = true;
  const btn = $('fullTavernBtn');
  const oldText = btn ? btn.textContent : '';
  if (btn) btn.textContent = '入场中…';
  try {
    const d = await postJson('/api/tavern/enter', { sharecode: SHARE_CODE });
    window.open(d.url || '/tavern/', '_blank');
  } catch (e) {
    state.enteringTavern = false;
    if (btn) btn.textContent = oldText;
    toast(e.message === '分享码不正确' ? '分享码不正确，请通过分享链接进入' : (e.message || '进入酒馆失败，请稍后重试'));
  }
  if (state.enteringTavern) state.enteringTavern = false;
  if (btn) btn.textContent = oldText;
}
function applyFeatureUI() {
  const on = !!state.features.tavern;
  const teaser = $('tavernTeaser');
  teaser.classList.toggle('enabled', on);
  $('tavernTeaserText').textContent = on ? '酒馆聊天' : '酒馆聊天 · 敬请期待';
  teaser.setAttribute('aria-label', on ? '进入酒馆聊天' : '酒馆聊天功能，即将上线');
  const chatBtn = $('detailChatBtn');
  chatBtn.classList.toggle('enabled', on);
  chatBtn.classList.toggle('chat-soon', !on);
  chatBtn.setAttribute('aria-disabled', String(!on));
  chatBtn.title = on ? '前往内置酒馆，直接与本角色聊天' : '酒馆功能开发中，上线后可直接与本角色对话';
  chatBtn.textContent = on ? '去酒馆聊天' : '开始聊天（即将上线）';
  // 开启当天的老用户只提示一次
  if (on && !localStorage.getItem('yk_tavern_toast')) {
    localStorage.setItem('yk_tavern_toast', '1');
    toast('酒馆功能已上线，工具栏可进入');
  }
}

async function refreshOfflineStats() {
  try {
    const st = await api('/api/offline');
    state.offlineCount = st.count;
    $('settingOfflineCount').textContent = st.count;
    $('offlineNum').textContent = st.count;
    $('offlineFiles').textContent = (st.files && st.files.length) ? st.files.join('、') : 'data/ 目录暂无 .jsonl 文件';
    return st;
  } catch (_) { return { count: 0, files: [] }; }
}

/* ---------- 独立站点登录模块 ---------- */
function authBadge(site) {
  if (site.status === 'logged_in') return '<span class="auth-badge ok">已登录</span>';
  if (site.status === 'expired') return '<span class="auth-badge warn">登录已过期</span>';
  if (site.status === 'unknown') return '<span class="auth-badge warn">待校验</span>';
  return '<span class="auth-badge off">未登录</span>';
}

function renderAuthSites() {
  const wrap = $('authSiteList');
  if (!wrap) return;
  const logged = state.authSites.filter((s) => s.loggedIn).length;
  $('authCount').textContent = logged;
  $('authCount').hidden = !logged;
  if (!state.authSites.length) {
    wrap.innerHTML = '<p class="hint">暂无可登录站点</p>';
    return;
  }
  wrap.innerHTML = state.authSites.map((s) => {
    const methods = s.methods && s.methods.length ? s.methods : ['cookie'];
    const method = state.authMethod[s.id] || (methods.includes('password') ? 'password' : 'cookie');
    const inp = state.authInput[s.id] || {};
    let body = '';
    if (s.loggedIn) {
      body = `
        <div class="auth-meta">
          <span>方式：${esc(s.method === 'password' ? '账号密码' : 'Cookie 导入')}</span>
          ${s.username ? `<span>账号：${esc(s.username)}</span>` : ''}
          ${s.loginAt ? `<span>登录：${esc(s.loginAt.slice(0, 16).replace('T', ' '))}</span>` : ''}
        </div>
        ${s.error ? `<p class="auth-error">${esc(s.error)}</p>` : ''}
        <div class="btn-row">
          <button class="btn secondary" data-auth-action="verify" data-site="${esc(s.id)}">校验登录态</button>
          ${s.id === 'xstavern' ? `<button class="btn secondary" data-auth-action="balance" data-site="${esc(s.id)}">查询站点余额</button>` : ''}
          <button class="btn danger" data-auth-action="logout" data-site="${esc(s.id)}">退出登录</button>
        </div>
        <p class="auth-balance" id="authBalance_${esc(s.id)}" hidden></p>`;
    } else {
      const tabs = methods.length > 1
        ? `<div class="segmented auth-tabs">${methods.map((m) => `<button class="seg ${m === method ? 'active' : ''}" data-auth-method="${m}" data-site="${esc(s.id)}">${m === 'password' ? '账号密码' : 'Cookie 导入'}</button>`).join('')}</div>`
        : '';
      let form = '';
      if (method === 'password') {
        form = `
          <label class="field"><span>账号</span><input type="text" data-auth-field="username" data-site="${esc(s.id)}" value="${esc(inp.username || '')}" placeholder="用户名" autocomplete="off"></label>
          <label class="field"><span>密码</span><input type="password" data-auth-field="password" data-site="${esc(s.id)}" placeholder="密码" autocomplete="off"></label>`;
      } else {
        form = `
          ${s.id === 'custom' ? `<label class="field"><span>站点 HTTPS 地址</span><input type="url" data-auth-field="baseUrl" data-site="${esc(s.id)}" value="${esc(inp.baseUrl || s.baseUrl || '')}" placeholder="https://example.com" autocomplete="off"></label>` : ''}
          <label class="field"><span>Cookie（从浏览器开发者工具复制）</span><textarea class="auth-cookie" data-auth-field="cookie" data-site="${esc(s.id)}" placeholder="粘贴 Cookie 字符串" rows="3" autocomplete="off"></textarea></label>`;
      }
      body = `${tabs}${form}
        <div class="btn-row"><button class="btn primary" data-auth-action="login" data-site="${esc(s.id)}" data-method="${method}">登录并保存凭据</button></div>`;
    }
    return `<div class="auth-card" style="--site-accent:${esc(s.accent || '#a78bfa')}">
      <div class="auth-card-head"><div><strong>${esc(s.name)}</strong><p class="hint">${esc(s.desc)}</p></div>${authBadge(s)}</div>
      ${body}
      ${s.note ? `<p class="auth-note">${esc(s.note)}</p>` : ''}
    </div>`;
  }).join('');
}

async function loadAuthSites() {
  try {
    const d = await api('/api/auth/sites');
    state.authSites = d.sites || [];
    renderAuthSites();
  } catch (err) {
    toast('读取站点登录状态失败：' + err.message);
  }
}

async function authAction(action, siteId, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '处理中…'; }
  try {
    if (action === 'login') {
      const card = btn.closest('.auth-card');
      const method = btn.dataset.method;
      const payload = { site: siteId, method };
      card.querySelectorAll('[data-auth-field]').forEach((el) => {
        const k = el.dataset.authField;
        payload[k] = el.value.trim();
        if (k !== 'password' && k !== 'cookie') {
          state.authInput[siteId] = { ...(state.authInput[siteId] || {}), [k]: payload[k] };
        }
      });
      await postJson('/api/auth/login', payload);
      toast('登录成功，凭据已保存到服务端');
    } else if (action === 'verify') {
      await postJson('/api/auth/verify', { site: siteId });
      toast('登录态已校验');
    } else if (action === 'logout') {
      if (!confirm('确定退出此站点登录并删除服务端保存的凭据？')) return;
      await postJson('/api/auth/logout', { site: siteId });
      toast('已退出登录');
    } else if (action === 'balance') {
      const d = await postJson('/api/auth/balance', { site: siteId });
      const el = $('authBalance_' + siteId);
      if (el) {
        el.hidden = false;
        const b = d.balance || {};
        el.textContent = JSON.stringify(b).slice(0, 300);
      }
    }
    await loadAuthSites();
  } catch (err) {
    toast(err.message);
    await loadAuthSites();
  }
}

function bindAuthEvents() {
  $('authBtn').addEventListener('click', () => openModal('auth'));
  $('settingsAuthBtn').addEventListener('click', () => { closeModal('settings'); openModal('auth'); });
  const cacheResetBtn = $('cacheResetBtn');
  if (cacheResetBtn) cacheResetBtn.addEventListener('click', () => { if (confirm('清理缓存并刷新？将注销 Service Worker、清空全部浏览器缓存（收藏与设置保留）。')) hardResetCaches(); });
  $('authRefreshBtn').addEventListener('click', () => loadAuthSites());
  $('authSiteList').addEventListener('click', (e) => {
    const m = e.target.closest('[data-auth-method]');
    if (m) { state.authMethod[m.dataset.site] = m.dataset.authMethod; renderAuthSites(); return; }
    const b = e.target.closest('[data-auth-action]');
    if (b) authAction(b.dataset.authAction, b.dataset.site, b);
  });
  $('authSiteList').addEventListener('input', (e) => {
    const el = e.target.closest('[data-auth-field]');
    if (!el || el.dataset.authField === 'password' || el.dataset.authField === 'cookie') return;
    const id = el.dataset.site;
    state.authInput[id] = { ...(state.authInput[id] || {}), [el.dataset.authField]: el.value };
  });
}

// 安全执行：任何一步失败都不阻断后续流程（老缓存 HTML/JS 版本错配、安卓壳注入 DOM 异常等场景）
function safeRun(label, fn) {
  try {
    return fn();
  } catch (err) {
    try { console.warn(`[yikatong] ${label} 失败（已跳过，不影响主流程）:`, err && err.message); } catch (_) {}
  }
}

let modalFailCount = 0;
function openModal(name) {
  try {
    safeRun('syncSettingsUI', syncSettingsUI);
    safeRun('refreshOfflineStats', () => { refreshOfflineStats(); });
    const ov = $(name + 'Overlay');
    if (ov) ov.hidden = false; // 必须无条件执行：任何前置失败都不能阻止弹窗打开
    else return;
    modalFailCount = 0;
    if (name === 'downloads') safeRun('loadDownloads', () => { loadDownloads(); });
    if (name === 'auth') safeRun('loadAuthSites', () => { loadAuthSites(); });
    if (name === 'settings') safeRun('refreshCacheStats', () => { refreshCacheStats(); });
    // initial focus：焦点落到弹窗标题（读屏与键盘可达）
    setTimeout(() => {
      const overlayForFocus = $(name + 'Overlay');
      const h = overlayForFocus ? overlayForFocus.querySelector('.modal-head h2') : null;
      if (h) { try { h.setAttribute('tabindex', '-1'); h.focus(); } catch (_) {} }
    }, 60);
  } catch (err) {
    // 最外层兜底：连续 2 次失败基本可判定为旧缓存/版本错配，给出自救入口
    modalFailCount++;
    try { console.warn('[yikatong] openModal 失败:', err && err.message); } catch (_) {}
    if (modalFailCount >= 2) offerCacheReset();
  }
}

/* ---------- 缓存自救：注销 SW + 清空所有 Cache + 强制刷新 ---------- */
async function hardResetCaches() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => []);
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
    }
    try { sessionStorage.removeItem('yk_ver_reload'); } catch (_) {}
    try { localStorage.removeItem('yk_ver_reload'); } catch (_) {}
  } catch (_) {}
  location.reload();
}
function offerCacheReset() {
  if ($('toast').dataset.resetOffered === '1') return; // 只提示一次
  $('toast').dataset.resetOffered = '1';
  toastAction('页面多次异常，可能是旧缓存导致：', '<button type="button" id="toastResetBtn">清理缓存并刷新</button>', 15000);
  const toastResetBtn = $('toastResetBtn');
  if (toastResetBtn) toastResetBtn.addEventListener('click', () => hardResetCaches());
}
function closeModal(name) {
  const ov = $(name + 'Overlay');
  if (ov) ov.hidden = true;
}

// 焦点困留：Tab 在弹窗内循环
function trapFocus(e, overlay) {
  if (e.key !== 'Tab' || overlay.hidden) return;
  const list = [...overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1];
  if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  for (const name of ['export', 'auth', 'settings', 'downloads', 'offline']) {
    const ov = $(name + 'Overlay');
    if (ov && !ov.hidden) { trapFocus(e, ov); return; }
  }
  const d = $('detailOverlay');
  if (d && !d.hidden) trapFocus(e, d);
});

function doRefresh() {
  const btn = $('refreshBtn');
  btn.classList.add('spinning');
  Promise.all([reloadCurrentView(true), loadDaily(state.dailyOffset), loadUsage(), loadDownloads()])
    .finally(() => setTimeout(() => btn.classList.remove('spinning'), 400));
  toast('已刷新');
}

function bindEvents() {
  let searchTimer;
  $('searchInput').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    $('searchClear').hidden = !v;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.q = v; if (v) addWeight(state.tags, 0); reloadCurrentView(true); }, 360);
  });
  $('searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(searchTimer); state.q = e.target.value.trim(); reloadCurrentView(true); e.target.blur(); }
  });
  $('searchClear').addEventListener('click', () => {
    $('searchInput').value = ''; $('searchClear').hidden = true; state.q = ''; reloadCurrentView(true);
  });
  $('brandBtn').addEventListener('click', (e) => {
    e.preventDefault();
    state.q = ''; state.tags = []; state.favOnly = false;
    $('searchInput').value = ''; $('searchClear').hidden = true;
    reloadCurrentView(true);
  });
  $('refreshBtn').addEventListener('click', doRefresh);

  // 移动端下拉刷新
  let touchY = null;
  $('mainScroll').addEventListener('touchstart', (e) => { if (window.scrollY <= 2) touchY = e.touches[0].clientY; }, { passive: true });
  $('mainScroll').addEventListener('touchend', (e) => {
    if (touchY === null) return;
    const diff = e.changedTouches[0].clientY - touchY;
    touchY = null;
    if (diff > 80 && window.scrollY <= 2) doRefresh();
  }, { passive: true });

  $('sortGroup').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    state.sort = b.dataset.sort;
    $('sortGroup').querySelectorAll('.seg').forEach((x) => x.classList.toggle('active', x === b));
    reloadCurrentView(true);
  });
  $('tagRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    const t = b.dataset.tag;
    state.tags = state.tags.includes(t) ? state.tags.filter((x) => x !== t) : [...state.tags, t];
    if (state.tags.includes(t)) addWeight([t], 3);
    loadCards(true);
  });
  $('activeFilters').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rmtag]');
    if (rm) { state.tags = state.tags.filter((x) => x !== rm.dataset.rmtag); loadCards(true); return; }
    if (e.target.id === 'clearFiltersBtn') {
      state.q = ''; state.tags = []; state.favOnly = false;
      $('searchInput').value = ''; $('searchClear').hidden = true;
      loadCards(true);
    }
  });
  $('translateToggle').addEventListener('click', () => {
    state.settings.autoList = !state.settings.autoList;
    saveSettings(); updateSourceUI();
    toast(state.settings.autoList ? '已开启列表自动翻译' : '已关闭列表自动翻译');
  });
  $('sourceBtn').addEventListener('click', () => {
    state.source = state.source === 'offline' ? 'auto' : 'offline';
    updateSourceUI();
    if (state.source === 'offline' && state.activeSource === 'all') setActiveSite('wyvern');
    loadCards(true);
    toast(state.source === 'offline' ? '已切换到离线库' : '已切换到在线数据');
  });
  $('favTabBtn').addEventListener('click', () => {
    state.favOnly = !state.favOnly;
    updateFavUI();
    if (state.favOnly && state.activeSource === 'all') setActiveSite('wyvern');
    loadCards(true);
  });
  $('siteRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-source]');
    if (b) setActiveSite(b.dataset.source);
  });
  $('siteSections').addEventListener('click', (e) => {
    const more = e.target.closest('[data-more-site]');
    if (more) { loadMoreSection(more.dataset.moreSite); return; }
    const open = e.target.closest('[data-open-site]');
    if (open) { setActiveSite(open.dataset.openSite); return; }
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.stopPropagation(); toggleFavorite(fav.dataset.fav); return; }
    const card = e.target.closest('.card');
    if (card && !card.classList.contains('skeleton')) openDetail(card.dataset.id, card.dataset.source);
  });

  $('dailyMoreBtn').addEventListener('click', () => loadDaily(state.dailyOffset + 1));
  $('dailyRow').addEventListener('click', (e) => {
    const item = e.target.closest('.daily-item');
    if (item) openDetail(item.dataset.id, 'wyvern');
  });

  $('downloadsBtn').addEventListener('click', () => openModal('downloads'));
  $('offlineBtn').addEventListener('click', () => openModal('offline'));
  $('settingsBtn').addEventListener('click', () => openModal('settings'));
  bindAuthEvents();
  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });

  $('cardGrid').addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.stopPropagation(); toggleFavorite(fav.dataset.fav); return; }
    const card = e.target.closest('.card');
    if (card && !card.classList.contains('skeleton')) openDetail(card.dataset.id, card.dataset.source);
  });
  $('loadMoreBtn').addEventListener('click', () => {
    if (state.loading) return;
    state.page++;
    loadCards(false);
  });
  $('emptyAction').addEventListener('click', () => {
    state.q = ''; state.tags = []; state.favOnly = false;
    $('searchInput').value = ''; $('searchClear').hidden = true;
    loadCards(true);
  });

  $('detailBackdrop').addEventListener('click', closeDetail);
  $('detailClose').addEventListener('click', closeDetail);
  $('detailTransBtn').addEventListener('click', () => translateDetail());
  $('detailFavBtn').addEventListener('click', () => state.detail && toggleFavorite(state.detail.id, state.detail));
  $('detailExportBtn').addEventListener('click', async () => {
    if (await ensureDetailReady()) openModal('export');
  });
  $('detailSaveBtn').addEventListener('click', saveDetailToDir);
  $('detailCopyBtn').addEventListener('click', copyDetail);
  $('detailBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-toggle]');
    if (b) b.closest('.field-card').classList.toggle('closed');
    if (e.target.closest('[data-xs-login]')) { closeDetail(); openModal('auth'); }
    if (e.target.closest('[data-xs-retry]')) {
      e.target.closest('[data-xs-retry]').disabled = true;
      tryLoadXsFull(state.detail && state.detail.id).then((ok) => toast(ok ? '已获取完整角色卡' : '未获取到完整卡，请先在「站点登录」登录像素酒馆'));
    }
  });
  $('exportPngBtn').addEventListener('click', exportPngCard);
  $('exportV2JsonBtn').addEventListener('click', exportV2Json);
  $('exportRawJsonBtn').addEventListener('click', exportRawJson);

  $('engineGroup').addEventListener('click', (e) => {
    const b = e.target.closest('[data-engine]');
    if (!b) return;
    state.settings.engine = b.dataset.engine;
    saveSettings(); syncSettingsUI();
  });
  [['llmBaseUrl', 'baseUrl'], ['llmModel', 'model'], ['llmApiKey', 'apiKey']].forEach(([id, key]) => {
    $(id).addEventListener('input', (e) => { state.settings.llm[key] = e.target.value.trim(); saveSettings(); });
  });
  $('queryBalanceBtn').addEventListener('click', queryBalance);
  $('resetWeightsBtn').addEventListener('click', () => {
    state.weights = {}; saveWeights(); loadDaily(0); toast('标签偏好已重置');
  });
  $('saveDownloadConfigBtn').addEventListener('click', saveDownloadConfig);
  $('runDownloadBtn').addEventListener('click', runAutoDownload);
  $('autoDownloadSwitch').addEventListener('change', (e) => {
    $('downloadDirInput').value = state.downloadConfig.dir;
    $('downloadCountInput').value = state.downloadConfig.count;
    saveDownloadConfig();
  });
  $('autoListSwitch').addEventListener('change', (e) => {
    state.settings.autoList = e.target.checked; saveSettings(); updateSourceUI();
    if (e.target.checked && state.cards.length) translateListCards(state.cards);
  });
  $('autoDetailSwitch').addEventListener('change', (e) => { state.settings.autoDetail = e.target.checked; saveSettings(); });
  $('coverSwitch').addEventListener('change', (e) => { state.settings.showCover = e.target.checked; saveSettings(); renderCards(); });
  $('clearTranslateBtn').addEventListener('click', async () => {
    await api('/api/cache/clear', { method: 'POST' });
    toast('翻译缓存已清空');
  });
  $('clearFavBtn').addEventListener('click', () => {
    if (!confirm('确定清空全部收藏？')) return;
    state.favorites = {}; saveFavs(); renderCards(); toast('收藏已清空');
  });

  $('dlRunBtn').addEventListener('click', runAutoDownload);
  $('dlRefreshBtn').addEventListener('click', () => loadDownloads());
  $('dlClearBtn').addEventListener('click', async () => {
    if (state.downloadRunning) { toast('有下载任务进行中，请先等待完成或在任务区取消'); return; }
    const d = await api('/api/downloads');
    if (!d.files.length) { toast('目录已为空'); return; }
    if (!confirm(`确定删除下载目录中的 ${d.files.length} 个文件？`)) return;
    await Promise.all(d.files.map((f) => api(`/api/downloads/file/${encodeURIComponent(f.name)}`, { method: 'DELETE' })));
    await loadDownloads();
    toast('下载目录已清空');
  });

  /* ---------- 批量任务区 ---------- */
  $('taskList').addEventListener('click', (e) => {
    const retry = e.target.closest('[data-task-retry]');
    if (retry) {
      e.stopPropagation();
      retryTask(retry.dataset.taskRetry, retry.dataset.taskSrc, retry);
      return;
    }
    const row = e.target.closest('[data-task-row]');
    if (row) {
      const id = row.dataset.taskRow;
      if (state.expandedTasks.has(id)) state.expandedTasks.delete(id);
      else state.expandedTasks.add(id);
      row.setAttribute('aria-expanded', state.expandedTasks.has(id) ? 'true' : 'false');
      api('/api/downloads').then(renderTaskArea).catch(() => {});
    }
  });
  $('taskCancelBtn').addEventListener('click', async () => {
    if (!confirm('确定取消剩余下载任务？已完成的文件会保留。')) return;
    await postJson('/api/downloads/cancel', {});
    loadDownloads();
    toast('已请求取消任务');
  });
  $('taskRetryFailedBtn').addEventListener('click', () => { toast('正在重试失败项（已完成的自动跳过）'); runAutoDownload(); });
  $('resumeBtn').addEventListener('click', () => { toast('继续下载剩余任务，已完成的自动跳过'); runAutoDownload(); });
  $('taskDoneSummary').addEventListener('click', (e) => {
    if (e.target.closest('[data-task-retryall]')) { toast('正在重试失败项'); runAutoDownload(); }
  });
  $('downloadCountInput').addEventListener('input', (e) => {
    // 数量非法时即时钳制为 1–100，不弹错误
    const v = Math.min(100, Math.max(1, Number(e.target.value) || 1));
    if (String(v) !== e.target.value) e.target.value = v;
  });

  /* ---------- 外观 / 缓存设置 ---------- */
  $('themeGroup').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-opt]');
    if (!b) return;
    setTheme(b.dataset.themeOpt);
    syncSettingsUI();
  });
  $('autoCacheSwitch').addEventListener('change', (e) => {
    if (!e.target.checked && !confirm('关闭后每次打开都会重新拉取数据，弱网下较慢。确定关闭自动缓存？')) {
      e.target.checked = true;
      return;
    }
    state.settings.autoCache = e.target.checked;
    saveSettings();
    toast(e.target.checked ? '已开启自动缓存' : '已关闭自动缓存');
  });
  $('cachePolicySelect').addEventListener('change', (e) => {
    state.settings.cachePolicy = e.target.value;
    saveSettings();
  });
  $('clearImagesBtn').addEventListener('click', async () => {
    if ('caches' in window) {
      try {
        const keys = await caches.keys();
        const n = (await caches.open(SW_IMAGE_CACHE)).keys().length;
        if (n && !confirm(`确认清理图片缓存（含 ${n} 张缓存图片）？清理后浏览时会重新下载。`)) return;
      } catch (_) {}
    }
    clearImageCaches();
  });
  $('clearAllCacheBtn').addEventListener('click', clearAllCaches);

  /* ---------- 酒馆入口：v19 内置酒馆为主入口（整页跳转 /tavern.html），完整版走 enterFullTavern ---------- */
  $('tavernTeaser').addEventListener('click', () => enterTavern(false));
  $('detailChatBtn').addEventListener('click', () => enterTavern(true));
  const fullTavernBtn = $('fullTavernBtn');
  if (fullTavernBtn) fullTavernBtn.addEventListener('click', enterFullTavern);
  $('downloadFileList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-delfile]');
    if (!btn) return;
    await api(`/api/downloads/file/${encodeURIComponent(btn.dataset.delfile)}`, { method: 'DELETE' });
    loadDownloads();
    toast('已删除文件');
  });

  $('useOnlineBtn').addEventListener('click', () => { state.source = 'auto'; closeModal('offline'); updateSourceUI(); loadCards(true); });
  $('useOfflineBtn').addEventListener('click', () => { state.source = 'offline'; closeModal('offline'); updateSourceUI(); loadCards(true); });
  $('refreshOfflineBtn').addEventListener('click', async () => { await refreshOfflineStats(); toast('已重新扫描离线库'); });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('exportOverlay').hidden) closeModal('export');
    else if (!$('detailOverlay').hidden) closeDetail();
    else if (!$('authOverlay').hidden) closeModal('auth');
    else if (!$('settingsOverlay').hidden) closeModal('settings');
    else if (!$('downloadsOverlay').hidden) closeModal('downloads');
    else if (!$('offlineOverlay').hidden) closeModal('offline');
  });
}

async function init() {
  if (checkScriptVersion()) return; // 版本错配：已触发一次强制刷新，本轮不再初始化
  loadLocal();
  applyTheme();
  setOfflineBar();
  syncSettingsUI();
  bindEvents();
  loadFeatures();
  // 注册 Service Worker（图像 cache-first / JSON network-first / offline.html 兜底）
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
  await Promise.all([loadSources(), loadTags(), loadDaily(0), loadAuthSites()]);
  await loadSections();
  translateDaily();
  loadUsage();
  await refreshOfflineStats();
  const dl = await loadDownloads();
  if (dl && dl.config && dl.config.auto) {
    const last = (dl.state && dl.state.lastRun) ? dl.state.lastRun.slice(0, 10) : '';
    if (last !== todayStr() && !(dl.state && dl.state.running)) {
      postJson('/api/downloads/run', { count: dl.config.count })
        .then(() => { const p = $('downloadProgress'); if (p) p.textContent = '已启动每日推荐榜自动下载'; loadDownloads(); })
        .catch(() => {});
    }
  }
  // yk-bridge 看门狗：主初始化全部完成，通知插件脚本已成功启动（app.js 侧唯一新增的桥接约定）
  try { if (typeof window.__ykAppReady === 'function') window.__ykAppReady(); } catch (_) {}
}

init();
