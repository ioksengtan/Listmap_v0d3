#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { SITE } = require('./build-site');

const repo = path.resolve(__dirname, '..');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function artifactDir() {
  const preferred = '/opt/cursor/artifacts';
  try {
    fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch (e) {
    const fallback = path.join(repo, 'tmp-gacha-artifacts');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? '/index.html' : urlPath;
    const file = path.resolve(SITE, '.' + rel);
    if (!file.startsWith(SITE + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, bytes) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}

async function noHorizontalScroll(page, width, label) {
  const scrollWidth = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  assert(scrollWidth <= width, label + ': horizontal overflow ' + scrollWidth + ' at ' + width);
}

async function drawOnce(page) {
  await page.locator('#gacha-spin').click();
  await page.locator('#gacha-ticket:not([hidden])').waitFor({ timeout: 8000 });
  const title = await page.locator('#gacha-ticket-title').innerText();
  const code = await page.locator('#gacha-ticket-code').innerText();
  const href = await page.locator('#gacha-story-link').getAttribute('href');
  const stops = await page.locator('#gacha-ticket-stops li').count();
  assert(title, 'drawn ticket has a title');
  assert(/^#\d{2}$/.test(code), 'drawn ticket has a code');
  assert(stops >= 3, 'drawn ticket lists sequential stops');
  assert(/^stories\/\d+\.html$/.test(href), 'story link points at stories/*.html');
  return { title, code, href, id: await page.locator('#gacha-ticket').getAttribute('data-item-id') };
}

async function runViewport(browser, base, width, height, shots) {
  const mobile = width === 390;
  const page = await browser.newPage({
    viewport: { width, height },
    locale: 'zh-TW',
    hasTouch: mobile,
    isMobile: mobile,
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/Failed to load resource|net::ERR_|GoatCounter|gc\.zgo\.at|fonts\.googleapis|fonts\.gstatic/.test(text)) return;
    errors.push('console: ' + text);
  });

  await page.goto(base + '/gacha.html', { waitUntil: 'load' });
  await page.locator('body[data-ready="true"]').waitFor();
  assert.equal(errors.length, 0, width + ' load errors: ' + errors.join(' | '));
  await noHorizontalScroll(page, width, width + ' home');

  if (mobile) {
    const machine = await page.locator('#gacha-machine').boundingBox();
    const spin = await page.locator('#gacha-spin').boundingBox();
    assert(machine && machine.y < height, '390px machine is on the first screen');
    assert(spin && spin.y + spin.height <= height + 8, '390px spin button is on the first screen');
    assert(spin.height >= 44, 'spin button is easy to tap');
    await page.screenshot({ path: shots.home, fullPage: false });
  }

  for (const machine of ['tokyo', 'japan', 'taiwan', 'all']) {
    await page.locator('.gacha-machine-tab[data-machine="' + machine + '"]').click();
    assert.equal(await page.locator('body').getAttribute('data-machine'), machine);
    await noHorizontalScroll(page, width, width + ' machine ' + machine);
  }

  const first = await drawOnce(page);
  const storyRes = await page.request.get(base + '/' + first.href);
  assert.equal(storyRes.status(), 200, 'story page exists: ' + first.href);
  await noHorizontalScroll(page, width, width + ' ticket');
  if (mobile) {
    await page.locator('#gacha-ticket').scrollIntoViewIfNeeded();
    await page.screenshot({ path: shots.ticket, fullPage: false });
  }

  const second = await drawOnce(page);
  assert.notEqual(second.id, first.id, 'does not draw the same capsule twice in a row');

  await page.locator('#gacha-collect').click();
  const stored = await page.evaluate(() => localStorage.getItem('listmap_gachapon_collected_v1'));
  assert(stored && stored.includes(second.id), 'collection saved to localStorage');

  await page.locator('#gacha-box-open').click();
  await page.locator('#gacha-overlay:not([hidden])').waitFor();
  const collectedBtn = page.locator('#gacha-collection-list button[data-item-id="' + second.id + '"]');
  assert.equal(await collectedBtn.count(), 1, 'collected ticket appears in the box');
  assert(!(await collectedBtn.isDisabled()), 'collected ticket can be reopened');
  const locked = page.locator('#gacha-collection-list button:disabled').first();
  if (await locked.count()) {
    assert.match(await locked.innerText(), /待解鎖/);
  }
  await collectedBtn.click();
  await page.locator('#gacha-ticket:not([hidden])').waitFor();
  assert.equal(await page.locator('#gacha-ticket').getAttribute('data-item-id'), second.id);

  assert.equal(errors.length, 0, width + ' runtime errors: ' + errors.join(' | '));
  await page.close();
}

async function main() {
  assert(fs.existsSync(path.join(SITE, 'gacha.html')), 'run npm run build:site first');
  const shotsDir = artifactDir();
  const shots = {
    home: path.join(shotsDir, 'gacha-mobile-home.png'),
    ticket: path.join(shotsDir, 'gacha-mobile-ticket.png'),
  };
  const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/google-chrome' || chromium.executablePath();
  const { server, base } = await startServer();
  const browser = await chromium.launch({
    executablePath: fs.existsSync(executablePath) ? executablePath : chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  try {
    await runViewport(browser, base, 390, 844, shots);
    await runViewport(browser, base, 1280, 800, shots);
  } finally {
    await browser.close();
    server.close();
  }
  console.log('OK: trip gacha browser checks passed');
  console.log('  mobile home screenshot: ' + shots.home);
  console.log('  mobile ticket screenshot: ' + shots.ticket);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
