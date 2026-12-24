'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const cfg = require('./config');
const wyvern = require('./wyvern');
const images = require('./images');
const recommend = require('./recommend');
const sources = require('./sources');
const tagsZh = require('./tags-zh');
const { fetchWithTimeout, log } = require('./http');

const CONFIG_FILE = path.join(cfg.CACHE, 'downloads.json');
const STATE_FILE = path.join(cfg.CACHE, 'downloads-state.json');
const DEFAULTS = { dir: 'downloads', auto: false, count: 20 };

function getConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
  } catch (_) {}
  return { ...DEFAULTS };
}

function setConfig(patch) {
  const cur = getConfig();
  if (patch.dir !== undefined) {
    const rel = String(patch.dir || '').trim().replace(/^\/+/, '');
    if (!rel || rel.startsWith('..')) throw new Error('下载目录必须位于项目目录内');
    const abs = path.resolve(cfg.ROOT, rel);
    if (!abs.startsWith(cfg.ROOT + path.sep)) throw new Error('下载目录超出项目范围');
    const forbidden = ['.codebuddy', 'lib', 'public', 'cache'];
    if (forbidden.some((f) => rel === f || rel.startsWith(f + '/'))) throw new Error('该目录为系统目录，不可作为下载目录');
    cur.dir = rel;
    fs.mkdirSync(abs, { recursive: true });
  }
  if (patch.auto !== undefined) cur.auto = !!patch.auto;
  if (patch.count !== undefined) cur.count = Math.min(100, Math.max(1, Number(patch.count) || 20));
  fs.mkdirSync(cfg.CACHE, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cur, null, 2));
  return cur;
}

function dirAbs() {
  const c = getConfig();
  const abs = path.resolve(cfg.ROOT, c.dir);
  fs.mkdirSync(abs, { recursive: true });
  return abs;
}

function safeName(s) {
  return String(s || 'card').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 48) || 'card';
}

function buildV2(card, zh = {}, showZh = true) {
  // TavernCard 详情已给出标准 V2，直接复用其完整字段（含世界书/正则扩展）
  if (card.raw_v2 && card.raw_v2.spec && card.raw_v2.data && !showZh) {
    const d = card.raw_v2.data;
    return {
      spec: 'chara_card_v2', spec_version: '2.0',
      data: { ...d, extensions: { ...(d.extensions || {}), wyvern_zh: { id: card.id, source: card.source || 'taverncard', source_url: card.source_url || '' } } },
    };
  }
  const t = (key) => (showZh && zh[key] ? zh[key] : (card[key] || ''));
  const greetings = Array.isArray(card.alternate_greetings) ? card.alternate_greetings : [];
  const altZh = showZh && zh.alternate_greetings ? String(zh.alternate_greetings).split(/\n{2,}/) : [];
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: t('name') || card.name || '未命名角色',
      description: t('description'),
      personality: t('personality'),
      scenario: t('scenario'),
      first_mes: t('first_mes'),
      mes_example: t('mes_example'),
      creator_notes: t('creator_notes'),
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: greetings.map((g, i) => altZh[i] || g),
      tags: [...new Set([...(card.tags || []), ...(card.community_tags || [])])].map(tagsZh.tagZh),
      creator: card.creator?.displayName || '',
      character_version: '',
      extensions: {
        wyvern_zh: {
          id: card.id,
          source: 'https://wyvern.chat',
          original_name: card.name || '',
          rating: card.rating || 'none',
          is_adult: !!card.is_adult,
          token_count: Number(card.token_count) || 0,
          zh_fields: showZh ? Object.keys(zh) : [],
        },
      },
    },
  };
}

function list() {
  const dir = dirAbs();
  const files = fs.readdirSync(dir).map((name) => {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    return { name, size: st.size, mtime: st.mtime.toISOString(), url: `/api/downloads/file/${encodeURIComponent(name)}` };
  }).filter((f) => !f.name.startsWith('.')).sort((a, b) => b.mtime.localeCompare(a.mtime));
  let totalBytes = 0;
  for (const f of files) totalBytes += f.size;
  return { dir: getConfig().dir, absDir: dir, files, count: files.length, totalBytes, config: getConfig(), state: getState() };
}

function getState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { return { running: false, done: 0, failed: 0, total: 0, lastRun: null, errors: [], items: [] }; }
}
function setState(s) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch (_) {}
}

function filePath(name) {
  const clean = path.basename(String(name || ''));
  const p = path.resolve(dirAbs(), clean);
  if (!p.startsWith(dirAbs() + path.sep)) throw new Error('非法文件名');
  return p;
}

function removeFile(name) {
  const p = filePath(name);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return true;
}

// 保存前端生成的角色卡字节，返回可用于 HTTP 下载的链接
function saveBytes(name, buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('文件内容为空');
  const clean = safeName(name);
  const ext = path.extname(clean).toLowerCase();
  if (!['.png', '.json'].includes(ext)) throw new Error('仅支持 PNG 或 JSON 文件');
  const finalName = clean.slice(0, -(ext.length || 0)) + ext;
  const p = filePath(finalName);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, buf);
  return { name: finalName, size: buf.length, url: `/api/downloads/file/${encodeURIComponent(finalName)}`, absDir: dirAbs() };
}

// 通过 Pillow 将头像 JPEG 转为 PNG 并写入 SillyTavern V2 的 tEXt/chara 元数据块
function makePng(jpegPath, outPath, jsonText) {
  return new Promise((resolve, reject) => {
    const script = `
import base64, struct, sys, zlib
from PIL import Image
jpeg, out, payload = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(jpeg).convert('RGB')
im.thumbnail((512, 512))
canvas = Image.new('RGB', (512, 512), (24, 20, 40))
canvas.paste(im, ((512 - im.width) // 2, (512 - im.height) // 2))
tmp = out + '.tmp.png'
canvas.save(tmp, format='PNG')
raw = open(tmp, 'rb').read()
import os; os.remove(tmp)
data = base64.b64encode(payload.encode('utf-8'))
kw = b'chara\\x00' + data
chunk_type = b'tEXt'
chunk = struct.pack('>I', len(kw)) + chunk_type + kw + struct.pack('>I', zlib.crc32(chunk_type + kw) & 0xffffffff)
pos = 8
while pos + 12 <= len(raw):
    ln = int.from_bytes(raw[pos:pos+4], 'big')
    typ = raw[pos+4:pos+8]
    if typ == b'IDAT' or typ == b'IEND':
        break
    pos += 12 + ln
open(out, 'wb').write(raw[:pos] + chunk + raw[pos:])
`;
    execFile('python3', ['-c', script, jpegPath, outPath, jsonText], { timeout: 20000 }, (err) => err ? reject(err) : resolve());
  });
}

async function saveCard(card, zh = {}, { showZh = true, png = true } = {}) {
  const dir = dirAbs();
  const base = `${safeName(card.name || card.chat_name)}_${String(card.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10)}`;
  const v2 = buildV2(card, zh, showZh);
  const jsonText = JSON.stringify(v2, null, 2);
  const jsonPath = path.join(dir, `${base}.json`);
  fs.writeFileSync(jsonPath, jsonText);
  let pngOk = false;
  if (png && card.avatar) {
    let tmpJpeg;
    try {
      const buf = await images.getImage(card.avatar, 512);
      tmpJpeg = path.join(cfg.CACHE, `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
      fs.writeFileSync(tmpJpeg, buf);
      await makePng(tmpJpeg, path.join(dir, `${base}.png`), JSON.stringify(v2));
      pngOk = true;
    } catch (err) {
      log('png card generation failed:', err.message);
    } finally {
      if (tmpJpeg) { try { fs.unlinkSync(tmpJpeg); } catch (_) {} }
    }
  }
  return { json: path.basename(jsonPath), png: pngOk ? `${base}.png` : null };
}

let running = false;
let cancelRequested = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_BACKOFF_MS = [2000, 8000]; // 失败自动重试 2 次，退避 2s / 8s

// 断点续传：按 saveCard 的命名规则推断该卡是否已落盘，已存在则跳过
function cardBaseName(card) {
  return `${safeName(card.name || card.chat_name)}_${String(card.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10)}`;
}
function alreadySaved(card) {
  try {
    const base = cardBaseName(card);
    return fs.existsSync(path.join(dirAbs(), `${base}.json`));
  } catch (_) { return false; }
}

function setStateItems(st, targets) {
  st.items = targets.map((t) => ({
    id: t.id,
    name: t.name || t.zh_name || t.id,
    source: t.source || st.source,
    status: 'queued',   // queued | downloading | retrying | done | failed | cancelled
    attempts: 0,
    error: '',
    bytes: 0,
  }));
}

async function runAutoDownload({ count, force = false, source = 'wyvern', serial = false } = {}) {
  if (running) return { started: false, reason: '已有下载任务进行中' };
  const cfgDownload = getConfig();
  const site = sources.validSource(source);
  const n = Math.min(100, Math.max(1, Number(count) || cfgDownload.count));
  running = true;
  cancelRequested = false;
  const st = {
    running: true, done: 0, failed: 0, total: n, source: site,
    serial: !!serial, lastRun: new Date().toISOString(), errors: [], items: [],
  };
  setState(st);
  (async () => {
    try {
      const rec = await recommend.daily({ count: Math.max(n, 24), source: site });
      const targets = rec.results.slice(0, n);
      st.total = targets.length;
      setStateItems(st, targets);
      setState(st);
      for (const item of st.items) {
        if (cancelRequested) { item.status = 'cancelled'; continue; }
        // resume 语义：文件已存在的自动跳过，不重复下载
        const match = targets.find((t) => t.id === item.id) || item;
        if (alreadySaved(match)) {
          item.status = 'done';
          item.skipped = true;
          st.done++;
          setState(st);
          continue;
        }
        item.status = 'downloading';
        setState(st);
        let ok = false;
        let lastErr = '';
        for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
          if (cancelRequested) break;
          item.attempts = attempt;
          try {
            let full;
            try { full = await sources.fetchDetail(item.source, item.id); } catch (_) { full = match; }
            const res = await saveCard(full, {}, { showZh: false, png: true });
            ok = true;
            item.status = 'done';
            item.error = res.png ? '' : 'PNG 生成失败（已保存 JSON）';
            if (!res.png) st.errors.push(`${item.id}: PNG 生成失败`);
            st.done++;
            break;
          } catch (err) {
            lastErr = err.message;
            if (attempt < RETRY_BACKOFF_MS.length) {
              item.status = 'retrying';
              item.error = lastErr;
              setState(st);
              await sleep(RETRY_BACKOFF_MS[attempt]);
            }
          }
        }
        if (!ok) {
          if (cancelRequested) item.status = 'cancelled';
          else { item.status = 'failed'; item.error = lastErr || '未知错误'; st.failed++; st.errors.push(`${item.id}: ${lastErr}`); }
        }
        setState(st);
      }
    } catch (err) {
      st.errors.push('推荐榜获取失败: ' + err.message);
    } finally {
      st.running = false;
      st.finishedAt = new Date().toISOString();
      if (cancelRequested) st.cancelled = true;
      setState(st);
      running = false;
    }
  })();
  return { started: true, count: n, dir: cfgDownload.dir, serial: !!serial };
}

// 用户主动取消：终止剩余项，已完成文件保留
function cancel() {
  if (!running) return false;
  cancelRequested = true;
  return true;
}

// 单张失败重试（不入全局队列，立即执行一次）
async function retryItem(id, source = 'wyvern') {
  const site = sources.validSource(source);
  try {
    let full;
    try { full = await sources.fetchDetail(site, id); } catch (_) { full = null; }
    if (!full || !full.id) return { ok: false, error: '上游站点未返回该角色卡，可能已下架或需要登录' };
    if (alreadySaved(full)) return { ok: true, skipped: true, ...saveCard(full, {}, { showZh: false, png: true }) };
    const res = await saveCard(full, {}, { showZh: false, png: true });
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { getConfig, setConfig, list, saveCard, saveBytes, removeFile, filePath, runAutoDownload, cancel, retryItem, buildV2, getState };
