'use strict';
const crypto = require('crypto');
const wyvern = require('./wyvern');
const sources = require('./sources');
const offline = require('./offline');
const { log } = require('./http');

const cache = new Map(); // dateKey -> cards[]

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function hash(s) {
  return parseInt(crypto.createHash('sha256').update(s).digest('hex').slice(0, 8), 16) / 0xffffffff;
}

async function candidatePool(source = 'wyvern') {
  const site = sources.validSource(source);
  const key = `${todayKey()}|${site}`;
  if (cache.has(key)) return cache.get(key);
  const cards = [];
  try {
    // 取最近 3 页 + 热门 2 页，构成当日候选池
    for (const page of [1, 2, 3]) {
      const r = await sources.listCards(site, { page, limit: 24, sort: 'created_at', order: 'desc' });
      cards.push(...r.results);
    }
    for (const page of [1, 2]) {
      const r = await sources.listCards(site, { page, limit: 24, sort: 'popular', order: 'desc' });
      cards.push(...r.results);
    }
  } catch (err) {
    log('recommend pool live failed:', err.message);
  }
  if (!cards.length && site === 'wyvern' && offline.stats().count > 0) {
    cards.push(...offline.search({ page: 1, limit: 48 }).results);
  }
  const map = new Map();
  for (const c of cards) if (c && c.id) map.set(`${c.source || 'wyvern'}:${c.id}`, c);
  const list = [...map.values()];
  if (list.length) {
    cache.set(key, list);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  return list;
}

function scoreCard(card, weights, dateKey, offset) {
  const s = `${dateKey}|${offset}|${card.id}`;
  let score = hash('seed|' + s) * 5;
  let matched = [];
  const tags = [...(card.tags || []), ...(card.community_tags || [])];
  for (const t of tags) {
    const w = Number(weights[t] || 0);
    if (w > 0) { score += Math.min(3, w * 0.45); matched.push([t, w]); }
    else if (w < 0) score += Math.max(-2, w * 0.3);
  }
  score += Math.min(1.2, Math.log10(1 + (Number(card.likes) || 0)) * 0.4);
  matched.sort((a, b) => b[1] - a[1]);
  return { score, reasons: matched.slice(0, 3).map((x) => x[0]) };
}

async function daily({ weights = {}, offset = 0, count = 12, source = 'wyvern' } = {}) {
  const pool = await candidatePool(source);
  const dateKey = todayKey();
  const ranked = pool.map((c) => ({ card: c, ...scoreCard(c, weights, dateKey, offset) }));
  ranked.sort((a, b) => b.score - a.score);
  return {
    date: dateKey,
    offset,
    total: pool.length,
    results: ranked.slice(0, Math.min(24, Math.max(1, count))).map((x) => ({ ...x.card, reasons: x.reasons })),
  };
}

module.exports = { daily, todayKey, candidatePool };
