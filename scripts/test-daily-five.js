#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { SITE, ROOT_HTML, CSS_FILES, JS_FILES } = require('./build-site');
const { assertNavigationMatchesBase, changedSinceBase } = require('./git-base-diff');
const { DIR, buildIndex, validateAll, runScriptChecks } = require('./daily-five');

const repo = path.resolve(__dirname, '..');
// 日期一律從 index.json 推導（dates 由新到舊），每天加新日期時不必改測試。
const dayIndex = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
assert(Array.isArray(dayIndex.dates) && dayIndex.dates.length > 0, 'index.json must list at least one date');
const latest = dayIndex.latest;
assert.equal(latest, dayIndex.dates[0], 'index.latest must equal dates[0]');
const previous = dayIndex.dates[1];
const earliest = dayIndex.dates[dayIndex.dates.length - 1];
const leafletDist = 'https://unpkg.com/leaflet@1.7.1/dist/';
const tilePattern = 'https://tile.openstreetmap.org/**';
const transparentTile = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
  'base64'
);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
};


function scriptErrors(data) {
  const errors = [];
  runScriptChecks(data, (field, reason) => errors.push(field + '：' + reason));
  return errors;
}

function cloneDay(date) {
  return JSON.parse(fs.readFileSync(path.join(DIR, date + '.json'), 'utf8'));
}

function scriptCheckTests() {
  for (const date of dayIndex.dates) {
    const errors = scriptErrors(cloneDay(date));
    assert.deepEqual(errors, [], date + ' should pass the five script checks: ' + errors.join('\n'));
  }

  const missingItem = cloneDay(latest);
  missingItem.items.pop();
  assert(scriptErrors(missingItem).some((e) => e.includes('（檢查 a）')), 'dropping an item fails check a');

  const badCoord = cloneDay(latest);
  badCoord.items[0].place.lat = 120;
  assert(scriptErrors(badCoord).some((e) => e.includes('（檢查 a）')), 'an out-of-range latitude fails check a');

  const oneSource = cloneDay(latest);
  oneSource.items[0].sources = [oneSource.items[0].sources.find((s) => s.type === 'official' || s.type === 'wire')];
  assert(scriptErrors(oneSource).some((e) => e.includes('（檢查 b）')), 'a single source fails check b');

  const httpSource = cloneDay(latest);
  httpSource.items[0].sources[0].url = httpSource.items[0].sources[0].url.replace('https://', 'http://');
  assert(scriptErrors(httpSource).some((e) => e.includes('（檢查 b）')), 'an http source URL fails check b');

  const oneSided = cloneDay(latest);
  oneSided.items[0].title = '某國對鄰國發動攻擊';
  oneSided.items[0].summary = '某國軍隊對鄰國城市發動攻擊。';
  oneSided.items[0].eventDateNote = '';
  assert(scriptErrors(oneSided).some((e) => e.includes('（檢查 c）')), 'an accusation without the other side fails check c');

  const noCutoff = cloneDay(latest);
  const third = noCutoff.items.find((item) => item.rank === 3);
  third.eventDateNote = '局勢仍在變化';
  third.summary = third.summary.replace(/截至台北時間[^。；]*/g, '').replace(/資訊截至台北時間[^，；]*/g, '');
  assert(scriptErrors(noCutoff).some((e) => e.includes('（檢查 d）')), 'a developing item without a cutoff fails check d');

  const jargon = cloneDay(latest);
  jargon.items[1].summary = '地圖上的釘點表示事件地點。' + jargon.items[1].summary.slice(0, 40);
  assert(scriptErrors(jargon).some((e) => e.includes('（檢查 e）')), 'internal jargon 釘點 fails check e');

  console.log('Daily Five script checks passed');
}

function staticChecks() {
  scriptCheckTests();
  const errors = validateAll();
  assert.equal(errors.length, 0, errors.join('\n'));
  const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
  assert.deepEqual(index, buildIndex());

  for (const [file, allowlist] of [
    ['daily-five.html', ROOT_HTML],
    ['css/daily-five.css', CSS_FILES],
    ['js/daily-five.js', JS_FILES],
  ]) {
    assert(allowlist.includes(file), file + ' is in the build allowlist');
    assert(fs.existsSync(path.join(repo, file)), file + ' exists');
    assert(fs.existsSync(path.join(SITE, file)), file + ' is published (run npm run build:site)');
  }
  const published = fs.readdirSync(path.join(SITE, 'data', 'daily-five')).sort();
  assert.deepEqual(published, ['index.json', ...index.dates.map(date => date + '.json')].sort());
  for (const file of published) {
    assert.deepEqual(fs.readFileSync(path.join(SITE, 'data', 'daily-five', file)), fs.readFileSync(path.join(DIR, file)));
  }

  const html = fs.readFileSync(path.join(repo, 'daily-five.html'), 'utf8');
  for (const id of ['df-prev', 'df-next', 'df-date-select', 'df-date-heading', 'df-notice', 'df-map', 'df-list',
    'df-mode-daily', 'df-mode-heat', 'df-heatbar', 'df-heat-category', 'df-heat-rank', 'df-heat-panel']) {
    assert(html.includes('id="' + id + '"'), 'missing #' + id);
  }
  for (const copy of ['單日五大事', '累計熱度圖', '近 30 天', '近 7 天', '高頻地區排行', '全部類別']) {
    assert(html.includes(copy), 'missing page text: ' + copy);
  }
  assert(/href="daily-five.html" data-i18n="nav.dailyFive">每日全球五大事</.test(html), 'daily-five page includes its shared nav entry');
  assert(html.includes('class="nav-link active"') && html.includes('aria-current="page"'), 'daily-five nav entry is the current page');
  for (const copy of [
    '每天選五件全世界最重要的事，標在事件發生的地點',
    '選題標準', '全球影響或跨國', '同一天的類別盡量分散',
    '著作權與來源說明', '摘要為自行撰寫，不轉載新聞原文與照片', '點來源連結看原文',
    '政治敏感事件只寫事實、不評論', '不替任何一方背書', '會同時寫另一方的回應',
    '資料每日更新，這頁的資料也可能因後續報導而修正',
  ]) {
    assert(html.includes(copy), 'missing page text: ' + copy);
  }
  const js = fs.readFileSync(path.join(repo, 'js/daily-five.js'), 'utf8');
  assert(!/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(js), 'daily data must be rendered as text');
  assertNavigationMatchesBase(repo, ['index.html', 'game.html'], '每日五件導覽');
  // blog.html：每篇新故事都會加一個 <section data-story-id>，時間軸模式另有一段載入程式（見 SPEC.md 時間軸欄位）；
  // 這兩種不算導覽變動，比對前略過，其餘（頁首、導覽列）仍須和 master 逐字相同。
  const { stripOtherStorySections, TIMELINE_HUB_BLOCK } = require('./compile-story-pages');
  assertNavigationMatchesBase(repo, ['blog.html'], '每日五件導覽', (text) => stripOtherStorySections(text.replace(TIMELINE_HUB_BLOCK, ''), ''));
  const sharedDiff = changedSinceBase(repo, ['css/header.css'], '共用頁首樣式');
  if (sharedDiff !== null) assert.equal(sharedDiff, '');
  console.log('Daily Five static checks passed');
  return html;
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.resolve(SITE, '.' + new URL(req.url, 'http://127.0.0.1').pathname);
    if (!file.startsWith(SITE + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, bytes) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}

// Other map tests load Leaflet from unpkg. Cache those exact bytes for offline runs.
function loadLeaflet(html) {
  const cache = process.env.DAILY_FIVE_LEAFLET_DIR ||
    path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'listmap', 'leaflet-1.7.1');
  return new Map(['leaflet.css', 'leaflet.js'].map(name => {
    const url = leafletDist + name;
    const sri = html.split(url)[1]?.match(/integrity="sha512-([^"]+)"/)?.[1];
    assert(sri, 'missing Leaflet integrity: ' + name);
    const matches = bytes => createHash('sha512').update(bytes).digest('base64') === sri;
    const file = path.join(cache, name);
    let bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
    if (!bytes || !matches(bytes)) {
      bytes = execFileSync('curl', ['-fsSL', '--max-time', '20', url]);
      assert(matches(bytes), 'Leaflet integrity mismatch: ' + name);
      fs.mkdirSync(cache, { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    return [url, { body: bytes, contentType: mime[path.extname(name)], headers: { 'access-control-allow-origin': '*' } }];
  }));
}

async function routeLeaflet(page, assets) {
  await page.route(leafletDist + '*', route => {
    const asset = assets.get(route.request().url());
    return asset ? route.fulfill(asset) : route.abort();
  });
}

async function browserChecks(browser, base, assets) {
  const captures = [];
  for (const width of [390, 1280]) {
    const mobile = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: 844 }, locale: 'zh-TW', hasTouch: mobile, isMobile: mobile,
    });
    try {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await routeLeaflet(page, assets);
      await page.route(tilePattern, route => route.fulfill({ contentType: 'image/png', body: transparentTile }));
      await page.route(/https:\/\/(?:www\.googletagmanager\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//,
        route => route.abort());

      async function checkDate(date) {
        await page.locator('body[data-ready="true"][data-date="' + date + '"]').waitFor();
        assert.equal(new URL(page.url()).searchParams.get('date'), date);
        const items = page.locator('#df-list > li');
        assert.equal(await items.count(), 5);
        assert.equal(await page.locator('#df-map .df-pin').count(), 5);
        assert.deepEqual(await page.locator('#df-map .df-pin').allTextContents(), ['1', '2', '3', '4', '5']);
        const data = JSON.parse(fs.readFileSync(path.join(DIR, date + '.json'), 'utf8'));
        assert.deepEqual(await items.locator('.df-item__title').allTextContents(), data.items.map(i => i.title));
        const links = await items.locator('.df-source a').evaluateAll(nodes => nodes.map(a => ({
          href: a.href, target: a.target, rel: Array.from(a.relList),
        })));
        assert.equal(links.length, data.items.flatMap(i => i.sources).length);
        assert(links.every(a => a.href.startsWith('https://') && a.target === '_blank' &&
          a.rel.includes('noopener') && a.rel.includes('noreferrer')));
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        assert(scrollWidth <= width, 'horizontal overflow: ' + scrollWidth + ' at ' + width);
        captures.push(width + 'px/' + date + '=' + scrollWidth + 'px');
      }

      await page.goto(base + '/daily-five.html?date=' + latest);
      await checkDate(latest);
      assert(await page.locator('.leaflet-control-attribution').isVisible());
      assert.match(await page.locator('.leaflet-control-attribution').innerText(), /© OpenStreetMap contributors/);
      if (mobile) {
        assert.equal(await page.evaluate(() => window.dailyFive.scrollWheelZoomEnabled()), false);
        const mobileZoom = await page.evaluate(() => window.dailyFive.center().zoom);
        const mobileScroll = await page.evaluate(() => window.scrollY);
        await page.locator('#df-map').hover();
        await page.mouse.wheel(0, 600);
        await page.waitForFunction(previous => window.scrollY > previous + 10, mobileScroll);
        assert.equal(await page.evaluate(() => window.dailyFive.center().zoom), mobileZoom);

        assert(await page.locator('#df-next').isDisabled());
        const latestFirst = cloneDay(latest).items.find(item => item.rank === 1) || cloneDay(latest).items[0];
        for (const id of ['df-prev', 'df-next']) {
          assert((await page.locator('#' + id).boundingBox()).height >= 44);
        }
        await page.locator('.df-item__main').first().click();
        await page.waitForFunction(place => {
          const { lat, lng, zoom } = window.dailyFive.center();
          // 低縮放（如 region 的 zoom 6）地圖中心會對齊到整數像素，容許 1 像素的經緯度誤差；高縮放維持 0.005 度。
          const tol = Math.max(.005, 360 / (256 * Math.pow(2, zoom)));
          return !window.dailyFive.flying() && Math.abs(lat - place.lat) < tol && Math.abs(lng - place.lng) < tol;
        }, latestFirst.place);
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '1');
        assert.equal(await page.locator('.df-popup__title').textContent(),
          await page.locator('.df-item__title').first().textContent());

        if (previous) {
          await page.locator('#df-prev').click();
          await checkDate(previous);
          assert.equal(await page.locator('.df-item.is-active').count(), 0);
          if (previous === earliest) {
            assert(await page.locator('#df-prev').isDisabled());
          } else {
            assert(!(await page.locator('#df-prev').isDisabled()), '#df-prev stays enabled before the earliest day');
            await page.locator('#df-date-select').selectOption(earliest);
            await checkDate(earliest);
            assert(await page.locator('#df-prev').isDisabled());
          }
        } else {
          assert(await page.locator('#df-prev').isDisabled());
        }
        await page.locator('#df-date-select').selectOption(latest);
        await checkDate(latest);

        for (const invalid of ['2099-01-01', 'abc']) {
          await page.goto(base + '/daily-five.html?date=' + invalid);
          await checkDate(latest);
          assert.match(await page.locator('#df-notice').innerText(), /先顯示最新一天/);
        }
      } else {
        await page.locator('#df-map .df-pin-wrap').first().click();
        await page.locator('.df-popup__title').waitFor();
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '1');

        await page.goto(base + '/daily-five.html');
        await checkDate(latest);
        await page.locator('.df-item__main').first().press('Space');
        await page.locator('.df-popup__title').waitFor();
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '1');

        // Prevent the new tab from loading an external source while testing bubbling.
        const source = page.locator('.df-item').nth(1).locator('.df-source a').first();
        await source.evaluate(link => link.addEventListener('click', event => event.preventDefault(), { once: true }));
        // Playwright 的 click() 會先把畫面外的連結捲進視窗才點。這段捲動會啟動頁面的閱讀跟隨，
        // 把選取改成畫面中段的第 3 則；斷言若晚於跟隨更新就得到 '3'，早於它就得到 '1'，所以偶爾失敗。
        // 這裡要檢查的是「點來源連結本身不會改變選取」，所以改用元素本身的 click()，不經過自動捲動。
        // 另外確認點擊沒有造成捲動，避免跟隨再次介入。
        const scrollBeforeSource = await page.evaluate(() => window.scrollY);
        await source.evaluate(link => link.click());
        assert.equal(await page.evaluate(() => window.scrollY), scrollBeforeSource, 'clicking the source link does not scroll');
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '1');

        // Fresh page for wheel zoom and reading-follow, so earlier clicks do not interfere.
        await page.goto(base + '/daily-five.html?date=' + latest);
        await checkDate(latest);
        assert.equal(await page.evaluate(() => window.dailyFive.scrollWheelZoomEnabled()), true);

        const zoomBeforeWheel = await page.evaluate(() => window.dailyFive.center().zoom);
        await page.locator('#df-map').hover();
        await page.mouse.wheel(0, -600);
        await page.waitForFunction(previous => {
          const center = window.dailyFive.center();
          return center && Math.abs(center.zoom - previous) > 0.25;
        }, zoomBeforeWheel);
        const zoomAfterMapWheel = await page.evaluate(() => window.dailyFive.center().zoom);

        const scrollBefore = await page.evaluate(() => window.scrollY);
        await page.locator('#df-list').hover();
        await page.mouse.wheel(0, 800);
        await page.waitForFunction(previous => window.scrollY > previous + 20, scrollBefore);
        assert.equal(await page.evaluate(() => window.dailyFive.center().zoom), zoomAfterMapWheel);

        // Reset to the overview so follow starts from the loaded zoom.
        await page.goto(base + '/daily-five.html?date=' + latest);
        await checkDate(latest);
        const zoomBeforeFollow = await page.evaluate(() => window.dailyFive.center().zoom);
        const third = JSON.parse(fs.readFileSync(path.join(DIR, latest + '.json'), 'utf8')).items
          .find(item => item.rank === 3);
        await page.locator('.df-item[data-rank="3"]').evaluate(node => {
          const line = window.innerHeight * 0.35;
          window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - line);
        });
        await page.waitForFunction(() => window.dailyFive.active() === 3 && !window.dailyFive.flying());
        const followed = await page.evaluate(place => ({
          center: window.dailyFive.center(),
          offset: window.dailyFive.pointOffset(place.lat, place.lng),
        }), third.place);
        assert.equal(followed.center.zoom, zoomBeforeFollow);
        // 總覽縮放下地圖中心會對齊到像素，經緯度可能有小於 1 度的誤差；改看地標與地圖中心的像素距離。
        const pixel = Math.hypot(followed.offset.x, followed.offset.y);
        assert(pixel < 40, 'follow pixel offset ' + pixel + ' center=' + JSON.stringify(followed.center));
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '3');
        assert.equal(await page.locator('#df-map .df-pin-wrap.is-active .df-pin').textContent(), '3');

        await page.locator('#df-map .df-pin-wrap').first().click();
        await page.waitForFunction(() => window.dailyFive.active() === 1 && !window.dailyFive.flying());
        assert.equal(await page.locator('.df-item.is-active').getAttribute('data-rank'), '1');
      }
      await page.goto(base + '/daily-five.html?date=' + latest);
      await checkDate(latest);
      await page.locator('#df-mode-heat').click();
      await page.locator('body[data-mode="heat"][data-heat-ready="true"]').waitFor();
      assert.equal(await page.evaluate(() => window.dailyFive.mode()), 'heat');
      assert.equal(await page.locator('#df-datebar').isVisible(), false);
      assert.equal(await page.locator('#df-heatbar').isVisible(), true);
      const heatEvents = dayIndex.dates.length * 5;
      assert.equal(await page.evaluate(() => window.dailyFive.heatEventCount()), heatEvents);
      assert.match(await page.locator('#df-date-heading').innerText(), new RegExp('累計熱度圖・共 ' + dayIndex.dates.length + ' 天・' + heatEvents + ' 則事件'));
      assert.equal(await page.locator('#df-heat-stats').count(), 0);
      assert(await page.locator('#df-map canvas.df-heat-canvas').count() === 1);
      assert(await page.locator('#df-map .df-heat-pin').count() > 0);
      assert(await page.locator('#df-heat-rank > li').count() > 0);
      assert.equal(await page.locator('#df-map .df-pin').count(), 0);
      const heatScroll = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(heatScroll <= width, 'heatmap horizontal overflow: ' + heatScroll + ' at ' + width);
      await page.locator('#df-map .df-heat-pin-wrap').first().click();
      await page.locator('.df-heat-popup__head').waitFor();
      assert.match(await page.locator('.df-heat-popup__head').innerText(), /則事件/);
      await page.waitForFunction(() => {
        const popup = document.querySelector('.leaflet-popup');
        const zoom = document.querySelector('.leaflet-control-zoom');
        const map = document.querySelector('#df-map');
        if (!popup || !zoom || !map) return false;
        const p = popup.getBoundingClientRect();
        const z = zoom.getBoundingClientRect();
        const m = map.getBoundingClientRect();
        const overlap = !(p.right <= z.left || z.right <= p.left || p.bottom <= z.top || z.bottom <= p.top);
        const inside = p.top >= m.top - 1 && p.left >= m.left - 1 && p.bottom <= m.bottom + 1 && p.right <= m.right + 1;
        return !overlap && inside && p.height <= 320;
      });
      await page.locator('.df-heat-popup__day').first().click();
      await page.locator('body[data-mode="daily"][data-ready="true"]').waitFor();
      await checkDate(await page.evaluate(() => window.dailyFive.date()));
      await page.locator('#df-mode-heat').click();
      await page.locator('body[data-mode="heat"][data-heat-ready="true"]').waitFor();
      await page.locator('.df-range-btn[data-range="7"]').click();
      await page.waitForFunction(total => {
        const count = window.dailyFive.heatEventCount();
        return count > 0 && count <= total;
      }, heatEvents);
      await page.locator('#df-mode-daily').click();
      await page.locator('body[data-mode="daily"][data-ready="true"]').waitFor();
      assert.equal(await page.locator('#df-map .df-pin').count(), 5);
      assert.equal(await page.locator('#df-list > li').count(), 5);

      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log('Daily Five Chromium checks passed (' + [...new Set(captures)].join(', ') + ')');
}

async function main() {
  const assets = loadLeaflet(staticChecks());
  const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
  assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
  const { server, base } = await startServer();
  try {
    const browser = await chromium.launch({ executablePath });
    try {
      await browserChecks(browser, base, assets);
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { startServer, loadLeaflet, routeLeaflet };
