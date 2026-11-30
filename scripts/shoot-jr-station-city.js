'use strict';
// 背包客車站旅程：城市介紹與挑戰的 390 像素寬截圖與檢查。需要外網（Leaflet 與圖磚），不放進 npm test。
// 用法：CHROMIUM_PATH=… node scripts/shoot-jr-station-city.js <輸出資料夾>
// 做法：測試加速下把一局「剛走到浜松町」的存檔放進本機儲存，再把 cooldownUntil 往後設，穩定拍到冷卻畫面。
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
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const E = require(path.join(DATA, 'engine.js'));
const NET = E.buildNet(JSON.parse(fs.readFileSync(path.join(DATA, 'network.json'), 'utf8')));
const CITIES = E.buildCityIndex(NET, JSON.parse(fs.readFileSync(path.join(DATA, 'cities.json'), 'utf8')));

let failed = 0;
function check(name, ok, extra) {
  if (!ok) failed++;
  console.log((ok ? '✓ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
}

// 從鄰站走一步到該城市的車站
function gameAt(city, now) {
  const node = NET.idIndex.get(city.nodes[0]);
  const from = NET.adj[node][0][0];
  const end = NET.nodes.find((n) => n.name === '名古屋').idx;
  const g = E.newGame(NET, { start: from, end, distKm: 300, storyPromise: false }, now, { pace: PACE });
  const tree = NET.dijkstra(from, 200);
  g.candidates = [{ node, km: 1, fare: 34, toEndKm: 1, closer: true, isEnd: false, stamped: false, mission: true, story: false, path: NET.pathFromTree(tree, node) }];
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
  const state = () => page.evaluate(() => window.stampTrip.state());
  const openGame = async (city) => {
    await page.goto(base, { waitUntil: 'load' });
    await page.evaluate(([k, g]) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(g)); }, [KEY, gameAt(city, Date.now())]);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
    await page.click('#btn-continue');
    await page.waitForSelector('#city-area .city-intro');
  };
  // 某元素完整落在上方地圖與底部固定列之間，且沒有橫向捲動
  const layout = async (label, sels) => {
    const r = await page.evaluate((ss) => {
      const top = document.getElementById('map-wrap').getBoundingClientRect().bottom;
      const bottom = document.querySelector('.bar').getBoundingClientRect().top;
      return {
        sw: document.documentElement.scrollWidth,
        out: ss.filter((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top < top - 1 || b.bottom > bottom + 1 || b.right > 390; }),
      };
    }, sels);
    check(label + '：scrollWidth ≤ 390、重點內容沒被地圖或底部列擋住', r.sw <= 390 && !r.out.length, JSON.stringify(r));
  };
  const shot = async (name) => { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(OUT, name) }); };

  const city = CITIES.byId.get('city-minato');
  const q = city.challenges[0];
  await openGame(city);
  // 冷卻說明貼齊地圖下緣
  await page.evaluate(() => {
    const y = document.getElementById('roll-panel').getBoundingClientRect().top - document.getElementById('map-wrap').getBoundingClientRect().bottom;
    window.scrollBy({ top: y - 6, behavior: 'instant' });
  });
  await shot('city-01-cooldown-intro-390.png');
  const t1 = await page.textContent('#roll-panel');
  check('冷卻中：倒數、城市名稱與介紹都在，擲骰停用', /冷卻中（/.test(t1) && t1.includes(city.name) && t1.includes(city.intro) && await page.isDisabled('#btn-roll'));
  await layout('冷卻畫面', ['#roll-cd-text', '#btn-roll', '.city-intro']);

  await page.click('.city-ch[data-id="' + q.id + '"] .city-take');
  await page.click('.city-ch[data-id="' + q.id + '"] details summary');
  await shot('city-02-challenge-open-390.png');
  const box = '.city-ch[data-id="' + q.id + '"]';
  check('挑戰進行中：題目、三個選項、出處', (await page.textContent(box)).includes(q.prompt) && await page.locator(box + ' .opts button:enabled').count() === 3 && (await page.textContent(box)).includes(q.source_url));
  await layout('挑戰進行中', [box + ' .opts', box + ' details']);

  const before = await state();
  await page.click(box + ' .opts button[data-k="' + q.answer + '"]');
  await shot('city-03-challenge-done-390.png');
  const after = await state();
  const t3 = await page.textContent(box);
  check('冷卻中答對：旅費 +300、回饋與解說可見、選項停用', after.cooldownUntil > Date.now() && (after.money - after.earnedBusk) - (before.money - before.earnedBusk) === 300 && /答對了！得到 300 旅費/.test(t3) && t3.includes(q.explain) && await page.locator(box + ' .opts button:enabled').count() === 0);
  await layout('挑戰完成', [box + ' .verdict']);

  // 重新整理後仍是已完成、不能再領
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
  await page.click('#btn-continue');
  check('重新整理後該題仍完成', await page.getAttribute(box, 'data-status') === 'correct' && await page.locator(box + ' .opts button:enabled').count() === 0);

  // 冷卻結束時正在作答：不收起；擲骰後收成一行；車站面板的按鈕可展開
  const q2 = city.challenges[1];
  const box2 = '.city-ch[data-id="' + q2.id + '"]';
  await page.click(box2 + ' .city-take');
  await page.waitForFunction(() => !document.getElementById('btn-roll').disabled, null, { timeout: 70000 });
  check('冷卻結束時作答中的題目沒有被收起', await page.locator(box2 + ' .opts button:enabled').count() === 3);
  await page.click('#btn-roll');
  check('擲骰後收成一行', await page.locator('#city-area details.city-box:not([open])').count() === 1);
  await page.click('#btn-city-jump');
  check('車站面板的按鈕可展開當地介紹', await page.locator('#city-area details.city-box[open]').count() === 1);

  // 17 站：展開全部挑戰與出處（長網址）都不可橫向捲動
  let wide = [];
  for (const c of CITIES.list) {
    await openGame(c);
    for (const x of c.challenges) {
      await page.click('.city-ch[data-id="' + x.id + '"] .city-take');
      await page.click('.city-ch[data-id="' + x.id + '"] .opts button[data-k="' + (x.answer + 1) % 3 + '"]');
    }
    const r = await page.evaluate(() => {
      document.querySelectorAll('#city-area details').forEach((d) => { d.open = true; });
      const el = [...document.querySelectorAll('#city-area *')].some((e) => e.getBoundingClientRect().right > 390);
      return { sw: document.documentElement.scrollWidth, body: document.body.scrollWidth, el, wrong: document.querySelectorAll('.city-ch[data-status="wrong"]').length };
    });
    if (r.sw > 390 || r.body > 390 || r.el || r.wrong !== c.challenges.length) wide.push(c.id + JSON.stringify(r));
  }
  check('17 站全部作答並展開出處：沒有橫向捲動', !wide.length, wide.join('；'));

  // 壞的城市欄位不會讓整局消失
  const broken = gameAt(city, Date.now());
  broken.cityAnswers = { [q.id]: null };
  await page.evaluate(([k, g]) => { localStorage.setItem(k, JSON.stringify(g)); }, [KEY, broken]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
  check('城市欄位損毀的存檔仍可繼續', await page.isVisible('#btn-continue') && (await page.evaluate(() => window.stampTrip.notes())).length === 0);
  check('沒有頁面錯誤', errors.length === 0, errors.join('|'));
  await browser.close();
  srv.close();
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
