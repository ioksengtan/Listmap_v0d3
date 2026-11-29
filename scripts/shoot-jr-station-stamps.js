'use strict';
// 背包客車站旅程：端對端檢查與 390 像素寬截圖。
// 需要外網（Leaflet 與圖磚），因此不放進 npm test。
// 用法：CHROMIUM_PATH=… node scripts/shoot-jr-station-stamps.js [輸出資料夾]
//   或：node scripts/shoot-jr-station-stamps.js [輸出資料夾] --chromium <瀏覽器執行檔>
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const ci = argv.indexOf('--chromium');
const CHROMIUM = ci >= 0 ? argv.splice(ci, 2)[1] : process.env.CHROMIUM_PATH;
const OUT = argv[0] || '/workspace/listmap-content/packages/game-jr-station-stamps/impl/evidence';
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

const MISSIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'exp/jr-station-stamps-data/missions.json'), 'utf8')).missions;
const ANSWER = new Map(MISSIONS.map((m) => [m.id, m]));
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

  // ---- 損毀的本機儲存：各種合法或不合法 JSON，載入後頁面不得出錯 ----
  const ready = (pg) => pg.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
  await page.goto(base + '?seed=7&pace=3600', { waitUntil: 'load' });
  await ready(page);
  const corruptCases = {
    '語法錯誤': '{"v":1,',
    '缺欄位': '{"v":1,"dataVersion":"N02-25"}',
    '錯型別': JSON.stringify({ v: 1, dataVersion: 'N02-25', pace: '3600', hourMs: 1000, start: '1', end: 2, cur: 3, money: 'NaN', stamps: {}, legs: 'x', route: [] }),
    '越界索引與 candidates:[{}]': JSON.stringify({ v: 1, dataVersion: 'N02-25', pace: 3600, hourMs: 1000, start: 0, end: 1, cur: 999999, pairDistKm: 1, storyPromise: true, money: 400, buskRemMs: 0, lastSeen: 0, startedAt: 0, cooldownUntil: 0, legs: [], route: [0], stamps: [null], candidates: [{}], rollCount: 0, banks: {}, missionLog: [null], missionDraw: {}, earnedBusk: 0, earnedMission: 0, spent: 0, distToEndKm: 1, over: false, outcome: null, endedAt: null }),
    '巨大字串': JSON.stringify({ v: 1, id: 'g'.repeat(300000) }),
    '陣列': '[]',
    'null': 'null',
  };
  const corruptBook = '{"v":1,"entries":[null],"games":[{}]}';
  let corruptOk = 0;
  for (const [label, text] of Object.entries(corruptCases)) {
    const before = errors.length;
    await page.evaluate(([g, b, kg, kb]) => { localStorage.clear(); localStorage.setItem(kg, g); localStorage.setItem(kb, b); }, [text, corruptBook, 'listmap-jr-stamps-test-game-v1', 'listmap-jr-stamps-test-book-v1']);
    await page.reload({ waitUntil: 'load' });
    await ready(page);
    const st = await page.evaluate(() => ({
      newEnabled: !document.getElementById('btn-new').disabled,
      cont: !document.getElementById('btn-continue').hidden,
      note: document.getElementById('cover-offline').textContent,
      backups: Object.keys(localStorage).filter((k) => /-corrupt-/.test(k)),
      game: localStorage.getItem('listmap-jr-stamps-test-game-v1'),
    }));
    // 打開戳章冊也不能壞
    await page.click('#btn-book-cover');
    await page.waitForSelector('#book-dialog[open]');
    await page.keyboard.press('Escape');
    const ok = errors.length === before && st.newEnabled && !st.cont && /格式不正確/.test(st.note) && st.backups.length === 2 && st.game === null;
    if (ok) corruptOk++;
    else check('損毀存檔：' + label, false, JSON.stringify(st).slice(0, 200) + ' ' + errors.slice(before).join('|'));
  }
  check('注入 ' + Object.keys(corruptCases).length + ' 種損毀本機儲存後載入：沒有頁面錯誤、回到預設、對局與戳章冊各留一份備份', corruptOk === Object.keys(corruptCases).length, corruptOk + ' 種通過');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await ready(page);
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

  let shotRoll = false, shotMission = false, steps = 0, missions = 0, refreshChecked = false, wrongTested = null, wrongAfterMove = false;
  const ANSWER_LOOKUP = (st) => (st && st.missionDraw && st.missionDraw.qid ? ANSWER.get(st.missionDraw.qid) : null);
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
      // 兩個分頁：另一個分頁看到的是同一組候選（以本機儲存為準），不會各擲一次
      const p3 = await ctx.newPage();
      p3.on('pageerror', (e) => errors.push('分頁2 ' + String(e)));
      await p3.goto(base + '?seed=99&pace=3600', { waitUntil: 'load' });
      await ready(p3);
      if (await p3.locator('#btn-continue').isVisible()) await p3.click('#btn-continue');
      await p3.waitForSelector('.cand', { timeout: 10000 }).catch(() => {});
      const other = await p3.locator('.cand .nm').allTextContents();
      check('另一個分頁載入同一局，候選相同', JSON.stringify(other) === JSON.stringify(after), other.join('/'));
      await p3.close();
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
      const st = await page.evaluate(() => window.stampTrip.state());
      const q = ANSWER_LOOKUP(st);
      if (!wrongTested && q) {
        // 答錯規則：故意答錯 → 同站不能再試（重新整理也一樣）→ 走到下一站後可再試
        const wrongIdx = (q.answer + 1) % q.options.length;
        const moneyBefore = st.money;
        await page.locator('#mission-area .opts button').nth(wrongIdx).click();
        await page.waitForTimeout(200);
        const verdict = await page.locator('#mission-area .verdict').textContent();
        const s2 = await page.evaluate(() => window.stampTrip.state());
        check('答錯不扣旅費、這次沒有報酬，並提示走到下一站後可再試', s2.money >= moneyBefore && /走到下一站後可以再試一次/.test(verdict), verdict);
        await page.reload({ waitUntil: 'load' });
        await ready(page);
        if (await page.locator('#btn-continue').isVisible()) await page.click('#btn-continue');
        await page.waitForTimeout(300);
        const sameStation = await page.evaluate(() => ({
          take: !!document.getElementById('btn-take'),
          enabledOpts: [...document.querySelectorAll('#mission-area .opts button')].filter((b) => !b.disabled).length,
        }));
        const s3 = await page.evaluate(() => window.stampTrip.state());
        const w = s3.wrong && s3.wrong[q.bank];
        check('答錯後在同站（重新整理後）不能再試', !sameStation.take && sameStation.enabledOpts === 0 && w && w.node === s3.cur && w.left === false, JSON.stringify(sameStation) + ' ' + JSON.stringify(w));
        wrongTested = { bank: q.bank, node: s3.cur };
      } else {
        await page.locator('#mission-area .opts button').nth(q ? q.answer : 0).click();
      }
      missions++;
    }
    if (wrongTested && !wrongAfterMove && (await page.evaluate(() => window.stampTrip.state())).cur !== wrongTested.node) {
      const s4 = await page.evaluate(() => window.stampTrip.state());
      const w = s4.wrong && s4.wrong[wrongTested.bank];
      const open = await page.evaluate(([bank, node]) => window.StampTripEngine.bankOpenAt(window.stampTrip.state(), bank, node), [wrongTested.bank, wrongTested.node]);
      check('走到下一站後，答錯的題庫可以再試（回到原站或共用題庫的站都能再答）', w && w.left === true && open === true, JSON.stringify(w));
      wrongAfterMove = true;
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
  check('答錯規則端對端已執行', !!wrongTested && wrongAfterMove, wrongTested ? '' : '這局沒有碰到任務站');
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
