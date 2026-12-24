'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const cfg = require('./lib/config');
const wyvern = require('./lib/wyvern');
const tagsZh = require('./lib/tags-zh');
const translate = require('./lib/translate');
const images = require('./lib/images');
const offline = require('./lib/offline');
const recommend = require('./lib/recommend');
const usage = require('./lib/usage');
const downloads = require('./lib/downloads');
const sources = require('./lib/sources');
const auth = require('./lib/auth');
const features = require('./lib/features');
const { log } = require('./lib/http');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.apk': 'application/vnd.android.package-archive',
};

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/* ---------- SillyTavern 反向代理（/tavern/* → 127.0.0.1:8788/*） ----------
 * v18：线上网关会剥掉 query 参数，sharecode 的 query 通道不可依赖。
 * 入场改为 POST /api/tavern/enter 校验分享码后种 HttpOnly cookie（yk_tavern_share）；
 * 代理侧 tavernShareCode() 改为 cookie 优先、query 兜底（本地直连调试用）。
 * 转发时剥掉 sharecode；流式管道转发不缓冲；未启动时优雅返回「酒馆未启动」页。 */
const TAVERN_PREFIX = '/tavern';
const TAVERN_COOKIE = 'yk_tavern_share';

function tavernShareCode(req, url) {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${TAVERN_COOKIE}=([^;]+)`));
  if (m) return decodeURIComponent(m[1]);
  const q = url && url.searchParams.get('sharecode'); // query 兜底：本地直连调试
  return q || null;
}

function tavernUnavailable(res, pathname) {
  if (res.headersSent) { try { res.end(); } catch (_) {} return; }
  if (pathname.startsWith(`${TAVERN_PREFIX}/api/`)) {
    return sendJson(res, 503, { error: '酒馆未启动', detail: 'SillyTavern 进程未运行或正在启动，请稍后重试' });
  }
  const body = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>酒馆未启动</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F5FB;color:#221D38;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.c{text-align:center;background:#fff;border-radius:22px;padding:36px 30px;box-shadow:0 8px 24px rgba(58,42,111,.14);max-width:340px}
h1{font-size:18px;margin:0 0 8px}p{color:#6E6884;font-size:13px;margin:0 0 18px}button{width:100%;height:40px;border:0;border-radius:12px;background:#6C3EF5;color:#fff;font-size:14px;font-weight:600;cursor:pointer}</style></head>
<body><main class="c"><h1>酒馆未启动</h1><p>聊天服务（SillyTavern）正在启动或未运行。<br>点击按钮重试连接。</p>
<button onclick="location.reload()">重试连接</button></main></body></html>`;
  res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function proxyTavern(req, res, url) {
  const code = tavernShareCode(req, url);
  if (!code) {
    return sendJson(res, 403, { error: '需要分享码才能访问酒馆', detail: '请先通过 POST /api/tavern/enter 凭分享码入场' });
  }
  const sub = url.pathname.slice(TAVERN_PREFIX.length) || '/';
  const search = new URLSearchParams(url.search);
  search.delete('sharecode'); // 转发时剥掉 sharecode
  const qs = search.toString();
  const headers = { ...req.headers, host: `${cfg.TAVERN_HOST}:${cfg.TAVERN_PORT}` };
  const upstream = http.request({
    hostname: cfg.TAVERN_HOST,
    port: cfg.TAVERN_PORT,
    path: sub + (qs ? `?${qs}` : ''),
    method: req.method,
    headers,
  }, (ur) => {
    const out = { ...ur.headers };
    res.writeHead(ur.statusCode || 502, out); // MIME/响应头透传，不缓冲（v18：种 cookie 由 /api/tavern/enter 专职负责）
    ur.pipe(res); // 流式转发，支持 ST 流式输出
  });
  upstream.on('error', () => tavernUnavailable(res, url.pathname));
  req.pipe(upstream);
}

// WebSocket 升级代理（SillyTavern 用 WS 做流式输出）
function proxyTavernUpgrade(req, socket, head) {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); } catch (_) { socket.destroy(); return; }
  if (!url.pathname.startsWith(TAVERN_PREFIX)) { socket.destroy(); return; }
  const code = tavernShareCode(req, url);
  if (!code) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
    return;
  }
  const sub = url.pathname.slice(TAVERN_PREFIX.length) || '/';
  const search = new URLSearchParams(url.search);
  search.delete('sharecode');
  const qs = search.toString();
  const upstream = http.request({
    hostname: cfg.TAVERN_HOST,
    port: cfg.TAVERN_PORT,
    path: sub + (qs ? `?${qs}` : ''),
    method: req.method,
    headers: { ...req.headers, host: `${cfg.TAVERN_HOST}:${cfg.TAVERN_PORT}` },
  });
  upstream.on('upgrade', (ur, upSocket, upHead) => {
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (const [k, v] of Object.entries(ur.headers)) lines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (upHead && upHead.length) socket.write(upHead);
    upSocket.pipe(socket);
    socket.pipe(upSocket);
    const kill = () => { try { socket.destroy(); } catch (_) {} try { upSocket.destroy(); } catch (_) {} };
    socket.on('error', kill);
    upSocket.on('error', kill);
  });
  upstream.on('response', (ur) => { // 上游拒绝升级
    socket.write(`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage || ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  });
  upstream.on('error', () => { try { socket.destroy(); } catch (_) {} });
  upstream.end(head);
}

// 探测本机 SillyTavern 是否可达
function probeTavern(timeoutMs = 1500) {
  return new Promise((resolve) => {
    try {
      const req = http.get({ host: cfg.TAVERN_HOST, port: cfg.TAVERN_PORT, path: '/', timeout: timeoutMs }, (r) => {
        r.resume();
        resolve(r.statusCode !== undefined);
      });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.on('error', () => resolve(false));
    } catch (_) { resolve(false); }
  });
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (_) {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

/* ---------- 内置酒馆聊天代理：转发到 OpenAI 兼容 /chat/completions（SSE 流式透传） ----------
 * 零依赖风格：用 Node 18+ 全局 fetch；请求体限 512KB；连接+首字节 120s 超时（AbortController）。
 * 上游错误统一返回结构化 JSON { error, upstream_status?, message }；流式期间逐块 pipe 不缓冲。 */
const TAVERN_CHAT_BODY_LIMIT = 512 * 1024;
const TAVERN_CHAT_TIMEOUT = 120000;

function tavernChatTryEnd(res) {
  try { if (!res.writableEnded) res.end(); } catch (_) {}
}

async function handleTavernChat(req, res) {
  let body;
  try {
    body = await readBody(req, TAVERN_CHAT_BODY_LIMIT);
  } catch (e) {
    return sendJson(res, 400, { error: 'bad_request', message: e.message || '请求体错误' });
  }
  const baseUrl = String((body && body.baseUrl) || '').trim().replace(/\/+$/, '');
  const apiKey = String((body && body.apiKey) || '');
  const model = String((body && body.model) || '').trim();
  const messages = Array.isArray(body && body.messages) ? body.messages : null;
  if (!/^https?:\/\//i.test(baseUrl)) {
    return sendJson(res, 400, { error: 'invalid_base_url', message: '接口地址需以 http(s):// 开头' });
  }
  if (!model) return sendJson(res, 400, { error: 'invalid_model', message: '缺少模型名称' });
  if (!messages || !messages.length || !messages.every((m) => m && typeof m.content === 'string' && m.role)) {
    return sendJson(res, 400, { error: 'invalid_messages', message: '对话内容格式错误' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, TAVERN_CHAT_TIMEOUT);
  let clientGone = false;
  req.on('close', () => { clientGone = true; try { controller.abort(); } catch (_) {} });

  let upstream;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.7,
        max_tokens: Number(body.maxTokens) || 1024,
        stream: body.stream !== false,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (clientGone) return tavernChatTryEnd(res);
    const msg = err && err.name === 'AbortError'
      ? '上游请求超时（120 秒无响应）'
      : `无法访问上游接口：${err.message}`;
    return sendJson(res, 502, { error: 'upstream_unreachable', message: msg });
  }
  clearTimeout(timer);

  if (!upstream.ok) {
    let detail = '';
    try { detail = (await upstream.text()).slice(0, 2000); } catch (_) {}
    let parsed = null;
    try { parsed = JSON.parse(detail); } catch (_) {}
    const msg = (parsed && ((parsed.error && parsed.error.message) || parsed.message)) || detail || `上游返回 ${upstream.status}`;
    return sendJson(res, upstream.status, { error: 'upstream_error', upstream_status: upstream.status, message: msg });
  }

  if (body.stream === false) {
    let data;
    try { data = await upstream.json(); } catch (_) {
      return sendJson(res, 502, { error: 'upstream_error', message: '上游响应解析失败' });
    }
    return sendJson(res, 200, data);
  }

  // 流式透传：SSE 逐块 pipe，不缓冲
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  try {
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || clientGone) break;
      res.write(Buffer.from(value));
    }
  } catch (_) {}
  tavernChatTryEnd(res);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.resolve(cfg.PUBLIC, `.${rel}`);
  if (!full.startsWith(cfg.PUBLIC + path.sep) && full !== path.join(cfg.PUBLIC, 'index.html')) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: 'Not Found' });
    const ext = path.extname(full).toLowerCase();
    const isShell = ['.html', '.js', '.css', '.webmanifest'].includes(ext);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': isShell ? 'no-cache' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  });
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';

  if (p === '/api/health' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      app: 'yikatong-web',
      version: '1.0.0',
      upstream: cfg.WYVERN_API,
      offline: offline.stats(),
      translateCache: translate.cacheStats(),
      imageCache: images.imageCacheStats(),
    });
  }

  if (p === '/api/sources' && method === 'GET') {
    return sendJson(res, 200, { sources: sources.SOURCES, offlineCount: offline.stats().count, features: features.getFeatures() });
  }

  /* ---------- 功能开关与酒馆预留（上线时翻转 features 即可，前端零改动） ---------- */
  if (p === '/api/features' && method === 'GET') {
    return sendJson(res, 200, { features: features.getFeatures() });
  }
  if (p === '/api/tavern/status' && method === 'GET') {
    // 真实探测本机 SillyTavern（tavern/config.yaml 端口）健康状况
    const up = await probeTavern();
    const f = features.getFeatures();
    return sendJson(res, 200, up && f.tavern
      ? { ok: true, enabled: true, url: '/tavern/', message: '酒馆已开放' }
      : { ok: true, enabled: false, url: '', message: f.tavern ? '酒馆服务未启动，稍后再试' : '酒馆功能尚未开放，敬请期待' });
  }
  if (p === '/api/tavern/enter' && method === 'POST') {
    // v18 酒馆入场：分享码只经 body 提交（线上网关会剥 query），校验通过后种 HttpOnly cookie
    try {
      const body = await readBody(req);
      const code = String((body && body.sharecode) || '').trim();
      if (!code || code !== cfg.SHARECODE) {
        return sendJson(res, 403, { ok: false, error: '分享码不正确' });
      }
      res.setHeader('Set-Cookie', `${TAVERN_COOKIE}=${encodeURIComponent(cfg.SHARECODE)}; Path=${TAVERN_PREFIX}; HttpOnly; SameSite=Lax; Max-Age=86400`);
      return sendJson(res, 200, { ok: true, url: '/tavern/', message: '已入场，正在进入酒馆' });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message || '请求体错误' });
    }
  }
  /* ---------- 内置酒馆聊天代理（OpenAI 兼容转发，SSE 流式透传） ---------- */
  if (p === '/api/tavern-chat/completions' && method === 'POST') {
    return await handleTavernChat(req, res);
  }

  if (p.startsWith('/api/tavern/')) {
    // 其余酒馆业务路由统一 stub：未开放一律 503，接口形状保持稳定
    return sendJson(res, 503, { error: '酒馆功能尚未开放，敬请期待', feature: 'tavern', path: p });
  }

  /* ---------- 缓存统计与清理（设置页「数据与缓存」） ---------- */
  if (p === '/api/cache/stats' && method === 'GET') {
    return sendJson(res, 200, {
      images: images.diskCacheStats(),
      translate: translate.cacheStats(),
      offline: offline.stats().count,
    });
  }
  if (p === '/api/cache/clear-images' && method === 'POST') {
    const r = images.clearDisk();
    return sendJson(res, 200, { ok: true, ...r });
  }

  /* ---------- 独立登录模块（仅用于需要登录的外部站点） ---------- */
  if (p === '/api/auth/sites' && method === 'GET') {
    return sendJson(res, 200, { sites: auth.listSites() });
  }
  if (p === '/api/auth/login' && method === 'POST') {
    try {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, site: await auth.login(body.site, body) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    try {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, site: await auth.logout(body.site) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/auth/verify' && method === 'POST') {
    try {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, site: await auth.verify(body.site) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/auth/balance' && method === 'POST') {
    try {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, balance: await auth.balance(body.site) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/auth/proxy' && (method === 'GET' || method === 'POST')) {
    try {
      const site = url.searchParams.get('site') || '';
      const rel = url.searchParams.get('path') || '';
      let body;
      if (method === 'POST') {
        const raw = await readBody(req);
        body = raw && Object.keys(raw).length ? raw : undefined;
      }
      const r = await auth.proxy(site, rel, { method, body });
      res.writeHead(r.status, {
        'Content-Type': r.contentType,
        'Content-Length': r.buffer.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(r.buffer);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message });
    }
  }

  if (p === '/api/cards' && method === 'GET') {
    const q = url.searchParams;
    const params = {
      q: q.get('q') || '',
      tags: q.get('tags') || '',
      sort: q.get('sort') || 'created_at',
      order: q.get('order') || 'desc',
      page: q.get('page') || 1,
      limit: q.get('limit') || 24,
    };
    const source = q.get('source') || 'auto';
    if (source === 'offline') return sendJson(res, 200, offline.search(params));
    const site = ['wyvern', 'taverncard', 'risu', 'xstavern'].includes(source) ? source : null;
    try {
      return sendJson(res, 200, site ? await sources.listCards(site, params) : await wyvern.fetchCards(params));
    } catch (err) {
      log('/api/cards live failed:', err.message);
      if (!site && offline.stats().count > 0) {
        const data = offline.search(params);
        data.fallback = err.message;
        return sendJson(res, 200, data);
      }
      return sendJson(res, 502, { error: '上游接口不可用', detail: err.message, offlineCount: offline.stats().count });
    }
  }

  if (p.startsWith('/api/card/') && method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/card/'.length));
    const source = url.searchParams.get('source') || 'auto';
    if (source === 'offline') {
      const c = offline.getCard(id);
      return c ? sendJson(res, 200, c) : sendJson(res, 404, { error: '离线库中未找到该角色卡' });
    }
    const site = ['wyvern', 'taverncard', 'risu', 'xstavern'].includes(source) ? source : 'wyvern';
    try {
      return sendJson(res, 200, site === 'wyvern' && source === 'auto'
        ? await wyvern.fetchCard(id)
        : await sources.fetchDetail(site, id));
    } catch (err) {
      log('/api/card live failed:', err.message);
      const c = source === 'auto' ? offline.getCard(id) : null;
      if (c) return sendJson(res, 200, { ...c, fallback: true });
      return sendJson(res, 502, { error: '无法获取角色详情', detail: err.message });
    }
  }

  if (p === '/api/tags' && method === 'GET') {
    try {
      const tags = await wyvern.fetchTags();
      const labels = {};
      const top = tags.slice(0, 40).map((t) => ({
        tag: t.tag,
        count: t.count,
        zh: tagsZh.tagZh(t.tag),
      }));
      for (const t of tags) {
        if (t && t.tag) labels[t.tag] = tagsZh.tagZh(t.tag);
      }
      return sendJson(res, 200, { tags, top, labels, total: tags.length });
    } catch (err) {
      return sendJson(res, 502, { error: '标签接口不可用', detail: err.message });
    }
  }

  if (p === '/api/translate' && method === 'POST') {
    const body = await readBody(req);
    const texts = Array.isArray(body.texts) ? body.texts.slice(0, 60) : [];
    const engine = body.engine === 'llm' && body.llm ? 'llm' : 'free';
    const llm = body.llm || null;
    if (engine === 'llm' && (!llm.baseUrl || !llm.apiKey)) {
      return sendJson(res, 400, { error: '大模型引擎需要填写接口地址与 API Key' });
    }
    try {
      const data = await translate.translateMany(texts, { engine, llm });
      usage.record({ engine, usage: data.usage, chars: data.chars });
      return sendJson(res, 200, data);
    } catch (err) {
      log('/api/translate failed:', err.message);
      return sendJson(res, 502, { error: '翻译失败', detail: err.message });
    }
  }

  if (p === '/api/image' && method === 'GET') {
    const u = url.searchParams.get('u') || '';
    if (!images.allowedImageUrl(u)) return sendJson(res, 400, { error: '不允许的图片来源' });
    try {
      const buf = await images.getImage(u, url.searchParams.get('w'));
      res.writeHead(200, {
        'Content-Type': images.sniffImage(buf) || 'image/jpeg',
        'Content-Length': buf.length,
        'Cache-Control': 'public, max-age=604800',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(buf);
    } catch (err) {
      log('/api/image failed:', err.message);
      return sendJson(res, 502, { error: '图片获取失败' });
    }
  }

  if (p === '/api/offline' && method === 'GET') {
    offline.invalidate();
    return sendJson(res, 200, offline.stats());
  }

  if (p === '/api/cache/clear' && method === 'POST') {
    translate.clearCache();
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/recommend' && method === 'GET') {
    let weights = {};
    try { weights = JSON.parse(url.searchParams.get('weights') || '{}'); } catch (_) {}
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const count = Math.min(24, Math.max(1, Number(url.searchParams.get('count')) || 12));
    try {
      return sendJson(res, 200, await recommend.daily({ weights, offset, count, source: url.searchParams.get('source') || 'wyvern' }));
    } catch (err) {
      return sendJson(res, 502, { error: '推荐获取失败', detail: err.message });
    }
  }

  if (p === '/api/usage' && method === 'GET') {
    return sendJson(res, 200, usage.stats());
  }

  if (p === '/api/balance' && method === 'POST') {
    try {
      const body = await readBody(req);
      const data = await usage.queryBalance({ baseUrl: body.baseUrl, apiKey: body.apiKey });
      return sendJson(res, 200, data);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (p === '/api/downloads' && method === 'GET') {
    return sendJson(res, 200, downloads.list());
  }

  if (p === '/api/downloads/config' && method === 'POST') {
    try {
      return sendJson(res, 200, { ok: true, config: downloads.setConfig(await readBody(req)) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (p === '/api/downloads/run' && method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    try {
      return sendJson(res, 200, await downloads.runAutoDownload({ count: body.count, force: body.force, source: body.source, serial: body.serial }));
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (p === '/api/downloads/cancel' && method === 'POST') {
    const ok = downloads.cancel();
    return sendJson(res, 200, ok
      ? { ok: true, message: '已请求取消，剩余任务将在当前项结束后终止' }
      : { ok: false, message: '当前没有进行中的下载任务' });
  }

  if (p === '/api/downloads/retry' && method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    if (!body.id) return sendJson(res, 400, { error: '缺少角色卡 id' });
    const r = await downloads.retryItem(String(body.id), body.source || 'wyvern');
    return sendJson(res, 200, r.ok ? { ok: true, ...r } : { ok: false, error: r.error });
  }

  // 前端生成角色卡后落盘到下载目录，返回真实 HTTP 下载链接（避免 blob: 链接被内置浏览器拦截）
  if (p === '/api/export/save' && method === 'POST') {
    try {
      const body = await readBody(req, 8 * 1024 * 1024);
      const b64 = String(body.base64 || '');
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(b64)) throw new Error('文件内容格式错误');
      const buf = Buffer.from(b64, 'base64');
      const saved = downloads.saveBytes(body.filename, buf);
      return sendJson(res, 200, { ok: true, ...saved });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (p === '/api/downloads/card' && method === 'POST') {
    try {
      const body = await readBody(req);
      const card = body.card || (await sources.fetchDetail(body.source || 'wyvern', body.id));
      const saved = await downloads.saveCard(card, body.zh || {}, { showZh: body.showZh !== false });
      return sendJson(res, 200, { ok: true, ...saved, dir: downloads.getConfig().dir });
    } catch (err) {
      return sendJson(res, 500, { error: '保存角色卡失败', detail: err.message });
    }
  }

  if (p.startsWith('/api/downloads/file/') && method === 'GET') {
    const name = decodeURIComponent(p.slice('/api/downloads/file/'.length));
    try {
      const fp = downloads.filePath(name);
      if (!fs.existsSync(fp)) return sendJson(res, 404, { error: '文件不存在' });
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, {
        'Content-Type': ext === '.png' ? 'image/png' : 'application/json; charset=utf-8',
        'Content-Length': fs.statSync(fp).size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      });
      return fs.createReadStream(fp).pipe(res);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (p.startsWith('/api/downloads/file/') && method === 'DELETE') {
    const name = decodeURIComponent(p.slice('/api/downloads/file/'.length));
    try {
      downloads.removeFile(name);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  return sendJson(res, 404, { error: 'API Not Found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    // /tavern 与 /tavern/*：SillyTavern 反代（根路径即 UI），未启动时优雅兜底
    if (url.pathname === TAVERN_PREFIX || url.pathname.startsWith(TAVERN_PREFIX + '/')) {
      return proxyTavern(req, res, url);
    }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    log('request error:', err.message);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误', detail: err.message });
    else res.end();
  }
});

// WebSocket 升级请求：仅 /tavern/* 代理到 SillyTavern，其余销毁
server.on('upgrade', proxyTavernUpgrade);

process.on('SIGTERM', () => { translate.saveCache(); server.close(() => process.exit(0)); });
process.on('SIGINT', () => { translate.saveCache(); server.close(() => process.exit(0)); });

server.listen(cfg.PORT, cfg.HOST, () => {
  console.log(`wyvern-zh 网页版已启动: http://127.0.0.1:${cfg.PORT}/`);
  console.log(`上游: ${cfg.WYVERN_API}  离线库: ${offline.stats().count} 张`);
});
