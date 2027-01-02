// Route game experiment (exp/route-game.html): static checks plus seeded auto-play in Chromium at phone width.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { assertNavigationMatchesBase, matchesAllowedNavigation } = require('./git-base-diff');

const repo = path.resolve(__dirname, '..');
const root = path.join(repo, '_site');
const viewport = { width: 390, height: 844 };
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png'
};

function staticChecks() {
    const html = fs.readFileSync(path.join(repo, 'exp', 'route-game.html'), 'utf8');
    const index = fs.readFileSync(path.join(repo, 'exp', 'index.html'), 'utf8');
    assert(index.includes('href="route-game.html"'), 'exp/index.html links to route-game.html');
    assert(html.includes('../data/static.json'), 'reads ../data/static.json at runtime');
    assert(html.includes('route-game-data/nodes.json'), 'reads exp/route-game-data/nodes.json');
    assert(html.includes('https://www.openstreetmap.org/copyright'), 'OpenStreetMap tile attribution link');
    assert(html.includes("'https://tile.openstreetmap.org/{z}/{x}/{y}.png'"), 'tiles come from tile.openstreetmap.org without subdomains');
    assert(!html.includes('{s}.tile.openstreetmap.org'), 'no {s} subdomain tile address');
    assert(html.includes('地圖圖磚來自 OpenStreetMap，圖上的界線不代表 Listmap 的立場。'), 'footer boundary disclaimer');
    assert(html.includes('Made with Natural Earth.'), 'footer keeps the Natural Earth credit');
    assert(html.includes('href="route-game-data/README.md"'), 'footer keeps the data notes link');
    assert(/var ARRIVE_WITHIN_KM = 50;/.test(html), 'arrival radius constant is 50 km');
    assert(!html.includes('本段加長'), 'the extend card is renamed everywhere');
    assert(html.includes('這一程走更遠'), 'new name for the extend card');
    assert(!/\.map-card\s*\{[^}]*overflow:\s*hidden/.test(html), '.map-card does not clip the tile attribution');
    assert(!/\bcc\s*:/.test(html.match(/function prepare[\s\S]*?nodes\.length;/)[0]), 'prepare() does not copy the country field');
    assert(html.includes('https://ourairports.com/data/'), 'footer lists OurAirports with https address');
    assert(html.includes('https://www.naturalearthdata.com/'), 'footer lists Natural Earth with https address');
    assert(html.includes('國際航空運輸協會（International Air Transport Association）機場代碼'),
        'first mention of the airport code spells out the full name');
    const keys = html.match(/localStorage\.(?:get|set|remove)Item\(([^)]*)\)/g) || [];
    keys.forEach(k => assert(/KEY_(GAMES|CURRENT)/.test(k), 'local storage key goes through the prefixed constants: ' + k));
    assert(/var KEY_PREFIX = 'listmap-route-game-';/.test(html), 'storage key prefix');
    assert(!/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(html), 'no e-mail address in the page');
    // Visible text uses full names, not abbreviations.
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
    ['IATA', 'OSM', ' km', 'MVP'].forEach(a => assert(!visible.includes(a), 'visible text avoids abbreviation ' + a));
    const storybook = '  <li class="nav-item">\n    <a href="storybook.html">城市繪本集</a>\n  </li>\n';
    const manhole = '  <li class="nav-item">\n    <a class="nav-link" href="manhole.html" data-i18n="nav.manholeCovers">人孔蓋收集</a>\n  </li>\n';
    const stamps = '  <li class="nav-item"><a class="nav-link" href="station-stamps.html" data-i18n="nav.stationStamps">車站戳章集</a></li>\n';
    const base = storybook + manhole + '</ul>\n';
    const withStamps = storybook + manhole + stamps + '</ul>\n';
    assert.ok(matchesAllowedNavigation(base, base), 'unchanged navigation matches');
    assert.ok(matchesAllowedNavigation(base, withStamps), 'one station stamps link after the manhole link matches');
    assert.ok(matchesAllowedNavigation(storybook + '</ul>\n', storybook + manhole + stamps + '</ul>\n'), 'manhole then station stamps links added to an older base match');
    assert.ok(!matchesAllowedNavigation(base, withStamps + ' '), 'an extra space fails');
    assert.ok(!matchesAllowedNavigation(base, withStamps.replace('車站戳章集', '車站印章集')), 'a changed link label fails');
    assert.ok(!matchesAllowedNavigation(base, storybook + manhole + stamps + stamps + '</ul>\n'), 'a duplicate link fails');
    assert.ok(!matchesAllowedNavigation(base, stamps + base), 'a misplaced link fails');
    assert.ok(!matchesAllowedNavigation(base, storybook + stamps + manhole + '</ul>\n'), 'station stamps link before the manhole link fails');
    assert.ok(!matchesAllowedNavigation(base, storybook + '</ul>\n'), 'removing the manhole link fails');
    assert.ok(!matchesAllowedNavigation(base, withStamps.replace('人孔蓋收集', '人孔蓋')), 'a changed manhole label fails');
    const ga = '      <!-- Google tag (gtag.js) -->\n      <script async src="https://www.googletagmanager.com/gtag/js?id=G-T97FXT0K1E"></script>\n      <script>\n        window.dataLayer = window.dataLayer || [];\n        function gtag(){dataLayer.push(arguments);}\n        gtag(\'js\', new Date());\n        gtag(\'config\', \'G-T97FXT0K1E\');\n      </script>\n';
    const goat = '      <script data-goatcounter="https://ioksengtan.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>\n';
    assert.ok(matchesAllowedNavigation(ga + base, goat + withStamps), 'replacing Google Analytics with official GoatCounter still matches');
    const dailyFive = '                  <li class="nav-item"><a class="nav-link" href="daily-five.html" data-i18n="nav.dailyFive">每日全球五大事</a></li>\n';
    const withDailyFive = storybook + manhole + stamps + dailyFive + '</ul>\n';
    assert.ok(matchesAllowedNavigation(base, withDailyFive), 'daily world five link after the station stamps link matches');
    assert.ok(!matchesAllowedNavigation(base, storybook + manhole + dailyFive + stamps + '</ul>\n'), 'daily world five link before the station stamps link fails');
    assert.ok(!matchesAllowedNavigation(base, storybook + manhole + stamps + dailyFive + dailyFive + '</ul>\n'), 'a duplicate daily world five link fails');
    const gacha = '                  <li class="nav-item"><a class="nav-link" href="gacha.html" data-i18n="nav.tripGacha">行程扭蛋機</a></li>\n';
    const withGacha = storybook + manhole + stamps + dailyFive + gacha + '</ul>\n';
    assert.ok(matchesAllowedNavigation(base, withGacha), 'trip gacha link after the daily world five link matches');
    assert.ok(!matchesAllowedNavigation(base, storybook + manhole + stamps + gacha + dailyFive + '</ul>\n'), 'trip gacha link before the daily world five link fails');
    assert.ok(!matchesAllowedNavigation(base, storybook + manhole + stamps + dailyFive + gacha + gacha + '</ul>\n'), 'a duplicate trip gacha link fails');

    assert.ok(!matchesAllowedNavigation(ga + base, goat + withStamps + ' '), 'an extra space after the analytics swap still fails');
    assertNavigationMatchesBase(repo, ['game.html', 'index.html'], 'game.html 與首頁');
}

async function main() {
    staticChecks();
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
    assert(fs.existsSync(path.join(root, 'exp', 'route-game.html')), 'run npm run build:site first');

    const server = http.createServer((req, res) => {
        const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
        if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
        fs.readFile(file, (error, bytes) => {
            if (error) return res.writeHead(404).end();
            res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
            res.end(bytes);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const publicIds = new Set(JSON.parse(fs.readFileSync(path.join(root, 'data', 'static.json'), 'utf8')).stories
        .filter(s => String(s.visibility || '').trim() === 'public').map(s => String(s.story_id)));

    const browser = await chromium.launch({ executablePath });
    const games = 20;
    let won = 0, storySeen = 0, longGames = 0, extraAuto = 0, zhStamps = 0;
    try {
        const context = await browser.newContext({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true });
        await context.route(/tile\.openstreetmap\.org/, route => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e));
        page.on('dialog', d => d.accept());

        async function noSideScroll(label) {
            const w = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
            assert(w <= viewport.width, label + ': page is ' + w + 'px wide at ' + viewport.width + 'px (horizontal scroll)');
        }

        for (let g = 0; g < games; g++) {
            await page.goto(base + '/exp/route-game.html?seed=' + (1000 + g * 7), { waitUntil: 'load' });
            await page.waitForFunction(() => !document.getElementById('btn-new').disabled, null, { timeout: 30000 });
            if (g === 0) await noSideScroll('cover');
            await page.click('#btn-new');
            await page.waitForSelector('#screen-confirm:not([hidden])');

            const pair = await page.evaluate(() => {
                const st = window.routeGame.state();
                const d = window.routeGame.dist(st.start, st.end);
                const dS = window.routeGame.bfsFrom(st.start), dE = window.routeGame.bfsFrom(st.end);
                const nodes = window.routeGame.nodes();
                let storyPath = false;
                for (let v = 0; v < nodes.length; v++) {
                    if (nodes[v].stories.length && dS[v] >= 0 && dE[v] >= 0 && dS[v] + dE[v] <= 10) storyPath = true;
                }
                return { d, steps: dS[st.end], storyPath, mode: st.mode, kind: nodes[st.start].kind };
            });
            assert(pair.d >= 3000 && pair.d <= 8000, 'pair distance 3,000–8,000 km, got ' + pair.d);
            assert(pair.steps >= 3 && pair.steps <= 10, 'pair takes 3–10 steps');
            assert(pair.storyPath, 'a completable path passes an endpoint near a public landmark');
            assert.equal(pair.mode, pair.kind === 'airport' ? 'air' : 'sea', 'opening mode follows the start endpoint');
            if (g === 0) await noSideScroll('confirm');

            await closeDialog();
            await page.click('#btn-start');
            for (let turn = 0; turn < 80; turn++) {
                await closeDialog();
                const st = await page.evaluate(() => {
                    const s = window.routeGame.state();
                    return { over: s.over, phase: s.phase, stepsUsed: s.stepsUsed, maxSteps: s.maxSteps };
                });
                if (st.over) break;
                if (st.phase === 'await-draw') {
                    // "One more step" applies on pick, so a live game always has steps left to draw with.
                    const canDraw = await page.evaluate(() => !document.getElementById('btn-draw').disabled);
                    assert(canDraw, 'a game that is not over can always draw');
                    await page.click('#btn-draw');
                    continue;
                }
                const check = await page.evaluate(() => {
                    const rg = window.routeGame, s = rg.state();
                    const bad = [];
                    s.cards.forEach(c => {
                        if (c.type !== 'place') return;
                        const m = c.viaMode || s.mode;
                        const extra = c.extended ? rg.MODES[m].extend : 0;
                        if (!rg.legal(m, s.cur, c.node, extra)) bad.push(c.node);
                    });
                    // Story guarantee: after 4 legs without a story card, every draw carries a reachable story endpoint.
                    let guaranteeMissed = false;
                    if (s.legs.length >= 4 && !s.storyShown) {
                        const hasStoryCard = s.cards.some(c => c.type === 'place' && rg.nodes()[c.node].stories.length);
                        const anyReachable = rg.nodes().some((n, j) => n.stories.length &&
                            Object.keys(rg.MODES).some(m => rg.legal(m, s.cur, j, 0)));
                        guaranteeMissed = !hasStoryCard && anyReachable;
                    }
                    // Closer guarantee: whenever some endpoint closer to the goal is reachable (any transport mode),
                    // every draw carries at least one closer place card.
                    const now = rg.dist(s.cur, s.end);
                    const closerReachable = rg.nodes().some((n, j) => rg.dist(j, s.end) < now - 1e-6 &&
                        Object.keys(rg.MODES).some(m => rg.legal(m, s.cur, j, 0)));
                    const closerCard = s.cards.some(c => c.type === 'place' && rg.dist(c.node, s.end) < now - 1e-6);
                    const extraInHand = s.hand.indexOf('extraStep') >= 0;
                    return { bad, guaranteeMissed, n: s.cards.length, places: s.cards.filter(c => c.type === 'place').length,
                        closerMissed: closerReachable && !closerCard, extraInHand };
                });
                assert(!check.closerMissed, 'every draw has a closer place card when one is reachable');
                assert(!check.extraInHand, '"one more step" never waits in the hand');
                assert.deepEqual(check.bad, [], 'every place card is reachable by its transport mode and distance limit');
                assert(!check.guaranteeMissed, 'story guarantee card drawn after 4 legs');
                // A short table only comes from a draw running out of options, never from leftovers after a pick.
                assert(check.n >= 1 && check.n <= 3, 'one to three cards from a fresh draw');
                if (g === 0 && turn < 3) await noSideScroll('play');
                // Strategy: the place card closest to the goal; otherwise a transport card; otherwise a resource.
                const pick = await page.evaluate(() => {
                    const rg = window.routeGame, s = rg.state();
                    let best = -1, bestD = Infinity, mode = -1, res = -1;
                    s.cards.forEach((c, i) => {
                        if (c.type === 'place') {
                            const d = rg.dist(c.node, s.end);
                            if (d < bestD) { bestD = d; best = i; }
                        } else if (c.type === 'mode' && !s.modeChangedThisTurn) mode = i;
                        else if (c.type === 'res' && (c.res === 'extraStep' ? !s.extraStepUsed : s.hand.length < 2)) res = i;
                    });
                    const now = rg.dist(s.cur, s.end);
                    if (best >= 0 && (bestD < now || mode < 0)) return best;
                    if (mode >= 0) return mode;
                    if (res >= 0) return res;
                    return best;
                });
                assert(pick >= 0, 'there is always a card that can be played');
                const before = await page.evaluate(() => window.routeGame.state().stepsUsed);
                const picked = await page.evaluate(i => window.routeGame.state().cards[i], pick);
                const type = picked.type;
                const handBefore = await page.evaluate(() => window.routeGame.state().hand.length);
                await page.locator('#cards .card').nth(pick).click();
                const after = await page.evaluate(() => window.routeGame.state().stepsUsed);
                assert.equal(after - before, type === 'place' ? 1 : 0, 'only a place card costs a step (' + type + ')');
                if (type === 'res') {
                    const rs = await page.evaluate(() => {
                        const s = window.routeGame.state();
                        return { phase: s.phase, kind: s.lastDrawKind, hand: s.hand.length, maxSteps: s.maxSteps,
                            note: document.getElementById('steps-note').hidden ? '' : document.getElementById('steps-note').textContent };
                    });
                    if (picked.res === 'extraStep') {
                        extraAuto++;
                        assert.equal(rs.maxSteps, 11, '"one more step" applies at once: 11 steps');
                        assert.equal(rs.hand, handBefore, '"one more step" does not go into the hand');
                        assert(rs.note.includes('已自動加上 1 步'), 'page says the step was added automatically');
                    } else {
                        assert.equal(rs.hand, handBefore + 1, 'resource card goes into the hand');
                    }
                    assert.equal(rs.phase, 'choosing', 'after a resource pick a new set of cards is on the table');
                    assert.equal(rs.kind, 'resource', 'a resource pick discards the other cards and draws a fresh set');
                }
            }
            await closeDialog();
            const end = await page.evaluate(() => {
                const s = window.routeGame.state();
                return { over: s.over, won: s.won, legs: s.legs.length, storyShown: s.storyShown,
                    stamps: s.stamps.length, maxSteps: s.maxSteps, left: window.routeGame.dist(s.cur, s.end),
                    stampZh: s.stamps.map(i => window.routeGame.nodes()[i].name_zh || '') };
            });
            if (process.env.ROUTE_GAME_DEBUG) console.log('game', g, end.won ? 'won' : 'lost', 'legs', end.legs, '/', end.maxSteps,
                'left', Math.round(end.left), 'min', pair.steps, 'pair', Math.round(pair.d));
            assert(end.over, 'game ends within the turn budget');
            assert(end.legs <= end.maxSteps, 'no more legs than available steps');
            await page.waitForSelector('#screen-result:not([hidden])');
            const km = await page.textContent('#result-km');
            assert(/^[\d,]+$/.test(km.trim()), 'result shows remaining kilometres');
            if (end.won) {
                won++;
                assert(end.left <= 50, 'a win ends within 50 km of the goal');
                assert(Number(km.trim().replace(/,/g, '')) <= 50, 'arrival shows at most 50 km left');
            } else {
                assert(end.left > 50, 'a loss never ends within 50 km of the goal');
            }
            const resultText = await page.textContent('#screen-result');
            assert(resultText.includes('遊戲路過'), 'result screen says the stamps are game-passed');
            const routeItems = await page.locator('#result-route li').count();
            assert(routeItems >= end.legs + 1, 'result lists the full route');
            if (end.legs >= 5) { longGames++; if (end.storyShown) storySeen++; }
            const saved = await page.evaluate(() => {
                const out = {};
                for (let i = 0; i < localStorage.length; i++) out[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
                return out;
            });
            Object.keys(saved).forEach(k => assert(k.startsWith('listmap-route-game-'), 'storage key prefix: ' + k));
            const list = JSON.parse(saved['listmap-route-game-games-v1']);
            const last = list[list.length - 1];
            assert.equal(last.stamps.length, end.stamps, 'stamps are kept after the game, won or not');
            assert.equal(last.result, end.won ? 'won' : 'unfinished', 'stamp book knows how the game ended');
            assert(!/"cc"|flag/i.test(saved['listmap-route-game-games-v1']), 'stored records hold no country field or flag');
            last.stamps.forEach((st, k) => {
                assert(st.name, 'stamp record keeps the source name');
                if (end.stampZh[k]) { zhStamps++; assert.equal(st.name_zh, end.stampZh[k], 'stamp record keeps name_zh'); }
            });
            if (g === 0) await noSideScroll('result');
        }

        // Story card links point at public story pages.
        const links = await page.evaluate(() => {
            const out = [];
            window.routeGame.nodes().forEach(n => n.stories.forEach(s => out.push(s.story_id)));
            return out;
        });
        assert(links.length > 0, 'some endpoints have nearby public stories');
        links.forEach(id => assert(publicIds.has(id), 'nearby story ' + id + ' is public'));
        links.forEach(id => assert(fs.existsSync(path.join(root, 'stories', id + '.html')), 'story page exists: ' + id));

        await page.click('#btn-book-result');
        await page.waitForSelector('#screen-book:not([hidden])');
        await noSideScroll('stamp book');
        assert((await page.textContent('#screen-book')).includes('遊戲路過'), 'stamp book says the stamps are game-passed');
        const goalStamps = await page.locator('#book-goal .stamp').count();
        if (won) assert(goalStamps > 0, 'stamp book lists reached goals');

        // Display data: name_zh kept, no country field; ECN / EUN / HGA show only the name and airport code.
        const disp = await page.evaluate(() => {
            const rg = window.routeGame, ns = rg.nodes();
            const withCc = ns.filter(n => 'cc' in n || 'typ' in n || 'src' in n).length;
            const zh = ns.findIndex(n => n.name_zh);
            const codes = {};
            ['ECN', 'EUN', 'HGA'].forEach(c => { const i = ns.findIndex(n => n.iata === c); codes[c] = i < 0 ? null : { label: rg.label(i), name: ns[i].name }; });
            return { withCc, zhCount: ns.filter(n => n.name_zh).length, zhLabel: zh < 0 ? '' : rg.label(zh),
                zhName: zh < 0 ? '' : ns[zh].name, zhZh: zh < 0 ? '' : ns[zh].name_zh, codes };
        });
        assert.equal(disp.withCc, 0, 'display objects carry no cc / typ / src');
        assert(disp.zhCount > 0, 'name_zh survives prepare()');
        assert(disp.zhLabel.startsWith(disp.zhZh + '（' + disp.zhName + '）'), 'Chinese name first, source name second: ' + disp.zhLabel);
        Object.keys(disp.codes).forEach(c => {
            const d = disp.codes[c];
            assert(d, c + ' is in the data');
            assert.equal(d.label, d.name + ' · 機場 · 機場代碼 ' + c, c + ' shows only its name and airport code');
        });

        // Arrival within 50 km: play a legal place card to a non-goal endpoint within 50 km of the goal.
        let arriveChecked = false;
        for (let seed = 5000; seed < 5600 && !arriveChecked; seed++) {
            await page.goto(base + '/exp/route-game.html?seed=' + seed, { waitUntil: 'load' });
            await page.waitForFunction(() => !document.getElementById('btn-new').disabled, null, { timeout: 30000 });
            await page.click('#btn-new');
            await page.waitForSelector('#screen-confirm:not([hidden])');
            const confirmText = await page.textContent('#confirm-end');
            assert(/類型：(機場|港口)/.test(confirmText), 'confirm screen states the goal type');
            assert(confirmText.includes('50 公里內'), 'confirm screen states the 50 km rule');
            await closeDialog();
            await page.click('#btn-start');
            await closeDialog();
            const goalLine = await page.textContent('#goal-line');
            assert(/類型：(機場|港口)/.test(goalLine), 'play screen states the goal type');
            for (let turn = 0; turn < 24 && !arriveChecked; turn++) {
                await closeDialog();
                const st = await page.evaluate(() => {
                    const s = window.routeGame.state();
                    return { over: s.over, won: s.won, phase: s.phase };
                });
                if (st.over) break;
                if (st.phase === 'await-draw') {
                    const canDraw = await page.evaluate(() => !document.getElementById('btn-draw').disabled);
                    if (!canDraw) break;
                    await page.click('#btn-draw');
                    await closeDialog();
                    continue;
                }
                const nearPick = await page.evaluate(() => {
                    const rg = window.routeGame, s = rg.state();
                    for (let i = 0; i < s.cards.length; i++) {
                        const c = s.cards[i];
                        if (c.type !== 'place' || c.node === s.end) continue;
                        const m = c.viaMode || s.mode;
                        const extra = c.extended ? rg.MODES[m].extend : 0;
                        if (!rg.legal(m, s.cur, c.node, extra)) continue;
                        const d = rg.dist(c.node, s.end);
                        if (d <= rg.ARRIVE_WITHIN_KM) return { i, d, node: c.node };
                    }
                    return null;
                });
                if (nearPick) {
                    await page.locator('#cards .card').nth(nearPick.i).click();
                    await closeDialog();
                    const r = await page.evaluate(() => {
                        const s = window.routeGame.state();
                        return { over: s.over, won: s.won, atEnd: s.cur === s.end, left: rgSafe() };
                        function rgSafe() { return window.routeGame.dist(s.cur, s.end); }
                    });
                    assert(r.over && r.won, 'a legal place card ' + Math.round(nearPick.d) + ' km from the goal counts as arrival');
                    assert(!r.atEnd, 'this arrival is at a nearby endpoint, not the exact goal');
                    await page.waitForSelector('#screen-result:not([hidden])');
                    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('listmap-route-game-games-v1')));
                    assert.equal(saved[saved.length - 1].result, 'won', 'near-goal arrival is recorded as a win');
                    arriveChecked = true;
                    break;
                }
                // Otherwise take a legal non-winning card so later draws can offer a nearby endpoint.
                const pick = await page.evaluate(() => {
                    const rg = window.routeGame, s = rg.state();
                    let best = -1, bestD = Infinity, mode = -1, res = -1;
                    s.cards.forEach((c, i) => {
                        if (c.type === 'place' && c.node !== s.end) {
                            const d = rg.dist(c.node, s.end);
                            if (d < bestD) { bestD = d; best = i; }
                        } else if (c.type === 'mode' && !s.modeChangedThisTurn) mode = i;
                        else if (c.type === 'res') res = i;
                    });
                    if (best >= 0) return best;
                    if (mode >= 0) return mode;
                    if (res >= 0) return res;
                    return s.cards.findIndex(c => c.type === 'place');
                });
                if (pick < 0) break;
                await page.locator('#cards .card').nth(pick).click();
                await closeDialog();
            }
        }
        assert(arriveChecked, 'found a legal near-goal place card in a seeded game');

        // "One more step": pick the resource card from a real draw; it makes 11 steps at once and is not kept in the hand.
        let extraChecked = false;
        for (let seed = 77; seed < 400 && !extraChecked; seed++) {
            await page.goto(base + '/exp/route-game.html?seed=' + seed, { waitUntil: 'load' });
            await page.waitForFunction(() => !document.getElementById('btn-new').disabled, null, { timeout: 30000 });
            await page.click('#btn-new');
            await page.waitForSelector('#screen-confirm:not([hidden])');
            await closeDialog();
            await page.click('#btn-start');
            await closeDialog();
            for (let turn = 0; turn < 16 && !extraChecked; turn++) {
                await closeDialog();
                const st = await page.evaluate(() => {
                    const s = window.routeGame.state();
                    return { over: s.over, phase: s.phase };
                });
                if (st.over) break;
                if (st.phase === 'await-draw') {
                    const canDraw = await page.evaluate(() => !document.getElementById('btn-draw').disabled);
                    if (!canDraw) break;
                    await page.click('#btn-draw');
                    await closeDialog();
                    continue;
                }
                const idx = await page.evaluate(() => {
                    const s = window.routeGame.state();
                    return s.cards.findIndex(c => c.type === 'res' && c.res === 'extraStep');
                });
                if (idx >= 0) {
                    await page.locator('#cards .card').nth(idx).click();
                    const es = await page.evaluate(() => {
                        const s = window.routeGame.state();
                        return { maxSteps: s.maxSteps, hand: s.hand.slice(), note: document.getElementById('steps-note').textContent,
                            noteShown: !document.getElementById('steps-note').hidden, hud: document.getElementById('hud-steps').textContent,
                            buttons: Array.from(document.querySelectorAll('#resources button')).map(b => b.textContent),
                            hooks: Object.keys(window.routeGame) };
                    });
                    assert.equal(es.maxSteps, 11, 'picking "one more step" makes 11 steps');
                    assert.deepEqual(es.hand, [], '"one more step" is not kept in the hand');
                    assert(es.noteShown && es.note.includes('已自動加上 1 步'), 'page notes the step was added automatically');
                    assert(/\/ 11$/.test(es.hud.trim()), 'HUD shows 11 steps: ' + es.hud);
                    assert(!es.buttons.some(t => t.includes('多 1 步')), 'no "one more step" button in the hand');
                    assert(!es.hooks.includes('testWalkTo') && !es.hooks.includes('testOfferResource') && !es.hooks.includes('testLegacyHand'),
                        'page does not expose writeable test hooks');
                    extraChecked = true;
                    break;
                }
                const pick = await page.evaluate(() => {
                    const rg = window.routeGame, s = rg.state();
                    let best = -1, bestD = Infinity, mode = -1, res = -1;
                    s.cards.forEach((c, i) => {
                        if (c.type === 'place') {
                            const d = rg.dist(c.node, s.end);
                            if (d < bestD) { bestD = d; best = i; }
                        } else if (c.type === 'mode' && !s.modeChangedThisTurn) mode = i;
                        else if (c.type === 'res') res = i;
                    });
                    if (best >= 0 && (bestD < rg.dist(s.cur, s.end) || mode < 0)) return best;
                    if (mode >= 0) return mode;
                    if (res >= 0) return res;
                    return best;
                });
                if (pick < 0) break;
                await page.locator('#cards .card').nth(pick).click();
                await closeDialog();
            }
        }
        assert(extraChecked, 'found a real "one more step" resource card in a seeded game');

        // "看附近故事" sits outside the card button.
        assert.equal(await page.locator('#cards .card .peek').count(), 0, 'story button is never inside a card');

        // Tile attribution stays visible on a wide screen (.map-card must not clip it).
        await page.setViewportSize({ width: 1024, height: 900 });
        await page.waitForTimeout(100);
        const attr = await page.evaluate(() => {
            const a = document.querySelector('#map .leaflet-control-attribution');
            if (!a) return null;
            const r = a.getBoundingClientRect(), m = document.getElementById('map').getBoundingClientRect();
            const c = document.getElementById('map-card').getBoundingClientRect();
            return { text: a.textContent, w: r.width, h: r.height, inside: r.left >= m.left && r.right <= m.right - 4 &&
                r.top >= m.top && r.bottom <= m.bottom - 2 && r.right <= c.right && r.bottom <= c.bottom,
                cardOverflow: getComputedStyle(document.getElementById('map-card')).overflow };
        });
        assert(attr, 'tile attribution control exists');
        assert(attr.text.includes('OpenStreetMap') && attr.text.includes('貢獻者'), 'attribution reads © OpenStreetMap 貢獻者');
        assert(attr.w > 0 && attr.h > 0 && attr.inside, 'attribution is fully inside the visible map area');
        assert.notEqual(attr.cardOverflow, 'hidden', '.map-card does not clip on a wide screen');
        await page.setViewportSize(viewport);

        // leaflet.css (a separate unpkg request) may fail while leaflet.js loads. The page's own fallback rules must
        // keep the map's panes, zoom proxy and attribution inside #map, so the phone page never scrolls sideways.
        // Seeds 1126 and 1000 open a story card on the confirm screen; without the fallback they measured 991 / 1016px.
        const noCss = await browser.newContext({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true });
        try {
            await noCss.route(/tile\.openstreetmap\.org/, route => route.abort());
            await noCss.route(/leaflet\.css/, route => route.abort());
            const p = await noCss.newPage();
            const noCssErrors = [];
            p.on('pageerror', e => noCssErrors.push(e));
            for (const seed of [1126, 1000]) {
                const label = 'without leaflet.css, seed ' + seed;
                await p.goto(base + '/exp/route-game.html?seed=' + seed, { waitUntil: 'load' });
                await p.waitForFunction(() => !document.getElementById('btn-new').disabled, null, { timeout: 30000 });
                await p.click('#btn-new');
                await p.waitForSelector('#screen-confirm:not([hidden])');
                // leaflet.js built the map, but leaflet.css's grey .leaflet-container background is absent.
                assert(await p.evaluate(() => !!window.L && document.getElementById('map').classList.contains('leaflet-container') &&
                    getComputedStyle(document.getElementById('map')).backgroundColor !== 'rgb(221, 221, 221)'),
                    label + ': leaflet.js loaded and leaflet.css did not');
                const r = await p.evaluate(() => {
                    const a = document.querySelector('#map .leaflet-control-attribution');
                    const ar = a && a.getBoundingClientRect(), m = document.getElementById('map').getBoundingClientRect();
                    return { w: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
                        attr: !!a, text: a ? a.textContent : '', aw: ar ? ar.width : 0, ah: ar ? ar.height : 0,
                        inside: !!ar && ar.left >= m.left && ar.right <= m.right && ar.top >= m.top && ar.bottom <= m.bottom };
                });
                assert(r.w <= viewport.width, label + ': page is ' + r.w + 'px wide at ' + viewport.width + 'px (horizontal scroll)');
                assert(r.attr && r.text.includes('OpenStreetMap'), label + ': tile attribution control exists');
                assert(r.aw > 0 && r.ah > 0 && r.inside, label + ': attribution is fully inside the visible map area');
            }
            assert.deepEqual(noCssErrors.map(String), [], 'no page errors without leaflet.css');
        } finally {
            await noCss.close();
        }

        assert.deepEqual(errors.map(String), [], 'no page errors');
        assert(storySeen >= Math.ceil(longGames * 0.8), 'story card shown in most games that walked 5+ legs (' +
            storySeen + '/' + longGames + ')');
        // Greedy strategy target: about 60%–75% wins over the 20 seeded games.
        assert(won >= Math.ceil(games * 0.6) && won <= Math.floor(games * 0.75),
            'greedy win rate within 60%–75%: ' + won + '/' + games);
        console.log('route game ok: ' + games + ' seeded games, ' + won + ' reached the goal, story card in ' +
            storySeen + '/' + longGames + ' games with 5+ legs, "one more step" auto-applied ' + extraAuto +
            ' times, ' + zhStamps + ' stamps with name_zh');

        async function closeDialog() {
            if (await page.evaluate(() => !document.getElementById('story-dialog').hidden)) {
                const href = await page.getAttribute('#story-list a', 'href');
                assert(/^\.\.\/stories\/\d+\.html$/.test(href), 'story link format: ' + href);
                await noSideScroll('story card');
                await page.click('#btn-story-close');
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
}

main().catch(error => { console.error(error); process.exit(1); });
