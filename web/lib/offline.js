'use strict';
const fs = require('fs');
const path = require('path');
const { DATA } = require('./config');
const { slimCard, fullCard, allTags } = require('./wyvern');
const { log } = require('./http');

let store = null;
let lastMtime = 0;

function scanMtime(dir) {
  let total = 0;
  let count = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const st = fs.statSync(path.join(dir, name));
      total += st.mtimeMs + st.size;
      count++;
    }
  } catch (_) {}
  return total * 1000 + count;
}

function load() {
  const mtime = scanMtime(DATA);
  if (store && mtime === lastMtime) return store;
  const cards = new Map();
  try {
    for (const name of fs.readdirSync(DATA).sort()) {
      if (!name.endsWith('.jsonl')) continue;
      const text = fs.readFileSync(path.join(DATA, name), 'utf8');
      for (const line of text.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        try {
          const obj = JSON.parse(s);
          const c = fullCard(obj);
          if (c && c.id) cards.set(c.id, c);
        } catch (_) {}
      }
    }
  } catch (err) {
    log('offline load failed:', err.message);
  }
  store = cards;
  lastMtime = mtime;
  return store;
}

function search(params = {}) {
  const cards = [...load().values()];
  const q = String(params.q || '').trim().toLowerCase();
  const wanted = String(params.tags || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  let list = cards.filter((c) => {
    if (q) {
      const hay = [c.name, c.chat_name, c.tagline, c.description, c.first_mes, ...allTags(c)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (wanted.length) {
      const tags = allTags(c).map((t) => t.toLowerCase());
      if (!wanted.every((w) => tags.includes(w))) return false;
    }
    return true;
  });

  const sort = params.sort === 'popular' ? 'likes' : (params.order === 'asc' ? 'created_at' : 'created_at');
  list.sort((a, b) => {
    if (sort === 'likes') return (Number(b.likes) || 0) - (Number(a.likes) || 0);
    const av = a[sort] || '';
    const bv = b[sort] || '';
    return params.order === 'asc' ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
  });

  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(48, Math.max(1, Number(params.limit) || 24));
  const start = (page - 1) * limit;
  return {
    results: list.slice(start, start + limit).map(slimCard),
    total: list.length,
    unfilteredCount: cards.length,
    page,
    totalPages: Math.max(1, Math.ceil(list.length / limit)),
    hasMore: start + limit < list.length,
    source: 'offline',
  };
}

function getCard(id) {
  return load().get(String(id)) || null;
}

function stats() {
  const cards = [...load().values()];
  return {
    count: cards.length,
    withBackground: cards.filter((c) => c.backgroundURL).length,
    files: (() => { try { return fs.readdirSync(DATA).filter((n) => n.endsWith('.jsonl')); } catch (_) { return []; } })(),
  };
}

function invalidate() {
  store = null;
  lastMtime = 0;
}

module.exports = { search, getCard, stats, load, invalidate };
