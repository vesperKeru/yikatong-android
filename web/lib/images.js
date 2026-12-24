'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { IMG_CACHE, IMAGE_CACHE_MAX, IMAGE_DISK_CACHE_MAX, IMAGE_MAX_BYTES } = require('./config');
const { fetchWithTimeout, log } = require('./http');

function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 3).toString() === 'GIF') return 'image/gif';
  return '';
}

const memory = new Map(); // url|w -> Buffer

const ALLOWED_HOSTS = new Set([
  'imagedelivery.net', 'firebasestorage.googleapis.com',
  'img.taverncard.com', 'sv.risuai.xyz',
  'api.aicharactercards.com', 'ct-cards.storage.character-tavern.com',
]);

function allowedImageUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (!['https:', 'http:'].includes(u.protocol)) return false;
    const h = u.hostname.toLowerCase();
    if (ALLOWED_HOSTS.has(h)) return true;
    if (h === 'wyvern.chat' || h.endsWith('.wyvern.chat')) return true;
    return false;
  } catch (_) {
    return false;
  }
}

function touch(key, value) {
  if (memory.has(key)) memory.delete(key);
  memory.set(key, value);
  while (memory.size > IMAGE_CACHE_MAX) {
    const oldest = memory.keys().next().value;
    memory.delete(oldest);
  }
}

function diskPath(hash) {
  return path.join(IMG_CACHE, `${hash}.img`);
}

function pruneDisk() {
  try {
    const files = fs.readdirSync(IMG_CACHE).map((name) => {
      const p = path.join(IMG_CACHE, name);
      return { p, mtime: fs.statSync(p).mtimeMs };
    });
    if (files.length <= IMAGE_DISK_CACHE_MAX) return;
    files.sort((a, b) => a.mtime - b.mtime);
    for (const f of files.slice(0, files.length - IMAGE_DISK_CACHE_MAX)) {
      try { fs.unlinkSync(f.p); } catch (_) {}
    }
  } catch (err) {
    log('image prune failed:', err.message);
  }
}

async function getImage(rawUrl, width) {
  const w = Math.min(1200, Math.max(64, Number(width) || 320));
  const key = `${rawUrl}|${w}`;
  if (memory.has(key)) return memory.get(key);

  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const dp = diskPath(hash);
  try {
    if (fs.existsSync(dp)) {
      const buf = fs.readFileSync(dp);
      if (buf.length > 100) {
        touch(key, buf);
        return buf;
      }
    }
  } catch (_) {}

  const u = new URL(rawUrl);
  const noScheme = `${u.host}${u.pathname}${u.search}`;
  // sv.risuai.xyz 资源无 Content-Type，wsrv 会拒收，直接原站取回并按文件头识别
  const sources = u.hostname === 'sv.risuai.xyz'
    ? [rawUrl]
    : [`https://wsrv.nl/?url=${encodeURIComponent(noScheme)}&w=${w}&q=80&output=jpg&we`, rawUrl];
  let lastErr;
  for (const src of sources) {
    try {
      const res = await fetchWithTimeout(src, {
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' },
      }, 15000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ct = String(res.headers.get('content-type') || '');
      const len = Number(res.headers.get('content-length') || 0);
      if (len > IMAGE_MAX_BYTES) throw new Error('image too large');
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = ct.startsWith('image/') ? ct.split(';')[0] : sniffImage(buf);
      if (!mime) throw new Error(`not image: ${ct}`);
      if (buf.length > IMAGE_MAX_BYTES || buf.length < 100) throw new Error('bad image size');
      try {
        fs.mkdirSync(IMG_CACHE, { recursive: true });
        fs.writeFileSync(dp, buf);
        pruneDisk();
      } catch (err) {
        log('image disk cache failed:', err.message);
      }
      touch(key, buf);
      return buf;
    } catch (err) {
      lastErr = err;
      log('image source failed:', src.slice(0, 80), err.message);
    }
  }
  throw lastErr || new Error('image fetch failed');
}

// 磁盘缓存统计（设置页「数据与缓存」容量展示用）
function diskCacheStats() {
  let files = 0;
  let bytes = 0;
  try {
    for (const name of fs.readdirSync(IMG_CACHE)) {
      if (!name.endsWith('.img')) continue;
      try { bytes += fs.statSync(path.join(IMG_CACHE, name)).size; files++; } catch (_) {}
    }
  } catch (_) {}
  return { files, bytes, memory: memory.size, maxFiles: IMAGE_DISK_CACHE_MAX };
}

// 清空图片磁盘缓存，返回清理的字节数（内存 LRU 一并清空）
function clearDisk() {
  let bytes = 0;
  let files = 0;
  try {
    for (const name of fs.readdirSync(IMG_CACHE)) {
      if (!name.endsWith('.img')) continue;
      const p = path.join(IMG_CACHE, name);
      try { bytes += fs.statSync(p).size; fs.unlinkSync(p); files++; } catch (_) {}
    }
  } catch (_) {}
  memory.clear();
  return { files, bytes };
}

module.exports = { allowedImageUrl, getImage, sniffImage, imageCacheStats: () => ({ memory: memory.size }), diskCacheStats, clearDisk };
