'use strict';
// 多站点角色卡数据源适配器：统一列表 / 详情 / 图片 / 原站下载直链
const wyvern = require('./wyvern');
const { getJson, fetchWithTimeout, log } = require('./http');

const SOURCES = [
  { id: 'wyvern', name: 'WyvernChat', desc: '无注册门槛 · 中文标签最全 · 约 4000 张', accent: '#a78bfa' },
  { id: 'taverncard', name: 'TavernCard', desc: '标准 V2 卡库 · 响应最快 · 6600+ 张', accent: '#38bdf8' },
  { id: 'risu', name: 'RisuRealm', desc: 'RisuAI 官方卡库 · V3 PNG 直下', accent: '#34d399' },
  { id: 'xstavern', name: '像素酒馆', desc: '国内中文原创卡 · 免登录浏览 · 完整卡下载需登录', accent: '#fbbf24' },
];
const SOURCE_MAP = new Map(SOURCES.map((s) => [s.id, s]));

function validSource(id) {
  return SOURCE_MAP.has(String(id || '').toLowerCase()) ? String(id).toLowerCase() : 'wyvern';
}

function snippetOf(text, max = 220) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function tagsOf(arr) {
  return [...new Set((Array.isArray(arr) ? arr : []).map((x) => (typeof x === 'string' ? x : x?.name || x?.tag || '')).filter(Boolean))];
}

/* ---------- WyvernChat（沿用已验证的白名单与适配器） ---------- */
async function wyvernList(params) {
  const r = await wyvern.fetchCards(params);
  return {
    results: r.results.map((c) => ({ ...c, source: 'wyvern', source_url: `https://wyvern.chat/character/${c.id}` })),
    total: r.total, page: r.page, hasMore: r.hasMore,
  };
}
async function wyvernDetail(id) {
  const c = await wyvern.fetchCard(id);
  return { ...c, source: 'wyvern', source_url: `https://wyvern.chat/character/${id}`, original_download_url: '' };
}

/* ---------- TavernCard（REST JSON，详情自带标准 V2 character_data） ---------- */
const TC_API = 'https://www.taverncard.com/api/cards';
function tcSlim(raw) {
  const id = String(raw.id || '');
  return {
    id, source: 'taverncard',
    name: raw.name || '',
    tagline: raw.tagline || '',
    snippet: snippetOf(raw.description || raw.tagline || ''),
    avatar: raw.image_url || '',
    backgroundURL: '',
    tags: tagsOf(raw.tags || raw.topics),
    community_tags: [],
    rating: raw.is_nsfw ? 'nsfw' : 'none',
    likes: Number(raw.likes) || 0,
    token_count: Number(raw.token_count) || 0,
    created_at: raw.created_at || '',
    creator: { displayName: raw.username || '' },
    is_adult: Boolean(raw.is_nsfw),
    source_url: `https://www.taverncard.com/card/${raw.slug || id}`,
    original_download_url: `${TC_API}/${encodeURIComponent(id)}/download`,
  };
}
async function tcList({ page = 1, limit = 24, q = '', sort = 'created_at' } = {}) {
  const url = new URL(TC_API);
  url.searchParams.set('page', String(Math.max(1, Number(page) || 1)));
  url.searchParams.set('limit', String(Math.min(48, Math.max(1, Number(limit) || 24))));
  if (q) url.searchParams.set('q', String(q).slice(0, 120));
  if (sort === 'popular') url.searchParams.set('sort', 'popular');
  const data = await getJson(url.toString());
  const results = (Array.isArray(data.cards) ? data.cards : []).map(tcSlim);
  return {
    results, total: Number(data.total) || results.length,
    page: Number(data.page) || Number(page) || 1,
    hasMore: Boolean(data.hasMore),
  };
}
async function tcDetail(id) {
  const data = await getJson(`${TC_API}/${encodeURIComponent(id)}`);
  const raw = data.card || data;
  let v2 = raw.character_data;
  if (typeof v2 === 'string') { try { v2 = JSON.parse(v2); } catch (_) { v2 = null; } }
  const d = v2 && v2.data ? v2.data : {};
  const base = tcSlim(raw);
  return {
    ...base,
    description: d.description || raw.description || '',
    personality: d.personality || '',
    scenario: d.scenario || '',
    first_mes: d.first_mes || '',
    mes_example: d.mes_example || '',
    creator_notes: d.creator_notes || '',
    character_note: '',
    visual_description: '',
    alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings : [],
    tags: tagsOf(d.tags?.length ? d.tags : (raw.tags || raw.topics)),
    avatar: raw.public_image_url || raw.image_url || base.avatar,
    creator: { displayName: raw.username || '' },
    raw_v2: v2?.spec ? v2 : null,
  };
}

/* ---------- RisuRealm（SvelteKit __data.json，devalue 编码） ---------- */
const RISU_API = 'https://realm.risuai.net';
function devalueResolve(arr, val, depth = 0) {
  if (depth > 12 || val == null) return val;
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < arr.length) {
    return devalueResolve(arr, arr[val], depth + 1);
  }
  if (Array.isArray(val)) return val.map((x) => devalueResolve(arr, x, depth + 1));
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = devalueResolve(arr, v, depth + 1);
    return out;
  }
  return val;
}
async function risuData(pathAndQuery = '/__data.json') {
  const url = `${RISU_API}${pathAndQuery}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', Accept: 'application/json' },
  }, 14000);
  if (!res.ok) throw new Error(`RisuRealm HTTP ${res.status}`);
  const doc = await res.json();
  const node = doc?.nodes?.[1];
  if (!node || !Array.isArray(node.data)) throw new Error('RisuRealm 数据结构异常');
  return node.data;
}
function risuCard(arr, idx) {
  const c = devalueResolve(arr, arr[idx]);
  if (!c || typeof c !== 'object' || !c.id) return null;
  return {
    id: String(c.id),
    name: c.name || '',
    description: String(c.desc || ''),
    tagline: snippetOf(c.desc || '', 220),
    snippet: snippetOf(c.desc || '', 220),
    avatar: c.img ? `https://sv.risuai.xyz/resource/${c.img}` : '',
    backgroundURL: '',
    tags: tagsOf(c.tags),
    community_tags: [],
    rating: 'none',
    likes: 0,
    token_count: Number(c.download) > 1000 ? Number(c.download) : 0,
    created_at: c.date ? String(new Date(Number(c.date)).toISOString()) : '',
    creator: { displayName: c.authorname || c.creator || '' },
    is_adult: false,
    source: 'risu',
    source_url: `${RISU_API}/character/${c.id}`,
    original_download_url: `${RISU_API}/api/v1/download/png-v3/${c.id}`,
  };
}
async function risuList({ page = 1, limit = 24, q = '' } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const params = new URLSearchParams();
  if (p > 1) params.set('page', String(p));
  if (q) params.set('search', String(q).slice(0, 120));
  const arr = await risuData(`/__data.json${params.toString() ? `?${params.toString()}` : ''}`);
  const indexes = Array.isArray(arr[1]) ? arr[1] : [];
  const max = Math.min(48, Math.max(1, Number(limit) || 24));
  const all = indexes.map((i) => risuCard(arr, i)).filter(Boolean);
  const results = all.slice(0, max);
  return {
    results,
    total: Math.max(all.length * p, results.length * p),
    page: p,
    hasMore: all.length >= 20,
  };
}
async function risuDetail(id) {
  const arr = await risuData(`/character/${encodeURIComponent(id)}/__data.json`);
  // 详情页 nodes[1].data[0] 是根映射，[1] 是 card 映射
  const root = devalueResolve(arr, arr[0]);
  const c = root?.card || {};
  const d = c.desc || '';
  return {
    id: String(c.id || id),
    source: 'risu',
    name: c.name || '',
    description: d,
    tagline: snippetOf(d, 220),
    snippet: snippetOf(d, 220),
    personality: '', scenario: '', first_mes: '', mes_example: '',
    creator_notes: '', character_note: '', visual_description: '',
    alternate_greetings: [],
    tags: tagsOf(c.tags),
    community_tags: [],
    avatar: c.img ? `https://sv.risuai.xyz/resource/${c.img}` : '',
    backgroundURL: '',
    creator: { displayName: c.authorname || '' },
    rating: 'none', likes: 0, token_count: 0,
    created_at: c.date ? String(new Date(Number(c.date)).toISOString()) : '',
    is_adult: false,
    source_url: `${RISU_API}/character/${id}`,
    original_download_url: `${RISU_API}/api/v1/download/png-v3/${id}`,
  };
}

/* ---------- 像素酒馆（国内中文原创卡集市；列表/简介免登录，完整卡需登录走 auth 代理） ---------- */
const XS_API = 'https://chat.xstavern.com/api/marketplace.php';
function xsSlim(raw) {
  return {
    id: String(raw.slug || ''),
    source: 'xstavern',
    name: raw.name || '',
    tagline: snippetOf(raw.summary || raw.description || '', 220),
    snippet: snippetOf(raw.description || raw.summary || '', 220),
    avatar: '',
    backgroundURL: '',
    tags: tagsOf(raw.tags),
    community_tags: [],
    rating: raw.nsfw ? 'nsfw' : 'none',
    likes: Number(raw.download_count) || 0,
    token_count: 0,
    created_at: raw.created_at ? `${String(raw.created_at).replace(' ', 'T')}Z` : '',
    creator: { displayName: raw.author || '' },
    is_adult: Boolean(raw.nsfw),
    source_url: 'https://chat.xstavern.com/market',
    original_download_url: '',
    series: raw.series || '',
    avg_rating: Number(raw.avg_rating) || 0,
    needs_login: true,
  };
}
async function xsList({ page = 1, q = '', sort = 'created_at' } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const params = new URLSearchParams({ action: 'list', page: String(p), origin: 'original' });
  if (sort === 'popular') params.set('sort', 'popular');
  if (q) params.set('search', String(q).slice(0, 80));
  const data = await getJson(`${XS_API}?${params}`);
  const results = (Array.isArray(data.cards) ? data.cards : []).map(xsSlim);
  const total = Number(data.total) || results.length;
  const totalPages = Number(data.total_pages) || 1;
  return { results, total, page: Number(data.page) || p, hasMore: (Number(data.page) || p) < totalPages };
}
async function xsDetail(id) {
  const data = await getJson(`${XS_API}?action=detail&slug=${encodeURIComponent(id)}`);
  const raw = data.card || {};
  const desc = String(raw.description || raw.summary || '');
  return {
    ...xsSlim(raw),
    description: desc,
    personality: '', scenario: '', first_mes: '', mes_example: '',
    creator_notes: '', character_note: '', visual_description: '',
    alternate_greetings: [],
    tags: tagsOf(raw.tags),
    creator: { displayName: raw.author || '' },
    rating_count: Number(raw.rating_count) || 0,
    download_count: Number(raw.download_count) || 0,
    resource_counts: raw.resource_counts || null,
    // 完整人设与开场白被站点登录墙保护，需先在「站点登录」登录后经 auth 代理拉取
    xs_needs_full: true,
  };
}

const LISTERS = { wyvern: wyvernList, taverncard: tcList, risu: risuList, xstavern: xsList };
const DETAILERS = { wyvern: wyvernDetail, taverncard: tcDetail, risu: risuDetail, xstavern: xsDetail };

async function listCards(source, params = {}) {
  const s = validSource(source);
  try {
    return await LISTERS[s](params);
  } catch (err) {
    log(`${s} list failed:`, err.message);
    throw err;
  }
}
async function fetchDetail(source, id) {
  const s = validSource(source);
  return DETAILERS[s](id);
}

module.exports = { SOURCES, validSource, listCards, fetchDetail };
