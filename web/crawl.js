'use strict';
// 抓取公开角色卡到 data/*.jsonl，支持按 id 去重、断点续抓。
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');
const wyvern = require('./lib/wyvern');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (['slim', 'help', 'h'].includes(key)) { args[key] = true; continue; }
    args[key] = argv[++i];
  }
  return args;
}

function readExistingIds(file) {
  const set = new Set();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const s = line.trim();
      if (!s) continue;
      try { const o = JSON.parse(s); if (o.id) set.add(o.id); } catch (_) {}
    }
  }
  return set;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || args.h) {
    console.log('用法: node crawl.js [--pages 3] [--start 1] [--limit 24] [--delay 900] [--sort created_at|popular] [--order desc|asc] [--q 关键词] [--tags a,b] [--out data/cards.jsonl] [--slim]');
    return;
  }
  const pages = Math.max(1, Number(args.pages) || 3);
  const start = Math.max(1, Number(args.start) || 1);
  const limit = Math.min(100, Math.max(1, Number(args.limit) || 24));
  const delay = Math.max(0, Number(args.delay) || 900);
  const out = path.resolve(cfg.ROOT, args.out || 'data/cards.jsonl');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const seen = readExistingIds(out);
  const metaPath = out.replace(/\.jsonl$/i, '') + '.meta.json';
  let added = 0, skipped = 0, failed = 0;

  for (let page = start; page < start + pages; page++) {
    try {
      const params = {
        page, limit,
        sort: args.sort || 'created_at',
        order: args.order || 'desc',
        q: args.q || '',
        tags: args.tags || '',
      };
      const url = new URL(`${cfg.WYVERN_API}/exploreSearch/characters`);
      url.searchParams.set('page', String(page));
      url.searchParams.set('limit', String(limit));
      url.searchParams.set('sort', params.sort);
      url.searchParams.set('order', params.order);
      if (params.q) url.searchParams.set('q', params.q);
      if (params.tags) url.searchParams.set('tags', params.tags);
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rows = Array.isArray(data.results) ? data.results : [];
      for (const raw of rows) {
        const card = args.slim ? wyvern.slimCard(raw) : wyvern.fullCard(raw);
        if (!card || !card.id || seen.has(card.id)) { skipped++; continue; }
        seen.add(card.id);
        fs.appendFileSync(out, JSON.stringify(card) + '\n');
        added++;
      }
      console.log(`第 ${page} 页：获取 ${rows.length} 条，新增 ${added}，累计去重 ${seen.size}`);
      if (!data.hasMore) break;
    } catch (err) {
      failed++;
      console.error(`第 ${page} 页失败：${err.message}`);
    }
    if (page + 1 < start + pages && delay) await new Promise((r) => setTimeout(r, delay));
  }

  const meta = { updated_at: new Date().toISOString(), added, skipped, failed, totalUnique: seen.size, args };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  console.log(`完成：新增 ${added}，跳过重复 ${skipped}，失败页 ${failed}，输出 ${out}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
