#!/usr/bin/env node
'use strict';
/* eslint-env node */
/* ============================================================
 * tools/check-compat.js — 亿卡通前端语法兼容校验（零依赖）
 *
 * 1. public/*.js 全部必须通过 acorn ecmaVersion 2018 解析
 *    （目标：系统 WebView 内核 < Chrome 80 的老机型也能解析执行）
 * 2. public/yk-bridge.js 额外必须通过 ecmaVersion 5 解析（全程 ES5）
 *
 * 用法：node tools/check-compat.js   （在项目根 /workspace/wyvern-zh 下执行）
 * 失败时逐文件/行/列列出错误，退出码 1。
 * ============================================================ */

const fs = require('fs');
const path = require('path');

// acorn 定位：优先本仓 tavern/node_modules/acorn（零依赖约定），再退回常规 require
function loadAcorn() {
  const candidates = [
    path.join(__dirname, '..', 'tavern', 'node_modules', 'acorn'),
    path.join(__dirname, '..', 'node_modules', 'acorn'),
    'acorn',
  ];
  for (const c of candidates) {
    try { return require(c); } catch (_) { /* try next */ }
  }
  console.error('[check-compat] 找不到 acorn（期望 tavern/node_modules/acorn）');
  process.exit(2);
}

const acorn = loadAcorn();
const PUB = path.join(__dirname, '..', 'public');
const ES5_EXTRA = new Set(['yk-bridge.js']);

function listJsFiles() {
  return fs.readdirSync(PUB)
    .filter((f) => f.endsWith('.js'))
    .sort();
}

let failed = false;
const files = listJsFiles();

for (const file of files) {
  const full = path.join(PUB, file);
  const code = fs.readFileSync(full, 'utf8');

  // 1) ES2018 主校验（所有 public/*.js）
  try {
    acorn.parse(code, { ecmaVersion: 2018, sourceType: 'script' });
    console.log(`PASS  ES2018  public/${file}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL  ES2018  public/${file}`);
    console.log(`      -> ${err.message}（line ${err.loc ? err.loc.line : '?'} col ${err.loc ? err.loc.column : '?'}）`);
  }

  // 2) ES5 额外校验（桥接插件等需要跑在最老内核上的文件）
  if (ES5_EXTRA.has(file)) {
    try {
      acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' });
      console.log(`PASS  ES5     public/${file}`);
    } catch (err) {
      failed = true;
      console.log(`FAIL  ES5     public/${file}`);
      console.log(`      -> ${err.message}（line ${err.loc ? err.loc.line : '?'} col ${err.loc ? err.loc.column : '?'}）`);
    }
  }
}

if (!files.length) {
  console.error('[check-compat] public/ 下没有 .js 文件');
  process.exit(2);
}

console.log(failed
  ? '\n[check-compat] 存在不兼容语法，请修复后重试。'
  : `\n[check-compat] 全部通过：${files.length} 个文件 ES2018 OK${ES5_EXTRA.size ? '，桥接层 ES5 OK' : ''}。`);
process.exit(failed ? 1 : 0);
