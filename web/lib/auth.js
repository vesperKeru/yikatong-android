'use strict';
// 独立登录模块：为「需要登录的外部站点」提供会话管理，与免登录三站完全隔离
// 凭据仅保存在服务端 data/auth-sessions.json（0600），绝不回传浏览器
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { fetchWithTimeout, log } = require('./http');

const SESSION_FILE = path.join(cfg.DATA, 'auth-sessions.json');
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

// 站点适配器注册表：新增需要登录的站点只需在此追加一项
const SITES = [
  {
    id: 'xstavern',
    name: '像素酒馆',
    desc: '国内中文原创角色卡集市 · 中国香港节点 · 下载完整卡需登录且余额 ≥ $1',
    baseUrl: 'https://chat.xstavern.com',
    accent: '#fbbf24',
    methods: ['password', 'cookie'],
    login: { url: '/api/auth.php?action=login', method: 'POST' },
    verify: { url: '/api/session', method: 'GET' },
    logout: { url: '/api/session/logout', method: 'POST' },
    balance: { url: '/api/auth.php?action=balance', method: 'POST' },
    allowPaths: ['/api/marketplace.php', '/api/session', '/api/auth.php'],
    note: '登录后可通过站点代理访问需登录的详情与下载接口；Cookie 仅保存于服务端。',
  },
  {
    id: 'custom',
    name: '自定义站点',
    desc: '通过浏览器 Cookie 接入其它需要登录的卡站（仅允许公网 HTTPS 域名）',
    baseUrl: '',
    accent: '#60a5fa',
    methods: ['cookie'],
    allowPaths: [],
    note: '填写站点 HTTPS 地址与 Cookie；本模块不会把 Cookie 返回给浏览器。',
  },
];
const SITE_MAP = new Map(SITES.map((s) => [s.id, s]));

function getSite(id) {
  return SITE_MAP.get(String(id || '').toLowerCase()) || null;
}

function loadSessions() {
  try {
    const obj = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    if (!obj || typeof obj !== 'object') return {};
    const now = Date.now();
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v.cookie === 'string' && v.cookie && (!v.updatedAt || now - v.updatedAt < SESSION_TTL_MS)) out[k] = v;
    }
    return out;
  } catch (_) {
    return {};
  }
}

function saveSessions(map) {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(map, null, 2), { mode: 0o600 });
}

function cookiesFromResponse(res) {
  let list = [];
  if (typeof res.headers.getSetCookie === 'function') list = res.headers.getSetCookie();
  else if (typeof res.headers.raw === 'function') list = res.headers.raw()['set-cookie'] || [];
  return list
    .map((s) => String(s).split(';')[0].trim())
    .filter((s) => /^[^=\s;]+=[^;]*$/.test(s))
    .join('; ');
}

function normalizeCookie(raw) {
  return String(raw || '')
    .replace(/\r?\n/g, '; ')
    .replace(/^\s*Cookie\s*:\s*/i, '')
    .trim();
}

function safeHttpsBase(url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  // 禁止内网/本机地址，避免 SSRF
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^\[?::1\]?$/.test(host) || /^0\./.test(host)) return null;
  if (u.port && u.port !== '443') return null;
  return `${u.origin}`;
}

function safeSitePath(site, pathAndQuery) {
  const raw = String(pathAndQuery || '');
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('..')) return null;
  let u;
  try { u = new URL(raw, 'https://placeholder.invalid'); } catch (_) { return null; }
  if (u.origin !== 'https://placeholder.invalid') return null;
  const p = u.pathname;
  if (!p.startsWith('/api/')) return null;
  if (site.allowPaths && site.allowPaths.length && !site.allowPaths.includes(p)) return null;
  return `${p}${u.search}`;
}

async function request(site, relPath, { method = 'GET', cookie = '', body = undefined, timeout = 12000 } = {}) {
  const base = site.id === 'custom' ? (loadSessions().custom?.baseUrl || '') : site.baseUrl;
  const safeBase = safeHttpsBase(base);
  if (!safeBase) throw new Error('站点地址未配置或不可用');
  const url = safeBase + (relPath.startsWith('/') ? relPath : `/${relPath}`);
  const headers = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
  };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetchWithTimeout(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  }, timeout);
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf, cookie: cookiesFromResponse(res) };
}

async function parseJson(buf) {
  try { return JSON.parse(buf.toString('utf8')); } catch (_) { return null; }
}

function publicState(site, sess) {
  const active = !!(sess && sess.cookie);
  return {
    id: site.id,
    name: site.name,
    desc: site.desc,
    accent: site.accent,
    methods: site.methods,
    note: site.note,
    baseUrl: site.id === 'custom' ? (sess?.baseUrl || '') : site.baseUrl,
    loggedIn: active,
    status: active ? (sess.status || 'logged_in') : 'logged_out',
    username: sess?.username || '',
    method: sess?.method || '',
    loginAt: sess?.loginAt || '',
    verifiedAt: sess?.verifiedAt || '',
    error: active ? (sess.error || '') : '',
  };
}

function listSites() {
  const sessions = loadSessions();
  return SITES.map((s) => publicState(s, sessions[s.id]));
}

async function login(siteId, payload = {}) {
  const site = getSite(siteId);
  if (!site) throw new Error('未知的登录站点');
  const method = payload.method === 'cookie' || site.methods.length === 1 ? 'cookie' : 'password';
  if (!site.methods.includes(method)) throw new Error('该站点不支持此登录方式');

  let cookie = '';
  let username = '';
  let baseUrl = site.baseUrl;

  if (method === 'cookie') {
    cookie = normalizeCookie(payload.cookie);
    if (cookie.length < 8) throw new Error('请粘贴有效的 Cookie');
    if (site.id === 'custom') {
      baseUrl = safeHttpsBase(payload.baseUrl);
      if (!baseUrl) throw new Error('请填写有效的公网 HTTPS 站点地址');
    }
  } else {
    username = String(payload.username || '').trim();
    const password = String(payload.password || '');
    if (!username || !password) throw new Error('请填写账号和密码');
    const r = await request(site, site.login.url, {
      method: site.login.method || 'POST',
      body: { username, password },
      timeout: 15000,
    });
    const json = await parseJson(r.buf);
    if (r.res.status >= 400 || json?.success === false) {
      throw new Error(json?.error || json?.message || `登录失败（HTTP ${r.res.status}）`);
    }
    cookie = r.cookie;
    if (!cookie) throw new Error('站点未返回登录 Cookie，请改用「Cookie 导入」方式');
  }

  const sessions = loadSessions();
  sessions[site.id] = {
    cookie,
    method,
    username,
    baseUrl,
    loginAt: new Date().toISOString(),
    updatedAt: Date.now(),
    status: 'logged_in',
  };
  saveSessions(sessions);
  const state = publicState(site, sessions[site.id]);
  // 后台验证一次，刷新真实状态
  verify(site.id).catch(() => {});
  return state;
}

async function verify(siteId) {
  const site = getSite(siteId);
  if (!site) throw new Error('未知的登录站点');
  const sessions = loadSessions();
  const sess = sessions[site.id];
  if (!sess || !sess.cookie) return publicState(site, null);
  if (!site.verify) {
    sess.status = 'logged_in';
    sess.verifiedAt = new Date().toISOString();
    sess.updatedAt = Date.now();
    delete sess.error;
    sessions[site.id] = sess;
    saveSessions(sessions);
    return publicState(site, sess);
  }
  try {
    const r = await request(site, site.verify.url, { method: site.verify.method || 'GET', cookie: sess.cookie, timeout: 10000 });
    const json = await parseJson(r.buf);
    const ok = r.res.ok && json && (json.success === true || json.logged_in === true || json.user);
    if (ok) {
      sess.status = 'logged_in';
      sess.username = sess.username || json?.user?.username || json?.username || '';
      sess.verifiedAt = new Date().toISOString();
      sess.updatedAt = Date.now();
      delete sess.error;
    } else {
      sess.status = 'expired';
      sess.error = '登录态已失效，请重新登录';
    }
  } catch (err) {
    sess.status = 'unknown';
    sess.error = `校验失败：${err.message}`;
  }
  sessions[site.id] = sess;
  saveSessions(sessions);
  return publicState(site, sess);
}

async function logout(siteId) {
  const site = getSite(siteId);
  if (!site) throw new Error('未知的登录站点');
  const sessions = loadSessions();
  const sess = sessions[site.id];
  if (sess && sess.cookie && site.logout) {
    try {
      await request(site, site.logout.url, { method: site.logout.method || 'POST', cookie: sess.cookie, body: {}, timeout: 4000 });
    } catch (_) {}
  }
  delete sessions[site.id];
  saveSessions(sessions);
  return publicState(site, null);
}

async function balance(siteId) {
  const site = getSite(siteId);
  if (!site || !site.balance) throw new Error('该站点不支持余额查询');
  const sess = loadSessions()[site.id];
  if (!sess || !sess.cookie) throw new Error('请先登录该站点');
  const r = await request(site, site.balance.url, { method: site.balance.method || 'POST', cookie: sess.cookie, body: {}, timeout: 10000 });
  const json = await parseJson(r.buf);
  if (json?.success === false) throw new Error(json.error || '余额查询失败');
  return json || { error: '余额返回格式异常' };
}

// 已登录站点的受控代理：只允许白名单 API 路径，用于后续接入需登录卡站的详情/下载
async function proxy(siteId, relPath, { method = 'GET', body = undefined } = {}) {
  const site = getSite(siteId);
  if (!site) throw new Error('未知的登录站点');
  const safePath = safeSitePath(site, relPath);
  if (!safePath) throw new Error('不允许的代理路径');
  const sess = loadSessions()[site.id];
  if (!sess || !sess.cookie) {
    const err = new Error('该站点尚未登录');
    err.status = 401;
    throw err;
  }
  const m = String(method || 'GET').toUpperCase();
  if (!['GET', 'POST'].includes(m)) throw new Error('不支持的请求方法');
  let jsonBody;
  if (body !== undefined && body !== null) {
    if (typeof body === 'string') {
      try { jsonBody = JSON.parse(body); } catch (_) { throw new Error('代理请求体需为 JSON'); }
    } else if (typeof body === 'object') jsonBody = body;
    else throw new Error('代理请求体需为 JSON');
  }
  const r = await request(site, safePath, {
    method: m,
    cookie: sess.cookie,
    body: jsonBody,
    timeout: 20000,
  });
  if (r.res.status === 401 || (await isSessionExpired(r.buf))) {
    sess.status = 'expired';
    sess.error = '登录态已失效，请重新登录';
    const sessions = loadSessions();
    sessions[site.id] = sess;
    saveSessions(sessions);
    const err = new Error('站点登录态已失效，请重新登录');
    err.status = 401;
    throw err;
  }
  return {
    status: r.res.status,
    contentType: r.res.headers.get('content-type') || 'application/octet-stream',
    buffer: r.buf,
  };
}

async function isSessionExpired(buf) {
  const j = await parseJson(buf);
  return j && (j.error === 'session_required' || j.error === '请先登录');
}

module.exports = { SITES, listSites, login, verify, logout, balance, proxy, getSite };
