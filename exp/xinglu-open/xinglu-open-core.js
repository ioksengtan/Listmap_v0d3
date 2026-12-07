/*
 * 行旅闖關開放世界版：核心規則（不碰 DOM 的純函式）。
 * 瀏覽器載入後掛在 window.XingluOpenCore；node 以 require 載入。
 *
 * 與第 1 版（exp/xinglu/xinglu-core.js）的關係：種子亂數、洗牌、卡片牌堆與效果、提示、答題流程、
 * 存檔還原的概念沿用，但全部在本檔重寫；不再有寫死的 7 站、手寫題庫與鄰接表尋路。
 * 地點池每次由 data/static.json 等公開資料即時算出，不另存資料檔。
 *
 * 所有會改變狀態的函式都回傳新的狀態物件，不改動傳入的狀態。
 * 亂數用可重現的種子產生器，狀態內只存一個整數 rng，所以同一種子同一操作序列結果相同。
 */
(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.XingluOpenCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /* ---------- 本機儲存：只用這兩個鍵 ---------- */
    var GAME_KEY = 'listmap-exp-xinglu-open-v1';
    var ALBUM_KEY = 'listmap-exp-xinglu-open-album-v1';
    var STATE_VERSION = 1;
    var ALBUM_VERSION = 1;

    /* ---------- 區域：中心點與半徑（待地圖行程 PM 確認） ---------- */
    // 中心點取自 exp/areas.json（jp-tokyo、tw-taipei）現值；半徑取自 scripts/area-energy.js 的
    // FLOWER_TYPES（weekend 30 公里、week 80 公里）。兩者都「待確認」，確認後只改這裡。
    var REGIONS = {
        tokyo: { id: 'tokyo', areaId: 'jp-tokyo', name: '東京', country: 'JP', center: { lat: 35.685571, lng: 139.686749 } },
        taipei: { id: 'taipei', areaId: 'tw-taipei', name: '台北', country: 'TW', center: { lat: 25.077725, lng: 121.5008 } }
    };
    var RINGS_KM = [30, 80];
    var EARTH_RADIUS_KM = 6371;

    /* ---------- 旅費（原型起點，之後用模擬調） ---------- */
    var FARE_BASE = 30;          // 基本費
    var FARE_PER_KM = 4;         // 每公里
    var START_MONEY = 400;       // 起始旅費
    var QUIZ_REWARD = 40;        // 本局第一次答對某題
    var COLLECT_REWARD = 80;     // 第一次收集到尚未入冊的實物（跨局只發一次）
    var QUEST_REWARD = 80;       // 本局第一次完成一篇委託
    var TOLL_FEE = 40;           // 地圖事件「加價路段」：到這一點的旅費多加
    // 解鎖第二圈的門檻（第一圈）：本圈委託完成比例與實物收集比例都要達到（無條件進位）。
    // 取 0.5：以種子 1 到 200、答對率 75% 的模擬，東京約第 17 站、台北約第 12 站解鎖，
    // 兩區都全數解鎖且沒有卡關；提高到 0.67／0.75 要多走約一倍（東京約 33 站），對手機短局太長，
    // 降到 0.34／0.25 結果與 0.5 相同（委託只有 3 篇，進位後都是 2 篇）。
    var UNLOCK_QUEST_RATIO = 0.5;
    var UNLOCK_ITEM_RATIO = 0.5;
    // 解鎖第二圈的實物需求上限：東京第一圈實物增加後，一半會越來越多，最多只要求這麼多筆。
    // 只用在解鎖下一圈；破關仍要本區所有實物都找到，不套用這個上限。
    var UNLOCK_ITEM_CAP = 6;

    /* ---------- 迷霧與附近 ---------- */
    var FOG_KM = 3;              // 目前位置附近這麼遠的點都顯示
    var MIN_SHOW = 5;            // 另外至少顯示最近的幾個未完成地點
    var ITEM_SIGHT_KM = 10;      // 實物標記：這麼遠以內顯示，另外最近一個未收集的永遠顯示
    var NEARBY_COUNT = 4;        // 「附近問答」可選：所在的點＋最近幾個已顯示、未完成的點

    /* ---------- 委託與事件 ---------- */
    var QUESTS_PER_RING = 3;     // 每圈由種子挑幾篇文章當委託
    var QUEST_TARGETS = 3;       // 每篇委託要到過並答對的點數上限（種子挑）
    var QUEST_MIN_TEXT_PINS = 3; // 可當委託：同篇有文字的點 3 個以上
    var TOLLS_PER_RING = 2;
    var SUPPLIES_PER_RING = 2;

    /* ---------- 文字清理（規格第 2.1 節、附錄 A） ---------- */
    var MIN_TEXT = 20;
    var GUESS_TEXT_MAX = 120;
    var SOURCE_NOTE = /OpenStreetMap|OSM|Nominatim|Mapion|座標|node\s*\d|way\s*\d|relation\s*\d|〒|約估|備援|電話帳|官網|訂位/;

    /* ---------- 題型 ---------- */
    var QUIZ_TYPE_NAMES = {
        'guess': '猜是哪個地點',
        'north-south': '南北方向',
        'nearest': '最近的地點'
    };
    var BASE_HINTS = 1;
    var BASE_OPTIONS = 4;

    /* ---------- 卡片：沿用第 1 版與「七站」無關的 11 張，規則文字改寫 ---------- */
    var CARDS = [
        { id: 'challenge-no-hint', type: 'challenge', title: '不靠提示', face: '這裡不按提示就答完',
          rule: '這一站從頭到尾都不按「提示」就答完，挑戰成功。', test: 'no-hint', rewards: ['retry'] },
        { id: 'challenge-no-mistake', type: 'challenge', title: '一次就對', face: '這裡每一題都第一次就答對',
          rule: '這一站每一題都第一次就答對，挑戰成功。', test: 'no-mistake', rewards: ['hint-plus'] },
        { id: 'challenge-north-south', type: 'challenge', title: '南北方向', face: '先答：這裡在上一站的北邊或南邊',
          rule: '先答一題：這一站在你上一個去過的地點的北邊還是南邊？只有一次機會。',
          test: 'question', question: 'north-south', rewards: ['retry'] },
        { id: 'challenge-nearest', type: 'challenge', title: '最近的地點', face: '先答：哪一點離這裡直線最近',
          rule: '先答一題：選項中哪一個地點離這一站直線距離最近？只有一次機會。',
          test: 'question', question: 'nearest', rewards: ['hint-plus'] },
        { id: 'challenge-perfect', type: 'challenge', title: '完美一站', face: '不按提示，每題都第一次答對',
          rule: '這一站不按提示，而且每一題都第一次就答對，挑戰成功。', test: 'perfect', rewards: ['hint-plus', 'retry'] },
        { id: 'penalty-no-hint', type: 'penalty', title: '收起提示', face: '這一站不能使用提示',
          rule: '這一站不能使用提示。', effects: [{ kind: 'no-hint', scope: 'station', offset: 0 }] },
        { id: 'penalty-extra-question', type: 'penalty', title: '加考一題', face: '這一站先多答一題',
          rule: '這一站要先多答一題，才開始這一站的題目。', effects: [{ kind: 'extra-question', scope: 'station', offset: 0 }] },
        { id: 'penalty-hide-names', type: 'penalty', title: '路牌被遮住', face: '選下一站時看不到地名',
          rule: '答完這一站、選下一個目的地時，地圖與清單都不顯示地名（旅費照常顯示）。',
          effects: [{ kind: 'hide-names', scope: 'journey', offset: 1 }] },
        { id: 'penalty-more-options', type: 'penalty', title: '選項變多', face: '「猜是哪個地點」多兩個選項',
          rule: '這一站的「猜是哪個地點」題多出兩個選項。', effects: [{ kind: 'more-options', scope: 'station', offset: 0 }] },
        { id: 'penalty-next-no-hint', type: 'penalty', title: '提示預支', face: '下一站不能使用提示',
          rule: '下一站不能使用提示。', effects: [{ kind: 'no-hint', scope: 'station', offset: 1 }] },
        { id: 'penalty-next-extra', type: 'penalty', title: '下一站加考', face: '下一站先多答一題',
          rule: '下一站要先多答一題，才開始該站的題目。', effects: [{ kind: 'extra-question', scope: 'station', offset: 1 }] }
    ];
    var REWARD_NAMES = {
        'hint-plus': '提示券：下一站多一次提示',
        'retry': '重來券：下一站答錯一次可重答同一題，不算失誤'
    };
    var REWARD_FACES = { 'hint-plus': '下一站多一次提示', 'retry': '下一站答錯可重來一次' };
    var EFFECT_NAMES = {
        'hint-plus': '多一次提示', 'retry': '答錯可重來一次', 'no-hint': '不能使用提示',
        'extra-question': '先多答一題', 'hide-names': '選目的地時不顯示地名', 'more-options': '選項多兩個'
    };

    function cardById(id) {
        for (var i = 0; i < CARDS.length; i++) if (CARDS[i].id === id) return CARDS[i];
        return null;
    }

    /* ---------- 亂數 ---------- */
    function normalizeSeed(value) {
        var n = Number(value);
        if (!isFinite(n)) n = 1;
        n = Math.floor(Math.abs(n)) % 4294967296;
        return n >>> 0;
    }
    function rand(holder) {
        holder.rng = (holder.rng + 0x6D2B79F5) >>> 0;
        var z = holder.rng;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    }
    function randInt(holder, n) { return Math.floor(rand(holder) * n); }
    function shuffled(list, holder) {
        var out = list.slice();
        for (var i = out.length - 1; i > 0; i--) {
            var j = randInt(holder, i + 1);
            var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
        }
        return out;
    }
    function pickSome(list, count, holder) { return shuffled(list, holder).slice(0, count); }
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function nextSeed(seed) {
        var holder = { rng: normalizeSeed(seed) ^ 0x9E3779B9 };
        return Math.floor(rand(holder) * 2147483646) + 1;
    }

    /* ---------- 距離與旅費 ---------- */
    function distanceKm(a, b) {
        var r = Math.PI / 180;
        var dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
        var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }
    function fareForKm(km) { return Math.round(FARE_BASE + FARE_PER_KM * km); }

    /* ---------- 國家判斷：界線檔加海岸補判（規格第 2.1 節） ---------- */
    function pointInRing(x, y, ring) {
        var inside = false;
        for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }
    function pointInGeometry(x, y, geom) {
        if (!geom) return false;
        var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
        for (var p = 0; p < polys.length; p++) {
            if (!pointInRing(x, y, polys[p][0])) continue;
            var inHole = false;
            for (var h = 1; h < polys[p].length; h++) if (pointInRing(x, y, polys[p][h])) { inHole = true; break; }
            if (!inHole) return true;
        }
        return false;
    }
    function inFeatures(lat, lng, collection) {
        var feats = collection && collection.features ? collection.features : [];
        for (var i = 0; i < feats.length; i++) if (pointInGeometry(lng, lat, feats[i].geometry)) return true;
        return false;
    }
    // 回傳 'JP'、'TW' 或 null。界線檔簡化後會漏掉的海岸點，用經緯度範圍補判。
    function countryOf(lat, lng, boundaries) {
        boundaries = boundaries || {};
        if (inFeatures(lat, lng, boundaries.jp)) return 'JP';
        if (inFeatures(lat, lng, boundaries.tw)) return 'TW';
        if (lng >= 129 && lat >= 24 && lat <= 46) return 'JP';
        if (lng >= 118 && lng <= 123 && lat >= 21 && lat <= 26.5) return 'TW';
        return null;
    }

    /* ---------- 文字 ---------- */
    function charLength(text) { return Array.from(String(text || '')).length; }
    // 依句號與分號切句，去掉含資料來源備註的句子。
    function cleanContent(text) {
        return String(text || '').split(/[。；;\n]/).map(function (s) { return s.trim(); })
            .filter(function (s) { return s && !SOURCE_NOTE.test(s); }).join('。');
    }
    // 地名（括號與斜線前的部分，2 字以上）直接出現在文字裡，猜地點題會洩題。
    function shortName(name) { return String(name || '').split(/[（(／/ ]/)[0]; }
    function leaksName(name, text) {
        var nm = shortName(name);
        return charLength(nm) >= 2 && String(text).indexOf(nm) >= 0;
    }
    function parseCoord(value) {
        var s = String(value == null ? '' : value).trim();
        if (!s) return null;
        var n = Number(s);
        return isFinite(n) ? n : null;
    }

    /* ---------- 地點池 ---------- */
    // data：{ staticData, stamps, manholes, boundaries: { jp, tw }, exclusions: { stories: [...] } }
    function buildWorld(regionId, data) {
        var region = REGIONS[regionId];
        if (!region) throw new Error('unknown region ' + regionId);
        var staticData = data.staticData || { stories: [], landmarks: [] };
        var excluded = {};
        ((data.exclusions && data.exclusions.stories) || []).forEach(function (s) { excluded[String(s.story_id || s)] = true; });
        var stories = {};
        (staticData.stories || []).forEach(function (s) { if (s.visibility === 'public') stories[String(s.story_id)] = s; });
        var maxKm = RINGS_KM[RINGS_KM.length - 1];
        var nodes = [];
        var excludedCount = 0;
        (staticData.landmarks || []).forEach(function (l) {
            var story = stories[String(l.story_id)];
            if (!story) return;
            var lat = parseCoord(l.lat), lng = parseCoord(l.lng);
            if (lat === null || lng === null) return;
            var km = distanceKm(region.center, { lat: lat, lng: lng });
            if (km > maxKm) return;
            if (countryOf(lat, lng, data.boundaries) !== region.country) return;
            if (excluded[String(l.story_id)]) { excludedCount += 1; return; }
            var text = cleanContent(l.content);
            var hasText = charLength(text) >= MIN_TEXT;
            var leak = leaksName(l.name, text);
            nodes.push({
                id: String(l.landmark_id), kind: 'place', name: String(l.name || '').trim() || '（未命名地點）',
                lat: lat, lng: lng, km: km, ring: km <= RINGS_KM[0] ? 1 : 2,
                storyId: String(l.story_id), storyTitle: String(story.title || ''),
                text: text, hasText: hasText, leak: hasText && leak, guessable: hasText && !leak
            });
        });
        // 實物：只讀公開資料檔，座標在圈內、屬同一國家才標成可收集。
        function addItem(kind, row, name) {
            var c = row.coord || {};
            var lat = parseCoord(c.lat), lng = parseCoord(c.lng);
            if (lat === null || lng === null || !/^[a-z0-9-]+$/.test(String(row.slug || ''))) return;
            var km = distanceKm(region.center, { lat: lat, lng: lng });
            if (km > maxKm || countryOf(lat, lng, data.boundaries) !== region.country) return;
            var img = row.image || {};
            nodes.push({
                id: kind + '-' + row.slug, kind: kind, slug: String(row.slug), name: name,
                baseName: String(row.name_zh || row.slug),
                lat: lat, lng: lng, km: km, ring: km <= RINGS_KM[0] ? 1 : 2,
                thumb: String(img.thumb || ''), large: String(img.large || ''), alt: String(row.alt || ''),
                text: '', hasText: false, leak: false, guessable: false
            });
        }
        ((data.stamps && data.stamps.stations) || []).forEach(function (s) { addItem('stamp', s, String(s.name_zh || s.slug) + '站戳章'); });
        ((data.manholes && data.manholes.towns) || []).forEach(function (t) { addItem('manhole', t, String(t.name_zh || t.slug) + '人孔蓋'); });

        nodes.sort(function (a, b) { return a.km - b.km || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        var byId = {};
        nodes.forEach(function (n) { byId[n.id] = n; });
        // 可當委託的文章：該圈內同篇有文字的點 3 個以上。
        var questStories = {};
        RINGS_KM.forEach(function (_, idx) {
            var ring = idx + 1, countBy = {};
            nodes.forEach(function (n) {
                if (n.kind === 'place' && n.ring <= ring && n.hasText) countBy[n.storyId] = (countBy[n.storyId] || 0) + 1;
            });
            questStories[ring] = Object.keys(countBy).filter(function (k) { return countBy[k] >= QUEST_MIN_TEXT_PINS; }).sort();
        });
        return {
            region: region.id, regionName: region.name, country: region.country, center: clone(region.center),
            rings: RINGS_KM.slice(), nodes: nodes, byId: byId, questStories: questStories, excludedCount: excludedCount
        };
    }

    function placesInRing(world, ring) {
        return world.nodes.filter(function (n) { return n.kind === 'place' && n.ring <= ring; });
    }
    function itemsInRing(world, ring) {
        return world.nodes.filter(function (n) { return n.kind !== 'place' && n.ring <= ring; });
    }
    function isItem(node) { return !!node && node.kind !== 'place'; }
    function storyTitle(world, storyId) {
        for (var i = 0; i < world.nodes.length; i++) if (world.nodes[i].storyId === storyId) return world.nodes[i].storyTitle;
        return '';
    }

    // 地點池的統計（測試與說明畫面用）。
    function poolStats(world, ring) {
        var places = placesInRing(world, ring);
        var items = itemsInRing(world, ring);
        var storyIds = {};
        places.forEach(function (p) { storyIds[p.storyId] = true; });
        return {
            places: places.length,
            stories: Object.keys(storyIds).length,
            withText: places.filter(function (p) { return p.hasText; }).length,
            guessable: places.filter(function (p) { return p.guessable; }).length,
            questStories: world.questStories[ring].length,
            items: items.length,
            stamps: items.filter(function (n) { return n.kind === 'stamp'; }).length,
            manholes: items.filter(function (n) { return n.kind === 'manhole'; }).length
        };
    }

    /* ---------- 出題（只用文章文字與座標，不出是非題） ---------- */
    function option(id, label) { return { id: String(id), label: String(label) }; }

    function nodesByDistance(list, from) {
        return list.filter(function (n) { return n.id !== from.id; })
            .map(function (n) { return { n: n, d: distanceKm(from, n) }; })
            .sort(function (a, b) { return a.d - b.d || (a.n.id < b.n.id ? -1 : 1); });
    }
    function distinctNames(list, banned) {
        var seen = {};
        (banned || []).forEach(function (b) { seen[b] = true; });
        return list.filter(function (r) {
            var nm = r.n.name;
            if (seen[nm]) return false;
            seen[nm] = true;
            return true;
        });
    }

    // 「最近的地點」能不能出：最近的那一點要明顯比其他選項近，避免兩點幾乎一樣近。
    function nearestSetup(world, node, pool) {
        var ranked = distinctNames(nodesByDistance(pool, node), [node.name]);
        if (ranked.length < 4) return null;
        var nearest = ranked[0];
        var rest = ranked.slice(1).filter(function (r) { return r.d >= nearest.d * 1.25 + 0.2; }).slice(0, 8);
        if (rest.length < 3) return null;
        return { nearest: nearest.n, rest: rest.map(function (r) { return r.n; }) };
    }
    // 「南北方向」的參考點：緯度至少差 0.003 度（約 330 公尺），避免看不出來。
    function northSouthRefs(world, node, pool) {
        return distinctNames(nodesByDistance(pool, node), [node.name])
            .filter(function (r) { return Math.abs(r.n.lat - node.lat) >= 0.003; })
            .slice(0, 8).map(function (r) { return r.n; });
    }

    // 某一點的題目識別碼清單（本局第一次答對才給旅費，以識別碼為準）。
    function questionIds(world, nodeId, unlocked) {
        var node = world.byId[nodeId];
        if (!node) return [];
        var pool = placesInRing(world, unlocked);
        var ids = [];
        if (node.guessable) ids.push('guess:' + node.id);
        if (northSouthRefs(world, node, pool).length) ids.push('north-south:' + node.id);
        if (nearestSetup(world, node, pool)) ids.push('nearest:' + node.id);
        return ids;
    }

    function truncate(text, max) {
        var chars = Array.from(String(text));
        return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
    }

    // 產生一題。qid 形如 'guess:<點>'；opts.optionCount、opts.referenceId。
    function makeQuestion(world, qid, unlocked, holder, opts) {
        opts = opts || {};
        var sep = qid.indexOf(':');
        var type = qid.slice(0, sep), nodeId = qid.slice(sep + 1);
        var node = world.byId[nodeId];
        var pool = placesInRing(world, unlocked);
        var q = { id: qid, type: type, typeName: QUIZ_TYPE_NAMES[type], nodeId: nodeId, eliminated: [], hintShown: false };
        if (type === 'guess') {
            var count = opts.optionCount || BASE_OPTIONS;
            // 選項取圈內附近的點；名字出現在文字裡的點不當錯誤選項（避免誤導）。
            var near = distinctNames(nodesByDistance(pool, node), [node.name])
                .filter(function (r) { return !leaksName(r.n.name, node.text); }).slice(0, 12).map(function (r) { return r.n; });
            var picks = [node].concat(pickSome(near, count - 1, holder));
            q.prompt = '這段文章寫的是哪一個地點？「' + truncate(node.text, GUESS_TEXT_MAX) + '」';
            q.source = node.storyTitle;
            q.options = shuffled(picks, holder).map(function (n) { return option(n.id, n.name); });
            q.answer = node.id;
            q.hint = '刪去一半的錯誤選項。';
        } else if (type === 'north-south') {
            var refs = northSouthRefs(world, node, pool);
            var ref = null;
            if (opts.referenceId && world.byId[opts.referenceId] && Math.abs(world.byId[opts.referenceId].lat - node.lat) >= 0.003 &&
                world.byId[opts.referenceId].name !== node.name) ref = world.byId[opts.referenceId];
            if (!ref) ref = refs[randInt(holder, refs.length)];
            q.refId = ref.id;
            q.prompt = '依地圖座標，「' + node.name + '」在「' + ref.name + '」的北邊還是南邊？';
            q.options = [option('north', '北邊'), option('south', '南邊')];
            q.answer = node.lat > ref.lat ? 'north' : 'south';
            q.hint = '兩地直線相距約 ' + distanceKm(node, ref).toFixed(1) + ' 公里；地圖上方是北方。';
        } else if (type === 'nearest') {
            var setup = nearestSetup(world, node, pool);
            var others = pickSome(setup.rest, (opts.optionCount || BASE_OPTIONS) - 1, holder);
            q.prompt = '下面哪一個地點離「' + node.name + '」直線距離最近？';
            q.options = shuffled([setup.nearest].concat(others), holder).map(function (n) { return option(n.id, n.name); });
            q.answer = setup.nearest.id;
            q.hint = '刪去一半的錯誤選項。';
        } else {
            throw new Error('unknown question type ' + type);
        }
        return q;
    }

    function isCorrect(question, response) { return String(response) === question.answer; }
    function correctResponse(question) { return question.answer; }
    function wrongResponse(question) {
        for (var i = 0; i < question.options.length; i++) if (question.options[i].id !== question.answer) return question.options[i].id;
        return '__none__';
    }

    /* ---------- 效果 ---------- */
    function effectActive(state, kind, stage) {
        return state.effects.some(function (e) { return e.kind === kind && e.scope === 'station' && e.stage === stage; });
    }
    function effectCount(state, kind, stage) {
        return state.effects.filter(function (e) { return e.kind === kind && e.scope === 'station' && e.stage === stage; }).length;
    }
    // 選下一個目的地時是否隱藏地名（「路牌被遮住」）。
    function namesHidden(state) {
        return state.phase !== 'traveling' && state.effects.some(function (e) {
            return e.kind === 'hide-names' && e.scope === 'journey' && e.stage === state.stage + 1;
        });
    }
    function describeEffects(state) {
        return state.effects.map(function (e) {
            var when = e.scope === 'journey' ? '選下一站時' : (e.stage === state.stage ? '這一站' : '下一站');
            return { kind: e.kind, scope: e.scope, stage: e.stage, card: e.card, text: when + '：' + EFFECT_NAMES[e.kind] };
        });
    }

    /* ---------- 委託、事件、解鎖 ---------- */
    function assignRing(s, world, ring, holder) {
        var active = s.quests.map(function (q) { return q.storyId; });
        var eligible = world.questStories[ring].filter(function (id) { return active.indexOf(id) < 0; });
        var cleared = s.cleared;
        pickSome(eligible, QUESTS_PER_RING, holder).sort().forEach(function (storyId) {
            var pins = world.nodes.filter(function (n) {
                return n.kind === 'place' && n.storyId === storyId && n.ring <= ring && n.hasText && n.id !== s.start;
            }).map(function (n) { return n.id; });
            var targets = pickSome(pins, QUEST_TARGETS, holder).sort();
            if (!targets.length) return;
            s.quests.push({ storyId: storyId, ring: ring, targets: targets, done: targets.every(function (t) { return cleared.indexOf(t) >= 0; }), rewarded: false });
        });
        var taken = {};
        taken[s.start] = true;
        s.quests.forEach(function (q) { q.targets.forEach(function (t) { taken[t] = true; }); });
        Object.keys(s.events).forEach(function (id) { taken[id] = true; });
        var candidates = world.nodes.filter(function (n) { return n.kind === 'place' && n.ring === ring && !taken[n.id]; }).map(function (n) { return n.id; });
        var chosen = pickSome(candidates, TOLLS_PER_RING + SUPPLIES_PER_RING, holder);
        chosen.forEach(function (id, i) { s.events[id] = i < TOLLS_PER_RING ? 'toll' : 'supply'; });
    }

    function ringProgress(state, world, ring) {
        var quests = state.quests.filter(function (q) { return q.ring === ring; });
        var items = world.nodes.filter(function (n) { return isItem(n) && n.ring === ring; });
        return {
            ring: ring,
            km: RINGS_KM[ring - 1],
            questsDone: quests.filter(function (q) { return q.done; }).length,
            questsTotal: quests.length,
            itemsFound: items.filter(function (n) { return state.itemsFound.indexOf(n.id) >= 0; }).length,
            itemsTotal: items.length,
            places: world.nodes.filter(function (n) { return n.kind === 'place' && n.ring === ring && state.cleared.indexOf(n.id) >= 0; }).length,
            placesTotal: world.nodes.filter(function (n) { return n.kind === 'place' && n.ring === ring; }).length
        };
    }
    // 委託需求：該圈委託數的一半，無條件進位，不設上限。
    function unlockQuestNeed(questsTotal) {
        return Math.ceil(questsTotal * UNLOCK_QUEST_RATIO);
    }
    // 解鎖下一圈的實物需求：min(該圈實物數 × 0.5 無條件進位, 6)。實物數為 0（台北）時需求為 0，不卡關。
    function unlockItemNeed(itemsTotal) {
        return Math.min(Math.ceil(itemsTotal * UNLOCK_ITEM_RATIO), UNLOCK_ITEM_CAP);
    }
    function questGoalMet(p) {
        return p.questsTotal === 0 || p.questsDone >= unlockQuestNeed(p.questsTotal);
    }
    // 解鎖下一圈還差幾篇委託、幾件實物（用上限後的需求數字）；已解鎖到最後一圈時回傳 null。
    function unlockShortfall(state, world) {
        if (state.unlocked >= RINGS_KM.length) return null;
        var p = ringProgress(state, world, state.unlocked);
        return {
            ring: p.ring,
            nextKm: RINGS_KM[state.unlocked],
            questNeed: unlockQuestNeed(p.questsTotal),
            itemNeed: unlockItemNeed(p.itemsTotal),
            questsLeft: p.questsTotal === 0 ? 0 : Math.max(0, unlockQuestNeed(p.questsTotal) - p.questsDone),
            itemsLeft: p.itemsTotal === 0 ? 0 : Math.max(0, unlockItemNeed(p.itemsTotal) - p.itemsFound)
        };
    }
    function canUnlockNext(state, world) {
        var need = unlockShortfall(state, world);
        return !!need && need.questsLeft === 0 && need.itemsLeft === 0;
    }
    // 破關：第二圈已解鎖、第二圈委託達一半（無條件進位），而且本區所有實物都在本局找到（台北沒有實物，這一項自動成立）。
    // 實物上限 6 只用在解鎖，這裡不套用。
    function regionCleared(state, world) {
        if (state.unlocked < RINGS_KM.length) return false;
        var last = ringProgress(state, world, RINGS_KM.length);
        var allItems = world.nodes.filter(isItem);
        var found = allItems.filter(function (n) { return state.itemsFound.indexOf(n.id) >= 0; }).length;
        return questGoalMet(last) && found === allItems.length;
    }

    /* ---------- 迷霧 ---------- */
    function visibleIds(state, world) {
        var here = world.byId[state.current];
        var out = {};
        var inRing = world.nodes.filter(function (n) { return n.ring <= state.unlocked; });
        inRing.forEach(function (n) {
            if (n.id === state.current || state.arrived.indexOf(n.id) >= 0) out[n.id] = true;
            else if (n.kind === 'place' && distanceKm(here, n) <= FOG_KM) out[n.id] = true;
            else if (isItem(n) && distanceKm(here, n) <= ITEM_SIGHT_KM) out[n.id] = true;
        });
        var unclearedPlaces = nodesByDistance(inRing.filter(function (n) { return n.kind === 'place' && state.cleared.indexOf(n.id) < 0; }), here);
        unclearedPlaces.slice(0, MIN_SHOW).forEach(function (r) { out[r.n.id] = true; });
        var unfound = nodesByDistance(inRing.filter(function (n) { return isItem(n) && state.itemsFound.indexOf(n.id) < 0; }), here);
        if (unfound.length) out[unfound[0].n.id] = true;
        state.quests.forEach(function (q) {
            if (!q.done && q.ring <= state.unlocked) q.targets.forEach(function (t) { out[t] = true; });
        });
        return world.nodes.filter(function (n) { return out[n.id]; }).map(function (n) { return n.id; });
    }

    function fareTo(state, world, dest) {
        var a = world.byId[state.current], b = world.byId[dest];
        var km = distanceKm(a, b);
        var base = fareForKm(km);
        var toll = state.events[dest] === 'toll' ? TOLL_FEE : 0;
        return { km: km, base: base, toll: toll, total: base + toll };
    }

    // 已顯示的目的地（不含所在的點），附旅費，依旅費排序。
    function destinations(state, world) {
        return visibleIds(state, world).filter(function (id) { return id !== state.current; }).map(function (id) {
            var f = fareTo(state, world, id);
            return { id: id, km: f.km, fare: f.total, toll: f.toll, cleared: state.cleared.indexOf(id) >= 0, affordable: f.total <= state.money };
        }).sort(function (a, b) { return a.fare - b.fare || (a.id < b.id ? -1 : 1); });
    }
    function cheapestOpenFare(state, world) {
        var open = destinations(state, world).filter(function (d) { return !d.cleared; });
        return open.length ? open[0].fare : null;
    }
    // 旅費不夠去任何已顯示、還沒完成的地點。
    function isBroke(state, world) {
        var c = cheapestOpenFare(state, world);
        return c !== null && c > state.money;
    }

    // 附近問答可選的點：所在的點，加上最近幾個已顯示、尚未完成的點。
    function nearbyIds(state, world) {
        var here = world.byId[state.current];
        var vis = visibleIds(state, world).filter(function (id) { return id !== state.current && state.cleared.indexOf(id) < 0; })
            .map(function (id) { return world.byId[id]; });
        return [state.current].concat(nodesByDistance(vis, here).slice(0, NEARBY_COUNT).map(function (r) { return r.n.id; }));
    }
    function openQuestionIds(state, world, nodeId) {
        return questionIds(world, nodeId, state.unlocked).filter(function (q) { return state.rewarded.indexOf(q) < 0; });
    }
    function nearbyOptions(state, world) {
        return nearbyIds(state, world).map(function (id) { return { id: id, open: openQuestionIds(state, world, id).length, here: id === state.current }; });
    }
    function rescueStatus(state, world) {
        if (state.phase !== 'map') return { available: false, reason: 'not-map' };
        if (!isBroke(state, world)) return { available: false, reason: 'not-broke' };
        var open = nearbyOptions(state, world).some(function (o) { return o.open > 0; });
        if (open) return { available: false, reason: 'nearby-open' };
        if (state.rescueStage === state.stage) return { available: false, reason: 'used-here' };
        return { available: true, amount: cheapestOpenFare(state, world) };
    }

    /* ---------- 局 ---------- */
    function newGame(world, seed) {
        var holder = { rng: normalizeSeed(seed) };
        var starts = placesInRing(world, 1).filter(function (n) { return n.ring === 1; });
        var withText = starts.filter(function (n) { return n.hasText; });
        var startPool = withText.length ? withText : starts;
        var start = startPool[randInt(holder, startPool.length)];
        var s = {
            version: STATE_VERSION,
            region: world.region,
            seed: normalizeSeed(seed),
            rng: 0,
            start: start.id,
            current: start.id,
            money: START_MONEY,
            unlocked: 1,
            stage: -1,
            arrived: [],
            cleared: [],
            rewarded: [],
            itemsFound: [],
            collectRewarded: [],
            quests: [],
            events: {},
            deck: [],
            drawn: [],
            effects: [],
            phase: 'card',
            station: null,
            travel: null,
            rescueStage: -1,
            lastResult: null,
            finished: false,
            stats: { correct: 0, mistakes: 0, saved: 0, hintsUsed: 0, challengesWon: 0, challengesLost: 0, penalties: 0,
                earned: 0, spent: 0, trips: 0, nearby: 0, rescues: 0, km: 0 },
            history: []
        };
        s.deck = shuffled(CARDS.map(function (c) { return c.id; }), holder);
        assignRing(s, world, 1, holder);
        s.rng = holder.rng;
        return arriveInternal(s, world, start.id);
    }

    // 抵達一點：清除過期效果、抽一張卡、套用卡片效果、準備這一站的題目。
    function arriveInternal(s, world, nodeId) {
        s.stage += 1;
        s.current = nodeId;
        s.travel = null;
        if (s.arrived.indexOf(nodeId) < 0) s.arrived.push(nodeId);
        s.effects = s.effects.filter(function (e) {
            if (e.scope === 'journey') return e.stage > s.stage;
            return e.stage >= s.stage;
        });
        var holder = { rng: s.rng };
        if (!s.deck.length) s.deck = shuffled(CARDS.map(function (c) { return c.id; }), holder);   // 牌抽完就重洗
        var cardId = s.deck.shift();
        s.drawn.push(cardId);
        var card = cardById(cardId);
        if (card.type === 'penalty') {
            s.stats.penalties += 1;
            card.effects.forEach(function (fx) { s.effects.push({ kind: fx.kind, scope: fx.scope, stage: s.stage + fx.offset, card: card.id }); });
        }
        var stage = s.stage;
        var noHint = effectActive(s, 'no-hint', stage);
        var st = {
            mode: 'arrival', nodeId: nodeId, stage: stage, cardId: cardId,
            hintsLeft: noHint ? 0 : BASE_HINTS + effectCount(s, 'hint-plus', stage),
            hintsBlocked: noHint,
            retryLeft: effectCount(s, 'retry', stage),
            optionCount: BASE_OPTIONS + (effectActive(s, 'more-options', stage) ? 2 : 0),
            hintsUsed: 0, mistakes: 0, saved: 0,
            challenge: card.type === 'challenge' ? { status: 'pending', test: card.test } : null,
            tasks: [], taskIndex: 0
        };
        var all = questionIds(world, nodeId, s.unlocked);
        var open = all.filter(function (q) { return s.rewarded.indexOf(q) < 0; });
        var prev = s.history.length ? s.history[s.history.length - 1].nodeId : null;
        if (card.type === 'challenge' && card.test === 'question') {
            var cq = card.question + ':' + nodeId;
            if (all.indexOf(cq) < 0) cq = all.filter(function (q) { return q.indexOf('guess:') !== 0; })[0] || all[0];
            st.tasks.push({ role: 'challenge', rewardId: null, question: makeQuestion(world, cq, s.unlocked, holder, { referenceId: prev }) });
        }
        if (effectActive(s, 'extra-question', stage)) {
            var coord = all.filter(function (q) { return q.indexOf('guess:') !== 0; });
            var xq = coord.length ? coord[randInt(holder, coord.length)] : all[0];
            st.tasks.push({ role: 'extra', rewardId: null, question: makeQuestion(world, xq, s.unlocked, holder, { optionCount: st.optionCount }) });
        }
        var mainId = open.length ? open[0] : all[randInt(holder, all.length)];
        st.tasks.push({ role: 'main', rewardId: open.length ? mainId : null, question: makeQuestion(world, mainId, s.unlocked, holder, { optionCount: st.optionCount }) });
        if (s.events[nodeId] === 'supply' && s.rewarded.indexOf('supply:' + nodeId) < 0) {
            var others = all.filter(function (q) { return q !== mainId; });
            var sq = others.length ? others[randInt(holder, others.length)] : mainId;
            st.tasks.push({ role: 'supply', rewardId: 'supply:' + nodeId, question: makeQuestion(world, sq, s.unlocked, holder, { optionCount: st.optionCount }) });
        }
        s.rng = holder.rng;
        s.station = st;
        s.phase = 'card';
        s.lastResult = null;
        return s;
    }

    function currentTask(state) {
        if (!state.station || state.phase !== 'quiz') return null;
        return state.station.tasks[state.station.taskIndex] || null;
    }
    function beginQuiz(state) {
        if (state.phase !== 'card') return state;
        var s = clone(state);
        s.phase = 'quiz';
        return s;
    }
    function useHint(state) {
        var task = currentTask(state);
        if (!task || task.role === 'challenge' || task.question.hintShown) return state;
        if (state.station.hintsBlocked || state.station.hintsLeft <= 0) return state;
        var s = clone(state);
        var st = s.station, q = st.tasks[st.taskIndex].question;
        st.hintsLeft -= 1;
        st.hintsUsed += 1;
        s.stats.hintsUsed += 1;
        q.hintShown = true;
        if (q.type === 'guess' || q.type === 'nearest') {
            var wrong = q.options.filter(function (o) { return o.id !== q.answer; }).map(function (o) { return o.id; });
            var holder = { rng: s.rng };
            q.eliminated = pickSome(wrong, Math.floor(wrong.length / 2), holder);
            s.rng = holder.rng;
        }
        return s;
    }

    function pay(s, amount, kind, extra) {
        s.money += amount;
        s.stats.earned += amount;
        var r = { kind: kind, amount: amount };
        if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
        s.lastResult.rewards.push(r);
    }

    // 答對後：題目旅費（本局每個識別碼只發一次）。
    function rewardQuestion(s, rewardId) {
        if (!rewardId || s.rewarded.indexOf(rewardId) >= 0) return;
        s.rewarded.push(rewardId);
        pay(s, QUIZ_REWARD, 'quiz', { id: rewardId });
    }

    function checkUnlock(s, world) {
        var holder = { rng: s.rng };
        while (canUnlockNext(s, world)) {
            s.unlocked += 1;
            assignRing(s, world, s.unlocked, holder);
            s.lastResult.rewards.push({ kind: 'unlock', amount: 0, ring: s.unlocked, km: RINGS_KM[s.unlocked - 1] });
        }
        s.rng = holder.rng;
    }

    // 抵達的所有題目都答完：記錄到過並答對、實物入冊、委託、解鎖、挑戰。
    function finishArrival(s, world, album) {
        var st = s.station;
        var node = world.byId[st.nodeId];
        var card = cardById(st.cardId);
        if (st.challenge && st.challenge.status === 'pending') {
            var ok = false;
            if (card.test === 'no-hint') ok = st.hintsUsed === 0;
            else if (card.test === 'no-mistake') ok = st.mistakes === 0;
            else if (card.test === 'perfect') ok = st.hintsUsed === 0 && st.mistakes === 0;
            st.challenge.status = ok ? 'success' : 'fail';
            if (ok) s.stats.challengesWon += 1; else s.stats.challengesLost += 1;
        }
        var cardRewards = [];
        if (st.challenge && st.challenge.status === 'success') {
            card.rewards.forEach(function (kind) {
                s.effects.push({ kind: kind, scope: 'station', stage: s.stage + 1, card: card.id });
                cardRewards.push(kind);
            });
        }
        s.effects = s.effects.filter(function (e) { return !(e.scope === 'station' && e.stage <= s.stage); });
        var firstClear = s.cleared.indexOf(node.id) < 0;
        if (firstClear) s.cleared.push(node.id);
        // 實物：本局找到；收集冊還沒有的才發收集獎賞（跨局只發一次）。
        if (isItem(node) && s.itemsFound.indexOf(node.id) < 0) {
            s.itemsFound.push(node.id);
            var inAlbum = albumHas(album, node.id);
            if (!inAlbum && s.collectRewarded.indexOf(node.id) < 0) {
                s.collectRewarded.push(node.id);
                pay(s, COLLECT_REWARD, 'collect', { item: node.id });
            } else {
                s.lastResult.rewards.push({ kind: 'collect-again', amount: 0, item: node.id });
            }
        }
        s.quests.forEach(function (q) {
            if (q.done) return;
            if (q.targets.every(function (t) { return s.cleared.indexOf(t) >= 0; })) {
                q.done = true;
                if (!q.rewarded) {
                    q.rewarded = true;
                    pay(s, QUEST_REWARD, 'quest', { storyId: q.storyId });
                }
            }
        });
        checkUnlock(s, world);
        var nowCleared = !s.finished && regionCleared(s, world);
        if (nowCleared) s.finished = true;
        s.history.push({ nodeId: node.id, cardId: st.cardId, mistakes: st.mistakes, hintsUsed: st.hintsUsed,
            challenge: st.challenge ? st.challenge.status : null, cardRewards: cardRewards, firstClear: firstClear });
        s.lastResult.kind = 'cleared';
        s.lastResult.cardRewards = cardRewards;
        s.lastResult.challenge = st.challenge ? st.challenge.status : null;
        s.lastResult.regionCleared = nowCleared;
        s.phase = 'cleared';
        return s;
    }

    // 作答。album：目前的收集冊（只讀，用來判斷收集獎賞）。
    function answer(state, world, response, album) {
        var task = currentTask(state);
        if (!task) return state;
        var s = clone(state);
        var st = s.station;
        var t = st.tasks[st.taskIndex];
        var q = t.question;
        var correct = isCorrect(q, response);
        var holder = { rng: s.rng };
        s.lastResult = { kind: 'answer', role: t.role, correct: correct, saved: false, regenerated: false, challenge: null, rewards: [] };
        if (t.role === 'challenge') {
            st.challenge.status = correct ? 'success' : 'fail';
            if (correct) s.stats.challengesWon += 1; else s.stats.challengesLost += 1;
            s.lastResult.challenge = st.challenge.status;
            s.lastResult.correctAnswer = q.answer;
            st.taskIndex += 1;
        } else if (correct) {
            s.stats.correct += 1;
            if (st.mode === 'rescue') {
                s.rescueStage = s.stage;
                s.stats.rescues += 1;
                pay(s, st.rescueAmount, 'rescue');
            } else {
                rewardQuestion(s, t.rewardId);
            }
            st.taskIndex += 1;
        } else if (st.retryLeft > 0) {
            st.retryLeft -= 1;
            st.saved += 1;
            s.stats.saved += 1;
            s.lastResult.saved = true;
        } else {
            // 答錯不扣旅費；同一題（同一識別碼）換選項再試，仍只有第一次答對給獎。
            st.mistakes += 1;
            s.stats.mistakes += 1;
            t.question = makeQuestion(world, q.id, s.unlocked, holder, { optionCount: st.optionCount, referenceId: q.refId });
            s.lastResult.regenerated = true;
        }
        s.rng = holder.rng;
        if (st.taskIndex >= st.tasks.length) {
            if (st.mode === 'arrival') return finishArrival(s, world, album);
            if (st.mode === 'nearby') checkUnlock(s, world);
            s.lastResult.kind = st.mode;
            s.station = null;
            s.phase = 'map';
        }
        return s;
    }

    function closeCleared(state) {
        if (state.phase !== 'cleared') return state;
        var s = clone(state);
        s.phase = s.lastResult && s.lastResult.regionCleared ? 'finished' : 'map';
        s.station = null;
        return s;
    }
    // 破關結算看完後，可以回地圖繼續逛。
    function keepExploring(state) {
        if (state.phase !== 'finished') return state;
        var s = clone(state);
        s.phase = 'map';
        return s;
    }

    function canDepart(state, world, dest) {
        dest = String(dest);
        if (state.phase !== 'map') return { ok: false, reason: 'not-ready', message: '現在還不能出發。' };
        if (!world.byId[dest]) return { ok: false, reason: 'unknown', message: '沒有這個地點。' };
        if (dest === state.current) return { ok: false, reason: 'here', message: '你已經在這裡。' };
        if (visibleIds(state, world).indexOf(dest) < 0) return { ok: false, reason: 'hidden', message: '這個地點還在迷霧裡。' };
        var f = fareTo(state, world, dest);
        if (f.total > state.money) return { ok: false, reason: 'money', message: '旅費不夠：需要 ' + f.total + '，目前 ' + state.money + '。', fare: f };
        return { ok: true, fare: f };
    }
    // 出發就扣旅費。
    function depart(state, world, dest) {
        var check = canDepart(state, world, dest);
        if (!check.ok) return state;
        var s = clone(state);
        s.money -= check.fare.total;
        s.stats.spent += check.fare.total;
        s.stats.trips += 1;
        s.stats.km += check.fare.km;
        s.travel = { from: s.current, to: String(dest), fare: check.fare.total, km: check.fare.km };
        s.phase = 'traveling';
        s.lastResult = null;
        return s;
    }
    function arrive(state, world) {
        if (state.phase !== 'traveling' || !state.travel) return state;
        return arriveInternal(clone(state), world, state.travel.to);
    }

    // 附近問答：在所在的點或附近已顯示、未完成的點作答，不用先付旅費。
    function startNearby(state, world, nodeId) {
        if (state.phase !== 'map') return state;
        nodeId = String(nodeId);
        if (nearbyIds(state, world).indexOf(nodeId) < 0) return state;
        var open = openQuestionIds(state, world, nodeId);
        if (!open.length) return state;
        var s = clone(state);
        var holder = { rng: s.rng };
        s.station = { mode: 'nearby', nodeId: nodeId, stage: s.stage, cardId: null, hintsLeft: BASE_HINTS, hintsBlocked: false,
            retryLeft: 0, optionCount: BASE_OPTIONS, hintsUsed: 0, mistakes: 0, saved: 0, challenge: null, taskIndex: 0,
            tasks: [{ role: 'nearby', rewardId: open[0], question: makeQuestion(world, open[0], s.unlocked, holder, {}) }] };
        s.stats.nearby += 1;
        s.rng = holder.rng;
        s.phase = 'quiz';
        s.lastResult = null;
        return s;
    }
    // 救急問答：附近第一次報酬都領完仍付不起時，答對只發「此刻最便宜的未出行程」的旅費；每站停留一次。
    function startRescue(state, world) {
        var r = rescueStatus(state, world);
        if (!r.available) return state;
        var s = clone(state);
        var holder = { rng: s.rng };
        var all = questionIds(world, s.current, s.unlocked);
        var qid = all.length ? all[randInt(holder, all.length)] : null;
        if (!qid) return state;
        s.station = { mode: 'rescue', nodeId: s.current, stage: s.stage, cardId: null, hintsLeft: BASE_HINTS, hintsBlocked: false,
            retryLeft: 0, optionCount: BASE_OPTIONS, hintsUsed: 0, mistakes: 0, saved: 0, challenge: null, taskIndex: 0,
            rescueAmount: r.amount,
            tasks: [{ role: 'rescue', rewardId: null, question: makeQuestion(world, qid, s.unlocked, holder, {}) }] };
        s.rng = holder.rng;
        s.phase = 'quiz';
        s.lastResult = null;
        return s;
    }
    // 附近問答、救急問答可以中途放棄，回到地圖。
    function cancelTask(state) {
        if (state.phase !== 'quiz' || !state.station || state.station.mode === 'arrival') return state;
        var s = clone(state);
        s.station = null;
        s.phase = 'map';
        s.lastResult = null;
        return s;
    }

    function summary(state, world) {
        var rings = [];
        for (var r = 1; r <= RINGS_KM.length; r++) rings.push(ringProgress(state, world, r));
        var items = world.nodes.filter(isItem);
        return {
            region: world.regionName, unlocked: state.unlocked, finished: state.finished, money: state.money,
            rings: rings,
            itemsFound: items.filter(function (n) { return state.itemsFound.indexOf(n.id) >= 0; }).length,
            itemsTotal: items.length,
            questsDone: state.quests.filter(function (q) { return q.done; }).length,
            questsTotal: state.quests.length,
            placesCleared: state.cleared.filter(function (id) { return world.byId[id] && world.byId[id].kind === 'place'; }).length,
            stats: clone(state.stats), cards: state.drawn.slice()
        };
    }

    /* ---------- 存檔驗證與還原 ---------- */
    var PHASES = ['card', 'quiz', 'cleared', 'map', 'traveling', 'finished'];
    function isStrArray(a) { return Array.isArray(a) && a.every(function (x) { return typeof x === 'string'; }); }
    // 格式不符回傳 null。資料變動導致存檔裡的點已不存在：略過那些點，記在 dropped；所在的點不存在才當壞檔。
    function restore(raw, world) {
        var s;
        try { s = typeof raw === 'string' ? JSON.parse(raw) : clone(raw); } catch (e) { return null; }
        if (!s || typeof s !== 'object' || s.version !== STATE_VERSION || s.region !== world.region) return null;
        if (PHASES.indexOf(s.phase) < 0 || typeof s.money !== 'number' || !isFinite(s.money)) return null;
        if (!isStrArray(s.arrived) || !isStrArray(s.cleared) || !isStrArray(s.rewarded) || !isStrArray(s.itemsFound) ||
            !isStrArray(s.collectRewarded) || !isStrArray(s.deck) || !isStrArray(s.drawn) || !Array.isArray(s.quests) ||
            !Array.isArray(s.effects) || !Array.isArray(s.history) || !s.stats || typeof s.events !== 'object' || !s.events) return null;
        if (s.unlocked !== 1 && s.unlocked !== 2) return null;
        if (!world.byId[s.current]) return null;
        if ((s.phase === 'card' || s.phase === 'quiz' || s.phase === 'cleared') && (!s.station || !Array.isArray(s.station.tasks))) return null;
        if (s.phase === 'traveling' && (!s.travel || !world.byId[s.travel.to])) return null;
        if (s.deck.some(function (id) { return !cardById(id); })) return null;
        var dropped = [];
        function keep(list) {
            return list.filter(function (id) { if (world.byId[id]) return true; if (dropped.indexOf(id) < 0) dropped.push(id); return false; });
        }
        s.arrived = keep(s.arrived);
        s.cleared = keep(s.cleared);
        s.itemsFound = keep(s.itemsFound);
        s.quests.forEach(function (q) { q.targets = keep(q.targets || []); });
        s.quests = s.quests.filter(function (q) { return q.targets.length; });
        Object.keys(s.events).forEach(function (id) { if (!world.byId[id]) { delete s.events[id]; dropped.push(id); } });
        s.dropped = dropped;
        return s;
    }

    /* ---------- 收集冊（跨局保留） ---------- */
    function emptyAlbum() {
        return { v: ALBUM_VERSION, items: [], aux: { places: [], quests: [], cards: [], clears: [] } };
    }
    function validAlbum(a) {
        if (!a || typeof a !== 'object' || a.v !== ALBUM_VERSION || !Array.isArray(a.items) || !a.aux) return false;
        var okItems = a.items.every(function (it) {
            return it && typeof it.id === 'string' && /^(stamp|manhole)-[a-z0-9-]+$/.test(it.id) &&
                (it.kind === 'stamp' || it.kind === 'manhole') && typeof it.region === 'string' && typeof it.t === 'number';
        });
        return okItems && isStrArray(a.aux.places) && isStrArray(a.aux.quests) && isStrArray(a.aux.cards) && Array.isArray(a.aux.clears);
    }
    function restoreAlbum(raw) {
        var a;
        try { a = typeof raw === 'string' ? JSON.parse(raw) : clone(raw); } catch (e) { return null; }
        return validAlbum(a) ? a : null;
    }
    function albumHas(album, itemId) {
        return !!album && Array.isArray(album.items) && album.items.some(function (it) { return it.id === itemId; });
    }
    // 把本局進度併進收集冊（可重複呼叫，結果相同）。
    function syncAlbum(album, state, world, now) {
        var a = validAlbum(album) ? clone(album) : emptyAlbum();
        var changed = false;
        state.itemsFound.forEach(function (id) {
            var n = world.byId[id];
            if (!n || albumHas(a, id)) return;
            a.items.push({ id: id, kind: n.kind, slug: n.slug, region: world.region, t: now });
            changed = true;
        });
        function addAll(list, values) {
            values.forEach(function (v) { if (list.indexOf(v) < 0) { list.push(v); changed = true; } });
        }
        addAll(a.aux.places, state.cleared.filter(function (id) { return world.byId[id] && world.byId[id].kind === 'place'; }));
        addAll(a.aux.quests, state.quests.filter(function (q) { return q.done; }).map(function (q) { return q.storyId; }));
        addAll(a.aux.cards, state.drawn);
        if (state.finished && !a.aux.clears.some(function (c) { return c.region === world.region && c.seed === state.seed; })) {
            a.aux.clears.push({ region: world.region, seed: state.seed, t: now });
            changed = true;
        }
        return { album: a, changed: changed };
    }

    // 收集冊實物頁一頁九格（台北空冊美術只有九格），超過九件就翻頁。page 從 0 起算，超出範圍會夾回來。
    var ALBUM_PAGE_SIZE = 9;
    function albumPage(list, page, size) {
        size = size || ALBUM_PAGE_SIZE;
        var pages = Math.max(1, Math.ceil(list.length / size));
        var p = Math.min(Math.max(0, Math.floor(Number(page) || 0)), pages - 1);
        return { page: p, pages: pages, size: size, items: list.slice(p * size, p * size + size) };
    }

    /* ---------- 本機儲存（只碰自己的兩個鍵；不列舉、不清空） ---------- */
    // storage：有 getItem／setItem 的物件（瀏覽器傳 window.localStorage）。
    // 壞檔時不另開鍵：把原文最多保留一份在新資料的 recovered 欄位裡，再重新開局。
    function readKey(storage, key) {
        if (key !== GAME_KEY && key !== ALBUM_KEY) throw new Error('not our key');
        try { return storage ? storage.getItem(key) : null; } catch (e) { return null; }
    }
    function writeKey(storage, key, value) {
        if (key !== GAME_KEY && key !== ALBUM_KEY) throw new Error('not our key');
        try { if (storage) storage.setItem(key, value); return true; } catch (e) { return false; }
    }
    function loadGame(storage, world) {
        var raw = readKey(storage, GAME_KEY);
        if (raw == null) return { state: null, corrupt: null };
        var s = restore(raw, world);
        if (s) return { state: s, corrupt: null };
        // 存的是另一區的對局：不是壞檔，回傳區域讓介面決定。
        try { var o = JSON.parse(raw); if (o && o.version === STATE_VERSION && REGIONS[o.region] && o.region !== world.region) return { state: null, corrupt: null, otherRegion: o.region }; } catch (e) { /* 壞檔 */ }
        return { state: null, corrupt: { t: 0, raw: String(raw).slice(0, 20000) } };
    }
    function peekGameRegion(storage) {
        var raw = readKey(storage, GAME_KEY);
        try { var o = JSON.parse(raw); return o && REGIONS[o.region] ? o.region : null; } catch (e) { return null; }
    }
    function saveGame(storage, state) { return writeKey(storage, GAME_KEY, JSON.stringify(state)); }
    function loadAlbum(storage, now) {
        var raw = readKey(storage, ALBUM_KEY);
        if (raw == null) return { album: emptyAlbum(), corrupt: null };
        var a = restoreAlbum(raw);
        if (a) return { album: a, corrupt: null };
        var fresh = emptyAlbum();
        fresh.recovered = { t: now || 0, raw: String(raw).slice(0, 20000) };
        return { album: fresh, corrupt: fresh.recovered };
    }
    function saveAlbum(storage, album) { return writeKey(storage, ALBUM_KEY, JSON.stringify(album)); }

    return {
        GAME_KEY: GAME_KEY, ALBUM_KEY: ALBUM_KEY, STATE_VERSION: STATE_VERSION,
        REGIONS: clone(REGIONS), RINGS_KM: RINGS_KM.slice(),
        FARE_BASE: FARE_BASE, FARE_PER_KM: FARE_PER_KM, START_MONEY: START_MONEY, QUIZ_REWARD: QUIZ_REWARD,
        COLLECT_REWARD: COLLECT_REWARD, QUEST_REWARD: QUEST_REWARD, TOLL_FEE: TOLL_FEE,
        UNLOCK_QUEST_RATIO: UNLOCK_QUEST_RATIO, UNLOCK_ITEM_RATIO: UNLOCK_ITEM_RATIO, UNLOCK_ITEM_CAP: UNLOCK_ITEM_CAP,
        FOG_KM: FOG_KM, MIN_SHOW: MIN_SHOW, ITEM_SIGHT_KM: ITEM_SIGHT_KM, NEARBY_COUNT: NEARBY_COUNT,
        QUESTS_PER_RING: QUESTS_PER_RING, QUEST_TARGETS: QUEST_TARGETS, MIN_TEXT: MIN_TEXT,
        BASE_HINTS: BASE_HINTS, BASE_OPTIONS: BASE_OPTIONS,
        CARDS: clone(CARDS), REWARD_NAMES: REWARD_NAMES, REWARD_FACES: REWARD_FACES, EFFECT_NAMES: EFFECT_NAMES,
        QUIZ_TYPE_NAMES: QUIZ_TYPE_NAMES,
        cardById: function (id) { var c = cardById(id); return c ? clone(c) : null; },
        normalizeSeed: normalizeSeed, nextSeed: nextSeed,
        distanceKm: distanceKm, fareForKm: fareForKm, countryOf: countryOf,
        cleanContent: cleanContent, leaksName: leaksName, charLength: charLength,
        buildWorld: buildWorld, poolStats: poolStats, placesInRing: placesInRing, itemsInRing: itemsInRing, isItem: isItem,
        storyTitle: storyTitle,
        questionIds: questionIds,
        makeQuestion: function (world, qid, unlocked, seed, opts) { return makeQuestion(world, qid, unlocked, { rng: normalizeSeed(seed) }, opts); },
        isCorrect: isCorrect, correctResponse: correctResponse, wrongResponse: wrongResponse,
        newGame: newGame, currentTask: currentTask, beginQuiz: beginQuiz, useHint: useHint, answer: answer,
        closeCleared: closeCleared, keepExploring: keepExploring,
        canDepart: canDepart, depart: depart, arrive: arrive, fareTo: fareTo, destinations: destinations,
        visibleIds: visibleIds, isBroke: isBroke, cheapestOpenFare: cheapestOpenFare,
        nearbyIds: nearbyIds, nearbyOptions: nearbyOptions, openQuestionIds: openQuestionIds,
        startNearby: startNearby, startRescue: startRescue, rescueStatus: rescueStatus, cancelTask: cancelTask,
        ringProgress: ringProgress, unlockItemNeed: unlockItemNeed, unlockQuestNeed: unlockQuestNeed, unlockShortfall: unlockShortfall,
        canUnlockNext: canUnlockNext, regionCleared: regionCleared,
        namesHidden: namesHidden, describeEffects: describeEffects, summary: summary,
        restore: restore,
        emptyAlbum: emptyAlbum, restoreAlbum: restoreAlbum, albumPage: albumPage, ALBUM_PAGE_SIZE: ALBUM_PAGE_SIZE, albumHas: albumHas, syncAlbum: syncAlbum,
        loadGame: loadGame, saveGame: saveGame, loadAlbum: loadAlbum, saveAlbum: saveAlbum, peekGameRegion: peekGameRegion
    };
});
