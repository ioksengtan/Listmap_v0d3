// Every story (and any landmark that names a contributor) must credit exactly "ioksengtan".
// Model names, tool names and real names must never be shown publicly.
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, readCsv, dataCsvPaths, findCsvCarriageReturns } = require('./csv-data');
const ALLOWED = 'ioksengtan';
const bad = [];
function rows(file) {
  return readCsv(file).filter((r) => r.story_id || r.landmark_id);
}
dataCsvPaths().forEach((filePath) => {
  const lines = findCsvCarriageReturns(filePath);
  if (lines.length) bad.push(path.relative(ROOT, filePath) + ' contains CR (\\r) on line(s) ' + lines.slice(0, 20).join(', '));
});
function scanRawCr(filePath, label) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.includes('\r')) bad.push(label + ' contains CR (\\r)');
}
for (const r of rows('stories.csv')) {
  if (r.contributor !== ALLOWED) bad.push(`stories.csv story ${r.story_id}: contributor=${JSON.stringify(r.contributor)}`);
}
for (const r of rows('landmarks.csv')) {
  if (r.contributor && r.contributor !== ALLOWED) bad.push(`landmarks.csv landmark ${r.landmark_id}: contributor=${JSON.stringify(r.contributor)}`);
}
function scan(obj, where) {
  if (typeof obj === 'string') {
    if (obj.includes('\r')) bad.push(`${where} contains CR (\\r): ${JSON.stringify(obj)}`);
    return;
  }
  if (Array.isArray(obj)) return obj.forEach((x, i) => scan(x, `${where}[${i}]`));
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'contributor' && typeof v === 'string' && v !== '' && v !== ALLOWED) bad.push(`${where}.contributor=${JSON.stringify(v)}`);
      else scan(v, `${where}.${k}`);
    }
  }
}
const storyDir = path.join(ROOT, 'data', 'stories');
if (fs.existsSync(storyDir)) for (const f of fs.readdirSync(storyDir).filter((f) => f.endsWith('.json'))) {
  const p = path.join(storyDir, f);
  scanRawCr(p, `data/stories/${f}`);
  scan(JSON.parse(fs.readFileSync(p, 'utf8')), `data/stories/${f}`);
}
for (const f of ['static.json', 'story-i18n.json']) {
  const p = path.join(ROOT, 'data', f);
  if (fs.existsSync(p)) {
    scanRawCr(p, `data/${f}`);
    scan(JSON.parse(fs.readFileSync(p, 'utf8')), `data/${f}`);
  }
}
if (bad.length) {
  console.error(`Contributor / CSV newline check failed. Found ${bad.length} violation(s):\n` + bad.slice(0, 50).join('\n'));
  process.exit(1);
}
console.log('test-contributor: all contributors are ioksengtan');
