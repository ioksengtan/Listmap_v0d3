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
// 測試端自己建一份路網（與頁面讀同一個 network.json，節點索引一致），只用來決定「點哪張候選卡」
const E = require(path.join(ROOT, 'exp/jr-station-stamps-data/engine.js'));
const NET = E.buildNet(JSON.parse(fs.readFileSync(path.join(ROOT, 'exp/jr-station-stamps-data/network.json'), 'utf8')));
// 正式題庫有沒有對應多個車站的（有的話，「答錯→同題庫另一站再答」才有可能在正式資料上端對端走到）
const BANK_NODES = new Map();
MISSIONS.forEach((m) => { if (!BANK_NODES.has(m.bank)) BANK_NODES.set(m.bank, new Set()); m.nodes.forEach((id) => BANK_NODES.get(m.bank).add(id)); });
const MULTI_BANKS = [...BANK_NODES].filter(([, s]) => s.size > 1).map(([b]) => b);
const results = [];
// 在頁面內讀取計時相關的畫面狀態（同一個畫面週期內一次讀完）
function timerSnapshot() {
  const $ = (id) => document.getElementById(id);
  const txt = (id) => ($(id) ? $(id).textContent.trim() : '');
  const st = window.stampTrip.state();
  const b = $('btn-roll');
  const t = Date.now();
  return {
    over: st.over,
    cooldownUntil: st.cooldownUntil,
    lastLegT: st.legs.length ? st.legs[st.legs.length - 1].t : null,
    cdLeft: window.StampTripEngine.cooldownLeft(st, t),
    canRoll: window.StampTripEngine.canRoll(st, t),
    disabled: b ? b.disabled : null,
    label: b ? b.textContent.trim() : '',
    hud: txt('roll-timer'),
    busk: txt('busk-timer'),
    cdText: txt('roll-cd-text'),
    live: txt('timer-live'),
    paceNote: $('pace-note').hidden ? '' : txt('pace-note'),
    roll: txt('roll-panel'),
    panels: txt('status-panel') + ' ' + txt('roll-panel'),
  };
}
// 捲到頁面最底後，量最後一個元素（頁尾最後一段）的下緣與底部固定列的上緣
async function bottomClearance(pg) {
  await pg.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await pg.waitForTimeout(150);
  return pg.evaluate(() => {
    const main = document.querySelector('main');
    let last = main.lastElementChild;
    while (last && last.lastElementChild) last = last.lastElementChild;
    const bar = document.querySelector('.bar');
    const lb = last.getBoundingClientRect().bottom, bt = bar.getBoundingClientRect().top;
    return { ok: lb <= bt, lastBottom: Math.round(lb), barTop: Math.round(bt), scrollY: Math.round(window.scrollY), tag: last.tagName + ':' + last.textContent.trim().slice(0, 12) };
  });
}
// 點擊位置上真的是這顆按鈕（沒有被遮罩、彈窗或其他元素蓋住），且不在 inert 範圍裡
async function reallyClickable(pg, sel) {
  return pg.evaluate((s) => {
    const b = document.querySelector(s);
    if (!b) return { ok: false, why: 'missing' };
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const inert = !!b.closest('[inert]');
    const open = [...document.querySelectorAll('dialog[open]')].map((d) => d.id);
    return { ok: !!hit && (hit === b || b.contains(hit)) && !inert && !b.disabled && open.length === 0, hit: hit ? (hit.id || hit.tagName) : null, inert, open, disabled: b.disabled, text: b.textContent.trim() };
  }, sel);
}
async function focusVisibleThenTab(pg) {
  const read = () => pg.evaluate(() => {
    const e = document.activeElement, r = e && e.getBoundingClientRect();
    return { tag: e ? e.tagName : '', id: e ? e.id : '', cls: e ? e.className : '', label: e ? e.getAttribute('aria-label') : '',
      visible: !!r && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth };
  });
  const active = await read();
  await pg.keyboard.press('Tab');
  const afterTab = await read();
  return { active, afterTab, ok: active.visible && afterTab.visible && /(^| )cand( |$)/.test(String(afterTab.cls)) };
}
async function inspectMapFocusAndTab(pg) {
  const before = await pg.evaluate(() => {
    const map = document.getElementById('map-wrap');
    const names = [...document.querySelectorAll('.cand .nm')].map((e) => e.textContent.trim());
    const shift = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    map.dispatchEvent(shift);
    const control = document.querySelector('#map a, #map button');
    let controlPrevented = null;
    if (control) {
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      control.dispatchEvent(tab);
      controlPrevented = tab.defaultPrevented;
    }
    map.focus();
    return { id: document.activeElement.id, label: map.getAttribute('aria-label'), names, shiftPrevented: shift.defaultPrevented, controlPrevented };
  });
  const tab = await focusVisibleThenTab(pg);
  return { before, tab };
}
async function countTimerLiveWrites(pg, milliseconds) {
  return pg.evaluate((ms) => new Promise((resolve) => {
    const target = document.getElementById('timer-live');
    let writes = 0;
    const observer = new MutationObserver((records) => { writes += records.length; });
    observer.observe(target, { childList: true, characterData: true, subtree: true });
    setTimeout(() => { observer.disconnect(); resolve(writes); }, ms);
  }), milliseconds);
}
function check(name, ok, extra) { results.push({ name, ok: !!ok, extra: extra || '' }); console.log((ok ? '✓ ' : '✗ ') + name + (extra ? ' — ' + extra : '')); }

// 剛在頁面上點了正解之後：旅費（扣掉同時間的街頭表演收入）剛好多了該題 reward、畫面寫「答對」、解說、出處連結與查核日；
// 這個題庫本局已結束：重新整理後同站不再有可按的選項、引擎對該題庫所有車站都回報不開放、任務收入不再增加。
// before 是點擊前的 window.stampTrip.state()。
async function checkCorrect(pg, before, q, label) {
  const after = await pg.evaluate(() => window.stampTrip.state());
  const gotMission = after.earnedMission - before.earnedMission;
  const gotNet = (after.money - after.earnedBusk) - (before.money - before.earnedBusk);
  const ui = await pg.evaluate(() => {
    const area = document.getElementById('mission-area');
    const v = area.querySelector('.verdict');
    const a = area.querySelector('.note a');
    return {
      verdict: v ? v.textContent : '', ok: !!(v && v.classList.contains('ok')),
      text: area.textContent,
      href: a ? a.getAttribute('href') : '', rel: a ? a.getAttribute('rel') || '' : '', target: a ? a.getAttribute('target') : '', linkText: a ? a.textContent : '',
      enabled: [...area.querySelectorAll('.opts button')].filter((b) => !b.disabled).length,
      answerMark: [...area.querySelectorAll('.opts button.is-answer')].map((b) => b.textContent),
    };
  });
  check(label + '：旅費增加該題 reward（' + q.reward + '，已扣除同時間的街頭表演）', gotMission === q.reward && gotNet === q.reward, 'earnedMission +' + gotMission + '、money−earnedBusk +' + gotNet);
  check(label + '：畫面顯示「答對」與得到的旅費、正解標記，選項全部停用',
    ui.ok && /^答對了！得到 [\d,]+ 旅費/.test(ui.verdict) && ui.verdict.includes(q.reward.toLocaleString('en-US')) && ui.enabled === 0 && ui.answerMark.length === 1, ui.verdict);
  check(label + '：顯示解說、出處連結（https、rel=noopener、target=_blank、中文出處標題）與查核日',
    !!q.explain && ui.text.includes(q.explain) && /^https:\/\//.test(ui.href) && ui.href === q.source_url && /\bnoopener\b/.test(ui.rel) && ui.target === '_blank' &&
    ui.linkText === q.source_label && /[一-鿿]/.test(ui.linkText) && !/^https?:/.test(ui.linkText) && ui.text.includes('查核日 ' + q.source_checked) && /^\d{4}-\d{2}-\d{2}$/.test(q.source_checked),
    ui.linkText + ' → ' + ui.href + ' rel=' + ui.rel + '；查核日 ' + q.source_checked);
  // 同題庫同局不再給報酬
  const nodes = [...BANK_NODES.get(q.bank)].map((id) => NET.idIndex.get(id));
  const closed = await pg.evaluate(([bank, ns]) => { const s = window.stampTrip.state(); return ns.map((n) => window.StampTripEngine.bankOpenAt(s, bank, n)); }, [q.bank, nodes]);
  await pg.reload({ waitUntil: 'load' });
  await pg.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
  if (await pg.locator('#btn-continue').isVisible()) await pg.click('#btn-continue');
  await pg.waitForTimeout(300);
  const re = await pg.evaluate(() => ({
    take: !!document.getElementById('btn-take'),
    enabled: [...document.querySelectorAll('#mission-area .opts button')].filter((b) => !b.disabled).length,
    st: window.stampTrip.state(),
  }));
  check(label + '：該題庫同局不再給報酬（banks 記為 done、所有對應車站都不開放、重新整理後同站沒有「接任務」也沒有可按選項、任務收入不變）',
    after.banks[q.bank] === 'done' && closed.every((x) => x === false) && !re.take && re.enabled === 0 && re.st.earnedMission === after.earnedMission && re.st.banks[q.bank] === 'done',
    q.bank + ' 站 ' + nodes.length + '；earnedMission ' + after.earnedMission + ' → ' + re.st.earnedMission);
}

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
  const fastLiveWrites = await countTimerLiveWrites(page, 20000);
  check('pace=3600：實際監看 #timer-live 20 秒，寫入次數按 60 秒上限比例不超過 2 次', fastLiveWrites <= 2, String(fastLiveWrites));

  let shotRoll = false, shotMission = false, steps = 0, missions = 0, refreshChecked = false, wrongTested = null, wrongAfterMove = false;
  let rollScrollChecked = false, mapBtnChecked = false, detourChecked = false;
  let retried = false, retryInfo = null, correctChecked = false;
  const ANSWER_LOOKUP = (st) => (st && st.missionDraw && st.missionDraw.qid ? ANSWER.get(st.missionDraw.qid) : null);
  const t0 = Date.now();
  while (steps < 80 && Date.now() - t0 < 240000) {
    if (await page.locator('#end-dialog[open]').count()) break;
    // 可擲骰就擲
    const rollBtn = page.locator('#btn-roll');
    if (await rollBtn.count() && await rollBtn.isEnabled()) {
      if (!rollScrollChecked && steps >= 1) {
        // 擲骰完成要自動捲回頂端；減少動態時用 auto，點完立刻就在頂端
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
        await page.waitForTimeout(100);
        const yBefore = await page.evaluate(() => window.scrollY);
        await page.evaluate(() => document.getElementById('btn-roll').click());
        const yAfter = await page.evaluate(() => window.scrollY);
        const nc = await page.locator('.cand').count();
        if (nc > 0) {
          check('擲骰完成後自動捲回頂端（prefers-reduced-motion: reduce → auto，點完同一輪就到 0）', yBefore > 200 && yAfter === 0, 'scrollY ' + yBefore + ' → ' + yAfter);
          const focus = await inspectMapFocusAndTab(page);
          const namesOk = focus.before.names.every((name) => focus.before.label.includes(name));
          check('擲骰後精確聚焦 map-wrap，名稱含三站；Shift+Tab 與地圖控制項 Tab 不攔截，正向 Tab 才進候選',
            focus.before.id === 'map-wrap' && namesOk && !focus.before.shiftPrevented && focus.before.controlPrevented !== true && focus.tab.ok && errors.length === 0,
            JSON.stringify(focus) + ' errors=' + errors.join('|'));
          rollScrollChecked = true;
        }
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      } else {
        await rollBtn.click();
      }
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
    if (!detourChecked) {
      // 候選卡本身資訊足夠：編號、站名、路線、公里、車資、到終點公里；「離終點不會更近」的卡有說明，其他卡沒有
      const cards = await page.$$eval('.cand', (els) => els.map((e) => ({
        num: (e.querySelector('.num') || {}).textContent, nm: (e.querySelector('.nm') || {}).textContent, text: e.textContent,
        notCloser: [...e.querySelectorAll('.tag')].some((t) => t.textContent === '離終點不會更近'),
        why: e.querySelector('.why') ? e.querySelector('.why').textContent : null,
        mapBtn: !!e.parentElement.querySelector('.cand-map'),
      })));
      const infoOk = cards.every((c, k) => c.num === String(k + 1) && c.nm && /所屬路線：/.test(c.text) && /路徑約 [\d.]+ 公里/.test(c.text) && /車資 [\d,]+ 旅費/.test(c.text) && /到終點約 [\d.]+ 公里/.test(c.text) && c.mapBtn);
      check('候選卡有編號、站名、路線、公里、車資、到終點公里與「在地圖上看」按鈕', infoOk, cards.map((c) => c.num + c.nm).join('/'));
      const whyOk = cards.every((c) => (c.notCloser ? !!c.why && (/^值得考慮：.+。$/.test(c.why) || /^繞路也算旅行/.test(c.why)) : c.why === null));
      check('「離終點不會更近」的卡附一句為什麼值得選（其他卡不附）', whyOk, cards.filter((c) => c.why).map((c) => c.nm + '：' + c.why).join(' ｜ ') || '這次三張都是更近站或終點');
      detourChecked = true;
    }
    if (!mapBtnChecked && n >= 2) {
      // 往下捲到候選卡，點最後一張的「在地圖上看」：捲回頂端、該卡選取、地圖上的編號變成高亮色並移到地圖中央附近
      const k = n - 1;
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await page.waitForTimeout(100);
      const y0 = await page.evaluate(() => window.scrollY);
      await page.locator('.cand-map').nth(k).click();
      await page.waitForTimeout(1500);
      const r = await page.evaluate((k) => {
        const nm = document.querySelectorAll('.cand .nm')[k].textContent;
        const mk = [...document.querySelectorAll('#map .leaflet-marker-icon')].find((e) => e.getAttribute('title') === '候選 ' + (k + 1) + '：' + nm);
        const mr = document.getElementById('map').getBoundingClientRect();
        const out = { y: window.scrollY, pressed: document.querySelector('.cand[data-k="' + k + '"]').getAttribute('aria-pressed'), onMap: document.querySelector('.cand-wrap[data-k="' + k + '"]').classList.contains('on-map'), marker: !!mk };
        if (mk) {
          const r = mk.getBoundingClientRect();
          out.bg = getComputedStyle(mk.querySelector('span')).backgroundColor;
          out.dx = Math.round(r.left + r.width / 2 - (mr.left + mr.width / 2));
          out.dy = Math.round(r.top + r.height / 2 - (mr.top + mr.height / 2));
          out.inside = r.left >= mr.left && r.right <= mr.right && r.top >= mr.top && r.bottom <= mr.bottom;
        }
        return out;
      }, k);
      check('「在地圖上看」：捲回頁面頂端、卡片選取、地圖定位到該候選並高亮',
        y0 > 200 && r.y <= 1 && r.pressed === 'true' && r.onMap && r.marker && r.inside && r.bg === 'rgb(168, 53, 42)' && Math.abs(r.dx) <= 40 && Math.abs(r.dy) <= 40, JSON.stringify(Object.assign({ y0 }, r)));
      const focus = await page.evaluate(() => ({ id: document.activeElement.id, label: document.activeElement.getAttribute('aria-label') || '' }));
      const highlightedName = await page.locator('.cand .nm').nth(k).textContent();
      const zoom = page.locator('.leaflet-control-zoom-in');
      let controlTabOk = true;
      if (await zoom.count()) {
        await zoom.click();
        await page.keyboard.press('Tab');
        controlTabOk = !(await page.evaluate(() => document.activeElement.classList.contains('cand')));
      }
      check('「在地圖上看」後精確聚焦 map-wrap、名稱含高亮站名；點地圖控制項後 Tab 不被強制跳候選',
        focus.id === 'map-wrap' && focus.label.includes(highlightedName) && controlTabOk && errors.length === 0,
        JSON.stringify({ focus, highlightedName, controlTabOk }) + ' errors=' + errors.join('|'));
      await page.screenshot({ path: path.join(OUT, '07-show-on-map.png') });
      const clear = await bottomClearance(page);
      check('對局中捲到最底：最後一個元素的下緣高於底部固定列上緣', clear.ok, JSON.stringify(clear));
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      mapBtnChecked = true;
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
    if (wrongTested && !retried) {
      // 答錯後還沒回原站再答：候選裡有原站就選它（已蓋章的站只會以「保留任務候選位」出現，卡上要標有見聞任務），
      // 否則選不是終點、路網上離原站最近的一張，讓下一次擲骰有機會把原站排進任務候選位
      const cs = (await page.evaluate(() => window.stampTrip.state())).candidates || [];
      const back = cs.findIndex((c) => c.node === wrongTested.node);
      if (back >= 0) {
        check('答錯後離開，原站以「有見聞任務」的候選卡再度出現', /有見聞任務/.test(info[back]), info[back].replace(/\s+/g, ' ').slice(0, 80));
        pick = back;
      } else {
        const dA = NET.distFrom(wrongTested.node).dist;
        pick = -1;
        cs.forEach((c, i) => { if (!c.isEnd && (pick < 0 || dA[c.node] < dA[cs[pick].node])) pick = i; });
      }
    }
    if (pick < 0) pick = info.findIndex((t) => t.includes('有見聞任務') && t.includes('更近'));
    if (pick < 0) pick = info.findIndex((t) => t.includes('有見聞任務'));
    if (pick < 0) pick = info.findIndex((t) => t.includes('比現在更近終點'));
    if (pick < 0) pick = 0;
    await page.locator('.cand').nth(pick).click();
    await page.click('#btn-go');
    steps++;
    if (steps === 1) {
      // 測試加速 ×3600：冷卻只剩實際 1 秒，但走完一步後的畫面就要看得到「冷卻中」與小數秒倒數
      const s = await page.evaluate(timerSnapshot);
      if (!s.over) {
        check('pace=3600 走完一步：擲骰按鈕 disabled 並顯示「冷卻中（N.N 秒）」、canRoll 為 false',
          s.disabled === true && /^冷卻中（\d\.\d 秒）$/.test(s.label) && s.canRoll === false && s.cdLeft > 0 && s.cdLeft <= 1000, JSON.stringify({ label: s.label, cdLeft: s.cdLeft }));
        // 讀屏區先播「抵達…」，下一個畫面週期（250 毫秒）換回倒數；冷卻還剩約 0.7 秒
        await page.waitForTimeout(300);
        const s1 = await page.evaluate(timerSnapshot);
        check('pace=3600 面板倒數、說明文字、街頭表演都用小數秒，畫面與讀屏不出現「分鐘」',
          /^\d\.\d 秒$/.test(s.hud) && /^\d\.\d 秒$/.test(s.busk) && /^\d\.\d 秒$/.test(s.cdText) && !/分鐘/.test(s.panels + s1.panels + s1.live) &&
          /15 秒內可擲骰/.test(s1.live) && s1.disabled === true && /^冷卻中（(0\.\d|1\.0) 秒）$/.test(s1.label) && s1.cdText === s1.hud,
          [s.hud, s.busk, s.cdText, s1.label, s1.hud, s1.live].join(' ｜ '));
        check('pace=3600 明寫「測試加速 ×3600：1 小時冷卻＝實際 1 秒」', s.paceNote.includes('測試加速 ×3600：1 小時冷卻＝實際 1 秒') && s.roll.includes('測試加速 ×3600：1 小時冷卻＝實際 1 秒'), s.paceNote);
        const back = await page.waitForFunction(() => { const b = document.getElementById('btn-roll'); return b && !b.disabled && b.textContent === '擲骰（出三個候選）'; }, null, { timeout: 3000 }).then(() => true, () => false);
        const after = await page.evaluate(timerSnapshot);
        check('pace=3600 約 1 秒後冷卻結束：按鈕恢復可按、面板顯示「現在可以」', back && after.hud === '現在可以', after.label + ' ｜ ' + after.hud);
      }
    }
    await page.waitForTimeout(600);
    // 任務
    if (await page.locator('#btn-take').count()) {
      const takeText = await page.locator('#mission-area').textContent();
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
      } else if (q) {
        const isRetry = !!(wrongTested && !retried && st.cur === wrongTested.node && q.bank === wrongTested.bank);
        if (isRetry) {
          retryInfo = { station: await page.evaluate((i) => window.stampTrip.nodeName(i), st.cur), qid: q.id, steps };
          const w = st.wrong && st.wrong[q.bank];
          check('離開再回到答錯的原站：有「接任務」，並寫「上次答錯的題庫，現在可以再試一次」',
            /上次答錯的題庫，現在可以再試一次/.test(takeText) && w && w.left === true, retryInfo.station + ' ' + q.id + ' ' + JSON.stringify(w));
        }
        await page.locator('#mission-area .opts button').nth(q.answer).click();
        await page.waitForTimeout(150);
        if (!correctChecked || isRetry) {
          await checkCorrect(page, st, q, isRetry ? '回原站再答一次並答對' : '答對流程');
          correctChecked = true;
        }
        if (isRetry) retried = true;
      } else {
        await page.locator('#mission-area .opts button').nth(0).click();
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
  {
    // 關掉結算彈窗後，底部固定列（戳章冊、看結算、再玩一次）仍可點，不被遮罩或 inert 卡住
    const how = endOpen ? '抵達終點' : '提早結束（這局沒走到終點）';
    await page.waitForTimeout(200);
    await page.click('#end-dialog .dlg-close');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 3000 }).catch(() => {});
    const bBook = await reallyClickable(page, '#btn-book');
    const bEnd = await reallyClickable(page, '#btn-end');
    const bAgain = await reallyClickable(page, '#btn-again-bar');
    check(how + '：關閉結算彈窗後底部列的「戳章冊」「看結算」「再玩一次」都在最上層、可點、沒有 inert',
      bBook.ok && bEnd.ok && bAgain.ok && bEnd.text === '看結算' && bAgain.text === '再玩一次', JSON.stringify([bBook, bEnd, bAgain]));
    await page.screenshot({ path: path.join(OUT, '08-after-end-bar.png') });
    await page.click('#btn-book');
    const bookOpened = await page.waitForSelector('#book-dialog[open]', { timeout: 3000 }).then(() => true, () => false);
    await page.click('#book-dialog .dlg-close');
    const bookClosed = await page.waitForFunction(() => !document.getElementById('book-dialog').open, null, { timeout: 3000 }).then(() => true, () => false);
    check(how + '：關閉彈窗後點「戳章冊」能開、能關', bookOpened && bookClosed);
    await page.click('#btn-end');
    const endAgain = await page.waitForSelector('#end-dialog[open]', { timeout: 3000 }).then(() => true, () => false);
    check(how + '：點底部列「看結算」能再開結算', endAgain);
    if (endAgain) await page.click('#end-dialog .dlg-close');
    const clear = await bottomClearance(page);
    check('結束後捲到最底：最後一個元素的下緣高於底部固定列上緣', clear.ok, JSON.stringify(clear));
  }
  check('無水平捲動（結束後）', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check('答錯規則端對端已執行', !!wrongTested && wrongAfterMove, wrongTested ? '' : '這局沒有碰到任務站');
  check('答對流程端對端已執行', correctChecked);
  check('答錯→離開→回到原站真的再答一次並答對（只用公開點按）', retried, retryInfo ? retryInfo.station + '（' + retryInfo.qid + '，第 ' + retryInfo.steps + ' 步）' : '沒有走回原站');
  console.log('· 正式 missions.json 對應多站的題庫：' + (MULTI_BANKS.length ? MULTI_BANKS.join('、') : '沒有（' + BANK_NODES.size + ' 個題庫各只對應一站）；「答錯→同題庫另一站再答」改由 npm test 的人工小圖＋假題庫單元測試證明'));
  results.push({ name: '正式資料多站題庫', ok: true, extra: MULTI_BANKS.length ? MULTI_BANKS.join('、') : 'none' });
  check('沒有頁面錯誤', errors.length === 0, errors.slice(0, 3).join(' | '));

  // 正式鍵與測試鍵分開：不帶 pace 開頁，不應看到測試對局
  const p2 = await ctx.newPage();
  await p2.goto(base + '?seed=7', { waitUntil: 'load' });
  await p2.waitForFunction(() => window.stampTrip && window.stampTrip.ready(), null, { timeout: 60000 });
  const keys2 = await p2.evaluate(() => window.stampTrip.keys);
  check('pace=1 使用正式鍵且與測試鍵不同', keys2.game !== keys.game && !/test/.test(keys2.game), JSON.stringify(keys2));
  check('pace=1 沒有測試橫幅', !(await p2.locator('#pace-banner').isVisible()));

  // 正式節奏（不加速）：走一步後 cooldownUntil = 出發時間 + 1 小時，期間按鈕 disabled、面板約 59:5x 倒數
  {
    const p2errors = [];
    p2.on('pageerror', (e) => p2errors.push(String(e)));
    await p2.click('#btn-new');
    await p2.waitForSelector('#btn-confirm-pair', { state: 'visible' });
    await p2.click('#btn-confirm-pair');
    await p2.waitForSelector('#btn-roll', { state: 'visible' });
    const normalLiveWrites = await countTimerLiveWrites(p2, 60000);
    check('pace=1：實際監看 #timer-live 60 秒，寫入次數不超過 5 次', normalLiveWrites <= 5, String(normalLiveWrites));
    const first = await p2.evaluate(timerSnapshot);
    check('pace=1 開局：第一次可立刻擲骰', first.disabled === false && first.hud === '現在可以' && first.label === '擲骰（出三個候選）', first.label);
    await p2.click('#btn-roll');
    await p2.waitForSelector('.cand');
    // 選一個不是終點的候選，才會留在冷卻中（走到終點就結束了）
    const endTag = await p2.$$eval('.cand', (els) => els.map((e) => !!e.querySelector('.tag.end')));
    const k = endTag.findIndex((x) => !x);
    await p2.locator('.cand').nth(k < 0 ? 0 : k).click();
    await p2.click('#btn-go');
    const s0 = await p2.evaluate(timerSnapshot);
    check('pace=1 剛走完：按鈕立刻 disabled，倒數 60:00 或 59:59', s0.disabled === true && /^(60:00|59:59)$/.test(s0.hud), s0.label + ' ｜ ' + s0.hud);
    await p2.waitForTimeout(1500);
    const s = await p2.evaluate(timerSnapshot);
    const leg = s.lastLegT;
    check('pace=1 走完一步：cooldownUntil = 出發時間 + 1 小時（3,600,000 毫秒）、canRoll 為 false',
      !s.over && s.cooldownUntil - leg === 3600000 && s.canRoll === false && s.cdLeft > 3590000, JSON.stringify({ diff: s.cooldownUntil - leg, cdLeft: s.cdLeft }));
    check('pace=1 冷卻中：擲骰按鈕 disabled、顯示「冷卻中（59:5x）」，面板倒數 59:5x',
      s.disabled === true && /^冷卻中（59:5\d）$/.test(s.label) && /^59:5\d$/.test(s.hud), s.label + ' ｜ ' + s.hud);
    check('pace=1 說明文字與讀屏：≥90 秒時寫「約 60 分鐘」，街頭表演倒數 mm:ss，沒有測試加速說明',
      s.cdText === '約 60 分鐘' && /約 60 分鐘/.test(s.live) && !/秒/.test(s.live) && /^\d\d:\d\d$/.test(s.busk) && s.paceNote === '' && !/測試加速/.test(s.panels),
      s.cdText + ' ｜ ' + s.live + ' ｜ ' + s.busk);
    await p2.waitForTimeout(2200);
    const s2 = await p2.evaluate(timerSnapshot);
    check('pace=1 兩秒後仍在冷卻、倒數往下走', s2.disabled === true && /^59:5\d$/.test(s2.hud) && s2.cdLeft < s.cdLeft - 1500 && /^冷卻中（59:5\d）$/.test(s2.label), s.hud + ' → ' + s2.hud);
    await p2.evaluate(() => { const b = document.getElementById('status-panel'); const m = document.getElementById('map-wrap'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - (m ? m.getBoundingClientRect().height : 0) - 8); });
    await p2.waitForTimeout(300);
    await p2.screenshot({ path: path.join(OUT, '06-cooldown-pace1.png') });
    check('pace=1 冷卻畫面截圖、沒有頁面錯誤', p2errors.length === 0, '06-cooldown-pace1.png ' + p2errors.join('|'));
    // 收尾：結束這局正式對局，避免把測試留在正式鍵裡
    await p2.click('#btn-end'); await p2.click('#btn-end-yes');
    await p2.evaluate((k) => { localStorage.removeItem(k.game); localStorage.removeItem(k.book); }, keys2);
  }

  const bad = await page.$$eval('button', (bs) => bs.filter((b) => b.offsetParent && (b.getBoundingClientRect().height < 40)).map((b) => b.textContent.trim().slice(0, 12)));
  check('可見按鈕高度皆 ≥ 40 像素', bad.length === 0, bad.join(','));

  await browser.close(); srv.close();
  fs.writeFileSync(path.join(OUT, 'e2e-results.json'), JSON.stringify(results, null, 1));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
