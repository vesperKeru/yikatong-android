'use strict';
const { WYVERN_API, MAX_LIST_LIMIT } = require('./config');
const { getJson } = require('./http');
const { isAdultTag } = require('./tags-zh');

// 严格白名单：绝不转发 secrets / secretFields / moderation_events 等内部字段。
const FULL_FIELDS = [
  'id', 'name', 'chat_name', 'avatar', 'avatar_transparent', 'backgroundURL',
  'tagline', 'description', 'personality', 'scenario', 'first_mes', 'mes_example',
  'creator_notes', 'character_note', 'visual_description', 'alternate_greetings',
  'tags', 'community_tags', 'rating', 'likes', 'token_count', 'npc_count',
  'created_at', 'updated_at', 'wyldfire_code', 'pronouns', 'gallery',
];

function creatorSummary(creator) {
  if (!creator || typeof creator !== 'object') return null;
  return {
    uid: creator.uid || creator._id || '',
    displayName: creator.displayName || '',
    photoURL: creator.photoURL || '',
    verified_creator: Boolean(creator.verified_creator),
  };
}

function allTags(card) {
  return [...new Set([...(Array.isArray(card.tags) ? card.tags : []), ...(Array.isArray(card.community_tags) ? card.community_tags : [])])].filter(Boolean);
}

function isAdultCard(card) {
  if (['nsfw', 'explicit', 'mature', 'questionable', 'adult'].includes(String(card.rating || '').toLowerCase())) return true;
  return allTags(card).some(isAdultTag);
}

function fullCard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const key of FULL_FIELDS) {
    if (raw[key] !== undefined && raw[key] !== null) out[key] = raw[key];
  }
  out.id = out.id || raw._id || '';
  out.creator = creatorSummary(raw.creator);
  out.tags = Array.isArray(raw.tags) ? raw.tags.filter((x) => typeof x === 'string') : [];
  out.community_tags = Array.isArray(raw.community_tags) ? raw.community_tags.filter((x) => typeof x === 'string') : [];
  out.alternate_greetings = Array.isArray(raw.alternate_greetings) ? raw.alternate_greetings.filter((x) => typeof x === 'string') : [];
  out.gallery = Array.isArray(raw.gallery) ? raw.gallery.slice(0, 12) : [];
  out.is_adult = isAdultCard(raw);
  return out;
}

function slimCard(raw) {
  const full = fullCard(raw);
  if (!full) return null;
  const snippet = String(full.description || full.tagline || full.first_mes || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  return {
    id: full.id,
    name: full.name || '',
    chat_name: full.chat_name || '',
    avatar: full.avatar || '',
    backgroundURL: full.backgroundURL || '',
    tagline: full.tagline || '',
    snippet,
    tags: full.tags.slice(0, 8),
    community_tags: full.community_tags.slice(0, 4),
    rating: full.rating || 'none',
    likes: Number(full.likes) || 0,
    token_count: Number(full.token_count) || 0,
    npc_count: Number(full.npc_count) || 0,
    created_at: full.created_at || '',
    updated_at: full.updated_at || '',
    creator: full.creator,
    wyldfire_code: full.wyldfire_code || '',
    is_adult: full.is_adult,
  };
}

function buildSearchUrl(params) {
  const url = new URL(`${WYVERN_API}/exploreSearch/characters`);
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(MAX_LIST_LIMIT, Math.max(1, Number(params.limit) || 24));
  url.searchParams.set('page', String(page));
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('sort', params.sort === 'popular' ? 'popular' : 'created_at');
  url.searchParams.set('order', params.order === 'asc' ? 'asc' : 'desc');
  if (params.q) url.searchParams.set('q', String(params.q).slice(0, 120));
  if (params.tags) url.searchParams.set('tags', String(params.tags).slice(0, 300));
  return url.toString();
}

async function fetchCards(params = {}) {
  const data = await getJson(buildSearchUrl(params));
  const results = Array.isArray(data.results) ? data.results.map(slimCard).filter(Boolean) : [];
  return {
    results,
    total: Number(data.total) || results.length,
    unfilteredCount: Number(data.unfilteredCount) || 0,
    page: Number(data.page) || Number(params.page) || 1,
    totalPages: Number(data.totalPages) || 1,
    hasMore: Boolean(data.hasMore),
    source: 'live',
  };
}

async function fetchCard(id) {
  const url = `${WYVERN_API}/characters/${encodeURIComponent(id)}`;
  const data = await getJson(url);
  return fullCard(data);
}

async function fetchTags() {
  const data = await getJson(`${WYVERN_API}/exploreSearch/tags?type=characters`);
  return Array.isArray(data.tags) ? data.tags : [];
}

module.exports = { FULL_FIELDS, fullCard, slimCard, fetchCards, fetchCard, fetchTags, allTags, isAdultCard };
