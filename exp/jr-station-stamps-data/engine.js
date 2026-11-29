/*
 * 背包客車站旅程（實驗）遊戲引擎。
 *
 * 純函式、不碰 DOM；時間（毫秒時間戳）與亂數（rng 函式，回傳 [0,1)）一律由呼叫端注入。
 * 瀏覽器：window.StampTripEngine；Node：module.exports。
 * 對局狀態 game 是普通物件，可直接 JSON.stringify 存進本機儲存；節點一律用 network.json 的陣列索引。
 *
 * API
 *   常數  HOUR_MS_BASE, START_MONEY(400), BUSK_PAY(200), OFFLINE_CAP_HOURS(12), STEP_LIMIT_KM(200),
 *         STORY_KM(10), PAIR_MIN_KM(120), PAIR_MAX_KM(400), PAIR_MAX_STEPS(8), STORY_TRIES(300), MISSION_SLACK_KM(30),
 *         MOTIFS, REGIONS
 *   hourMs(pace)                         → 一個遊戲小時的毫秒數 = 3600000 / pace（pace 夾在 1..100000）
 *   makeRng(seed)                        → mulberry32 亂數函式
 *   haversineKm(lat1, lng1, lat2, lng2)  → 大圓距離（只用於故事卡距離，不用於車資與可達判斷）
 *   fare(km)                             → Math.round(30 + 4 * km)（遊戲旅費，不是真實票價）
 *   buildNet(networkJson)                → net：{ meta, lines, nodes[{idx,id,name,lat,lng}], idIndex, adj,
 *                                            edges, comp, mainComp, inMain(i), mainNodes,
 *                                            dijkstra(src, limitKm?) → {dist, prev}, distFrom(src)（有快取）,
 *                                            path(src, dst) → [節點索引...] }
 *   buildMissionIndex(net, missionsJson) → { list, byId, byNode: Map(節點索引 → [任務]), nodeSet }
 *   storyNodesFromPoints(net, points, km=10) → Set（points 為 [{lat,lng}]，例如公開地標）
 *   nearestPoint(net, routeNodes, points) → { point, node, km } | null（結算補示故事卡用）
 *   stepsAlong(net, pathNodes, limitKm=200) → 沿路徑每步不超過 limitKm 的最少步數（走不了回傳 Infinity）
 *   pickPair(net, ctx, rng)              → { start, end, pathNodes, distKm, pathKm, steps, storyPromise } | null
 *                                            ctx: { missionNodeSet, storyNodeSet }
 *   newGame(net, pair, now, opts)        → game（opts: { pace, money }）
 *   tickGame(game, now)                  → { earned, hours, clockBack }（街頭表演結算）
 *   canRoll(game, now)                   → boolean
 *   cooldownLeft(game, now)              → 毫秒
 *   roll(net, game, ctx, rng)            → { ok:true, candidates } | { ok:false, reason:'broke'|'noroute'|'cooldown'|'over', cheapestFare }
 *                                            ctx: { missionNodeSet, storyNodeSet, missionIndex?, now? }；候選擲出後存在 game.candidates，再呼叫不重擲
 *                                            （給 missionIndex 時，保留任務候選位只看本局尚未結束的題庫）
 *   choose(net, game, candIdx, now)      → { ok, leg, won }
 *   missionFor(game, missionIndex, rng)  → { mission, answered, result } | null（同站同一次停留只抽一題）
 *   answerMission(game, missionIndex, choiceIdx, now) → { ok, correct, reward, answer, explain }
 *   endGame(game, now)                   → game（提早結束）
 *   summary(game, net?)                  → 結算資料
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
  var STEP_LIMIT_KM = 200;
  var STORY_KM = 10;
  var PAIR_MIN_KM = 120;
  var PAIR_MAX_KM = 400;
  var PAIR_MAX_STEPS = 8;
  var STORY_TRIES = 300;
  var PAIR_TRIES = 3000;
  // 保留任務候選位：任務站離終點最多可比現在站遠幾公里
  var MISSION_SLACK_KM = 30;
  // 驗證路徑（經過任務站）最長可比最短路徑多繞多少：避免為了碰到任務站而繞到很遠的地方
  var DETOUR_RATIO = 1.5;
  var DETOUR_MIN_EXTRA_KM = 60;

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
    var nodes = json.nodes.map(function (r, i) {
      return { idx: i, id: r[0], name: r[1], lat: r[2], lng: r[3] };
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
   * 前 STORY_TRIES 次要求驗證路徑經過故事站；之後放寬並回傳 storyPromise:false。
   */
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
      var wantStory = !!story && attempt < STORY_TRIES;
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
      banks: {}, // 題庫識別碼 → 'done' | 'failed'
      missionLog: [],
      missionDraw: null,
      earnedBusk: 0,
      earnedMission: 0,
      spent: 0,
      distToEndKm: round1(dEnd[pair.start]),
      over: false,
      outcome: null, // 'arrived' | 'ended'
      endedAt: null,
    };
  }

  /** 街頭表演：依時間戳差累積，餘數保留；單次補發最多 12 小時；時鐘倒退不補發。 */
  function tickGame(game, now) {
    var H = game.hourMs;
    if (game.over) {
      game.lastSeen = Math.max(game.lastSeen, now);
      return { earned: 0, hours: 0, clockBack: false };
    }
    if (now < game.lastSeen) {
      game.lastSeen = now;
      game.cooldownUntil = Math.min(game.cooldownUntil, now + H);
      return { earned: 0, hours: 0, clockBack: true };
    }
    var dt = Math.min(now - game.lastSeen, OFFLINE_CAP_HOURS * H);
    var acc = game.buskRemMs + dt;
    var hours = Math.floor(acc / H);
    game.buskRemMs = acc - hours * H;
    game.lastSeen = now;
    var earned = hours * BUSK_PAY;
    game.money += earned;
    game.earnedBusk += earned;
    return { earned: earned, hours: hours, clockBack: false };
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

  /** 這站在本局是否還有沒結束的題庫（有 missionIndex 時看題庫；只有 missionNodeSet 時視為有）。 */
  function hasOpenMission(game, ctx, v) {
    if (ctx.missionIndex && ctx.missionIndex.byNode) {
      var list = ctx.missionIndex.byNode.get(v) || [];
      for (var i = 0; i < list.length; i++) if (!game.banks[list[i].bank]) return true;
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
    game.spent += c.fare;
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
    game.distToEndKm = round1(net.distFrom(game.end).dist[c.node]);
    if (won) {
      game.over = true;
      game.outcome = 'arrived';
      game.endedAt = now;
      game.distToEndKm = 0;
    }
    return { ok: true, leg: leg, won: won };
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

  /** 目前這次停留的任務。同一次停留只抽一題（存在 game.missionDraw），已結束的題庫不再出。 */
  function missionFor(game, missionIndex, rng) {
    if (game.over || !missionIndex) return null;
    var step = game.legs.length;
    var draw = game.missionDraw;
    if (!draw || draw.step !== step || draw.node !== game.cur) {
      var all = missionIndex.byNode.get(game.cur) || [];
      var open = all.filter(function (m) { return !game.banks[m.bank]; });
      draw = { step: step, node: game.cur, qid: open.length ? pickFrom(open, rng).id : null, answered: false, result: null };
      game.missionDraw = draw;
    }
    if (!draw.qid) return null;
    return { mission: missionIndex.byId.get(draw.qid), answered: draw.answered, result: draw.result };
  }

  function answerMission(game, missionIndex, choiceIdx, now) {
    var draw = game.missionDraw;
    if (game.over || !draw || !draw.qid || draw.answered || draw.node !== game.cur) return { ok: false, reason: 'nomission' };
    var m = missionIndex.byId.get(draw.qid);
    if (!m || game.banks[m.bank]) return { ok: false, reason: 'bankclosed' };
    var correct = choiceIdx === m.answer;
    var reward = correct ? m.reward : 0;
    game.money += reward;
    game.earnedMission += reward;
    game.banks[m.bank] = correct ? 'done' : 'failed';
    game.missionLog.push({ qid: m.id, bank: m.bank, node: game.cur, t: now, correct: correct, reward: reward });
    draw.answered = true;
    draw.result = { correct: correct, reward: reward };
    return { ok: true, correct: correct, reward: reward, answer: m.answer, explain: m.explain };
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
      spent: game.spent,
      gameHours: elapsed / game.hourMs, // 以遊戲小時計（pace=1 時等於真實小時）
      realMs: elapsed,
    };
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

  function stampSpec(node) {
    var name = node.name;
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
    STEP_LIMIT_KM: STEP_LIMIT_KM,
    STORY_KM: STORY_KM,
    PAIR_MIN_KM: PAIR_MIN_KM,
    PAIR_MAX_KM: PAIR_MAX_KM,
    PAIR_MAX_STEPS: PAIR_MAX_STEPS,
    STORY_TRIES: STORY_TRIES,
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
    roll: roll,
    choose: choose,
    missionFor: missionFor,
    answerMission: answerMission,
    endGame: endGame,
    summary: summary,
    regionOf: regionOf,
    stampSpec: stampSpec,
  };
});
