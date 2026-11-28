// A landmark popup must stay open once it appears. Chromium, phone width (390px).
//
// Two ways to open one are covered, on stories whose popups are long enough to
// make the map autoPan far (the map is short on a phone):
//   1. tap the marker on the map
//   2. tap a landmark link in the article text
// Before the fix the popup flashed open and then closed by itself: the cluster
// layer removed the marker (it was scrolled out of view by autoPan, or still folded
// into a cluster icon) and the popup closed with it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../_site');
// 100289 has 21 landmarks; its first three include the longest popup, so the rest add time only.
const stories = [['100285', Infinity], ['100238', Infinity], ['100289', 3]];
const viewport = { width: 390, height: 844 };
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.geojson': 'application/geo+json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml'
};

async function main() {
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath),
        'Chromium binary unavailable at ' + executablePath + '; install Chromium or set CHROMIUM_PATH');
    assert(fs.existsSync(path.join(root, 'stories', '100285.html')), 'run npm run build:site first');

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
        for (const [story, limit] of stories) {
            const context = await browser.newContext({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true });
            const page = await context.newPage();
            page.on('pageerror', error => { throw error; });
            // Map tiles are not what is under test.
            await page.route(/tile\.openstreetmap\.org/, route => route.abort());
            await page.goto(base + '/stories/' + story + '.html', { waitUntil: 'load' });
            await page.waitForFunction(() => window.storyMarkerItems && window.storyMarkerItems.length > 0 &&
                document.querySelector('a.map-place-link'));
            await page.waitForTimeout(600);

            const ids = (await page.evaluate(() => window.storyMarkerItems.map(item => String(item.landmark_id)))).slice(0, limit);
            let tapped = 0;
            for (const id of ids) {
                await page.evaluate(id => {
                    window.mymap.closePopup();
                    const item = window.storyMarkerItems.find(it => String(it.landmark_id) === id);
                    window.mymap.setView(item.marker.getLatLng(), 16, { animate: false });
                }, id);
                const point = await page.evaluate(id => {
                    const item = window.storyMarkerItems.find(it => String(it.landmark_id) === id);
                    if (!item.marker._icon) return null; // still folded into a cluster icon
                    const r = item.marker._icon.getBoundingClientRect();
                    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
                }, id);
                if (!point) continue;
                await page.touchscreen.tap(point.x, point.y);
                await page.waitForTimeout(1100);
                const open = await page.evaluate(() => document.querySelectorAll('.leaflet-popup').length);
                assert.equal(open, 1, 'story ' + story + ' landmark ' + id + ': popup closed by itself after a marker tap');
                tapped++;
            }
            assert(tapped > 0, 'story ' + story + ': no marker could be tapped');

            const links = (await page.evaluate(() => Array.from(document.querySelectorAll('a.map-place-link'))
                .map(a => a.getAttribute('data-landmark')))).slice(0, limit);
            for (let i = 0; i < links.length; i++) {
                await page.evaluate(() => window.mymap.closePopup());
                const clicked = await page.evaluate(i => {
                    const a = document.querySelectorAll('a.map-place-link')[i];
                    if (!window.storyMarkerItems.some(it => String(it.landmark_id) === a.getAttribute('data-landmark'))) return false;
                    a.click();
                    return true;
                }, i);
                if (!clicked) continue;
                await page.waitForTimeout(1100);
                const open = await page.evaluate(() => document.querySelectorAll('.leaflet-popup').length);
                assert.equal(open, 1, 'story ' + story + ' link to landmark ' + links[i] + ': popup closed by itself after a link tap');
            }
            console.log('landmark popup stays open: story ' + story + ' (' + tapped + ' marker taps, ' + links.length + ' link taps)');
            await context.close();
        }
    } finally {
        await browser.close();
        server.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
