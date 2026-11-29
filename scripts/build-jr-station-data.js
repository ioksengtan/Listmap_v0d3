#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）資料建置腳本。
 *
 * 用法：
 *   node scripts/build-jr-station-data.js --station <N02-25_Station.geojson> \
 *        --section <N02-25_RailroadSection.geojson> [--missions <任務草稿.json>] [--out <輸出資料夾>]
 *
 * 輸入是國土數值情報（鐵道資料）2025 年度版（國土交通省，創用 CC 姓名標示 4.0）。
 * 輸出 exp/jr-station-stamps-data/network.json（以及給了 --missions 時的 missions.json）。
 *
 * 方法摘要：
 * 1. 只取六家日本旅客鐵道公司的車站紀錄，依群組代碼 N02_005g 合併成節點；
 *    節點座標＝群組內各筆月台線座標平均的平均。
 * 2. 相鄰站：對每個「營運公司＋路線名」，把該線的鐵道區間折線端點（10 公尺內視為同一點）
 *    接成小圖；端點若在同公司同路線某站月台線 400 公尺內，就標為該站。
 *    從每個站的端點出發，只穿過「未標站」的端點（分歧點、區間切點）往外找，
 *    碰到的第一個其他站就是相鄰站，路徑公里＝沿折線的大圓距離加總。
 *    這比「區間兩端各配一站」多處理了區間在分歧點被切開的情形。
 * 3. 孤島：算連通分量；最大分量以外的小分量，改用全部營運公司的區間（含私鐵、第三部門、公營），
 *    以群組代碼在車站處換線，找 150 公里內接回最大分量的最短路徑，縮成一條旗標 1 的邊。
 *    中途的其他公司車站不成為節點。
 * 4. 驗證後輸出精簡陣列格式。
 *
 * 本腳本只用 Node 內建模組。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SIX_OPS = ['北海道旅客鉄道', '東日本旅客鉄道', '東海旅客鉄道', '西日本旅客鉄道', '四国旅客鉄道', '九州旅客鉄道'];
const SIX = new Set(SIX_OPS);
const SNAP_M = 400; // 區間端點配到車站的距離上限（公尺）
const MERGE_M = 10; // 端點合併容許（公尺）
const BRIDGE_LIMIT_KM = 150; // 孤島連接段上限
const MAX_BYTES = 400 * 1024;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[k] = v;
    }
  }
  return out;
}

const R = 6371.0088;
function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function polylineKm(coords) {
  let km = 0;
  for (let i = 1; i < coords.length; i++) km += haversineKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
  return km;
}

function partsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates];
  if (geometry.type === 'MultiLineString') return geometry.coordinates;
  if (geometry.type === 'Point') return [[geometry.coordinates]];
  return [];
}

/** 簡單的空間格網，用經緯度格子找附近點。 */
class Grid {
  constructor(cellDeg) {
    this.cell = cellDeg;
    this.map = new Map();
  }
  key(cx, cy) {
    return cx + ',' + cy;
  }
  add(lng, lat, item) {
    const k = this.key(Math.floor(lng / this.cell), Math.floor(lat / this.cell));
    let arr = this.map.get(k);
    if (!arr) this.map.set(k, (arr = []));
    arr.push(item);
  }
  near(lng, lat) {
    const cx = Math.floor(lng / this.cell);
    const cy = Math.floor(lat / this.cell);
    const out = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = this.map.get(this.key(cx + dx, cy + dy));
        if (arr) for (const it of arr) out.push(it);
      }
    }
    return out;
  }
}

/** 端點登錄：容許 MERGE_M 公尺內視為同一點。 */
class VertexIndex {
  constructor() {
    this.grid = new Grid(0.001);
    this.coords = [];
  }
  get(lng, lat) {
    for (const id of this.grid.near(lng, lat)) {
      const c = this.coords[id];
      if (haversineKm(lat, lng, c[1], c[0]) * 1000 <= MERGE_M) return id;
    }
    const id = this.coords.length;
    this.coords.push([lng, lat]);
    this.grid.add(lng, lat, id);
    return id;
  }
}

/** 二元堆積（最小堆），存 [距離, 項目]。 */
class Heap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  push(d, v) {
    const a = this.a;
    a.push([d, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function minDistToCoordsM(lng, lat, coords) {
  let best = Infinity;
  for (const c of coords) {
    const d = haversineKm(lat, lng, c[1], c[0]) * 1000;
    if (d < best) best = d;
  }
  return best;
}

function round(x, d) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const stationPath = args.station || '/tmp/n02-research/N02-25_GML/UTF-8/N02-25_Station.geojson';
  const sectionPath = args.section || '/tmp/n02-research/N02-25_GML/UTF-8/N02-25_RailroadSection.geojson';
  const outDir = path.resolve(args.out || path.join(ROOT, 'exp/jr-station-stamps-data'));
  const coordDigits = Number(args['coord-digits'] || 4);

  const stationFeatures = JSON.parse(fs.readFileSync(stationPath, 'utf8')).features;
  const sectionFeatures = JSON.parse(fs.readFileSync(sectionPath, 'utf8')).features;

  // ---- 1. 車站紀錄與節點 ----
  const records = []; // 全部營運公司的車站紀錄（孤島連接時也要用）
  stationFeatures.forEach((f) => {
    const p = f.properties;
    const coords = partsOf(f.geometry).flat();
    if (!coords.length) return;
    const lng = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const lat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    records.push({ op: p.N02_004, line: p.N02_003, name: p.N02_005, g: p.N02_005g, coords, lat, lng, six: SIX.has(p.N02_004) });
  });
  const sixRecords = records.filter((r) => r.six);

  const groups = new Map();
  sixRecords.forEach((r) => {
    let g = groups.get(r.g);
    if (!g) groups.set(r.g, (g = { id: r.g, names: new Set(), lats: [], lngs: [], ops: new Set(), lines: new Set() }));
    g.names.add(r.name);
    g.lats.push(r.lat);
    g.lngs.push(r.lng);
    g.ops.add(r.op);
    g.lines.add(r.line);
  });
  const nodeIds = [...groups.keys()].sort();
  const nodeIndex = new Map(nodeIds.map((id, i) => [id, i]));
  const nodes = nodeIds.map((id) => {
    const g = groups.get(id);
    const lat = g.lats.reduce((a, b) => a + b, 0) / g.lats.length;
    const lng = g.lngs.reduce((a, b) => a + b, 0) / g.lngs.length;
    // 站名若帶那兩個拉丁字母前綴（例如京阪神一帶為區別私鐵同名站而加的），顯示名去掉；
    // 原名保留在 names，供任務草稿比對
    const raw = [...g.names][0];
    const name = raw.replace(/^\u004a\u0052\s*/, '').replace(/\u004a\u0052/g, '');
    return { id, name, rawName: raw, names: [...g.names, name], lat, lng, ops: [...g.ops], lines: [...g.lines] };
  });
  const multiName = nodes.filter((n) => groups.get(n.id).names.size > 1);
  const renamed = nodes.filter((n) => n.rawName !== n.name);

  // ---- 2. 依營運公司＋路線建立相鄰邊 ----
  const lineKey = (op, line) => op + '\u0000' + line;
  const recByLine = new Map();
  sixRecords.forEach((r) => {
    const k = lineKey(r.op, r.line);
    if (!recByLine.has(k)) recByLine.set(k, []);
    recByLine.get(k).push(r);
  });
  const secByLine = new Map();
  let sixSectionCount = 0;
  sectionFeatures.forEach((f) => {
    const p = f.properties;
    if (!SIX.has(p.N02_004)) return;
    sixSectionCount++;
    const k = lineKey(p.N02_004, p.N02_003);
    if (!secByLine.has(k)) secByLine.set(k, []);
    partsOf(f.geometry).forEach((c) => {
      if (c.length >= 2) secByLine.get(k).push(c);
    });
  });

  const lineNames = [];
  const lineNameIdx = new Map();
  // 檔案裡不得出現那兩個拉丁字母：線名含該前綴者改寫（大阪的東西線加地名區別）
  const LINE_RENAME = { ['\u004a\u0052東西線']: '東西線（大阪）' };
  function lineIdx(raw) {
    const name = LINE_RENAME[raw] || raw.replace(/\u004a\u0052/g, '');
    if (!lineNameIdx.has(name)) {
      lineNameIdx.set(name, lineNames.length);
      lineNames.push(name);
    }
    return lineNameIdx.get(name);
  }

  const edgeMap = new Map(); // "a|b" -> {a,b,km,line,flag}
  function addEdge(a, b, km, line, flag) {
    if (a === b) return false;
    const [x, y] = a < b ? [a, b] : [b, a];
    const k = x + '|' + y;
    const prev = edgeMap.get(k);
    if (!prev || km < prev.km || (prev.flag === 1 && flag === 0)) {
      if (prev && prev.flag === 0 && flag === 1) return false;
      edgeMap.set(k, { a: x, b: y, km, line, flag });
      return !prev;
    }
    return false;
  }

  let endpointTotal = 0;
  let endpointMatched = 0;
  let sectionsBothMatched = 0;
  let sectionsTotal = 0;
  const linesWithoutSections = [];
  const recordDegree = new Map();

  for (const [k, recs] of recByLine) {
    const [op, line] = k.split('\u0000');
    const secs = secByLine.get(k) || [];
    if (!secs.length) {
      linesWithoutSections.push(op + ' ' + line + '（' + recs.length + ' 站）');
      continue;
    }
    // 車站格網（同線）
    const grid = new Grid(0.01);
    recs.forEach((r, i) => r.coords.forEach((c) => grid.add(c[0], c[1], i)));
    const vix = new VertexIndex();
    const adj = [];
    const addAdj = (u, v, km) => {
      (adj[u] || (adj[u] = [])).push([v, km]);
      (adj[v] || (adj[v] = [])).push([u, km]);
    };
    secs.forEach((c) => {
      const u = vix.get(c[0][0], c[0][1]);
      const v = vix.get(c[c.length - 1][0], c[c.length - 1][1]);
      addAdj(u, v, polylineKm(c));
    });
    // 端點配站
    const vStation = vix.coords.map(([lng, lat]) => {
      let best = -1;
      let bestD = SNAP_M;
      for (const i of new Set(grid.near(lng, lat))) {
        const d = minDistToCoordsM(lng, lat, recs[i].coords);
        if (d <= bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    });
    secs.forEach((c) => {
      sectionsTotal++;
      const u = vix.get(c[0][0], c[0][1]);
      const v = vix.get(c[c.length - 1][0], c[c.length - 1][1]);
      endpointTotal += 2;
      const mu = vStation[u] >= 0;
      const mv = vStation[v] >= 0;
      endpointMatched += (mu ? 1 : 0) + (mv ? 1 : 0);
      if (mu && mv) sectionsBothMatched++;
    });
    // 從每站出發，穿過未標站端點，找相鄰站
    const li = lineIdx(line);
    recs.forEach((r, ri) => {
      const src = [];
      vStation.forEach((s, vi) => {
        if (s === ri) src.push(vi);
      });
      if (!src.length) return;
      const dist = new Map();
      const heap = new Heap();
      // 起點距離＝站中心到該端點的直線距離，終點同樣加上，讓公里約為「站中心到站中心」
      src.forEach((v) => {
        const d0 = haversineKm(r.lat, r.lng, vix.coords[v][1], vix.coords[v][0]);
        if (d0 < (dist.has(v) ? dist.get(v) : Infinity)) {
          dist.set(v, d0);
          heap.push(d0, v);
        }
      });
      const found = new Map();
      while (heap.size) {
        const [d, u] = heap.pop();
        if (d > dist.get(u)) continue;
        const su = vStation[u];
        if (su >= 0 && su !== ri) {
          const t = recs[su];
          const total = d + haversineKm(t.lat, t.lng, vix.coords[u][1], vix.coords[u][0]);
          if (!found.has(su) || total < found.get(su)) found.set(su, total);
          continue; // 碰到其他站就停
        }
        for (const [v, w] of adj[u] || []) {
          const nd = d + w;
          if (nd < (dist.has(v) ? dist.get(v) : Infinity)) {
            dist.set(v, nd);
            heap.push(nd, v);
          }
        }
      }
      for (const [si, km] of found) {
        const a = nodeIndex.get(r.g);
        const b = nodeIndex.get(recs[si].g);
        if (a === b) continue;
        addEdge(a, b, km, li, 0);
        recordDegree.set(r, (recordDegree.get(r) || 0) + 1);
      }
    });
  }

  // ---- 3. 連通分量與孤島 ----
  function components() {
    const adj = nodes.map(() => []);
    for (const e of edgeMap.values()) {
      adj[e.a].push(e.b);
      adj[e.b].push(e.a);
    }
    const comp = new Array(nodes.length).fill(-1);
    const sizes = [];
    for (let s = 0; s < nodes.length; s++) {
      if (comp[s] >= 0) continue;
      const id = sizes.length;
      let size = 0;
      const stack = [s];
      comp[s] = id;
      while (stack.length) {
        const u = stack.pop();
        size++;
        for (const v of adj[u]) {
          if (comp[v] < 0) {
            comp[v] = id;
            stack.push(v);
          }
        }
      }
      sizes.push(size);
    }
    let main = 0;
    sizes.forEach((s, i) => {
      if (s > sizes[main]) main = i;
    });
    return { comp, sizes, main };
  }

  const before = components();

  // 全營運公司的區間圖：端點＋車站群組虛擬點（群組內換線 0 公里）
  const gvix = new VertexIndex();
  const gAdj = [];
  const gAdd = (u, v, km, tag) => {
    (gAdj[u] || (gAdj[u] = [])).push([v, km, tag]);
    (gAdj[v] || (gAdj[v] = [])).push([u, km, tag]);
  };
  const allRecByLine = new Map();
  records.forEach((r) => {
    const k = lineKey(r.op, r.line);
    if (!allRecByLine.has(k)) allRecByLine.set(k, []);
    allRecByLine.get(k).push(r);
  });
  const secTags = []; // tag -> {op,line}
  const tagIdx = new Map();
  const vertexLine = new Map(); // 端點 -> 所屬線 key 集合
  sectionFeatures.forEach((f) => {
    const p = f.properties;
    const k = lineKey(p.N02_004, p.N02_003);
    if (!tagIdx.has(k)) {
      tagIdx.set(k, secTags.length);
      secTags.push({ op: p.N02_004, line: p.N02_003 });
    }
    const tag = tagIdx.get(k);
    partsOf(f.geometry).forEach((c) => {
      if (c.length < 2) return;
      const u = gvix.get(c[0][0], c[0][1]);
      const v = gvix.get(c[c.length - 1][0], c[c.length - 1][1]);
      gAdd(u, v, polylineKm(c), tag);
      for (const w of [u, v]) {
        if (!vertexLine.has(w)) vertexLine.set(w, new Set());
        vertexLine.get(w).add(k);
      }
    });
  });
  // 群組虛擬點
  const groupVertex = new Map();
  const vertexCount = gvix.coords.length;
  let nextId = vertexCount;
  const groupOfVertex = []; // 虛擬點 id -> 群組代碼
  function gv(g) {
    if (!groupVertex.has(g)) {
      groupVertex.set(g, nextId);
      groupOfVertex[nextId] = g;
      nextId++;
    }
    return groupVertex.get(g);
  }
  {
    const recGrid = new Grid(0.01);
    records.forEach((r, i) => r.coords.forEach((c) => recGrid.add(c[0], c[1], i)));
    for (let v = 0; v < vertexCount; v++) {
      const [lng, lat] = gvix.coords[v];
      const ks = vertexLine.get(v);
      let best = -1;
      let bestD = SNAP_M;
      for (const i of new Set(recGrid.near(lng, lat))) {
        const r = records[i];
        if (!ks.has(lineKey(r.op, r.line))) continue;
        const d = minDistToCoordsM(lng, lat, r.coords);
        if (d <= bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) gAdd(v, gv(records[best].g), 0, -1);
    }
  }

  const bridges = [];
  const unreachableComps = [];
  {
    let state = components();
    const mainSet = () => {
      const s = new Set();
      state.comp.forEach((c, i) => {
        if (c === state.main) s.add(nodeIds[i]);
      });
      return s;
    };
    const tried = new Set();
    for (;;) {
      const inMain = mainSet();
      // 依大小由大到小處理小分量
      const order = state.sizes
        .map((s, i) => [s, i])
        .filter(([, i]) => i !== state.main && !tried.has(nodeIds[state.comp.indexOf(i)]))
        .sort((a, b) => b[0] - a[0]);
      if (!order.length) break;
      const ci = order[0][1];
      const members = [];
      state.comp.forEach((c, i) => {
        if (c === ci) members.push(i);
      });
      tried.add(nodeIds[members[0]]);
      // 多源 Dijkstra：從小分量的群組虛擬點出發
      const dist = new Map();
      const prev = new Map();
      const heap = new Heap();
      members.forEach((m) => {
        const v = groupVertex.get(nodeIds[m]);
        if (v === undefined) return;
        dist.set(v, 0);
        prev.set(v, null);
        heap.push(0, v);
      });
      let hit = -1;
      while (heap.size) {
        const [d, u] = heap.pop();
        if (d > dist.get(u)) continue;
        if (d > BRIDGE_LIMIT_KM) break;
        const g = groupOfVertex[u];
        if (g !== undefined && inMain.has(g)) {
          hit = u;
          break;
        }
        for (const [v, w, tag] of gAdj[u] || []) {
          const nd = d + w;
          if (nd < (dist.has(v) ? dist.get(v) : Infinity)) {
            dist.set(v, nd);
            prev.set(v, [u, tag]);
            heap.push(nd, v);
          }
        }
      }
      if (hit < 0) {
        unreachableComps.push(members);
        continue;
      }
      // 回溯路徑，找出從哪個小分量站出發、經過哪些線
      const tagKm = new Map();
      let cur = hit;
      let startGroup = null;
      for (;;) {
        const p = prev.get(cur);
        if (p === null) {
          startGroup = groupOfVertex[cur];
          break;
        }
        const [u, tag] = p;
        if (tag >= 0) {
          const w = (gAdj[u].find((x) => x[0] === cur && x[2] === tag) || [0, 0])[1];
          tagKm.set(tag, (tagKm.get(tag) || 0) + w);
        }
        cur = u;
      }
      // 出發點可能是分量內任一站；若回溯中途經過分量內其他站，取最後離開的那一站
      // （多源 Dijkstra 已保證從距離最短的源出發）
      const viaOther = [...tagKm.entries()].filter(([t]) => !SIX.has(secTags[t].op)).sort((a, b) => b[1] - a[1]);
      const lineLabel = (viaOther.length ? viaOther : [...tagKm.entries()].sort((a, b) => b[1] - a[1]))
        .map(([t]) => secTags[t].line)
        .slice(0, 2)
        .join('・');
      const a = nodeIndex.get(startGroup);
      const b = nodeIndex.get(groupOfVertex[hit]);
      const km = dist.get(hit);
      addEdge(a, b, km, lineIdx(lineLabel + '（只過不停）'), 1);
      bridges.push({
        from: nodes[a].name,
        to: nodes[b].name,
        km: round(km, 1),
        size: members.length,
        via: [...tagKm.entries()].map(([t, k]) => ({ op: secTags[t].op, line: secTags[t].line, km: round(k, 1) })),
      });
      state = components();
    }
  }

  const after = components();
  const isolated = [];
  after.comp.forEach((c, i) => {
    if (c !== after.main) isolated.push(nodes[i]);
  });

  // ---- 4. 合理性檢查 ----
  const edges = [...edgeMap.values()].sort((x, y) => x.a - y.a || x.b - y.b);
  const anomalies = [];
  edges.forEach((e) => {
    const gc = haversineKm(nodes[e.a].lat, nodes[e.a].lng, nodes[e.b].lat, nodes[e.b].lng);
    if (gc < 0.3) return; // 太近時比例無意義
    if (e.km < gc * 0.9 || e.km > gc * 3) {
      anomalies.push({ a: nodes[e.a].name, b: nodes[e.b].name, km: round(e.km, 2), gc: round(gc, 2), line: lineNames[e.line], flag: e.flag });
    }
  });

  // ---- 5. 驗證 ----
  const fail = (m) => {
    throw new Error('驗證失敗：' + m);
  };
  if (nodes.length < 4200 || nodes.length > 4450) fail('節點數 ' + nodes.length);
  if (new Set(nodeIds).size !== nodeIds.length) fail('重複 id');
  const seen = new Set();
  edges.forEach((e) => {
    if (!(e.a >= 0 && e.a < nodes.length && e.b >= 0 && e.b < nodes.length)) fail('邊索引無效');
    if (e.a === e.b) fail('自環');
    const k = e.a + '|' + e.b;
    if (seen.has(k)) fail('重複邊');
    seen.add(k);
    if (!(e.km > 0)) fail('非正公里 ' + nodes[e.a].name + '-' + nodes[e.b].name);
  });

  // ---- 6. 輸出 ----
  const network = {
    meta: {
      title: '背包客車站旅程（實驗）車站與路網資料',
      source: '国土数値情報（鉄道データ）2025年度版',
      publisher: '国土交通省',
      source_url: 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html',
      license: 'CC BY 4.0',
      license_url: 'https://creativecommons.org/licenses/by/4.0/',
      data_date: '2025-12-31',
      retrieved: '2026-11-29',
      version: 'N02-25',
      processing:
        'Listmap 加工：篩選六家日本旅客鐵道公司（北海道、東日本、東海、西日本、四國、九州）的車站、依群組代碼（N02_005g）合併共站、' +
        '由鐵道區間算出相鄰站與路徑公里（沿折線大圓距離加總，取 1 位小數）、座標取 ' + coordDigits + ' 位小數、' +
        '必要時以其他鐵道的連接段銜接孤島（旗標 1，只過不停）。',
      disclaimer:
        '本資料由 Listmap 加工，不是政府或各鐵路公司製作；Listmap 與日本政府及各鐵路公司沒有隸屬、授權或背書關係。' +
        '資料不作導航、測量或購票，遊戲旅費不是真實票價。',
      format: {
        nodes: '[群組代碼, 站名, 緯度, 經度]，依群組代碼排序，位置即索引',
        edges: '[節點索引a, 節點索引b, 路徑公里, 線名索引, 旗標(0 一般；1 其他鐵道連接段，只過不停)]',
      },
    },
    lines: lineNames,
    nodes: nodes.map((n) => [n.id, n.name, round(n.lat, coordDigits), round(n.lng, coordDigits)]),
    edges: edges.map((e) => [e.a, e.b, Math.max(0.1, round(e.km, 1)), e.line, e.flag]),
  };
  const text = JSON.stringify(network);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'network.json'), text + '\n');
  const bytes = Buffer.byteLength(text + '\n');
  const gz = require('zlib').gzipSync(text + '\n').length;

  // ---- 7. 任務題庫 ----
  let missionReport = null;
  if (args.missions && args.missions !== true) {
    missionReport = buildMissions(args.missions, nodes, outDir);
  }

  // ---- 8. 建置報告（給 README 與人工檢查） ----
  const report = {
    nodes: nodes.length,
    edges: edges.length,
    bridgeEdges: edges.filter((e) => e.flag === 1).length,
    lines: lineNames.length,
    bytes,
    gzipBytes: gz,
    sixRecords: sixRecords.length,
    sixSections: sixSectionCount,
    sectionsBothEndsMatched: sectionsBothMatched + ' / ' + sectionsTotal,
    endpointMatchRate: round((endpointMatched / endpointTotal) * 100, 2) + '%',
    recordsWithoutEdge: sixRecords.filter((r) => !recordDegree.get(r)).map((r) => r.op + ' ' + r.line + ' ' + r.name),
    linesWithoutSections,
    renamedStations: renamed.map((n) => n.id + ' ' + n.name),
    groupsWithMultipleNames: multiName.map((n) => n.id + ' ' + n.names.join('／')),
    componentsBefore: before.sizes.length,
    mainBefore: before.sizes[before.main],
    componentsAfter: after.sizes.length,
    mainAfter: after.sizes[after.main],
    mainCoverage: round((after.sizes[after.main] / nodes.length) * 100, 2) + '%',
    bridges,
    isolated: isolated.map((n) => n.id + ' ' + n.name + '（' + n.lines.join('、') + '）'),
    anomalies,
    missions: missionReport,
  };
  if (args.report) fs.writeFileSync(path.resolve(args.report), JSON.stringify(report, null, 2) + '\n');
  console.log('節點 ' + report.nodes + '、邊 ' + report.edges + '（連接段 ' + report.bridgeEdges + '）、線名 ' + report.lines);
  console.log('network.json ' + bytes + ' 位元組（gzip ' + gz + '）' + (bytes > MAX_BYTES ? '  ⚠ 超過 400 KB' : ''));
  console.log('區間端點配對率 ' + report.endpointMatchRate + '；兩端皆配到站的區間 ' + report.sectionsBothEndsMatched);
  console.log('沒有任何邊的車站紀錄 ' + report.recordsWithoutEdge.length + ' 筆；沒有區間的路線 ' + linesWithoutSections.length);
  console.log('連通分量：補接前 ' + report.componentsBefore + '（最大 ' + report.mainBefore + '），補接後 ' + report.componentsAfter + '（最大 ' + report.mainAfter + '，涵蓋 ' + report.mainCoverage + '）');
  console.log('孤島連接段 ' + bridges.length + ' 條：');
  bridges.forEach((b) => console.log('  ' + b.from + ' — ' + b.to + ' ' + b.km + ' 公里（分量 ' + b.size + ' 站；經 ' + b.via.map((v) => v.op + v.line).join('、') + '）'));
  console.log('未接回的站 ' + isolated.length + '：' + isolated.map((n) => n.name).join('、'));
  console.log('公里異常 ' + anomalies.length + ' 條' + (anomalies.length ? '：' : ''));
  anomalies.slice(0, 40).forEach((a) => console.log('  ' + a.a + '—' + a.b + ' ' + a.km + ' 公里（直線 ' + a.gc + '）' + a.line));
  if (missionReport) console.log('任務 ' + missionReport.count + ' 題；未解析站名 ' + missionReport.unresolved.length);
  if (bytes > MAX_BYTES) process.exitCode = 2;
}

/**
 * 任務草稿 → missions.json。站名須能解析到節點：同名節點中取離草稿座標最近、且 3 公里內者。
 */
function buildMissions(file, nodes, outDir) {
  const draft = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  const list = Array.isArray(draft) ? draft : draft.missions;
  const byName = new Map();
  nodes.forEach((n) =>
    n.names.forEach((nm) => {
      if (!byName.has(nm)) byName.set(nm, []);
      byName.get(nm).push(n);
    })
  );
  const unresolved = [];
  const missions = list.map((m) => {
    const ids = [];
    (m.stations || []).forEach((s) => {
      const cands = byName.get(s.name) || [];
      let best = null;
      let bestD = 3;
      cands.forEach((n) => {
        const d = typeof s.lat === 'number' ? haversineKm(s.lat, s.lng, n.lat, n.lng) : 0;
        if (d <= bestD) {
          bestD = d;
          best = n;
        }
      });
      if (best) ids.push(best.id);
      else unresolved.push(m.id + ' ' + s.name);
    });
    return {
      id: m.id,
      bank: m.bank,
      region: m.region,
      stations: (m.stations || []).map((s) => s.name),
      nodes: [...new Set(ids)],
      prompt: m.prompt,
      options: m.options,
      answer: m.answer,
      explain: m.explain,
      source_label: m.source_label,
      source_url: m.source_url,
      source_quote: m.source_quote || '',
      wikidata: m.wikidata || null,
      source_checked: m.source_checked,
      difficulty: m.difficulty,
      reward: m.reward,
    };
  });
  const out = {
    meta: {
      title: '背包客車站旅程（實驗）任務題庫',
      note: '題目為 Listmap 自己的句子；每題附出處與查閱日。nodes 為 network.json 的群組代碼。',
      network_version: 'N02-25',
    },
    missions,
  };
  fs.writeFileSync(path.join(outDir, 'missions.json'), JSON.stringify(out, null, 1) + '\n');
  return { count: missions.length, unresolved };
}

main();
