// Route game experiment (exp/route-game.html): static checks plus seeded auto-play in Chromium at phone width.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core');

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
    const tracked = execFileSync('git', ['diff', '--name-only', 'origin/master', '--', 'game.html', 'index.html'],
        { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(tracked, '', 'game.html and the homepage stay untouched');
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
    let won = 0, storySeen = 0, longGames = 0;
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
            assert(pair.steps >= 1 && pair.steps <= 10, 'pair reachable within 10 steps');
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
                    const canDraw = await page.evaluate(() => !document.getElementById('btn-draw').disabled);
                    if (!canDraw) {
                        // out of steps with "one more step" in hand
                        await page.click('#resources button:not([disabled])');
                        continue;
                    }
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
                    return { bad, guaranteeMissed, n: s.cards.length, places: s.cards.filter(c => c.type === 'place').length };
                });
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
                        else if (c.type === 'res' && s.hand.length < 2) res = i;
                    });
                    const now = rg.dist(s.cur, s.end);
                    if (best >= 0 && (bestD < now || mode < 0)) return best;
                    if (mode >= 0) return mode;
                    if (res >= 0) return res;
                    return best;
                });
                assert(pick >= 0, 'there is always a card that can be played');
                const before = await page.evaluate(() => window.routeGame.state().stepsUsed);
                const type = await page.evaluate(i => window.routeGame.state().cards[i].type, pick);
                const handBefore = await page.evaluate(() => window.routeGame.state().hand.length);
                await page.locator('#cards .card').nth(pick).click();
                const after = await page.evaluate(() => window.routeGame.state().stepsUsed);
                assert.equal(after - before, type === 'place' ? 1 : 0, 'only a place card costs a step (' + type + ')');
                if (type === 'res') {
                    const rs = await page.evaluate(() => {
                        const s = window.routeGame.state();
                        return { phase: s.phase, kind: s.lastDrawKind, hand: s.hand.length };
                    });
                    assert.equal(rs.hand, handBefore + 1, 'resource card goes into the hand');
                    assert.equal(rs.phase, 'choosing', 'after a resource pick a new set of cards is on the table');
                    assert.equal(rs.kind, 'resource', 'a resource pick discards the other cards and draws a fresh set');
                }
            }
            await closeDialog();
            const end = await page.evaluate(() => {
                const s = window.routeGame.state();
                return { over: s.over, won: s.won, legs: s.legs.length, storyShown: s.storyShown,
                    stamps: s.stamps.length, maxSteps: s.maxSteps };
            });
            assert(end.over, 'game ends within the turn budget');
            assert(end.legs <= end.maxSteps, 'no more legs than available steps');
            await page.waitForSelector('#screen-result:not([hidden])');
            const km = await page.textContent('#result-km');
            assert(/^[\d,]+$/.test(km.trim()), 'result shows remaining kilometres');
            if (end.won) { won++; assert.equal(km.trim(), '0', 'arrival shows 0 km left'); }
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
        const goalStamps = await page.locator('#book-goal .stamp').count();
        if (won) assert(goalStamps > 0, 'stamp book lists reached goals');
        assert.deepEqual(errors.map(String), [], 'no page errors');
        assert(storySeen >= Math.ceil(longGames * 0.8), 'story card shown in most games that walked 5+ legs (' +
            storySeen + '/' + longGames + ')');
        console.log('route game ok: ' + games + ' seeded games, ' + won + ' reached the goal, story card in ' +
            storySeen + '/' + longGames + ' games with 5+ legs');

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
