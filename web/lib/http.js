'use strict';
const { REQUEST_TIMEOUT, DEBUG } = require('./config');

function log(...args) {
  if (DEBUG) console.log('[wyvern]', ...args);
}

async function fetchWithTimeout(url, options = {}, timeout = REQUEST_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function retry(fn, { attempts = 2, delay = 450 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn(i);
    } catch (err) {
      lastErr = err;
      log(`attempt ${i + 1}/${attempts} failed:`, err.message);
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delay * (i + 1)));
    }
  }
  throw lastErr;
}

async function getJson(url, options = {}, attempts = 2) {
  return retry(async () => {
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        Accept: 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
    return res.json();
  }, { attempts });
}

module.exports = { fetchWithTimeout, getJson, retry, log };
