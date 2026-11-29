// Timeline story experiment (exp/timeline-map.html): static checks on sources, years and attributions,
// plus Chromium at phone width for scroll/timeline sync and point visibility by year.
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
    '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg'
};
const read = rel => fs.readFileSync(path.join(repo, rel), 'utf8');

const SOURCE_LINKS = [
    'http://www.tpecitygod.org/culture-and-history-01.html',
    'https://www.tcma.gov.taipei/News_Content.aspx?n=1A4C7120ABFD0F9F&amp;s=C58B40D5621B5A00&amp;sms=26C5BF03E7963F4E',
    'https://dtdo.gov.taipei/cp.aspx?n=F2ECB03E9CDBE130',
    'https://www.travel.taipei/zh-tw/pictorial/article/18490',
    'https://webgis.udd.gov.taipei/book/P089002.pdf',
    'https://heo.gov.taipei/News_Content.aspx?n=E65DBD99C91AEAC4&amp;s=092AD6C9EF3ABCB0&amp;sms=3A0FD6D3764BFBA7',
    'https://www.openstreetmap.org/copyright',
    'https://operations.osmfoundation.org/policies/tiles/',
    'https://leafletjs.com/',
    'https://creativecommons.org/licenses/by/4.0/',
    'https://creativecommons.org/licenses/by/2.0/',
    'https://www.flickr.com/photos/k16/7554646014/',
    'https://commons.wikimedia.org/wiki/File:Watergate_No.5,_Dadaocheng_Wharf_20120709_sunset.jpg',
    'https://commons.wikimedia.org/wiki/File:Taipei_Xia-Hai_City_God_Temple_07.23.jpg',
    'https://commons.wikimedia.org/wiki/File:Yongle_Market_07.23.jpg',
    'https://commons.wikimedia.org/wiki/File:Buildings_along_Dihua_Street_07.23_%282%29.jpg',
    'https://commons.wikimedia.org/wiki/File:DiHua_Street_Sec.1,_Taipei_%28at_YongChang_Street%29.jpg',
];

function staticChecks() {
    const html = read('exp/timeline-map.html');
    const json = read('exp/timeline-map-data/points.json');
    const readme = read('exp/timeline-map-data/README.md');
    const index = read('exp/index.html');
    const data = JSON.parse(json);

    // Experiment directory card: links the page and says it is not a half-day route.
    const card = index.match(/<a class="card" href="timeline-map\.html">[\s\S]*?<\/a>/);
    assert(card, 'exp/index.html links to timeline-map.html');
    assert(card[0].includes('不是半日路線'), 'directory card says this is not a half-day route');
    assert(card[0].includes('捲動段落或拖時間軸，看大稻埕這幾個點如何出現、拆除或被保存'), 'directory card subtitle from the spec');
    assert(html.includes('不是半日步行路線'), 'page says up front it is not a half-day route');
    assert(html.includes('href="../stories/100154.html"'), 'links back to story 100154 by relative path');

    // Sources and attributions are on this page itself.
    SOURCE_LINKS.forEach(u => assert(html.includes('href="' + u + '"'), 'page links ' + u));
    assert(html.includes('查核日：2026-11-29'), 'footer states the check date');
    assert(html.includes('© <a href="https://www.openstreetmap.org/copyright"'), 'footer OpenStreetMap credit');
    assert(html.includes('&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'),
        'map attribution control credits OpenStreetMap contributors');
    assert(html.includes('地圖圖磚來自 OpenStreetMap，圖上的界線不代表 Listmap 的立場。'), 'footer boundary disclaimer');
    assert(html.includes('互動地圖：<a href="https://leafletjs.com/" target="_blank" rel="noopener">Leaflet</a>（BSD 2-Clause）'),
        'footer Leaflet credit and license');
    assert(html.includes("'https://tile.openstreetmap.org/{z}/{x}/{y}.png'"), 'tiles come from tile.openstreetmap.org');
    assert(!html.includes('{s}'), 'no {s} subdomain tile address');
    assert(html.includes('unpkg.com/leaflet@1.7.1/dist/leaflet.js') && html.includes('unpkg.com/leaflet@1.7.1/dist/leaflet.css'),
        'Leaflet 1.7.1, same as the route game');
    assert(!/leaflet@(?!1\.7\.1)/.test(html) && !html.includes('1.8.0'), 'no other Leaflet version mentioned');
    assert(html.includes('href="timeline-map-data/README.md"'), 'footer links the data notes');
    assert(!/\.leaflet-control-attribution\s*\{[^}]*display:\s*none/.test(html), 'attribution control is not hidden');

    // Years: the unverified one is never used; wharf and street get no founding year.
    [['page', html], ['points.json', json], ['README', readme]].forEach(([label, text]) => {
        assert(!text.includes('1988'), label + ' does not use 1988');
        assert(!/民國\s*77/.test(text), label + ' does not use the equivalent Republic-era year');
    });
    assert(!/(碼頭|迪化街)[^。]{0,12}(創建|創立|建於|興建於)[^。]{0,6}\d{3,4}/.test(html), 'no founding year for the wharf or the street');
    assert(!html.includes('1985 年新建築出現'), 'does not say the new building "appeared" as if the old one came back');
    // Temple sentence: attributed to the temple, paraphrased (not the temple's own wording).
    assert(html.includes('據廟方沿革頁') && html.includes('當初的格局沿用到現在'), 'temple layout sentence is attributed and paraphrased');
    assert(!html.includes('保持初建時的格局') && !/並未隨著?香火興盛而擴建/.test(html), 'temple sentence does not echo the source wording');
    // Pictorial sentence: own wording, facts kept, source still credited and linked.
    const step2000 = html.match(/<div class="story-step" data-step-year="2000"[\s\S]*?<\/figure>/)[0];
    assert(step2000.includes('臺北旅遊網《台北畫刊》107 年 10 月陳宛妤一文提到') && step2000.includes('已有近 300 棟街屋經過修復，工程是陸續進行的'), '2000: pictorial credited, gradual restoration wording');
    assert(!html.includes('分批完成') && !readme.includes('done in batches'), 'does not say the work was finished in batches');
    ['閩南式', '仿洋樓式', '洋樓式', '巴洛克式', '近代建築', '北段', '南段', '中段']
        .forEach(w => assert(step2000.includes(w), '2000: keeps ' + w));
    assert(html.includes('href="https://www.travel.taipei/zh-tw/pictorial/article/18490"'), 'pictorial source is linked');
    assert(!/近\s*300\s*棟街屋逐步獲得修復/.test(html), 'no close paraphrase of the pictorial restoration sentence');
    assert(!/北街多[^。]*南街和中街/.test(html), 'no close paraphrase of the pictorial north/south sentence');
    assert(!/自\s*2000\s*年實施/.test(html), 'pictorial sentence does not restate the plan launch wording');
    assert(html.includes('該檔第一頁的公告文載明自 2000 年 2 月 1 日零時起生效') && !html.includes('說明書首頁'),
        'effective date is described as stated in the first-page notice');
    // Wharf location: the riverside park page of the full-named agency, not the old snack-area page.
    [html, json, readme].forEach(t => assert(!t.includes('381E79DC033A0624'), 'old hydraulic office page is not used'));
    assert(html.includes('（臺北市政府工務局水利工程處〈河濱公園沿革和29個河濱公園介紹〉延平河濱公園篇這樣寫）') && !html.includes('延平河濱公園介紹頁') && !html.includes('臺北市水利工程處'), 'wharf agency uses the full name');
    assert.equal(data.sources.wharf.url, 'https://heo.gov.taipei/News_Content.aspx?n=E65DBD99C91AEAC4&s=092AD6C9EF3ABCB0&sms=3A0FD6D3764BFBA7', 'points.json wharf source');
    // Early sections warn that the base map is today's map.
    ['1859', '1908', '1977'].forEach(y => {
        const step = html.match(new RegExp('<div class="story-step" data-step-year="' + y + '"[\\s\\S]*?(?=<div class="story-step")'))[0];
        assert(step.includes('底圖是今天的地圖') || step.includes('底圖仍是今天的地圖'), y + ': base-map caveat');
    });
    assert(!html.includes('cover page') && !readme.includes('cover page'), 'no cover-page wording');
    assert(html.includes('1995') && html.includes('1999'), '2000 section keeps the 1995 and 1999 steps');

    // story-step markup reuses story-page attributes and adds data-step-year.
    const stepTags = html.replace(/<!--[\s\S]*?-->/g, '').match(/<div class="story-step"[^>]*>/g) || [];
    assert.equal(stepTags.length, 8, 'eight story-step sections');
    const years = stepTags.map(t => (t.match(/data-step-year="([^"]+)"/) || [])[1]);
    assert.deepEqual(years, ['start', '1859', '1908', '1977', '1982', '1985', '2000', 'present'], 'narrative years in order');
    stepTags.forEach(t => assert(/data-step-landmark="2077\d\d" data-step-zoom="\d+"|data-step-view="all"/.test(t),
        'each step has data-step-landmark + data-step-zoom or data-step-view: ' + t));
    const sourceYears = new Set(['1859', '1908', '1977', '1982', '1985', '2000']);
    years.filter(y => /^\d+$/.test(y)).forEach(y => assert(sourceYears.has(y), 'tick year has a source: ' + y));

    // Point data keeps narrative years and status separate, with a source for every state.
    assert.deepEqual(Object.keys(data.landmarks).sort(), ['207700', '207701', '207702', '207703'], 'only story 100154 landmarks');
    ['present', 'demolished', 'rebuilding', 'reopened', 'unknown'].forEach(s => assert(data.statuses[s], 'status ' + s));
    data.points.forEach(p => p.states.forEach(s => {
        assert(data.sources[s.source], p.id + ' state has a source key');
        assert(html.includes(data.sources[s.source].url.replace(/&/g, '&amp;')), 'source of ' + p.id + ' is linked on the page');
    }));
    const byId = Object.fromEntries(data.points.map(p => [p.id, p]));
    assert.equal(byId['207703'].founded, null, 'wharf has no founding year');
    assert.equal(byId['207702'].founded, null, 'street has no founding year');
    assert.equal(byId['207703'].states[0].from, 'present', 'wharf only appears in the present');

    // Images: only story 100154's files, all present, each captioned with author, source, license and change note.
    const imgs = [...html.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]);
    assert(imgs.length >= 1, 'page has at least one image');
    imgs.forEach(src => {
        assert(src.startsWith('../images/stories/100154/'), 'image comes from images/stories/100154/: ' + src);
        assert(fs.existsSync(path.join(repo, 'exp', src)), 'image file exists: ' + src);
    });
    const figures = html.match(/<figure>[\s\S]*?<\/figure>/g) || [];
    assert.equal(figures.length, imgs.length, 'every image sits in a figure with a caption');
    figures.forEach(f => {
        assert(/照片：[^／]+／/.test(f), 'caption names the author');
        assert(/creativecommons\.org\/licenses\/by\/[24]\.0\//.test(f), 'caption links the license');
        assert(f.includes('修改：只縮圖'), 'caption states the change');
        assert(f.includes('作品原題'), 'caption gives the work title');
    });

    assert(!/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(html.replace(/leaflet@1\.7\.1/g, '')), 'no e-mail address in the page');
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
    ['OSM', 'MVP', ' km'].forEach(a => assert(!visible.includes(a), 'visible text avoids abbreviation ' + a));

    const build = read('scripts/build-site.js');
    ['exp/timeline-map.html', 'exp/timeline-map-data/points.json', 'exp/timeline-map-data/README.md']
        .forEach(f => assert(build.includes("'" + f + "'"), 'build-site allowlist has ' + f));

    const changed = execFileSync('git', ['diff', '--name-only', 'origin/master', '--',
        'index.html', 'game.html', 'stories/100154.html', 'js/blog.js', 'data/stories.csv', 'data/landmarks.csv'],
        { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(changed, '', 'homepage, game.html, story 100154, js/blog.js and the CSVs stay untouched');
}

async function main() {
    staticChecks();
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
    assert(fs.existsSync(path.join(root, 'exp', 'timeline-map.html')), 'run npm run build:site first');
    assert(fs.existsSync(path.join(root, 'exp', 'timeline-map-data', 'points.json')), 'points.json is published');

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

    const browser = await chromium.launch({ executablePath });
    try {
        const context = await browser.newContext({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true });
        let tileRequests = 0;
        await context.route(/tile\.openstreetmap\.org/, route => { tileRequests++; return route.abort(); });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e));
        const badImages = [];
        page.on('response', r => { if (/\/images\//.test(r.url()) && r.status() !== 200) badImages.push(r.url()); });

        await page.goto(base + '/exp/timeline-map.html', { waitUntil: 'load' });
        await page.waitForSelector('body[data-ready="true"]', { timeout: 30000 });

        async function noSideScroll(label) {
            const w = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
            assert(w <= viewport.width, label + ': page is ' + w + 'px wide at ' + viewport.width + 'px (horizontal scroll)');
        }
        const state = () => page.evaluate(() => ({
            active: window.timelineMap.active(),
            year: document.body.getAttribute('data-active-year'),
            range: document.getElementById('tl-range').value,
            label: document.getElementById('tl-year').textContent,
            visible: window.timelineMap.visible(),
            listed: Array.from(document.querySelectorAll('#tl-points li[data-point]'))
                .map(li => ({ id: li.getAttribute('data-point'), status: li.getAttribute('data-status'), text: li.textContent })),
            markers: document.querySelectorAll('#map .leaflet-interactive').length
        }));
        const ids = s => s.visible.map(v => v.id).sort();

        // Attribution is visible on the map.
        const attr = page.locator('.leaflet-control-attribution a[href="https://www.openstreetmap.org/copyright"]');
        assert(await attr.isVisible(), 'OpenStreetMap attribution link is visible on the map');
        assert((await page.locator('.leaflet-control-attribution').innerText()).includes('OpenStreetMap contributors'),
            'attribution reads OpenStreetMap contributors');

        await noSideScroll('load');
        let s = await state();
        assert.equal(s.year, 'start', 'opens on the introduction');
        assert.deepEqual(ids(s), [], 'introduction shows no points: nothing is treated as always there');
        assert.equal(s.markers, 0, 'no markers on the map at the start');

        const steps = await page.evaluate(() => window.timelineMap.steps());
        const at = y => steps.indexOf(y);

        // Drag the timeline with the keyboard (fires input like a drag) and check it scrolls to the section.
        await page.focus('#tl-range');
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(500);
        s = await state();
        assert.equal(s.year, '1859', 'moving the timeline one notch goes to 1859');
        assert.equal(s.label, '1859 年', 'timeline shows the year with 年');
        assert.deepEqual(ids(s), ['207701'], '1859: only the temple');
        assert(!s.visible.some(v => v.landmark === '207700'), '1859: no market');
        assert.equal(s.markers, 1, '1859: one marker drawn');
        const stepTop = await page.evaluate(i => {
            const st = document.querySelectorAll('.story-step')[i].getBoundingClientRect().top;
            return { st, stage: document.getElementById('stage').getBoundingClientRect().bottom };
        }, at('1859'));
        assert(stepTop.st >= stepTop.stage - 2 && stepTop.st < viewport.height * 0.6, 'timeline scrolled the 1859 section into view under the map');
        await noSideScroll('1859');

        // Scroll the story: the timeline follows the section.
        async function scrollToSection(year) {
            await page.evaluate(i => {
                const el = document.querySelectorAll('.story-step')[i];
                const stage = document.getElementById('stage').offsetHeight;
                window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset - stage - 20);
            }, at(year));
            await page.waitForTimeout(600);
            await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
            await page.waitForTimeout(200);
            return state();
        }
        s = await scrollToSection('1908');
        assert.equal(s.year, '1908', 'scrolling to the 1908 section moves the timeline');
        assert.equal(s.range, String(at('1908')), 'range thumb follows the scrolled section');
        assert.deepEqual(ids(s), ['207700-1908', '207701'], '1908: temple and original market');

        s = await scrollToSection('1977');
        assert.deepEqual(ids(s), ['207700-1908', '207701', '207702'], '1977: street pin added as a scene');
        assert(!ids(s).includes('207703'), '1977: no wharf');

        s = await scrollToSection('1982');
        assert.equal(s.year, '1982');
        const old = s.visible.find(v => v.id === '207700-1908');
        assert(old && old.status === 'rebuilding', '1982: original market is shown as demolished / rebuilding');
        assert(/已拆除|改建中/.test(s.listed.find(l => l.id === '207700-1908').text), '1982: list says demolished or rebuilding');
        assert(!ids(s).includes('207700-1985'), '1982: rebuilt complex not open yet');
        await noSideScroll('1982');

        s = await scrollToSection('1985');
        assert(ids(s).includes('207700-1985') && !ids(s).includes('207700-1908'), '1985: rebuilt complex replaces the original market');
        assert.equal(s.visible.find(v => v.id === '207700-1985').status, 'reopened', '1985: status is reopened');

        s = await scrollToSection('2000');
        assert(!ids(s).includes('207703'), '2000: still no wharf');

        // Every non-present section hides the wharf.
        for (let i = 0; i < steps.length - 1; i++) {
            await page.evaluate(n => window.timelineMap.goTo(n), i);
            const v = await page.evaluate(() => window.timelineMap.visible().map(p => p.id));
            assert(!v.includes('207703'), steps[i] + ': wharf hidden before the present');
            await noSideScroll(steps[i]);
        }

        // Tick buttons jump too; present shows all four places.
        await page.locator('#tl-ticks button', { hasText: '現在' }).click();
        await page.waitForTimeout(500);
        s = await state();
        assert.equal(s.year, 'present', 'present tick goes to the present');
        assert.deepEqual(ids(s), ['207700-1985', '207701', '207702', '207703'], 'present: all four places, wharf included');
        assert.equal(s.markers, 4, 'present: four markers drawn');
        await noSideScroll('present');

        // Scroll to the bottom: the last section stays active, images load, nothing breaks.
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(600);
        assert.equal((await state()).year, 'present', 'bottom of the page keeps the present');
        const imgs = await page.$$eval('figure img', list => list.map(i => i.getAttribute('src')));
        for (const src of imgs) {
            const r = await page.request.get(new URL(src, base + '/exp/timeline-map.html').href);
            assert.equal(r.status(), 200, 'image loads: ' + src);
        }
        await noSideScroll('bottom');

        // Scroll back to the top: the introduction again, no points.
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(600);
        await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
        await page.waitForTimeout(200);
        s = await state();
        assert.equal(s.year, 'start', 'top of the page is the introduction');
        assert.deepEqual(ids(s), [], 'introduction again shows no points');

        // Directory page at phone width.
        await page.goto(base + '/exp/index.html', { waitUntil: 'load' });
        await noSideScroll('exp index');
        assert(await page.locator('a.card[href="timeline-map.html"]').isVisible(), 'directory card is visible');

        assert.deepEqual(badImages, [], 'no broken images');
        assert.deepEqual(errors.map(String), [], 'no page errors');
        console.log('test-timeline-map ok: 8 sections, tile requests intercepted: ' + tileRequests);
    } finally {
        await browser.close();
        server.close();
    }
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
