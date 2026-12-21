'use strict';

const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { resolveAuthor, homepageCoverExclude } = require('./site-config');

const ROOT = path.join(__dirname, '..');

/** Public Pages hashtags: drop anything outside this list rather than inventing labels. */
const ALLOWED_STORY_TAGS = ['去過', '想去', '渡假', '吃', '人物', '整理'];

function normalizeStoryTags(raw) {
  const allowed = new Set(ALLOWED_STORY_TAGS);
  const seen = new Set();
  const out = [];
  String(raw || '').split(',').forEach((token) => {
    const t = String(token || '').trim();
    if (!t || !allowed.has(t) || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  });
  return out.join(',');
}

/** CRLF / lone CR → LF so a trailing \\r never leaks into the last CSV field. */
function normalizeCsvText(content) {
  return String(content).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function stripCarriageReturns(value) {
  return typeof value === 'string' ? value.replace(/\r/g, '') : value;
}

function normalizeCsvRow(row) {
  const out = {};
  Object.keys(row || {}).forEach((key) => {
    out[stripCarriageReturns(key)] = stripCarriageReturns(row[key]);
  });
  return out;
}

function readCsvFile(filePath) {
  const content = normalizeCsvText(fs.readFileSync(filePath, 'utf8'));
  return parse(content, { columns: true, skip_empty_lines: true, relax_quotes: true, relax_column_count: true })
    .map(normalizeCsvRow);
}

/** Rewrite CR/CRLF in a CSV file to LF. Returns true when the file changed. */
function normalizeCsvFileNewlines(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath);
  if (!raw.includes(0x0d)) return false;
  fs.writeFileSync(filePath, normalizeCsvText(raw.toString('utf8')), 'utf8');
  return true;
}

function dataCsvPaths() {
  const files = [
    path.join(ROOT, 'data', 'stories.csv'),
    path.join(ROOT, 'data', 'landmarks.csv'),
    path.join(ROOT, 'data', 'collections.csv'),
    path.join(ROOT, 'data', 'routes.csv'),
    path.join(ROOT, 'data', 'views.csv'),
    path.join(ROOT, 'listmap - stories.csv'),
    path.join(ROOT, 'listmap - landmarks.csv'),
  ];
  return files.filter((filePath) => fs.existsSync(filePath));
}

function normalizeDataCsvNewlines() {
  return dataCsvPaths().filter((filePath) => normalizeCsvFileNewlines(filePath));
}

function findCsvCarriageReturns(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const buf = fs.readFileSync(filePath);
  const lines = [];
  let line = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0d) lines.push(line);
    else if (buf[i] === 0x0a) line += 1;
  }
  return lines;
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsvFile(filename, rows, columns) {
  const filePath = path.join(ROOT, 'data', filename);
  const header = columns || (rows.length ? Object.keys(rows[0]) : []);
  const content = [
    header.map(csvEscape).join(','),
    ...rows.map(row => header.map(column => csvEscape(row[column])).join(','))
  ].join('\n') + '\n';
  fs.writeFileSync(filePath, content, 'utf8');
}

function updateCsvRow(filename, key, keyValue, row, columns) {
  const filePath = path.join(ROOT, 'data', filename);
  if (!fs.existsSync(filePath)) return false;
  const rows = readCsv(filename);
  const index = rows.findIndex(item => String(item[key]) === String(keyValue));
  if (index === -1) return false;
  rows[index] = { ...rows[index], ...row };
  writeCsvFile(filename, rows, columns);
  return true;
}

function appendCsvRow(filename, row, columns) {
  const filePath = path.join(ROOT, 'data', filename);
  const rows = fs.existsSync(filePath) ? readCsv(filename) : [];
  rows.push(row);
  writeCsvFile(filename, rows, columns);
}

function softDeleteCsvRow(filename, key, keyValue, columns) {
  const filePath = path.join(ROOT, 'data', filename);
  if (!fs.existsSync(filePath)) return false;
  const rows = readCsv(filename);
  const index = rows.findIndex(item => String(item[key]) === String(keyValue));
  if (index === -1) return false;
  rows[index].is_delete = '1';
  writeCsvFile(filename, rows, columns || Object.keys(rows[0]));
  return true;
}

function readCsv(filename) {
  return readCsvFile(path.join(ROOT, 'data', filename));
}

function toStory(r) {
  return {
    story_id: String(r.story_id || ''),
    collection_id: r.storyBook_id || r.collection_id || '',
    title: r.title || '',
    type: r.type || '',
    link: r.link || '',
    author: resolveAuthor(r.author || ''),
    what: r.what || r.type || '',
    where: r.where || '',
    avatar: r.avatar || '',
    tags: normalizeStoryTags(r.tags),
    thumbnail: r.thumbnail || '',
    language: r.language || '',
    visibility: r.visibility || '',
    created_at: r.created_at || '',
    start_date: r.start_date || '',
    end_date: r.end_date || '',
    contributor: r.contributor || '',
  };
}

function toLandmark(r) {
  return {
    landmark_id: String(r.landmark_id || ''),
    story_id: String(r.story_id || ''),
    name: r.name || '',
    lat: r.lat,
    lng: r.lng,
    content: r.notes || r.content || '',
    link: r.link || '',
    address: r.address || '',
    tags: r.tags || '',
    contributor: r.contributor || '',
    bounds: r.bounds || '',
    geojson_file: r.geojson_file || '',
  };
}

function mergeCsv(mainFile, extraFile, mapFn) {
  const mainRows = readCsvFile(mainFile)
    .filter(r => r.is_delete !== '1')
    .map(mapFn);

  if (mainFile !== extraFile && fs.existsSync(extraFile)) {
    const extraRows = readCsvFile(extraFile)
      .filter(r => r.is_delete !== '1')
      .map(mapFn);
    return [...mainRows, ...extraRows];
  }
  return mainRows;
}

function readStories() {
  const realFile = path.join(ROOT, 'listmap - stories.csv');
  const extraFile = path.join(ROOT, 'data', 'stories.csv');
  const mainFile = fs.existsSync(realFile) ? realFile : extraFile;
  return mergeCsv(mainFile, extraFile, toStory);
}

function readLandmarks() {
  const realFile = path.join(ROOT, 'listmap - landmarks.csv');
  const extraFile = path.join(ROOT, 'data', 'landmarks.csv');
  const mainFile = fs.existsSync(realFile) ? realFile : extraFile;
  return mergeCsv(mainFile, extraFile, toLandmark);
}

function readCollections() {
  const filePath = path.join(ROOT, 'data', 'collections.csv');
  if (!fs.existsSync(filePath)) return [];
  return readCsvFile(filePath);
}

function readRoutes() {
  const filePath = path.join(ROOT, 'data', 'routes.csv');
  if (!fs.existsSync(filePath)) return [];
  return readCsvFile(filePath);
}

function isPublicRow(row) {
  return !row.visibility || row.visibility === 'public';
}

const HOMEPAGE_COVER_NAME = /^cover-[a-z0-9-]+\.jpg$/;

/**
 * Cover path the homepage may show for a story, or '' for the no-image card.
 * All rules must hold: public, own folder, cover-*.jpg name, file exists,
 * exact CREDITS.md table row, and not on the exclude list.
 */
function homepageCover(story, options) {
  const opts = options || {};
  const exclude = opts.exclude || homepageCoverExclude();
  const root = opts.root || ROOT;
  const id = String((story && story.story_id) || '');
  if (!id || story.visibility !== 'public') return '';
  if (exclude.map(String).includes(id)) return '';
  const thumbnail = String(story.thumbnail || '');
  const prefix = 'images/stories/' + id + '/';
  if (!thumbnail.startsWith(prefix)) return '';
  const name = thumbnail.slice(prefix.length);
  if (!HOMEPAGE_COVER_NAME.test(name)) return '';
  if (!fs.existsSync(path.join(root, thumbnail))) return '';
  const creditsFile = path.join(root, 'images', 'stories', id, 'CREDITS.md');
  if (!fs.existsSync(creditsFile)) return '';
  const credited = fs.readFileSync(creditsFile, 'utf8')
    .split(/\r?\n/)
    .some(line => line.startsWith('| ' + name + ' |'));
  return credited ? thumbnail : '';
}

function buildStaticPayload() {
  const stories = readStories().filter(isPublicRow).map(story => Object.assign({}, story, {
    homepage_cover: homepageCover(story),
  }));
  const publicStoryIds = new Set(stories.map(story => story.story_id));
  const landmarks = readLandmarks()
    .filter(landmark => publicStoryIds.has(landmark.story_id))
    .map(function(lm) {
    if (!lm.geojson_file) return lm;
    const geoPath = path.join(ROOT, 'data', 'areas', lm.geojson_file);
    if (!fs.existsSync(geoPath)) return lm;
    try {
      const copy = Object.assign({}, lm);
      copy.geojson = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
      return copy;
    } catch (e) {
      return lm;
    }
  });
  return {
    stories,
    landmarks,
    collections: readCollections().filter(isPublicRow),
    routes: readRoutes().filter(route => publicStoryIds.has(String(route.story_id || ''))),
  };
}

module.exports = {
  ROOT,
  ALLOWED_STORY_TAGS,
  normalizeStoryTags,
  normalizeCsvText,
  normalizeCsvFileNewlines,
  normalizeDataCsvNewlines,
  findCsvCarriageReturns,
  dataCsvPaths,
  isPublicRow,
  homepageCover,
  readCsv,
  readCsvFile,
  readStories,
  readLandmarks,
  readCollections,
  readRoutes,
  writeCsvFile,
  updateCsvRow,
  appendCsvRow,
  softDeleteCsvRow,
  buildStaticPayload,
};
