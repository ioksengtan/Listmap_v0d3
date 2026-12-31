// 行旅闖關開放世界版（exp/xinglu-open/）：地點池、出題、旅費、解鎖、存檔與存檔隔離、收集冊、建置，
// 以及 Chromium 390×844 手機寬度實際遊玩。可連續執行（每次都用新的瀏覽器環境與假的本機儲存）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const dir = path.join(repo, 'exp', 'xinglu-open');
const site = path.join(repo, '_site');
const C = require(path.join(dir, 'xinglu-open-core.js'));
const viewport = { width: 390, height: 844 };

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
const DATA = {
    staticData: readJson('data/static.json'),
    stamps: readJson('data/station-stamps.json'),
    manholes: readJson('data/manhole-covers.json'),
    boundaries: { jp: readJson('data/boundaries/japan-prefectures.geojson'), tw: readJson('data/boundaries/taiwan-counties.geojson') },
    exclusions: readJson('exp/xinglu-open/exclusions.json')
};
const tokyo = C.buildWorld('tokyo', DATA);
const taipei = C.buildWorld('taipei', DATA);
const WORLDS = { tokyo, taipei };

// 依資料計算某區某一圈內的實物（車站戳章與人孔蓋）編號，不寫死筆數；每週加人孔蓋或戳章時測試不必再改數字。
// 中心點、圈半徑、距離與國家判定都沿用遊戲程式匯出的常數與函式（C.REGIONS、C.RINGS_KM、C.distanceKm、C.countryOf），
// 篩選條件與遊戲程式建立實物節點的規則相同：座標有效、編號是小寫英數與連字號、在圈內、屬同一國家。
function dataItems(regionId, ring) {
    const region = C.REGIONS[regionId];
    const maxKm = C.RINGS_KM[ring - 1];
    const coord = (v) => { const t = String(v == null ? '' : v).trim(); if (!t) return null; const n = Number(t); return isFinite(n) ? n : null; };
    const out = [];
    const add = (kind, row) => {
        const c = row.coord || {};
        const lat = coord(c.lat), lng = coord(c.lng);
        if (lat === null || lng === null || !/^[a-z0-9-]+$/.test(String(row.slug || ''))) return;
        const km = C.distanceKm(region.center, { lat: lat, lng: lng });
        if (km > maxKm || C.countryOf(lat, lng, DATA.boundaries) !== region.country) return;
        out.push({ id: kind + '-' + row.slug, kind: kind });
    };
    ((DATA.stamps && DATA.stamps.stations) || []).forEach((row) => add('stamp', row));
    ((DATA.manholes && DATA.manholes.towns) || []).forEach((row) => add('manhole', row));
    return out;
}
// 解鎖下一圈的實物需求：min(實物數 × 0.5 無條件進位, 上限)，比例與上限取自遊戲程式。
const itemNeed = (n) => Math.min(Math.ceil(n * C.UNLOCK_ITEM_RATIO), C.UNLOCK_ITEM_CAP);

// 車站戳章遊戲（背包客車站旅程）的四個鍵與第 1 版的鍵：本遊戲絕不可讀、寫、刪或列舉。
// 車站戳章集混有日本與臺灣的站，戳章聲明沿用車站戳章集的核定原句
const STAMP_NOTE = '不是官方遊戲，與日本旅客鐵道各公司、國營臺灣鐵路股份有限公司、臺灣其他鐵路與大眾捷運營運業者及各地方政府無關，也未經其授權或背書。戳章為 Listmap 原創圖稿，不是車站官方紀念章。';
const FORBIDDEN_KEYS = ['listmap-jr-stamps-game-v1', 'listmap-jr-stamps-book-v1', 'listmap-jr-stamps-test-game-v1', 'listmap-jr-stamps-test-book-v1'];
const V1_KEY = 'listmap-exp-xinglu-v1';
const OWN_KEYS = ['listmap-exp-xinglu-open-v1', 'listmap-exp-xinglu-open-album-v1'];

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
const clone = (v) => JSON.parse(JSON.stringify(v));

/* ---------- 測試用的局面推進 ---------- */
function clearHere(s, world, album) {
    if (s.phase === 'card') s = C.beginQuiz(s);
    while (s.phase === 'quiz') s = C.answer(s, world, C.correctResponse(C.currentTask(s).question), album);
    return s;
}
// 略過旅費與迷霧直接抵達（只在測試中改狀態）。
function forceArrive(s, world, id) {
    s = clone(s);
    if (s.phase === 'cleared') s = C.closeCleared(s);
    if (s.phase === 'finished') s = C.keepExploring(s);
    s.travel = { from: s.current, to: id, fare: 0, km: 0 };
    s.phase = 'traveling';
    return C.arrive(s, world);
}
function toMap(s) {
    if (s.phase === 'cleared') s = C.closeCleared(s);
    if (s.phase === 'finished') s = C.keepExploring(s);
    return s;
}
// 記錄所有存取的假本機儲存：每一次讀寫、列鍵、取長度都記下來。
function recordingStorage(initial) {
    const data = new Map(Object.entries(initial || {}));
    const log = [];
    const target = {
        getItem: (k) => { log.push(['getItem', String(k)]); return data.has(String(k)) ? data.get(String(k)) : null; },
        setItem: (k, v) => { log.push(['setItem', String(k)]); data.set(String(k), String(v)); },
        removeItem: (k) => { log.push(['removeItem', String(k)]); data.delete(String(k)); },
        key: (i) => { log.push(['key', String(i)]); return Array.from(data.keys())[i] || null; },
        clear: () => { log.push(['clear', '']); data.clear(); }
    };
    const proxy = new Proxy(target, {
        get(t, p) {
            if (p in t) return t[p];
            log.push(['get', String(p)]);
            return p === 'length' ? data.size : undefined;
        },
        set(t, p) { log.push(['set', String(p)]); return true; },
        ownKeys() { log.push(['ownKeys', '']); return Reflect.ownKeys(target); },
        has(t, p) { log.push(['has', String(p)]); return p in t; },
        deleteProperty(t, p) { log.push(['delete', String(p)]); return true; }
    });
    return { storage: proxy, log, data };
}

/* ================= 1. 地點池 ================= */
function poolChecks() {
    // 預期筆數。清單原口徑（master 提交 fdae02d）：東京 30 公里 34、80 公里 59、實物 4；台北排除後 30 公里 39、80 公里 62、實物 0。
    // 之後 master 的公開資料有兩處變動，所以目前數字不同（中心點與半徑仍待確認）：
    //   1. 車站戳章集加入第一批 14 站（提交 3998f4b、ae98ba4）：東京圈多了原宿、濱松町、錦糸町、橫濱 4 站戳章，
    //      實物從 4 筆（上野、東京兩站戳章與千代田區、橫濱市人孔蓋）變成 8 筆（戳章 6、人孔蓋 2），全部在 30 公里圈內。
    //   2. 新的公開故事 100329「大稻埕沿時間」（提交 3b823ec）在台北 30 公里圈內有 4 個釘點：台北 39→43、62→66。
    //   3. 人孔蓋收集加入第二批（2026-W50）七枚：東京 30 公里圈內多了港區、墨田區、澀谷區、台東區 4 枚人孔蓋，
    //      實物從 8 筆變成 12 筆（戳章 6、人孔蓋 6）；地點數不變。別府市、長崎市、北九州市不在東京或台北的圈內。
    //   4. 新的公開故事 100366「北投半日」（每週寫作 2026-12-14）在台北 30 公里圈內有 6 個釘點：台北 43→49、66→72。
    //   5. 人孔蓋收集加入 2026-W51 十枚（日本七枚、台灣三枚）：台北 30 公里圈內多了平溪區 1 枚人孔蓋（約 24.7 公里），
    //      台北實物從 0 筆變成 1 筆（人孔蓋 1）；地點數不變。魚池鄉、鹿港鎮不在台北 80 公里內；日本七枚都不在東京 80 公里內，東京數字不變。
    //   6. 行旅闖關 PM 決定台灣人孔蓋照常進行旅闖關：實物筆數、實物清單與解鎖需求改成依資料計算（dataItems），
    //      不再寫死東京或台北的實物數字；地點數仍照上面的寫法維護。
    //   7. 新的公開故事 100386「東京與富士山五天」（PR #387）在東京 30 公里圈內新增 14 個釘點、80 公里圈內新增 14 個釘點：東京 34→48、59→73。
    //   8. 新的公開故事 100399「新竹捷運假想圖」（PR #400）在台北 80 公里圈內新增 7 個釘點（新竹車站、清大、陽明交大、竹科、新莊站、高鐵新竹站、竹北台元；距台北中心約 55–62 公里，皆在第二圈）：台北 72→79。30 公里圈仍是 49。100398 山形不在台北或東京圈內。
    //   9. 故事 100386 更新為最終版東京行程（兩國為基地、箱根日歸）：東京 30 公里圈內釘點 14→15、
    //      80 公里圈內 14→18（箱根湯寮、舊街道石畳、甘酒茶屋在第二圈，成川美術館在 80 公里外）：東京 48→49、73→77。
    //  10. 補授權圖後公開的故事 100321「東京去了不後悔的18個景點」在東京 30 公里圈內新增 18 個釘點，
    //      故事 100314「2026金點設計獎的六個獲獎空間」在東京 30 公里圈內新增 Nishiogi Comichi Terrace 1 個釘點、
    //      在台北 30 公里圈內新增台灣設計館 1 個釘點：東京 49→68、77→96；台北 49→50、79→80。
    //  11. 車站戳章集新增 2026-12-28 批臺灣站 鶯歌、后里、後壁、頭城：鶯歌（30 公里圈）與頭城（30–80 公里圈）兩枚戳章進台北實物清單；
    //      后里、後壁不在台北 80 公里內。實物依資料計算、地點數不變，只更新下方台北戳章清單。
    // 資料再變時，請照這個寫法更新數字並寫明原因。
    check('東京地點池', () => {
        assert.equal(C.poolStats(tokyo, 1).places, 68);
        assert.equal(C.poolStats(tokyo, 2).places, 96);
        // 實物筆數、戳章數、人孔蓋數與清單都依資料計算。
        const want1 = dataItems('tokyo', 1), want2 = dataItems('tokyo', 2);
        assert.equal(C.poolStats(tokyo, 1).items, want1.length);
        assert.equal(C.poolStats(tokyo, 2).items, want2.length);
        assert.equal(C.poolStats(tokyo, 2).stamps, want2.filter((it) => it.kind === 'stamp').length);
        assert.equal(C.poolStats(tokyo, 2).manholes, want2.filter((it) => it.kind === 'manhole').length);
        const items = tokyo.nodes.filter(C.isItem).map((n) => n.id).sort();
        assert.deepEqual(items, want2.map((it) => it.id).sort());
        // 清單原本的 4 筆仍在。
        ['stamp-ueno', 'stamp-tokyo', 'manhole-chiyoda', 'manhole-yokohama'].forEach((id) => assert(tokyo.byId[id], id));
    });
    check('台北地點池：排除 100289、100291 後的數字，實物筆數依資料計算', () => {
        assert.equal(C.poolStats(taipei, 1).places, 50);
        assert.equal(C.poolStats(taipei, 2).places, 80);
        // 實物筆數與清單依資料計算（不寫死台北實物筆數）。
        const want1 = dataItems('taipei', 1), want2 = dataItems('taipei', 2);
        assert.equal(C.poolStats(taipei, 1).items, want1.length);
        assert.equal(C.poolStats(taipei, 2).items, want2.length);
        assert.equal(C.poolStats(taipei, 2).manholes, want2.filter((it) => it.kind === 'manhole').length);
        assert.deepEqual(taipei.nodes.filter(C.isItem).map((n) => n.id).sort(), want2.map((it) => it.id).sort());
        assert(taipei.excludedCount > 0, 'excluded pins counted');
        assert(!taipei.nodes.some((n) => n.storyId === '100289' || n.storyId === '100291'));
        const noExclusion = C.buildWorld('taipei', Object.assign({}, DATA, { exclusions: { stories: [] } }));
        assert.equal(noExclusion.nodes.length - taipei.nodes.length, taipei.excludedCount);
        assert(noExclusion.nodes.some((n) => n.storyId === '100289'));
        assert.deepEqual(DATA.exclusions.stories.map((s) => s.story_id).sort(), ['100289', '100291']);
        // 新故事 100329 在台北 30 公里圈內 4 個點（解釋與清單原口徑差 4 的原因）。
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100329' && n.ring === 1).length, 4);
        // 新故事 100366 在台北 30 公里圈內 6 個點。
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100366' && n.ring === 1).length, 6);
        // 新故事 100399（新竹）在台北 30–80 公里圈內 7 個點（72 → 79 的原因）。
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100399' && n.ring === 2).length, 7);
        // 臺灣的車站戳章也進台北地點池：淡水在 30 公里圈內、內灣在 30–80 公里圈內。
        // 新增 2026-12-28 批臺灣站 鶯歌、后里、後壁、頭城：鶯歌在 30 公里圈內、頭城在 30–80 公里圈內；后里、後壁不在台北 80 公里內。
        assert.deepEqual(taipei.nodes.filter((n) => n.kind === 'stamp').map((n) => n.id + ':' + n.ring).sort(), ['stamp-neiwan:2', 'stamp-tamsui:1', 'stamp-toucheng:2', 'stamp-yingge:1']);
        // 新故事 100399 的 7 個新竹釘點都在台北 80 公里第二圈，不在 30 公里圈。
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100399' && n.ring === 1).length, 0);
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100399' && n.ring === 2).length, 7);
        assert.equal(taipei.nodes.filter((n) => n.storyId === '100398').length, 0);
    });
    check('只取 public 故事、同一國家、80 公里內', () => {
        const pub = new Set(DATA.staticData.stories.filter((s) => s.visibility === 'public').map((s) => String(s.story_id)));
        [tokyo, taipei].forEach((w) => {
            w.nodes.forEach((n) => {
                if (n.kind === 'place') assert(pub.has(n.storyId), n.id + ' public');
                assert(n.km <= 80 + 1e-9);
                assert.equal(C.countryOf(n.lat, n.lng, DATA.boundaries), w.country, n.id + ' country');
                assert.equal(n.ring, n.km <= 30 ? 1 : 2);
            });
        });
        assert(!tokyo.nodes.some((n) => n.kind === 'place' && C.countryOf(n.lat, n.lng, DATA.boundaries) !== 'JP'));
    });
    check('橫濱市人孔蓋用資料座標獨立標示（距最近文章釘點十幾公里）', () => {
        const m = tokyo.byId['manhole-yokohama'];
        const nearest = Math.min.apply(null, tokyo.nodes.filter((n) => n.kind === 'place').map((n) => C.distanceKm(m, n)));
        assert(nearest > 15 && nearest < 20, 'nearest pin ' + nearest.toFixed(1) + ' km');
        const row = DATA.manholes.towns.find((t) => t.slug === 'yokohama');
        assert.equal(m.lat, Number(row.coord.lat));
        assert.equal(m.lng, Number(row.coord.lng));
    });
    check('距離與區域常數', () => {
        assert.equal(C.RINGS_KM.join(','), '30,80');
        assert.deepEqual(C.REGIONS.tokyo.center, { lat: 35.685571, lng: 139.686749 });
        assert.deepEqual(C.REGIONS.taipei.center, { lat: 25.077725, lng: 121.5008 });
        // 東京到台北大圓距離約 2,100 公里（地球半徑 6371 公里）。
        const d = C.distanceKm(C.REGIONS.tokyo.center, C.REGIONS.taipei.center);
        assert(d > 2080 && d < 2130, String(d));
    });
}

/* ================= 2. 題目 ================= */
const SOURCE_WORDS = /OpenStreetMap|OSM|Nominatim|座標|〒|約估|官網|訂位/;
const TRUE_FALSE = /^(是|否|對|錯|正確|錯誤|不是|O|X|○|×)$/;
function questionChecks() {
    check('清掉來源備註句子', () => {
        assert.equal(C.cleanContent('這座寺很古老。座標取自 OpenStreetMap。值得一看'), '這座寺很古老。值得一看');
        assert.equal(C.cleanContent('官網可訂位；店內有十個座位'), '店內有十個座位');
        assert.equal(C.cleanContent(''), '');
    });
    check('只從文章文字與座標出題，不出是非題', () => {
        let total = 0;
        Object.values(WORLDS).forEach((w) => {
            w.nodes.forEach((n, i) => {
                C.questionIds(w, n.id, 2).forEach((qid) => {
                    const q = C.makeQuestion(w, qid, 2, 1000 + i, {});
                    total += 1;
                    assert(['guess', 'north-south', 'nearest'].includes(q.type), q.type);
                    const ids = q.options.map((o) => o.id);
                    assert.equal(new Set(ids).size, ids.length, 'unique options ' + qid);
                    assert(ids.includes(q.answer), 'answer among options ' + qid);
                    assert(q.options.length >= 2);
                    q.options.forEach((o) => assert(!TRUE_FALSE.test(o.label.trim()), 'no true/false option: ' + o.label));
                    if (q.type === 'guess') {
                        assert(n.kind === 'place' && n.guessable && !n.leak, qid);
                        assert(!SOURCE_WORDS.test(q.prompt), 'no source note in ' + qid);
                        assert(q.prompt.includes(n.text.slice(0, 10)), 'prompt uses article text ' + qid);
                        const short = n.name.split(/[（(／/ ]/)[0];
                        if (Array.from(short).length >= 2) assert(!q.prompt.includes(short), 'leaks name ' + qid);
                        q.options.forEach((o) => assert(w.byId[o.id] && w.byId[o.id].kind === 'place'));
                    } else if (q.type === 'north-south') {
                        assert.deepEqual(ids.sort(), ['north', 'south']);
                        const ref = w.byId[q.refId];
                        assert.equal(q.answer, n.lat > ref.lat ? 'north' : 'south');
                    } else {
                        const d = (id) => C.distanceKm(n, w.byId[id]);
                        q.options.forEach((o) => { if (o.id !== q.answer) assert(d(o.id) > d(q.answer)); });
                    }
                });
            });
        });
        assert(total > 300, 'question count ' + total);
    });
    check('洩題的文字不出猜地點題', () => {
        const leaky = tokyo.nodes.concat(taipei.nodes).filter((n) => n.hasText && n.leak);
        assert(leaky.length > 0, 'some leaky pins exist');
        leaky.forEach((n) => {
            const w = WORLDS[tokyo.byId[n.id] ? 'tokyo' : 'taipei'];
            assert(!C.questionIds(w, n.id, 2).some((q) => q.startsWith('guess:')), n.id);
        });
        assert.equal(C.leaksName('上野公園（東京）', '上野公園一帶很熱鬧，週末人很多'), true);
        assert.equal(C.leaksName('上野公園', '週末人很多，櫻花季更擠'), false);
    });
    check('卡片：11 張通用卡，規則不寫「七站」', () => {
        assert.equal(C.CARDS.length, 11);
        C.CARDS.forEach((c) => assert(!/七站|7 站/.test(c.rule + c.face + c.title), c.id));
    });
}

/* ================= 3. 同種子 ================= */
function seedChecks() {
    check('同種子：起點、委託、事件、題目完全相同；不同種子會不同', () => {
        ['tokyo', 'taipei'].forEach((rid) => {
            const w = WORLDS[rid];
            const a = C.newGame(w, 4242), b = C.newGame(w, 4242);
            assert.deepEqual(a, b);
            // 同一操作序列結果也相同。
            const play = (s) => {
                s = clearHere(s, w, C.emptyAlbum());
                const targets = s.quests[0].targets;
                targets.forEach((t) => { s = clearHere(forceArrive(s, w, t), w, C.emptyAlbum()); });
                return s;
            };
            assert.deepEqual(play(a), play(b));
            const starts = new Set();
            const eventSets = new Set();
            for (let seed = 1; seed <= 12; seed++) {
                const g = C.newGame(w, seed);
                starts.add(g.start);
                eventSets.add(JSON.stringify(g.events));
            }
            assert(starts.size > 3 && eventSets.size > 3, rid + ' seeds differ');
            assert.equal(Object.keys(a.events).length, 4, 'events in ring 1');
            Object.keys(a.events).forEach((id) => assert(['toll', 'supply'].includes(a.events[id])));
        });
    });
}

/* ================= 4. 旅費 ================= */
function fareChecks() {
    check('旅費公式：30＋4×直線公里，四捨五入', () => {
        assert.equal(C.FARE_BASE, 30);
        assert.equal(C.FARE_PER_KM, 4);
        assert.equal(C.START_MONEY, 400);
        assert.equal(C.fareForKm(0), 30);
        assert.equal(C.fareForKm(10), 70);
        assert.equal(C.fareForKm(2.4), 40);
        assert.equal(C.fareForKm(2.6), 40);
    });
    check('出發就扣旅費，不夠不能出發', () => {
        let s = toMap(clearHere(C.newGame(tokyo, 11), tokyo, C.emptyAlbum()));
        const d = C.destinations(s, tokyo).find((x) => x.affordable && !x.toll);
        const fare = C.fareTo(s, tokyo, d.id);
        assert.equal(d.fare, C.fareForKm(C.distanceKm(tokyo.byId[s.current], tokyo.byId[d.id])));
        assert.equal(fare.total, d.fare);
        const before = s.money;
        const moved = C.depart(s, tokyo, d.id);
        assert.equal(moved.money, before - d.fare);
        assert.equal(moved.phase, 'traveling');
        assert.equal(moved.stats.spent, d.fare);
        const poor = clone(s); poor.money = d.fare - 1;
        const r = C.canDepart(poor, tokyo, d.id);
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'money');
        assert.strictEqual(C.depart(poor, tokyo, d.id), poor, 'no departure when short');
        // 加價路段：旅費多 40。
        const tollId = Object.keys(s.events).find((id) => s.events[id] === 'toll');
        const f = C.fareTo(s, tokyo, tollId);
        assert.equal(f.toll, C.TOLL_FEE);
        assert.equal(f.total, f.base + 40);
    });
    check('答錯不扣、可再試；第一次答對才給 40；重複不給', () => {
        let s = C.beginQuiz(C.newGame(tokyo, 21));
        while (C.currentTask(s).role !== 'main') s = C.answer(s, tokyo, C.correctResponse(C.currentTask(s).question), C.emptyAlbum());
        const task = C.currentTask(s);
        const money = s.money;
        const wrong = C.answer(s, tokyo, C.wrongResponse(task.question), C.emptyAlbum());
        assert.equal(wrong.money, money, 'wrong answer costs nothing');
        assert.equal(wrong.phase, 'quiz');
        assert.equal(C.currentTask(wrong).question.id, task.question.id, 'retry same question id');
        const right = C.answer(wrong, tokyo, C.correctResponse(C.currentTask(wrong).question), C.emptyAlbum());
        const quiz = right.lastResult.rewards.filter((r) => r.kind === 'quiz');
        assert.deepEqual(quiz, [{ kind: 'quiz', amount: 40, id: task.rewardId }]);
        // 同一點反覆來，每個題目識別碼整局只給一次；題目都領過後再來就不給。
        let g = clearHere(C.newGame(tokyo, 21), tokyo, C.emptyAlbum());
        const here = g.current;
        const paid = {};
        for (let i = 0; i < 6; i++) {
            const other = C.destinations(toMap(g), tokyo)[0].id;
            g = clearHere(forceArrive(g, tokyo, other), tokyo, C.emptyAlbum());
            g = forceArrive(g, tokyo, here);
            const main = g.station.tasks.find((t) => t.role === 'main');
            const before = g.money;
            g = clearHere(g, tokyo, C.emptyAlbum());
            const got = g.lastResult.rewards.filter((r) => r.kind === 'quiz');
            got.forEach((r) => { paid[r.id] = (paid[r.id] || 0) + 1; });
            if (!main.rewardId) assert(!got.some((r) => r.id && r.id.endsWith(':' + here)), 'no reward when all done');
            assert(g.money >= before);
        }
        Object.keys(paid).forEach((id) => assert.equal(paid[id], 1, id + ' paid once'));
        assert.equal(C.openQuestionIds(g, tokyo, here).length, 0, 'all ids at this pin rewarded');
    });
    check('收集獎賞：收集冊還沒有才發 80；收集冊已有（跨局）不再發', () => {
        let album = C.emptyAlbum();
        let s = clearHere(C.newGame(tokyo, 31), tokyo, album);
        s = clearHere(forceArrive(s, tokyo, 'stamp-ueno'), tokyo, album);
        assert.deepEqual(s.lastResult.rewards.filter((r) => r.kind === 'collect'), [{ kind: 'collect', amount: 80, item: 'stamp-ueno' }]);
        assert(s.itemsFound.includes('stamp-ueno'));
        album = C.syncAlbum(album, s, tokyo, 1).album;
        assert(C.albumHas(album, 'stamp-ueno'));
        // 下一局：收集冊已有，不再發。
        let t = clearHere(C.newGame(tokyo, 32), tokyo, album);
        const before = t.money;
        t = forceArrive(t, tokyo, 'stamp-ueno');
        t = clearHere(t, tokyo, album);
        assert(!t.lastResult.rewards.some((r) => r.kind === 'collect'));
        assert(t.lastResult.rewards.some((r) => r.kind === 'collect-again'));
        const quizOnly = t.lastResult.rewards.filter((r) => r.kind !== 'collect-again').reduce((a, r) => a + r.amount, 0);
        assert.equal(t.money - before, quizOnly);
    });
    check('附近問答與救急問答：每站一次，額度等於最便宜未出行程', () => {
        let s = toMap(clearHere(C.newGame(tokyo, 41), tokyo, C.emptyAlbum()));
        s = clone(s); s.money = 0;
        assert.equal(C.isBroke(s, tokyo), true);
        // 附近還有第一次報酬：先用附近問答，救急不開。
        assert(C.nearbyOptions(s, tokyo).some((o) => o.open > 0));
        assert.equal(C.rescueStatus(s, tokyo).reason, 'nearby-open');
        const nb = C.nearbyOptions(s, tokyo).find((o) => o.open > 0);
        let q = C.startNearby(s, tokyo, nb.id);
        assert.equal(q.phase, 'quiz');
        const wrong = C.answer(q, tokyo, C.wrongResponse(C.currentTask(q).question), C.emptyAlbum());
        assert.equal(wrong.money, 0);
        q = C.answer(wrong, tokyo, C.correctResponse(C.currentTask(wrong).question), C.emptyAlbum());
        assert.equal(q.money, 40);
        assert.equal(q.phase, 'map');
        // 附近第一次報酬全部領完仍付不起：救急問答。
        const all = [];
        C.nearbyIds(s, tokyo).forEach((id) => C.questionIds(tokyo, id, s.unlocked).forEach((x) => all.push(x)));
        s.rewarded = Array.from(new Set(s.rewarded.concat(all)));
        const rs = C.rescueStatus(s, tokyo);
        assert.equal(rs.available, true);
        assert.equal(rs.amount, C.cheapestOpenFare(s, tokyo));
        let r = C.startRescue(s, tokyo);
        r = C.answer(r, tokyo, C.wrongResponse(C.currentTask(r).question), C.emptyAlbum());
        assert.equal(r.money, 0, 'wrong rescue answer costs nothing');
        r = C.answer(r, tokyo, C.correctResponse(C.currentTask(r).question), C.emptyAlbum());
        assert.equal(r.money, rs.amount);
        assert(C.canDepart(r, tokyo, C.destinations(r, tokyo).filter((d) => !d.cleared)[0].id).ok, 'can travel after rescue');
        // 同一站再次付不起：不能再用。
        const again = clone(r); again.money = 0;
        assert.equal(C.rescueStatus(again, tokyo).reason, 'used-here');
        assert.strictEqual(C.startRescue(again, tokyo), again);
        // 移動後才能再用。
        const dest = C.destinations(r, tokyo).filter((d) => !d.cleared)[0].id;
        let moved = toMap(clearHere(C.arrive(C.depart(r, tokyo, dest), tokyo), tokyo, C.emptyAlbum()));
        moved = clone(moved); moved.money = 0;
        const all2 = [];
        C.nearbyIds(moved, tokyo).forEach((id) => C.questionIds(tokyo, id, moved.unlocked).forEach((x) => all2.push(x)));
        moved.rewarded = Array.from(new Set(moved.rewarded.concat(all2)));
        assert.equal(C.rescueStatus(moved, tokyo).available, true);
    });
}

/* ================= 5. 解鎖與破關 ================= */
function playRegion(w, seed) {
    let album = C.emptyAlbum();
    let s = clearHere(C.newGame(w, seed), w, album);
    const unlockChecks = [];
    function visit(id) {
        if (s.cleared.includes(id)) return;
        const before = s.unlocked;
        s = clearHere(forceArrive(s, w, id), w, album);
        album = C.syncAlbum(album, s, w, 1).album;
        unlockChecks.push({ before, after: s.unlocked });
    }
    return { get s() { return s; }, get album() { return album; }, visit, unlockChecks };
}
function unlockChecksFn() {
    check('未達門檻不能進第二圈；達門檻解鎖 80 公里圈', () => {
        const p = playRegion(tokyo, 51);
        const ring2 = tokyo.nodes.filter((n) => n.ring === 2).map((n) => n.id);
        assert.equal(p.s.unlocked, 1);
        assert(!C.visibleIds(p.s, tokyo).some((id) => ring2.includes(id)), 'ring 2 hidden');
        const r2 = C.canDepart(toMap(p.s), tokyo, ring2[0]);
        assert.equal(r2.ok, false);
        assert.equal(r2.reason, 'hidden');
        // 只到第一圈的普通地點（不碰委託目標與實物）不會解鎖。
        const questTargets = new Set([].concat.apply([], p.s.quests.map((q) => q.targets)));
        tokyo.nodes.filter((n) => n.ring === 1 && n.kind === 'place' && !questTargets.has(n.id)).slice(0, 10).forEach((n) => p.visit(n.id));
        assert.equal(p.s.unlocked, 1, 'plain pins alone do not unlock');
        // 委託與實物都達一半（無條件進位）才解鎖。
        const prog = () => C.ringProgress(p.s, tokyo, 1);
        p.s.quests.filter((q) => q.ring === 1).forEach((q) => q.targets.forEach((t) => p.visit(t)));
        // 東京第一圈實物筆數依資料計算，需求是 min(實物數一半無條件進位, 6)。
        const items = tokyo.nodes.filter((n) => C.isItem(n) && n.ring === 1).map((n) => n.id);
        assert.equal(prog().itemsTotal, dataItems('tokyo', 1).length);
        const need = itemNeed(items.length);
        assert(need > 0, 'Tokyo ring 1 has items');
        assert.equal(p.s.unlocked, 1, 'quests alone do not unlock while items < need');
        items.slice(0, need - 1).forEach((id) => p.visit(id));
        assert.equal(p.s.unlocked, 1, (need - 1) + ' of ' + items.length + ' items is below need ' + need);
        assert.equal(C.canUnlockNext(p.s, tokyo), false);
        p.visit(items[need - 1]);
        assert.equal(p.s.unlocked, 2, need + ' of ' + items.length + ' items plus quests unlocks');
        assert(p.s.lastResult.rewards.some((r) => r.kind === 'unlock' && r.km === 80));
        assert(p.s.quests.some((q) => q.ring === 2), 'ring 2 quests assigned');
        assert(C.visibleIds(toMap(p.s), tokyo).some((id) => ring2.includes(id)), 'ring 2 visible after unlock');
    });
    check('解鎖實物需求：一半無條件進位，最多 6 筆', () => {
        assert.equal(C.UNLOCK_ITEM_CAP, 6);
        assert.equal(C.UNLOCK_ITEM_RATIO, 0.5);
        assert.equal(C.unlockItemNeed(0), 0);
        assert.equal(C.unlockItemNeed(8), 4);
        assert.equal(C.unlockItemNeed(12), 6);
        assert.equal(C.unlockItemNeed(20), 6);
        // 委託維持一半、不設上限。
        assert.equal(C.unlockQuestNeed(3), 2);
        assert.equal(C.unlockQuestNeed(20), 10);
        // 開局缺口依資料計算：30 公里內實物數 n 的 min(ceil(n×0.5), 6)。東京與台北同一寫法。
        [['tokyo', tokyo], ['taipei', taipei]].forEach(([rid, w]) => {
            const n = dataItems(rid, 1).length;
            const s0 = C.unlockShortfall(C.newGame(w, 1), w);
            assert.equal(s0.itemNeed, itemNeed(n), rid + ' itemNeed from data n=' + n);
            assert.equal(s0.itemsLeft, itemNeed(n), rid + ' itemsLeft from data n=' + n);
        });
        assert.equal(C.unlockShortfall(C.newGame(tokyo, 1), tokyo).nextKm, 80);
    });
    check('台北 30 公里內有實物時：收集冊有該筆，找齊第一圈實物與所需委託後能解鎖 80 公里圈', () => {
        const ids = dataItems('taipei', 1).map((it) => it.id);
        if (ids.length === 0) return; // 台北沒有實物時不適用
        const p = playRegion(taipei, 3);
        assert.equal(p.s.unlocked, 1);
        ids.forEach((id) => assert(taipei.byId[id] && C.isItem(taipei.byId[id]), 'taipei item ' + id));
        ids.forEach((id) => p.visit(id));
        ids.forEach((id) => assert(C.albumHas(p.album, id), 'Taipei album has ' + id));
        assert(p.album.items.filter((it) => it.region === 'taipei').length >= ids.length, 'album records Taipei items');
        // 找齊實物後再完成所需委託，解鎖第二圈。
        const q1 = p.s.quests.filter((q) => q.ring === 1);
        q1.slice(0, C.unlockQuestNeed(q1.length)).forEach((q) => q.targets.forEach((t) => p.visit(t)));
        assert.equal(p.s.unlocked, 2, 'Taipei unlocks after collecting all ring 1 items and needed quests');
    });
    check('解鎖實物需求套用上限 6、破關不套用：實物 20 筆時找到 6 筆即可解鎖，破關仍要全部', () => {
        // 把東京第一圈擴成 20 筆實物（複製既有實物節點），驗證上限與破關條件。
        const big = clone(tokyo);
        const ring1Items = big.nodes.filter((n) => C.isItem(n) && n.ring === 1);
        for (let i = 0; big.nodes.filter((n) => C.isItem(n) && n.ring === 1).length < 20; i += 1) {
            const extra = clone(ring1Items[i % ring1Items.length]);
            extra.id = extra.id + '-extra-' + i;
            big.nodes.push(extra);
        }
        big.byId = {};
        big.nodes.forEach((n) => { big.byId[n.id] = n; });
        const s = clone(C.newGame(big, 1));
        s.quests.filter((q) => q.ring === 1).forEach((q) => { q.done = true; });
        const items = big.nodes.filter((n) => C.isItem(n) && n.ring === 1).map((n) => n.id);
        assert.equal(items.length, 20);
        s.itemsFound = items.slice(0, 5);
        assert.equal(C.unlockShortfall(s, big).itemsLeft, 1);
        assert.equal(C.canUnlockNext(s, big), false);
        s.itemsFound = items.slice(0, 6);
        assert.equal(C.unlockShortfall(s, big).itemsLeft, 0);
        assert.equal(C.canUnlockNext(s, big), true);
        // 已解鎖第二圈、第二圈委託全完成，但實物只找到 6 筆：不能破關。
        s.unlocked = 2;
        s.quests.forEach((q) => { q.done = true; });
        if (!s.quests.some((q) => q.ring === 2)) s.quests.push({ ring: 2, targets: [], done: true });
        assert.equal(C.unlockShortfall(s, big), null);
        assert.equal(C.regionCleared(s, big), false, 'cap does not apply to clearing');
        s.itemsFound = big.nodes.filter(C.isItem).map((n) => n.id);
        assert.equal(C.regionCleared(s, big), true);
    });
    check('種子 1 到 200：東京、台北都能只靠所需委託與實物解鎖第二圈並破關', () => {
        ['tokyo', 'taipei'].forEach((rid) => {
            const w = WORLDS[rid];
            const ring1Items = w.nodes.filter((n) => C.isItem(n) && n.ring === 1).map((n) => n.id);
            for (let seed = 1; seed <= 200; seed += 1) {
                const p = playRegion(w, seed);
                const tag = rid + ' seed ' + seed;
                const q1 = p.s.quests.filter((q) => q.ring === 1);
                const need = C.unlockShortfall(p.s, w);
                assert.equal(need.itemNeed, C.unlockItemNeed(ring1Items.length), tag);
                // 只完成所需篇數的委託、只找所需件數的實物（全部答對，不靠亂數）。
                q1.slice(0, C.unlockQuestNeed(q1.length)).forEach((q) => q.targets.forEach((t) => p.visit(t)));
                ring1Items.slice(0, need.itemNeed).forEach((id) => p.visit(id));
                assert.equal(p.s.unlocked, 2, tag + ' unlocked');
                const q2 = p.s.quests.filter((q) => q.ring === 2);
                q2.slice(0, C.unlockQuestNeed(q2.length)).forEach((q) => q.targets.forEach((t) => p.visit(t)));
                w.nodes.filter(C.isItem).forEach((n) => p.visit(n.id));
                assert.equal(p.s.finished, true, tag + ' finished');
            }
        });
    });
    check('破關：第二圈委託達門檻且本區實物全找到；台北不論有沒有實物都能破關', () => {
        ['tokyo', 'taipei'].forEach((rid) => {
            const w = WORLDS[rid];
            const p = playRegion(w, 61);
            p.s.quests.filter((q) => q.ring === 1).forEach((q) => q.targets.forEach((t) => p.visit(t)));
            w.nodes.filter((n) => C.isItem(n) && n.ring === 1).forEach((n) => p.visit(n.id));
            assert.equal(p.s.unlocked, 2, rid + ' unlocked');
            assert.equal(p.s.finished, false);
            p.s.quests.filter((q) => q.ring === 2).forEach((q) => q.targets.forEach((t) => p.visit(t)));
            w.nodes.filter(C.isItem).forEach((n) => p.visit(n.id));
            assert.equal(p.s.finished, true, rid + ' finished');
            assert.equal(C.closeCleared(p.s).phase === 'finished' || p.s.phase === 'cleared', true);
            const sum = C.summary(p.s, w);
            assert.equal(sum.itemsFound, sum.itemsTotal);
            assert(p.album.aux.clears.some((c) => c.region === rid));
        });
        assert.equal(C.ringProgress(C.newGame(taipei, 1), taipei, 1).itemsTotal, dataItems('taipei', 1).length);
    });
}

/* ================= 6. 存檔與存檔隔離 ================= */
function saveChecks() {
    check('對局與收集冊可存回、可還原', () => {
        const st = recordingStorage();
        const p = playRegion(tokyo, 71);
        p.visit('stamp-tokyo');
        assert(C.saveGame(st.storage, p.s));
        assert(C.saveAlbum(st.storage, p.album));
        const g = C.loadGame(st.storage, tokyo);
        assert.equal(g.corrupt, null);
        const expected = clone(p.s); expected.dropped = [];
        assert.deepEqual(g.state, expected);
        assert.deepEqual(C.loadAlbum(st.storage, 5).album, p.album);
        assert.equal(C.peekGameRegion(st.storage), 'tokyo');
        // 存的是另一區：不是壞檔。
        const other = C.loadGame(st.storage, taipei);
        assert.equal(other.state, null);
        assert.equal(other.corrupt, null);
        assert.equal(other.otherRegion, 'tokyo');
    });
    check('壞檔不讓程式當掉：保留原文、重新開局', () => {
        ['{oops', '[]', 'null', '{"version":1,"region":"tokyo","phase":"map","money":"x"}', '{"version":99}'].forEach((bad) => {
            const st = recordingStorage({ 'listmap-exp-xinglu-open-v1': bad, 'listmap-exp-xinglu-open-album-v1': bad });
            const g = C.loadGame(st.storage, tokyo);
            assert.equal(g.state, null);
            assert(g.corrupt && g.corrupt.raw === bad, 'backup kept: ' + bad);
            const a = C.loadAlbum(st.storage, 9);
            assert.deepEqual(a.album.items, []);
            assert.equal(a.album.recovered.raw, bad);
            assert.equal(C.restore(bad, tokyo), null);
        });
        // 存檔裡的點已不存在：略過並記下。
        const s = clone(C.newGame(tokyo, 3));
        s.arrived.push('999999999');
        const r = C.restore(JSON.stringify(s), tokyo);
        assert.deepEqual(r.dropped, ['999999999']);
    });
    check('存檔隔離（核心）：只碰自己的兩個鍵，不讀不寫不列舉車站戳章遊戲與第 1 版的鍵', () => {
        const initial = {};
        FORBIDDEN_KEYS.concat([V1_KEY]).forEach((k, i) => { initial[k] = '{"keep":' + i + '}'; });
        const st = recordingStorage(initial);
        ['tokyo', 'taipei'].forEach((rid) => {
            const w = WORLDS[rid];
            let album = C.loadAlbum(st.storage, 1).album;
            const loaded = C.loadGame(st.storage, w);
            let s = loaded.state || C.newGame(w, 81);
            C.peekGameRegion(st.storage);
            for (let i = 0; i < 25; i++) {
                s = toMap(clearHere(s, w, album));
                album = C.syncAlbum(album, s, w, i).album;
                C.saveGame(st.storage, s);
                C.saveAlbum(st.storage, album);
                const d = C.destinations(s, w).filter((x) => !x.cleared && x.affordable)[0];
                if (!d) break;
                s = C.arrive(C.depart(s, w, d.id), w);
            }
            C.loadGame(st.storage, w);
            C.loadAlbum(st.storage, 2);
        });
        assert(st.log.length > 50, 'storage was used');
        st.log.forEach(([op, key]) => {
            assert(op === 'getItem' || op === 'setItem', 'only getItem/setItem, got ' + op + ' ' + key);
            assert(OWN_KEYS.includes(key), 'only own keys, got ' + key);
        });
        FORBIDDEN_KEYS.concat([V1_KEY]).forEach((k) => {
            assert.equal(st.data.get(k), initial[k], k + ' unchanged');
            assert(!st.log.some((e) => e[1] === k), k + ' never accessed');
        });
        // 核心的讀寫函式拒絕自己以外的鍵。
        const core = fs.readFileSync(path.join(dir, 'xinglu-open-core.js'), 'utf8');
        assert.equal((core.match(/if \(key !== GAME_KEY && key !== ALBUM_KEY\) throw new Error/g) || []).length, 2);
    });
    check('存檔隔離（原始碼）：不出現四個車站戳章遊戲鍵、第 1 版鍵，也不列舉或清空本機儲存', () => {
        const files = ['xinglu-open-core.js', 'xinglu-open.js', 'index.html', 'xinglu-open.css', 'exclusions.json'];
        files.forEach((f) => {
            const src = fs.readFileSync(path.join(dir, f), 'utf8');
            FORBIDDEN_KEYS.concat([V1_KEY]).forEach((k) => assert(!src.includes(k), f + ' mentions ' + k));
            assert(!/listmap-jr-stamps/.test(src), f + ' mentions station-stamp game keys');
            assert(!/localStorage\s*\.\s*(key|clear|length|removeItem)|Object\.(keys|entries|values)\s*\(\s*(window\.)?localStorage|for\s*\(\s*(var|let|const)?\s*\w+\s+in\s+(window\.)?localStorage|sessionStorage|indexedDB/.test(src), f + ' enumerates storage');
            assert(!/\.key\s*\(|\.clear\s*\(\)|removeItem/.test(src.replace(/clearTimeout|clearInterval/g, '')), f + ' uses key()/clear()/removeItem');
        });
        const ui = fs.readFileSync(path.join(dir, 'xinglu-open.js'), 'utf8');
        assert.equal((ui.match(/localStorage/g) || []).length, 1, 'UI touches localStorage in one place only');
    });
}

/* ================= 7. 收集冊翻頁、聲明 ================= */
function albumChecks() {
    check('收集冊一頁九格，超過九件翻頁', () => {
        assert.equal(C.ALBUM_PAGE_SIZE, 9);
        const list = (n) => Array.from({ length: n }, (_, i) => i);
        assert.deepEqual(C.albumPage(list(0), 0), { page: 0, pages: 1, size: 9, items: [] });
        assert.deepEqual(C.albumPage(list(9), 0).items, list(9));
        assert.equal(C.albumPage(list(9), 1).page, 0, 'clamped');
        const p0 = C.albumPage(list(11), 0), p1 = C.albumPage(list(11), 1);
        assert.equal(p0.pages, 2);
        assert.equal(p0.items.length, 9);
        assert.deepEqual(p1.items, [9, 10]);
        assert.equal(C.albumPage(list(11), 7).page, 1);
        assert.equal(C.albumPage(list(11), -3).page, 0);
        assert.equal(C.albumPage(list(27), 2).items.length, 9);
        assert.equal(C.albumPage(list(28), 0).pages, 4);
    });
    check('聲明用規格第 7.5 節原句', () => {
        const ui = fs.readFileSync(path.join(dir, 'xinglu-open.js'), 'utf8');
        [STAMP_NOTE, '人工智慧生成的原創圖樣，不是真實人孔蓋', '鄉鎮中心座標出自維基資料（Wikidata）。']
            .forEach((t) => assert(ui.includes(t), t));
        assert.equal(DATA.manholes.ai_disclaimer, '人工智慧生成的原創人孔蓋圖樣，非實地拍攝，不是任何真實人孔蓋的描摹，圖中沒有市徽、官方標誌或文字。');
        assert(!/也在背包客車站旅程蓋過/.test(ui));
    });
}

/* ================= 8. 倉庫規範與建置 ================= */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngSize(file) {
    const bytes = fs.readFileSync(file);
    assert(bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('latin1', 12, 16) === 'IHDR', file + ' is PNG');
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
const rel = (f) => path.relative(repo, f).split(path.sep).join('/');
function repoChecks() {
    check('美術圖尺寸與 2 倍圖（照美術說明）', () => {
        const sizes = {
            'markers/unexplored': [40, 48], 'markers/visited': [40, 48], 'markers/quest-active': [40, 48], 'markers/event': [40, 48],
            'frames/stamp-empty': [120, 120], 'frames/stamp-collected': [120, 120], 'frames/manhole-empty': [120, 120], 'frames/manhole-collected': [120, 120],
            'album/album-page': [360, 560], 'album/album-taipei-empty': [360, 560], 'album/tab-tokyo': [120, 42], 'album/tab-taipei': [120, 42],
            'album/tab-active': [120, 42], 'album/tab-inactive': [120, 42], 'badges/region-complete': [96, 96]
        };
        const ui = fs.readFileSync(path.join(dir, 'xinglu-open.js'), 'utf8');
        Object.keys(sizes).forEach((k) => {
            assert.deepEqual(pngSize(path.join(dir, 'assets', k + '.png')), sizes[k], k);
            assert.deepEqual(pngSize(path.join(dir, 'assets', k + '@2x.png')), sizes[k].map((x) => x * 2), k + '@2x');
            assert(ui.includes("'assets/" + k + ".png'"), k + ' is used');
        });
        const pngs = walkFiles(path.join(dir, 'assets'));
        assert.equal(pngs.length, Object.keys(sizes).length * 2, 'no extra asset files');
    });
    check('建置：EXP_FILES 列入所有要發布的檔案，package.json 的 test 含本測試', () => {
        const build = fs.readFileSync(path.join(repo, 'scripts', 'build-site.js'), 'utf8');
        const block = build.slice(build.indexOf('const EXP_FILES'), build.indexOf('];', build.indexOf('const EXP_FILES')));
        const listed = (block.match(/'exp\/xinglu-open\/[^']+'/g) || []).map((s) => s.slice(1, -1)).sort();
        const files = rels(walkFiles(dir)).sort();
        assert.deepEqual(listed, files, 'EXP_FILES lists exactly the files in exp/xinglu-open/');
        const pkg = readJson('package.json');
        assert(/&& node scripts\/test-xinglu-open\.js$/.test(pkg.scripts.test), 'npm test runs this test last');
        assert(fs.existsSync(path.join(site, 'exp', 'xinglu-open', 'index.html')), 'run npm run build:site first');
        files.forEach((f) => assert(fs.existsSync(path.join(site, f)), 'published ' + f));
        const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
        assert(html.includes('<script data-goatcounter="https://ioksengtan.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>'));
        assert(html.includes('href="xinglu-open.css"'));
        assert(html.includes('../../js/map-core.js'));
        assert(html.includes('leaflet@1.7.1'));
    });
    check('公開內容：沒有真實人名、私人信箱、本機路徑，也沒有原作資料', () => {
        // 比對字樣用拼接組成，避免本檔自己出現這些字。
        const banned = [
            new RegExp(['I', 'v', 'a', 'n'].join(''), 'i'),
            new RegExp(['y', 'u'].join('') + '[\\s\\-_.]*' + ['s', 'h', 'e', 'n', 'g'].join(''), 'i'),
            new RegExp('/' + 'work' + 'space'),
            new RegExp(['g', 'm', 'a', 'i', 'l'].join('') + '\\.com', 'i'),
            /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}/,
            new RegExp(['金', '庸'].join('') + '|' + ['群', '俠'].join(''))
        ];
        const files = walkFiles(dir).filter((f) => !f.endsWith('.png')).concat([__filename]);
        files.forEach((f) => {
            const src = fs.readFileSync(f, 'utf8');
            banned.forEach((re) => assert(!re.test(src), rel(f) + ' matches ' + re));
        });
        // 不動第 1 版目錄。
        const v1 = fs.readFileSync(path.join(repo, 'exp', 'xinglu', 'xinglu.js'), 'utf8');
        assert(!v1.includes('xinglu-open'), 'v1 untouched');
    });
}
function rels(files) { return files.map(rel); }

/* ================= 9. Chromium 手機寬度實際遊玩 ================= */
// 在頁面腳本執行前，把 window.localStorage 換成記錄每次存取的 Proxy，並預先放入車站戳章遊戲與第 1 版的鍵。
function storageSpy(arg) {
    const real = window.localStorage;
    const keep = arg.keep;
    Object.keys(keep).forEach((k) => { if (real.getItem(k) === null) real.setItem(k, keep[k]); });
    if (arg.preset) Object.keys(arg.preset).forEach((k) => { if (!window.sessionStorage.getItem('preset-done')) real.setItem(k, arg.preset[k]); });
    if (arg.preset) window.sessionStorage.setItem('preset-done', '1');
    const record = (op, key) => { try { window.__lsRecord(op, String(key)); } catch (e) { /* 測試記錄函式不存在時略過 */ } };
    const wrap = new Proxy(real, {
        get(t, p) {
            if (p === 'getItem' || p === 'removeItem') return (k) => { record(p, k); return t[p](k); };
            if (p === 'setItem') return (k, v) => { record(p, k); return t.setItem(k, v); };
            if (p === 'key' || p === 'clear') return (i) => { record(p, i); return t[p](i); };
            record('get', p);
            const v = Reflect.get(t, p, t);
            return typeof v === 'function' ? v.bind(t) : v;
        },
        set(t, p, v) { record('set', p); t.setItem(p, v); return true; },
        has(t, p) { record('has', p); return Reflect.has(t, p); },
        ownKeys(t) { record('ownKeys', ''); return Reflect.ownKeys(t); },
        getOwnPropertyDescriptor(t, p) { record('describe', p); return Reflect.getOwnPropertyDescriptor(t, p); },
        deleteProperty(t, p) { record('delete', p); return Reflect.deleteProperty(t, p); }
    });
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { return wrap; } });
    Object.defineProperty(window, '__realStorageForTest', { value: real });
}

async function browserChecks() {
    let chromium;
    try { ({ chromium } = require('playwright-core')); } catch (e) { console.log('skip browser checks: playwright-core missing'); return; }
    const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
    assert(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath);
    rels(walkFiles(dir)).forEach((f) => assert(fs.existsSync(path.join(site, f)), 'run npm run build:site first (missing _site/' + f + ')'));

    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
        '.geojson': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.webp': 'image/webp' };
    const server = http.createServer((req, res) => {
        let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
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
    const base = 'http://127.0.0.1:' + server.address().port + '/exp/xinglu-open/';
    const browser = await chromium.launch({ executablePath });
    // 瀏覽量統計腳本（GoatCounter）一律回空腳本；外部底圖圖磚一律擋掉，連不到也不影響測試。
    async function newContext(opts) {
        const ctx = await browser.newContext(Object.assign({ viewport, locale: 'zh-TW', hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, opts || {}));
        await ctx.route(/gc\.zgo\.at|goatcounter\.com/, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
        await ctx.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|tile\.thunderforest|arcgisonline/, (route) => route.abort());
        return ctx;
    }
    function watchErrors(page, allow) {
        const errors = [];
        page.on('pageerror', (e) => errors.push('pageerror: ' + e));
        page.on('console', (msg) => {
            if (msg.type() !== 'error') return;
            const url = (msg.location() && msg.location().url) || '';
            if (/Failed to load resource/.test(msg.text()) && (!url || /tile\.openstreetmap\.org/.test(url) || (allow && allow.test(url)))) return;
            errors.push('console: ' + msg.text() + ' ' + url);
        });
        return errors;
    }
    async function ready(page, url) {
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForSelector('html[data-xinglu-open-ready="1"]', { timeout: 30000 });
    }
    async function noSideScroll(page, label) {
        const w = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
        assert(w <= viewport.width, label + ': page is ' + w + 'px wide');
    }
    const api = (page, fn, arg) => page.evaluate(fn, arg);
    // 抵達後把這一站答完（逐題按正確答案）。
    async function clearStation(page) {
        await api(page, () => { const x = window.__xingluOpen; if (x.getState().phase === 'card') x.proceed(); while (x.getState().phase === 'quiz') x.answerCorrect(); });
    }

    const keep = {};
    FORBIDDEN_KEYS.concat([V1_KEY]).forEach((k, i) => { keep[k] = JSON.stringify({ untouched: true, n: i, note: '預先放入，不可被改動' }); });
    try {
        /* ---------- 主流程：東京與台北，存檔隔離 ---------- */
        const ctx = await newContext();
        const accesses = [];
        await ctx.exposeBinding('__lsRecord', (source, op, key) => { accesses.push([op, key]); });
        await ctx.addInitScript(storageSpy, { keep });
        const page = await ctx.newPage();
        const errors = watchErrors(page);
        await ready(page, base);
        // 1. 選區域：東京與台北都看得到。
        assert.equal(await page.locator('.xo-region[data-region]').count(), 2);
        const pickerText = await page.locator('#xo-panel').innerText();
        assert(/東京/.test(pickerText) && /台北/.test(pickerText));
        assert(/待確認/.test(pickerText));
        await noSideScroll(page, 'picker');
        await page.click('.xo-region[data-region="tokyo"]');
        assert.equal(await api(page, () => window.__xingluOpen.getState().region), 'tokyo');
        await api(page, () => window.__xingluOpen.newGame('tokyo', 7));
        const st0 = await api(page, () => window.__xingluOpen.getState());
        assert.equal(st0.phase, 'card');
        // 狀態列寫出解鎖下一圈還差幾件實物（依資料計算東京第一圈實物數，上限後的需求）。
        const tokyoRing1 = dataItems('tokyo', 1).length, tokyoAll = dataItems('tokyo', 2).length;
        assert((await page.locator('#xo-status').innerText()).includes('解鎖 80 公里圈：還差實物 ' + itemNeed(tokyoRing1) + ' 件'));
        // 390 寬狀態列不截斷：實物與委託的數字都完整看得到，沒有橫向捲動，也不蓋到地圖右側按鈕。
        {
            const bar = await api(page, () => {
                const s = document.getElementById('xo-status');
                const r = s.getBoundingClientRect();
                const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
                const tools = [document.querySelector('.xo-map-tools')].concat(Array.from(document.querySelectorAll('.xo-map-tools .xo-tool')));
                return {
                    text: s.innerText.replace(/\s+/g, ' '),
                    overlap: tools.filter((t) => t && hit(r, t.getBoundingClientRect())).map((t) => t.id || t.className),
                    clipped: Array.from(s.querySelectorAll('.xo-prog, .xo-nw')).filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent),
                    progCount: s.querySelectorAll('.xo-prog').length,
                    statusRight: r.right,
                    docW: document.documentElement.scrollWidth,
                    clientW: document.documentElement.clientWidth,
                };
            });
            // 狀態列只算已解鎖的 30 公里圈（川越、鎌倉戳章在 30–80 公里圈，解鎖前不計入）
            ['實物 0／' + tokyoRing1 + ' 件', '委託 0／3 篇', '還差實物 ' + itemNeed(tokyoRing1) + ' 件', '委託 2 篇'].forEach((t) => assert(bar.text.includes(t), 'status bar shows ' + t + ': ' + bar.text));
            assert.equal(bar.progCount, 2, 'progress and shortfall lines');
            assert.deepEqual(bar.clipped, [], 'status bar segments not clipped');
            assert.deepEqual(bar.overlap, [], 'status bar does not cover map tools');
            assert(bar.statusRight <= viewport.width, 'status bar within viewport');
            assert(bar.docW <= bar.clientW && bar.docW <= viewport.width, 'no side scroll: ' + bar.docW + '/' + bar.clientW);
            await noSideScroll(page, 'status bar');
        }
        assert.equal(st0.money, 400);
        const kind = await api(page, () => window.__xingluOpen.mapKind());
        // 2. 地圖：實物標記與文章釘點分開，圖示可以點到。
        await api(page, () => window.__xingluOpen.showRing(1));
        await page.waitForTimeout(300);
        if (kind === 'leaflet') {
            assert(await page.locator('.xo-mk-item').count() >= 1, 'item markers on map');
            assert(await page.locator('.xo-mk-pin').count() >= 3, 'place pins on map');
            assert(await page.locator('.xo-mk-item .is-empty').count() >= 1, 'uncollected item shown as empty frame');
            await page.evaluate(() => { document.getElementById('xo-toast').hidden = true; });
            const hidden = await page.evaluate(() => {
                const map = document.getElementById('xo-map').getBoundingClientRect();
                const blockers = Array.from(document.querySelectorAll('.xo-map-tools, .leaflet-control-zoom, .leaflet-control-attribution')).map((e) => e.getBoundingClientRect());
                const out = [];
                document.querySelectorAll('.xo-mk').forEach((m) => {
                    const r = m.firstElementChild.getBoundingClientRect();
                    const x = r.left + r.width / 2, y = r.top + r.height * (m.classList.contains('xo-mk-pin') ? 0.4 : 0.5);
                    if (x < map.left + 4 || x > map.right - 4 || y < map.top + 4 || y > map.bottom - 4) return;
                    if (blockers.some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) return;
                    const hit = document.elementFromPoint(x, y);
                    if (!hit || hit.closest('.xo-mk') !== m) out.push(m.className);
                });
                return out;
            });
            assert.deepEqual(hidden, [], 'every marker can be tapped');
        }
        // 4. 抽卡並點開大圖。
        await page.click('[data-act="zoom-card"]');
        assert.equal(await api(page, () => window.__xingluOpen.overlay()), 'xo-zoom');
        assert(await page.locator('#xo-zoom .xo-cf').isVisible());
        await noSideScroll(page, 'card zoom');
        await page.click('#xo-zoom .xo-close');
        assert.equal(await api(page, () => window.__xingluOpen.overlay()), null);
        // 5. 答題：猜地點題或方向題，不是是非題；答錯不扣。
        await page.click('[data-act="begin"]');
        const qtype = await page.getAttribute('.xo-quiz', 'data-qtype');
        assert(['guess', 'north-south', 'nearest'].includes(qtype), qtype);
        const labels = await page.locator('.xo-opt').allInnerTexts();
        labels.forEach((t) => assert(!TRUE_FALSE.test(t.replace(/^\d+\s*/, '').trim()), 'no true/false option ' + t));
        await api(page, () => window.__xingluOpen.answerWrong());
        assert.equal(await api(page, () => window.__xingluOpen.getState().money), 400, 'wrong answer costs nothing');
        await noSideScroll(page, 'quiz');
        while (await api(page, () => window.__xingluOpen.getState().phase) === 'quiz') {
            const ans = await api(page, () => { const s = window.__xingluOpen.getState(); return s.station.tasks[s.station.taskIndex].question.answer; });
            await page.click('.xo-opt[data-opt="' + ans + '"]');
        }
        assert.equal(await api(page, () => window.__xingluOpen.getState().phase), 'cleared');
        await page.click('[data-act="close"]');
        if (kind === 'leaflet') {
            // 點地圖上的圖示（內層）就能選目的地。
            await api(page, () => window.__xingluOpen.overview());
            await page.waitForTimeout(300);
            await page.evaluate(() => { document.getElementById('xo-toast').hidden = true; });
            await page.locator('.xo-mk:not(.is-here) .xo-mk-in').first().click();
            assert((await page.locator('#xo-panel h2').innerText()).startsWith('前往「'), 'tap marker selects destination');
            await page.click('[data-act="unselect"]');
        }
        // 3. 點目的地先看旅費，出發就扣。
        const dest = await api(page, () => window.__xingluOpen.destinations().filter((d) => !d.cleared && d.affordable && !/^(stamp|manhole)-/.test(d.id))[0]);
        await page.click('.xo-stop[data-node="' + dest.id + '"]');
        const preview = await page.locator('#xo-panel').innerText();
        assert(preview.includes('旅費 30＋4×'), 'fare preview formula');
        assert(preview.includes('共 ' + dest.fare), 'fare total');
        await noSideScroll(page, 'fare preview');
        const moneyBefore = await api(page, () => window.__xingluOpen.getState().money);
        await page.click('[data-act="depart"]');
        assert.equal(await api(page, () => window.__xingluOpen.getState().money), moneyBefore - dest.fare);
        if (await api(page, () => window.__xingluOpen.getState().phase) === 'traveling') await page.click('[data-act="skip-walk"]');
        assert.equal(await api(page, () => window.__xingluOpen.getState().current), dest.id);
        await clearStation(page);
        // 7. 第一次收集實物：收集冊、聲明與地圖標示。
        await api(page, () => window.__xingluOpen.travelTo('stamp-ueno', { force: true }));
        await clearStation(page);
        const got = await api(page, () => window.__xingluOpen.getState().lastResult.rewards);
        assert(got.some((r) => r.kind === 'collect' && r.amount === 80 && r.item === 'stamp-ueno'));
        assert(await page.locator('.xo-collect-line').isVisible());
        await page.click('[data-act="album"]');
        assert.equal(await api(page, () => window.__xingluOpen.overlay()), 'xo-album');
        assert.equal(await page.locator('#xo-album [data-item="stamp-ueno"]').count(), 1);
        // 東京實物筆數依資料計算、一頁九格：第一頁是上野戳章 1 格＋其他空框，超過九筆另有下一頁。
        const tokyoPages = Math.ceil(tokyoAll / C.ALBUM_PAGE_SIZE);
        assert.equal(await page.locator('#xo-album [data-empty]').count(), Math.min(tokyoAll, C.ALBUM_PAGE_SIZE) - 1, 'other Tokyo items on page 1 are empty frames');
        if (tokyoPages > 1) assert.equal(await page.getAttribute('#xo-album .xo-pager', 'data-pages'), String(tokyoPages), 'Tokyo album pages for ' + tokyoAll + ' items');
        else assert.equal(await page.locator('#xo-album .xo-pager').count(), 0, 'no pager when Tokyo items fit one page');
        assert.equal(await page.locator('#xo-album [data-empty] img[src*="/images/"], #xo-album .xo-legend img[src*="/images/"]').count(), 0, 'uncollected items show no picture');
        const albumText = await page.locator('#xo-album').innerText();
        assert(albumText.includes(STAMP_NOTE));
        assert(albumText.includes('人工智慧生成的原創圖樣，不是真實人孔蓋'));
        assert.equal(await page.locator('#xo-album a[href="../../station-stamps.html"][target="_blank"]').count(), 1);
        await noSideScroll(page, 'album');
        await page.click('#xo-album [data-item="stamp-ueno"]');
        assert.equal(await api(page, () => window.__xingluOpen.overlay()), 'xo-item');
        const itemText = await page.locator('#xo-item').innerText();
        assert(itemText.includes(STAMP_NOTE), 'item view disclaimer');
        await page.click('#xo-item .xo-close');
        assert.equal(await api(page, () => window.__xingluOpen.overlay()), 'xo-album', 'back to album');
        await page.click('#xo-album .xo-close');
        await api(page, () => window.__xingluOpen.proceed());
        if (kind === 'leaflet') {
            await api(page, () => window.__xingluOpen.overview());
            assert(await page.locator('.xo-mk-item .is-collected').count() >= 1, 'collected item shown solid on map');
        }
        // 人孔蓋大圖也有聲明。
        await api(page, () => window.__xingluOpen.travelTo('manhole-chiyoda', { force: true }));
        await clearStation(page);
        await api(page, () => window.__xingluOpen.openItem('manhole-chiyoda'));
        const mhText = await page.locator('#xo-item').innerText();
        assert(mhText.includes('人工智慧生成的原創圖樣，不是真實人孔蓋') && mhText.includes(DATA.manholes.ai_disclaimer) && mhText.includes('鄉鎮中心座標出自維基資料（Wikidata）。'));
        await api(page, () => window.__xingluOpen.closeOverlay());
        await api(page, () => window.__xingluOpen.proceed());

        // 存檔還原：重新整理後同一局；6. 旅費不夠時的「在這裡做任務」（debug=1 才能改旅費）。
        const before = await api(page, () => window.__xingluOpen.getState());
        await ready(page, base + '?debug=1');
        const after = await api(page, () => window.__xingluOpen.getState());
        assert.equal(after.current, before.current);
        assert.equal(after.money, before.money);
        assert.deepEqual(after.itemsFound, before.itemsFound);
        assert(await api(page, () => window.__xingluOpen.getAlbum().items.length) === 2, 'album restored');
        assert(await api(page, () => window.__xingluOpen.setMoney(0)));
        assert(await page.locator('.xo-tasks.is-broke').isVisible());
        const brokeText = await page.locator('#xo-panel').innerText();
        assert(brokeText.includes('在這裡做任務') && brokeText.includes('不會結束'));
        await noSideScroll(page, 'broke');
        await page.locator('.xo-tasks [data-nearby]:not([disabled])').first().click();
        assert.equal(await api(page, () => window.__xingluOpen.getState().station.mode), 'nearby');
        await api(page, () => window.__xingluOpen.answerCorrect());
        assert.equal(await api(page, () => window.__xingluOpen.getState().money), 40);

        // 9. 解鎖 80 公里圈；10. 破關結算。
        await api(page, () => {
            const x = window.__xingluOpen;
            const clear = () => { if (x.getState().phase === 'card') x.proceed(); while (x.getState().phase === 'quiz') x.answerCorrect(); };
            const visit = (id) => { if (x.getState().cleared.indexOf(id) >= 0) return; x.travelTo(id, { force: true }); clear(); };
            x.getState().quests.filter((q) => q.ring === 1).forEach((q) => q.targets.forEach(visit));
            x.getWorld().nodes.filter((n) => n.kind !== 'place' && n.ring === 1).forEach((n) => visit(n.id));
        });
        assert.equal(await api(page, () => window.__xingluOpen.getState().unlocked), 2);
        assert(!(await page.locator('#xo-status').innerText()).includes('還差'), 'no shortfall text after unlock');
        await api(page, () => { window.__xingluOpen.proceed(); window.__xingluOpen.showRing(2); });
        await noSideScroll(page, 'unlocked');
        await api(page, () => {
            const x = window.__xingluOpen;
            const clear = () => { if (x.getState().phase === 'card') x.proceed(); while (x.getState().phase === 'quiz') x.answerCorrect(); };
            const visit = (id) => { if (x.getState().finished || x.getState().cleared.indexOf(id) >= 0) return; x.travelTo(id, { force: true }); clear(); };
            x.getState().quests.filter((q) => q.ring === 2).forEach((q) => q.targets.forEach(visit));
            x.getWorld().nodes.filter((n) => n.kind !== 'place').forEach((n) => visit(n.id));
        });
        assert.equal(await api(page, () => window.__xingluOpen.getState().finished), true);
        const fin = await api(page, () => { const s = window.__xingluOpen.getState(); return { phase: s.phase, r: s.lastResult }; });
        assert.equal(fin.phase, 'cleared', JSON.stringify(fin));
        await page.click('[data-act="close"]');
        assert(await page.locator('#xo-result').isVisible(), JSON.stringify(fin));
        assert((await page.locator('#xo-result').innerText()).includes('破關'));
        await noSideScroll(page, 'finished');

        // 8. 台北：地圖與收集冊。實物筆數依資料計算：沒有實物時是空收集冊（有說明，不是壞掉）；
        //    有實物時收集冊列出該區每一筆（未收集是空框）。兩者都不誤用東京的實物。
        await api(page, () => window.__xingluOpen.newGame('taipei', 3));
        assert.equal(await api(page, () => window.__xingluOpen.getState().region), 'taipei');
        const tpeRing1 = dataItems('taipei', 1), tpeAll = dataItems('taipei', 2);
        const tpeStatus = await page.locator('#xo-status').innerText();
        // 開局在第一圈（30 公里），狀態列顯示已解鎖範圍內的實物數（tpeRing1）；收集冊則列出整區實物（tpeAll）。
        if (tpeRing1.length === 0) {
            assert(tpeStatus.includes('實物 0 筆'));
            assert(!tpeStatus.includes('還差實物'), 'taipei has no item shortfall');
        } else {
            assert(tpeStatus.includes('實物 0／' + tpeRing1.length + ' 件'), 'taipei status items: ' + tpeStatus);
            if (itemNeed(tpeRing1.length) > 0) assert(tpeStatus.includes('還差實物 ' + itemNeed(tpeRing1.length) + ' 件'), 'taipei shortfall from data: ' + tpeStatus);
        }
        await page.click('#xo-btn-album');
        assert.equal(await page.getAttribute('#xo-album .xo-page', 'data-album'), 'taipei-items');
        if (tpeAll.length === 0) {
            const note = await page.locator('#xo-empty-note').innerText();
            assert(note.includes('不是讀取失敗') && note.includes('不會自己編造'));
            assert.equal(await page.locator('#xo-album .xo-slot').count(), 9);
            assert.equal(await page.locator('#xo-album [data-item], #xo-album [data-empty]').count(), 0);
        } else {
            assert.equal(await page.locator('#xo-album #xo-empty-note').count(), 0, 'Taipei album with items is not the empty note');
            for (const it of tpeAll) {
                assert.equal(await page.locator('#xo-album [data-empty="' + it.id + '"], #xo-album [data-item="' + it.id + '"]').count(), 1, 'Taipei album lists ' + it.id);
            }
            assert.equal(await page.locator('#xo-album [data-item], #xo-album [data-empty]').count(), Math.min(tpeAll.length, C.ALBUM_PAGE_SIZE), 'Taipei album lists only its own items');
        }
        const tpeAlbum = await page.locator('#xo-album-body').innerText();
        ['上野', '千代田', '橫濱', '原宿'].forEach((w) => assert(!tpeAlbum.includes(w), 'no Tokyo item in Taipei album: ' + w));
        if (tpeAll.length <= C.ALBUM_PAGE_SIZE) assert.equal(await page.locator('#xo-album .xo-pager').count(), 0, 'no pager when items fit one page');
        await noSideScroll(page, 'taipei album');
        await page.click('#xo-album .xo-close');

        assert.deepEqual(errors, [], 'no console errors');
        // 存檔隔離（頁面）：只碰自己的兩個鍵，預先放入的值完全沒變。
        assert(accesses.some(([op, k]) => op === 'setItem' && k === OWN_KEYS[0]), 'game key written through the spy');
        assert(accesses.some(([op, k]) => op === 'setItem' && k === OWN_KEYS[1]), 'album key written through the spy');
        accesses.forEach(([op, k]) => {
            assert(op === 'getItem' || op === 'setItem', 'page used ' + op + ' ' + k);
            assert(OWN_KEYS.includes(k), 'page touched ' + k);
        });
        const values = await page.evaluate((ks) => ks.map((k) => window.__realStorageForTest.getItem(k)), Object.keys(keep));
        assert.deepEqual(values, Object.values(keep), 'pre-filled keys unchanged');
        await ctx.close();
        passed += 1;

        /* ---------- 台北收集冊超過九件時翻頁（以測試用假資料模擬） ---------- */
        const pctx = await newContext();
        await pctx.route(/\/data\/manhole-covers\.json$/, async (route) => {
            const body = JSON.parse(JSON.stringify(DATA.manholes));
            for (let i = 0; i < 11; i++) {
                body.towns.push({ slug: 'test-town-' + (i + 1), name_zh: '測試鄉' + (i + 1), coord: { lat: 25.03 + i * 0.006, lng: 121.52 + (i % 3) * 0.01 },
                    image: { thumb: 'images/manhole-covers/test/test-thumb.webp', large: 'images/manhole-covers/test/test.webp' }, alt: '測試用' });
            }
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        });
        const pp = await pctx.newPage();
        const perrors = watchErrors(pp);
        await ready(pp, base + '?region=taipei&seed=5');
        // 11 筆測試用人孔蓋，加上資料裡原本就在台北 80 公里內的實物。
        const pFake = 11, pTotal = pFake + dataItems('taipei', 2).length, pSize = C.ALBUM_PAGE_SIZE;
        const pPages = Math.ceil(pTotal / pSize);
        assert.equal(await api(pp, () => window.__xingluOpen.stats('taipei', 2).items), pTotal);
        await api(pp, () => window.__xingluOpen.openAlbum('taipei', 'items'));
        assert.equal(await pp.locator('#xo-album .xo-slot').count(), 9);
        assert.equal(await pp.locator('#xo-album .xo-slot[data-empty]').count(), 9);
        assert.equal(await pp.getAttribute('#xo-album .xo-pager', 'data-pages'), String(pPages));
        assert((await pp.locator('#xo-album .xo-pager').innerText()).includes('第 1／' + pPages + ' 頁'));
        assert(await pp.locator('#xo-album [data-album-page="prev"]').isDisabled());
        assert.equal(await pp.locator('#xo-empty-note').count(), 0, 'no empty note when items exist');
        await noSideScroll(pp, 'taipei album page 1');
        for (let k = 1; k < pPages; k += 1) await pp.click('#xo-album [data-album-page="next"]');
        assert.equal(await api(pp, () => window.__xingluOpen.albumPage()), pPages - 1);
        const pLast = pTotal - pSize * (pPages - 1);
        assert.equal(await pp.locator('#xo-album .xo-slot[data-empty]').count(), pLast);
        assert.equal(await pp.locator('#xo-album .xo-slot.is-blank').count(), pSize - pLast);
        assert((await pp.locator('#xo-album .xo-pager').innerText()).includes('第 ' + pPages + '／' + pPages + ' 頁'));
        assert(await pp.locator('#xo-album [data-album-page="next"]').isDisabled());
        await pp.click('#xo-album [data-album-page="prev"]');
        assert.equal(await pp.locator('#xo-album .xo-slot[data-empty]').count(), 9);
        // 換到東京再回台北，回到第 1 頁。
        await pp.click('#xo-album [data-album-region="tokyo"]');
        await pp.click('#xo-album [data-album-region="taipei"]');
        assert.equal(await api(pp, () => window.__xingluOpen.albumPage()), 0);
        assert.deepEqual(perrors, []);
        await pctx.close();
        passed += 1;

        /* ---------- 壞檔：頁面不當機，備份後重新開局 ---------- */
        const cctx = await newContext();
        const caccess = [];
        await cctx.exposeBinding('__lsRecord', (source, op, key) => { caccess.push([op, key]); });
        await cctx.addInitScript(storageSpy, { keep, preset: { 'listmap-exp-xinglu-open-v1': '{"version":1,"region":"tokyo",broken', 'listmap-exp-xinglu-open-album-v1': 'not json' } });
        const cp = await cctx.newPage();
        const cerrors = watchErrors(cp);
        await ready(cp, base);
        assert(await cp.locator('.xo-feedback.is-bad').isVisible(), 'corrupt save message');
        await cp.click('.xo-region[data-region="tokyo"]');
        const cs = await api(cp, () => window.__xingluOpen.getState());
        assert.equal(cs.phase, 'card');
        assert(cs.recovered && cs.recovered.raw.includes('broken'), 'backup kept in new save');
        assert(await api(cp, () => window.__xingluOpen.getAlbum().recovered.raw === 'not json'));
        assert.deepEqual(cerrors, []);
        caccess.forEach(([op, k]) => assert((op === 'getItem' || op === 'setItem') && OWN_KEYS.includes(k), op + ' ' + k));
        await cctx.close();
        passed += 1;

        /* ---------- 美術圖載入失敗：退回程式繪圖 ---------- */
        const actx = await newContext();
        await actx.route(/\/exp\/xinglu(-open)?\/assets\/.*\.png$/, (route) => route.abort());
        const ap = await actx.newPage();
        const aerrors = watchErrors(ap, /\/exp\/xinglu(-open)?\/assets\//);
        await ready(ap, base + '?region=tokyo&seed=9');
        await ap.waitForTimeout(400);
        assert((await api(ap, () => window.__xingluOpen.brokenArt())).length > 0, 'art failures noticed');
        await api(ap, () => window.__xingluOpen.openAlbum('taipei', 'items'));
        await ap.waitForTimeout(200);
        assert(await ap.locator('#xo-album .xo-tpe-art.is-drawn').isVisible(), 'drawn Taipei album');
        assert.equal(await ap.locator('#xo-album .xo-slot').count(), 9);
        await noSideScroll(ap, 'no art');
        assert.deepEqual(aerrors, []);
        await actx.close();
        passed += 1;

        /* ---------- Leaflet 載不到：簡易地點圖，仍可玩 ---------- */
        const octx = await newContext();
        await octx.route(/unpkg\.com/, (route) => route.abort());
        const op = await octx.newPage();
        const oerrors = [];
        op.on('pageerror', (e) => oerrors.push(String(e)));
        await ready(op, base + '?region=taipei&seed=2');
        assert.equal(await api(op, () => window.__xingluOpen.mapKind()), 'fallback');
        await clearStation(op);
        await api(op, () => window.__xingluOpen.proceed());
        const od = await api(op, () => window.__xingluOpen.destinations().filter((d) => d.affordable && !d.cleared)[0].id);
        await op.click('.xo-stop[data-node="' + od + '"]');
        await op.click('[data-act="depart"]');
        if (await api(op, () => window.__xingluOpen.getState().phase) === 'traveling') await op.click('[data-act="skip-walk"]');
        assert.equal(await api(op, () => window.__xingluOpen.getState().current), od);
        await noSideScroll(op, 'fallback map');
        assert.deepEqual(oerrors, []);
        await octx.close();
        passed += 1;
    } finally {
        await browser.close();
        server.close();
    }
}

async function main() {
    poolChecks();
    questionChecks();
    seedChecks();
    fareChecks();
    unlockChecksFn();
    saveChecks();
    albumChecks();
    repoChecks();
    await browserChecks();
    console.log('xinglu-open ok: ' + passed + ' checks passed');
}

main().catch((error) => { console.error(error); process.exit(1); });
