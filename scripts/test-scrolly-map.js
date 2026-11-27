// Exercise the built story pages in Chromium. Set SCROLLY_SHOTS to also
// capture the settled views and their measurements in that directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '../_site');
const shots = process.env.SCROLLY_SHOTS;
const stories = ['100285', '100262', '100265', '100158', '100248'];
const viewport = { width: 390, height: 844 };
const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.geojson': 'application/geo+json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml'
};

function skip(reason) {
    if (shots) throw new Error(reason);
    console.log('SKIP test-scrolly-map: ' + reason);
}

async function main() {
    let chromium;
    try {
        ({ chromium } = require('playwright-core'));
    } catch (error) {
        if (error.code !== 'MODULE_NOT_FOUND') throw error;
        return skip('install playwright-core to run the browser checks');
    }
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    if (!fs.existsSync(executablePath)) return skip('Chromium binary unavailable');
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

    let browser;
    const results = [];
    const failures = [];
    try {
        browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--ignore-certificate-errors'] });
        if (shots) fs.mkdirSync(shots, { recursive: true });
        for (const story of stories) {
            const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
            page.on('pageerror', error => console.error(story + ': ' + error.stack));
            try {
                if (!shots) await page.route(/tile\.openstreetmap\.org/, route => route.abort());
                await page.goto('http://127.0.0.1:' + server.address().port + '/stories/' + story + '.html', {
                    waitUntil: 'domcontentloaded', timeout: 30000
                });
                await page.waitForFunction(() => window.currentScrollyStepId, null, { timeout: 15000 });
                const panel = page.locator('#gpstory_main');
                await panel.locator('img[loading="lazy"]').evaluateAll(images => {
                    for (const image of images) image.loading = 'eager';
                });
                await page.evaluate(async () => {
                    const images = Array.from(document.querySelectorAll('#gpstory_main img'));
                    await Promise.race([
                        Promise.all(images.map(image => image.decode().catch(() => {}))),
                        new Promise(resolve => setTimeout(resolve, 4000))
                    ]);
                });
                await page.waitForTimeout(750);
                const steps = panel.locator('.story-step');
                const count = await steps.count();
                assert(count > 0, story + ': no story steps');
                assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), story + ': horizontal overflow');

                for (let i = 0; i < count; i++) {
                    const filename = story + '-' + (i + 1) + '.png';
                    try {
                        let result = await checkStep(steps.nth(i), story, i);
                        if (shots) {
                            await page.waitForFunction(() => !document.querySelector('.leaflet-tile-container img:not(.leaflet-tile-loaded)'), null,
                                { timeout: 1500 }).catch(() => {});
                            result = await checkStep(steps.nth(i), story, i);
                            await page.screenshot({ path: path.join(shots, filename), timeout: 10000 });
                        }
                        results.push({ ...result, filename });
                    } catch (error) {
                        failures.push(filename + ': ' + error.message);
                    }
                }
            } catch (error) {
                failures.push(story + ': ' + error.message);
            } finally {
                await page.close();
            }
        }
    } finally {
        if (browser) await browser.close();
        server.close();
        if (shots) fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify({ viewport, results, failures }, null, 2) + '\n');
    }
    assert.equal(failures.length, 0, '\n' + failures.join('\n'));
    console.log('OK: scrolly map checked ' + results.length + ' steps across ' + stories.length + ' stories');
}

async function checkStep(locator, story, index) {
    const result = await locator.evaluate(async (step, { story, index }) => {
        const map = window.mymap;
        const landmarkId = step.dataset.stepLandmark;
        const landmarks = window.ListmapData.getLandmarksByStoryId(story).table;
        const landmark = landmarks.find(item => String(item.landmark_id) === landmarkId);
        const coordinate = item => L.latLng(Number(item.lat), Number(item.lng));
        const point = landmark && coordinate(landmark);
        function landmarkBounds(item) {
            if (!item.bounds) return L.geoJSON(item.geojson).getBounds();
            const corners = item.bounds.split(',').map(Number);
            return L.latLngBounds(corners.slice(0, 2), corners.slice(2));
        }
        let bounds, target, zoom;
        let centeredBounds = false;
        let padding = 0;
        if (step.dataset.stepView === 'all') {
            bounds = L.latLngBounds(landmarks.map(coordinate));
            padding = story === '100265' ? 14 : 40;
            for (const item of landmarks) {
                if (item.geojson && story !== '100265') {
                    bounds.extend(L.geoJSON(item.geojson).getBounds());
                } else if (item.bounds && !item.geojson) {
                    bounds.extend(landmarkBounds(item));
                }
            }
        } else if (!landmark) {
            throw new Error('missing landmark ' + landmarkId);
        } else if (landmark.bounds || landmark.geojson) {
            bounds = landmarkBounds(landmark);
            padding = 30;
            centeredBounds = true;
        } else {
            zoom = Number(step.dataset.stepZoom) || 17;
            target = point;
        }
        if (bounds) {
            zoom = map.getBoundsZoom(bounds, false, L.point(padding * 2, padding * 2));
            if (centeredBounds) {
                target = point;
                for (; zoom > map.getMinZoom(); zoom--) {
                    const viewport = map.getPixelBounds(target, zoom);
                    const inset = L.bounds(viewport.min.add([padding, padding]), viewport.max.subtract([padding, padding]));
                    if (inset.contains(map.project(bounds.getSouthWest(), zoom)) &&
                        inset.contains(map.project(bounds.getNorthEast(), zoom))) break;
                }
            } else {
                target = map.unproject(map.project(bounds.getSouthWest(), zoom)
                    .add(map.project(bounds.getNorthEast(), zoom)).divideBy(2), zoom);
            }
        }

        const panel = document.getElementById('gpstory_main');
        const start = performance.now();
        let minZoom = Infinity;
        let stableSince;
        while (performance.now() - start < 1100) {
            const panelBox = panel.getBoundingClientRect();
            const offset = step.getBoundingClientRect().top - (panelBox.top + panelBox.height * 0.35) + 2;
            if (Math.abs(offset) >= 1) panel.scrollTop += offset;
            await new Promise(requestAnimationFrame);
            if (!step.classList.contains('story-step-active')) continue;
            const center = map.getCenter();
            const actualZoom = map.getZoom();
            minZoom = Math.min(minZoom, actualZoom);
            const targetDistanceM = map.distance(center, target);
            if (targetDistanceM > 25 || actualZoom !== zoom) {
                stableSince = undefined;
                continue;
            }
            stableSince ??= performance.now();
            if (performance.now() - stableSince < 150) continue;
            if (bounds && !map.getBounds().contains(bounds)) {
                throw new Error('map does not contain the landmark or overview bounds');
            }
            return {
                story, step: index + 1, landmarkId: landmarkId || null,
                view: step.dataset.stepView || (bounds ? 'bounds' : 'point'),
                center, landmarkCoordinate: point || null, target,
                distanceM: point ? map.distance(center, point) : null,
                targetDistanceM, zoom: actualZoom, expectedZoom: zoom, minZoom
            };
        }
        const center = map.getCenter();
        throw new Error('step did not settle at target within 1.1s (active=' +
            step.classList.contains('story-step-active') + ', distance=' + map.distance(center, target).toFixed(1) +
            'm, zoom=' + map.getZoom() + ', expected=' + zoom + ', scroll=' + panel.scrollTop +
            '/' + (panel.scrollHeight - panel.clientHeight) + ', activeId=' + window.currentScrollyStepId +
            ', pending=' + window.scrollyTicking + ', trigger=' + window.scrollyTriggerY() +
            ', stepTop=' + step.getBoundingClientRect().top + ', activeCount=' +
            document.querySelectorAll('.story-step-active').length + ')');
    }, { story, index });
    assert(result.minZoom >= result.expectedZoom, 'zoom dropped to ' + result.minZoom + ' before reaching ' + result.expectedZoom);
    return result;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
