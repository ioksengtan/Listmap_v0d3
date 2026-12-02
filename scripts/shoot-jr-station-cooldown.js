'use strict';
// 背包客車站旅程：冷卻畫面保底內容（車站小檔案、路線小測驗）的 390 CSS 像素寬截圖。需要外網（Leaflet 與圖磚），不放進 npm test。
// 用法：CHROMIUM_PATH=… node scripts/shoot-jr-station-cooldown.js <輸出資料夾>
// 拍兩張 390 CSS 像素寬、2 倍（780×1688）的截圖：
//   cooldown-01-umesako-390.png      梅迫（沒有城市介紹）：冷卻中，小檔案與小測驗都展開
//   cooldown-02-hamamatsucho-390.png 港區濱松町（有城市介紹）：冷卻中，當地介紹下方也看得到小測驗
// 兩張都量 document.documentElement.scrollWidth <= innerWidth 並印出。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'exp/jr-station-stamps-data');
const OUT = process.argv[2];
if (!OUT) { console.error('請指定輸出資料夾'); process.exit(2); }
const PACE = 60; // 1 小時＝實際 60 秒
const KEY = 'listmap-jr-stamps-test-game-v1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.ico': 'image/x-icon' };
const E = require(path.join(DATA, 'engine.js'));
const NET = E.buildNet(JSON.parse(fs.readFileSync(path.join(DATA, 'network.json'), 'utf8')));
const idxOf = (name) => NET.nodes.find((n) => n.name === name).idx;

let failed = 0;
function check(name, ok, extra) {
  if (!ok) failed++;
  console.log((ok ? '✓ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
}

// 從鄰站走一步到 name，抵達後冷卻中
function gameAt(name, now) {
  const node = idxOf(name);
  const from = NET.adj[node][0][0];
  const g = E.newGame(NET, { start: from, end: idxOf('博多'), distKm: 400, storyPromise: false }, now, { pace: PACE });
  const tree = NET.dijkstra(from, 200);
  g.candidates = [{ node, km: 1, fare: 34, toEndKm: 1, closer: true, isEnd: false, stamped: false, mission: false, story: false, path: NET.pathFromTree(tree, node) }];
  E.choose(NET, g, 0, now);
  g.cooldownUntil = now + 55000;
  g.id = 'shot' + now;
  return g;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (!p.startsWith(ROOT + path.sep) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = 'http://127.0.0.1:' + srv.address().port + '/exp/jr-station-stamps.html?seed=7&pace=' + PACE;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-TW', reducedMotion: 'reduce' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const openGame = async (name) => {
    await page.goto(base, { waitUntil: 'load' });
    await page.evaluate(([k, g]) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(g)); }, [KEY, gameAt(name, Date.now())]);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
    await page.click('#btn-continue');
    await page.waitForSelector('#quiz-area .quiz-q');
  };
  const measure = async (label) => {
    const r = await page.evaluate(() => {
      const top = document.getElementById('map-wrap').getBoundingClientRect().bottom;
      const bar = document.querySelector('.bar').getBoundingClientRect().top;
      return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, mapBottom: Math.round(top), barTop: Math.round(bar) };
    });
    console.log(label + '：scrollWidth ' + r.scrollWidth + '、innerWidth ' + r.innerWidth + '（地圖下緣 ' + r.mapBottom + '、底部列上緣 ' + r.barTop + '）');
    check(label + '：document.documentElement.scrollWidth <= innerWidth', r.scrollWidth <= r.innerWidth, JSON.stringify(r));
  };
  // 把某元素捲到地圖下緣下方
  const scrollUnderMap = (sel) => page.evaluate((s) => {
    const y = document.querySelector(s).getBoundingClientRect().top - document.getElementById('map-wrap').getBoundingClientRect().bottom;
    window.scrollBy({ top: y - 6, behavior: 'instant' });
  }, sel);
  const shot = async (name) => { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(OUT, name) }); console.log('已拍 ' + name); };

  await openGame('梅迫');
  await page.evaluate(() => document.querySelectorAll('#city-area details, #quiz-area details').forEach((d) => { d.open = true; }));
  const t1 = await page.textContent('#roll-panel');
  check('梅迫冷卻中：車站小檔案與路線小測驗都在', t1.includes('車站小檔案：梅迫') && t1.includes('路線小測驗') && await page.isDisabled('#btn-roll'));
  await scrollUnderMap('#city-area');
  await shot('cooldown-01-umesako-390.png');
  await measure('梅迫');

  await openGame('浜松町');
  const t2 = await page.textContent('#roll-panel');
  check('浜松町冷卻中：當地介紹與路線小測驗都在', t2.includes('當地介紹') && t2.includes('路線小測驗') && await page.isDisabled('#btn-roll'));
  await scrollUnderMap('#quiz-area');
  await shot('cooldown-02-hamamatsucho-390.png');
  await measure('浜松町');

  check('沒有頁面錯誤', errors.length === 0, errors.join('|'));
  await browser.close();
  srv.close();
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
