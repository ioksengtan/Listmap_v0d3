// Every story (and any landmark that names a contributor) must credit exactly "ioksengtan".
// Model names, tool names and real names must never be shown publicly.
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const ROOT = path.join(__dirname, '..');
const ALLOWED = 'ioksengtan';
const bad = [];
function rows(file) {
  return parse(fs.readFileSync(path.join(ROOT, 'data', file), 'utf8'), { columns: true, relax_column_count: true, skip_empty_lines: true })
    .filter((r) => r.story_id || r.landmark_id);
}
for (const r of rows('stories.csv')) {
  if (r.contributor !== ALLOWED) bad.push(`stories.csv story ${r.story_id}: contributor=${JSON.stringify(r.contributor)}`);
}
for (const r of rows('landmarks.csv')) {
  if (r.contributor && r.contributor !== ALLOWED) bad.push(`landmarks.csv landmark ${r.landmark_id}: contributor=${JSON.stringify(r.contributor)}`);
}
function scan(obj, where) {
  if (Array.isArray(obj)) return obj.forEach((x, i) => scan(x, `${where}[${i}]`));
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'contributor' && typeof v === 'string' && v !== '' && v !== ALLOWED) bad.push(`${where}.contributor=${JSON.stringify(v)}`);
      else scan(v, `${where}.${k}`);
    }
  }
}
const storyDir = path.join(ROOT, 'data', 'stories');
if (fs.existsSync(storyDir)) for (const f of fs.readdirSync(storyDir).filter((f) => f.endsWith('.json'))) scan(JSON.parse(fs.readFileSync(path.join(storyDir, f), 'utf8')), `data/stories/${f}`);
for (const f of ['static.json', 'story-i18n.json']) {
  const p = path.join(ROOT, 'data', f);
  if (fs.existsSync(p)) scan(JSON.parse(fs.readFileSync(p, 'utf8')), `data/${f}`);
}
if (bad.length) {
  console.error(`Contributor must be exactly "${ALLOWED}". Found ${bad.length} violation(s):\n` + bad.slice(0, 50).join('\n'));
  process.exit(1);
}
console.log('test-contributor: all contributors are ioksengtan');
