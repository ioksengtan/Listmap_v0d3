// Timeline mode on story pages (data/timelines/<id>.json + js/story-timeline*.js).
// Static: timeline data format, story 100329 moved from exp/timeline-map.html without rewriting,
// and every story without timeline data compiled as a page without timeline support
// (byte-for-byte origin/master, or a compile-data sync that still matches current output).
// Chromium: story 100329 at 390px and desktop (bar right under the map and out of the text column,
// switch, default mode, slider, scroll sync, fixed view, range line, switching off, ?timeline=),
// stories without timeline data unchanged, hub redirect.
// STORY_TIMELINE_SHOTS=<dir> also saves screenshots.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core');
const { readCsv } = require('./csv-data');
const {
    timelineStoryIds, loadTimeline, validateTimeline, stepYearsInSection, stepLandmarksInSection
} = require('./story-timeline-data');
const { extractSection, buildStoryPageHtml, TIMELINE_HUB_BLOCK } = require('./compile-story-pages');
const { BASE } = require('./git-base-diff');

const repo = path.resolve(__dirname, '..');
const site = path.join(repo, '_site');
const shots = process.env.STORY_TIMELINE_SHOTS;
const read = rel => fs.readFileSync(path.join(repo, rel), 'utf8');
const csv = rel => readCsv(String(rel).replace(/^data\//, ''));
const STORY = '100329';
const PLAIN_STORIES = ['100154', '100316', '1024'];
// 100154 may differ from origin/master when a content fix updates its pictorial sentence.
// 100373 的分享圖依著作權審查改用預設圖，故事頁因此與 origin/master 不同。
const CONTENT_FIX_STORIES = new Set(['100154', '100373', '100386', '100388']);
const LANDMARK_MAP = { '207700': '216450', '207701': '216451', '207702': '216452', '207703': '216453' };
const YEARS = ['start', '1859', '1908', '1977', '1982', '1985', '2000', 'present'];
const FIXED_KEY = 'listmap-story-timeline-fixed-view';

const stripTags = html => String(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function hasRef(ref) {
    try {
        execFileSync('git', ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], { cwd: repo, stdio: 'ignore' });
        return true;
    } catch (e) { return false; }
}

// ---------------------------------------------------------------- data format
function checkFormat() {
    const blog = read('blog.html');
    const landmarks = csv('data/landmarks.csv');
    const ids = timelineStoryIds();
    assert(ids.includes(STORY), 'data/timelines/' + STORY + '.json exists');
    ids.forEach(id => {
        const tl = loadTimeline(id);
        const section = extractSection(blog, id);
        const errors = validateTimeline(tl, {
            storyId: id,
            landmarkIds: landmarks.filter(l => l.story_id === id).map(l => l.landmark_id),
            stepYears: stepYearsInSection(section),
            stepLandmarks: stepLandmarksInSection(section),
        });
        assert.deepEqual(errors, [], 'timeline ' + id + ' is valid');
        assert.deepEqual(tl.ticks.map(String), stepYearsInSection(section), id + ': ticks equal the sections\' data-step-year');
    });

    // The validator really catches the mistakes it is meant to catch.
    const good = loadTimeline(STORY);
    const section = extractSection(blog, STORY);
    const opts = {
        storyId: STORY,
        landmarkIds: Object.values(LANDMARK_MAP),
        stepYears: stepYearsInSection(section),
        stepLandmarks: stepLandmarksInSection(section),
    };
    const broken = (label, mutate, pattern) => {
        const copy = JSON.parse(JSON.stringify(good));
        mutate(copy);
        const errors = validateTimeline(copy, opts);
        assert(errors.some(e => pattern.test(e)), label + ' is reported: ' + JSON.stringify(errors));
    };
    broken('ticks out of order', t => { t.ticks = ['start', 1908, 1859, 1977, 1982, 1985, 2000, 'present']; }, /forward in time/);
    broken('ticks that differ from the sections', t => { t.ticks = ['start', 1859, 1908, 1977, 1982, 1985, 'present']; }, /do not match the sections/);
    broken('unknown landmark', t => { t.points[0].landmark = '207701'; }, /not a landmark of this story/);
    broken('source key missing from sources', t => { t.points[0].states[0].source = 'nowhere'; }, /source key not in sources/);
    broken('range geometry type', t => { t.ranges[0].geometry.type = 'Point'; }, /geometry\.type must be/);
    broken('range geometry source', t => { t.ranges[0].geometry_source = 'nowhere'; }, /geometry_source not in sources/);
    broken('range licence', t => { delete t.ranges[0].license; }, /missing license/);
    broken('states out of order', t => { t.points[1].states.reverse(); }, /overlaps or comes before/);
    broken('to before from', t => { t.points[1].states[0].to = 1900; }, /must be after from/);
    broken('unknown status', t => { t.points[0].states[0].status = 'gone'; }, /unknown status/);
    broken('state without label', t => { delete t.points[0].states[0].label; }, /missing label/);
    broken('source without check date', t => { delete t.sources.market.checked_at; }, /checked_at/);
    broken('source without use', t => { delete t.sources.market.used_for; }, /used_for/);
    broken('bad default_mode', t => { t.default_mode = 'on'; }, /default_mode/);
    broken('duplicate point id', t => { t.points[1].id = t.points[0].id; }, /duplicate id/);

    // Story 100329 data: years, the two Yongle Market points, the one street range.
    assert.equal(good.default_mode, 'timeline', '100329 opens in timeline mode by default');
    assert.deepEqual(good.ticks.map(String), YEARS, '100329 ticks');
    const byId = Object.fromEntries(good.points.map(p => [p.id, p]));
    assert.deepEqual(Object.keys(byId).sort(), ['216450-1908', '216450-1985', '216451', '216452', '216453']);
    assert.equal(byId['216450-1908'].landmark, '216450');
    assert.equal(byId['216450-1985'].landmark, '216450', 'two logical points share landmark 216450');
    assert.equal(byId['216453'].states[0].from, 'present', 'the wharf only appears in the present');
    assert.equal(good.ranges.length, 1);
    assert.equal(good.ranges[0].geometry.type, 'LineString');
    assert.equal(good.ranges[0].geometry.coordinates.length, 34, 'street centreline keeps its 34 vertices');
    // Same years, statuses, labels, sources and geometry as the experiment (only the ids changed).
    const exp = JSON.parse(read('exp/timeline-map-data/points.json'));
    const renumber = s => Object.entries(LANDMARK_MAP).reduce((acc, [a, b]) => acc.split(a).join(b), s);
    exp.points.forEach(p => {
        const q = byId[renumber(p.id)];
        assert(q, 'point moved: ' + p.id);
        assert.deepEqual(q.states, p.states, p.id + ': states unchanged');
        assert.equal(q.name, p.name);
        assert.equal(q.landmark, renumber(p.landmark));
    });
    assert.deepEqual(good.ranges[0].geometry, exp.ranges[0].geometry, 'range geometry unchanged');
    assert.deepEqual(good.ranges[0].states, exp.ranges[0].states, 'range states unchanged');
    assert.deepEqual(good.statuses, exp.statuses, 'statuses unchanged');
    Object.keys(exp.sources).forEach(k => assert.equal(good.sources[k].url, exp.sources[k].url, 'source ' + k + ' url unchanged'));

    // Compiled payload carries the timeline; no other story payload does.
    const payload = JSON.parse(read('data/stories/' + STORY + '.json'));
    assert.deepEqual(payload.timeline, good, 'data/stories/100329.json carries the timeline');
    fs.readdirSync(path.join(repo, 'data/stories')).forEach(name => {
        const id = name.replace(/\.json$/, '');
        if (ids.includes(id)) return;
        assert(!('timeline' in JSON.parse(read('data/stories/' + name))), name + ' has no timeline key');
    });
}

// ---------------------------------------------------------------- story 100329 (review wording)
function checkMovedStory() {
    const stories = csv('data/stories.csv');
    const row = stories.find(s => s.story_id === STORY);
    assert(row, 'story 100329 in data/stories.csv');
    assert.equal(row.title, '大稻埕沿時間', 'title without （實驗）');
    assert.equal(row.visibility, 'public');
    assert.equal(row.created_at, '2026-12-05');
    assert.equal(row.tags, '想去,台北,大稻埕,時間軸');
    assert(row.thumbnail.startsWith('images/stories/100329/') && fs.existsSync(path.join(repo, row.thumbnail)), 'thumbnail exists');

    // Landmarks: same name / coordinates / link as 100154; route-only sentences stay removed;
    // honesty line restored; 216451 / 216452 / 216453 follow the review wording.
    const landmarks = csv('data/landmarks.csv');
    Object.entries(LANDMARK_MAP).forEach(([oldId, newId]) => {
        const a = landmarks.find(l => l.landmark_id === oldId);
        const b = landmarks.find(l => l.landmark_id === newId);
        assert(b && b.story_id === STORY, 'landmark ' + newId + ' belongs to 100329');
        ['name', 'lat', 'lng', 'link'].forEach(k => assert.equal(b[k], a[k], newId + ' ' + k + ' copied from ' + oldId));
        assert(b.content.endsWith('想去，還沒去過。'), newId + ' ends with the honesty line');
        assert(!/路線第.站|直線約 \d+ 公尺/.test(b.content), newId + ' has no half-day-route sentence');
    });
    const c451 = landmarks.find(l => l.landmark_id === '216451').content;
    assert(c451.includes('官網寫，「一直保持初建時的格局，並未隨著香火興盛而擴建」'), '216451 quotes the temple history sentence');
    assert(c451.includes('http://www.tpecitygod.org/culture-and-history-01.html'), '216451 cites the temple history page');
    assert(c451.includes('https://web.archive.org/web/20210924221810/http://www.tpecitygod.org/culture-and-history-01.html'), '216451 cites the 2021-09-24 snapshot');
    const c452 = landmarks.find(l => l.landmark_id === '216452').content;
    assert(c452.includes('街屋樣式隨年代不同：閩南式與仿洋樓式較集中在北段，洋樓式、巴洛克式和近代建築較常見於南段與中段（臺北旅遊網《台北畫刊》2018 年 10 月號／民國 107 年 10 月，陳宛妤）。'), '216452 building-style sentence');
    assert(c452.includes('1988 年（民國 77 年）8 月辦理第一期公共設施保留地徵收開闢、街屋面臨拆除時，文化界和輿論希望暫停。'), '216452 keeps August 1988 with the plan-document wording');
    assert(c452.includes('據上述《台北畫刊》2018 年 10 月一文，自 2000 年計畫實施以來，已有近 300 棟街屋經過修復。'), '216452 restoration sentence has the 2018 cutoff');
    assert(!c452.includes('之後已有近 300') && !c452.includes('之後近 300'), '216452 does not use an un-dated 之後已有近 300');
    const c453 = landmarks.find(l => l.landmark_id === '216453').content;
    assert(c453.includes('水利工程處新聞稿亦使用「大稻埕碼頭貨櫃市集」一名'), '216453 keeps the press-release name claim');
    assert(c453.includes('https://heo.gov.taipei/News_Content.aspx?n=1FE45A3FEA3D194E&s=B1E802BC2A87FACF&sms=72544237BBE4C5F6'), '216453 cites the 110-11-12 press release');

    const expHtml = read('exp/timeline-map.html');
    const section = extractSection(read('blog.html'), STORY);
    const steps = html => (html.match(/<div class="story-step"[\s\S]*?(?=<div class="story-step"|<\/main>|<div class="story-timeline-foot")/g) || []);
    const ourSteps = steps(section);
    assert.equal(ourSteps.length, 8, 'eight sections');
    const imgs = html => [...html.matchAll(/<img src="[^"]*\/([^"/]+)"[^>]*alt="([^"]*)"/g)].map(m => m[1] + '|' + m[2]);
    assert.deepEqual(imgs(section), imgs(expHtml), 'same images and alt text as the experiment page');
    const lead = html => stripTags((html.match(/<p class="lead">[\s\S]*?<\/p>/) || [''])[0]);
    assert(lead(section).includes('想照路線走一個下午，請看《台北大稻埕半日：永樂市場看布，走迪化街到碼頭看河》'), 'lead names the half-day story without calling it 正式故事');
    assert(!lead(section).includes('正式故事'), 'lead has no 正式故事');
    assert(section.includes('這一頁用的是') && section.includes('《台北大稻埕半日》') && section.includes('那篇故事裡同樣的四個地方') && section.includes('那篇照空間順序排成一個下午的走法'), 'start section names 《台北大稻埕半日》 then 那篇');
    assert(section.includes('這幾個地方，作者想去、還沒去過。'), 'start section has the honesty line');
    assert(section.includes('往下捲，地圖會跟著這一段的年份，只標出那個時候已經存在、還沒消失的點。若打開地圖下方的「時間軸模式」，也可以拖時間軸來看'), 'start section explains the timeline without assuming it is visible');
    assert(!section.includes('上方的「時間軸模式」'), 'start section no longer puts the timeline switch above (it is under the map)');
    assert(section.includes('所以在「開始」這一段，地圖上還沒有任何點。'), 'start section names the 開始 step');
    assert(section.includes('在時間軸模式裡，時間軸旁有「固定視角」'), 'fixed-view sentence is scoped to timeline mode');
    assert(section.includes('想照空間順序一個下午走完，請看') && !section.includes('請看正式故事'), 'present section drops 正式故事');
    assert(section.includes('臺北旅遊網《台北畫刊》2018 年 10 月號（民國 107 年 10 月）陳宛妤一文提到，自 2000 年計畫實施以來，已有近 300 棟街屋經過修復；這是該文 2018 年 10 月的數字。'), '2000 section has the 2018 cutoff and 經過修復');
    assert(!section.includes('陸續進行'), '2000 section no longer says 陸續進行');
    assert(section.includes('1988 年（民國 77 年）8 月徵收開闢與暫停拓寬（該檔「計畫緣起」）'), 'footer lists the plan document for 1988');
    assert(section.includes('近 300 棟街屋經過修復（該文 2018 年 10 月的數字）'), 'footer pictorial item has the 2018 cutoff');
    assert(section.includes('地圖圖磚來自 OpenStreetMap，圖上的界線不代表 Listmap 的立場。本頁不畫國界或疆域。'), 'footer keeps the boundary stance without 本實驗');
    assert(!section.includes('正式故事') && !section.includes('本實驗'), 'story section has no leftover 正式故事 or 本實驗');
    assert(!section.includes('正式故事頁目前還沒有依年代顯示地點的功能') && !section.includes('回實驗頁目錄'), 'experiment-only footer lines removed');
    assert(!section.includes('實驗頁') && !section.includes('（實驗）') && !section.includes('Listmap 實驗'), 'no experiment banner, kicker or title');
    assert(section.includes('Listmap · 時間軸敘事'), 'kicker without 實驗');
    assert(!/href="(\.\.\/|exp\/)/.test(section), 'no ../ or exp/ links in the story section');

    // Images: copied unchanged, credited like 100154.
    const credits = read('images/stories/100329/CREDITS.md');
    [...section.matchAll(/src="(images\/stories\/100329\/[^"]+)"/g)].forEach(m => {
        const name = path.basename(m[1]);
        assert(fs.readFileSync(path.join(repo, m[1])).equals(fs.readFileSync(path.join(repo, 'images/stories/100154', name))), name + ' is the same file as in 100154');
        assert(credits.split('\n').some(l => l.startsWith('| ' + name + ' |')), name + ' listed in CREDITS.md');
    });
    assert(credits.includes('| images/og/100329.jpg |'), 'share image credited');
    assert(fs.existsSync(path.join(repo, 'images/og/100329.jpg')), 'share image generated');

    // The experiment page stays and points to the new story; the directory says it moved.
    assert(expHtml.includes('href="../stories/100329.html"'), 'experiment page links to the story page');
    assert(expHtml.includes('src="../js/story-timeline-core.js"'), 'experiment page uses the shared module');
    assert(read('exp/index.html').includes('已搬到故事') && read('exp/index.html').includes('href="../stories/100329.html"') && read('exp/index.html').includes('href="timeline-map.html"'), 'experiment directory puts 已搬到 first and links to the story and the backup');
    assert(read('exp/timeline-map-data/README.md').includes('已搬到主站'), 'experiment README says it moved');
}

// ---------------------------------------------------------------- stories without timeline data
function checkUnchangedPages() {
    const blog = read('blog.html');
    const pages = fs.readdirSync(path.join(repo, 'stories')).filter(n => /^\d+\.html$/.test(n));
    const ids = new Set(timelineStoryIds());
    let compared = 0;
    pages.forEach(name => {
        const id = name.replace(/\.html$/, '');
        const html = read('stories/' + name);
        assert(!TIMELINE_HUB_BLOCK.test(html) && !html.includes('story-timeline-hub.js'), name + ': hub-only script removed');
        if (ids.has(id)) {
            assert(html.includes('src="js/story-timeline.js"') && html.includes('href="css/story-timeline.css"'), name + ': timeline assets');
            return;
        }
        assert(!html.includes('story-timeline'), name + ': no timeline assets or markup');
        // Same bytes as compiling with the hub block left out entirely.
        const story = csv('data/stories.csv').find(s => s.story_id === id);
        const withoutHub = blog.replace(TIMELINE_HUB_BLOCK, '');
        assert.equal(html, buildStoryPageHtml(withoutHub, story, csv('data/landmarks.csv'), null), name + ': same as a page compiled without timeline support');
    });
    if (!hasRef(BASE)) {
        if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error(BASE + ' missing: cannot compare story pages');
        console.warn('  skipped: no ' + BASE + ' to compare story pages against');
        return;
    }
    const changed = execFileSync('git', ['diff', '--name-only', BASE, '--', 'stories/'], { cwd: repo, encoding: 'utf8' })
        .split('\n').filter(Boolean);
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', 'stories/'], { cwd: repo, encoding: 'utf8' })
        .split('\n').filter(Boolean);
    const onMaster = new Set(execFileSync('git', ['ls-tree', '--name-only', BASE, 'stories/'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean));
    const compiledPlainPage = (id) => {
        const story = csv('data/stories.csv').find(s => s.story_id === id);
        const withoutHub = blog.replace(TIMELINE_HUB_BLOCK, '');
        return buildStoryPageHtml(withoutHub, story, csv('data/landmarks.csv'), null);
    };
    changed.concat(untracked).forEach(rel => {
        if (!onMaster.has(rel)) return; // a story page that does not exist on master yet (e.g. stories/100329.html)
        const id = path.basename(rel, '.html');
        if (ids.has(id) || CONTENT_FIX_STORIES.has(id)) return;
        // blog.html 更新後重跑 compile-data，分享頁會一起重編；只要與目前編譯結果一致即可。
        assert.equal(read(rel), compiledPlainPage(id), rel + ' differs from ' + BASE + ' and is not current compile-data output');
    });
    pages.forEach(name => {
        const rel = 'stories/' + name;
        const id = name.replace(/\.html$/, '');
        if (!onMaster.has(rel) || ids.has(id) || CONTENT_FIX_STORIES.has(id)) return;
        const current = fs.readFileSync(path.join(repo, rel));
        const compiled = Buffer.from(compiledPlainPage(id));
        assert(current.equals(compiled), rel + ' is not current compile-data output');
        const base = execFileSync('git', ['show', BASE + ':' + rel], { cwd: repo });
        if (!base.equals(current)) {
            compared++;
            return; // compile-data sync after blog.html / CSV pipeline updates
        }
        compared++;
    });
    const s154 = read('stories/100154.html');
    const lm154 = csv('data/landmarks.csv').find(r => r.landmark_id === '207702');
    assert(s154.includes('據《台北畫刊》2018 年 10 月一文，自 2000 年計畫實施以來，已有近 300 棟街屋經過修復。'), '100154 story text has the 2018 pictorial cutoff');
    assert(!s154.includes('之後近 300 棟街屋慢慢修好'), '100154 no longer uses the undated 慢慢修好 sentence');
    assert(lm154.content.includes('據《台北畫刊》2018 年 10 月一文，自 2000 年計畫實施以來，已有近 300 棟街屋經過修復。'), '207702 has the 2018 pictorial cutoff');
    assert(!lm154.content.includes('之後近 300 棟街屋逐步修復'), '207702 no longer uses the undated 逐步修復 sentence');
    assert(s154.includes('街屋的樣式隨年代不同，閩南式與仿洋樓式較集中在北段，洋樓式、巴洛克式和近代建築較常見於南段與中段（臺北旅遊網《台北畫刊》2018 年 10 月號／民國 107 年 10 月，陳宛妤）；巴洛克立面的雕飾和拱窗，是我最想抬頭看的地方。'), '100154 building-style sentence has pictorial credit and keeps 想去 tone');
    assert(!s154.includes('北段多是閩南式和仿洋樓式'), '100154 no longer uses the old undated building-style sentence');
    assert(lm154.content.includes('街屋樣式隨年代不同：閩南式與仿洋樓式較集中在北段，洋樓式、巴洛克式和近代建築較常見於南段與中段（臺北旅遊網《台北畫刊》2018 年 10 月號／民國 107 年 10 月，陳宛妤）。'), '207702 building-style sentence matches 216452 wording');
    assert(!lm154.content.includes('北段多閩南式與仿洋樓式'), '207702 no longer uses the old undated building-style sentence');
    assert(!lm154.content.includes('（臺北旅遊網畫刊）'), '207702 no longer uses the short 畫刊 credit');
    assert(lm154.content.includes('想去，還沒去過。'), '207702 still says 想去, 還沒去過');
    console.log('  story pages without timeline data identical to ' + BASE + ': ' + compared + ' (content-fix stories skipped: ' + [...CONTENT_FIX_STORIES].join(', ') + ')');
}

// 頁面會從 unpkg、jsDelivr、code.jquery.com、Google Fonts 載入程式庫、樣式與字型，也會載入 GoatCounter 計數與 Wikimedia 圖片。
// page.goto 等到 load 事件，任何一個外部請求卡住超過 30 秒，就會出現「page.goto: Timeout 30000ms exceeded」。
// 這裡把外部程式庫與樣式改由本機快取提供（第一次下載後保存，內容用頁面上的 integrity 或首次下載的雜湊核對），
// 字型樣式改成空白、計數程式直接中止，讓測試不依賴外部網路。地圖圖磚維持原本的處理。
const externalCache = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'listmap', 'story-timeline-external');
const libraryHosts = /^(unpkg\.com|cdn\.jsdelivr\.net|code\.jquery\.com|(.*\.)?wikimedia\.org)$/;
const externalTypes = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const integrityByUrl = new Map();
function collectIntegrity() {
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
    for (const file of walk(site).filter(f => f.endsWith('.html'))) {
        const html = fs.readFileSync(file, 'utf8');
        for (const m of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
            const url = (m[0].match(/(?:src|href)="(https:\/\/[^"]+)"/) || [])[1];
            const integrity = (m[0].match(/integrity="(sha(?:256|384|512))-[^"]+"/));
            if (url && integrity) integrityByUrl.set(url, m[0].match(/integrity="([^"]+)"/)[1]);
        }
    }
}
function digest(algorithm, bytes) { return algorithm + '-' + crypto.createHash(algorithm).update(bytes).digest('base64'); }
function download(url) {
    return execFileSync('curl', ['-fsSL', '--max-time', '20', url], { maxBuffer: 64 * 1024 * 1024 });
}
function cachedExternal(url) {
    const file = path.join(externalCache, crypto.createHash('sha256').update(url).digest('hex'));
    const integrity = integrityByUrl.get(url);
    const valid = bytes => {
        if (integrity) return integrity.split(/\s+/).some(token => digest(token.split('-')[0], bytes) === token);
        const sidecar = file + '.sha256';
        return fs.existsSync(sidecar) && fs.readFileSync(sidecar, 'utf8').trim() === digest('sha256', bytes);
    };
    if (fs.existsSync(file)) {
        const bytes = fs.readFileSync(file);
        if (valid(bytes)) return bytes;
    }
    const bytes = download(url);
    assert(integrity ? valid(bytes) : true, 'integrity mismatch: ' + url);
    fs.mkdirSync(externalCache, { recursive: true });
    // 多份測試同時跑時，先寫暫存檔再改名，避免讀到只寫了一半的快取。
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, file);
    if (!integrity) fs.writeFileSync(file + '.sha256', digest('sha256', bytes));
    return bytes;
}
async function serveExternalLocally(context) {
    await context.route(url => url.protocol === 'http:' || url.protocol === 'https:' ? !/^127\.0\.0\.1$|^localhost$/.test(url.hostname) : false, async route => {
        const url = new URL(route.request().url());
        if (/(^|\.)tile\.openstreetmap\.org$/.test(url.hostname)) return route.fallback();
        if (/(^|\.)gc\.zgo\.at$/.test(url.hostname)) return route.abort();
        if (url.hostname === 'fonts.googleapis.com') return route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: '' });
        if (url.hostname === 'fonts.gstatic.com') return route.abort();
        if (libraryHosts.test(url.hostname)) {
            const body = cachedExternal(url.href);
            return route.fulfill({ status: 200, contentType: externalTypes[path.extname(url.pathname)] || 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body });
        }
        return route.fallback();
    });
}
// ---------------------------------------------------------------- browser
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.geojson': 'application/geo+json', '.md': 'text/markdown; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

async function browserChecks() {
    collectIntegrity();
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
    assert(fs.existsSync(path.join(site, 'stories', STORY + '.html')), 'run npm run build:site first');
    const server = http.createServer((req, res) => {
        const file = path.resolve(site, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
        if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
        fs.readFile(file, (error, bytes) => {
            if (error) return res.writeHead(404).end();
            res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
            res.end(bytes);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
    const errors = [];
    const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-TW' };
    const desktop = { viewport: { width: 1280, height: 800 }, locale: 'zh-TW' };
    async function open(ctxOpts, url, ready) {
        const context = await browser.newContext(ctxOpts);
        if (!shots) await serveExternalLocally(context);
        if (!shots) await context.route(/tile\.openstreetmap\.org/, route => route.abort());
        const page = await context.newPage();
        page.on('pageerror', e => errors.push(url + ': ' + e));
        await page.goto(base + url, { waitUntil: 'load' });
        if (ready) await page.waitForSelector(ready, { timeout: 30000 });
        return { context, page };
    }
    const settle = async page => { await page.waitForTimeout(shots ? 1500 : 450); };
    const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
    const noSideScroll = async (page, width, label) => {
        const w = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
        assert(w <= width, label + ': page is ' + w + 'px wide at ' + width + 'px');
    };
    const state = page => page.evaluate(() => ({
        on: window.storyTimeline.enabled(),
        year: document.getElementById('story-timeline').getAttribute('data-active-year'),
        range: (document.getElementById('story-timeline-range') || {}).value,
        label: (document.getElementById('story-timeline-year') || {}).textContent,
        visible: window.storyTimeline.visible().map(v => v.id).sort(),
        statuses: Object.fromEntries(window.storyTimeline.visible().map(v => [v.id, v.status])),
        ranges: window.storyTimeline.ranges().map(r => [r.id, r.status]),
        listed: Array.from(document.querySelectorAll('#story-timeline-points li')).map(li => li.textContent),
        points: document.querySelectorAll('#map .leaflet-interactive.tl-point').length,
        rangePaths: document.querySelectorAll('#map path.tl-range').length,
        storyMarkers: document.querySelectorAll('#map .leaflet-marker-icon').length,
        view: window.storyTimeline.center()
    }));
    const mapBox = page => page.evaluate(() => {
        const m = document.getElementById('map').getBoundingClientRect();
        const t = document.getElementById('gpstory_main').getBoundingClientRect();
        return { mapW: Math.round(m.width), mapH: Math.round(m.height), textW: Math.round(t.width), textH: Math.round(t.height) };
    });
    // Timeline story layout: map column = #map with the bar right under it; text column starts with the story.
    const layout = page => page.evaluate(() => {
        const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
        const main = document.getElementById('gpstory_main');
        return {
            map: box('map'), bar: box('story-timeline'), col: box('story-timeline-map-col'), main: box('gpstory_main'),
            barInMain: main.contains(document.getElementById('story-timeline')) || main.querySelectorAll('.story-timeline, [id^="story-timeline-"]').length > 0,
            mapInCol: document.getElementById('story-timeline-map-col').contains(document.getElementById('map')),
            barInCol: document.getElementById('story-timeline-map-col').contains(document.getElementById('story-timeline')),
            // Where the story starts in the text column, whatever the column is scrolled to.
            blogOffset: document.getElementById('geostory_blog').getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop,
            position: getComputedStyle(document.getElementById('story-timeline')).position,
            viewH: window.innerHeight
        };
    });
    const checkLayout = (L, width, label) => {
        assert(!L.barInMain, label + ': #story-timeline is not inside #gpstory_main');
        assert(L.mapInCol && L.barInCol, label + ': map and bar share the map column');
        assert(Math.abs(L.bar.top - L.map.bottom) <= 1, label + ': bar right under the map ' + L.bar.top + ' / ' + L.map.bottom);
        assert(L.bar.left >= L.map.left - 1 && L.bar.right <= L.map.right + 1, label + ': bar as wide as the map, not wider');
        assert(L.position !== 'sticky' && L.position !== 'fixed', label + ': bar is not sticky in the text column');
        assert(L.blogOffset >= 0 && L.blogOffset <= 200, label + ': story text near the top of the text column (no timeline above it) ' + L.blogOffset);
        if (width >= 768) {
            assert(L.main.left >= L.map.right - 1, label + ': text column right of the map');
            assert(Math.abs(L.map.top - L.main.top) <= 1, label + ': map starts at the top of the split');
            assert(Math.abs(L.bar.bottom - L.main.bottom) <= 1, label + ': map + bar fill the column height (no 90% gap) ' + L.bar.bottom + ' / ' + L.main.bottom);
        } else {
            assert(L.main.top >= L.bar.bottom - 1, label + ': map, then bar, then text');
            assert(L.map.height >= 200, label + ': map at least 200px tall: ' + L.map.height);
            assert(Math.min(L.main.bottom, L.viewH) - L.main.top >= 200, label + ': at least 200px of text visible: ' + (Math.min(L.main.bottom, L.viewH) - L.main.top));
        }
    };

    try {
        // Reference: the map / text proportion of a story page without timeline data.
        const ref = await open(phone, '/stories/100154.html', null);
        await ref.page.waitForFunction(() => window.currentScrollyStepId, null, { timeout: 20000 });
        const phoneSplit = await mapBox(ref.page);
        await ref.context.close();
        const refD = await open(desktop, '/stories/100154.html', null);
        await refD.page.waitForFunction(() => window.currentScrollyStepId, null, { timeout: 20000 });
        const desktopSplit = await mapBox(refD.page);
        await refD.context.close();

        // ---- 100329 at 390px: timeline mode by default.
        const { context, page } = await open(phone, '/stories/' + STORY + '.html', '#story-timeline[data-ready="true"]');
        await settle(page);
        let s = await state(page);
        assert.equal(s.on, true, 'timeline mode is on by default (default_mode)');
        assert.equal(await page.getAttribute('#story-timeline-mode', 'aria-pressed'), 'true', 'switch shows on');
        assert.equal(s.year, 'start', 'opens on the introduction');
        assert.deepEqual(s.visible, [], 'no points at the start');
        assert.equal(s.points, 0, 'no timeline markers at the start');
        assert.equal(s.storyMarkers, 0, 'the usual story markers are put aside');
        const phoneOn = await layout(page);
        checkLayout(phoneOn, 390, '390 on');
        await noSideScroll(page, 390, '390 start');
        for (const sel of ['#story-timeline-mode', '#story-timeline-fixed', '#story-timeline-range']) {
            const box = await page.locator(sel).boundingBox();
            assert(box.height >= 44, sel + ' is at least 44px tall: ' + box.height);
            assert(box.x >= 0 && box.x + box.width <= 390, sel + ' fits in 390px');
        }
        const rowY = await page.evaluate(() => ['story-timeline-mode', 'story-timeline-year', 'story-timeline-fixed']
            .map(id => Math.round(document.getElementById(id).getBoundingClientRect().top + document.getElementById(id).getBoundingClientRect().height / 2)));
        assert(Math.max(...rowY) - Math.min(...rowY) <= 2, '390px: switch, year and 固定視角 share one row ' + rowY);
        const tickBoxes = await page.$$eval('#story-timeline-ticks button', bs => bs.map(b => { const r = b.getBoundingClientRect(); return { h: r.height, l: r.left, r: r.right, t: b.textContent }; }));
        assert.deepEqual(tickBoxes.map(b => b.t), ['開始', '1859', '1908', '1977', '1982', '1985', '2000', '現在'], 'tick labels');
        tickBoxes.forEach(b => assert(b.h >= 44 && b.l >= 0 && b.r <= 390, 'tick ' + b.t + ' is 44px tall and inside 390px'));
        for (let i = 1; i < tickBoxes.length; i++) assert(tickBoxes[i].l >= tickBoxes[i - 1].r - 1, 'ticks do not overlap');
        const attr = await page.locator('.leaflet-control-attribution').innerText();
        assert(attr.includes('OpenStreetMap'), 'map credit still shown');
        await shot(page, 'phone-390-start.png');

        // Slider (keyboard input fires like a drag): goes to 1859 and scrolls the section to the top of the text.
        await page.focus('#story-timeline-range');
        await page.keyboard.press('ArrowRight');
        await settle(page);
        s = await state(page);
        assert.equal(s.year, '1859');
        assert.equal(s.label, '1859 年');
        assert.deepEqual(s.visible, ['216451'], '1859: only the temple');
        assert.equal(s.points, 1);
        const placed = await page.evaluate(() => {
            const step = document.querySelector('.story-step[data-step-year="1859"]').getBoundingClientRect();
            const main = document.getElementById('gpstory_main').getBoundingClientRect();
            return { step: step.top, top: main.top, bottom: main.bottom };
        });
        assert(placed.step >= placed.top - 2 && placed.step <= placed.top + 60 && placed.step < placed.bottom - 40, 'slider scrolled the 1859 section to the top of the text column ' + JSON.stringify(placed));
        assert(await page.evaluate(() => document.querySelector('.story-step[data-step-year="1859"]').classList.contains('story-step-active')), '1859 section marked active');

        // Scrolling the text moves the timeline.
        const scrollTo = async year => {
            await page.evaluate(y => {
                const sc = document.getElementById('gpstory_main');
                const el = document.querySelector('.story-step[data-step-year="' + y + '"]');
                sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 20;
            }, year);
            await page.waitForTimeout(600);
            await page.evaluate(() => document.getElementById('gpstory_main').dispatchEvent(new Event('scroll')));
            await settle(page);
            return state(page);
        };
        s = await scrollTo('1908');
        assert.equal(s.year, '1908', 'scrolling to 1908 moves the timeline');
        assert.equal(s.range, '2', 'slider follows the scrolled section');
        assert.deepEqual(s.visible, ['216450-1908', '216451']);
        assert.equal(s.rangePaths, 0, '1908: no range');
        s = await scrollTo('1977');
        assert.deepEqual(s.visible, ['216450-1908', '216451', '216452']);
        assert.deepEqual(s.ranges, [['dihua-section-1', 'planned']], '1977: street section in the widening plan');
        assert.equal(s.rangePaths, 1, '1977: street section drawn');
        const style1977 = await page.evaluate(() => window.storyTimeline.rangeStyle('dihua-section-1'));
        assert.equal(style1977.dashArray, null, '1977: solid line');
        assert.equal(style1977.type, 'LineString');
        s = await scrollTo('1982');
        assert.equal(s.year, '1982');
        assert.equal(s.statuses['216450-1908'], 'rebuilding', '1982: original market demolished, rebuilding');
        assert(s.listed.some(t => /已拆除，改建中/.test(t)), '1982: list says so');
        assert(!s.visible.includes('216450-1985'));
        await noSideScroll(page, 390, '390 1982');
        await shot(page, 'phone-390-1982.png');
        s = await scrollTo('1985');
        assert(s.visible.includes('216450-1985') && !s.visible.includes('216450-1908'), '1985: rebuilt complex replaces the original');
        s = await scrollTo('2000');
        assert.equal(s.year, '2000');
        assert.deepEqual(s.ranges, [['dihua-section-1', 'preserved']], '2000: preserved section');
        assert.equal(s.rangePaths, 1);
        const style2000 = await page.evaluate(() => window.storyTimeline.rangeStyle('dihua-section-1'));
        assert(style2000.onMap && style2000.dashArray === null && style2000.color !== style1977.color, '2000: still drawn, solid, other colour');
        const pathStyle = await page.evaluate(() => { const p = document.querySelector('#map path.tl-range'); return { stroke: p.getAttribute('stroke'), width: p.getAttribute('stroke-width'), dash: p.getAttribute('stroke-dasharray') }; });
        assert.deepEqual(pathStyle, { stroke: style2000.color, width: '6', dash: null }, '2000: SVG line style');
        assert(!s.visible.includes('216453'), '2000: no wharf');
        await noSideScroll(page, 390, '390 2000');
        await shot(page, 'phone-390-2000-range.png');
        // 2000 lists more than fits one 390px line: a swipe hint on the right of the list, inside the
        // bar (no extra height), gone once the list is scrolled to its end.
        const hint = () => page.evaluate(() => {
            const wrap = document.getElementById('story-timeline-points-wrap');
            const list = document.getElementById('story-timeline-points');
            const after = getComputedStyle(wrap, '::after');
            const w = wrap.getBoundingClientRect(), l = list.getBoundingClientRect(), b = document.getElementById('story-timeline').getBoundingClientRect();
            return { more: wrap.getAttribute('data-more'), opacity: Number(after.opacity), bg: after.backgroundImage, overflow: list.scrollWidth > list.clientWidth,
                wrapH: w.height, listH: l.height, right: w.right, barRight: b.right, barBottom: b.bottom };
        });
        let h = await hint();
        assert(h.overflow, '390 2000: the list is wider than one line');
        assert.equal(h.more, 'true', '390 2000: list marked as having more on the right');
        assert(h.opacity > 0.9 && /gradient/.test(h.bg), '390 2000: fade shown on the right of the list ' + JSON.stringify(h));
        assert(Math.abs(h.wrapH - h.listH) <= 1 && h.right <= h.barRight && h.right <= 390, '390 2000: hint adds no height and stays in the bar');
        await page.evaluate(() => { const l = document.getElementById('story-timeline-points'); l.scrollLeft = l.scrollWidth; l.dispatchEvent(new Event('scroll')); });
        await page.waitForTimeout(250);
        h = await hint();
        assert.equal(h.more, 'false', '390 2000: hint gone at the end of the list');
        await page.evaluate(() => { const l = document.getElementById('story-timeline-points'); l.scrollLeft = 0; l.dispatchEvent(new Event('scroll')); });
        await page.waitForTimeout(250);
        assert.equal((await hint()).more, 'true', '390 2000: hint back after scrolling to the start');
        await noSideScroll(page, 390, '390 2000 hint');

        // Tick buttons jump; the present shows all four places.
        await page.locator('#story-timeline-ticks button', { hasText: '現在' }).click();
        await settle(page);
        s = await state(page);
        assert.equal(s.year, 'present');
        assert.deepEqual(s.visible, ['216450-1985', '216451', '216452', '216453'], 'present: four places');
        assert.equal(s.points, 4);
        // Bottom of the text keeps the present.
        await page.evaluate(() => { const sc = document.getElementById('gpstory_main'); sc.scrollTop = sc.scrollHeight; });
        await page.waitForTimeout(700);
        assert.equal((await state(page)).year, 'present', 'bottom of the text keeps the present');
        await noSideScroll(page, 390, '390 present');

        // Fixed view: one frame around every point and the street, kept while sections change.
        const near = (a, b) => Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7 && a.zoom === b.zoom;
        await page.evaluate(() => window.storyTimeline.goTo(1));
        await settle(page);
        const off1859 = (await state(page)).view;
        assert.equal(off1859.zoom, 17, 'fixed view off: 1859 zooms to the temple');
        await page.click('#story-timeline-fixed');
        await settle(page);
        assert.equal(await page.getAttribute('#story-timeline-fixed', 'aria-pressed'), 'true');
        assert.equal(await page.evaluate(k => localStorage.getItem(k), FIXED_KEY), '1', 'choice stored');
        const frameOk = () => page.evaluate(() => {
            const f = window.storyTimeline.frame(), b = window.storyTimeline.fullBounds();
            return f.south <= b.south && f.north >= b.north && f.west <= b.west && f.east >= b.east;
        });
        assert(await frameOk(), 'fixed view frames every point and the whole street');
        const fixed = (await state(page)).view;
        for (const i of [3, 4, 6, 7, 0]) {
            await page.evaluate(n => window.storyTimeline.goTo(n), i);
            await page.waitForTimeout(300);
            assert(near((await state(page)).view, fixed), 'fixed view: ' + YEARS[i] + ' keeps the frame');
        }
        await page.evaluate(n => window.storyTimeline.goTo(n), 6);
        await settle(page);
        await shot(page, 'phone-390-fixed-view-2000.png');
        await page.click('#story-timeline-fixed');
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(k => localStorage.getItem(k), FIXED_KEY), '0');
        await page.evaluate(() => window.storyTimeline.goTo(1));
        await settle(page);
        assert.equal((await state(page)).view.zoom, 17, 'fixed view off again: flies to the temple');

        // Switch timeline mode off: back to the usual story page.
        await page.click('#story-timeline-mode');
        await settle(page);
        const off = await page.evaluate(() => ({
            on: window.storyTimeline.enabled(),
            pressed: document.getElementById('story-timeline-mode').getAttribute('aria-pressed'),
            panel: !!document.getElementById('story-timeline-panel'),
            fixedBtn: !!document.getElementById('story-timeline-fixed'),
            tlPoints: document.querySelectorAll('#map .tl-point, #map .tl-range').length,
            storyMarkers: document.querySelectorAll('#map .leaflet-marker-icon').length,
            bodyOn: document.body.classList.contains('story-timeline-on'),
            sticky: getComputedStyle(document.getElementById('story-timeline')).position
        }));
        assert.deepEqual(off, { on: false, pressed: 'false', panel: false, fixedBtn: false, tlPoints: 0, storyMarkers: off.storyMarkers, bodyOn: false, sticky: 'static' },
            'switching off removes the timeline controls and layers');
        assert(off.storyMarkers >= 1, 'switching off brings the story markers back');
        await page.evaluate(() => { const sc = document.getElementById('gpstory_main'); sc.scrollTop = 0; });
        await page.waitForTimeout(300);
        await page.evaluate(() => {
            const sc = document.getElementById('gpstory_main');
            const el = document.querySelector('.story-step[data-step-landmark="216451"]');
            sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 40;
        });
        await page.waitForTimeout(900);
        assert.equal(await page.evaluate(() => window.currentScrollyStepId), '216451', 'usual scrollytelling is back after switching off');
        // Off: the switch stays under the map; the map grows back into the room the panel left.
        const phoneOff = await layout(page);
        checkLayout(phoneOff, 390, '390 off');
        assert(phoneOff.map.height > phoneOn.map.height, 'off: the map grows back ' + phoneOff.map.height + ' > ' + phoneOn.map.height);
        assert(Math.abs(phoneOff.col.height - phoneSplit.mapH) <= 2 && Math.abs(phoneOff.main.height - phoneSplit.textH) <= 2,
            'off: map column (map + switch) and text keep the story-page proportion ' + JSON.stringify({ col: phoneOff.col.height, text: phoneOff.main.height, phoneSplit }));
        await noSideScroll(page, 390, '390 off');
        await shot(page, 'phone-390-off.png');
        // And on again.
        await page.click('#story-timeline-mode');
        await settle(page);
        assert.equal((await state(page)).on, true, 'switching on again works');
        await context.close();

        // ?timeline=0 and ?timeline=1.
        const q0 = await open(phone, '/stories/' + STORY + '.html?timeline=0', '#story-timeline[data-ready="true"]');
        await settle(q0.page);
        assert.equal(await q0.page.evaluate(() => window.storyTimeline.enabled()), false, '?timeline=0 opens in the usual mode');
        assert.equal(await q0.page.getAttribute('#story-timeline-mode', 'aria-pressed'), 'false');
        assert(await q0.page.locator('#story-timeline-mode').isVisible(), 'the switch is still there');
        assert.equal(await q0.page.locator('#story-timeline-panel').count(), 0, 'no timeline controls in the usual mode');
        checkLayout(await layout(q0.page), 390, '?timeline=0 390');
        await q0.context.close();
        const q0d = await open(desktop, '/stories/' + STORY + '.html?timeline=0', '#story-timeline[data-ready="true"]');
        await settle(q0d.page);
        assert.equal(await q0d.page.evaluate(() => window.storyTimeline.enabled()), false, '?timeline=0 on desktop');
        checkLayout(await layout(q0d.page), 1280, '?timeline=0 1280');
        await q0d.context.close();
        const q1 = await open(desktop, '/stories/' + STORY + '.html?timeline=1', '#story-timeline[data-ready="true"]');
        await settle(q1.page);
        assert.equal(await q1.page.evaluate(() => window.storyTimeline.enabled()), true, '?timeline=1 opens in timeline mode');
        const dOn = await layout(q1.page);
        checkLayout(dOn, 1280, '1280 on');
        assert(Math.abs(dOn.col.width - desktopSplit.mapW) <= 2 && Math.abs(dOn.main.width - desktopSplit.textW) <= 2,
            'desktop: map column and text column keep the story-page widths ' + JSON.stringify({ col: dOn.col.width, text: dOn.main.width, desktopSplit }));
        await noSideScroll(q1.page, 1280, 'desktop');
        const dHint = await q1.page.evaluate(() => { const a = getComputedStyle(document.getElementById('story-timeline-points-wrap'), '::after'); return { content: a.content, opacity: a.opacity }; });
        assert(dHint.content === 'none' || dHint.content === 'normal' || Number(dHint.opacity) === 0, 'desktop: no swipe hint (two-line list) ' + JSON.stringify(dHint));
        await shot(q1.page, 'desktop-1280-start.png');
        await q1.page.evaluate(() => window.storyTimeline.goTo(3));
        await settle(q1.page);
        assert.equal((await state(q1.page)).rangePaths, 1, 'desktop 1977: range drawn');
        await shot(q1.page, 'desktop-1280-1977.png');
        await q1.context.close();

        // ---- Stories without timeline data: no switch, no extra DOM or scripts, usual behaviour.
        for (const id of PLAIN_STORIES) {
            const p = await open(phone, '/stories/' + id + '.html', null);
            await p.page.waitForFunction(() => window.currentScrollyStepId, null, { timeout: 20000 });
            await p.page.waitForTimeout(500);
            const plain = await p.page.evaluate(() => ({
                bar: document.querySelectorAll('#story-timeline, .story-timeline, #story-timeline-mode, #story-timeline-range').length,
                scripts: Array.from(document.scripts).map(x => x.getAttribute('src') || '').filter(src => /story-timeline/.test(src)),
                css: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href')).filter(h => /story-timeline/.test(h)),
                apis: [typeof window.storyTimeline, typeof window.ListmapTimeline],
                bodyOn: document.body.classList.contains('story-timeline-on'),
                markers: document.querySelectorAll('#map .leaflet-marker-icon').length,
                tl: document.querySelectorAll('#map .tl-point, #map .tl-range').length,
                active: document.querySelectorAll('.story-step-active').length,
                steps: document.querySelectorAll('.story-step').length
            }));
            assert.deepEqual({ bar: plain.bar, scripts: plain.scripts, css: plain.css, apis: plain.apis, bodyOn: plain.bodyOn, tl: plain.tl },
                { bar: 0, scripts: [], css: [], apis: ['undefined', 'undefined'], bodyOn: false, tl: 0 }, id + ': no timeline switch, controls, scripts or layers');
            assert(plain.markers >= 1, id + ': story markers on the map');
            if (plain.steps) assert(plain.active >= 1, id + ': story-step scrollytelling still marks the active step');
            assert.deepEqual(await mapBox(p.page), phoneSplit, id + ': proportion unchanged');
            await noSideScroll(p.page, 390, id);
            await p.context.close();
        }

        // ---- Hub: a timeline story opens its story page; other stories stay on the hub.
        const hub = await open(phone, '/blog.html#' + STORY, null);
        await hub.page.waitForURL(/\/stories\/100329\.html$/, { timeout: 20000 });
        await hub.page.waitForSelector('#story-timeline[data-ready="true"]', { timeout: 20000 });
        await hub.page.goto(base + '/blog.html#100154', { waitUntil: 'load' });
        await hub.page.waitForFunction(() => window.currentScrollyStepId, null, { timeout: 20000 });
        assert(/\/blog\.html#100154$/.test(hub.page.url()), 'a story without timeline data stays on the hub');
        assert.equal(await hub.page.locator('#story-timeline').count(), 0, 'no timeline switch on the hub');
        await hub.context.close();

        assert.deepEqual(errors, [], 'no page errors');
    } finally {
        await browser.close();
        server.close();
    }
}

async function main() {
    checkFormat();
    checkMovedStory();
    checkUnchangedPages();
    await browserChecks();
    console.log('test-story-timeline ok: data format, story ' + STORY + ' moved unchanged, pages without timeline data unchanged, timeline mode in Chromium at 390px and 1280px'
        + (shots ? ' (screenshots in ' + shots + ')' : ''));
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
