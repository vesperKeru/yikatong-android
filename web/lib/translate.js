'use strict';
const crypto = require('crypto');
const fs = require('fs');
const { TRANSLATE_CACHE_FILE, TRANSLATE_CACHE_MAX } = require('./config');
const { fetchWithTimeout, log } = require('./http');

const SEG = (n) => `@@@WYVERN_SEG_${n}@@@`;
const PH = (n) => `@@@WYVERN_PH_${n}@@@`;
const SEG_RE = /@@@WYVERN_SEG_(\d+)@@@/g;
const PH_RE = /@@@WYVERN_PH_(\d+)@@@/g;

let cache = null;
let cacheDirty = false;
let lastFreeRequest = 0;
let freeCooldownUntil = 0;

function loadCache() {
  if (cache) return cache;
  cache = new Map();
  try {
    if (fs.existsSync(TRANSLATE_CACHE_FILE)) {
      const obj = JSON.parse(fs.readFileSync(TRANSLATE_CACHE_FILE, 'utf8'));
      for (const [k, v] of Object.entries(obj)) cache.set(k, v);
    }
  } catch (err) {
    log('translate cache load failed:', err.message);
  }
  return cache;
}

function saveCache() {
  if (!cacheDirty || !cache) return;
  try {
    const entries = [...cache.entries()];
    const trimmed = entries.length > TRANSLATE_CACHE_MAX ? entries.slice(-TRANSLATE_CACHE_MAX) : entries;
    fs.writeFileSync(TRANSLATE_CACHE_FILE, JSON.stringify(Object.fromEntries(trimmed)));
    cacheDirty = false;
  } catch (err) {
    log('translate cache save failed:', err.message);
  }
}

function cacheKey(text, engine, model, baseUrl) {
  return crypto.createHash('sha256')
    .update(`zh-CN|${engine}|${model || ''}|${baseUrl || ''}|${text}`)
    .digest('hex').slice(0, 40);
}

function protectPlaceholders(text) {
  const store = [];
  const out = String(text).replace(/(\{\{[^}]{0,80}\}\}|<[a-zA-Z0-9_]{1,40}>)/g, (m) => {
    const idx = store.length;
    store.push(m);
    return PH(idx);
  });
  return { text: out, store };
}

function restorePlaceholders(text, store) {
  return String(text)
    .replace(PH_RE, (m, idx) => store[Number(idx)] || m)
    .replace(/@@@WYVERN_SEG_\d+@@@/g, '');
}

function packIndices(indices, texts, maxChars = 1500, maxItems = 10) {
  const batches = [];
  let cur = [];
  let len = 0;
  for (const idx of indices) {
    const add = String(texts[idx] || '').length + 24;
    if (cur.length && (cur.length >= maxItems || len + add > maxChars)) {
      batches.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(idx);
    len += add;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

function joinBatch(texts) {
  return texts.map((t, i) => `${SEG(i)}${t}`).join('\n');
}

function splitBatch(result, expected) {
  const parts = result.split(SEG_RE);
  // split 带捕获组：[前缀, 编号, 正文, 编号, 正文, ...]
  const out = new Array(expected).fill('');
  let got = 0;
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const idx = Number(parts[i]);
    if (idx >= 0 && idx < expected) {
      out[idx] = parts[i + 1] || '';
      got++;
    }
  }
  if (got === expected) return out;
  const lines = result.split('\n').map((s) => s.trim()).filter(Boolean);
  if (lines.length === expected) return lines;
  throw new Error('翻译结果分段数量不符');
}

function parseGoogle(text) {
  const data = JSON.parse(text);
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return data[0].map((x) => x[0] || '').join('');
  }
  throw new Error('Google 返回格式异常');
}

async function throttleFree() {
  const wait = 300 - (Date.now() - lastFreeRequest);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFreeRequest = Date.now();
}

const GOOGLE_ENDPOINTS = [
  (q) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(q)}`,
  (q) => `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN&q=${encodeURIComponent(q)}`,
];

async function tryGoogle(joined) {
  let rateLimited = false;
  for (const makeUrl of GOOGLE_ENDPOINTS) {
    await throttleFree();
    try {
      const res = await fetchWithTimeout(makeUrl(joined), {
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' },
      }, 3500);
      if (!res.ok) {
        log('google endpoint failed:', `HTTP ${res.status}`);
        if (res.status === 429) { rateLimited = true; continue; }
        throw new Error(`HTTP ${res.status}`);
      }
      const raw = await res.text();
      const data = JSON.parse(raw);
      if (typeof data === 'string') return data;
      if (Array.isArray(data) && Array.isArray(data[0])) return parseGoogle(raw);
      if (Array.isArray(data)) return data.map((x) => x.translated || x[0] || '').join('');
    } catch (err) {
      log('google endpoint failed:', err.message);
    }
  }
  if (rateLimited || Date.now() >= freeCooldownUntil) freeCooldownUntil = Date.now() + 30000;
  throw new Error('免费翻译接口限流或不可用');
}

async function freeBatch(texts) {
  if (Date.now() < freeCooldownUntil) throw new Error('免费翻译接口冷却中');
  const joined = joinBatch(texts);
  if (joined.length > 4500) throw new Error('批次过长');
  try {
    return await tryGoogle(joined);
  } catch (err) {
    // MyMemory 逐段兜底（单段 <= 430 字符，最多 2 段避免长时间等待）
    const out = [];
    for (const t of texts.slice(0, 2)) {
      const chunks = (t.match(/[\s\S]{1,420}/g) || [t]).slice(0, 2);
      const parts = [];
      for (const c of chunks) {
        await throttleFree();
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(c)}&langpair=en|zh-CN`;
        const res = await fetchWithTimeout(url, {}, 2500);
        if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
        const data = await res.json();
        const s = data?.responseData?.translatedText || '';
        if (s.includes('MYMEMORY WARNING')) throw new Error('MyMemory 额度已用尽');
        parts.push(s);
      }
      out.push(`${SEG(out.length)}${parts.join('')}`);
    }
    if (out.length !== texts.length) throw new Error('MyMemory 兜底失败');
    return out.join('\n');
  }
}

async function llmBatch(texts, cfg) {
  const baseUrl = String(cfg.baseUrl || '').replace(/\/+$/, '');
  const endpoint = /\/chat\/completions$/.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  const prompt = [
    '你是角色卡翻译助手。把下面每一行中 @@@WYVERN_SEG_n@@@ 之后的英文翻译成中文（简体中文）。',
    '严格要求：保留所有 @@@WYVERN_SEG_n@@@ 和 @@@WYVERN_PH_n@@@ 标记不变；保留 {{char}}、{{user}} 等占位符；',
    '保留 Markdown、换行和语气；只输出翻译后的完整文本，不要解释。',
    '',
    joinBatch(texts),
  ].join('\n');

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey || ''}`,
        },
        body: JSON.stringify({
          model: cfg.model || 'deepseek-chat',
          temperature: 0.2,
          messages: [
            { role: 'system', content: '你是专业中英翻译引擎，只输出译文，不添加任何说明。' },
            { role: 'user', content: prompt },
          ],
        }),
      }, 60000);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 180)}`);
      }
      const data = await res.json();
      let out = data?.choices?.[0]?.message?.content;
      if (Array.isArray(out)) out = out.map((x) => x.text || '').join('');
      if (typeof out !== 'string' || !out.trim()) throw new Error('LLM 返回为空');
      return { text: out.trim(), usage: data.usage || null };
    } catch (err) {
      lastErr = err;
      log('llm attempt failed:', err.message);
    }
  }
  throw lastErr;
}

// 外部接口全部不可用时的离线简译（仅作保底，诚实标注）
const GLOSSARY = [
  ['childhood friend', '青梅竹马'], ['delinquent', '不良少女'], ['tomboy', '假小子'], ['tsundere', '傲娇'],
  ['princess', '公主'], ['prince', '王子'], ['knight', '骑士'], ['wizard', '巫师'], ['witch', '女巫'],
  ['vampire', '吸血鬼'], ['werewolf', '狼人'], ['demon', '恶魔'], ['angel', '天使'], ['dragon', '龙'],
  ['elf', '精灵'], ['dwarf', '矮人'], ['goddess', '女神'], ['god', '神'], ['queen', '女王'], ['king', '国王'],
  ['professor', '教授'], ['teacher', '老师'], ['student', '学生'], ['doctor', '医生'], ['nurse', '护士'],
  ['detective', '侦探'], ['assassin', '刺客'], ['warrior', '战士'], ['mage', '法师'], ['pirate', '海盗'],
  ['ninja', '忍者'], ['samurai', '武士'], ['soldier', '士兵'], ['captain', '队长'], ['master', '主人'],
  ['servant', '仆人'], ['butler', '管家'], ['maid', '女仆'], ['idol', '偶像'], ['singer', '歌手'],
  ['musician', '音乐家'], ['artist', '艺术家'], ['gamer', '玩家'], ['hacker', '黑客'], ['robot', '机器人'],
  ['android', '仿生人'], ['alien', '外星人'], ['monster', '怪物'], ['ghost', '幽灵'], ['human', '人类'],
  ['girlfriend', '女朋友'], ['boyfriend', '男朋友'], ['wife', '妻子'], ['husband', '丈夫'], ['sister', '姐姐'],
  ['brother', '哥哥'], ['mother', '母亲'], ['father', '父亲'], ['friend', '朋友'], ['rival', '对手'],
  ['enemy', '敌人'], ['mentor', '导师'], ['companion', '同伴'], ['stranger', '陌生人'], ['neighbor', '邻居'],
  ['classmate', '同学'], ['senior', '学长'], ['junior', '学妹'], ['CEO', '总裁'], ['boss', '老板'],
  ['your', '你的'], ['the', ''], ['and', '与'], ['with', '与'], ['of', '的'], ['in', '在'], ['at', '在'],
  ['school', '学校'], ['academy', '学院'], ['city', '城市'], ['town', '小镇'], ['village', '村庄'],
  ['castle', '城堡'], ['palace', '宫殿'], ['forest', '森林'], ['temple', '神殿'], ['world', '世界'],
  ['fantasy', '奇幻'], ['romance', '恋爱'], ['adventure', '冒险'], ['comedy', '喜剧'], ['drama', '剧情'],
  ['mystery', '悬疑'], ['horror', '恐怖'], ['sci-fi', '科幻'], ['modern', '现代'], ['medieval', '中世纪'],
  ['isekai', '异世界'], ['anime', '动漫'], ['original', '原创'], ['nsfw', '成人'], ['female', '女性'],
  ['male', '男性'], ['blonde', '金发'], ['black hair', '黑发'], ['blue eyes', '蓝眼'], ['glasses', '眼镜'],
  ['shy', '害羞'], ['confident', '自信'], ['gentle', '温柔'], ['cold', '冷漠'], ['cruel', '残酷'],
  ['kind', '善良'], ['evil', '邪恶'], ['funny', '幽默'], ['serious', '严肃'], ['lazy', '慵懒'],
  ['energetic', '活泼'], ['smart', '聪明'], ['beautiful', '美丽'], ['handsome', '俊美'], ['tall', '高挑'],
  ['short', '娇小'], ['rich', '富有'], ['poor', '贫穷'], ['famous', '出名'], ['secret', '秘密'],
  ['love', '爱'], ['life', '生活'], ['story', '故事'], ['name', '名字'], ['age', '年龄'],
  ['personality', '性格'], ['appearance', '外貌'], ['background', '背景'], ['description', '描述'],
];
function offlineGlossary(text) {
  let s = String(text || '');
  for (const [en, zh] of GLOSSARY) {
    s = s.replace(new RegExp(`\\b${en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), zh);
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}

async function translateChunk(text, engine, cfg) {
  const c = loadCache();
  const key = cacheKey(text, engine, cfg?.model, cfg?.baseUrl);
  if (c.has(key)) return { text: c.get(key), cached: true };
  const { text: safe, store } = protectPlaceholders(text);
  let raw;
  try {
    raw = engine === 'llm' ? await llmBatch([safe], cfg) : await freeBatch([safe]);
  } catch (err) {
    log('chunk fallback to glossary:', err.message);
    const gl = offlineGlossary(text);
    return { text: gl, cached: false, offline: true };
  }
  const body = typeof raw === 'string' ? raw : raw.text;
  const result = restorePlaceholders(body.replace(new RegExp(`^\\s*${SEG(0)}`), ''), store).trim();
  c.set(key, result);
  cacheDirty = true;
  return { text: result, cached: false, usage: typeof raw === 'string' ? null : raw.usage };
}

async function translateTextWithFallback(text, engine, cfg) {
  const src = String(text || '');
  if (!src.trim()) return '';
  if (src.length <= 1400) return (await translateChunk(src, engine, cfg)).text;
  const chunks = [];
  let cur = '';
  for (const line of src.split('\n')) {
    if (cur && (cur.length + line.length > 1300 || line.length > 1300)) {
      chunks.push(cur);
      cur = '';
    }
    if (line.length > 1300) {
      const parts = line.match(/[\s\S]{1,1200}/g) || [line];
      chunks.push(...parts.slice(0, -1));
      cur = parts[parts.length - 1];
    } else {
      cur += (cur ? '\n' : '') + line;
    }
  }
  if (cur) chunks.push(cur);
  const out = [];
  for (const ch of chunks) out.push((await translateChunk(ch, engine, cfg)).text);
  return out.join('\n');
}

async function translateMany(texts, { engine = 'free', llm = null } = {}) {
  const clean = texts.map((t) => String(t == null ? '' : t));
  const results = new Array(clean.length).fill('');
  const need = [];
  const c = loadCache();
  let cached = 0;
  let offlineCount = 0;
  let lastUsage = null;

  for (let i = 0; i < clean.length; i++) {
    if (!clean[i].trim()) continue;
    const key = cacheKey(clean[i], engine, llm?.model, llm?.baseUrl);
    if (c.has(key)) {
      results[i] = c.get(key);
      cached++;
    } else {
      need.push(i);
    }
  }

  for (const batch of packIndices(need, clean)) {
    const originals = batch.map((idx) => protectPlaceholders(clean[idx]));
    let raw;
    try {
      raw = engine === 'llm' ? await llmBatch(originals.map((x) => x.text), llm) : await freeBatch(originals.map((x) => x.text));
    } catch (err) {
      log('batch failed, per-item fallback:', err.message);
      for (let j = 0; j < batch.length; j++) {
        const idx = batch[j];
        const r = await translateChunk(clean[idx], engine, llm);
        results[idx] = r.text;
        if (r.offline) offlineCount++;
        if (r.usage) lastUsage = r.usage;
      }
      continue;
    }
    const rawText = typeof raw === 'string' ? raw : raw.text;
    if (typeof raw !== 'string' && raw.usage) lastUsage = raw.usage;
    let parts;
    try {
      parts = splitBatch(rawText, originals.length);
    } catch (err) {
      log('split failed:', err.message);
      for (let j = 0; j < batch.length; j++) {
        const idx = batch[j];
        const r = await translateChunk(clean[idx], engine, llm);
        results[idx] = r.text;
        if (r.offline) offlineCount++;
      }
      continue;
    }
    for (let j = 0; j < batch.length; j++) {
      const idx = batch[j];
      const body = parts[j].replace(new RegExp(`^${SEG(j)}`), '').trim();
      const restored = restorePlaceholders(body, originals[j].store);
      results[idx] = restored;
      c.set(cacheKey(clean[idx], engine, llm?.model, llm?.baseUrl), restored);
      cacheDirty = true;
    }
  }
  saveCache();
  return {
    translations: results, engine, cached, total: clean.length,
    offline: offlineCount > 0, usage: lastUsage,
    chars: clean.reduce((a, b) => a + b.length, 0),
  };
}

function clearCache() {
  cache = new Map();
  cacheDirty = false;
  try { fs.unlinkSync(TRANSLATE_CACHE_FILE); } catch (_) {}
}

module.exports = { translateMany, translateTextWithFallback, clearCache, saveCache, cacheStats: () => ({ entries: loadCache().size }) };
