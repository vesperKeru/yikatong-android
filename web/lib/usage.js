'use strict';
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { fetchWithTimeout, log } = require('./http');

const USAGE_FILE = path.join(cfg.CACHE, 'usage.json');

function emptyBucket() {
  return { calls: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
}

function load() {
  try {
    if (fs.existsSync(USAGE_FILE)) return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
  } catch (_) {}
  return { today: '', byDay: {}, byEngine: {}, total: emptyBucket() };
}

function save(data) {
  try {
    fs.mkdirSync(cfg.CACHE, { recursive: true });
    fs.writeFileSync(USAGE_FILE, JSON.stringify(data));
  } catch (err) {
    log('usage save failed:', err.message);
  }
}

function dayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function record({ engine = 'free', usage = null, chars = 0 }) {
  const data = load();
  const day = dayKey();
  if (data.today !== day) {
    data.today = day;
    delete data.byDay[day];
    // 只保留最近 30 天
    const keys = Object.keys(data.byDay).sort().slice(-29);
    for (const k of Object.keys(data.byDay)) if (!keys.includes(k)) delete data.byDay[k];
  }
  if (!data.byDay[day]) data.byDay[day] = emptyBucket();
  if (!data.byEngine[engine]) data.byEngine[engine] = emptyBucket();
  const prompt = Number(usage?.prompt_tokens) || 0;
  const completion = Number(usage?.completion_tokens) || 0;
  const total = Number(usage?.total_tokens) || (prompt + completion) || Math.ceil(chars / 4);
  for (const b of [data.byDay[day], data.byEngine[engine], data.total]) {
    b.calls++;
    b.prompt_tokens += prompt;
    b.completion_tokens += completion;
    b.total_tokens += total;
  }
  save(data);
}

function stats() {
  const data = load();
  const day = dayKey();
  return {
    today: day,
    todayUsage: data.byDay[day] || emptyBucket(),
    total: data.total || emptyBucket(),
    byEngine: data.byEngine || {},
  };
}

async function queryBalance({ baseUrl, apiKey }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base || !apiKey) throw new Error('请先填写接口地址与 API Key');
  const candidates = [
    `${base}/user/balance`,
    `${base}/dashboard/billing/credit_grants`,
  ];
  for (const url of candidates) {
    try {
      const res = await fetchWithTimeout(url, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      }, 8000);
      if (!res.ok) continue;
      const data = await res.json();
      if (data.balance_infos) {
        return {
          supported: true,
          provider: 'deepseek-compatible',
          balances: data.balance_infos.map((b) => ({
            currency: b.currency,
            total: b.total_balance,
            granted: b.granted_balance,
            topped_up: b.topped_up_balance,
          })),
        };
      }
      if (data.total_granted !== undefined) {
        return {
          supported: true,
          provider: 'openai-compatible',
          total: data.total_granted,
          used: data.total_used,
          available: data.total_available,
        };
      }
    } catch (err) {
      log('balance endpoint failed:', url, err.message);
    }
  }
  return { supported: false, message: '当前接口未提供余额查询 API，请到服务商控制台查看' };
}

module.exports = { record, stats, queryBalance };
