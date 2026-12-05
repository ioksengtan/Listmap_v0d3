// 行旅闖關實驗頁（exp/xinglu/）：資料一致性、核心規則、倉庫規範，以及 Chromium 手機寬度實際遊玩。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const dir = path.join(repo, 'exp', 'xinglu');
const site = path.join(repo, '_site');
const Core = require(path.join(dir, 'xinglu-core.js'));
const bank = JSON.parse(fs.readFileSync(path.join(dir, 'xinglu-bank.json'), 'utf8'));
const staticData = JSON.parse(fs.readFileSync(path.join(repo, 'data', 'static.json'), 'utf8'));
const storyJson = JSON.parse(fs.readFileSync(path.join(repo, 'data', 'stories', '100223.json'), 'utf8'));
const IDS = ['211150', '211151', '211152', '211159', '211158', '211161', '211164'];
const viewport = { width: 390, height: 844 };

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed += 1;
    } catch (error) {
        console.error('FAIL: ' + name);
        throw error;
    }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// 讀 PNG 檔頭（IHDR）的寬高。
function pngSize(rel) {
    const bytes = fs.readFileSync(path.join(repo, rel));
    assert(bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('latin1', 12, 16) === 'IHDR', rel + ' is PNG');
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

function walkFiles(root) {
    const out = [];
    (function visit(d) {
        fs.readdirSync(d, { withFileTypes: true }).forEach((ent) => {
            const full = path.join(d, ent.name);
            if (ent.isDirectory()) visit(full); else out.push(full);
        });
    })(root);
    return out;
}

const world = Core.buildWorld(bank, staticData);

// 讓牌堆下一張是指定的卡（只在測試中改狀態）。
function withNextCard(state, cardId) {
    const s = JSON.parse(JSON.stringify(state));
    s.deck = [cardId].concat(s.deck.filter((id) => id !== cardId));
    return s;
}
function solveTask(s) { return Core.answer(s, world, Core.correctResponse(Core.currentTask(s).question)); }
function failTask(s) { return Core.answer(s, world, Core.wrongResponse(Core.currentTask(s).question)); }
function clearStation(s) {
    if (s.phase === 'card') s = Core.beginQuiz(s);
    while (s.phase === 'quiz') s = solveTask(s);
    return s;
}
function goNext(s) {
    if (s.phase === 'cleared') s = Core.closeCleared(s);
    assert.equal(s.phase, 'map');
    s = Core.depart(s, world, s.tickets[0]);
    assert.equal(s.phase, 'traveling');
    return s;
}
// 以指定的卡開局（第一站）。
function startWith(cardId, seed) {
    const g = Core.newGame(world, seed || 5);
    if (g.station.cardId === cardId) return g;
    // 第一站卡已抽出：改成下一站抽指定卡，並把局面推進到第二站。
    let s = clearStation(g);
    s = goNext(s);
    s = withNextCard(s, cardId);
    return Core.arrive(s, world);
}

function dataChecks() {
    check('7 筆地標都在 data/static.json 與 data/stories/100223.json，題庫地名與座標一致', () => {
        assert.deepEqual(bank.stations.map((s) => s.landmark_id), IDS);
        assert.deepEqual(bank.route, IDS);
        assert.equal(bank.storyId, '100223');
        IDS.forEach((id) => {
            const row = staticData.landmarks.find((l) => String(l.landmark_id) === id);
            const row2 = storyJson.landmarks.find((l) => String(l.landmark_id) === id);
            const b = bank.stations.find((s) => s.landmark_id === id);
            assert(row && row2, 'landmark ' + id + ' exists');
            assert.equal(String(row.story_id), '100223');
            assert.equal(b.name, row.name, 'name ' + id);
            assert.equal(b.lat, Number(row.lat), 'lat ' + id);
            assert.equal(b.lng, Number(row.lng), 'lng ' + id);
            assert.equal(row2.name, row.name);
            const w = world.byId[id];
            assert.equal(w.name, row.name);
            assert.equal(w.lat, Number(row.lat));
            assert.equal(w.lng, Number(row.lng));
        });
        assert.deepEqual(world.missing, []);
        const story = staticData.stories.find((s) => String(s.story_id) === '100223');
        assert(story && story.visibility === 'public', 'story 100223 is public');
        assert.equal(bank.storyTitle, story.title);
    });

    check('題庫文字取自故事 100223 的正文與地標欄位', () => {
        const blog = fs.readFileSync(path.join(repo, 'blog.html'), 'utf8');
        const section = blog.match(/<section data-story-id="100223"[\s\S]*?<\/section>/)[0];
        bank.stations.forEach((s) => {
            const para = section.match(new RegExp('data-step-landmark="' + s.landmark_id + '"[\\s\\S]*?<h4[^>]*>(\\d+)\\.[\\s\\S]*?<p>([\\s\\S]*?)</p>'));
            assert(para, 'paragraph for ' + s.landmark_id);
            assert.equal(s.articleNumber, Number(para[1]), 'article number ' + s.landmark_id);
            assert(para[2].includes(s.keyword + '。'), 'keyword in text ' + s.landmark_id);
            assert(para[2].includes(s.clue), 'clue in text ' + s.landmark_id);
            const lm = staticData.landmarks.find((l) => String(l.landmark_id) === s.landmark_id);
            assert(lm.content.includes('「' + s.keyword + '」'), 'keyword in landmark content ' + s.landmark_id);
            assert(s.statements.some((x) => x.truth) && s.statements.some((x) => !x.truth));
        });
    });
}

function coreChecks() {
    check('牌庫 8 張挑戰卡、6 張懲罰卡，種子決定洗牌結果', () => {
        assert.equal(Core.CARDS.filter((c) => c.type === 'challenge').length, 8);
        assert.equal(Core.CARDS.filter((c) => c.type === 'penalty').length, 6);
        assert.equal(new Set(Core.CARDS.map((c) => c.id)).size, 14);
        const a = Core.newGame(world, 123), b = Core.newGame(world, 123), c = Core.newGame(world, 124);
        assert.deepEqual(a.drawn.concat(a.deck), b.drawn.concat(b.deck));
        assert.deepEqual(a.station.tasks, b.station.tasks);
        assert.notDeepEqual(a.drawn.concat(a.deck), c.drawn.concat(c.deck));
        assert.deepEqual(a.drawn.concat(a.deck).sort(), Core.CARDS.map((x) => x.id).sort());
    });

    check('同局抽過的牌不放回，七站全過顯示結算', () => {
        for (let seed = 1; seed <= 40; seed++) {
            let s = Core.newGame(world, seed);
            let guard = 0;
            while (s.phase !== 'finished' && guard++ < 300) {
                if (s.phase === 'map') { s = Core.arrive(Core.depart(s, world, s.tickets[0]), world); continue; }
                if (s.phase === 'cleared') { s = Core.closeCleared(s); continue; }
                s = clearStation(s);
            }
            assert.equal(s.phase, 'finished');
            assert.equal(s.drawn.length, 7);
            assert.equal(new Set(s.drawn).size, 7, 'no card drawn twice');
            assert.equal(s.deck.length, 7);
            s.drawn.forEach((id) => assert(!s.deck.includes(id)));
            assert.deepEqual(s.cleared, IDS);
            const sum = Core.summary(s, world);
            assert.equal(sum.stations, 7);
            assert.equal(sum.finished, true);
            assert.equal(s.tickets.length, 0);
        }
    });

    check('過關才發交通卡；沒有交通卡不能出發', () => {
        let s = Core.newGame(world, 9);
        assert.equal(s.tickets.length, 0);
        assert.equal(Core.canDepart(s, world, IDS[1]).reason, 'not-ready');
        s = Core.beginQuiz(s);
        assert.equal(Core.depart(s, world, IDS[1]), s, 'depart refused during quiz');
        s = clearStation(s);
        assert.equal(s.phase, 'cleared');
        assert.deepEqual(s.tickets, [IDS[1]]);
        s = Core.closeCleared(s);
        assert.equal(s.phase, 'map');
        const refused = Core.canDepart(s, world, IDS[4]);
        assert.equal(refused.ok, false);
        assert.equal(refused.reason, 'no-ticket');
        assert.equal(Core.depart(s, world, IDS[4]), s);
        assert.equal(Core.canDepart(s, world, IDS[0]).reason, 'here');
        const moving = Core.depart(s, world, IDS[1]);
        assert.deepEqual(moving.tickets, [], 'ticket used up');
        const arrived = Core.arrive(moving, world);
        assert.equal(arrived.current, IDS[1]);
        assert.equal(arrived.phase, 'card');
        assert.equal(arrived.stage, 1);
    });

    check('廣度優先搜尋找最短路徑', () => {
        assert.deepEqual(Core.findPath(world, '211151', '211152'), ['211150', '211152']);
        assert.deepEqual(Core.findPath(world, '211158', '211161'), ['211164', '211161']);
        assert.deepEqual(Core.findPath(world, '211150', '211151'), ['211151']);
        assert.deepEqual(Core.findPath(world, '211150', '211150'), []);
        // 用 Floyd–Warshall 比對最短步數。
        const n = IDS.length, INF = 99;
        const d = IDS.map((a) => IDS.map((b) => (a === b ? 0 : world.adjacency[a].includes(b) ? 1 : INF)));
        for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) d[i][j] = Math.min(d[i][j], d[i][k] + d[k][j]);
        IDS.forEach((a, i) => IDS.forEach((b, j) => {
            if (a === b) return;
            const p = Core.findPath(world, a, b);
            assert.equal(p.length, d[i][j], a + '→' + b);
            assert.equal(p[p.length - 1], b);
            [a].concat(p).slice(1).forEach((node, idx) => assert(world.adjacency[[a].concat(p)[idx]].includes(node), 'adjacent step'));
        }));
        const mid = Core.pointAlong(world, '211151', ['211150', '211152'], 1.5);
        assert(Math.abs(mid.lat - (35.727 + 35.7336) / 2) < 1e-9 && mid.leg === 1);
    });

    check('挑戰成功帶獎勵到下一站；獎勵在該站過關後消除', () => {
        let s = startWith('challenge-article-number');
        s = Core.beginQuiz(s);
        assert.equal(Core.currentTask(s).role, 'challenge');
        s = solveTask(s);
        assert.equal(s.station.challenge.status, 'success');
        s = clearStation(s);
        const stage = s.stage;
        assert(s.effects.some((e) => e.kind === 'hint-plus' && e.stage === stage + 1));
        s = Core.arrive(goNext(s), world);
        assert.equal(s.station.hintsLeft, 2, 'one extra hint');
        s = clearStation(s);
        assert(!s.effects.some((e) => e.kind === 'hint-plus' && e.stage <= s.stage), 'reward cleared after that station');
    });

    check('重來券：答錯同一題可重答且不算失誤', () => {
        let s = startWith('challenge-pair-order');
        s = solveTask(Core.beginQuiz(s));
        s = clearStation(s);
        s = Core.arrive(goNext(withNextCard(s, 'challenge-no-mistake')), world);
        assert.equal(s.station.retryLeft, 1);
        s = Core.beginQuiz(s);
        const before = Core.currentTask(s).question;
        s = failTask(s);
        assert.equal(s.lastResult.saved, true);
        assert.equal(s.station.mistakes, 0);
        assert.deepEqual(Core.currentTask(s).question, before, 'same question');
        s = failTask(s);
        assert.equal(s.station.mistakes, 1, 'second wrong answer counts');
        assert.equal(s.lastResult.regenerated, true);
        s = clearStation(s);
        assert.equal(s.station.challenge.status, 'fail', 'no-mistake challenge failed');
    });

    check('挑戰失敗仍可過關拿交通卡，但沒有獎勵', () => {
        let s = startWith('challenge-keyword');
        s = failTask(Core.beginQuiz(s));
        assert.equal(s.station.challenge.status, 'fail');
        assert.equal(s.station.mistakes, 0, 'challenge miss is not a quiz mistake');
        s = clearStation(s);
        assert.equal(s.phase, 'cleared');
        assert.equal(s.tickets.length, 1);
        assert.deepEqual(s.lastResult.rewards, []);
        assert(!s.effects.some((e) => e.kind === 'hint-plus' || e.kind === 'retry'));

        let h = startWith('challenge-no-hint');
        h = Core.useHint(Core.beginQuiz(h));
        assert.equal(h.station.hintsUsed, 1);
        h = clearStation(h);
        assert.equal(h.lastResult.challenge, 'fail');
        let ok = startWith('challenge-perfect');
        ok = clearStation(ok);
        assert.equal(ok.lastResult.challenge, 'success');
        assert.deepEqual(ok.lastResult.rewards.sort(), ['hint-plus', 'retry']);
    });

    check('懲罰抽到即套用，到指定站後消除', () => {
        let s = startWith('penalty-no-hint');
        assert.equal(s.station.hintsLeft, 0);
        assert.equal(s.station.hintsBlocked, true);
        s = Core.beginQuiz(s);
        assert.equal(Core.useHint(s), s, 'hint refused');
        s = clearStation(s);
        assert(!s.effects.some((e) => e.kind === 'no-hint'), 'no-hint removed after the station');

        let x = startWith('penalty-extra-question');
        assert.equal(x.station.tasks.length, 2);
        assert.equal(x.station.tasks[0].role, 'extra');

        let m = startWith('penalty-more-options');
        assert.equal(m.station.optionCount, 6);
        const q = Core.makeQuestion(world, m.current, 'which-station', 3, { optionCount: m.station.optionCount });
        assert.equal(q.options.length, 6);

        let hn = startWith('penalty-hide-names');
        hn = Core.closeCleared(clearStation(hn));
        assert.equal(Core.namesHidden(hn), true, 'names hidden while choosing next station');
        hn = Core.arrive(Core.depart(hn, world, hn.tickets[0]), world);
        assert.equal(Core.namesHidden(hn), false, 'names back after arrival');
        assert(!hn.effects.some((e) => e.kind === 'hide-names'));

        let nx = startWith('penalty-next-no-hint');
        assert.equal(nx.station.hintsLeft, 1, 'current station not affected');
        nx = clearStation(nx);
        assert(nx.effects.some((e) => e.kind === 'no-hint' && e.stage === nx.stage + 1), 'kept for next station');
        nx = Core.arrive(goNext(withNextCard(nx, 'challenge-no-hint')), world);
        assert.equal(nx.station.hintsBlocked, true);
        nx = clearStation(nx);
        assert(!nx.effects.some((e) => e.kind === 'no-hint' && e.stage <= nx.stage), 'removed after the next station');

        let ne = startWith('penalty-next-extra');
        assert.equal(ne.station.tasks.length, 1);
        ne = Core.arrive(goNext(withNextCard(clearStation(ne), 'challenge-no-hint')), world);
        assert.equal(ne.station.tasks[0].role, 'extra');
    });

    check('答錯記失誤並換題；提示在 which-station 題刪去一半錯誤選項', () => {
        let s = Core.newGame(world, 77);
        s.station.tasks = [{ role: 'main', question: Core.makeQuestion(world, s.current, 'which-station', 11) }];
        s.station.hintsBlocked = false; s.station.hintsLeft = 1;
        s = Core.beginQuiz(s);
        s = Core.useHint(s);
        assert.equal(Core.currentTask(s).question.eliminated.length, 1);
        assert(!Core.currentTask(s).question.eliminated.includes(s.current));
        s = failTask(s);
        assert.equal(s.station.mistakes, 1);
        assert.equal(s.stats.mistakes, 1);
        ['which-station', 'order', 'judge', 'article-number', 'pair-order', 'keyword', 'north-south', 'nearest'].forEach((type) => {
            IDS.forEach((id) => {
                const qq = Core.makeQuestion(world, id, type, 5, { referenceId: IDS[0] });
                assert(Core.isCorrect(qq, Core.correctResponse(qq)), type);
                assert(!Core.isCorrect(qq, Core.wrongResponse(qq)), type + ' wrong');
                assert(qq.prompt && qq.options.length >= 2);
            });
        });
    });

    check('再開一局重置狀態；存檔還原檢查格式', () => {
        let s = clearStation(Core.newGame(world, 31));
        const fresh = Core.newGame(world, Core.nextSeed(31));
        assert.equal(fresh.stage, 0);
        assert.deepEqual(fresh.cleared, []);
        assert.deepEqual(fresh.effects.filter((e) => e.stage < 0), []);
        assert.equal(fresh.stats.mistakes, 0);
        assert.equal(fresh.drawn.length, 1);
        assert.equal(fresh.deck.length, 13);
        assert(Core.restore(JSON.stringify(s), world));
        assert.equal(Core.restore('{"version":99}', world), null);
        assert.equal(Core.restore('not json', world), null);
    });
}

function repoChecks() {
    const files = walkFiles(dir);
    const rels = files.map((f) => path.relative(repo, f).split(path.sep).join('/'));
    const buildJs = fs.readFileSync(path.join(repo, 'scripts', 'build-site.js'), 'utf8');
    const expList = buildJs.match(/const EXP_FILES = \[([\s\S]*?)\];/)[1];

    check('exp/xinglu/ 的檔案都在 build-site.js 的 EXP_FILES（README.md 依 verify-site 規定不發佈）', () => {
        rels.forEach((rel) => {
            if (/(^|\/)README\.md$/.test(rel)) {
                assert(!expList.includes("'" + rel + "'"), rel + ' must not be published (verify-site forbids it)');
                return;
            }
            assert(expList.includes("'" + rel + "',"), rel + ' missing from EXP_FILES');
        });
        assert(rels.includes('exp/xinglu/index.html'));
        assert(rels.includes('exp/xinglu/README.md'));
    });

    check('二進位檔只允許 exp/xinglu/assets/ 下的 png；其餘都是文字檔', () => {
        rels.forEach((rel) => {
            if (rel.startsWith('exp/xinglu/assets/') && rel.endsWith('.png')) {
                const bytes = fs.readFileSync(path.join(repo, rel));
                assert(bytes.subarray(0, 8).equals(PNG_SIGNATURE), rel + ' is a real PNG');
                return;
            }
            assert(/\.(html|js|css|json|md)$/.test(rel), 'unexpected file type ' + rel);
            if (rel.startsWith('exp/xinglu/assets/')) assert.equal(rel, 'exp/xinglu/assets/manifest.json', 'only png and manifest.json in assets/');
            const bytes = fs.readFileSync(path.join(repo, rel));
            assert(!bytes.includes(0), 'NUL byte in ' + rel);
        });
    });

    const assetRels = rels.filter((rel) => rel.startsWith('exp/xinglu/assets/'));
    const pngRels = assetRels.filter((rel) => rel.endsWith('.png'));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'assets', 'manifest.json'), 'utf8'));

    check('assets/ 的每個檔都逐檔列在 EXP_FILES', () => {
        assert(pngRels.length > 0, 'art files exist');
        assetRels.forEach((rel) => assert(expList.includes("'" + rel + "',"), rel + ' missing from EXP_FILES'));
        // 不用資料夾萬用字元，而是逐檔列出。
        assert(!/'exp\/xinglu\/assets\/?'/.test(expList) && !/assets\/[^']*\*/.test(expList), 'no directory entries or wildcards');
    });

    check('1 倍與 2 倍圖成對，2 倍圖寬高剛好兩倍', () => {
        const ones = pngRels.filter((rel) => !rel.endsWith('@2x.png'));
        const twos = pngRels.filter((rel) => rel.endsWith('@2x.png'));
        assert.equal(ones.length, twos.length);
        ones.forEach((rel) => {
            const two = rel.replace(/\.png$/, '@2x.png');
            assert(twos.includes(two), rel + ' has no 2x pair');
            const a = pngSize(rel), b = pngSize(two);
            assert.deepEqual(b, [a[0] * 2, a[1] * 2], two + ' is exactly 2x of ' + rel);
        });
        twos.forEach((rel) => assert(ones.includes(rel.replace(/@2x\.png$/, '.png')), rel + ' has no 1x pair'));
    });

    check('沒有 run/ 資料夾與遊戲用不到的圖；manifest.json 逐一列出每張圖', () => {
        assert(!rels.some((rel) => /(^|\/)run\//.test(rel)), 'no run/ folder');
        assert(!fs.existsSync(path.join(dir, 'assets', 'run')));
        const listed = [];
        Object.keys(manifest.assets).forEach((key) => {
            const a = manifest.assets[key];
            assert(/^[a-z]+\/[a-z0-9-]+\.png$/.test(a.file), key + ' file name');
            assert.equal(a.file2x, a.file.replace(/\.png$/, '@2x.png'), key + ' file2x name');
            assert.deepEqual(pngSize('exp/xinglu/assets/' + a.file), a.size, key + ' size');
            listed.push('exp/xinglu/assets/' + a.file, 'exp/xinglu/assets/' + a.file2x);
        });
        assert.deepEqual(listed.slice().sort(), pngRels.slice().sort(), 'manifest lists exactly the png files on disk');
        // 每一項都有程式用到：卡面、玩家四方向三格、七站兩種狀態、交通卡、卡背、標題。
        const used = new Set(['title', 'card-back', 'card-frame-challenge', 'card-frame-penalty', 'transit-card']);
        Object.values(manifest.cardFaces.map).forEach((k) => used.add(k));
        ['down', 'left', 'right', 'up'].forEach((d) => [1, 2, 3].forEach((n) => used.add('player-' + d + '-' + n)));
        IDS.forEach((id) => { used.add('station-' + id + '-locked'); used.add('station-' + id + '-cleared'); });
        assert.deepEqual(Object.keys(manifest.assets).sort(), Array.from(used).sort(), 'no unused art in manifest');
        const js = fs.readFileSync(path.join(dir, 'xinglu.js'), 'utf8');
        ["'card-frame-'", "'transit-card'", "'card-back'", "'title'", "'player-'", "'station-'", 'cardFaces'].forEach((k) => assert(js.includes(k), 'xinglu.js uses ' + k));
    });

    check('每張卡都對應一張不重複的卡面插畫，種類相同', () => {
        const map = manifest.cardFaces.map;
        assert.deepEqual(Object.keys(map).sort(), Core.CARDS.map((c) => c.id).sort());
        assert.equal(new Set(Object.values(map)).size, Core.CARDS.length);
        Core.CARDS.forEach((c) => {
            assert(manifest.assets[map[c.id]], c.id + ' art exists');
            assert(map[c.id].startsWith('card-art-' + c.type + '-'), c.id + ' uses ' + c.type + ' art');
            assert(c.face && c.face.length <= 18, c.id + ' face text fits the card (<= 18 characters)');
        });
    });

    check('檔案不含真名、絕對路徑、參考專案的識別字', () => {
        const banned = [
            new RegExp(['y', 'u'].join('') + '[\\s\\-_.]*' + ['s', 'h', 'e', 'n', 'g'].join(''), 'i'),
            new RegExp('\\b' + ['I', 'v', 'a', 'n'].join('') + '\\b'),
            new RegExp('/' + 'work' + 'space'),
            new RegExp(['ios', 'eng', 'tan'].join('') + '@'),
        ];
        // 參考專案的識別字只檢查遊戲檔（本測試檔自己會列出這些字）。
        const refIdentifiers = /bfsPathWorld|KD\.scenes|MMAP|G\.move\b|enterScene|worldMapView|applyTravel/;
        rels.concat(['scripts/test-xinglu.js']).forEach((rel) => {
            const text = fs.readFileSync(path.join(repo, rel), rel.endsWith('.png') ? 'latin1' : 'utf8');
            banned.forEach((re) => assert(!re.test(text), rel + ' matches ' + re));
            if (rel.startsWith('exp/')) assert(!refIdentifiers.test(text), rel + ' uses an identifier from the reference project');
        });
    });

    check('只用 listmap-exp-xinglu-v1 這一個本機儲存鍵', () => {
        assert.equal(Core.STORAGE_KEY, 'listmap-exp-xinglu-v1');
        const js = fs.readFileSync(path.join(dir, 'xinglu.js'), 'utf8');
        const uses = js.match(/localStorage\.\w+\(([^,)]*)/g) || [];
        assert(uses.length >= 2);
        uses.forEach((u) => assert(/\(STORAGE_KEY$/.test(u), 'storage call ' + u));
        assert(!/sessionStorage|indexedDB|document\.cookie/.test(js));
    });

    check('頁面使用 Leaflet 1.7.1、共用 map-core.js、讀靜態檔不用 /api', () => {
        const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
        const js = fs.readFileSync(path.join(dir, 'xinglu.js'), 'utf8');
        assert(html.includes('unpkg.com/leaflet@1.7.1/dist/leaflet.js') && html.includes('unpkg.com/leaflet@1.7.1/dist/leaflet.css'));
        assert(html.includes('src="../../js/map-core.js"'));
        assert(html.includes('rel="icon" href="../../favicon.ico"'));
        assert(html.includes('https://www.openstreetmap.org/copyright'));
        assert(js.includes("'../../data/static.json'"));
        assert(js.includes('createTileLayer'));
        assert(!/['"]\/api|mapbox/i.test(js + html));
        // 大圖固定用 2 倍圖，一般圖用 srcset 1x／2x。
        assert(/srcset="' \+ one \+ ' 1x, ' \+ two \+ ' 2x"/.test(js), 'srcset with 1x and 2x');
    });
}

async function browserChecks() {
    let chromium;
    try { ({ chromium } = require('playwright-core')); } catch (e) { console.log('skip browser checks: playwright-core missing'); return; }
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
    const expFiles = rels(walkFiles(dir)).filter((r) => !r.endsWith('README.md'));
    expFiles.forEach((rel) => assert(fs.existsSync(path.join(site, rel)), 'run npm run build:site first (missing _site/' + rel + ')'));
    assert(!fs.existsSync(path.join(site, 'exp', 'xinglu', 'README.md')), 'README.md is not published');

    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png' };
    const requested = [];
    const server = http.createServer((req, res) => {
        let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        requested.push(pathname);
        if (pathname.endsWith('/')) pathname += 'index.html';
        const file = path.resolve(site, '.' + pathname);
        if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
        fs.readFile(file, (error, bytes) => {
            if (error) return res.writeHead(404).end();
            res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
            res.end(bytes);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ executablePath });
    // 瀏覽量統計腳本（GoatCounter）在測試中一律回空腳本，不連外、不影響主控台錯誤檢查。
    const stubAnalytics = (ctx) => ctx.route(/gc\.zgo\.at|goatcounter\.com/, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    try {
        const context = await browser.newContext({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
        await stubAnalytics(context);
        await context.route(/tile\.openstreetmap\.org/, (route) => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push('pageerror: ' + e));
        page.on('console', (msg) => {
            if (msg.type() !== 'error') return;
            const url = (msg.location() && msg.location().url) || '';
            if (/tile\.openstreetmap\.org/.test(url)) return;   // 測試刻意擋下的圖磚
            if (/Failed to load resource/.test(msg.text()) && !url) return;
            errors.push('console: ' + msg.text() + ' ' + url);
        });

        async function noSideScroll(label) {
            const w = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
            assert(w <= viewport.width, label + ': page is ' + w + 'px wide');
        }
        async function bigButtons(label) {
            const small = await page.evaluate(() => Array.from(document.querySelectorAll('#xl-panel .xl-btn'))
                .filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height).filter((h) => h < 56));
            assert.deepEqual(small, [], label + ': bottom buttons at least 56px tall');
        }
        const phase = () => page.evaluate(() => window.__xinglu.getState().phase);

        await page.goto(base + '/exp/xinglu/?seed=7', { waitUntil: 'load' });
        await page.waitForSelector('html[data-xinglu-ready="1"]', { timeout: 30000 });
        assert.equal(await page.evaluate(() => window.__xinglu.mapKind()), 'leaflet');
        assert.equal(await page.locator('.leaflet-marker-icon.xl-pin').count(), 7, '7 station markers');
        let st = await page.evaluate(() => window.__xinglu.getState());
        assert.equal(st.seed, 7);
        assert.equal(st.phase, 'card');
        assert.equal(st.current, IDS[0]);
        await noSideScroll('card');
        await bigButtons('card');
        assert(await page.locator('.xl-card').isVisible());

        // 390×844 總覽：各站圖示的螢幕外框兩兩不重疊（太近的站錯開並以細線連回真實位置，座標資料不變）；
        // 站名也不互相重疊、不壓到圖示，且都在地圖可見範圍內；放大到單站時圖示回到原位。
        const noAnim = () => page.waitForFunction(() => !document.querySelector('.leaflet-zoom-anim'), null, { timeout: 5000 });
        const settle = async () => { await page.waitForTimeout(350); await noAnim(); await page.waitForTimeout(100); };
        const boxes = (sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((n) => {
            const r = n.getBoundingClientRect();
            return { name: n.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom };
        }), sel);
        const hits = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
        const worldBefore = await page.evaluate(() => window.__xinglu.getWorld().stations.map((s) => [s.id, s.lat, s.lng]));
        for (const how of ['load', 'button', 'zoomout']) {
            if (how === 'button') await page.click('#xl-btn-overview');
            if (how === 'zoomout') { await page.click('.leaflet-control-zoom-out'); await settle(); }
            await settle();
            const pins = await boxes('.leaflet-marker-icon.xl-pin');
            const labels = await boxes('.leaflet-tooltip.xl-label');
            const mapBox = (await boxes('#xl-map'))[0];
            assert.equal(pins.length, 7);
            assert.equal(labels.length, 7);
            for (let i = 0; i < pins.length; i++) {
                for (let j = i + 1; j < pins.length; j++) assert(!hits(pins[i], pins[j]), how + ': station icons ' + i + ' and ' + j + ' overlap');
            }
            for (let i = 0; i < labels.length; i++) {
                for (let j = i + 1; j < labels.length; j++) assert(!hits(labels[i], labels[j]), how + ': labels ' + labels[i].name + ' / ' + labels[j].name + ' overlap');
                pins.forEach((p, k) => assert(!hits(labels[i], p), how + ': label ' + labels[i].name + ' covers icon ' + k));
            }
            pins.concat(labels).forEach((b) => assert(b.l >= mapBox.l && b.r <= mapBox.r && b.t >= mapBox.t && b.b <= mapBox.b, how + ': ' + (b.name || 'icon') + ' inside the map'));
        }
        await page.click('#xl-btn-overview');
        await settle();
        const placed = await page.evaluate(() => window.__xinglu.mapPlacement());
        const moved = placed.filter((p) => Math.abs(p.shown[0] - p.lat) + Math.abs(p.shown[1] - p.lng) > 1e-9);
        assert(moved.length >= 2, 'close stations are spread apart in the overview');
        assert.equal(await page.locator('#xl-map path.xl-leader').count(), moved.length, 'each moved icon has a line back to its true spot');
        assert.equal(await page.locator('#xl-map path.xl-true-pos').count(), moved.length);
        assert.deepEqual(await page.evaluate(() => window.__xinglu.getWorld().stations.map((s) => [s.id, s.lat, s.lng])), worldBefore, 'station coordinates unchanged');
        // 標籤可點：點站名等於點圖示（點目前所在站會提示「你在…」）。
        await page.click('.leaflet-tooltip.xl-label >> text=' + (await page.evaluate(() => window.__xinglu.getWorld().stations.find((s) => s.id === window.__xinglu.getState().current).name)));
        assert.match(await page.textContent('#xl-toast'), /你在/);
        await settle();
        for (let k = 0; k < 3; k++) { await page.click('.leaflet-control-zoom-in'); await settle(); }
        const near = await page.evaluate(() => window.__xinglu.mapPlacement());
        near.forEach((p) => assert(Math.abs(p.shown[0] - p.lat) + Math.abs(p.shown[1] - p.lng) < 1e-9, 'zoomed in: ' + p.id + ' back at its true spot'));
        assert.equal(await page.locator('#xl-map path.xl-leader').count(), 0, 'no leader lines when nothing is moved');
        await page.click('#xl-btn-overview');
        await settle();
        await noSideScroll('overview');

        // 除錯物件唯讀。
        const frozen = await page.evaluate(() => {
            try { window.__xinglu.getState = null; } catch (e) { /* strict mode */ }
            const s = window.__xinglu.snapshot; s.phase = 'hacked';
            return Object.isFrozen(window.__xinglu) && typeof window.__xinglu.getState === 'function' && window.__xinglu.getState().phase === 'card';
        });
        assert(frozen, 'debug object is read-only');

        // 正式圖都載入成功（1 倍螢幕用 1 倍圖），沒有退回程式繪圖。
        await page.waitForFunction(() => Array.from(document.querySelectorAll('img[data-art]')).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
        assert.deepEqual(await page.evaluate(() => window.__xinglu.brokenArt()), []);
        assert.equal(await page.locator('.leaflet-marker-icon.xl-pin img[data-art^="station-"]').count(), 7, 'station art on map');
        assert.equal(await page.locator('.xl-player img[data-art^="player-"]').count(), 1, 'player sprite on map');
        assert.match(await page.evaluate(() => document.querySelector('.xl-card-open img.xl-cf-frame').currentSrc), /\/assets\/cards\/(challenge|penalty)-frame\.png$/);
        assert.match(await page.evaluate(() => document.querySelector('.xl-deck-art img').currentSrc), /\/assets\/cards\/card-back\.png$/);

        // 抽到的卡片：點開大圖（2 倍圖），可用 Esc、背景、關閉鈕關閉。
        const drawn = await page.evaluate(() => window.__xinglu.getState().station.cardId);
        const drawnCard = Core.cardById(drawn);
        async function openZoom() {
            await page.click('[data-act="zoom-card"]');
            assert.equal(await page.evaluate(() => window.__xinglu.overlay()), 'card');
            assert(await page.locator('#xl-zoom').isVisible());
        }
        await openZoom();
        await page.waitForFunction(() => Array.from(document.querySelectorAll('#xl-zoom img')).every((i) => i.complete && i.naturalWidth > 0));
        const zoom = await page.evaluate(() => {
            const box = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
            return {
                imgs: Array.from(document.querySelectorAll('#xl-zoom img')).map((i) => ({ src: i.currentSrc, w: i.naturalWidth, srcset: i.getAttribute('srcset') })),
                card: box('#xl-zoom .xl-cf'), close: box('#xl-zoom .xl-close'),
                focused: document.activeElement === document.querySelector('#xl-zoom .xl-close'),
                title: document.getElementById('xl-zoom-title').textContent,
                face: document.querySelector('#xl-zoom .xl-cf-text').textContent,
                ariaModal: document.querySelector('#xl-zoom [role="dialog"]').getAttribute('aria-modal')
            };
        });
        assert.equal(zoom.imgs.length, 2, 'frame and illustration');
        zoom.imgs.forEach((i) => {
            assert.match(i.src, /@2x\.png$/, 'big card uses 2x art');
            assert.equal(i.w, 400);
            assert.equal(i.srcset, null);
        });
        assert(zoom.card.left >= 0 && zoom.card.right <= viewport.width && zoom.card.top >= 0 && zoom.card.bottom <= viewport.height, 'big card fits the screen');
        assert(zoom.card.width >= 300, 'big card is big (' + zoom.card.width + 'px)');
        assert(zoom.close.height >= 56, 'close button at least 56px tall');
        assert(zoom.close.bottom <= viewport.height, 'close button on screen');
        assert(zoom.focused, 'focus moves to close button');
        assert.equal(zoom.ariaModal, 'true');
        assert(zoom.title.includes(drawnCard.title));
        assert(zoom.face.includes(drawnCard.title) && zoom.face.includes(drawnCard.face));
        await noSideScroll('card zoom');
        await page.keyboard.press('Enter');   // Enter 按到關閉鈕，不會開始答題
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null);
        assert.equal(await phase(), 'card');
        await openZoom();
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null, 'Esc closes');
        assert(await page.locator('#xl-zoom').isHidden());
        assert(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-act') === 'zoom-card'), 'focus returns to the card');
        await openZoom();
        await page.click('#xl-zoom .xl-cf');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), 'card', 'tapping the card keeps it open');
        await page.mouse.click(4, 4);
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null, 'backdrop closes');
        await openZoom();
        await page.click('#xl-zoom .xl-close');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null, 'close button closes');
        assert.equal(await phase(), 'card');

        // 規則說明：純文字面板。
        await page.click('#xl-btn-rules');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), 'rules');
        const rules = await page.evaluate(() => {
            const body = document.getElementById('xl-rules-body');
            const close = document.querySelector('#xl-rules .xl-close').getBoundingClientRect();
            const boxR = document.querySelector('#xl-rules .xl-modal-box').getBoundingClientRect();
            return {
                text: body.innerText,
                imgs: Array.from(body.querySelectorAll('img')).map((i) => i.getAttribute('data-art')),
                closeH: close.height, closeBottom: close.bottom, boxBottom: boxR.bottom, boxRight: boxR.right,
                innerOverflow: body.scrollWidth - body.clientWidth
            };
        });
        ['挑戰卡 8 張', '懲罰卡 6 張', '共 14 張', '不放回', '過關與交通卡', '交通卡收回', '小遊戲題型', '沒有時間限制'].forEach((t) => assert(rules.text.includes(t), 'rules mention ' + t));
        Core.CARDS.forEach((c) => {
            assert(rules.text.includes(c.title), 'rules list card ' + c.title);
            assert(rules.text.includes(c.rule), 'rules list effect of ' + c.title);
        });
        Object.values(Core.REWARD_NAMES).forEach((t) => assert(rules.text.includes(t), 'reward ' + t));
        Object.values(Core.QUIZ_TYPE_NAMES).forEach((t) => assert(rules.text.includes(t), 'quiz type ' + t));
        assert.deepEqual(rules.imgs, ['title'], 'rules are text; only the title picture');
        assert(rules.closeH >= 56, 'rules close button at least 56px tall');
        assert(rules.closeBottom <= viewport.height && rules.boxBottom <= viewport.height && rules.boxRight <= viewport.width);
        assert(rules.innerOverflow <= 0, 'rules panel has no horizontal scroll');
        await noSideScroll('rules');
        await page.keyboard.press('1');   // 疊層開著時不動到遊戲
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null);
        assert.equal(await phase(), 'card');
        await page.click('#xl-btn-rules');
        await page.mouse.click(4, 420);
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null, 'rules backdrop closes');
        await page.click('#xl-btn-rules');
        await page.click('#xl-rules .xl-close');
        assert.equal(await page.evaluate(() => window.__xinglu.overlay()), null);

        // 第一站：用介面點按作答。
        await page.click('[data-act="begin"]');
        assert.equal(await phase(), 'quiz');
        await noSideScroll('quiz');
        await bigButtons('quiz');
        const optHeights = await page.evaluate(() => Array.from(document.querySelectorAll('.xl-opt')).map((b) => b.getBoundingClientRect().height));
        assert(optHeights.every((h) => h >= 56), 'answer buttons at least 56px tall');
        // 沒過關時點下一站：不能出發。
        await page.click('.leaflet-marker-icon.xl-pin >> nth=1', { force: true });
        assert.equal(await phase(), 'quiz');
        assert.equal((await page.evaluate(() => window.__xinglu.travelTo('211151'))).ok, false, 'no ticket, no travel');
        for (let guard = 0; guard < 10 && (await phase()) === 'quiz'; guard++) {
            const task = await page.evaluate(() => { const s = window.__xinglu.getState(); return s.station.tasks[s.station.taskIndex].question; });
            const answers = task.multi ? task.answer : [task.answer];
            for (const id of answers) {
                const idx = task.options.findIndex((o) => o.id === id);
                await page.keyboard.press(String(idx + 1));
            }
        }
        assert.equal(await phase(), 'cleared');
        await noSideScroll('cleared');
        st = await page.evaluate(() => window.__xinglu.getState());
        assert.deepEqual(st.tickets, [IDS[1]]);
        await page.keyboard.press('Enter');
        assert.equal(await phase(), 'map');
        await noSideScroll('map');
        await bigButtons('map');

        // 沒有交通卡的站點：不出發。
        await page.click('.xl-stop[data-station="211164"]');
        assert.equal(await phase(), 'map');
        assert.match(await page.textContent('#xl-toast'), /沒有通往/);

        // 點地圖上的站點：自動沿路徑走過去，抵達後抽卡。
        const markerIndex = IDS.indexOf('211151');
        await page.click('.leaflet-marker-icon.xl-pin >> nth=' + markerIndex, { force: true });
        assert.equal(await phase(), 'traveling');
        await noSideScroll('traveling');
        const startPos = await page.evaluate(() => document.querySelector('.xl-player').getBoundingClientRect().top);
        assert(typeof startPos === 'number');
        await page.waitForFunction(() => window.__xinglu.getState().phase === 'card', null, { timeout: 15000 });
        st = await page.evaluate(() => window.__xinglu.getState());
        assert.equal(st.current, '211151');
        assert.equal(st.stage, 1);
        assert.equal(st.drawn.length, 2);

        // 重新整理（沒有 seed）會從本機狀態接續。
        await page.goto(base + '/exp/xinglu/', { waitUntil: 'load' });
        await page.waitForSelector('html[data-xinglu-ready="1"]');
        st = await page.evaluate(() => window.__xinglu.getState());
        assert.equal(st.current, '211151');
        assert.equal(st.seed, 7);

        // 其餘各站用除錯函式快速走完。
        for (let guard = 0; guard < 80; guard++) {
            const s = await page.evaluate(() => window.__xinglu.getState());
            if (s.phase === 'finished') break;
            if (s.phase === 'card' || s.phase === 'cleared') await page.evaluate(() => window.__xinglu.proceed());
            else if (s.phase === 'quiz') await page.evaluate(() => window.__xinglu.answerCorrect());
            else if (s.phase === 'map') {
                const r = await page.evaluate((id) => window.__xinglu.travelTo(id), s.tickets[0]);
                assert.equal(r.ok, true);
                if (s.stage === 2) await noSideScroll('stage 4 card');
            }
        }
        assert.equal(await phase(), 'finished');
        await noSideScroll('result');
        await bigButtons('result');
        assert(await page.locator('#xl-result').isVisible());
        assert.match(await page.textContent('#xl-result'), /7／7/);

        await page.click('[data-act="restart"]');
        st = await page.evaluate(() => window.__xinglu.getState());
        assert.equal(st.phase, 'card');
        assert.equal(st.stage, 0);
        assert.deepEqual(st.cleared, []);
        assert.equal(st.drawn.length, 1);
        assert.notEqual(st.seed, 7);

        const keys = await page.evaluate(() => Object.keys(localStorage));
        assert.deepEqual(keys, ['listmap-exp-xinglu-v1'], 'only the game storage key');
        assert(!requested.some((p) => p.startsWith('/api')), 'no /api requests');
        assert.deepEqual(errors, [], 'no console errors');
        const manifestJson = JSON.parse(fs.readFileSync(path.join(dir, 'assets', 'manifest.json'), 'utf8'));
        const listedArt = new Set(['manifest.json']);
        Object.values(manifestJson.assets).forEach((a) => { listedArt.add(a.file); listedArt.add(a.file2x); });
        requested.filter((p) => p.startsWith('/exp/xinglu/assets/')).forEach((p) => assert(listedArt.has(p.slice('/exp/xinglu/assets/'.length)), 'requested art is listed: ' + p));
        assert(requested.some((p) => /\/exp\/xinglu\/assets\/sprites\/player-(right|left|up|down)-[13]\.png$/.test(p)), 'walking frames were used');

        // 2 倍螢幕：srcset 改選 2 倍圖。
        const hi = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
        await stubAnalytics(hi);
        await hi.route(/tile\.openstreetmap\.org/, (route) => route.abort());
        const p3 = await hi.newPage();
        await p3.goto(base + '/exp/xinglu/?seed=7', { waitUntil: 'load' });
        await p3.waitForSelector('html[data-xinglu-ready="1"]', { timeout: 30000 });
        await p3.waitForFunction(() => Array.from(document.querySelectorAll('img[data-art]')).every((i) => i.complete && i.naturalWidth > 0));
        const hiSrc = await p3.evaluate(() => Array.from(document.querySelectorAll('img[data-art]')).map((i) => i.currentSrc));
        assert(hiSrc.length >= 10);
        hiSrc.forEach((src) => assert.match(src, /@2x\.png$/, '2x screen uses 2x art'));
        await hi.close();

        // 圖片全部載不到：靜默退回程式繪圖，遊戲照常（瀏覽器自己的網路失敗訊息除外，不丟其他錯誤）。
        const noArt = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
        await stubAnalytics(noArt);
        await noArt.route(/tile\.openstreetmap\.org|\/exp\/xinglu\/assets\/.*\.png$/, (route) => route.abort());
        const p4 = await noArt.newPage();
        const errors4 = [];
        p4.on('pageerror', (e) => errors4.push('pageerror: ' + e));
        p4.on('console', (msg) => {
            if (msg.type() !== 'error' && msg.type() !== 'warning') return;
            const url = (msg.location() && msg.location().url) || '';
            if (/Failed to load resource/.test(msg.text()) && (/\/exp\/xinglu\/assets\/|tile\.openstreetmap\.org/.test(url) || !url)) return;
            errors4.push('console: ' + msg.text() + ' ' + url);
        });
        await p4.goto(base + '/exp/xinglu/?seed=5', { waitUntil: 'load' });
        await p4.waitForSelector('html[data-xinglu-ready="1"]', { timeout: 30000 });
        await p4.waitForFunction(() => document.querySelectorAll('img[data-art]').length === 0 && window.__xinglu.brokenArt().length > 0, null, { timeout: 15000 });
        assert.equal(await p4.locator('.leaflet-marker-icon.xl-pin svg').count(), 7, 'station placeholders');
        assert.equal(await p4.locator('.xl-player svg').count(), 1, 'player placeholder');
        assert.equal(await p4.locator('.xl-card-open .xl-cf.is-drawn svg').count(), 1, 'card placeholder');
        await p4.click('[data-act="zoom-card"]');
        assert.equal(await p4.locator('#xl-zoom .xl-cf.is-drawn svg').count(), 1, 'big card placeholder');
        await p4.keyboard.press('Escape');
        await p4.click('#xl-btn-rules');
        await p4.waitForFunction(() => document.querySelectorAll('#xl-rules-body img').length === 0, null, { timeout: 15000 });
        assert(/挑戰卡 8 張/.test(await p4.textContent('#xl-rules-body')));
        await p4.click('#xl-rules .xl-close');
        await p4.click('[data-act="begin"]');
        while (await p4.evaluate(() => window.__xinglu.getState().phase) === 'quiz') await p4.evaluate(() => window.__xinglu.answerCorrect());
        // 交通卡圖到過關畫面才第一次請求；載入失敗的 error 事件是非同步的，重畫成程式繪圖前會先短暫出現 <img>。
        // 所以等程式繪圖出現，而不是答完題就立刻數。
        await p4.locator('.xl-ticket svg').waitFor({ state: 'attached', timeout: 15000 });
        assert.equal(await p4.locator('.xl-ticket svg').count(), 1, 'ticket placeholder');
        assert.equal(await p4.locator('.xl-ticket img').count(), 0, 'no broken ticket image left');
        await p4.click('[data-act="close"]');
        await p4.click('[data-act="go"]');
        await p4.waitForFunction(() => window.__xinglu.getState().phase === 'card', null, { timeout: 15000 });
        assert((await p4.evaluate(() => document.documentElement.scrollWidth)) <= viewport.width);
        assert.deepEqual(errors4, [], 'no errors when art is missing');
        await noArt.close();

        // Leaflet 載不到時退回簡易地點圖，遊戲仍可玩。
        const offline = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
        await stubAnalytics(offline);
        await offline.route(/unpkg\.com|tile\.openstreetmap\.org/, (route) => route.abort());
        const p2 = await offline.newPage();
        const errors2 = [];
        p2.on('pageerror', (e) => errors2.push(String(e)));
        await p2.goto(base + '/exp/xinglu/?seed=3', { waitUntil: 'load' });
        await p2.waitForSelector('html[data-xinglu-ready="1"]', { timeout: 30000 });
        assert.equal(await p2.evaluate(() => window.__xinglu.mapKind()), 'fallback');
        await p2.click('[data-act="begin"]');
        while (await p2.evaluate(() => window.__xinglu.getState().phase) === 'quiz') await p2.evaluate(() => window.__xinglu.answerCorrect());
        await p2.click('[data-act="close"]');
        await p2.click('.xl-node[data-station="211151"]');
        await p2.waitForFunction(() => window.__xinglu.getState().phase === 'card', null, { timeout: 15000 });
        const w2 = await p2.evaluate(() => document.documentElement.scrollWidth);
        assert(w2 <= viewport.width, 'fallback map has no horizontal scroll');
        assert.deepEqual(errors2, []);
        await offline.close();
        passed += 1;
    } finally {
        await browser.close();
        server.close();
    }
}

function rels(files) { return files.map((f) => path.relative(repo, f).split(path.sep).join('/')); }

async function main() {
    dataChecks();
    coreChecks();
    repoChecks();
    await browserChecks();
    console.log('xinglu ok: ' + passed + ' checks passed');
}

main().catch((error) => { console.error(error); process.exit(1); });
