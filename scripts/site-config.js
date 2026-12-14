'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONFIG_REL = 'data/site-config.json';
const SITE_AUTHOR_TOKEN = '@site';

let cached = null;

function readSiteConfig() {
  if (cached) return cached;
  const file = path.join(ROOT, CONFIG_REL);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const author = String(cfg.author || '').trim();
  if (!author) throw new Error(CONFIG_REL + ' must set author');
  const exclude = cfg.homepageCoverExclude == null ? [] : cfg.homepageCoverExclude;
  if (!Array.isArray(exclude)) throw new Error(CONFIG_REL + ' homepageCoverExclude must be an array');
  cached = { author: author, homepageCoverExclude: exclude.map(id => String(id)) };
  return cached;
}

function siteAuthor() {
  return readSiteConfig().author;
}

/** Story ids whose cover must never be reused on the homepage. */
function homepageCoverExclude() {
  return readSiteConfig().homepageCoverExclude.slice();
}

/** Display name for a story author. `@site` is the only stored token. */
function resolveAuthor(raw) {
  const author = String(raw == null ? '' : raw);
  if (author.trim() === SITE_AUTHOR_TOKEN) return siteAuthor();
  return author;
}

/** Persist the site author as `@site` so the display name lives in one file. */
function authorForStorage(raw) {
  const author = String(raw == null ? '' : raw);
  const trimmed = author.trim();
  if (!trimmed) return '';
  if (trimmed === SITE_AUTHOR_TOKEN || trimmed === siteAuthor()) return SITE_AUTHOR_TOKEN;
  return author;
}

module.exports = {
  ROOT,
  CONFIG_REL,
  SITE_AUTHOR_TOKEN,
  readSiteConfig,
  siteAuthor,
  homepageCoverExclude,
  resolveAuthor,
  authorForStorage,
};
