/*
 * 行旅闖關：核心規則（不碰 DOM 的純函式）。
 * 瀏覽器載入後掛在 window.XingluCore；node 以 require 載入。
 * 地點圖的移動與尋路邏輯參考 tacticsrpg 專案的大地圖程式改寫
 * （逐步移動、鏡頭跟隨、抵達觸發、總覽、持卡出發的概念），結構與命名皆重新撰寫。
 *
 * 所有會改變狀態的函式都回傳新的狀態物件，不改動傳入的狀態。
 * 亂數用可重現的種子產生器，狀態內只存一個整數 rng，所以同一種子同一操作序列結果相同。
 */
(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.XingluCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var STORAGE_KEY = 'listmap-exp-xinglu-v1';
    var STATE_VERSION = 1;
    var STATION_IDS = ['211150', '211151', '211152', '211159', '211158', '211161', '211164'];
    var QUIZ_TYPES = ['which-station', 'order', 'judge'];
    var QUIZ_TYPE_NAMES = {
        'which-station': '猜是哪一站',
        'order': '排出正文順序',
        'judge': '從正文判斷對不對',
        'article-number': '正文第幾個地方',
        'pair-order': '誰先出場',
        'keyword': '找回開頭句',
        'north-south': '南北方向',
        'nearest': '最近的一站'
    };
    var BASE_HINTS = 1;
    var BASE_OPTIONS = 4;

    /* ---------- 卡片（規則文字自寫） ---------- */
    var CARDS = [
        { id: 'challenge-no-hint', type: 'challenge', title: '不靠提示', face: '本站不按提示就過關',
          rule: '本站從頭到尾都不按「提示」就過關，挑戰成功。',
          test: 'no-hint', rewards: ['retry'] },
        { id: 'challenge-no-mistake', type: 'challenge', title: '一次就對', face: '本站每一題都第一次就答對',
          rule: '本站每一題都第一次就答對，挑戰成功。',
          test: 'no-mistake', rewards: ['hint-plus'] },
        { id: 'challenge-article-number', type: 'challenge', title: '清單第幾個', face: '先答：本站在正文清單排第幾個',
          rule: '開始本站題目前先答一題：本站在正文清單排第幾個？只有一次機會。',
          test: 'question', question: 'article-number', rewards: ['hint-plus'] },
        { id: 'challenge-pair-order', type: 'challenge', title: '誰先出場', face: '先答：兩個地方哪一個在正文先出現',
          rule: '先答一題：兩個地方之中，正文先寫到哪一個？只有一次機會。',
          test: 'question', question: 'pair-order', rewards: ['retry'] },
        { id: 'challenge-keyword', type: 'challenge', title: '找回開頭句', face: '先答：本站那一段的開頭是哪一句',
          rule: '先答一題：正文介紹本站的那一段，開頭是哪一句？只有一次機會。',
          test: 'question', question: 'keyword', rewards: ['hint-plus'] },
        { id: 'challenge-north-south', type: 'challenge', title: '南北方向', face: '先答：本站在指定地點的北邊還是南邊',
          rule: '先答一題：本站在指定地點的北邊還是南邊？只有一次機會。',
          test: 'question', question: 'north-south', rewards: ['retry'] },
        { id: 'challenge-nearest', type: 'challenge', title: '最近的一站', face: '先答：哪一站離本站直線距離最近',
          rule: '先答一題：七站之中，哪一站離本站直線距離最近？只有一次機會。',
          test: 'question', question: 'nearest', rewards: ['hint-plus'] },
        { id: 'challenge-perfect', type: 'challenge', title: '完美一站', face: '不按提示，每一題都第一次就答對',
          rule: '本站不按提示，而且每一題都第一次就答對，挑戰成功。',
          test: 'perfect', rewards: ['hint-plus', 'retry'] },
        { id: 'penalty-no-hint', type: 'penalty', title: '收起提示', face: '本站不能使用提示',
          rule: '本站不能使用提示。',
          effects: [{ kind: 'no-hint', scope: 'station', offset: 0 }] },
        { id: 'penalty-extra-question', type: 'penalty', title: '加考一題', face: '本站先多答一題，才開始本站題目',
          rule: '本站要先多答一題，才開始本站的題目。',
          effects: [{ kind: 'extra-question', scope: 'station', offset: 0 }] },
        { id: 'penalty-hide-names', type: 'penalty', title: '路牌被遮住', face: '前往下一站時，地圖與清單不顯示站名',
          rule: '前往下一站的路上，地圖與站點清單都不顯示站名。',
          effects: [{ kind: 'hide-names', scope: 'journey', offset: 1 }] },
        { id: 'penalty-more-options', type: 'penalty', title: '選項變多', face: '本站「猜是哪一站」題多兩個選項',
          rule: '本站的「猜是哪一站」題多出兩個選項。',
          effects: [{ kind: 'more-options', scope: 'station', offset: 0 }] },
        { id: 'penalty-next-no-hint', type: 'penalty', title: '提示預支', face: '下一站不能使用提示',
          rule: '下一站不能使用提示。',
          effects: [{ kind: 'no-hint', scope: 'station', offset: 1 }] },
        { id: 'penalty-next-extra', type: 'penalty', title: '下一站加考', face: '下一站先多答一題，才開始該站題目',
          rule: '下一站要先多答一題，才開始該站的題目。',
          effects: [{ kind: 'extra-question', scope: 'station', offset: 1 }] }
    ];
    var REWARD_NAMES = {
        'hint-plus': '提示券：下一站多一次提示',
        'retry': '重來券：下一站答錯一次可重答同一題，不算失誤'
    };
    // 卡面上的獎勵文字（較短，排在卡片文字區）。
    var REWARD_FACES = {
        'hint-plus': '下一站多一次提示',
        'retry': '下一站答錯可重來一次'
    };
    var EFFECT_NAMES = {
        'hint-plus': '多一次提示',
        'retry': '答錯可重來一次',
        'no-hint': '不能使用提示',
        'extra-question': '先多答一題',
        'hide-names': '地圖不顯示站名',
        'more-options': '選項多兩個'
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
    // 回傳 0 以上、1 以下的亂數，並推進 holder.rng。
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

    /* ---------- 世界（站點、相鄰關係） ---------- */
    // bank：題庫 JSON；staticData：data/static.json（可省略）。地名與座標以 staticData 為準。
    function buildWorld(bank, staticData) {
        var byId = {};
        var missing = [];
        var landmarks = staticData && staticData.landmarks ? staticData.landmarks : null;
        var bankStations = bank.stations || [];
        var stations = STATION_IDS.map(function (id) {
            var entry = null;
            for (var i = 0; i < bankStations.length; i++) if (String(bankStations[i].landmark_id) === id) entry = bankStations[i];
            var row = null;
            if (landmarks) {
                for (var k = 0; k < landmarks.length; k++) if (String(landmarks[k].landmark_id) === id) { row = landmarks[k]; break; }
                if (!row) missing.push(id);
            }
            var src = row || entry || {};
            var st = {
                id: id,
                name: String(src.name || (entry && entry.name) || id),
                lat: Number(src.lat),
                lng: Number(src.lng),
                articleNumber: entry ? entry.articleNumber : 0,
                keyword: entry ? entry.keyword : '',
                clue: entry ? entry.clue : '',
                street: entry ? entry.street || '' : '',
                statements: entry ? entry.statements || [] : []
            };
            byId[id] = st;
            return st;
        });
        var adjacency = {};
        STATION_IDS.forEach(function (id) { adjacency[id] = []; });
        (bank.edges || []).forEach(function (pair) {
            var a = String(pair[0]), b = String(pair[1]);
            if (!adjacency[a] || !adjacency[b]) return;
            if (adjacency[a].indexOf(b) < 0) adjacency[a].push(b);
            if (adjacency[b].indexOf(a) < 0) adjacency[b].push(a);
        });
        return {
            storyId: String(bank.storyId || '100223'),
            storyTitle: bank.storyTitle || '',
            articleCount: bank.articleCount || 15,
            route: (bank.route || STATION_IDS).map(String),
            edges: (bank.edges || []).map(function (p) { return [String(p[0]), String(p[1])]; }),
            adjacency: adjacency,
            stations: stations,
            byId: byId,
            storyFacts: bank.storyFacts || [],
            missing: missing
        };
    }

    // 廣度優先搜尋：回傳從 from 到 to 依序經過的站（不含 from，含 to）；走不到回傳空陣列。
    function findPath(world, from, to) {
        from = String(from); to = String(to);
        if (from === to || !world.adjacency[from] || !world.adjacency[to]) return [];
        var cameFrom = {};
        cameFrom[from] = null;
        var frontier = [from];
        for (var head = 0; head < frontier.length; head++) {
            var here = frontier[head];
            if (here === to) break;
            var next = world.adjacency[here];
            for (var i = 0; i < next.length; i++) {
                if (Object.prototype.hasOwnProperty.call(cameFrom, next[i])) continue;
                cameFrom[next[i]] = here;
                frontier.push(next[i]);
            }
        }
        if (!Object.prototype.hasOwnProperty.call(cameFrom, to)) return [];
        var steps = [];
        for (var at = to; at !== from; at = cameFrom[at]) steps.unshift(at);
        return steps;
    }

    function distanceKm(a, b) {
        var r = Math.PI / 180;
        var dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
        var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }

    // 沿路徑逐段內插：progress 為 0～路段數，回傳該點的緯度經度與所在路段。
    function pointAlong(world, from, path, progress) {
        var nodes = [String(from)].concat(path);
        if (nodes.length < 2) {
            var only = world.byId[nodes[0]];
            return { lat: only.lat, lng: only.lng, leg: 0, t: 1 };
        }
        var legs = nodes.length - 1;
        var p = Math.max(0, Math.min(legs, progress));
        var leg = Math.min(legs - 1, Math.floor(p));
        var t = p - leg;
        var a = world.byId[nodes[leg]], b = world.byId[nodes[leg + 1]];
        return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, leg: leg, t: t };
    }

    /* ---------- 出題 ---------- */
    function option(id, label) { return { id: String(id), label: String(label) }; }

    function otherStations(world, id) {
        return world.stations.filter(function (s) { return s.id !== id; });
    }

    function makeQuestion(world, stationId, type, holder, opts) {
        opts = opts || {};
        var st = world.byId[stationId];
        var q = { type: type, typeName: QUIZ_TYPE_NAMES[type], stationId: stationId, multi: false, eliminated: [], hintShown: false };
        if (type === 'which-station') {
            var count = Math.min(world.stations.length, opts.optionCount || BASE_OPTIONS);
            var picks = [st].concat(pickSome(otherStations(world, stationId), count - 1, holder));
            q.prompt = '正文寫：「' + st.keyword + '。' + st.clue + '」這一段寫的是哪一站？';
            q.options = shuffled(picks, holder).map(function (s) { return option(s.id, s.name); });
            q.answer = stationId;
            q.hint = '刪去一半的錯誤選項。';
        } else if (type === 'order') {
            var trio = [st].concat(pickSome(otherStations(world, stationId), 2, holder));
            var sorted = trio.slice().sort(function (a, b) { return a.articleNumber - b.articleNumber; });
            q.prompt = '依正文清單的順序，從前到後依序點選這三個地方。';
            q.options = shuffled(trio, holder).map(function (s) { return option(s.id, s.name); });
            q.answer = sorted.map(function (s) { return s.id; });
            q.multi = true;
            q.hint = '最前面的是「' + sorted[0].name + '」。';
        } else if (type === 'judge') {
            var pool = st.statements.slice();
            if (opts.useFacts && world.storyFacts.length) pool = world.storyFacts.slice();
            var fact = pool[randInt(holder, pool.length)];
            q.prompt = '依正文判斷這句話對不對：「' + fact.text + '」';
            q.options = [option('true', '對'), option('false', '不對')];
            q.answer = fact.truth ? 'true' : 'false';
            q.hint = opts.useFacts ? '看正文開頭和結尾作者自己的說明。' : '正文介紹「' + st.name + '」那一段的開頭是：「' + st.keyword + '」。';
        } else if (type === 'article-number') {
            var nums = [st.articleNumber];
            while (nums.length < 4) {
                var n = 1 + randInt(holder, world.articleCount);
                if (nums.indexOf(n) < 0) nums.push(n);
            }
            q.prompt = '「' + st.name + '」在正文 ' + world.articleCount + ' 個地方的清單中排第幾個？';
            q.options = shuffled(nums, holder).map(function (n2) { return option(n2, '第 ' + n2 + ' 個'); });
            q.answer = String(st.articleNumber);
        } else if (type === 'pair-order') {
            var other = pickSome(otherStations(world, stationId), 1, holder)[0];
            var first = st.articleNumber < other.articleNumber ? st : other;
            q.prompt = '正文清單裡，「' + st.name + '」和「' + other.name + '」哪一個先出現？';
            q.options = shuffled([st, other], holder).map(function (s) { return option(s.id, s.name); });
            q.answer = first.id;
        } else if (type === 'keyword') {
            var four = [st].concat(pickSome(otherStations(world, stationId), 3, holder));
            q.prompt = '正文介紹「' + st.name + '」的那一段，開頭是哪一句？';
            q.options = shuffled(four, holder).map(function (s) { return option(s.id, '「' + s.keyword + '」'); });
            q.answer = stationId;
        } else if (type === 'north-south') {
            var refId = opts.referenceId && opts.referenceId !== stationId ? opts.referenceId
                : pickSome(otherStations(world, stationId), 1, holder)[0].id;
            var ref = world.byId[refId];
            q.prompt = '比起「' + ref.name + '」，「' + st.name + '」在北邊還是南邊？（依地圖座標）';
            q.options = [option('north', '北邊'), option('south', '南邊')];
            q.answer = st.lat > ref.lat ? 'north' : 'south';
        } else if (type === 'nearest') {
            var ranked = otherStations(world, stationId).map(function (s) {
                return { s: s, d: distanceKm(st, s) };
            }).sort(function (a, b) { return a.d - b.d; });
            var near = ranked[0].s;
            var rest = pickSome(ranked.slice(1).map(function (r) { return r.s; }), 3, holder);
            q.prompt = '七站之中，哪一站離「' + st.name + '」直線距離最近？';
            q.options = shuffled([near].concat(rest), holder).map(function (s) { return option(s.id, s.name); });
            q.answer = near.id;
        } else {
            throw new Error('unknown question type ' + type);
        }
        return q;
    }

    function isCorrect(question, response) {
        if (question.multi) {
            if (!Array.isArray(response) || response.length !== question.answer.length) return false;
            for (var i = 0; i < response.length; i++) if (String(response[i]) !== question.answer[i]) return false;
            return true;
        }
        return String(response) === question.answer;
    }

    function correctResponse(question) {
        return question.multi ? question.answer.slice() : question.answer;
    }

    function wrongResponse(question) {
        if (question.multi) return question.answer.slice().reverse();
        for (var i = 0; i < question.options.length; i++) {
            if (question.options[i].id !== question.answer) return question.options[i].id;
        }
        return '__none__';
    }

    /* ---------- 效果 ---------- */
    function effectActive(state, kind, stage) {
        return state.effects.some(function (e) { return e.kind === kind && e.scope === 'station' && e.stage === stage; });
    }
    function effectCount(state, kind, stage) {
        return state.effects.filter(function (e) { return e.kind === kind && e.scope === 'station' && e.stage === stage; }).length;
    }
    // 前往下一站的路上是否隱藏站名。
    function namesHidden(state) {
        return state.effects.some(function (e) { return e.kind === 'hide-names' && e.scope === 'journey' && e.stage === state.stage + 1; });
    }
    function describeEffects(state) {
        return state.effects.map(function (e) {
            var when = e.scope === 'journey' ? '前往第 ' + (e.stage + 1) + ' 站途中'
                : (e.stage === state.stage ? '本站' : '第 ' + (e.stage + 1) + ' 站');
            return { kind: e.kind, scope: e.scope, stage: e.stage, card: e.card, text: when + '：' + EFFECT_NAMES[e.kind] };
        });
    }

    /* ---------- 局 ---------- */
    function newGame(world, seed) {
        var holder = { rng: normalizeSeed(seed) };
        var state = {
            version: STATE_VERSION,
            seed: normalizeSeed(seed),
            rng: 0,
            deck: [],
            drawn: [],
            typeOffset: 0,
            stage: -1,
            current: null,
            visited: [],
            cleared: [],
            tickets: [],
            effects: [],
            phase: 'card',
            station: null,
            travel: null,
            lastResult: null,
            stats: { mistakes: 0, saved: 0, hintsUsed: 0, challengesWon: 0, challengesLost: 0, penalties: 0 },
            history: []
        };
        state.deck = shuffled(CARDS.map(function (c) { return c.id; }), holder);
        state.typeOffset = randInt(holder, QUIZ_TYPES.length);
        state.rng = holder.rng;
        return arriveInternal(state, world, world.route[0]);
    }

    // 抵達一站：清除過期效果、抽一張卡、套用卡片效果、準備本站題目。
    function arriveInternal(state, world, stationId) {
        var s = state;
        s.stage += 1;
        s.current = stationId;
        s.travel = null;
        if (s.visited.indexOf(stationId) < 0) s.visited.push(stationId);
        s.effects = s.effects.filter(function (e) {
            if (e.scope === 'journey') return e.stage > s.stage;
            return e.stage >= s.stage;
        });
        var cardId = s.deck.shift();
        s.drawn.push(cardId);
        var card = cardById(cardId);
        if (card.type === 'penalty') {
            s.stats.penalties += 1;
            card.effects.forEach(function (fx) {
                s.effects.push({ kind: fx.kind, scope: fx.scope, stage: s.stage + fx.offset, card: card.id });
            });
        }
        var holder = { rng: s.rng };
        var stage = s.stage;
        var noHint = effectActive(s, 'no-hint', stage);
        var station = {
            stationId: stationId,
            stage: stage,
            cardId: cardId,
            hintsLeft: noHint ? 0 : BASE_HINTS + effectCount(s, 'hint-plus', stage),
            hintsBlocked: noHint,
            retryLeft: effectCount(s, 'retry', stage),
            optionCount: BASE_OPTIONS + (effectActive(s, 'more-options', stage) ? 2 : 0),
            hintsUsed: 0,
            mistakes: 0,
            saved: 0,
            challenge: card.type === 'challenge' ? { status: 'pending', test: card.test } : null,
            tasks: [],
            taskIndex: 0
        };
        var mainType = QUIZ_TYPES[(s.typeOffset + stage) % QUIZ_TYPES.length];
        if (card.type === 'challenge' && card.test === 'question') {
            var prev = s.visited.length > 1 ? s.visited[s.visited.length - 2] : world.route[world.route.length - 1];
            station.tasks.push({ role: 'challenge', question: makeQuestion(world, stationId, card.question, holder, { referenceId: prev }) });
        }
        if (effectActive(s, 'extra-question', stage)) {
            var extraType = QUIZ_TYPES[(s.typeOffset + stage + 1) % QUIZ_TYPES.length];
            station.tasks.push({ role: 'extra', question: makeQuestion(world, stationId, extraType, holder, { optionCount: station.optionCount, useFacts: extraType === 'judge' }) });
        }
        station.tasks.push({ role: 'main', question: makeQuestion(world, stationId, mainType, holder, { optionCount: station.optionCount }) });
        s.rng = holder.rng;
        s.station = station;
        s.phase = 'card';
        s.lastResult = null;
        return s;
    }

    function currentTask(state) {
        if (!state.station || state.phase !== 'quiz') return null;
        return state.station.tasks[state.station.taskIndex] || null;
    }

    // 看完卡片，開始作答。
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
        if (q.type === 'which-station') {
            var wrong = q.options.filter(function (o) { return o.id !== q.answer; }).map(function (o) { return o.id; });
            var holder = { rng: s.rng };
            q.eliminated = pickSome(wrong, Math.floor(wrong.length / 2), holder);
            s.rng = holder.rng;
        }
        return s;
    }

    function finishStation(s, world) {
        var st = s.station;
        var card = cardById(st.cardId);
        if (st.challenge && st.challenge.status === 'pending') {
            var ok = false;
            if (card.test === 'no-hint') ok = st.hintsUsed === 0;
            else if (card.test === 'no-mistake') ok = st.mistakes === 0;
            else if (card.test === 'perfect') ok = st.hintsUsed === 0 && st.mistakes === 0;
            st.challenge.status = ok ? 'success' : 'fail';
            if (ok) s.stats.challengesWon += 1; else s.stats.challengesLost += 1;
        }
        var rewards = [];
        if (st.challenge && st.challenge.status === 'success') {
            card.rewards.forEach(function (kind) {
                s.effects.push({ kind: kind, scope: 'station', stage: s.stage + 1, card: card.id });
                rewards.push(kind);
            });
        }
        // 本站的站內效果到此用完。
        s.effects = s.effects.filter(function (e) { return !(e.scope === 'station' && e.stage <= s.stage); });
        if (s.cleared.indexOf(st.stationId) < 0) s.cleared.push(st.stationId);
        var nextId = world.route[s.cleared.length] || null;
        if (nextId && s.cleared.indexOf(nextId) >= 0) nextId = null;
        if (nextId) s.tickets = [nextId];
        s.history.push({
            stationId: st.stationId, cardId: st.cardId, mistakes: st.mistakes, hintsUsed: st.hintsUsed,
            challenge: st.challenge ? st.challenge.status : null, rewards: rewards, ticketTo: nextId
        });
        s.phase = 'cleared';
        s.lastResult = { kind: 'cleared', rewards: rewards, ticketTo: nextId, challenge: st.challenge ? st.challenge.status : null };
        return s;
    }

    // 作答。response 為選項編號；排順序題為選項編號陣列。
    function answer(state, world, response) {
        var task = currentTask(state);
        if (!task) return state;
        var s = clone(state);
        var st = s.station;
        var t = st.tasks[st.taskIndex];
        var q = t.question;
        var correct = isCorrect(q, response);
        var holder = { rng: s.rng };
        var result = { kind: 'answer', role: t.role, correct: correct, saved: false, regenerated: false, challenge: null };
        if (t.role === 'challenge') {
            st.challenge.status = correct ? 'success' : 'fail';
            if (correct) s.stats.challengesWon += 1; else s.stats.challengesLost += 1;
            result.challenge = st.challenge.status;
            result.correctAnswer = correctResponse(q);
            st.taskIndex += 1;
        } else if (correct) {
            st.taskIndex += 1;
        } else if (st.retryLeft > 0) {
            st.retryLeft -= 1;
            st.saved += 1;
            s.stats.saved += 1;
            result.saved = true;
        } else {
            st.mistakes += 1;
            s.stats.mistakes += 1;
            st.tasks[st.taskIndex] = { role: t.role, question: makeQuestion(world, st.stationId, q.type, holder, { optionCount: st.optionCount, useFacts: t.role === 'extra' && q.type === 'judge' }) };
            result.regenerated = true;
        }
        s.rng = holder.rng;
        s.lastResult = result;
        if (st.taskIndex >= st.tasks.length) {
            finishStation(s, world);
            s.lastResult.answer = result;
        }
        return s;
    }

    // 看完過關畫面：還有下一站就回地圖，否則結算。
    function closeCleared(state) {
        if (state.phase !== 'cleared') return state;
        var s = clone(state);
        s.phase = s.tickets.length ? 'map' : 'finished';
        return s;
    }

    function canDepart(state, world, dest) {
        dest = String(dest);
        if (state.phase !== 'map') return { ok: false, reason: 'not-ready', message: '現在還不能出發。' };
        if (!world.byId[dest]) return { ok: false, reason: 'unknown', message: '沒有這一站。' };
        if (dest === state.current) return { ok: false, reason: 'here', message: '你已經在這一站。' };
        if (state.tickets.indexOf(dest) < 0) return { ok: false, reason: 'no-ticket', message: '沒有通往這一站的交通卡。' };
        var path = findPath(world, state.current, dest);
        if (!path.length) return { ok: false, reason: 'no-path', message: '找不到路線。' };
        return { ok: true, path: path };
    }

    // 用交通卡出發：交通卡收回，進入移動中。抵達由 arrive 觸發。
    function depart(state, world, dest) {
        var check = canDepart(state, world, dest);
        if (!check.ok) return state;
        var s = clone(state);
        dest = String(dest);
        s.tickets = s.tickets.filter(function (id) { return id !== dest; });
        s.travel = { from: s.current, to: dest, path: check.path };
        s.phase = 'traveling';
        return s;
    }

    function arrive(state, world) {
        if (state.phase !== 'traveling' || !state.travel) return state;
        var s = clone(state);
        return arriveInternal(s, world, s.travel.to);
    }

    function summary(state, world) {
        return {
            stations: state.cleared.length,
            total: world.route.length,
            finished: state.phase === 'finished',
            mistakes: state.stats.mistakes,
            saved: state.stats.saved,
            hintsUsed: state.stats.hintsUsed,
            challengesWon: state.stats.challengesWon,
            challengesLost: state.stats.challengesLost,
            penalties: state.stats.penalties,
            cards: state.drawn.slice()
        };
    }

    // 從本機存檔還原；格式不符就回傳 null。
    function restore(raw, world) {
        try {
            var s = typeof raw === 'string' ? JSON.parse(raw) : raw;
            if (!s || s.version !== STATE_VERSION || !Array.isArray(s.deck) || !s.station) return null;
            if (!world.byId[s.current]) return null;
            if (['card', 'quiz', 'cleared', 'map', 'traveling', 'finished'].indexOf(s.phase) < 0) return null;
            return s;
        } catch (e) {
            return null;
        }
    }

    function nextSeed(seed) {
        var holder = { rng: normalizeSeed(seed) ^ 0x9E3779B9 };
        return Math.floor(rand(holder) * 2147483646) + 1;
    }

    return {
        STORAGE_KEY: STORAGE_KEY,
        STATE_VERSION: STATE_VERSION,
        STATION_IDS: STATION_IDS.slice(),
        CARDS: clone(CARDS),
        REWARD_NAMES: REWARD_NAMES,
        REWARD_FACES: REWARD_FACES,
        BASE_HINTS: BASE_HINTS,
        BASE_OPTIONS: BASE_OPTIONS,
        EFFECT_NAMES: EFFECT_NAMES,
        QUIZ_TYPES: QUIZ_TYPES.slice(),
        QUIZ_TYPE_NAMES: QUIZ_TYPE_NAMES,
        cardById: function (id) { var c = cardById(id); return c ? clone(c) : null; },
        normalizeSeed: normalizeSeed,
        nextSeed: nextSeed,
        shuffleWithSeed: function (list, seed) { return shuffled(list, { rng: normalizeSeed(seed) }); },
        buildWorld: buildWorld,
        findPath: findPath,
        distanceKm: distanceKm,
        pointAlong: pointAlong,
        makeQuestion: function (world, stationId, type, seed, opts) { return makeQuestion(world, stationId, type, { rng: normalizeSeed(seed) }, opts); },
        isCorrect: isCorrect,
        correctResponse: correctResponse,
        wrongResponse: wrongResponse,
        newGame: newGame,
        currentTask: currentTask,
        beginQuiz: beginQuiz,
        useHint: useHint,
        answer: answer,
        closeCleared: closeCleared,
        canDepart: canDepart,
        depart: depart,
        arrive: arrive,
        namesHidden: namesHidden,
        describeEffects: describeEffects,
        summary: summary,
        restore: restore
    };
});
