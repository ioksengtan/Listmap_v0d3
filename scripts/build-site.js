#!/usr/bin/env node
'use strict';

/**
 * Assemble _site/ from an explicit allowlist of files the public Pages site fetches.
 * Source files with internal/private rows are not copied; a filtered public copy is written instead.
 */

const fs = require('fs');
const path = require('path');
const { ROOT, readStories, readCsv } = require('./csv-data');

const SITE = path.join(ROOT, '_site');

/** Public root HTML pages. */
const ROOT_HTML = [
  'index.html',
  'about.html',
  'blog.html',
  'storybook.html',
  'manhole.html',
  'daily-five.html',
  'station-stamps.html',
  'game.html',
  'globe.html',
  'gomoku.html',
  'landmark-guesser.html',
  'route-challenge.html',
  'tokyo-prep.html',
  'gacha.html',
];

const ROOT_META = ['sitemap.xml', 'robots.txt', 'favicon.ico'];

/** Stylesheets referenced by those pages (link rel=stylesheet). */
const CSS_FILES = ['css/index.css', 'css/about.css', 'css/blog.css', 'css/header.css', 'css/map-split.css', 'css/storybook.css', 'css/manhole.css', 'css/station-stamps.css', 'css/daily-five.css', 'css/story-timeline.css', 'css/tokyo-prep.css', 'css/hsinchu-mrt.css', 'css/gacha.css'];

/**
 * Scripts referenced by index, about, blog, story pages, and the games.
 * Editor, finder, and vendor Leaflet sources are not in this list.
 */
const JS_FILES = [
  'js/about.js',
  'js/blog.js',
  'js/hsinchu-mrt-overlay.js',
  'js/energy-layer.js',
  'js/index.js',
  'js/language.js',
  'js/leaflet-arrowheads.js',
  'js/leaflet.geometryutil.js',
  'js/map-core.js',
  'js/map.js',
  'js/markdown.js',
  'js/storybook.js',
  'js/manhole.js',
  'js/daily-five.js',
  'js/collection-data.js',
  'js/station-stamps.js',
  'js/mdpp.js',
  'js/mdppParser.js',
  'js/static-data.js',
  'js/story-timeline-core.js',
  'js/story-timeline.js',
  'js/story-timeline-hub.js',
  'js/ui_engine.js',
  'js/variable_engine.js',
  'js/tokyo-prep-data.js',
  'js/tokyo-prep.js',
  'js/gacha.js',
];

/** Experiment pages and the JSON they fetch. */
const EXP_FILES = [
  'exp/index.html',
  'exp/footprint-map.html',
  'exp/flower-energy.html',
  'exp/map-flower.html',
  'exp/collection-draft.html',
  'exp/quiz-listmap.html',
  'exp/route-game.html',
  'exp/area_energy.json',
  'exp/demo-flower.json',
  'exp/areas.json',
  'exp/story_areas.json',
  'exp/quiz-listmap-places.json',
  'exp/route-game-data/nodes.json',
  'exp/route-game-data/README.md',
  'exp/jr-station-stamps.html',
  'exp/jr-station-stamps-data/README.md',
  'exp/jr-station-stamps-data/network.json',
  'exp/jr-station-stamps-data/missions.json',
  'exp/jr-station-stamps-data/cities.json',
  'exp/jr-station-stamps-data/prefectures.json',
  'exp/jr-station-stamps-data/station-prefectures.json',
  'exp/jr-station-stamps-data/engine.js',
  'exp/timeline-map.html',
  'exp/timeline-map-data/points.json',
  'exp/timeline-map-data/README.md',
  'exp/xinglu/index.html',
  'exp/xinglu/xinglu.css',
  'exp/xinglu/xinglu-core.js',
  'exp/xinglu/xinglu.js',
  'exp/xinglu/xinglu-bank.json',
  'exp/xinglu/assets/manifest.json',
  'exp/xinglu/assets/cards/card-back.png',
  'exp/xinglu/assets/cards/card-back@2x.png',
  'exp/xinglu/assets/cards/challenge-01.png',
  'exp/xinglu/assets/cards/challenge-01@2x.png',
  'exp/xinglu/assets/cards/challenge-02.png',
  'exp/xinglu/assets/cards/challenge-02@2x.png',
  'exp/xinglu/assets/cards/challenge-03.png',
  'exp/xinglu/assets/cards/challenge-03@2x.png',
  'exp/xinglu/assets/cards/challenge-04.png',
  'exp/xinglu/assets/cards/challenge-04@2x.png',
  'exp/xinglu/assets/cards/challenge-05.png',
  'exp/xinglu/assets/cards/challenge-05@2x.png',
  'exp/xinglu/assets/cards/challenge-06.png',
  'exp/xinglu/assets/cards/challenge-06@2x.png',
  'exp/xinglu/assets/cards/challenge-07.png',
  'exp/xinglu/assets/cards/challenge-07@2x.png',
  'exp/xinglu/assets/cards/challenge-08.png',
  'exp/xinglu/assets/cards/challenge-08@2x.png',
  'exp/xinglu/assets/cards/challenge-frame.png',
  'exp/xinglu/assets/cards/challenge-frame@2x.png',
  'exp/xinglu/assets/cards/penalty-01.png',
  'exp/xinglu/assets/cards/penalty-01@2x.png',
  'exp/xinglu/assets/cards/penalty-02.png',
  'exp/xinglu/assets/cards/penalty-02@2x.png',
  'exp/xinglu/assets/cards/penalty-03.png',
  'exp/xinglu/assets/cards/penalty-03@2x.png',
  'exp/xinglu/assets/cards/penalty-04.png',
  'exp/xinglu/assets/cards/penalty-04@2x.png',
  'exp/xinglu/assets/cards/penalty-05.png',
  'exp/xinglu/assets/cards/penalty-05@2x.png',
  'exp/xinglu/assets/cards/penalty-06.png',
  'exp/xinglu/assets/cards/penalty-06@2x.png',
  'exp/xinglu/assets/cards/penalty-frame.png',
  'exp/xinglu/assets/cards/penalty-frame@2x.png',
  'exp/xinglu/assets/cards/transit-card.png',
  'exp/xinglu/assets/cards/transit-card@2x.png',
  'exp/xinglu/assets/sprites/player-down-1.png',
  'exp/xinglu/assets/sprites/player-down-1@2x.png',
  'exp/xinglu/assets/sprites/player-down-2.png',
  'exp/xinglu/assets/sprites/player-down-2@2x.png',
  'exp/xinglu/assets/sprites/player-down-3.png',
  'exp/xinglu/assets/sprites/player-down-3@2x.png',
  'exp/xinglu/assets/sprites/player-left-1.png',
  'exp/xinglu/assets/sprites/player-left-1@2x.png',
  'exp/xinglu/assets/sprites/player-left-2.png',
  'exp/xinglu/assets/sprites/player-left-2@2x.png',
  'exp/xinglu/assets/sprites/player-left-3.png',
  'exp/xinglu/assets/sprites/player-left-3@2x.png',
  'exp/xinglu/assets/sprites/player-right-1.png',
  'exp/xinglu/assets/sprites/player-right-1@2x.png',
  'exp/xinglu/assets/sprites/player-right-2.png',
  'exp/xinglu/assets/sprites/player-right-2@2x.png',
  'exp/xinglu/assets/sprites/player-right-3.png',
  'exp/xinglu/assets/sprites/player-right-3@2x.png',
  'exp/xinglu/assets/sprites/player-up-1.png',
  'exp/xinglu/assets/sprites/player-up-1@2x.png',
  'exp/xinglu/assets/sprites/player-up-2.png',
  'exp/xinglu/assets/sprites/player-up-2@2x.png',
  'exp/xinglu/assets/sprites/player-up-3.png',
  'exp/xinglu/assets/sprites/player-up-3@2x.png',
  'exp/xinglu/assets/stations/station-211150-nezu-shrine-cleared.png',
  'exp/xinglu/assets/stations/station-211150-nezu-shrine-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211150-nezu-shrine-locked.png',
  'exp/xinglu/assets/stations/station-211150-nezu-shrine-locked@2x.png',
  'exp/xinglu/assets/stations/station-211151-yanaka-ginza-cleared.png',
  'exp/xinglu/assets/stations/station-211151-yanaka-ginza-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211151-yanaka-ginza-locked.png',
  'exp/xinglu/assets/stations/station-211151-yanaka-ginza-locked@2x.png',
  'exp/xinglu/assets/stations/station-211152-sugamo-jizo-cleared.png',
  'exp/xinglu/assets/stations/station-211152-sugamo-jizo-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211152-sugamo-jizo-locked.png',
  'exp/xinglu/assets/stations/station-211152-sugamo-jizo-locked@2x.png',
  'exp/xinglu/assets/stations/station-211158-togoshi-ginza-cleared.png',
  'exp/xinglu/assets/stations/station-211158-togoshi-ginza-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211158-togoshi-ginza-locked.png',
  'exp/xinglu/assets/stations/station-211158-togoshi-ginza-locked@2x.png',
  'exp/xinglu/assets/stations/station-211159-kagurazaka-cleared.png',
  'exp/xinglu/assets/stations/station-211159-kagurazaka-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211159-kagurazaka-locked.png',
  'exp/xinglu/assets/stations/station-211159-kagurazaka-locked@2x.png',
  'exp/xinglu/assets/stations/station-211161-kiyosumi-shirakawa-cleared.png',
  'exp/xinglu/assets/stations/station-211161-kiyosumi-shirakawa-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211161-kiyosumi-shirakawa-locked.png',
  'exp/xinglu/assets/stations/station-211161-kiyosumi-shirakawa-locked@2x.png',
  'exp/xinglu/assets/stations/station-211164-tsukishima-cleared.png',
  'exp/xinglu/assets/stations/station-211164-tsukishima-cleared@2x.png',
  'exp/xinglu/assets/stations/station-211164-tsukishima-locked.png',
  'exp/xinglu/assets/stations/station-211164-tsukishima-locked@2x.png',
  'exp/xinglu/assets/title/title.png',
  'exp/xinglu/assets/title/title@2x.png',
  'exp/xinglu-open/index.html',
  'exp/xinglu-open/xinglu-open.css',
  'exp/xinglu-open/xinglu-open-core.js',
  'exp/xinglu-open/xinglu-open.js',
  'exp/xinglu-open/exclusions.json',
  'exp/xinglu-open/assets/album/album-page.png',
  'exp/xinglu-open/assets/album/album-page@2x.png',
  'exp/xinglu-open/assets/album/album-taipei-empty.png',
  'exp/xinglu-open/assets/album/album-taipei-empty@2x.png',
  'exp/xinglu-open/assets/album/tab-active.png',
  'exp/xinglu-open/assets/album/tab-active@2x.png',
  'exp/xinglu-open/assets/album/tab-inactive.png',
  'exp/xinglu-open/assets/album/tab-inactive@2x.png',
  'exp/xinglu-open/assets/album/tab-taipei.png',
  'exp/xinglu-open/assets/album/tab-taipei@2x.png',
  'exp/xinglu-open/assets/album/tab-tokyo.png',
  'exp/xinglu-open/assets/album/tab-tokyo@2x.png',
  'exp/xinglu-open/assets/badges/region-complete.png',
  'exp/xinglu-open/assets/badges/region-complete@2x.png',
  'exp/xinglu-open/assets/frames/manhole-collected.png',
  'exp/xinglu-open/assets/frames/manhole-collected@2x.png',
  'exp/xinglu-open/assets/frames/manhole-empty.png',
  'exp/xinglu-open/assets/frames/manhole-empty@2x.png',
  'exp/xinglu-open/assets/frames/stamp-collected.png',
  'exp/xinglu-open/assets/frames/stamp-collected@2x.png',
  'exp/xinglu-open/assets/frames/stamp-empty.png',
  'exp/xinglu-open/assets/frames/stamp-empty@2x.png',
  'exp/xinglu-open/assets/markers/event.png',
  'exp/xinglu-open/assets/markers/event@2x.png',
  'exp/xinglu-open/assets/markers/quest-active.png',
  'exp/xinglu-open/assets/markers/quest-active@2x.png',
  'exp/xinglu-open/assets/markers/unexplored.png',
  'exp/xinglu-open/assets/markers/unexplored@2x.png',
  'exp/xinglu-open/assets/markers/visited.png',
  'exp/xinglu-open/assets/markers/visited@2x.png',
];

/**
 * Runtime data copied as-is (already compiled to the public payload, or public geometry).
 * us_states.geojson is omitted: only internal story 1011 references it.
 */
const DATA_FILES = [
  'data/static.json',
  'data/storybook-cities.json',
  'data/manhole-covers.json',
  'data/station-stamps.json',
  'data/gacha-itineraries.json',
  'data/site-config.json',
  'data/story-i18n.json',
  'data/regions/tokyo_metro.geojson',
  'data/boundaries/taiwan-counties.geojson',
  'data/boundaries/japan-prefectures.geojson',
  'data/boundaries/README.md',
  'data/areas/100262-brooklyn-bridge.geojson',
  'data/areas/100262-central-park-outer-loop.geojson',
  'data/areas/100262-central-park-reservoir.geojson',
  'data/areas/100262-high-line-to-battery.geojson',
  'data/areas/100262-riverside-to-cloisters.geojson',
  'data/areas/100262-roosevelt-island.geojson',
  'data/areas/100265-boston-marathon.geojson',
  'data/areas/100265-london-marathon-red.geojson',
  'data/areas/100399-hsinchu-mrt-fantasy.geojson',
  'data/areas/README.md',
  'data/timelines/README.md',
];

/** Share images and site icons: story fallback, homepage/blog preview, favicon, home-screen icon. */
const IMG_FILES = ['img/og-default.png', 'img/og-home.png', 'img/favicon-32.png', 'img/apple-touch-icon.png'];

function isNonPublicVisibility(value) {
  const v = String(value || '').trim();
  return v === 'internal' || v === 'private';
}

function nonPublicStoryIds() {
  const ids = new Set();
  readStories().forEach((story) => {
    if (isNonPublicVisibility(story.visibility)) ids.add(String(story.story_id));
  });
  return ids;
}

function nonPublicCollectionIds() {
  const ids = new Set();
  const rows = readCsv('collections.csv');
  rows.forEach((row) => {
    if (isNonPublicVisibility(row.visibility)) ids.add(String(row.collection_id));
  });
  return ids;
}

function findMatchingSectionEnd(html, openEnd) {
  const scanner = /<\/section>|<section\b/gi;
  scanner.lastIndex = openEnd;
  let depth = 1;
  let sm;
  while ((sm = scanner.exec(html))) {
    if (sm[0].charAt(1) === '/') {
      depth -= 1;
      if (depth === 0) return sm.index + sm[0].length;
    } else {
      depth += 1;
    }
  }
  return -1;
}

function stripSections(html, attr, ids) {
  if (!ids.size) return html;
  const openRe = new RegExp('<section\\b[^>]*\\b' + attr + '="([^"]+)"[^>]*>', 'gi');
  let out = '';
  let last = 0;
  let m;
  while ((m = openRe.exec(html))) {
    const start = m.index;
    const end = findMatchingSectionEnd(html, start + m[0].length);
    if (end === -1) break;
    if (ids.has(m[1])) {
      out += html.slice(last, start);
      last = end;
    }
    openRe.lastIndex = end;
  }
  out += html.slice(last);
  return out;
}

function stripNonPublicComments(html, storyIds) {
  if (!storyIds.size) return html;
  return html.replace(/<!--[\s\S]*?-->/g, (comment) => {
    const m = comment.match(/story_id\s*=\s*(\d+)/);
    if (m && storyIds.has(m[1])) return '';
    return comment;
  });
}

/** Published HTML drops internal/private story and collection sections. */
function publishHtml(html, storyIds, collectionIds) {
  let out = String(html || '').replace(/^\uFEFF/, '');
  out = stripSections(out, 'data-story-id', storyIds);
  out = stripSections(out, 'data-collection-id', collectionIds);
  out = stripNonPublicComments(out, storyIds);
  return out;
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function readHeader(relPath) {
  const first = fs.readFileSync(path.join(ROOT, relPath), 'utf8').split(/\r?\n/, 1)[0];
  return first.replace(/^\uFEFF/, '').split(',');
}

function isDeleted(row) {
  return String(row.is_delete || '') === '1';
}

function writeFilteredCsv(relPath, rows, columns) {
  const lines = [columns.join(',')];
  rows.forEach((row) => {
    lines.push(columns.map((column) => csvEscape(row[column])).join(','));
  });
  writeText(relPath, lines.join('\n') + '\n');
}

function ensureDir(rel) {
  fs.mkdirSync(path.dirname(path.join(SITE, rel)), { recursive: true });
}

function writeText(rel, text) {
  ensureDir(rel);
  fs.writeFileSync(path.join(SITE, rel), text);
}

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
    throw new Error('allowlist entry missing: ' + rel);
  }
  ensureDir(rel);
  fs.copyFileSync(src, path.join(SITE, rel));
}

function copyTree(relDir) {
  const abs = path.join(ROOT, relDir);
  const copied = [];
  function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const absEntry = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (dir === abs && relDir === 'images' && entry.name === 'station-stamps') return;
        walk(absEntry);
        return;
      }
      if (!entry.isFile()) return;
      const rel = path.relative(ROOT, absEntry).split(path.sep).join('/');
      copyFile(rel);
      copied.push(rel);
    });
  }
  walk(abs);
  return copied;
}

function filterStoryI18n(storyIds) {
  const rel = 'data/story-i18n.json';
  const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const data = JSON.parse(raw);
  let dropped = 0;
  Object.keys(data).forEach((key) => {
    if (storyIds.has(String(key))) {
      delete data[key];
      dropped += 1;
    }
  });
  if (dropped === 0) writeText(rel, raw.endsWith('\n') ? raw : raw + '\n');
  else writeText(rel, JSON.stringify(data, null, 2) + '\n');
  return dropped;
}

function assemble() {
  fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(SITE, { recursive: true });

  const storyIds = nonPublicStoryIds();
  const collectionIds = nonPublicCollectionIds();
  const copied = [];

  function take(rel) {
    copyFile(rel);
    copied.push(rel);
  }

  ROOT_HTML.forEach((rel) => {
    if (rel === 'blog.html') return;
    take(rel);
  });
  ROOT_META.forEach(take);
  CSS_FILES.forEach(take);
  JS_FILES.forEach(take);
  EXP_FILES.forEach(take);
  DATA_FILES.forEach((rel) => {
    if (rel === 'data/story-i18n.json') return;
    take(rel);
  });
  IMG_FILES.forEach(take);

  const blog = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8');
  writeText('blog.html', publishHtml(blog, storyIds, collectionIds));
  copied.push('blog.html');

  const storyPages = fs.readdirSync(path.join(ROOT, 'stories'))
    .filter((name) => /^\d+\.html$/.test(name))
    .sort();
  storyPages.forEach((name) => {
    const rel = 'stories/' + name;
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    writeText(rel, publishHtml(html, storyIds, collectionIds));
    copied.push(rel);
  });

  const storyJson = fs.readdirSync(path.join(ROOT, 'data', 'stories'))
    .filter((name) => /^\d+\.json$/.test(name))
    .sort();
  storyJson.forEach((name) => take('data/stories/' + name));

  const dailyFiveFiles = fs.readdirSync(path.join(ROOT, 'data', 'daily-five'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.json$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  take('data/daily-five/index.json');
  dailyFiveFiles.forEach((name) => take('data/daily-five/' + name));

  const imageFiles = copyTree('images');
  copied.push.apply(copied, imageFiles);
  const { stations } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/station-stamps.json'), 'utf8'));
  stations.forEach(({ slug }) => {
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('invalid station slug: ' + slug);
    take('images/station-stamps/' + slug + '/' + slug + '.webp');
    take('images/station-stamps/' + slug + '/' + slug + '-thumb.webp');
  });

  const i18nDropped = filterStoryI18n(storyIds);

  const storyColumns = readHeader('data/stories.csv');
  const storyRows = readCsv('stories.csv').filter((row) => {
    return !isDeleted(row) && !isNonPublicVisibility(row.visibility);
  });
  writeFilteredCsv('data/stories.csv', storyRows, storyColumns);

  const landmarkColumns = readHeader('data/landmarks.csv');
  const landmarkRows = readCsv('landmarks.csv').filter((row) => {
    return !isDeleted(row) && !storyIds.has(String(row.story_id || ''));
  });
  writeFilteredCsv('data/landmarks.csv', landmarkRows, landmarkColumns);

  const counts = countSite();
  const summary = {
    files: counts.files,
    directories: counts.directories,
    byTop: counts.byTop,
    nonPublicStoriesOmitted: [...storyIds].sort(),
    nonPublicCollectionsOmitted: [...collectionIds].sort(),
    storyCsvRows: storyRows.length,
    landmarkCsvRows: landmarkRows.length,
    storyI18nKeysDropped: i18nDropped,
    storyPages: storyPages.length,
    storyJson: storyJson.length,
    imageFiles: copied.filter((rel) => rel.startsWith('images/')).length,
  };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

function countSite() {
  const byTop = {};
  let files = 0;
  const dirs = new Set();
  function walk(abs, rel) {
    fs.readdirSync(abs, { withFileTypes: true }).forEach((entry) => {
      const childRel = rel ? rel + '/' + entry.name : entry.name;
      const childAbs = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        dirs.add(childRel);
        walk(childAbs, childRel);
        return;
      }
      if (!entry.isFile()) return;
      files += 1;
      const top = childRel.includes('/') ? childRel.split('/')[0] : '(root)';
      byTop[top] = (byTop[top] || 0) + 1;
    });
  }
  walk(SITE, '');
  return { files, directories: dirs.size, byTop };
}

if (require.main === module) {
  try {
    assemble();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  }
}

module.exports = {
  SITE,
  ROOT_HTML,
  CSS_FILES,
  JS_FILES,
  assemble,
  publishHtml,
  isNonPublicVisibility,
  nonPublicStoryIds,
};

