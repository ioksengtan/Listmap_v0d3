#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT } = require('./csv-data');
const { siteAuthor, CONFIG_REL, SITE_AUTHOR_TOKEN } = require('./site-config');
const { creditName } = require('./compile-og-images');

function assert(condition, message) {
  if (!condition) {
    console.error('FAIL: ' + message);
    process.exit(1);
  }
}

// Personal-name variants. Built from pieces so this file does not contain them.
const namePattern = new RegExp(
  ['y', 'u'].join('') + '[\\s\\-_.]*' + ['s', 'h', 'e', 'n', 'g'].join(''),
  'i'
);

const SKIP_DIR = new Set(['.git', 'node_modules']);
const TEXT_EXT = new Set([
  '.html', '.js', '.json', '.csv', '.xml', '.txt', '.ejs', '.css', '.svg', '.yml', '.yaml',
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
]);

function isDoc(rel) {
  return rel.endsWith('.md');
}

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else out.push(full);
  }
}

const files = [];
walk(ROOT, files);
const failures = [];

files.forEach(function (file) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const ext = path.extname(file).toLowerCase();
  if (!TEXT_EXT.has(ext) && ext !== '.md') return;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return;
  }
  if (!namePattern.test(text)) {
    namePattern.lastIndex = 0;
    return;
  }
  namePattern.lastIndex = 0;
  if (isDoc(rel)) return;
  const lines = [];
  text.split(/\n/).forEach(function (line, index) {
    if (namePattern.test(line)) lines.push(String(index + 1));
    namePattern.lastIndex = 0;
  });
  failures.push(rel + (lines.length ? ' (lines ' + lines.join(', ') + ')' : ''));
});

if (failures.length) {
  console.error('FAIL: owner personal name in served or public data:\n' + failures.join('\n'));
  process.exit(1);
}

const storiesCsv = fs.readFileSync(path.join(ROOT, 'data', 'stories.csv'), 'utf8');
assert(storiesCsv.includes(',' + SITE_AUTHOR_TOKEN + ','), 'owner rows keep the site-author token');
// The author column must use the token, not a copy of the display author.
// (The contributor column is required to be exactly the account name; see test-contributor.js.)
const { parse: parseCsv } = require('csv-parse/sync');
const authorRows = parseCsv(storiesCsv, { columns: true, relax_column_count: true, skip_empty_lines: true });
assert(authorRows.every(function (r) { return r.author !== siteAuthor(); }), 'stories.csv author column must not copy the display author');
assert(fs.existsSync(path.join(ROOT, CONFIG_REL)), 'site author config missing');
assert(creditName({ author: SITE_AUTHOR_TOKEN }) === siteAuthor(), 'share-image credit reads the site author');
assert(creditName({ author: siteAuthor() }) === siteAuthor(), 'share-image credit accepts the resolved site author');
assert(creditName({ author: 'Other Person' }) === 'Other Person', 'share-image credit keeps other authors');
assert(creditName({ author: '' }) === '', 'share-image credit does not invent an author');

const page = fs.readFileSync(path.join(ROOT, 'stories', '1024.html'), 'utf8');
assert(page.indexOf('"name": "' + siteAuthor() + '"') !== -1, 'story metadata names the configured author');

console.log('OK: served and public data do not contain the owner personal name');
