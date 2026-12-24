'use strict';
// 功能开关：酒馆等尚未上线能力统一从这里读取，上线时翻转即可，前端零改动。
// 优先级：cache/features.json > 环境变量 TAVERN_ENABLED=1 > 默认关闭。
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const FILE = path.join(cfg.CACHE, 'features.json');
// tavern 已接入 SillyTavern（/tavern/ 反代），默认开放；保留开关结构便于随时下线
const DEFAULTS = { tavern: true };
const ALLOWED = new Set(['tavern']);

function getFeatures() {
  const out = { ...DEFAULTS };
  if (process.env.TAVERN_ENABLED === '0') out.tavern = false; // 显式下线
  try {
    if (fs.existsSync(FILE)) {
      const obj = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (obj && typeof obj === 'object') {
        for (const k of Object.keys(DEFAULTS)) {
          if (typeof obj[k] === 'boolean') out[k] = obj[k];
        }
      }
    }
  } catch (_) {}
  return out;
}

function setFeature(key, val) {
  if (!ALLOWED.has(key)) throw new Error('未知的功能开关');
  const cur = getFeatures();
  cur[key] = !!val;
  fs.mkdirSync(cfg.CACHE, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cur, null, 2));
  return cur;
}

module.exports = { getFeatures, setFeature };
