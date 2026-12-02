/*
 * 背包客車站旅程（實驗）遊戲引擎。
 *
 * 純函式、不碰 DOM；時間（毫秒時間戳）與亂數（rng 函式，回傳 [0,1)）一律由呼叫端注入。
 * 瀏覽器：window.StampTripEngine；Node：module.exports。
 * 對局狀態 game 是普通物件，可直接 JSON.stringify 存進本機儲存；節點一律用 network.json 的陣列索引。
 *
 * API
 *   常數  HOUR_MS_BASE, START_MONEY(400), BUSK_PAY(200), OFFLINE_CAP_HOURS(12), FOREGROUND_GAP_MS(2 分鐘), STEP_LIMIT_KM(200),
 *         STORY_KM(10), PAIR_MIN_KM(120), PAIR_MAX_KM(400), PAIR_MAX_STEPS(8), MISSION_SLACK_KM(30), MAX_SAVE_CHARS,
 *         MOTIFS, REGIONS
 *   hourMs(pace)                         → 一個遊戲小時的毫秒數 = 3600000 / pace（pace 夾在 1..100000）
 *   makeRng(seed)                        → mulberry32 亂數函式
 *   haversineKm(lat1, lng1, lat2, lng2)  → 大圓距離（只用於故事卡距離，不用於車資與可達判斷）
 *   fare(km)                             → Math.round(30 + 4 * km)（遊戲旅費，不是真實票價）
 *   buildNet(networkJson)                → net：{ meta, lines, nodes[{idx,id,name,lat,lng,companies[公司名稱]}], idIndex, adj,
 *                                            edges, comp, mainComp, inMain(i), mainNodes,
 *                                            dijkstra(src, limitKm?) → {dist, prev}, distFrom(src)（有快取）,
 *                                            path(src, dst) → [節點索引...] }
 *   buildMissionIndex(net, missionsJson) → { list, byId, byNode: Map(節點索引 → [任務]), nodeSet }
 *   storyNodesFromPoints(net, points, km=10) → Set（points 為 [{lat,lng}]，例如公開地標）
 *   nearestPoint(net, routeNodes, points) → { point, node, km } | null（結算補示故事卡用）
 *   stepsAlong(net, pathNodes, limitKm=200) → 沿路徑每步不超過 limitKm 的最少步數（走不了回傳 Infinity）
 *   pickPair(net, ctx, rng)              → { start, end, pathNodes, distKm, pathKm, steps, storyPromise, storyRelax } | null
 *                                            ctx: { missionNodeSet, storyNodeSet }
 *   newGame(net, pair, now, opts)        → game（opts: { pace, money }）
 *   tickGame(game, now, {mode})          → { earned, hours, clockBack, offline }（街頭表演結算；mode: foreground|offline(預設)|hidden）
 *   canRoll(game, now)                   → boolean
 *   cooldownLeft(game, now)              → 毫秒
 *   formatWait(ms, pace, kind)           → 倒數字串（kind: clock|text|live；pace=1 用 mm:ss／「約 N 分鐘」(≥90 秒)，pace≠1 用真實秒數）
 *   liveWait(ms, action, waitFirst, pace) → aria-live 的動作等待字串
 *   formatClock(ms) / paceNote(pace) / realSecondsPerHour(pace) / formatGameHours(h, pace)
 *   roll(net, game, ctx, rng)            → { ok:true, candidates } | { ok:false, reason:'broke'|'noroute'|'cooldown'|'over', cheapestFare }
 *                                            ctx: { missionNodeSet, storyNodeSet, missionIndex?, now? }；候選擲出後存在 game.candidates，再呼叫不重擲
 *                                            （給 missionIndex 時，保留任務候選位只看本局尚未結束的題庫）
 *   choose(net, game, candIdx, now)      → { ok, leg, won }
 *   missionFor(game, missionIndex, rng)  → { mission, answered, result } | null（同站同一次停留只抽一題）
 *   missionStatus(game, missionIndex)    → 'none'|'open'|'retry-after-move'|'done'
 *   answerMission(game, missionIndex, choiceIdx, now) → { ok, correct, reward, answer, explain, retryAfterMove }
 *                                            答錯不扣旅費、不給報酬；抵達另一站後才能再試同題庫；答對後同題庫整局只領一次
 *   buildCityIndex(net, citiesJson)      → { list, byId, byNode: Map(節點索引 → 城市), challengeById: Map(挑戰識別碼 → { challenge, city }) }
 *   cityFor(game, cityIndex)             → 目前這站所在的城市或區 | null
 *   cityChallengesFor(game, cityIndex)   → [{ challenge, status:'open'|'correct'|'wrong', result }]（這站的挑戰與本局狀態）
 *   answerCityChallenge(game, cityIndex, challengeId, choiceIdx, now) → { ok, correct, reward, answer, explain } | { ok:false, reason }
 *                                            冷卻中也可作答；每題整局只作答一次：答對領一次旅費，答錯不扣、也不能再領
 *   repairCityFields(net, game)          → 就地清掉不合格的城市欄位並補上缺欄（載入存檔時先呼叫，壞資料不影響其他進度）；回傳清掉的筆數
 *   冷卻保底（每一站都有）：常數 QUIZ_REWARD(40)、QUIZ_PER_STOP(3)、QUIZ_PAID_MAX(10，整局最多 400)、QUIZ_TYPES、QUIZ_BACKUP_TYPES、QUIZ_LINE_FAR_KM(50)、QUIZ_NEIGHBOR_MIN_KM(10)／MAX_KM(150)、DOSSIER_STORY_MAX_KM(300)
 *   buildFallbackContext(net, prefecturesJson, stationPrefecturesJson) → ctx（任一檔為 null 或格式不符時 ctx.prefOk=false，只用路網資料）
 *   dossierFor(ctx, node, storyHint)     → 車站小檔案 { prefecture, sentences, text, sources, note }（storyHint：{ km } 最近公開故事，可為 null）
 *   quizFor(game, ctx)                   → 這次停留的路線小測驗 3 題 [{ id:'gq-<到站次數>-<題位>-<題型>', type, prompt, options, answer, explain, sources, status, result }]
 *                                            以 (startedAt, 到站次數, 題位) 雜湊決定題目與選項順序；題型 1 都道府縣廳所在地、2 陸地交界的都道府縣、3 線名、4 相鄰站、5 方位；前五型湊不滿 3 題時補 6 直線距離最近的站
 *   answerQuiz(game, ctx, id, choiceIdx, now) → { ok, correct, reward, capped, answer, explain } | { ok:false, reason }
 *                                            冷卻中也可作答；每題一次、只能答目前這次停留的題；整局第 11 題起答對只算練習（capped）
 *   quizPaidLeft(game)                   → 本局還有幾題能給旅費
 *   repairQuizFields(net, game)          → 就地補上小測驗缺欄、清掉壞紀錄並重算 earnedQuiz；回傳清掉或改正的筆數
 *   validateGame(net, game) / validateBook(net, book) → { ok, errors }
 *   loadStored(storage, key, check, now) → { value, status, error?, backupKey? }（損毀時備份到 key-corrupt-<now>，最多一份）
 *   endGame(game, now)                   → game（提早結束）
 *   summary(game, net?)                  → 結算資料
 *   baseName(name)                       → 去掉重名區分的結尾括號
 *   stampSpec(node)                      → { id, text, motif, region, regionName, hue, rotate, label, note }
 *   regionOf(lat, lng)                   → 八區代碼（粗分，只供配色）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StampTripEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var HOUR_MS_BASE = 3600000;
  var START_MONEY = 400;
  var BUSK_PAY = 200;
  var OFFLINE_CAP_HOURS = 12;
  // 前景兩次結算的間隔超過這個真實毫秒數（不隨 pace 縮短），就當作頁面被凍結或裝置休眠，改按離線補發
  var FOREGROUND_GAP_MS = 2 * 60 * 1000;
  var STEP_LIMIT_KM = 200;
  var STORY_KM = 10;
  var PAIR_MIN_KM = 120;
  var PAIR_MAX_KM = 400;
  var PAIR_MAX_STEPS = 8;
  var PAIR_TRIES = 3000;
  // 保留任務候選位：任務站離終點最多可比現在站遠幾公里
  var MISSION_SLACK_KM = 30;
  // 驗證路徑（經過任務站）最長可比最短路徑多繞多少：避免為了碰到任務站而繞到很遠的地方
  var DETOUR_RATIO = 1.5;
  var DETOUR_MIN_EXTRA_KM = 60;
  // 數值上限：存檔超過就視為損毀；遊戲中累加也封頂在此。上限遠小於 Number.MAX_VALUE，任何一次合法加減都不會溢位成 Infinity。
  var MAX_MONEY = 1e9; // 旅費與累積金額（money、earnedBusk、earnedMission、spent、車資、報酬）
  var MAX_COUNT = 1e7; // 其他計數與距離（rollCount、rev、step、公里、戳章冊的 stamps/missions）
  function capMoney(x) { return Math.min(MAX_MONEY, x); }

  function hourMs(pace) {
    var p = Number(pace);
    if (!isFinite(p) || p < 1) p = 1;
    if (p > 100000) p = 100000;
    return HOUR_MS_BASE / p;
  }

  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    var r = Math.PI / 180;
    var dLat = (lat2 - lat1) * r;
    var dLng = (lng2 - lng1) * r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function fare(km) {
    return Math.round(30 + 4 * km);
  }

  function round1(x) {
    return Math.round(x * 10) / 10;
  }

  // ---------- 二元堆積 ----------
  function Heap() {
    this.d = [];
    this.v = [];
  }
  Heap.prototype.push = function (d, v) {
    var D = this.d, V = this.v, i = D.length;
    D.push(d);
    V.push(v);
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (D[p] <= d) break;
      D[i] = D[p];
      V[i] = V[p];
      i = p;
    }
    D[i] = d;
    V[i] = v;
  };
  Heap.prototype.pop = function () {
    var D = this.d, V = this.v;
    var topD = D[0], topV = V[0];
    var lastD = D.pop(), lastV = V.pop();
    var n = D.length;
    if (n) {
      var i = 0;
      for (;;) {
        var l = 2 * i + 1, r = l + 1, m = i, md = lastD;
        if (l < n && D[l] < md) { m = l; md = D[l]; }
        if (r < n && D[r] < md) { m = r; md = D[r]; }
        if (m === i) break;
        D[i] = D[m];
        V[i] = V[m];
        i = m;
      }
      D[i] = lastD;
      V[i] = lastV;
    }
    this.lastD = topD;
    return topV;
  };

  // ---------- 路網 ----------
  function buildNet(json) {
    var n = json.nodes.length;
    var companies = (json.meta && json.meta.companies) || [];
    var nodes = json.nodes.map(function (r, i) {
      return {
        idx: i, id: r[0], name: r[1], lat: r[2], lng: r[3],
        companies: (Array.isArray(r[4]) ? r[4] : []).map(function (k) { return companies[k]; }),
      };
    });
    var idIndex = new Map();
    nodes.forEach(function (nd) { idIndex.set(nd.id, nd.idx); });
    var adj = [];
    for (var i = 0; i < n; i++) adj.push([]);
    json.edges.forEach(function (e) {
      adj[e[0]].push([e[1], e[2], e[3], e[4]]);
      adj[e[1]].push([e[0], e[2], e[3], e[4]]);
    });
    // 連通分量
    var comp = new Int32Array(n).fill(-1);
    var sizes = [];
    for (var s = 0; s < n; s++) {
      if (comp[s] >= 0) continue;
      var id = sizes.length, size = 0, stack = [s];
      comp[s] = id;
      while (stack.length) {
        var u = stack.pop();
        size++;
        for (var k = 0; k < adj[u].length; k++) {
          var v = adj[u][k][0];
          if (comp[v] < 0) { comp[v] = id; stack.push(v); }
        }
      }
      sizes.push(size);
    }
    var mainComp = 0;
    sizes.forEach(function (sz, j) { if (sz > sizes[mainComp]) mainComp = j; });
    var mainNodes = [];
    for (var m = 0; m < n; m++) if (comp[m] === mainComp) mainNodes.push(m);

    function dijkstra(src, limitKm) {
      var limit = limitKm == null ? Infinity : limitKm;
      var dist = new Float64Array(n).fill(Infinity);
      var prev = new Int32Array(n).fill(-1);
      var heap = new Heap();
      dist[src] = 0;
      heap.push(0, src);
      while (heap.d.length) {
        var u = heap.pop();
        var d = heap.lastD;
        if (d > dist[u]) continue;
        if (d > limit) { dist[u] = Infinity; prev[u] = -1; continue; }
        var a = adj[u];
        for (var k = 0; k < a.length; k++) {
          var v = a[k][0], nd = d + a[k][1];
          if (nd < dist[v]) { dist[v] = nd; prev[v] = u; heap.push(nd, v); }
        }
      }
      // 超出上限者一律視為不可達
      if (limit !== Infinity) for (var q = 0; q < n; q++) if (dist[q] > limit) { dist[q] = Infinity; prev[q] = -1; }
      return { src: src, dist: dist, prev: prev };
    }

    var cache = new Map();
    var CACHE_MAX = 24;
    function distFrom(src) {
      var hit = cache.get(src);
      if (hit) {
        cache.delete(src);
        cache.set(src, hit);
        return hit;
      }
      var r = dijkstra(src);
      cache.set(src, r);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return r;
    }

    // 由 src 的最短路徑樹取出 src→dst 的節點序列
    function pathFromTree(tree, dst) {
      if (!isFinite(tree.dist[dst])) return null;
      var out = [];
      for (var x = dst; x !== -1; x = tree.prev[x]) out.push(x);
      return out.reverse();
    }
    function path(src, dst) {
      return pathFromTree(distFrom(src), dst);
    }

    return {
      meta: json.meta,
      lines: json.lines,
      nodes: nodes,
      idIndex: idIndex,
      adj: adj,
      edges: json.edges,
      comp: comp,
      compSizes: sizes,
      mainComp: mainComp,
      mainNodes: mainNodes,
      inMain: function (i) { return comp[i] === mainComp; },
      dijkstra: dijkstra,
      distFrom: distFrom,
      pathFromTree: pathFromTree,
      path: path,
    };
  }

  function edgeKm(net, a, b) {
    var best = Infinity, ad = net.adj[a];
    for (var k = 0; k < ad.length; k++) if (ad[k][0] === b && ad[k][1] < best) best = ad[k][1];
    return best;
  }

  /** 沿路徑（可重複經過）每步累積不超過 limitKm，最少要幾步。 */
  function stepsAlong(net, pathNodes, limitKm) {
    var limit = limitKm == null ? STEP_LIMIT_KM : limitKm;
    if (!pathNodes || pathNodes.length < 2) return 0;
    var cum = [0];
    for (var i = 1; i < pathNodes.length; i++) cum.push(cum[i - 1] + edgeKm(net, pathNodes[i - 1], pathNodes[i]));
    var steps = 0, at = 0, last = pathNodes.length - 1;
    while (at < last) {
      var j = at;
      while (j + 1 <= last && cum[j + 1] - cum[at] <= limit) j++;
      if (j === at) return Infinity;
      at = j;
      steps++;
    }
    return steps;
  }

  function pathKm(net, pathNodes) {
    var km = 0;
    for (var i = 1; i < pathNodes.length; i++) km += edgeKm(net, pathNodes[i - 1], pathNodes[i]);
    return km;
  }

  function joinPaths(a, b) {
    return a.concat(b.slice(1));
  }

  function setHas(set, i) {
    return !!set && typeof set.has === 'function' && set.has(i);
  }

  function anyIn(list, set) {
    if (!set || !set.size) return false;
    for (var i = 0; i < list.length; i++) if (set.has(list[i])) return true;
    return false;
  }

  function pickFrom(arr, rng) {
    return arr[Math.floor(rng() * arr.length)];
  }

  // ---------- 配對起終點 ----------
  /**
   * 先抽一個有任務的站 m，再在 m 附近抽起點 S、在 S 的 120–400 公里帶裡抽終點 E。
   * 驗證路徑＝S→m→E 的最短路（若要求故事站，再插入一個故事站 t），
   * 需滿足：每步 ≤200 公里時最多 8 步、總長不超過最短路的 1.5 倍（或多 60 公里）。
   * 故事保障：只要起點 S 的 120–400 公里終點帶裡有任何故事站（最大分量內），驗證路徑就必須經過故事站；
   * 這一組做不到就整組重抽（換起點），絕不因嘗試次數用完而放寬。
   * 只有在 S 的終點帶裡完全沒有故事站時才放寬：回傳 storyPromise:false 與 storyRelax:'no-story-in-band'
   * （此時若驗證路徑剛好經過故事站，storyPromise 仍為 true）。
   */
  function bandHasStory(net, tS, story) {
    if (!story) return false;
    var it = story.values();
    for (var r = it.next(); !r.done; r = it.next()) {
      var d = tS.dist[r.value];
      if (net.inMain(r.value) && d >= PAIR_MIN_KM && d <= PAIR_MAX_KM) return true;
    }
    return false;
  }

  function pickPair(net, ctx, rng) {
    ctx = ctx || {};
    var missions = [];
    (ctx.missionNodeSet ? Array.from(ctx.missionNodeSet) : []).forEach(function (i) { if (net.inMain(i)) missions.push(i); });
    if (!missions.length) return null;
    var story = ctx.storyNodeSet && ctx.storyNodeSet.size ? ctx.storyNodeSet : null;
    var storyList = story ? Array.from(story).filter(function (i) { return net.inMain(i); }) : [];
    if (!storyList.length) story = null;
    var maxTries = ctx.maxTries || PAIR_TRIES;

    for (var attempt = 0; attempt < maxTries; attempt++) {
      var m = pickFrom(missions, rng);
      var tm = net.distFrom(m);
      // 起點：離任務站 0–PAIR_MAX_KM 的主分量站
      var S = pickFrom(net.mainNodes, rng);
      if (!(tm.dist[S] <= PAIR_MAX_KM)) {
        // 換一個方法：從 m 的鄰近帶抽
        var near = [];
        for (var q = 0; q < net.mainNodes.length; q++) {
          var x = net.mainNodes[q];
          if (tm.dist[x] <= PAIR_MAX_KM) near.push(x);
        }
        if (!near.length) continue;
        S = pickFrom(near, rng);
      }
      var tS = net.distFrom(S);
      var band = [];
      for (var b = 0; b < net.mainNodes.length; b++) {
        var y = net.mainNodes[b];
        var dy = tS.dist[y];
        if (dy >= PAIR_MIN_KM && dy <= PAIR_MAX_KM) band.push(y);
      }
      if (!band.length) continue;
      var wantStory = bandHasStory(net, tS, story);
      var E = pickFrom(band, rng);
      var direct = tS.dist[E];
      var maxLen = Math.max(direct * DETOUR_RATIO, direct + DETOUR_MIN_EXTRA_KM);
      if (tm.dist[S] + tm.dist[E] > maxLen) continue;
      // S→m→E
      var p = joinPaths(net.pathFromTree(tm, S).reverse(), net.pathFromTree(tm, E));
      var hasStory = story ? anyIn(p, story) : false;
      if (wantStory && !hasStory) {
        // 插入一個故事站 t，兩種順序取較短者
        var tE = net.distFrom(E);
        var best = null;
        for (var s2 = 0; s2 < storyList.length; s2++) {
          var t = storyList[s2];
          var a1 = tS.dist[t] + tm.dist[t] + tm.dist[E]; // S→t→m→E
          var a2 = tm.dist[S] + tm.dist[t] + tE.dist[t]; // S→m→t→E
          var len = Math.min(a1, a2);
          if (len <= maxLen && (!best || len < best.len)) best = { t: t, len: len, order: a1 <= a2 ? 1 : 2 };
        }
        if (!best) continue;
        var tt = net.distFrom(best.t);
        if (best.order === 1) {
          p = joinPaths(joinPaths(net.pathFromTree(tt, S).reverse(), net.pathFromTree(tt, m)), net.pathFromTree(tm, E));
        } else {
          p = joinPaths(joinPaths(net.pathFromTree(tm, S).reverse(), net.pathFromTree(tm, best.t)), net.pathFromTree(tt, E));
        }
        hasStory = true;
      }
      if (S === E) continue;
      var steps = stepsAlong(net, p, STEP_LIMIT_KM);
      if (!(steps <= PAIR_MAX_STEPS)) continue;
      return {
        start: S,
        end: E,
        pathNodes: p,
        distKm: round1(direct),
        pathKm: round1(pathKm(net, p)),
        steps: steps,
        missionNode: m,
        storyPromise: !!(story && hasStory),
        storyRelax: wantStory ? null : 'no-story-in-band',
      };
    }
    return null;
  }

  // ---------- 對局 ----------
  function newGame(net, pair, now, opts) {
    opts = opts || {};
    var pace = Math.min(100000, Math.max(1, Number(opts.pace) || 1));
    var dEnd = net.distFrom(pair.end).dist;
    return {
      v: 1,
      dataVersion: (net.meta && net.meta.version) || '',
      pace: pace,
      hourMs: hourMs(pace),
      start: pair.start,
      end: pair.end,
      cur: pair.start,
      pairDistKm: pair.distKm,
      storyPromise: !!pair.storyPromise,
      money: opts.money != null ? opts.money : START_MONEY,
      buskRemMs: 0,
      lastSeen: now,
      startedAt: now,
      cooldownUntil: now, // 第一次可立刻擲骰
      legs: [],
      route: [pair.start],
      stamps: [{ node: pair.start, t: now, kind: 'start' }],
      candidates: null,
      rollCount: 0,
      banks: {}, // 題庫識別碼 → 'done'（答對，本局不再給報酬）；舊存檔可能有 'failed'，一律視為已結束
      wrong: {}, // 題庫識別碼 → { node: 答錯時的車站, left: 是否已抵達另一站 }；left 為 true 後才能再試
      rev: 0, // 存檔版次（頁面每次寫入 +1，用來偵測另一個分頁已改過對局）
      missionLog: [],
      missionDraw: null,
      earnedBusk: 0,
      earnedMission: 0,
      cityAnswers: {}, // 城市挑戰識別碼 → { node, t, choice, correct, reward }；有紀錄就代表本局已作答，不再給報酬
      earnedCity: 0,
      quizAnswers: {}, // 路線小測驗題目識別碼 → { node, t, choice, correct, reward }；每題一次
      earnedQuiz: 0,
      spent: 0,
      distToEndKm: round1(dEnd[pair.start]),
      over: false,
      outcome: null, // 'arrived' | 'ended'
      endedAt: null,
    };
  }

  /**
   * 街頭表演：依時間戳差累積，餘數保留；時鐘倒退不補發。
   * opts.mode：
   *   'foreground'（頁面可見、迴圈持續執行）：這次與上次的間隔 ≤ FOREGROUND_GAP_MS 時照實累積，不套 12 小時上限；
   *                 間隔更長代表頁面被凍結或裝置休眠，這一段改按離線補發（最多 12 小時）。
   *   'offline'（預設；頁面載入、從背景回到前景）：這一整段最多補 12 小時。
   *   'hidden'（頁面在背景時迴圈被瀏覽器喚醒）：什麼都不做，也不推進計時基準；回到前景時再以 'offline' 一次結算。
   */
  function tickGame(game, now, opts) {
    var mode = (opts && opts.mode) || 'offline';
    var H = game.hourMs;
    if (mode === 'hidden') return { earned: 0, hours: 0, clockBack: false, offline: false, skipped: true };
    if (game.over) {
      game.lastSeen = Math.max(game.lastSeen, now);
      return { earned: 0, hours: 0, clockBack: false, offline: false };
    }
    if (now < game.lastSeen) {
      game.lastSeen = now;
      game.cooldownUntil = Math.min(game.cooldownUntil, now + H);
      return { earned: 0, hours: 0, clockBack: true, offline: false };
    }
    var gap = now - game.lastSeen;
    var offline = !(mode === 'foreground' && gap <= FOREGROUND_GAP_MS);
    var dt = offline ? Math.min(gap, OFFLINE_CAP_HOURS * H) : gap;
    var acc = game.buskRemMs + dt;
    var hours = Math.floor(acc / H);
    game.buskRemMs = acc - hours * H;
    game.lastSeen = now;
    var earned = hours * BUSK_PAY;
    game.money = capMoney(game.money + earned);
    game.earnedBusk = capMoney(game.earnedBusk + earned);
    return { earned: earned, hours: hours, clockBack: false, offline: offline, capped: offline && gap > OFFLINE_CAP_HOURS * H };
  }

  function nextBuskIn(game) {
    return game.hourMs - game.buskRemMs;
  }

  function canRoll(game, now) {
    return !game.over && now >= game.cooldownUntil;
  }

  function cooldownLeft(game, now) {
    return Math.max(0, game.cooldownUntil - now);
  }

  // ---------- 倒數顯示 ----------
  // 規則：同一個數值同一種單位。正式節奏（pace=1）倒數用 mm:ss（≥1 小時用 h:mm:ss），
  // 文字「約 N 分鐘」只在 ≥ 90 秒時出現，不到 90 秒直接寫 mm:ss；
  // 測試加速（pace≠1）一律以真實時間顯示：不到 60 秒用小數秒（「0.9 秒」），更長用 m:ss，絕不出現「約 N 分鐘」。
  var ABOUT_MIN_MS = 90000;
  var LIVE_STEP_MS = 15000; // 讀屏在不到 90 秒時以 15 秒為一格朗讀，避免每秒插話

  function formatClock(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    // 剛好 1 小時顯示 60:00（剛走完一步時），超過 1 小時才用 h:mm:ss
    var h = s > 3600 ? Math.floor(s / 3600) : 0;
    var m = Math.floor((s - h * 3600) / 60), r = s % 60;
    var mm = (m < 10 ? '0' : '') + m, ss = (r < 10 ? '0' : '') + r;
    return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function formatAboutMinutes(ms) {
    var min = Math.round(ms / 60000);
    if (ms <= HOUR_MS_BASE) return '約 ' + min + ' 分鐘';
    var h = Math.floor(min / 60), m = min % 60;
    return '約 ' + h + ' 小時' + (m ? ' ' + m + ' 分鐘' : '');
  }

  /**
   * 等待時間的顯示字串（ms 為真實毫秒）。
   * kind：'clock'（面板倒數、按鈕）｜'text'（說明文字）｜'live'（讀屏，粗略值，變化較少）。
   */
  function formatWait(ms, pace, kind) {
    ms = Math.max(0, Number(ms) || 0);
    var test = Number(pace) !== 1;
    kind = kind || 'clock';
    if (test) {
      if (ms < 60000) {
        if (kind === 'live') return ms > 0 && ms <= LIVE_STEP_MS ? '15 秒內' : (ms > 0 ? Math.ceil(ms / LIVE_STEP_MS) * 15 + ' 秒' : '即將可以');
        return (Math.ceil(ms / 100) / 10).toFixed(1) + ' 秒';
      }
      return formatClock(kind === 'live' ? Math.ceil(ms / LIVE_STEP_MS) * LIVE_STEP_MS : ms);
    }
    if (kind === 'clock') return formatClock(ms);
    if (ms >= ABOUT_MIN_MS) return formatAboutMinutes(ms);
    if (kind === 'live' && ms > 0 && ms <= LIVE_STEP_MS) return '15 秒內';
    return formatClock(kind === 'live' ? Math.min(ABOUT_MIN_MS - 1000, Math.ceil(ms / LIVE_STEP_MS) * LIVE_STEP_MS) : ms);
  }

  /** aria-live 使用的粗粒度動作等待字串。 */
  function liveWait(ms, action, waitFirst, pace) {
    ms = Math.max(0, Number(ms) || 0);
    if (ms <= 0) return waitFirst ? '現在可以擲骰' : '下一筆街頭表演即將入帳';
    if (ms <= LIVE_STEP_MS) return waitFirst ? '15 秒內' + action : action + ' 15 秒內';
    return action + ' ' + formatWait(ms, pace, 'live') + ' 後';
  }

  /** 遊戲 1 小時在這個 pace 下等於幾秒真實時間（最多三位小數）。 */
  function realSecondsPerHour(pace) {
    return Math.round(hourMs(pace)) / 1000;
  }

  /** 測試加速說明；pace=1 回傳空字串。 */
  function paceNote(pace) {
    if (Number(pace) === 1) return '';
    var p = Math.min(100000, Math.max(1, Number(pace) || 1));
    return '測試加速 ×' + p + '：1 小時冷卻＝實際 ' + realSecondsPerHour(p) + ' 秒';
  }

  /** 遊戲小時數的文字；測試加速時附上實際秒數。 */
  function formatGameHours(h, pace) {
    if (Number(pace) === 1) return h + ' 小時';
    return h + ' 遊戲小時（測試加速：實際 ' + Math.round(h * hourMs(pace)) / 1000 + ' 秒）';
  }

  function weightedTake(pool, weightOf, rng) {
    var total = 0;
    for (var i = 0; i < pool.length; i++) total += weightOf(pool[i]);
    var r = rng() * total;
    for (var j = 0; j < pool.length; j++) {
      r -= weightOf(pool[j]);
      if (r < 0) return j;
    }
    return pool.length - 1;
  }

  /**
   * 題庫在車站 v 能不能作答：答對過（'done'，或舊存檔的 'failed'）就整局不行；
   * 答錯後，要先抵達一個與答錯時不同的車站（left 為 true）才能再試。
   */
  function bankOpenAt(game, bank, v) {
    if (game.banks[bank]) return false;
    var w = game.wrong && game.wrong[bank];
    if (w && !w.left && w.node === v) return false;
    return true;
  }

  /** 走到車站 v 時是否還有能作答的題庫（有 missionIndex 時看題庫；只有 missionNodeSet 時視為有）。 */
  function hasOpenMission(game, ctx, v) {
    if (ctx.missionIndex && ctx.missionIndex.byNode) {
      var list = ctx.missionIndex.byNode.get(v) || [];
      for (var i = 0; i < list.length; i++) if (bankOpenAt(game, list[i].bank, v)) return true;
      return false;
    }
    return setHas(ctx.missionNodeSet, v);
  }

  /** 保留任務候選位要放的站；沒有符合的回傳 null。 */
  function missionSlotNode(game, ctx, afford, dEnd, here) {
    var best = null;
    for (var i = 0; i < afford.length; i++) {
      var v = afford[i];
      if (!(dEnd[v] <= here + MISSION_SLACK_KM)) continue;
      if (!hasOpenMission(game, ctx, v)) continue;
      if (best === null || dEnd[v] < dEnd[best] || (dEnd[v] === dEnd[best] && v < best)) best = v;
    }
    return best;
  }

  /**
   * 擲出三個候選。規則：
   *  可達＝路徑 ≤200 公里且不是現在站；負擔得起＝車資 ≤ 手頭旅費；
   *  優先排除本局已蓋章的站（排除後若為空才放行，候選不足時也用已蓋章的站補）；
   *  終點負擔得起就必含終點；否則集合裡有更近終點的站，就至少一個更近；
   *  保留任務候選位：負擔得起、本局題庫尚未結束、離終點不比現在站多出 30 公里以上的任務站存在時，
   *  必含其中離終點最近的一站（已是終點或已被選入就不重複佔位）；
   *  其餘隨機補，有任務或故事的站權重 2；最後打亂順序。
   */
  function roll(net, game, ctx, rng) {
    ctx = ctx || {};
    if (game.candidates) return { ok: true, candidates: game.candidates, repeated: true };
    if (game.over) return { ok: false, reason: 'over' };
    if (ctx.now != null && !canRoll(game, ctx.now)) return { ok: false, reason: 'cooldown', waitMs: cooldownLeft(game, ctx.now) };
    var cur = game.cur;
    var tc = net.dijkstra(cur, STEP_LIMIT_KM);
    var dEnd = net.distFrom(game.end).dist;
    var reach = [];
    for (var i = 0; i < tc.dist.length; i++) if (i !== cur && tc.dist[i] <= STEP_LIMIT_KM) reach.push(i);
    if (!reach.length) return { ok: false, reason: 'noroute' };
    var cheapest = Infinity;
    var afford = [];
    reach.forEach(function (v) {
      var f = fare(tc.dist[v]);
      if (f < cheapest) cheapest = f;
      if (f <= game.money) afford.push(v);
    });
    if (!afford.length) return { ok: false, reason: 'broke', cheapestFare: cheapest };

    var stamped = new Set(game.stamps.map(function (s) { return s.node; }));
    var fresh = afford.filter(function (v) { return !stamped.has(v); });
    var stale = afford.filter(function (v) { return stamped.has(v); });
    var pool = fresh.length ? fresh : afford.slice();
    var backup = fresh.length ? stale : [];
    var here = dEnd[cur];
    var isCloser = function (v) { return dEnd[v] < here; };
    var weightOf = function (v) { return setHas(ctx.missionNodeSet, v) || setHas(ctx.storyNodeSet, v) ? 2 : 1; };

    var chosen = [];
    var take = function (list, v) {
      [pool, backup].forEach(function (l) {
        var k = l.indexOf(v);
        if (k >= 0) l.splice(k, 1);
      });
      chosen.push(v);
    };
    if (afford.indexOf(game.end) >= 0) {
      take(pool, game.end);
    } else {
      var closerPool = pool.filter(isCloser);
      var closerBackup = backup.filter(isCloser);
      if (closerPool.length) take(pool, closerPool[weightedTake(closerPool, weightOf, rng)]);
      else if (closerBackup.length) take(backup, closerBackup[weightedTake(closerBackup, weightOf, rng)]);
    }
    // 保留任務候選位：本局題庫尚未結束、負擔得起、離終點不比現在多 MISSION_SLACK_KM 的任務站，取離終點最近者
    var ms = missionSlotNode(game, ctx, afford, dEnd, here);
    if (ms != null && chosen.indexOf(ms) < 0) take(pool, ms);
    while (chosen.length < 3 && pool.length) take(pool, pool[weightedTake(pool, weightOf, rng)]);
    while (chosen.length < 3 && backup.length) take(backup, backup[weightedTake(backup, weightOf, rng)]);
    // 打亂順序，讓保底的那一站不總是在第一個
    for (var s = chosen.length - 1; s > 0; s--) {
      var j = Math.floor(rng() * (s + 1));
      var tmp = chosen[s]; chosen[s] = chosen[j]; chosen[j] = tmp;
    }
    game.candidates = chosen.map(function (v) {
      var km = tc.dist[v];
      return {
        node: v,
        km: round1(km),
        fare: fare(km),
        toEndKm: round1(dEnd[v]),
        closer: dEnd[v] < here,
        isEnd: v === game.end,
        stamped: stamped.has(v),
        mission: hasOpenMission(game, ctx, v),
        story: setHas(ctx.storyNodeSet, v),
        path: net.pathFromTree(tc, v),
      };
    });
    game.rollCount++;
    return { ok: true, candidates: game.candidates, repeated: false };
  }

  function choose(net, game, candIdx, now) {
    if (game.over) return { ok: false, reason: 'over' };
    var cands = game.candidates;
    if (!cands || !cands[candIdx]) return { ok: false, reason: 'nocandidate' };
    var c = cands[candIdx];
    if (c.fare > game.money) return { ok: false, reason: 'broke' };
    var leg = { from: game.cur, to: c.node, km: c.km, fare: c.fare, path: c.path, t: now };
    game.money -= c.fare;
    game.spent = capMoney(game.spent + c.fare);
    game.legs.push(leg);
    game.route.push(c.node);
    game.cur = c.node;
    var won = c.node === game.end;
    if (!game.stamps.some(function (s) { return s.node === c.node; })) {
      game.stamps.push({ node: c.node, t: now, kind: won ? 'end' : 'pass' });
    } else if (won) {
      game.stamps.forEach(function (s) { if (s.node === c.node) s.kind = 'end'; });
    }
    game.cooldownUntil = now + game.hourMs;
    game.candidates = null;
    game.missionDraw = null;
    // 抵達與答錯時不同的車站，答錯的題庫就可以再試
    if (game.wrong) Object.keys(game.wrong).forEach(function (b) { if (game.wrong[b].node !== c.node) game.wrong[b].left = true; });
    game.distToEndKm = round1(net.distFrom(game.end).dist[c.node]);
    if (won) {
      game.over = true;
      game.outcome = 'arrived';
      game.endedAt = now;
      game.distToEndKm = 0;
    }
    return { ok: true, leg: leg, won: won };
  }

  // ---------- 候選卡說明（離終點不會更近的站，為什麼值得選） ----------
  /** 車站所屬路線名（不含銜接孤島用的其他鐵道連接段），依鄰接順序、不重複。 */
  function linesAtNode(net, i) {
    var seen = [];
    net.adj[i].forEach(function (a) {
      if (a[3] === 1) return;
      var nm = net.lines[a[2]];
      if (nm && seen.indexOf(nm) < 0) seen.push(nm);
    });
    return seen;
  }
  /** 沿路徑要換幾次路線（相鄰兩站取最短的那條邊；連接段也算一條路線）。 */
  function pathLineChanges(net, p) {
    var changes = 0, prev = null;
    for (var k = 1; k < p.length; k++) {
      var best = null, ad = net.adj[p[k - 1]];
      for (var q = 0; q < ad.length; q++) if (ad[q][0] === p[k] && (best === null || ad[q][1] < best[1])) best = ad[q];
      if (!best) continue;
      var ln = best[3] === 1 ? 'link:' + best[2] : best[2];
      if (prev !== null && ln !== prev) changes++;
      prev = ln;
    }
    return changes;
  }
  var HUB_LINES = 3;
  /**
   * 候選 k 若「離終點不會更近」（不是終點、也不是更近的站），列出依實際資料成立的好處；
   * 都不成立時給中性句。bookNodeIds：戳章冊裡已有戳章的車站 id（含本局）。
   * 回傳 { codes: [...], reasons: [...], neutral: 字串或 null }；更近站或終點回傳 null。
   */
  function detourReasons(net, game, cands, k, bookNodeIds) {
    var c = cands && cands[k];
    if (!c || c.isEnd || c.closer) return null;
    var codes = [], reasons = [];
    var add = function (code, text) { codes.push(code); reasons.push(text); };
    if (c.mission) add('mission', '有見聞任務，答對可多得旅費');
    if (c.story) add('story', '附近有 Listmap 公開故事');
    var others = cands.filter(function (x, j) { return j !== k; });
    if (others.length && others.every(function (x) { return c.fare < x.fare; })) add('cheap', '這次候選裡車資最便宜');
    var inBook = bookNodeIds && typeof bookNodeIds.has === 'function' && bookNodeIds.has(net.nodes[c.node].id);
    if (!c.stamped && !inBook) add('new', '戳章冊裡還沒有這一站');
    var ch = pathLineChanges(net, c.path || [game.cur, c.node]);
    if (ch === 0 && others.some(function (x) { return pathLineChanges(net, x.path || [game.cur, x.node]) > 0; })) add('direct', '同一條路線直達，不用換線');
    var nLines = linesAtNode(net, c.node).length;
    if (nLines >= HUB_LINES) add('hub', '轉乘站，可接 ' + nLines + ' 條路線');
    var neutral = null;
    if (!codes.length) {
      neutral = c.stamped
        ? '繞路也算旅行：這站本局蓋過了，不會多一枚戳章，但這一小時照樣有街頭表演收入。'
        : '繞路也算旅行：多蓋一枚戳章、多一小時街頭表演收入。';
    }
    return { codes: codes, reasons: reasons, neutral: neutral };
  }

  // ---------- 任務 ----------
  function buildMissionIndex(net, json) {
    var list = Array.isArray(json) ? json : (json && json.missions) || [];
    var byId = new Map();
    var byNode = new Map();
    list.forEach(function (m) {
      byId.set(m.id, m);
      (m.nodes || []).forEach(function (id) {
        var i = net.idIndex.get(id);
        if (i === undefined) return;
        if (!byNode.has(i)) byNode.set(i, []);
        byNode.get(i).push(m);
      });
    });
    return { list: list, byId: byId, byNode: byNode, nodeSet: new Set(byNode.keys()) };
  }

  /**
   * 目前這次停留的任務。同一次停留只抽一題（存在 game.missionDraw）。
   * 從這站能作答的題庫裡抽（含答錯後已離開過的題庫：可能換一題，題庫只有一題時同題再出）。
   * 回傳 null 表示這次停留沒有可作答的題；原因用 missionStatus() 查。
   */
  function missionFor(game, missionIndex, rng) {
    if (game.over || !missionIndex) return null;
    var step = game.legs.length;
    var draw = game.missionDraw;
    if (draw && draw.qid && !missionIndex.byId.get(draw.qid)) draw = null; // 題庫換版後找不到該題：重抽
    if (!draw || draw.step !== step || draw.node !== game.cur) {
      var all = missionIndex.byNode.get(game.cur) || [];
      var open = all.filter(function (m) { return bankOpenAt(game, m.bank, game.cur); });
      draw = { step: step, node: game.cur, qid: open.length ? pickFrom(open, rng).id : null, answered: false, result: null };
      game.missionDraw = draw;
    }
    if (!draw.qid) return null;
    return { mission: missionIndex.byId.get(draw.qid), answered: draw.answered, result: draw.result };
  }

  /** 這站任務的狀態（給畫面說明）：'none' 沒有題庫｜'open' 可作答｜'retry-after-move' 答錯、走到下一站後可再試｜'done' 都答對過了。 */
  function missionStatus(game, missionIndex) {
    var all = (missionIndex && missionIndex.byNode.get(game.cur)) || [];
    if (!all.length) return 'none';
    var blocked = false, open = false;
    all.forEach(function (m) {
      if (bankOpenAt(game, m.bank, game.cur)) open = true;
      else if (!game.banks[m.bank]) blocked = true;
    });
    return open ? 'open' : blocked ? 'retry-after-move' : 'done';
  }

  function answerMission(game, missionIndex, choiceIdx, now) {
    var draw = game.missionDraw;
    if (game.over || !draw || !draw.qid || draw.answered || draw.node !== game.cur) return { ok: false, reason: 'nomission' };
    var m = missionIndex.byId.get(draw.qid);
    if (!m || !bankOpenAt(game, m.bank, game.cur)) return { ok: false, reason: 'bankclosed' };
    var correct = choiceIdx === m.answer;
    var reward = correct ? m.reward : 0; // 答錯不扣既有旅費，這次也不給報酬
    game.money = capMoney(game.money + reward);
    game.earnedMission = capMoney(game.earnedMission + reward);
    if (!game.wrong) game.wrong = {};
    if (correct) {
      game.banks[m.bank] = 'done';
      delete game.wrong[m.bank];
    } else {
      game.wrong[m.bank] = { node: game.cur, left: false };
    }
    game.missionLog.push({ qid: m.id, bank: m.bank, node: game.cur, t: now, correct: correct, reward: reward });
    draw.answered = true;
    draw.result = { correct: correct, reward: reward };
    return { ok: true, correct: correct, reward: reward, answer: m.answer, explain: m.explain, retryAfterMove: !correct };
  }

  // ---------- 城市介紹與挑戰 ----------
  function buildCityIndex(net, json) {
    var list = Array.isArray(json) ? json : (json && json.cities) || [];
    var byId = new Map();
    var byNode = new Map();
    var challengeById = new Map();
    list.forEach(function (c) {
      byId.set(c.id, c);
      (c.nodes || []).forEach(function (id) {
        var i = net.idIndex.get(id);
        if (i !== undefined) byNode.set(i, c);
      });
      (c.challenges || []).forEach(function (q) { challengeById.set(q.id, { challenge: q, city: c }); });
    });
    return { list: list, byId: byId, byNode: byNode, challengeById: challengeById };
  }

  function cityFor(game, cityIndex) {
    return (cityIndex && cityIndex.byNode.get(game.cur)) || null;
  }

  /** 本局對某題城市挑戰的作答紀錄；沒作答過（或舊存檔沒有這個欄位）回傳 null。 */
  function cityAnswerOf(game, id) {
    var a = game.cityAnswers;
    return isObj(a) && Object.prototype.hasOwnProperty.call(a, id) ? a[id] : null;
  }

  function cityChallengesFor(game, cityIndex) {
    var city = cityFor(game, cityIndex);
    return ((city && city.challenges) || []).map(function (q) {
      var r = cityAnswerOf(game, q.id);
      return { challenge: q, status: !r ? 'open' : r.correct ? 'correct' : 'wrong', result: r };
    });
  }

  /** 回答城市挑戰。不看 canRoll，所以冷卻中也能作答；只能答目前這站的題目，每題整局只作答一次。 */
  function answerCityChallenge(game, cityIndex, challengeId, choiceIdx, now) {
    if (game.over) return { ok: false, reason: 'over' };
    var hit = cityIndex && cityIndex.challengeById.get(challengeId);
    if (!hit || cityFor(game, cityIndex) !== hit.city) return { ok: false, reason: 'nochallenge' };
    if (cityAnswerOf(game, challengeId)) return { ok: false, reason: 'done' };
    var q = hit.challenge;
    if (!isIdx(q.options.length, choiceIdx)) return { ok: false, reason: 'badchoice' };
    var correct = choiceIdx === q.answer;
    var reward = correct ? q.reward : 0; // 答錯不扣既有旅費
    game.money = capMoney(game.money + reward);
    game.earnedCity = capMoney((game.earnedCity || 0) + reward);
    if (!isObj(game.cityAnswers)) game.cityAnswers = {};
    game.cityAnswers[challengeId] = { node: game.cur, t: now, choice: choiceIdx, correct: correct, reward: reward };
    return { ok: true, correct: correct, reward: reward, answer: q.answer, explain: q.explain };
  }

  // ---------- 冷卻保底：車站小檔案與路線小測驗 ----------
  // 沒有城市介紹或見聞任務的車站，冷卻時也有東西可讀（小檔案）、可玩（小測驗）。
  // 全部由結構化資料（維基資料都道府縣廳所在地、國土地理院面積、国土数値情報路網與行政區域界線）推出，句子由 Listmap 自行撰寫。
  var QUIZ_REWARD = 40; // 答對一題的旅費
  var QUIZ_PER_STOP = 3; // 每次停留（到站）抽幾題
  var QUIZ_PAID_MAX = 10; // 整局最多幾題給旅費（合計最多 400）
  var QUIZ_TYPES = [1, 2, 3, 4, 5]; // 1 都道府縣廳所在地｜2 陸地交界的都道府縣｜3 線名｜4 相鄰站｜5 方位
  var QUIZ_BACKUP_TYPES = [6]; // 前五型湊不滿 QUIZ_PER_STOP 題時才出：6 直線距離最近的站
  // 題型 3：錯誤選項的線，整條線（含連接段的端點）在題目車站這個距離內不得有任何車站。
  // 路網資料的線名是鐵道資料登載的路線名，和車站實際掛的營運系統名（例如山手線、横須賀線、総武線快速）可能不同；
  // 離得夠遠，才不會把現實裡其實會停這站的線當成錯誤選項。
  var QUIZ_LINE_FAR_KM = 50;
  // 題型 4：錯誤選項的站，和題目車站的直線距離範圍；另外不得在任何經過本站的線上（避開快車、特急的下一站）。
  var QUIZ_NEIGHBOR_MIN_KM = 10;
  var QUIZ_NEIGHBOR_MAX_KM = 150;
  // 題型 6：正解站的距離範圍，以及錯誤選項至少要比正解遠多少（倍數與公里都要達到）
  var QUIZ_NEAR_MIN_KM = 10, QUIZ_NEAR_MAX_KM = 100, QUIZ_NEAR_FAR_MAX_KM = 300, QUIZ_NEAR_RATIO = 2, QUIZ_NEAR_GAP_KM = 30;
  var DOSSIER_STORY_MAX_KM = 300;
  var FALLBACK_CHECKED = '2026-12-03';
  var QUIZ_ID_RE = /^gq-(\d{1,7})-([0-2])-([1-6])$/;
  var SRC_N02 = { label: '国土数値情報 鉄道データ N02-2025（国土交通省；Listmap 加工的遊戲路網資料）', url: 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html', license: '創用 CC 姓名標示 4.0 國際', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
  var SRC_N03 = { label: '国土数値情報 行政區域資料 N03-2026（国土交通省；經 Listmap 簡化的都道府縣界線，用來判斷站所屬都道府縣與陸地交界；簡化後的界線不是国土交通省發布的版本）', url: 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html', license: '創用 CC 姓名標示 4.0 國際', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
  var SRC_GSI = { label: '出典：国土地理院ウェブサイト（令和8年全国都道府県市区町村別面積調，2026 年 7 月 1 日時點；https://www.gsi.go.jp/KOKUJYOHO/MENCHO/backnumber/R8_07_sanko.pdf ）。面積四捨五入到整數，由 Listmap 加工', url: 'https://www.gsi.go.jp/KOKUJYOHO/MENCHO-title.htm', license: '国土地理院コンテンツ利用規約（公共資料利用規約第 1.0 版）', licenseUrl: 'https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html' };
  var WIKIDATA_LICENSE_URL = 'https://www.wikidata.org/wiki/Wikidata:Licensing';
  var DIRS = { n: { name: '北', axis: 'lat', sign: 1 }, s: { name: '南', axis: 'lat', sign: -1 }, e: { name: '東', axis: 'lng', sign: 1 }, w: { name: '西', axis: 'lng', sign: -1 } };

  function fmtInt(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function src(base, checked) {
    return { label: base.label, url: base.url, license: base.license, licenseUrl: base.licenseUrl, checked: checked || FALLBACK_CHECKED };
  }
  function wikidataSrc(label, qid) {
    return { label: '維基資料：' + label + '（' + qid + '）', url: 'https://www.wikidata.org/wiki/' + qid, license: 'CC0', licenseUrl: WIKIDATA_LICENSE_URL, checked: FALLBACK_CHECKED };
  }
  function prefShapeOk(p) {
    return isObj(p) && /^Q\d+$/.test(p.qid) && isStr(p.zh, 10) && p.zh && isObj(p.capital) && /^Q\d+$/.test(p.capital.qid) && isStr(p.capital.zh, 20) && p.capital.zh &&
      (p.capital.note === undefined || (isStr(p.capital.note, 60) && p.capital.note)) &&
      (p.capital.noteSource === undefined || (isObj(p.capital.noteSource) && isStr(p.capital.noteSource.label, 60) && /^https:\/\//.test(p.capital.noteSource.url))) &&
      /^[都道府縣]廳$/.test(p.office) && p.office.charAt(0) === p.zh.slice(-1) &&
      (p.areaKm2 === null || (isFin(p.areaKm2) && p.areaKm2 > 0)) && isBool(p.areaRef) &&
      Array.isArray(p.neighbors) && Array.isArray(p.neighborsAll) && isStr(p.region, 20);
  }
  /** 都道府縣廳所在地的顯示名；有補充說明（例如日文正式名稱）就接在括號裡。 */
  function capitalText(p) {
    return p.capital.zh + (p.capital.note ? '（' + p.capital.note + '）' : '');
  }

  /**
   * 準備小檔案與小測驗要用的索引。prefectures／stationPrefectures 載入失敗或格式不符時傳 null，
   * 此時 prefOk 為 false：小檔案與小測驗只用路網資料（不出都道府縣題）。
   */
  function buildFallbackContext(net, prefJson, stationPrefJson) {
    var n = net.nodes.length;
    var prefs = null, stationPref = new Array(n).fill(-1);
    var ok = !!(prefJson && Array.isArray(prefJson.prefectures) && prefJson.prefectures.length === 47 && prefJson.prefectures.every(prefShapeOk) &&
      stationPrefJson && Array.isArray(stationPrefJson.pref) && stationPrefJson.pref.length === n);
    var zhIndex = new Map();
    if (ok) {
      prefs = prefJson.prefectures;
      prefs.forEach(function (p, i) { zhIndex.set(p.zh, i); });
      ok = prefs.every(function (p) {
        return p.neighbors.concat(p.neighborsAll).every(function (z) { return zhIndex.has(z); }) &&
          p.neighbors.every(function (z) { return p.neighborsAll.indexOf(z) >= 0; });
      });
    }
    if (ok) stationPref = stationPrefJson.pref.map(function (v) { return isIdx(47, v) ? v : -1; });
    else prefs = null;
    var prefCount = new Array(47).fill(0);
    stationPref.forEach(function (v) { if (v >= 0) prefCount[v]++; });
    // 只看一般邊（旗標 0），與 linesAtNode 一致；adjAll 含連接段，出相鄰站題時一併避開
    var lines0 = [], nbr0 = [], adjAll = [], linesAny = [];
    var lineNodes = new Map();
    var lineNodesAny = new Map(); // 線名 → 這條線所有邊（含旗標 1 的連接段）的端點
    for (var i = 0; i < n; i++) {
      var ls = [], nb = [], aa = new Set(), la = new Set();
      net.adj[i].forEach(function (a) {
        var nm = net.lines[a[2]];
        aa.add(a[0]);
        la.add(nm);
        if (!lineNodesAny.has(nm)) lineNodesAny.set(nm, new Set());
        lineNodesAny.get(nm).add(i);
        if (a[3] === 1) return;
        if (ls.indexOf(nm) < 0) ls.push(nm);
        nb.push({ node: a[0], line: nm });
        if (!lineNodes.has(nm)) lineNodes.set(nm, new Set());
        lineNodes.get(nm).add(i);
      });
      lines0.push(ls);
      nbr0.push(nb);
      adjAll.push(aa);
      linesAny.push(la);
    }
    // 線名在 network.json 的 lines 裡不重複（測試守門），所以同一個線名就是同一條線。
    // 日後若加入私鐵、地下鐵，會出現不同業者的同名線（東西線、1号線、本線），題型 3、4 要改成以「業者＋線名」區分。
    var lineList = Array.from(lineNodes.keys());
    // 1 度見方的格子，找附近車站用
    var grid = new Map();
    net.nodes.forEach(function (nd) {
      var k = Math.floor(nd.lat) + ':' + Math.floor(nd.lng);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(nd.idx);
    });
    return {
      net: net, prefOk: ok, prefs: prefs, stationPref: stationPref, prefCount: prefCount, zhIndex: zhIndex,
      lines0: lines0, nbr0: nbr0, adjAll: adjAll, linesAny: linesAny, lineNodes: lineNodes, lineNodesAny: lineNodesAny, lineList: lineList, grid: grid,
      cache: new Map(),
    };
  }

  /** 離 node 在 [minKm, maxKm] 內的車站，依距離排序：[{ i, km }]。 */
  function nearbyNodes(ctx, node, minKm, maxKm) {
    var net = ctx.net, nd = net.nodes[node], out = [];
    var dLat = Math.ceil(maxKm / 111) + 1;
    var dLng = Math.ceil(maxKm / (111 * Math.max(0.2, Math.cos(nd.lat * Math.PI / 180)))) + 1;
    var la = Math.floor(nd.lat), lo = Math.floor(nd.lng);
    for (var y = la - dLat; y <= la + dLat; y++) {
      for (var x = lo - dLng; x <= lo + dLng; x++) {
        var cell = ctx.grid.get(y + ':' + x);
        if (!cell) continue;
        for (var k = 0; k < cell.length; k++) {
          var j = cell[k];
          if (j === node) continue;
          var o = net.nodes[j];
          var km = haversineKm(nd.lat, nd.lng, o.lat, o.lng);
          if (km >= minKm && km <= maxKm) out.push({ i: j, km: km });
        }
      }
    }
    out.sort(function (a, b) { return a.km - b.km || a.i - b.i; });
    return out;
  }

  function prefOfNode(ctx, node) {
    var v = ctx.prefOk ? ctx.stationPref[node] : -1;
    return v >= 0 ? ctx.prefs[v] : null;
  }

  /**
   * 車站小檔案（保底文章）。storyHint：頁面算好的最近公開故事 { km }（300 公里內；沒有就傳 null）。
   * 回傳 { prefecture, sentences: [句子], text, sources: [{ label, url, license, licenseUrl, checked }], note }。
   * 不寫線名與相鄰站名（小測驗會考），只寫數字。
   */
  function dossierFor(ctx, node, storyHint) {
    var net = ctx.net, nd = net.nodes[node];
    var p = prefOfNode(ctx, node);
    var s = [];
    var coord = '座標約北緯 ' + nd.lat.toFixed(2) + ' 度、東經 ' + nd.lng.toFixed(2) + ' 度';
    var sources = [];
    if (p) {
      s.push('「' + nd.name + '」這一站位在' + p.zh + '，' + coord + '。');
      s.push('依維基資料，' + p.zh + '的' + p.office + '所在地是' + capitalText(p) + '。');
      if (p.areaKm2 !== null) {
        s.push('依國土地理院 2026 年 7 月 1 日的面積調，' + p.zh + '面積約 ' + fmtInt(p.areaKm2) + ' 平方公里' + (p.areaRef ? '（部分邊界未定，官方列為參考值）' : '') + '。');
      }
      if (p.neighbors.length) {
        s.push('和' + p.zh + '有陸地交界的都道府縣有' + p.neighbors.slice(0, 6).join('、') + (p.neighbors.length > 6 ? '等 ' + p.neighbors.length + ' 個' : '') +
          '。（依行政區域界線資料判斷；只隔海或靠橋相連的不算）');
      }
      sources.push(wikidataSrc(p.zh, p.qid), wikidataSrc(p.capital.zh, p.capital.qid));
      if (p.capital.noteSource) sources.push(src({ label: p.capital.noteSource.label, url: p.capital.noteSource.url, license: '只用來核對事實，未引用原文', licenseUrl: '' }));
      if (p.areaKm2 !== null) sources.push(src(SRC_GSI));
    } else {
      s.push('「' + nd.name + '」這一站' + coord + '。');
      s.push(ctx.prefOk
        ? '這一站很靠近都道府縣的交界，或在界線資料範圍外；這份界線資料比較粗，為了不標錯，這裡不寫它屬於哪個都道府縣。'
        : '都道府縣資料這次沒有載入，小檔案先只寫路網資料裡的內容。');
    }
    var nLines = ctx.lines0[node].length;
    var nNbr = new Set(ctx.nbr0[node].map(function (x) { return x.node; })).size;
    s.push('在這個遊戲的路網資料裡，有 ' + nLines + ' 條線經過這一站，連到 ' + nNbr + ' 個相鄰車站。');
    if (storyHint && isFin(storyHint.km) && storyHint.km <= DOSSIER_STORY_MAX_KM) {
      s.push('離這一站最近的 Listmap 公開故事，地標在約 ' + round1(storyHint.km) + ' 公里外，可以從下方連結打開。');
    }
    s.push('讀完可以玩下面的路線小測驗，題目都由這份小檔案與遊戲的路網資料出題。');
    sources.push(src(SRC_N02));
    if (ctx.prefOk) sources.push(src(SRC_N03));
    return {
      prefecture: p ? p.zh : null,
      sentences: s,
      text: s.join(''),
      sources: sources,
      note: '小檔案由資料自動整理，句子為 Listmap 自行撰寫。',
    };
  }

  function seededRng(game, parts) {
    return makeRng(hashStr(String(game.startedAt) + '|' + parts.join('|')) || 1);
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /** 依序從各個池子補足 k 個不重複的值（每個池子先洗牌）。 */
  function takeFromPools(pools, k, rng, ok) {
    var out = [];
    for (var p = 0; p < pools.length && out.length < k; p++) {
      var pool = shuffle(pools[p], rng);
      for (var i = 0; i < pool.length && out.length < k; i++) {
        if (out.indexOf(pool[i]) < 0 && (!ok || ok(pool[i], out))) out.push(pool[i]);
      }
    }
    return out.length === k ? out : null;
  }
  function makeOptions(correct, wrong, rng) {
    var opts = shuffle([correct].concat(wrong), rng);
    return { options: opts, answer: opts.indexOf(correct) };
  }

  /** 題型 3 用：每條線（含連接段的端點）離 node 最近的車站距離（公里）；只算到 capKm，超過記 Infinity。結果快取在 ctx。 */
  function lineNearestKm(ctx, node) {
    var key = 'lk|' + node;
    if (ctx.cache.has(key)) return ctx.cache.get(key);
    var net = ctx.net, nd = net.nodes[node], out = new Map();
    ctx.lineNodesAny.forEach(function (set, nm) {
      var best = Infinity;
      set.forEach(function (j) {
        if (best === 0) return;
        var o = net.nodes[j];
        var d = j === node ? 0 : haversineKm(nd.lat, nd.lng, o.lat, o.lng);
        if (d < best) best = d;
      });
      out.set(nm, best);
    });
    ctx.cache.set(key, out);
    return out;
  }

  var QUIZ_GEN = {
    // 1 都道府縣廳所在地
    1: function (ctx, node, rng) {
      var p = prefOfNode(ctx, node);
      if (!p) return null;
      var others = ctx.prefs.filter(function (x) { return x !== p && x.capital.qid !== p.capital.qid && x.capital.zh !== p.capital.zh; });
      var same = others.filter(function (x) { return x.region === p.region; });
      var rest = others.filter(function (x) { return x.region !== p.region; });
      var pick = takeFromPools([same, rest], 2, rng, function (x, got) { return got.every(function (g) { return g.capital.zh !== x.capital.zh; }); });
      if (!pick) return null;
      var o = makeOptions(p.capital.zh, pick.map(function (x) { return x.capital.zh; }), rng);
      return {
        prompt: '依維基資料，' + p.zh + '的' + p.office + '所在地是哪裡？',
        options: o.options, answer: o.answer,
        explain: '依維基資料記載的都道府縣廳所在地，' + p.zh + '的' + p.office + '所在地是' + capitalText(p) + '；' +
          pick.map(function (x) { return capitalText(x) + '是' + x.zh + '的' + x.office + '所在地'; }).join('、') + '。',
        sources: [wikidataSrc(p.zh, p.qid), wikidataSrc(p.capital.zh, p.capital.qid)],
        pref: p.zh,
      };
    },
    // 2 陸地交界的都道府縣（正解只取陸地相鄰；干擾答案避開「維基資料 P47 ∪ 陸地相鄰」，連隔海相鄰的也不當錯誤選項）
    2: function (ctx, node, rng) {
      var p = prefOfNode(ctx, node);
      if (!p || !p.neighbors.length) return null;
      var right = p.neighbors[Math.floor(rng() * p.neighbors.length)];
      var bad = ctx.prefs.filter(function (x) { return x !== p && p.neighborsAll.indexOf(x.zh) < 0; });
      var same = bad.filter(function (x) { return x.region === p.region; });
      var rest = bad.filter(function (x) { return x.region !== p.region; });
      var pick = takeFromPools([same, rest], 2, rng);
      if (!pick) return null;
      var o = makeOptions(right, pick.map(function (x) { return x.zh; }), rng);
      return {
        prompt: '下面哪一個都道府縣和' + p.zh + '有陸地交界？',
        options: o.options, answer: o.answer,
        explain: '依行政區域界線資料（N03-2026，經 Listmap 簡化），' + p.zh + '和' + right + '有陸地交界；' + pick.map(function (x) { return x.zh; }).join('、') + '都沒有和' + p.zh + '陸地交界。',
        sources: [src(SRC_N03)],
        pref: p.zh,
      };
    },
    // 3 線名：錯誤選項的線，整條線在 QUIZ_LINE_FAR_KM 內沒有任何車站；挑不出兩條就不出這題
    3: function (ctx, node, rng) {
      var mine = ctx.lines0[node];
      if (!mine.length) return null;
      var right = mine[Math.floor(rng() * mine.length)];
      var far = lineNearestKm(ctx, node);
      var ok = function (nm) { return !ctx.linesAny[node].has(nm) && far.get(nm) >= QUIZ_LINE_FAR_KM; };
      var cand = ctx.lineList.filter(ok);
      // 先從比較近（看起來合理）的線挑，再從其餘的線挑
      var near = cand.filter(function (nm) { return far.get(nm) <= 3 * QUIZ_LINE_FAR_KM; });
      var pick = takeFromPools([near, cand], 2, rng);
      if (!pick) return null;
      var o = makeOptions(right, pick, rng);
      var name = ctx.net.nodes[node].name;
      return {
        prompt: '在這個遊戲的路網資料裡（鐵道資料登載的路線名，和車站實際掛的營運系統名可能不同），下面哪一條線有經過「' + name + '」？',
        options: o.options, answer: o.answer,
        explain: '在這個遊戲的路網資料裡，經過「' + name + '」的線有' + mine.join('、') + '；' + pick.join('、') + '沒有經過這一站，離這一站 ' + QUIZ_LINE_FAR_KM + ' 公里內也都沒有車站。',
        sources: [src(SRC_N02)],
        line: right,
      };
    },
    // 4 相鄰站：錯誤選項的站 (a) 和本站在任何線上都不相鄰 (b) 不在任何經過本站的線上
    //   (c) 直線距離 QUIZ_NEIGHBOR_MIN_KM..QUIZ_NEIGHBOR_MAX_KM (d) 站名本體和本站、所有相鄰站都不同
    4: function (ctx, node, rng) {
      var nb = ctx.nbr0[node];
      if (!nb.length) return null;
      var net = ctx.net;
      var e = nb[Math.floor(rng() * nb.length)];
      var onLine = [];
      nb.forEach(function (x) { if (x.line === e.line && onLine.indexOf(x.node) < 0) onLine.push(x.node); });
      var avoid = new Set([baseName(net.nodes[node].name)]);
      ctx.adjAll[node].forEach(function (v) { avoid.add(baseName(net.nodes[v].name)); });
      var myLines = [];
      ctx.linesAny[node].forEach(function (nm) { myLines.push(ctx.lineNodesAny.get(nm)); });
      var ok = function (v) {
        return v !== node && !ctx.adjAll[node].has(v) && !avoid.has(baseName(net.nodes[v].name)) &&
          myLines.every(function (set) { return !set.has(v); });
      };
      var cand = nearbyNodes(ctx, node, QUIZ_NEIGHBOR_MIN_KM, QUIZ_NEIGHBOR_MAX_KM).filter(function (x) { return ok(x.i); });
      var near = cand.filter(function (x) { return x.km <= 4 * QUIZ_NEIGHBOR_MIN_KM; }).map(function (x) { return x.i; });
      var pick = takeFromPools([near, cand.map(function (x) { return x.i; })], 2, rng, function (v, got) {
        return got.every(function (g) { return baseName(net.nodes[g].name) !== baseName(net.nodes[v].name); });
      });
      if (!pick) return null;
      var nm = function (v) { return net.nodes[v].name; };
      var o = makeOptions(nm(e.node), pick.map(nm), rng);
      return {
        prompt: '在這個遊戲的路網資料裡，' + e.line + '上和「' + nm(node) + '」相鄰的是哪一站？',
        options: o.options, answer: o.answer,
        explain: '在這個遊戲的路網資料裡，' + e.line + '上和「' + nm(node) + '」相鄰的站是' + onLine.map(nm).join('、') + '；' + pick.map(nm).join('、') +
          '不在經過這一站的任何一條線上，和這一站直線距離 ' + QUIZ_NEIGHBOR_MIN_KM + ' 公里以上。',
        sources: [src(SRC_N02)],
        line: e.line,
        optionNodes: o.options.map(function (t) { return t === nm(e.node) ? e.node : pick[pick.map(nm).indexOf(t)]; }),
      };
    },
    // 5 方位
    5: function (ctx, node, rng) {
      var net = ctx.net;
      var cand = shuffle(nearbyNodes(ctx, node, 80, 400).map(function (x) { return x.i; }), rng).slice(0, 400);
      var dirs = shuffle(['n', 's', 'e', 'w'], rng);
      for (var d = 0; d < dirs.length; d++) {
        var D = DIRS[dirs[d]];
        var v = function (i) { return net.nodes[i][D.axis]; };
        var far = function (i, got) { return got.every(function (g) { return Math.abs(v(i) - v(g)) >= 0.5; }); };
        var three = [node];
        for (var k = 0; k < cand.length && three.length < 3; k++) {
          var c = cand[k];
          var names = three.map(function (g) { return baseName(net.nodes[g].name); });
          if (far(c, three) && names.indexOf(baseName(net.nodes[c].name)) < 0) three.push(c);
        }
        if (three.length < 3) continue;
        var best = three.slice().sort(function (a, b) { return D.sign * (v(b) - v(a)); })[0];
        var nm = function (i) { return net.nodes[i].name; };
        var o = makeOptions(nm(best), three.filter(function (i) { return i !== best; }).map(nm), rng);
        var optionNodes = o.options.map(function (t) { return three.filter(function (i) { return nm(i) === t; })[0]; });
        var axisText = D.axis === 'lat' ? '北緯' : '東經';
        return {
          prompt: '下面三站，哪一站在地圖上最靠' + D.name + '？',
          options: o.options, answer: o.answer,
          explain: '依這個遊戲的路網資料（站的座標）：' + optionNodes.map(function (i) { return nm(i) + '約' + axisText + ' ' + v(i).toFixed(2) + ' 度'; }).join('，') +
            '；所以最靠' + D.name + '的是' + nm(best) + '。',
          sources: [src(SRC_N02)],
          dir: dirs[d],
          optionNodes: optionNodes,
        };
      }
      return null;
    },
    // 6 直線距離最近的站（備援題：前五型湊不滿時才出）。正解在 QUIZ_NEAR_MIN_KM..QUIZ_NEAR_MAX_KM；
    // 兩個錯誤選項都至少是正解距離的 QUIZ_NEAR_RATIO 倍、且多 QUIZ_NEAR_GAP_KM 公里，所以正解唯一；三站都不和本站相鄰。
    6: function (ctx, node, rng) {
      var net = ctx.net;
      var me = baseName(net.nodes[node].name);
      var all = nearbyNodes(ctx, node, QUIZ_NEAR_MIN_KM, QUIZ_NEAR_FAR_MAX_KM).filter(function (x) {
        return !ctx.adjAll[node].has(x.i) && baseName(net.nodes[x.i].name) !== me;
      });
      var first = shuffle(all.filter(function (x) { return x.km <= QUIZ_NEAR_MAX_KM; }), rng);
      for (var k = 0; k < first.length && k < 50; k++) {
        var c = first[k];
        var lim = Math.max(c.km * QUIZ_NEAR_RATIO, c.km + QUIZ_NEAR_GAP_KM);
        var farList = all.filter(function (x) { return x.km >= lim && baseName(net.nodes[x.i].name) !== baseName(net.nodes[c.i].name); });
        var pick = takeFromPools([farList.map(function (x) { return x.i; })], 2, rng, function (v, got) {
          return got.every(function (g) { return baseName(net.nodes[g].name) !== baseName(net.nodes[v].name); });
        });
        if (!pick) continue;
        var nm = function (i) { return net.nodes[i].name; };
        var o = makeOptions(nm(c.i), pick.map(nm), rng);
        var three = [c.i].concat(pick);
        var optionNodes = o.options.map(function (t) { return three.filter(function (i) { return nm(i) === t; })[0]; });
        var nd = net.nodes[node];
        var kmOf = function (i) { return haversineKm(nd.lat, nd.lng, net.nodes[i].lat, net.nodes[i].lng); };
        return {
          prompt: '下面三站，哪一站離「' + nm(node) + '」的直線距離最近？',
          options: o.options, answer: o.answer,
          explain: '依這個遊戲的路網資料（站的座標）算直線距離：' + optionNodes.map(function (i) { return nm(i) + '約 ' + Math.round(kmOf(i)) + ' 公里'; }).join('，') +
            '；所以最近的是' + nm(c.i) + '。',
          sources: [src(SRC_N02)],
          optionNodes: optionNodes,
        };
      }
      return null;
    },
  };

  /** 本次停留（到站次數 game.legs.length、目前站 game.cur）的題目，不含作答狀態；以 (startedAt, 到站次數, 題位) 決定。 */
  function quizBase(game, ctx) {
    var step = game.legs.length;
    var key = game.startedAt + '|' + step + '|' + game.cur;
    if (ctx.cache.has(key)) return ctx.cache.get(key);
    var types = shuffle(QUIZ_TYPES, seededRng(game, [step, 'types']));
    var out = [];
    for (var t = 0; t < types.length && out.length < QUIZ_PER_STOP; t++) {
      var slot = out.length;
      var q = QUIZ_GEN[types[t]](ctx, game.cur, seededRng(game, [step, slot, types[t]]));
      if (!q) continue;
      q.id = 'gq-' + step + '-' + slot + '-' + types[t];
      q.slot = slot;
      q.type = types[t];
      q.node = game.cur;
      q.step = step;
      out.push(q);
    }
    // 前五型湊不滿時，用備援題型補（題位接著排，題型仍不重複）
    for (var b = 0; b < QUIZ_BACKUP_TYPES.length && out.length < QUIZ_PER_STOP; b++) {
      var bt = QUIZ_BACKUP_TYPES[b], bslot = out.length;
      var bq = QUIZ_GEN[bt](ctx, game.cur, seededRng(game, [step, bslot, bt]));
      if (!bq) continue;
      bq.id = 'gq-' + step + '-' + bslot + '-' + bt;
      bq.slot = bslot;
      bq.type = bt;
      bq.node = game.cur;
      bq.step = step;
      out.push(bq);
    }
    if (ctx.cache.size > 400) ctx.cache.clear();
    ctx.cache.set(key, out);
    return out;
  }

  function quizRecord(game, id) {
    var a = game.quizAnswers;
    return isObj(a) && Object.prototype.hasOwnProperty.call(a, id) ? a[id] : null;
  }
  function quizRecords(game) {
    var a = isObj(game.quizAnswers) ? game.quizAnswers : {};
    return Object.keys(a).map(function (k) { return a[k]; });
  }
  function quizPaidCount(game) {
    return quizRecords(game).filter(function (x) { return x.reward > 0; }).length;
  }
  /** 這次停留同一題位是否已用別的題型作答過（資料檔載入狀態不同時題型可能換掉）。 */
  function quizSlotUsed(game, step, slot) {
    var prefix = 'gq-' + step + '-' + slot + '-';
    return Object.keys(isObj(game.quizAnswers) ? game.quizAnswers : {}).some(function (k) { return k.indexOf(prefix) === 0; });
  }

  /**
   * 目前這站這次停留的路線小測驗（3 題、題型不重複）。
   * 每題：{ id, slot, type, node, step, prompt, options[3], answer, explain, sources, status:'open'|'correct'|'wrong'|'locked', result }
   */
  function quizFor(game, ctx) {
    if (!ctx || game.over) return [];
    return quizBase(game, ctx).map(function (q) {
      var r = quizRecord(game, q.id);
      var status = r ? (r.correct ? 'correct' : 'wrong') : quizSlotUsed(game, q.step, q.slot) ? 'locked' : 'open';
      return Object.assign({}, q, { status: status, result: r });
    });
  }

  /** 小測驗旅費的剩餘額度（題數）。 */
  function quizPaidLeft(game) {
    return Math.max(0, QUIZ_PAID_MAX - quizPaidCount(game));
  }

  /**
   * 回答路線小測驗。冷卻中與非冷卻都能答；只能答目前這站這次停留的題，每題一次。
   * 答對給 QUIZ_REWARD；整局已有 QUIZ_PAID_MAX 題給過旅費時，答對只算練習（capped: true、reward 0）。答錯不扣旅費。
   */
  function answerQuiz(game, ctx, id, choiceIdx, now) {
    if (game.over) return { ok: false, reason: 'over' };
    var q = quizFor(game, ctx).filter(function (x) { return x.id === id; })[0];
    if (!q) return { ok: false, reason: 'noquiz' };
    if (q.status !== 'open') return { ok: false, reason: 'done' };
    if (!isIdx(q.options.length, choiceIdx)) return { ok: false, reason: 'badchoice' };
    var correct = choiceIdx === q.answer;
    var capped = correct && quizPaidCount(game) >= QUIZ_PAID_MAX;
    var reward = correct && !capped ? QUIZ_REWARD : 0;
    game.money = capMoney(game.money + reward);
    game.earnedQuiz = capMoney((game.earnedQuiz || 0) + reward);
    if (!isObj(game.quizAnswers)) game.quizAnswers = {};
    game.quizAnswers[id] = { node: game.cur, t: now, choice: choiceIdx, correct: correct, reward: reward };
    return { ok: true, correct: correct, reward: reward, capped: capped, answer: q.answer, explain: q.explain };
  }

  function endGame(game, now) {
    if (!game.over) {
      game.over = true;
      game.outcome = 'ended';
      game.endedAt = now;
      game.candidates = null;
    }
    return game;
  }

  function cityRecords(game) {
    return Object.keys(game.cityAnswers || {}).map(function (k) { return game.cityAnswers[k]; });
  }

  function summary(game, net) {
    var endT = game.endedAt != null ? game.endedAt : game.lastSeen;
    var elapsed = Math.max(0, endT - game.startedAt);
    var name = function (i) { return net ? net.nodes[i].name : i; };
    return {
      label: '遊戲路過',
      won: game.outcome === 'arrived',
      outcome: game.outcome,
      start: name(game.start),
      end: name(game.end),
      route: game.route.map(name),
      stamps: game.stamps.map(function (s) { return { node: s.node, name: name(s.node), kind: s.kind, t: s.t }; }),
      stampCount: game.stamps.length,
      steps: game.legs.length,
      kmTravelled: round1(game.legs.reduce(function (a, l) { return a + l.km; }, 0)),
      remainingKm: game.outcome === 'arrived' ? 0 : game.distToEndKm,
      missionsCorrect: game.missionLog.filter(function (x) { return x.correct; }).length,
      missionsTried: game.missionLog.length,
      money: game.money,
      earnedBusk: game.earnedBusk,
      earnedMission: game.earnedMission,
      cityCorrect: cityRecords(game).filter(function (x) { return x.correct; }).length,
      cityTried: cityRecords(game).length,
      earnedCity: game.earnedCity || 0,
      quizCorrect: quizRecords(game).filter(function (x) { return x.correct; }).length,
      quizTried: quizRecords(game).length,
      earnedQuiz: game.earnedQuiz || 0,
      spent: game.spent,
      gameHours: elapsed / game.hourMs, // 以遊戲小時計（pace=1 時等於真實小時）
      realMs: elapsed,
    };
  }

  // ---------- 存檔驗證 ----------
  var MAX_SAVE_CHARS = 2000000; // 存檔原文上限（字元）
  var MAX_STR = 200; // 一般字串欄位上限
  var MAX_LIST = 20000; // 陣列長度上限
  // MAX_MONEY / MAX_COUNT 定義在檔案開頭（遊戲邏輯也用它們封頂）
  var MAX_TIME = 8.64e15; // 時間戳（毫秒）：JavaScript Date 的有效範圍

  function Checker() { this.errors = []; }
  Checker.prototype.fail = function (msg) { if (this.errors.length < 20) this.errors.push(msg); return false; };
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function isFin(x) { return typeof x === 'number' && isFinite(x); }
  function isStr(x, max) { return typeof x === 'string' && x.length <= (max || MAX_STR); }
  function isIdx(n, x) { return typeof x === 'number' && x % 1 === 0 && x >= 0 && x < n; }
  function isBool(x) { return x === true || x === false; }
  function isArr(x, max) { return Array.isArray(x) && x.length <= (max || MAX_LIST); }
  function inRange(x, max) { return isFin(x) && x >= 0 && x <= max; }
  function isCount(x) { return typeof x === 'number' && x % 1 === 0 && x >= 0 && x <= MAX_COUNT; }
  function isTime(x) { return isFin(x) && Math.abs(x) <= MAX_TIME; }
  // 以題庫識別碼為鍵的物件（banks、wrong）不接受這些鍵，避免之後寫入時改到原型
  function isBadKey(k) { return k === '__proto__' || k === 'prototype' || k === 'constructor'; }

  // 城市挑戰紀錄（cityAnswers）的一筆是否合格
  function cityAnswerOk(n, key, x) {
    return key.length > 0 && key.length <= MAX_STR && !isBadKey(key) && isObj(x) && isIdx(n, x.node) && isTime(x.t) &&
      isIdx(10, x.choice) && isBool(x.correct) && inRange(x.reward, MAX_MONEY);
  }

  /**
   * 就地整理城市欄位：舊存檔缺欄時補空，不合格的紀錄逐筆清掉，其他進度不動。
   * 載入存檔時在 validateGame 之前呼叫，避免城市欄位壞掉就讓整局不能玩。回傳清掉的筆數。
   */
  function repairCityFields(net, g) {
    if (!isObj(g)) return 0;
    var fixed = 0;
    if (g.cityAnswers === undefined) g.cityAnswers = {};
    else if (!isObj(g.cityAnswers)) { g.cityAnswers = {}; fixed++; }
    Object.keys(g.cityAnswers).forEach(function (k) {
      if (!cityAnswerOk(net.nodes.length, k, g.cityAnswers[k])) { delete g.cityAnswers[k]; fixed++; }
    });
    if (g.earnedCity === undefined) g.earnedCity = 0;
    else if (!inRange(g.earnedCity, MAX_MONEY)) {
      g.earnedCity = capMoney(cityRecords(g).reduce(function (a, x) { return a + x.reward; }, 0));
      fixed++;
    }
    return fixed;
  }

  // 路線小測驗紀錄（quizAnswers）的一筆是否合格；legs 為對局的到站次數上限
  function quizAnswerOk(n, key, x, legs) {
    var m = QUIZ_ID_RE.exec(key);
    return !!m && Number(m[1]) <= legs && isObj(x) && isIdx(n, x.node) && isTime(x.t) && isIdx(3, x.choice) && isBool(x.correct) &&
      (x.reward === 0 || (x.reward === QUIZ_REWARD && x.correct));
  }
  function legsCount(g) { return Array.isArray(g.legs) ? g.legs.length : MAX_COUNT; }

  /**
   * 就地整理小測驗欄位：舊存檔缺欄時補空；不合格的紀錄、同一題位的重複紀錄、超過給旅費上限的紀錄逐筆清掉；
   * earnedQuiz 改成紀錄的旅費合計。載入存檔時在 validateGame 之前呼叫。回傳清掉或改正的筆數。
   */
  function repairQuizFields(net, g) {
    if (!isObj(g)) return 0;
    var fixed = 0;
    if (g.quizAnswers === undefined) g.quizAnswers = {};
    else if (!isObj(g.quizAnswers)) { g.quizAnswers = {}; fixed++; }
    var legs = legsCount(g);
    var slots = new Set();
    var paid = 0;
    var tOf = function (k) { var x = g.quizAnswers[k]; return isObj(x) && isTime(x.t) ? x.t : 0; };
    Object.keys(g.quizAnswers).sort(function (a, b) { return tOf(a) - tOf(b) || (a < b ? -1 : 1); }).forEach(function (k) {
      var x = g.quizAnswers[k];
      var slot = k.replace(/-[1-6]$/, '');
      var bad = isBadKey(k) || !quizAnswerOk(net.nodes.length, k, x, legs) || slots.has(slot) || (x.reward > 0 && paid >= QUIZ_PAID_MAX);
      if (bad) { delete g.quizAnswers[k]; fixed++; return; }
      slots.add(slot);
      if (x.reward > 0) paid++;
    });
    var sum = paid * QUIZ_REWARD;
    if (g.earnedQuiz !== sum) {
      if (g.earnedQuiz !== undefined) fixed++;
      g.earnedQuiz = sum;
    }
    return fixed;
  }

  /**
   * 驗證對局存檔的結構與型別（必要欄位、陣列、節點索引範圍、有限數值、候選與戳章內容、字串長度）。
   * 回傳 { ok, errors }；不修改輸入。
   */
  function validateGame(net, g) {
    var c = new Checker();
    var n = net.nodes.length;
    if (!isObj(g)) { c.fail('不是物件'); return { ok: false, errors: c.errors }; }
    if (g.v !== 1) c.fail('v');
    if (!isStr(g.dataVersion, 40) || g.dataVersion !== ((net.meta && net.meta.version) || '')) c.fail('dataVersion');
    if (!isFin(g.pace) || g.pace < 1 || g.pace > 100000) c.fail('pace');
    if (!isFin(g.hourMs) || g.hourMs <= 0 || (isFin(g.pace) && Math.abs(g.hourMs - hourMs(g.pace)) > 1e-6 * g.hourMs)) c.fail('hourMs');
    ['start', 'end', 'cur'].forEach(function (k) { if (!isIdx(n, g[k])) c.fail(k); });
    ['money', 'earnedBusk', 'earnedMission', 'spent'].forEach(function (k) { if (!inRange(g[k], MAX_MONEY)) c.fail(k); });
    ['pairDistKm', 'distToEndKm'].forEach(function (k) { if (!inRange(g[k], MAX_COUNT)) c.fail(k); });
    if (!isFin(g.buskRemMs) || g.buskRemMs < 0 || (isFin(g.hourMs) && g.buskRemMs >= g.hourMs)) c.fail('buskRemMs');
    ['lastSeen', 'startedAt', 'cooldownUntil'].forEach(function (k) { if (!isTime(g[k])) c.fail(k); });
    if (!isBool(g.storyPromise)) c.fail('storyPromise');
    if (!isBool(g.over)) c.fail('over');
    if (!(g.outcome === null || g.outcome === 'arrived' || g.outcome === 'ended')) c.fail('outcome');
    if (g.over === true && g.outcome === null) c.fail('outcome/over');
    if (!(g.endedAt === null || isTime(g.endedAt))) c.fail('endedAt');
    if (!isCount(g.rollCount)) c.fail('rollCount');
    if (g.rev !== undefined && !isCount(g.rev)) c.fail('rev');
    if (g.id !== undefined && !isStr(g.id, 64)) c.fail('id');
    if (g.sawStory !== undefined && !isBool(g.sawStory)) c.fail('sawStory');
    var pathOk = function (p) {
      if (!isArr(p, 5000) || p.length < 1) return false;
      for (var i = 0; i < p.length; i++) if (!isIdx(n, p[i])) return false;
      return true;
    };
    if (!isArr(g.legs)) c.fail('legs');
    else g.legs.forEach(function (l, i) {
      if (!isObj(l) || !isIdx(n, l.from) || !isIdx(n, l.to) || !inRange(l.km, MAX_COUNT) || !inRange(l.fare, MAX_MONEY) || !isTime(l.t) ||
        !(l.path === undefined || pathOk(l.path))) c.fail('legs[' + i + ']');
    });
    if (!isArr(g.route) || g.route.length < 1) c.fail('route');
    else {
      g.route.forEach(function (x, i) { if (!isIdx(n, x)) c.fail('route[' + i + ']'); });
      if (g.route[0] !== g.start) c.fail('route[0]≠start');
      if (g.route[g.route.length - 1] !== g.cur) c.fail('route 末站≠cur');
      if (isArr(g.legs) && g.route.length !== g.legs.length + 1) c.fail('route/legs 長度');
    }
    if (!isArr(g.stamps) || g.stamps.length < 1) c.fail('stamps');
    else {
      var stampSeen = new Set(); // 同一站在一局裡只蓋一次章
      g.stamps.forEach(function (s, i) {
        if (!isObj(s) || !isIdx(n, s.node) || !isTime(s.t) || !(s.kind === 'start' || s.kind === 'pass' || s.kind === 'end')) c.fail('stamps[' + i + ']');
        else if (stampSeen.has(s.node)) c.fail('stamps[' + i + '] 節點重複');
        else stampSeen.add(s.node);
      });
    }
    if (g.candidates !== null) {
      if (!isArr(g.candidates, 3) || g.candidates.length < 1) c.fail('candidates');
      else g.candidates.forEach(function (x, i) {
        if (!isObj(x) || !isIdx(n, x.node) || !inRange(x.km, MAX_COUNT) || !inRange(x.fare, MAX_MONEY) || !inRange(x.toEndKm, MAX_COUNT) ||
          !isBool(x.closer) || !isBool(x.isEnd) || !isBool(x.stamped) || !isBool(x.mission) || !isBool(x.story) || !pathOk(x.path)) c.fail('candidates[' + i + ']');
      });
    }
    var bankKeyOk = function (k) { return k.length > 0 && k.length <= MAX_STR && !isBadKey(k); };
    if (!isObj(g.banks)) c.fail('banks');
    else Object.keys(g.banks).forEach(function (k) {
      if (!bankKeyOk(k) || !(g.banks[k] === 'done' || g.banks[k] === 'failed')) c.fail('banks.' + k.slice(0, 20));
    });
    if (g.wrong !== undefined) {
      if (!isObj(g.wrong)) c.fail('wrong');
      else Object.keys(g.wrong).forEach(function (k) {
        var w = g.wrong[k];
        if (!bankKeyOk(k) || !isObj(w) || !isIdx(n, w.node) || !isBool(w.left)) c.fail('wrong.' + k.slice(0, 20));
      });
    }
    if (!isArr(g.missionLog)) c.fail('missionLog');
    else g.missionLog.forEach(function (x, i) {
      if (!isObj(x) || !isStr(x.qid) || !isStr(x.bank) || !isIdx(n, x.node) || !isTime(x.t) || !isBool(x.correct) || !inRange(x.reward, MAX_MONEY) ||
        !(x.choice === undefined || (typeof x.choice === 'number' && x.choice % 1 === 0 && x.choice >= 0 && x.choice < 10))) c.fail('missionLog[' + i + ']');
    });
    // 城市欄位：舊存檔沒有這兩欄，缺欄視為空
    if (g.earnedCity !== undefined && !inRange(g.earnedCity, MAX_MONEY)) c.fail('earnedCity');
    if (g.cityAnswers !== undefined) {
      if (!isObj(g.cityAnswers)) c.fail('cityAnswers');
      else Object.keys(g.cityAnswers).forEach(function (k) {
        if (!cityAnswerOk(n, k, g.cityAnswers[k])) c.fail('cityAnswers.' + k.slice(0, 20));
      });
    }
    // 小測驗欄位：舊存檔沒有這兩欄，缺欄視為空
    if (g.earnedQuiz !== undefined && !inRange(g.earnedQuiz, QUIZ_REWARD * QUIZ_PAID_MAX)) c.fail('earnedQuiz');
    if (g.quizAnswers !== undefined) {
      if (!isObj(g.quizAnswers)) c.fail('quizAnswers');
      else {
        var legsN = legsCount(g), paidN = 0, slotSeen = new Set();
        Object.keys(g.quizAnswers).forEach(function (k) {
          if (!quizAnswerOk(n, k, g.quizAnswers[k], legsN)) { c.fail('quizAnswers.' + k.slice(0, 20)); return; }
          var slot = k.replace(/-[1-6]$/, '');
          if (slotSeen.has(slot)) c.fail('quizAnswers 題位重複 ' + slot);
          slotSeen.add(slot);
          if (g.quizAnswers[k].reward > 0) paidN++;
        });
        if (paidN > QUIZ_PAID_MAX) c.fail('quizAnswers 給旅費題數');
        if (g.earnedQuiz !== undefined && g.earnedQuiz !== paidN * QUIZ_REWARD) c.fail('earnedQuiz≠紀錄合計');
      }
    }
    var d = g.missionDraw;
    if (d !== null) {
      if (!isObj(d) || !isCount(d.step) || !isIdx(n, d.node) ||
        !(d.qid === null || isStr(d.qid)) || !isBool(d.answered) ||
        !(d.result === null || (isObj(d.result) && isBool(d.result.correct) && inRange(d.result.reward, MAX_MONEY)))) c.fail('missionDraw');
    }
    return { ok: c.errors.length === 0, errors: c.errors };
  }

  /** 驗證戳章冊：{ v:1, entries:[{node,name,lat,lng,game,kind,t}], games:[{id,outcome,start,end,stamps,missions,t}] }。net 可省略。 */
  function validateBook(net, b) {
    var c = new Checker();
    if (!isObj(b)) { c.fail('不是物件'); return { ok: false, errors: c.errors }; }
    if (b.v !== 1) c.fail('v');
    if (!isArr(b.entries, 200000)) c.fail('entries');
    else {
      var entrySeen = new Set(); // 同一趟旅程（game）同一站只會有一筆
      b.entries.forEach(function (e, i) {
        if (!isObj(e) || !isStr(e.node, 16) || !e.node || !isStr(e.name, 100) || !isFin(e.lat) || !isFin(e.lng) ||
          e.lat < -90 || e.lat > 90 || e.lng < -180 || e.lng > 180 ||
          !isStr(e.game, 64) || !(e.kind === 'pass' || e.kind === 'end' || e.kind === 'ended') || !isTime(e.t)) { c.fail('entries[' + i + ']'); return; }
        var k = e.game + '\n' + e.node;
        if (entrySeen.has(k)) c.fail('entries[' + i + '] 同一旅程節點重複');
        else entrySeen.add(k);
      });
    }
    if (!isArr(b.games, 50000)) c.fail('games');
    else {
      var gameSeen = new Set();
      b.games.forEach(function (x, i) {
        if (!isObj(x) || !isStr(x.id, 64) || !(x.outcome === 'arrived' || x.outcome === 'ended') || !isStr(x.start, 100) || !isStr(x.end, 100) ||
          !isCount(x.stamps) || !isCount(x.missions) || !(x.t === null || isTime(x.t))) { c.fail('games[' + i + ']'); return; }
        if (gameSeen.has(x.id)) c.fail('games[' + i + '] id 重複');
        else gameSeen.add(x.id);
      });
    }
    return { ok: c.errors.length === 0, errors: c.errors };
  }

  function emptyBook() { return { v: 1, entries: [], games: [] }; }

  /**
   * 從 storage（localStorage 或同介面的物件）讀出 key 並驗證。
   * 損毀（非 JSON、過大、結構不合格）時：先刪掉既有的「key-corrupt-*」備份（最多保留一份），
   * 把原文改存到「key-corrupt-<now>」，再刪掉原鍵；回傳 value:null。任何儲存例外都吞掉，不讓頁面壞掉。
   * 回傳 { value, status:'ok'|'empty'|'corrupt'|'unavailable', error?, backupKey? }
   */
  function loadStored(storage, key, check, now) {
    var text;
    try { text = storage.getItem(key); } catch (e) { return { value: null, status: 'unavailable' }; }
    if (text === null || text === undefined) return { value: null, status: 'empty' };
    var val, err = null;
    if (typeof text !== 'string' || text.length > MAX_SAVE_CHARS) err = '存檔過大';
    else {
      try { val = JSON.parse(text); } catch (e) { err = '不是合法 JSON'; }
    }
    if (!err) {
      var r;
      try { r = check(val); } catch (e) { r = { ok: false, errors: ['驗證時發生例外'] }; }
      if (!r.ok) err = r.errors.join('；');
    }
    if (!err) return { value: val, status: 'ok' };
    var prefix = key + '-corrupt-';
    var backupKey = prefix + now;
    try {
      var old = [];
      for (var i = 0; i < storage.length; i++) {
        var k = storage.key(i);
        if (k && k.indexOf(prefix) === 0) old.push(k);
      }
      old.forEach(function (k2) { storage.removeItem(k2); });
    } catch (e) { /* 略過 */ }
    try { storage.removeItem(key); } catch (e) { /* 略過 */ }
    try { storage.setItem(backupKey, typeof text === 'string' ? text : String(text)); } catch (e) { backupKey = null; }
    return { value: null, status: 'corrupt', error: err, backupKey: backupKey };
  }

  // ---------- 故事點 ----------
  function storyNodesFromPoints(net, points, km) {
    var lim = km == null ? STORY_KM : km;
    var out = new Set();
    var degLat = lim / 111;
    net.nodes.forEach(function (nd) {
      for (var i = 0; i < points.length; i++) {
        var p = points[i];
        if (Math.abs(p.lat - nd.lat) > degLat) continue;
        if (haversineKm(nd.lat, nd.lng, p.lat, p.lng) <= lim) { out.add(nd.idx); break; }
      }
    });
    return out;
  }

  function nearestPoint(net, routeNodes, points) {
    var best = null;
    routeNodes.forEach(function (i) {
      var nd = net.nodes[i];
      points.forEach(function (p) {
        var d = haversineKm(nd.lat, nd.lng, p.lat, p.lng);
        if (!best || d < best.km) best = { point: p, node: i, km: round1(d) };
      });
    });
    return best;
  }

  // ---------- 原創戳章 ----------
  var MOTIFS = ['山', '海', '森', '川', '橋', '街'];
  var MOTIF_RULES = [
    ['山', /[山岳峠]/],
    ['海', /[浜濱港海崎島津湊]/],
    ['森', /[森林]/],
    ['川', /[川河沢澤瀬]/],
    ['橋', /橋/],
  ];
  var REGIONS = {
    hokkaido: { name: '北海道', hue: 200 },
    tohoku: { name: '東北', hue: 160 },
    kanto: { name: '關東', hue: 20 },
    chubu: { name: '中部', hue: 95 },
    kinki: { name: '近畿', hue: 330 },
    chugoku: { name: '中國', hue: 45 },
    shikoku: { name: '四國', hue: 125 },
    kyushu: { name: '九州', hue: 265 },
  };

  /** 以緯經度粗分八區，只供戳章配色，不是行政區正式劃分。 */
  function regionOf(lat, lng) {
    if (lat > 41.35) return 'hokkaido';
    // 九州（含門司一帶，下關屬中國）
    if (lng < 132.1 && (lat < 33.75 || (lng < 131.1 && lat < 33.93) || (lng > 130.95 && lng < 131.1 && lat < 33.96))) return 'kyushu';
    // 四國：瀨戶內海以南
    if (lng >= 132.1 && lng <= 134.8 && lat < (lng < 133.3 ? 34.15 : 34.42) && lat > 32.6) return 'shikoku';
    if (lng < 134.32 || (lat > 35.45 && lng < 134.41)) return 'chugoku';
    // 東北
    if (lat > 37.08 && lng > 139.55) return 'tohoku';
    if (lat > 36.855 && lng > 140.6) return 'tohoku';
    // 近畿（含三重）
    if (lng < 136.4 && (lat < 35.6 || lng < 135.4)) return 'kinki';
    if (lng < 136.9 && lat < 35.08) return 'kinki';
    // 關東
    if (lat < 36.1 && lng > 139.12) return 'kanto';
    if (lat < 35.3 && lng > 139.09) return 'kanto'; // 湯河原（神奈川）與熱海（靜岡）之間
    if (lat >= 36.1 && lat < 37.08 && (lng > 138.7 || (lat > 36.38 && lng > 138.45))) {
      if (!(lat > 36.86 && lng < 139.0)) return 'kanto';
    }
    return 'chubu';
  }

  function hashStr(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  /** 去掉重名區分用的結尾括號（「小倉（福岡縣）」→「小倉」）；原資料六家公司站名本身不含括號（建置時檢查）。 */
  function baseName(name) {
    return String(name).replace(/（[^（）]*）$/, '');
  }

  function stampSpec(node) {
    // 戳章主題、雜湊與印面文字只看站名本體，括號裡的府縣或線名不影響圖樣
    var name = baseName(node.name);
    var motif = null;
    for (var i = 0; i < MOTIF_RULES.length; i++) {
      if (MOTIF_RULES[i][1].test(name)) { motif = MOTIF_RULES[i][0]; break; }
    }
    var h = hashStr(name);
    if (!motif) motif = MOTIFS[h % MOTIFS.length];
    var region = regionOf(node.lat, node.lng);
    var base = REGIONS[region].hue;
    return {
      id: node.id,
      text: name,
      motif: motif,
      motifByRule: i < MOTIF_RULES.length,
      region: region,
      regionName: REGIONS[region].name,
      hue: (base + ((h >>> 4) % 17) - 8 + 360) % 360,
      rotate: ((h >>> 12) % 17) - 8,
      label: 'Listmap 原創',
      note: '遊戲路過',
    };
  }

  return {
    HOUR_MS_BASE: HOUR_MS_BASE,
    START_MONEY: START_MONEY,
    BUSK_PAY: BUSK_PAY,
    OFFLINE_CAP_HOURS: OFFLINE_CAP_HOURS,
    FOREGROUND_GAP_MS: FOREGROUND_GAP_MS,
    MAX_SAVE_CHARS: MAX_SAVE_CHARS,
    MAX_MONEY: MAX_MONEY,
    MAX_COUNT: MAX_COUNT,
    STEP_LIMIT_KM: STEP_LIMIT_KM,
    STORY_KM: STORY_KM,
    PAIR_MIN_KM: PAIR_MIN_KM,
    PAIR_MAX_KM: PAIR_MAX_KM,
    PAIR_MAX_STEPS: PAIR_MAX_STEPS,
    MISSION_SLACK_KM: MISSION_SLACK_KM,
    MOTIFS: MOTIFS,
    REGIONS: REGIONS,
    hourMs: hourMs,
    makeRng: makeRng,
    haversineKm: haversineKm,
    fare: fare,
    buildNet: buildNet,
    stepsAlong: stepsAlong,
    pathKm: pathKm,
    buildMissionIndex: buildMissionIndex,
    storyNodesFromPoints: storyNodesFromPoints,
    nearestPoint: nearestPoint,
    pickPair: pickPair,
    newGame: newGame,
    tickGame: tickGame,
    nextBuskIn: nextBuskIn,
    canRoll: canRoll,
    cooldownLeft: cooldownLeft,
    formatClock: formatClock,
    formatWait: formatWait,
    liveWait: liveWait,
    paceNote: paceNote,
    realSecondsPerHour: realSecondsPerHour,
    formatGameHours: formatGameHours,
    roll: roll,
    choose: choose,
    HUB_LINES: HUB_LINES,
    linesAtNode: linesAtNode,
    pathLineChanges: pathLineChanges,
    detourReasons: detourReasons,
    missionFor: missionFor,
    missionStatus: missionStatus,
    bankOpenAt: bankOpenAt,
    validateGame: validateGame,
    validateBook: validateBook,
    emptyBook: emptyBook,
    loadStored: loadStored,
    answerMission: answerMission,
    buildCityIndex: buildCityIndex,
    cityFor: cityFor,
    cityChallengesFor: cityChallengesFor,
    answerCityChallenge: answerCityChallenge,
    repairCityFields: repairCityFields,
    QUIZ_REWARD: QUIZ_REWARD,
    QUIZ_PER_STOP: QUIZ_PER_STOP,
    QUIZ_PAID_MAX: QUIZ_PAID_MAX,
    QUIZ_TYPES: QUIZ_TYPES,
    QUIZ_BACKUP_TYPES: QUIZ_BACKUP_TYPES,
    QUIZ_LINE_FAR_KM: QUIZ_LINE_FAR_KM,
    QUIZ_NEIGHBOR_MIN_KM: QUIZ_NEIGHBOR_MIN_KM,
    QUIZ_NEIGHBOR_MAX_KM: QUIZ_NEIGHBOR_MAX_KM,
    DOSSIER_STORY_MAX_KM: DOSSIER_STORY_MAX_KM,
    buildFallbackContext: buildFallbackContext,
    dossierFor: dossierFor,
    quizFor: quizFor,
    quizPaidLeft: quizPaidLeft,
    answerQuiz: answerQuiz,
    repairQuizFields: repairQuizFields,
    endGame: endGame,
    summary: summary,
    regionOf: regionOf,
    baseName: baseName,
    stampSpec: stampSpec,
  };
});
