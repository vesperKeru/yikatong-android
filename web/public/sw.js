'use strict';
// 修改前端资源后须同步更新 CACHE_NAME、index.html / tavern.html 的 ?v= 与下方 SHELL 列表。
// v20：新增规范化桥接层 yk-bridge.js 预缓存；app.js/tavern.js 语法降级 ES2018（老 WebView 可解析）。
// v19：内置酒馆聊天模块上线（tavern.html/tavern.js/tavern.css 预缓存）；修复 tavern.html 导航误写 index.html 缓存键。
const CACHE_NAME = 'yikatong-web-v20';
const IMAGE_CACHE = 'yikatong-img-v18'; // 独立图像缓存，便于设置页单独清理
const SHELL = [
  '/', '/index.html', '/styles.css?v=19', '/yk-bridge.js?v=20', '/app.js?v=20',
  '/tavern.html', '/tavern.css?v=19', '/tavern.js?v=20',
  '/manifest.webmanifest', '/icon-192.png', '/icon-512.png',
  '/offline.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== IMAGE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 图像缓存条目上限（超出按最旧淘汰，对用户透明）
const IMAGE_CACHE_MAX_ENTRIES = 800;

async function pruneImageCache() {
  const cache = await caches.open(IMAGE_CACHE);
  const keys = await cache.keys();
  if (keys.length <= IMAGE_CACHE_MAX_ENTRIES) return;
  // Cache API 不暴露时间戳：按 key 顺序视为最旧在前（先缓存的先入列）
  for (const key of keys.slice(0, keys.length - IMAGE_CACHE_MAX_ENTRIES)) {
    await cache.delete(key);
  }
}

// /api/image：cache-first + 写回（图像不变原则）；失败返回占位图
async function imageCacheFirst(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res.ok) {
      await cache.put(request, res.clone());
      pruneImageCache();
    }
    return res;
  } catch (err) {
    // 占位图：surface-3 底 + 角色名首字风格的灰紫 SVG
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#EBE8F4"/><circle cx="80" cy="62" r="26" fill="#C9C2DE"/><path d="M36 132c8-24 24-36 44-36s36 12 44 36" fill="#C9C2DE"/></svg>';
    return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' } });
  }
}

// /api/cards、/api/card/*、/api/recommend 等 JSON：network-first + 写回缓存
async function jsonNetworkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) {
      // 离线回退：附 cached 标记响应头，供前端渲染离线态
      return new Response(await hit.clone().arrayBuffer(), {
        status: hit.status,
        headers: { ...hit.headers, 'x-yikatong-cached': '1' },
      });
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  // 酒馆（SillyTavern 反代页）：直接放行走 network，绝不缓存
  if (url.pathname === '/tavern' || url.pathname.startsWith('/tavern/')) return;

  if (url.pathname === '/api/image') {
    event.respondWith(imageCacheFirst(event.request));
    return;
  }
  if (url.pathname === '/api/cards' || url.pathname.startsWith('/api/card/') || url.pathname === '/api/recommend') {
    event.respondWith(jsonNetworkFirst(event.request));
    return;
  }
  if (url.pathname.startsWith('/api/')) return; // 翻译等其余接口不缓存（服务端已有译文缓存）

  if (event.request.mode === 'navigate') {
    // 导航请求：network-first → cache → offline.html 兜底
    event.respondWith(
      fetch(event.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          // 仅首页导航写回 /index.html 缓存键，避免 tavern.html 等子页导航覆盖首页缓存
          const p = url.pathname;
          if (p === '/' || p === '/index.html') {
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy));
          }
        }
        return res;
      }).catch(async () => {
        return (await caches.match(event.request))
          || (await caches.match('/index.html'))
          || (await caches.match('/offline.html'))
          || new Response('<h1>离线</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      })
    );
    return;
  }

  // 静态资源：network-first + 写回（同源页面更新不阻塞）
  event.respondWith(
    fetch(event.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
      }
      return res;
    }).catch(() => caches.match(event.request).then((r) => r || caches.match('/index.html')))
  );
});
