'use strict';
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

module.exports = {
  ROOT,
  PUBLIC: path.join(ROOT, 'public'),
  DATA: path.join(ROOT, 'data'),
  CACHE: path.join(ROOT, 'cache'),
  IMG_CACHE: path.join(ROOT, 'cache', 'images'),
  TRANSLATE_CACHE_FILE: path.join(ROOT, 'cache', 'translate.json'),

  PORT: Number(process.env.PORT || 8787),
  HOST: process.env.HOST || '0.0.0.0',
  WYVERN_API: (process.env.WYVERN_API || 'https://api.wyvern.chat').replace(/\/+$/, ''),
  TAVERN_HOST: process.env.TAVERN_HOST || '127.0.0.1',  // SillyTavern 反代目标
  TAVERN_PORT: Number(process.env.TAVERN_PORT || 8788), // tavern/config.yaml 的 port
  SHARECODE: process.env.SHARECODE || '7Q3OWHHXMW',     // 访问分享码：/api/tavern/enter 校验后种 yk_tavern_share cookie
  DEBUG: process.env.DEBUG === '1',

  MAX_LIST_LIMIT: 24,
  REQUEST_TIMEOUT: 22000,
  TRANSLATE_CACHE_MAX: 6000,
  IMAGE_CACHE_MAX: 300,
  IMAGE_DISK_CACHE_MAX: 600,
  IMAGE_MAX_BYTES: 8 * 1024 * 1024,
};
