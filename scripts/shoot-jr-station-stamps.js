'use strict';
// 背包客車站旅程：端對端檢查與 390 像素寬截圖。
// 需要外網（Leaflet 與圖磚），因此不放進 npm test。
// 用法：CHROMIUM_PATH=… node scripts/shoot-jr-station-stamps.js [輸出資料夾]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || '/workspace/listmap-content/packages/game-jr-station-stamps/impl/evidence';
const CHROMIUM = process.env.CHROMIUM_PATH;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.md': 'text/plain' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const results = [];
function check(name, ok, extra) { results.push({ name, ok: !!ok, extra: extra || '' }); console.log((ok ? '✓ ' : '✗ ') + name + (extra ? ' — ' + extra : '')); }

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port + '/exp/jr-station-stamps.html';
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/tile\.openstreetmap|unpkg|net::ERR|Failed to load resource/.test(m.text())) errors.push(m.text()); });

  await page.goto(base + '?seed=7&pace=3600', { waitUntil: 'load' });
  await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(OUT, '01-start.png') });
  check('開始畫面截圖', true, '01-start.png');
  check('測試加速橫幅可見', await page.locator('#pace-banner').isVisible());
  check('無水平捲動', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const keys = await page.evaluate(() => window.stampTrip.keys);
  check('pace≠1 使用測試鍵', /test/.test(keys.game) && /test/.test(keys.book), JSON.stringify(keys));

  await page.click('#btn-new');
  await page.waitForSelector('#btn-confirm-pair', { state: 'visible' });
  await page.click('#btn-confirm-pair');
  await page.waitForSelector('#btn-roll', { state: 'visible' });

  let shotRoll = false, shotMission = false, steps = 0, missions = 0, refreshChecked = false;
  const t0 = Date.now();
  while (steps < 80 && Date.now() - t0 < 240000) {
    if (await page.locator('#end-dialog[open]').count()) break;
    // 可擲骰就擲
    const rollBtn = page.locator('#btn-roll');
    if (await rollBtn.count() && await rollBtn.isEnabled()) {
      await rollBtn.click();
    } else if (!(await page.locator('.cand').count())) {
      await page.waitForTimeout(500);
      continue;
    }
    await page.waitForSelector('.cand', { timeout: 10000 }).catch(() => {});
    const n = await page.locator('.cand').count();
    if (!n) { await page.waitForTimeout(500); continue; }
    if (!shotRoll && n === 3) {
      await page.evaluate(() => { const b = document.querySelector('.cands'); const m = document.getElementById('map-wrap'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - (m ? m.getBoundingClientRect().height : 0) - 8); });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, '02-roll-three-candidates.png') });
      shotRoll = true;
      check('擲骰顯示三個候選', n === 3, '02-roll-three-candidates.png');
    }
    if (!refreshChecked) {
      const before = await page.locator('.cand .nm').allTextContents();
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
      if (await page.locator('#btn-continue').isVisible()) await page.click('#btn-continue');
      await page.waitForSelector('.cand', { timeout: 10000 });
      const after = await page.locator('.cand .nm').allTextContents();
      check('重新整理後候選不變', JSON.stringify(before) === JSON.stringify(after), before.join('/'));
      refreshChecked = true;
    }
    // 選候選：終點 > 有任務且更近 > 有任務 > 更近 > 第一個
    const info = await page.$$eval('.cand', (els) => els.map((e) => e.textContent));
    let pick = info.findIndex((t) => t.includes('終點') && !t.includes('不會更近') && /標籤|終點$|終點/.test(t) && t.includes('終點'));
    const endIdx = info.findIndex((t) => /<|終點/.test(t) && t.replace(/離終點|比現在更近終點|到終點約/g, '').includes('終點'));
    pick = endIdx;
    if (pick < 0) pick = info.findIndex((t) => t.includes('有見聞任務') && t.includes('更近'));
    if (pick < 0) pick = info.findIndex((t) => t.includes('有見聞任務'));
    if (pick < 0) pick = info.findIndex((t) => t.includes('比現在更近終點'));
    if (pick < 0) pick = 0;
    await page.locator('.cand').nth(pick).click();
    await page.click('#btn-go');
    steps++;
    await page.waitForTimeout(600);
    // 任務
    if (await page.locator('#btn-take').count()) {
      await page.click('#btn-take');
      if (!shotMission) {
        await page.evaluate(() => { const b = document.getElementById('mission-area'); const m = document.getElementById('map-wrap'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - (m ? m.getBoundingClientRect().height : 0) - 8); });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, '03-mission.png') });
        shotMission = true;
        check('任務題截圖', true, '03-mission.png');
      }
      await page.locator('#mission-area .opts button').first().click();
      missions++;
    }
    if (await page.locator('#end-dialog[open]').count()) break;
    // 等冷卻
    await page.waitForFunction(() => { const b = document.getElementById('btn-roll'); return !b || !b.disabled || document.querySelector('#end-dialog[open]'); }, null, { timeout: 15000 }).catch(() => {});
  }

  // 戳章冊
  const endOpen = await page.locator('#end-dialog[open]').count();
  if (endOpen) {
    await page.screenshot({ path: path.join(OUT, '05-end.png') });
    check('抵達終點並顯示結束畫面', true, '05-end.png；步數 ' + steps + '、任務 ' + missions);
    await page.click('#btn-book-end');
  } else {
    await page.click('#btn-book');
  }
  await page.waitForSelector('#book-dialog[open]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, '04-stamp-book.png') });
  check('戳章冊截圖', true, '04-stamp-book.png');
  const stampCount = await page.evaluate(() => document.querySelectorAll('#book-grid > *').length);
  check('戳章冊有戳章', stampCount > 0, String(stampCount));
  await page.keyboard.press('Escape');
  if (!endOpen) {
    await page.click('#btn-end'); await page.click('#btn-end-yes');
    await page.waitForSelector('#end-dialog[open]');
    await page.screenshot({ path: path.join(OUT, '05-end.png') });
  }
  check('無水平捲動（結束後）', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check('沒有頁面錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));

  // 正式鍵與測試鍵分開：不帶 pace 開頁，不應看到測試對局
  const p2 = await ctx.newPage();
  await p2.goto(base + '?seed=7', { waitUntil: 'load' });
  await p2.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
  const keys2 = await p2.evaluate(() => window.stampTrip.keys);
  check('pace=1 使用正式鍵且與測試鍵不同', keys2.game !== keys.game && !/test/.test(keys2.game), JSON.stringify(keys2));
  check('pace=1 沒有測試橫幅', !(await p2.locator('#pace-banner').isVisible()));

  const bad = await page.$$eval('button', (bs) => bs.filter((b) => b.offsetParent && (b.getBoundingClientRect().height < 40)).map((b) => b.textContent.trim().slice(0, 12)));
  check('可見按鈕高度皆 ≥ 40 像素', bad.length === 0, bad.join(','));

  await browser.close(); srv.close();
  fs.writeFileSync(path.join(OUT, 'e2e-results.json'), JSON.stringify(results, null, 1));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
