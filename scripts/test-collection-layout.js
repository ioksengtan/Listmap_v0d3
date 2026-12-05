'use strict';

/**
 * 確認車站戳章集、人孔蓋收集、城市繪本集的地圖／內文分割
 * 與 blog.html 的比例一致，且車站戳章集與人孔蓋收集在 1280×720 不必整頁往下捲。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const executablePath = process.env.CHROMIUM_PATH || require('playwright-core').chromium.executablePath();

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
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const collectionPages = [
  { name: 'station-stamps', path: '/station-stamps.html', ready: 'window.document.getElementById("stamps-book") && !window.document.getElementById("stamps-book").hidden' },
  { name: 'manhole', path: '/manhole.html', ready: 'window.document.getElementById("mh-book") && !window.document.getElementById("mh-book").hidden' },
  { name: 'storybook', path: '/storybook.html', ready: 'window.document.querySelectorAll("#sb-track .sb-page, #sb-track > *").length > 0 || window.document.getElementById("storybook-map")' }
];

function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!file.startsWith(root + path.sep) && file !== root) return res.writeHead(403).end();
    fs.readFile(file, (error, bytes) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function measure(page, kind) {
  return page.evaluate((kindName) => {
    const splitSel = kindName === 'blog' ? '.map-split' : '.lm-map-split';
    const mapSel = kindName === 'blog' ? '#map' : '.lm-map-split__map';
    const contentSel = kindName === 'blog' ? '.right' : '.lm-map-split__content';
    const split = document.querySelector(splitSel);
    const map = document.querySelector(mapSel);
    const content = document.querySelector(contentSel);
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const visible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth
        && r.width > 0 && r.height > 0;
    };
    const inViewport = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.top >= -1 && r.left >= -1
        && r.bottom <= window.innerHeight + 1
        && r.right <= window.innerWidth + 1
        && r.width > 0 && r.height > 0;
    };
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      pageVerticalScroll: document.documentElement.scrollHeight > window.innerHeight + 1,
      pageHorizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      split: box(split),
      map: box(map),
      content: box(content),
      stamps: {
        map: inViewport(document.getElementById('stamps-map')),
        book: inViewport(document.getElementById('stamps-book')),
        prev: inViewport(document.getElementById('stamps-prev')),
        next: inViewport(document.getElementById('stamps-next')),
        mapVisible: visible(document.getElementById('stamps-map')),
        prevVisible: visible(document.getElementById('stamps-prev')),
        nextVisible: visible(document.getElementById('stamps-next'))
      },
      manhole: {
        map: inViewport(document.getElementById('manhole-map')),
        book: inViewport(document.getElementById('mh-book')),
        image: inViewport(document.getElementById('mh-image')),
        concept: inViewport(document.getElementById('mh-concept')),
        prev: inViewport(document.getElementById('mh-prev')),
        next: inViewport(document.getElementById('mh-next')),
        covers: document.querySelectorAll('#mh-book:not([hidden]) .mh-figure').length
      }
    };
  }, kind);
}

async function openPage(browser, base, route, viewport, readyExpr) {
  const isMobile = viewport.width <= 500;
  const context = await browser.newContext({
    viewport,
    isMobile,
    hasTouch: isMobile,
    locale: 'zh-TW'
  });
  const page = await context.newPage();
  await page.route(/tile\.openstreetmap\.org/, (routeDone) => routeDone.abort());
  await page.goto(base + route, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (readyExpr) {
    await page.waitForFunction(readyExpr, null, { timeout: 20000 });
  }
  await page.waitForTimeout(400);
  return { context, page };
}

async function main() {
  assert.ok(fs.existsSync(executablePath), '找不到瀏覽器：' + executablePath);
  const server = await startServer();
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const notes = [];
  try {
    // 1. 1280×720 寬度比對齊 blog.html
    const desktop = { width: 1280, height: 720 };
    const blogOpen = await openPage(browser, base, '/blog.html', desktop, null);
    const blog = await measure(blogOpen.page, 'blog');
    await blogOpen.context.close();
    assert.ok(blog.map && blog.content, 'blog.html 找不到地圖或內文欄');
    const blogMapRatio = blog.map.w / (blog.map.w + blog.content.w);
    const blogContentRatio = blog.content.w / (blog.map.w + blog.content.w);
    assert.ok(!blog.pageVerticalScroll, 'blog.html 在 1280×720 不應整頁直向捲動');
    notes.push('blog 1280×720 地圖：內文 = ' + blog.map.w.toFixed(1) + ':' + blog.content.w.toFixed(1)
      + '（' + blogMapRatio.toFixed(4) + ':' + blogContentRatio.toFixed(4) + '）');

    for (const item of collectionPages) {
      const opened = await openPage(browser, base, item.path, desktop, item.ready);
      const m = await measure(opened.page, item.name);
      await opened.context.close();
      assert.ok(m.map && m.content, item.name + ' 找不到分割欄位');
      const mapRatio = m.map.w / (m.map.w + m.content.w);
      const contentRatio = m.content.w / (m.map.w + m.content.w);
      const ratioDiff = Math.abs(mapRatio - blogMapRatio);
      const widthDiff = Math.abs(m.map.w - blog.map.w);
      assert.ok(ratioDiff <= 0.02 || widthDiff <= 16,
        item.name + ' 地圖寬度比 ' + mapRatio.toFixed(4) + ' 與 blog.html ' + blogMapRatio.toFixed(4)
        + ' 相差過大（比差 ' + ratioDiff.toFixed(4) + '，寬差 ' + widthDiff.toFixed(1) + '）');
      assert.ok(Math.abs(m.map.y - m.content.y) <= 2,
        item.name + ' 地圖與內文頂部未對齊：map.y=' + m.map.y + ' content.y=' + m.content.y);
      assert.ok(Math.abs((m.map.x + m.map.w) - m.content.x) <= 2,
        item.name + ' 地圖與內文未並排：map 右緣 ' + (m.map.x + m.map.w) + ' content.x ' + m.content.x);
      assert.ok(!m.pageHorizontalScroll, item.name + ' 在 1280×720 不應橫向捲動');
      notes.push(item.name + ' 1280×720 地圖：內文 = ' + m.map.w.toFixed(1) + ':' + m.content.w.toFixed(1)
        + '（比差 ' + ratioDiff.toFixed(4) + '）');

      if (item.name === 'station-stamps') {
        assert.ok(!m.pageVerticalScroll,
          '車站戳章集在 1280×720 仍有整頁直向捲動：scrollHeight=' + m.scrollHeight
          + ' innerHeight=' + m.viewport.h);
        assert.ok(m.stamps.map && m.stamps.book && m.stamps.prev && m.stamps.next,
          '車站戳章集在 1280×720 未把地圖、戳章卡片、上一站／下一站都放進視窗內：'
          + JSON.stringify(m.stamps));
      }

      if (item.name === 'manhole') {
        assert.ok(!m.pageVerticalScroll,
          '人孔蓋收集在 1280×720 仍有整頁直向捲動：scrollHeight=' + m.scrollHeight
          + ' innerHeight=' + m.viewport.h);
        assert.ok(m.manhole.covers === 1, '人孔蓋收集應一次只顯示一枚：' + JSON.stringify(m.manhole));
        assert.ok(m.manhole.map && m.manhole.book && m.manhole.image && m.manhole.concept
          && m.manhole.prev && m.manhole.next,
          '人孔蓋收集在 1280×720 未把地圖、目前這一枚（大圖與設計理念）、上一枚／下一枚都放進視窗內：'
          + JSON.stringify(m.manhole));
      }
    }

    // 2. 390×844 直向堆疊、地圖約占分割區 42%、無橫向捲動
    const mobile = { width: 390, height: 844 };
    const blogMobileOpen = await openPage(browser, base, '/blog.html', mobile, null);
    const blogMobile = await measure(blogMobileOpen.page, 'blog');
    await blogMobileOpen.context.close();
    assert.ok(blogMobile.map && blogMobile.content, 'blog.html 手機版找不到欄位');
    assert.ok(blogMobile.scrollWidth <= 390, 'blog.html 390 寬出現橫向捲動：' + blogMobile.scrollWidth);
    const blogSplitH = blogMobile.split ? blogMobile.split.h : (blogMobile.map.h + blogMobile.content.h);
    const blogMapShare = blogMobile.map.h / blogSplitH;
    notes.push('blog 390×844 地圖高度占比 ' + blogMapShare.toFixed(3));

    for (const item of collectionPages) {
      const opened = await openPage(browser, base, item.path, mobile, item.ready);
      const m = await measure(opened.page, item.name);
      await opened.context.close();
      assert.ok(m.map && m.content, item.name + ' 手機版找不到分割欄位');
      assert.ok(m.scrollWidth <= 390, item.name + ' 在 390 寬出現橫向捲動：scrollWidth=' + m.scrollWidth);
      assert.ok(m.content.y >= m.map.y + m.map.h - 2,
        item.name + ' 手機版應為地圖在上、內文在下：map.y=' + m.map.y + ' h=' + m.map.h + ' content.y=' + m.content.y);
      const splitH = m.split ? m.split.h : (m.map.h + m.content.h);
      const mapShare = m.map.h / splitH;
      assert.ok(Math.abs(mapShare - 0.42) <= 0.02,
        item.name + ' 手機版地圖高度占比 ' + mapShare.toFixed(3) + '，預期約 0.42');
      notes.push(item.name + ' 390×844 地圖高度占比 ' + mapShare.toFixed(3) + '，scrollWidth=' + m.scrollWidth);
    }

    // 3. 1024×640 車站戳章集：盡力無整頁捲動，失敗只記錄不讓整批測試紅燈
    const mid = { width: 1024, height: 640 };
    const stampsMid = await openPage(browser, base, '/station-stamps.html', mid, collectionPages[0].ready);
    const midMeasure = await measure(stampsMid.page, 'station-stamps');
    await stampsMid.context.close();
    if (midMeasure.pageVerticalScroll || !midMeasure.stamps.prev || !midMeasure.stamps.next) {
      notes.push('1024×640 車站戳章集未能完全放進一個畫面：scrollHeight='
        + midMeasure.scrollHeight + ' prev=' + midMeasure.stamps.prev + ' next=' + midMeasure.stamps.next
        + '（已記錄，不當作測試失敗）');
    } else {
      notes.push('1024×640 車站戳章集也沒有整頁直向捲動，上一站／下一站都在視窗內');
    }
  } finally {
    await browser.close();
    server.close();
  }

  for (const line of notes) console.log(line);
  console.log('test-collection-layout ok');
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
