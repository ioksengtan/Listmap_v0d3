#!/usr/bin/env node
'use strict';

/**
 * Fail the Pages build if _site would publish repo-private files,
 * if a published page points at a file that was not copied,
 * or if the home page and three story pages cannot load map data and images.
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, readStories } = require('./csv-data');

const SITE = path.join(ROOT, '_site');
const PAGES_ORIGIN = 'https://ioksengtan.github.io/Listmap_v0d3/';
const SMOKE_STORIES = ['100174', '100158', '100156'];
const FILE_EXT = /\.(?:html?|json|geojson|csv|png|jpe?g|gif|webp|svg|css|js|xml|txt|ico|webmanifest)$/i;

const failures = [];

function fail(message) {
  failures.push(message);
}

function walk(dir, rel, out) {
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const childRel = rel ? rel + '/' + entry.name : entry.name;
    const childAbs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.dirs.push(childRel);
      walk(childAbs, childRel, out);
      return;
    }
    if (entry.isFile()) out.files.push(childRel);
  });
}

function listSite() {
  const out = { files: [], dirs: [] };
  walk(SITE, '', out);
  return out;
}

function isAllowedReadme(rel) {
  if (rel.startsWith('images/') && rel.endsWith('/README.md')) return true;
  if (rel === 'data/boundaries/README.md' || rel === 'data/areas/README.md' || rel === 'data/timelines/README.md' || rel === 'exp/route-game-data/README.md' ||
    rel === 'exp/jr-station-stamps-data/README.md' || rel === 'exp/timeline-map-data/README.md') return true;
  return false;
}


function checkGoatCounter(listing) {
  const snippet = '<script data-goatcounter="https://ioksengtan.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>';
  listing.files.filter((rel) => /\.html?$/i.test(rel)).forEach((rel) => {
    const html = fs.readFileSync(path.join(SITE, rel), 'utf8');
    if (!html.includes(snippet)) {
      fail(rel + ' is missing the official GoatCounter snippet verbatim');
    }
    if (/googletagmanager|google-analytics|gtag\(/.test(html)) {
      fail(rel + ' still loads Google Analytics; public pages must use cookie-less GoatCounter only');
    }
  });
}

function checkAreaFiles(listing) {
  const areaDir = 'data/areas';
  if (!listing.dirs.includes(areaDir)) {
    fail('missing published directory ' + areaDir);
    return;
  }

  const source = { files: [], dirs: [] };
  walk(path.join(ROOT, areaDir), areaDir, source);
  const published = new Set(listing.files);
  source.files.forEach((rel) => {
    if (rel === areaDir + '/.gitkeep') return;
    if (!published.has(rel)) fail('missing published file ' + rel);
  });
}

function checkForbidden(listing) {
  const paths = listing.files.concat(listing.dirs);
  paths.forEach((rel) => {
    const base = rel.split('/').pop();
    if (rel === 'README.md' || rel === 'SPEC.md' || rel === 'PROJECT_CONTEXT.md' || rel === 'AGENTS.md' || rel === 'CLAUDE.md') {
      fail('published forbidden file ' + rel);
    }
    if (/(^|\/)README\.md$/i.test(rel) && !isAllowedReadme(rel)) {
      fail('published README.md outside credit notices: ' + rel);
    }
    if (base === 'package.json' || base === 'package-lock.json' || base === 'package.json.bak') {
      fail('published package manifest ' + rel);
    }
    if (rel === 'scripts' || rel.startsWith('scripts/')) fail('published scripts/ ' + rel);
    if (rel === '.github' || rel.startsWith('.github/')) fail('published .github ' + rel);
    if (rel === 'node_modules' || rel.startsWith('node_modules/')) fail('published node_modules ' + rel);
    if (rel === 'docs' || rel.startsWith('docs/')) fail('published docs/ ' + rel);
    if (/(^|\/)listmap - .+\.csv$/i.test(rel)) fail('published raw root CSV ' + rel);
    if (/^[^/]+\.csv$/i.test(rel)) fail('published CSV at site root ' + rel);
    if (rel === 'data/views.csv') fail('published data/views.csv (visitor log)');
    if (rel === 'app.js' || rel === 'SPEC.md' || rel === 'PROJECT_CONTEXT.md') fail('published ' + rel);
  });

  const nonPublic = new Set();
  readStories().forEach((story) => {
    const v = String(story.visibility || '').trim();
    if (v === 'internal' || v === 'private') nonPublic.add(String(story.story_id));
  });

  const storiesCsv = fs.readFileSync(path.join(SITE, 'data', 'stories.csv'), 'utf8');
  nonPublic.forEach((id) => {
    const row = new RegExp('(?:^|\\n)' + id + ',');
    if (row.test(storiesCsv)) fail('data/stories.csv still contains non-public story ' + id);
  });
  storiesCsv.split(/\n/).slice(1).forEach((line) => {
    if (!line) return;
    if (/(^|,)(internal|private)(,|$)/.test(line)) {
      fail('data/stories.csv published a non-public visibility: ' + line.slice(0, 80));
    }
  });

  const landmarks = fs.readFileSync(path.join(SITE, 'data', 'landmarks.csv'), 'utf8');
  nonPublic.forEach((id) => {
    const row = new RegExp('(?:^|\\n)\\d+,' + id + ',');
    if (row.test(landmarks)) fail('data/landmarks.csv still contains landmarks for non-public story ' + id);
  });

  const blog = fs.readFileSync(path.join(SITE, 'blog.html'), 'utf8');
  nonPublic.forEach((id) => {
    if (blog.includes('data-story-id="' + id + '"')) {
      fail('blog.html still contains non-public story section ' + id);
    }
  });

  const staticJson = JSON.parse(fs.readFileSync(path.join(SITE, 'data', 'static.json'), 'utf8'));
  (staticJson.stories || []).forEach((story) => {
    const v = String(story.visibility || '').trim();
    if (v === 'internal' || v === 'private') {
      fail('data/static.json contains non-public story ' + story.story_id);
    }
  });
  (staticJson.collections || []).forEach((collection) => {
    const v = String(collection.visibility || '').trim();
    if (v === 'internal' || v === 'private') {
      fail('data/static.json contains non-public collection ' + collection.collection_id);
    }
  });
}

function stripHtmlComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function stripJsComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function pageBaseUrl(relFile) {
  const site = new URL('http://site.local/');
  const page = new URL(relFile, site);
  const baseMatch = fs.readFileSync(path.join(SITE, relFile), 'utf8').match(/<base\b[^>]*href=(["'])([^"']+)\1/i);
  if (baseMatch) return new URL(baseMatch[2], page);
  return page;
}

function resolveRef(ref, baseUrl) {
  const raw = String(ref || '').trim();
  if (!raw || raw === '#') return null;
  let sameSite = raw;
  if (/^(https?:|\/\/)/i.test(raw)) {
    if (raw.startsWith(PAGES_ORIGIN)) sameSite = raw.slice(PAGES_ORIGIN.length);
    else return null;
  }
  if (/^(data:|javascript:|mailto:|tel:|sms:)/i.test(sameSite)) return null;
  const noHash = sameSite.split('#')[0].split('?')[0];
  if (!noHash) return null;
  let abs;
  try {
    abs = new URL(noHash, baseUrl);
  } catch (e) {
    return null;
  }
  if (abs.origin !== 'http://site.local' && abs.origin !== 'https://ioksengtan.github.io') return null;
  let pathname = decodeURIComponent(abs.pathname);
  if (pathname.startsWith('/Listmap_v0d3/')) pathname = pathname.slice('/Listmap_v0d3/'.length);
  else if (pathname.startsWith('/')) pathname = pathname.slice(1);
  if (!pathname || pathname.endsWith('/')) return null;
  return pathname;
}

function looksLikeLocalFile(value) {
  if (!value || /\s/.test(value) || /[${}*]/.test(value)) return false;
  if (/^(https?:|\/\/|data:|javascript:|mailto:|tel:)/i.test(value)) return false;
  if (!FILE_EXT.test(value)) return false;
  const base = value.split('/').pop();
  // Skip concatenation tails such as '.html' or '.json'.
  if (!base || base.charAt(0) === '.') return false;
  return true;
}

function quotedPaths(code) {
  const found = [];
  const callRe = /(?:fetch|\.getJSON|assetUrl)\(\s*(['"])([^'"]+)\1/g;
  let m;
  while ((m = callRe.exec(code))) {
    if (looksLikeLocalFile(m[2])) found.push(m[2]);
  }
  const quoteRe = /(['"])([^'"\\\n]{1,240})\1/g;
  while ((m = quoteRe.exec(code))) {
    if (looksLikeLocalFile(m[2])) found.push(m[2]);
  }
  return found;
}

const TEXT_EXT = new Set([
  '.html', '.js', '.json', '.csv', '.xml', '.txt', '.css', '.svg', '.md',
  '.yml', '.yaml', '.ejs', '.geojson', '.webmanifest',
]);

function checkNoPersonalName(listing) {
  // Built from pieces so this script does not itself contain the name.
  const needle = ['y', 'u'].join('') + '-' + ['s', 'h', 'e', 'n', 'g'].join('');
  listing.files.forEach((rel) => {
    if (!TEXT_EXT.has(path.extname(rel).toLowerCase())) return;
    const text = fs.readFileSync(path.join(SITE, rel), 'utf8');
    if (text.toLowerCase().indexOf(needle) !== -1) {
      fail('published text contains the owner personal name: ' + rel);
    }
  });
}

/** 每個實驗頁都要有 <link rel="icon">，而且指向的檔案有建進網站（避免瀏覽器改要 exp/favicon.ico 得到 404）。 */
function checkExpIcons(listing) {
  const present = new Set(listing.files);
  listing.files.filter((rel) => /^exp\/[^/]+\.html$/.test(rel)).forEach((rel) => {
    const head = (stripHtmlComments(fs.readFileSync(path.join(SITE, rel), 'utf8')).match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
    const links = head.match(/<link\b[^>]*>/gi) || [];
    const icon = links.find((l) => /\brel\s*=\s*["'](?:shortcut\s+)?icon["']/i.test(l));
    if (!icon) { fail(rel + ' has no <link rel="icon"> in <head>'); return; }
    const href = (icon.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1];
    const resolved = href && resolveRef(href, pageBaseUrl(rel));
    if (!resolved || !present.has(resolved)) fail(rel + ' icon points to a file that is not published: ' + href);
  });
}

function checkReferences(listing) {
  const present = new Set(listing.files);
  const htmlFiles = listing.files.filter((rel) => {
    if (!rel.endsWith('.html')) return false;
    if (rel === 'index.html' || rel === 'blog.html' || rel === 'about.html' || rel === 'storybook.html' || rel === 'manhole.html' || rel === 'station-stamps.html' || rel === 'daily-five.html' || rel === 'gacha.html') return true;
    if (rel.startsWith('stories/')) return true;
    if (rel.startsWith('exp/') && rel.endsWith('.html')) return true;
    if (rel === 'game.html' || rel === 'globe.html' || rel === 'gomoku.html' || rel === 'landmark-guesser.html' || rel === 'route-challenge.html' || rel === 'tokyo-prep.html') return true;
    return false;
  });

  const stationData = 'data/station-stamps.json';
  if (!present.has(stationData)) {
    fail('missing published file ' + stationData);
  } else {
    const { stations } = JSON.parse(fs.readFileSync(path.join(SITE, stationData), 'utf8'));
    const stampImages = new Set(stations.flatMap(({ image }) => [image.large, image.thumb]));
    for (const rel of stampImages) {
      if (!present.has(rel)) fail(stationData + ' references missing ' + rel);
    }
    for (const rel of listing.files.filter((file) => file.startsWith('images/station-stamps/'))) {
      if (!stampImages.has(rel)) fail('unlisted station stamp image published: ' + rel);
    }
  }

  function requirePath(from, ref, baseUrl) {
    const resolved = resolveRef(ref, baseUrl);
    if (!resolved) return;
    if (!present.has(resolved)) {
      fail(from + ' references missing ' + resolved + ' (from ' + ref + ')');
    }
  }

  htmlFiles.forEach((rel) => {
    const raw = fs.readFileSync(path.join(SITE, rel), 'utf8');
    const html = stripHtmlComments(raw);
    const baseUrl = pageBaseUrl(rel);
    const tagRe = /<([a-zA-Z0-9:-]+)\b([^>]*)>/g;
    let tag;
    while ((tag = tagRe.exec(html))) {
      const name = tag[1].toLowerCase();
      const attrs = tag[2];
      const attrRe = /([:@a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      const bag = {};
      let am;
      while ((am = attrRe.exec(attrs))) bag[am[1].toLowerCase()] = am[2] != null ? am[2] : am[3];
      if (name === 'base') continue;
      if (bag.src) requirePath(rel, bag.src, baseUrl);
      if (bag.href) requirePath(rel, bag.href, baseUrl);
      if (bag.poster) requirePath(rel, bag.poster, baseUrl);
      if (name === 'meta' && String(bag.property || '').toLowerCase() === 'og:image' && bag.content) {
        requirePath(rel, bag.content, baseUrl);
      }
    }

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let sm;
    while ((sm = scriptRe.exec(html))) {
      if (/\bsrc\s*=/i.test(sm[1])) continue;
      const code = stripJsComments(sm[2]);
      quotedPaths(code).forEach((ref) => requirePath(rel, ref, baseUrl));
    }

    const regionRe = /data-region="([^"]+)"/g;
    let rm;
    while ((rm = regionRe.exec(html))) {
      const regionFile = 'data/regions/' + rm[1] + '.geojson';
      if (!present.has(regionFile)) fail(rel + ' references missing ' + regionFile);
    }
  });

  const jsFiles = listing.files.filter((rel) => rel.startsWith('js/') && rel.endsWith('.js'));
  const rootBase = new URL('http://site.local/');
  jsFiles.forEach((rel) => {
    const code = stripJsComments(fs.readFileSync(path.join(SITE, rel), 'utf8'));
    quotedPaths(code).forEach((ref) => {
      const resolved = resolveRef(ref, rootBase);
      if (!resolved) return;
      if (!present.has(resolved)) fail(rel + ' references missing ' + resolved + ' (from ' + ref + ')');
    });
  });

  listing.files.filter((rel) => /^stories\/\d+\.html$/.test(rel)).forEach((rel) => {
    const id = path.basename(rel, '.html');
    const jsonRel = 'data/stories/' + id + '.json';
    if (!present.has(jsonRel)) fail(rel + ' has no ' + jsonRel);
    const html = fs.readFileSync(path.join(SITE, rel), 'utf8');
    const ids = new Set();
    const idRe = /data-story-id="(\d+)"/g;
    let im;
    while ((im = idRe.exec(html))) ids.add(im[1]);
    ids.forEach((found) => {
      if (found !== id) fail(rel + ' still contains story section ' + found);
    });
  });
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.geojson': 'application/geo+json',
    '.csv': 'text/csv; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.xml': 'application/xml',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8',
  };
  return types[ext] || 'application/octet-stream';
}

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    if (rel.includes('..')) {
      res.writeHead(400);
      res.end('bad path');
      return;
    }
    const filePath = path.join(SITE, rel);
    if (!filePath.startsWith(SITE) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType(filePath), 'Cache-Control': 'no-store' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function getWebSocket() {
  // Node 20 ships a global WebSocket, enabled with --experimental-websocket.
  // Do not require('undici'): the deploy runner only installs package.json deps.
  if (typeof WebSocket === 'function') return WebSocket;
  throw new Error('global WebSocket is missing; Node 20 needs --experimental-websocket');
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (bin.includes('/') && fs.existsSync(bin)) return bin;
    const which = require('child_process').spawnSync('which', [bin], { encoding: 'utf8' });
    if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  }
  return '';
}

function connectCdp(wsUrl) {
  const WS = getWebSocket();
  const ws = new WS(wsUrl);
  let seq = 0;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error('CDP websocket error')));
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
    if (!msg.id || !pending.has(msg.id)) return;
    const handlers = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) handlers.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else handlers.resolve(msg.result);
  });
  function send(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  return { ws, ready, send };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout: ' + label)), ms);
    promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function smoke(port) {
  const chromeBin = findChrome();
  if (!chromeBin) {
    fail('headless Chrome/Chromium not found; smoke test cannot run');
    return;
  }
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'listmap-chrome-'));
  const proc = spawn(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userData,
    'about:blank',
  ], { stdio: 'ignore' });

  let browser;
  try {
    let version;
    // Freshly-installed Chrome on a cold CI runner can take well over 5s to
    // expose its DevTools endpoint; poll up to ~15s (150 × 100ms) so a slow
    // first start does not fail the deploy.
    for (let i = 0; i < 150; i += 1) {
      try {
        const res = await fetch('http://127.0.0.1:' + debugPort + '/json/version');
        if (res.ok) {
          version = await res.json();
          break;
        }
      } catch (e) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (!version || !version.webSocketDebuggerUrl) {
      fail('Chrome DevTools endpoint did not come up');
      return;
    }
    browser = connectCdp(version.webSocketDebuggerUrl);
    await browser.ready;
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const listRes = await fetch('http://127.0.0.1:' + debugPort + '/json/list');
    const list = await listRes.json();
    const target = list.find((item) => item.id === created.targetId);
    if (!target) throw new Error('missing target ' + created.targetId);
    const page = connectCdp(target.webSocketDebuggerUrl);
    await page.ready;
    await page.send('Page.enable');
    await page.send('Runtime.enable');

    async function goto(urlPath) {
      await page.send('Page.navigate', { url: 'http://127.0.0.1:' + port + urlPath });
      const started = Date.now();
      while (Date.now() - started < 20000) {
        try {
          const polled = await withTimeout(page.send('Runtime.evaluate', {
            expression: '({ path: location.pathname, ready: document.readyState })',
            returnByValue: true,
          }), 3000, 'poll ' + urlPath);
          const state = polled.result && polled.result.value;
          if (state && String(state.path || '').endsWith(urlPath) &&
              (state.ready === 'interactive' || state.ready === 'complete')) {
            return;
          }
        } catch (e) {
          // The page context is destroyed while navigation commits.
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('navigation timeout ' + urlPath);
    }

    async function evalPage(expression, label) {
      const evaluated = await withTimeout(page.send('Runtime.evaluate', {
        expression: expression,
        awaitPromise: true,
        returnByValue: true,
      }), 20000, label);
      if (evaluated.exceptionDetails) {
        throw new Error(JSON.stringify(evaluated.exceptionDetails));
      }
      return evaluated.result && evaluated.result.value;
    }

    const SMOKE_ATTEMPTS = 3;

    // Retry a page's smoke check, reloading between attempts, so one transient
    // third-party CDN hiccup on a single navigation does not fail the whole
    // deploy. Leaflet/markercluster/jQuery/Bootstrap load from unpkg,
    // code.jquery.com and jsdelivr; if one of them fails to load on a given
    // navigation, index.js's $(document).ready handler throws inside initMap()
    // before it ever fetches data/static.json, so the home check sees
    // cards=0 / map=false / staticJson=false. The assertions below are
    // unchanged — the page must still render cards, initialize the map, and
    // load its JSON — a reload just gives a flaky network another chance first.
    async function smokeCheck(label, urlPath, expression, assess) {
      let problems = ['no result for ' + label];
      for (let attempt = 1; attempt <= SMOKE_ATTEMPTS; attempt += 1) {
        try {
          await goto(urlPath);
          const result = assess(await evalPage(expression, label));
          problems = result.problems;
          if (!problems.length) {
            if (result.okLog) console.log(result.okLog);
            return;
          }
        } catch (err) {
          problems = ['smoke ' + label + ' error: ' + (err && err.message ? err.message : err)];
        }
        if (attempt < SMOKE_ATTEMPTS) {
          console.log('retry ' + label + ' after attempt ' + attempt + ': ' + problems.join(' | '));
        }
      }
      problems.forEach((message) => fail(message));
    }

    await smokeCheck('home', '/index.html', `(() => new Promise((resolve) => {
      const started = Date.now();
      function tick() {
        const cards = document.querySelectorAll('#visitor-story-list .visitor-story-card');
        const map = document.querySelector('.leaflet-container');
        const resources = performance.getEntriesByType('resource').map((r) => r.name);
        const staticJson = resources.some((name) => name.indexOf('data/static.json') !== -1);
        if ((cards.length > 0 && map && staticJson) || Date.now() - started > 15000) {
          resolve({
            title: document.title,
            cards: cards.length,
            map: !!map,
            staticJson: staticJson,
          });
          return;
        }
        setTimeout(tick, 100);
      }
      tick();
    }))()`, (homeValue) => {
      const problems = [];
      if (!homeValue || homeValue.cards < 1) problems.push('home page did not render story cards: ' + JSON.stringify(homeValue));
      if (!homeValue || !homeValue.map) problems.push('home page map did not initialize: ' + JSON.stringify(homeValue));
      if (!homeValue || !homeValue.staticJson) problems.push('home page did not load data/static.json: ' + JSON.stringify(homeValue));
      return { problems: problems, okLog: 'smoke home ok ' + JSON.stringify(homeValue) };
    });

    // storybook.html: the map must init, there must be exactly one pin per city
    // in data/storybook-cities.json, and the first flipbook image must load.
    await smokeCheck('storybook', '/storybook.html', `(() => new Promise((resolve) => {
      const started = Date.now();
      function tick() {
        const dbg = window.StorybookDebug || {};
        const map = !!document.querySelector('.leaflet-container');
        const pins = document.querySelectorAll('#storybook-map .sb-pin').length;
        const firstImg = document.querySelector('#sb-track img');
        const imgLoaded = !!(firstImg && firstImg.complete && firstImg.naturalWidth > 0);
        const resources = performance.getEntriesByType('resource').map((r) => r.name);
        const dataJson = resources.some((name) => name.indexOf('data/storybook-cities.json') !== -1);
        const ready = map && dbg.dataCount > 0 && pins === dbg.dataCount && imgLoaded && dataJson;
        if (ready || Date.now() - started > 15000) {
          resolve({ dataCount: dbg.dataCount || 0, pins: pins, map: map, imgLoaded: imgLoaded, dataJson: dataJson });
          return;
        }
        setTimeout(tick, 150);
      }
      tick();
    }))()`, (value) => {
      const problems = [];
      if (!value || !value.map) problems.push('storybook map did not initialize: ' + JSON.stringify(value));
      if (!value || !value.dataJson) problems.push('storybook did not load data/storybook-cities.json: ' + JSON.stringify(value));
      if (!value || value.dataCount < 1) problems.push('storybook has no city data: ' + JSON.stringify(value));
      if (!value || value.pins !== value.dataCount) problems.push('storybook pin count != city count: ' + JSON.stringify(value));
      if (!value || !value.imgLoaded) problems.push('storybook first illustration did not load: ' + JSON.stringify(value));
      return { problems: problems, okLog: 'smoke storybook ok ' + JSON.stringify(value) };
    });

    // manhole.html: one cover at a time, like station stamps. The map must init,
    // one pin per town in data/manhole-covers.json, only one cover is on screen,
    // its 設計理念 is long enough, its image loads, and the page must not scroll sideways.
    const manholeTowns = JSON.parse(fs.readFileSync(path.join(SITE, 'data/manhole-covers.json'), 'utf8')).towns;
    // Same order as js/manhole.js: newest drawn_date first, ties keep data order.
    const manholeOrder = manholeTowns.map((t, i) => ({ t, i })).sort((a, b) => {
      const d = String(b.t.drawn_date).localeCompare(String(a.t.drawn_date));
      return d !== 0 ? d : a.i - b.i;
    }).map((x) => x.t);
    await smokeCheck('manhole', '/manhole.html', `(() => new Promise((resolve) => {
      const started = Date.now();
      function tick() {
        const dbg = window.ManholeDebug || {};
        const map = !!document.querySelector('.leaflet-container');
        const pins = document.querySelectorAll('#manhole-map .mh-pin').length;
        const book = document.getElementById('mh-book');
        const covers = document.querySelectorAll('#mh-book:not([hidden]) .mh-figure').length;
        const visibleImages = Array.from(document.querySelectorAll('.mh-panel img')).filter((el) => el.getClientRects().length > 0).length;
        const concept = (document.getElementById('mh-concept') || {}).textContent || '';
        const img = document.getElementById('mh-image');
        const imgLoaded = !!(img && img.complete && img.naturalWidth > 0);
        const counter = (document.getElementById('mh-counter') || {}).textContent || '';
        const resources = performance.getEntriesByType('resource').map((r) => r.name);
        const dataJson = resources.some((name) => name.indexOf('data/manhole-covers.json') !== -1);
        const ready = map && dbg.dataCount > 0 && pins === dbg.dataCount && book && !book.hidden && imgLoaded && dataJson;
        if (ready || Date.now() - started > 15000) {
          const de = document.documentElement;
          resolve({ dataCount: dbg.dataCount || 0, pins: pins, covers: covers, visibleImages: visibleImages, conceptLength: concept.trim().length, counter: counter, map: map, imgLoaded: imgLoaded, dataJson: dataJson, noSideScroll: de.scrollWidth <= de.clientWidth + 1 });
          return;
        }
        setTimeout(tick, 150);
      }
      tick();
    }))()`, (value) => {
      const problems = [];
      if (!value || !value.map) problems.push('manhole map did not initialize: ' + JSON.stringify(value));
      if (!value || !value.dataJson) problems.push('manhole did not load data/manhole-covers.json: ' + JSON.stringify(value));
      if (!value || value.dataCount !== manholeTowns.length) problems.push('manhole town count != data/manhole-covers.json: ' + JSON.stringify(value));
      if (!value || value.pins !== value.dataCount) problems.push('manhole pin count != town count: ' + JSON.stringify(value));
      if (!value || value.covers !== 1 || value.visibleImages !== 1) problems.push('manhole should show exactly one cover at a time: ' + JSON.stringify(value));
      if (!value || value.counter !== '1 / ' + manholeTowns.length) problems.push('manhole counter should read "1 / N": ' + JSON.stringify(value));
      if (!value || value.conceptLength < 80) problems.push('manhole current cover is missing its 設計理念: ' + JSON.stringify(value));
      if (!value || !value.imgLoaded) problems.push('manhole current cover image did not load: ' + JSON.stringify(value));
      if (!value || !value.noSideScroll) problems.push('manhole page scrolls sideways: ' + JSON.stringify(value));
      return { problems: problems, okLog: 'smoke manhole ok ' + JSON.stringify(value) };
    });

    // manhole.html 下一枚 → map sync, like the station stamps check: after one
    // click the content shows the second town, its pin has aria-current="true",
    // and the map is centred on that town's coord (pin within a few px of centre).
    if (manholeOrder.length > 1) {
      const second = manholeOrder[1];
      await smokeCheck('manhole next', '/manhole.html', `(async () => {
        const wait = async (predicate, ms) => {
          const deadline = Date.now() + (ms || 6000);
          while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
          return Boolean(predicate());
        };
        const dbg = () => window.ManholeDebug || {};
        const loaded = (img) => img && img.complete && img.naturalWidth > 0;
        const pins = () => [...document.querySelectorAll('#manhole-map .leaflet-marker-icon.mh-pin-wrap')];
        const target = ${JSON.stringify({ slug: second.slug, name: second.name_zh, lat: second.coord.lat, lng: second.coord.lng, large: second.image.large })};
        const first = await wait(() => dbg().leafletMap && dbg().pinCount > 0 && !document.getElementById('mh-book').hidden
          && loaded(document.getElementById('mh-image')), 15000);
        if (!first) return { first };
        await new Promise((resolve) => setTimeout(resolve, 400));
        const initialZoom = dbg().leafletMap.getZoom();
        document.getElementById('mh-next').click();
        const next = await wait(() => {
          const map = dbg().leafletMap;
          const pin = pins().find((el) => el.getAttribute('aria-label') === target.name);
          if (!pin) return false;
          const box = document.getElementById('manhole-map').getBoundingClientRect();
          const r = pin.getBoundingClientRect();
          const c = map.getCenter();
          return dbg().currentSlug === target.slug &&
            document.getElementById('mh-name').textContent.indexOf(target.name) === 0 &&
            document.getElementById('mh-image').getAttribute('src') === target.large &&
            loaded(document.getElementById('mh-image')) &&
            pin.getAttribute('aria-current') === 'true' &&
            pins().filter((el) => el.getAttribute('aria-current') === 'true').length === 1 &&
            Math.abs(c.lat - target.lat) < 0.01 && Math.abs(c.lng - target.lng) < 0.01 && map.getZoom() >= 10 &&
            Math.abs(r.x + r.width / 2 - (box.x + box.width / 2)) < 3 &&
            Math.abs(r.y + r.height / 2 - (box.y + box.height / 2)) < 3;
        });
        const map = dbg().leafletMap;
        return { first, initialZoom, next, slug: dbg().currentSlug, counter: document.getElementById('mh-counter').textContent,
          zoom: map.getZoom(), center: map.getCenter() };
      })()`, (value) => {
        const ok = value && value.first && value.next && value.initialZoom < 9 && value.counter === '2 / ' + manholeOrder.length;
        return {
          problems: ok ? [] : ['manhole 下一枚 did not show and centre the second town (' + second.slug + '): ' + JSON.stringify(value)],
          okLog: 'smoke manhole next ok ' + JSON.stringify(value),
        };
      });
    }

    // Flipbook → map sync: on load the map is the world overview (low zoom);
    // after flipping one page forward the map flyTo's to the second city
    // (by drawn_date that is Taipei) at a city-level zoom. Tolerances are wide
    // and the wait is long so a slow flyTo animation cannot flicker-fail.
    await smokeCheck('storybook flip', '/storybook.html', `(() => new Promise((resolve) => {
      const target = { lat: 25.0336, lng: 121.5647 }; // Taipei coord from storybook-cities.json (Taipei 101)
      const started = Date.now();
      let initialZoom = null;
      let clicked = false;
      function tick() {
        const dbg = window.StorybookDebug || {};
        const map = dbg.leafletMap;
        const ready = map && dbg.dataCount > 0 && dbg.bookPages > 0;
        if (!ready) {
          if (Date.now() - started > 15000) { resolve({ ok: false, reason: 'not ready' }); return; }
          setTimeout(tick, 150); return;
        }
        if (!clicked) {
          initialZoom = map.getZoom();           // overview, before any flip
          const next = document.getElementById('sb-next');
          if (next) { next.click(); clicked = true; }
          setTimeout(tick, 150); return;
        }
        const c = map.getCenter();
        const near = Math.abs(c.lat - target.lat) < 1 && Math.abs(c.lng - target.lng) < 1;
        if (near && map.getZoom() >= 10) {
          resolve({ ok: true, initialZoom: initialZoom, zoom: map.getZoom(), slug: dbg.currentSlug });
          return;
        }
        if (Date.now() - started > 15000) {
          resolve({ ok: false, initialZoom: initialZoom, zoom: map.getZoom(), lat: c.lat, lng: c.lng });
          return;
        }
        setTimeout(tick, 150);
      }
      tick();
    }))()`, (value) => {
      const problems = [];
      if (!value || value.initialZoom == null || value.initialZoom >= 10) {
        problems.push('storybook initial view was not a world overview: ' + JSON.stringify(value));
      }
      if (!value || !value.ok) {
        problems.push('storybook flip did not fly map to the second city: ' + JSON.stringify(value));
      }
      return { problems: problems, okLog: 'smoke storybook flip ok ' + JSON.stringify(value) };
    });

    const { stations } = JSON.parse(fs.readFileSync(path.join(SITE, 'data/station-stamps.json'), 'utf8'));
    await smokeCheck('station stamps', '/station-stamps.html', `(async () => {
      const wait = async (predicate) => {
        const deadline = Date.now() + 4000;
        while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
        return Boolean(predicate());
      };
      const loaded = (img) => img && img.complete && img.naturalWidth > 0;
      const pins = () => [...document.querySelectorAll('#stamps-map .stamps-marker')];
      const byId = (suffix) => document.getElementById('stamps-' + suffix);
      const first = await wait(() => pins().length === ${stations.length} && loaded(byId('image')));
      if (!first) return { first, pins: pins().length };
      const notice = '不是官方遊戲，與日本旅客鐵道各公司、國營臺灣鐵路股份有限公司、臺灣其他鐵路與大眾捷運營運業者及各地方政府無關，也未經其授權或背書。戳章為 Listmap 原創圖稿，不是車站官方紀念章。';
      // Exactly one copy of the approved notice per surface (no concatenated duplicates).
      const showsNotices = (section) => {
        const note = section?.querySelector('.stamps-disclaimer');
        return note && note.getClientRects().length > 0 && note.innerText.trim() === notice;
      };
      if (byId('disclaimer')?.innerText.trim() !== notice) return { first, notices: 'page header' };
      const dialog = byId('dialog');
      for (const pin of pins()) {
        const station = pin.getAttribute('aria-label');
        pin.querySelector('.sb-label').click();
        const popup = [...document.querySelectorAll('.stamps-pop')].find(
          (entry) => entry.querySelector('h3')?.textContent === station
        );
        const thumb = await wait(() => loaded(popup?.querySelector('img')));
        if (!thumb || !showsNotices(popup) || !showsNotices(byId('book'))) {
          return { first, station, thumb, notices: 'popup or collection' };
        }
        popup.querySelector('button').click();
        const large = await wait(() => dialog.open && byId('dialog-title').textContent === station + '戳章' &&
          loaded(dialog.querySelector('img')));
        if (!large || !showsNotices(dialog)) return { first, station, large, notices: 'dialog' };
        dialog.close();
      }
      pins()[0].querySelector('.sb-label').click();
      byId('next').click();
      const next = await wait(() => {
        const map = byId('map').getBoundingClientRect();
        const pin = pins()[1].getBoundingClientRect();
        return pins()[1].getAttribute('aria-current') === 'true' &&
          byId('image').getAttribute('src') === ${JSON.stringify(stations[1].image.large)} &&
          loaded(byId('image')) && Math.abs(pin.x - (map.x + map.width / 2)) < 3 &&
          Math.abs(pin.y - (map.y + map.height / 2)) < 3;
      });
      return { first, disclosures: pins().length, next };
    })()`, (value) => {
      const ok = value && value.first && value.disclosures === stations.length && value.next;
      return {
        problems: ok ? [] : ['station stamps did not render and sync with the map: ' + JSON.stringify(value)],
        okLog: 'smoke station stamps ok ' + JSON.stringify(value),
      };
    });

    for (const id of SMOKE_STORIES) {
      await smokeCheck('story ' + id, '/stories/' + id + '.html', `(() => new Promise((resolve) => {
        const id = ${JSON.stringify(id)};
        const started = Date.now();
        function localImages() {
          const section = document.querySelector('section[data-story-id="' + id + '"]');
          const imgs = section ? Array.from(section.querySelectorAll('img')) : [];
          return imgs.filter((img) => {
            const src = img.getAttribute('src') || '';
            return src.indexOf('images/') !== -1 || src.indexOf('img/') !== -1;
          });
        }
        function kick() {
          localImages().forEach((img) => {
            img.loading = 'eager';
            if (img.getAttribute('data-smoke-kicked') !== '1') {
              img.setAttribute('data-smoke-kicked', '1');
              const src = img.getAttribute('src');
              if (src) img.src = src;
            }
          });
        }
        function tick() {
          kick();
          const section = document.querySelector('section[data-story-id="' + id + '"]');
          const local = localImages();
          const loaded = local.filter((img) => img.complete && img.naturalWidth > 0).map((img) => img.currentSrc || img.getAttribute('src'));
          const resources = performance.getEntriesByType('resource').map((r) => r.name);
          const storyJson = resources.some((name) => name.indexOf('data/stories/' + id + '.json') !== -1);
          const map = !!document.querySelector('.leaflet-container');
          const ready = section && map && storyJson && local.length > 0 && loaded.length === local.length;
          if (ready || Date.now() - started > 15000) {
            resolve({
              section: !!section,
              localImages: local.length,
              loaded: loaded,
              storyJson: storyJson,
              map: map,
            });
            return;
          }
          setTimeout(tick, 150);
        }
        tick();
      }))()`, (value) => {
        const problems = [];
        if (!value || !value.section) problems.push('story ' + id + ' section missing: ' + JSON.stringify(value));
        if (!value || !value.map) problems.push('story ' + id + ' map did not initialize: ' + JSON.stringify(value));
        if (!value || !value.storyJson) problems.push('story ' + id + ' did not load story JSON: ' + JSON.stringify(value));
        if (!value || value.localImages < 1 || value.loaded.length < 1) {
          problems.push('story ' + id + ' images did not load: ' + JSON.stringify(value));
        } else if (value.loaded.length < value.localImages) {
          problems.push('story ' + id + ' images partially loaded: ' + JSON.stringify(value));
        }
        return {
          problems: problems,
          okLog: 'smoke story ' + id + ' ok images=' + (value && value.loaded ? value.loaded.length : 0) + '/' + (value && value.localImages),
        };
      });
    }
  } catch (err) {
    fail('smoke test error: ' + (err && err.message ? err.message : err));
  } finally {
    if (browser) {
      try { browser.ws.close(); } catch (e) { /* already closed */ }
    }
    proc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 200));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.rmSync(userData, { recursive: true, force: true });
        break;
      } catch (e) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
}

async function main() {
  if (!fs.existsSync(SITE)) {
    console.error('_site is missing — run node scripts/build-site.js');
    process.exit(1);
  }
  const listing = listSite();
  checkAreaFiles(listing);
  checkForbidden(listing);
  checkGoatCounter(listing);
  checkNoPersonalName(listing);
  checkReferences(listing);
  checkExpIcons(listing);
  if (failures.length) {
    failures.forEach((message) => console.error('FAIL ' + message));
    process.exit(1);
  }
  console.log('static checks ok (' + listing.files.length + ' files)');

  const { server, port } = await startServer();
  try {
    await smoke(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  if (failures.length) {
    failures.forEach((message) => console.error('FAIL ' + message));
    process.exit(1);
  }
  console.log('verify-site ok');
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
