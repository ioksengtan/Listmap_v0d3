#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）資料建置腳本。
 *
 * 用法：
 *   node scripts/build-jr-station-data.js --station <N02-25_Station.geojson> \
 *        --section <N02-25_RailroadSection.geojson> [--missions <任務草稿.json>] [--out <輸出資料夾>]
 *        [--report <建置報告.json>] [--prefectures <都道府縣界線.geojson>]
 *
 * --report 寫出建置報告（端點配對率、孤島連接段、公里異常邊、去前綴與重名清單），不含原始 GeoJSON。
 * --prefectures 預設 data/boundaries/japan-prefectures.geojson，只用來替重名站的顯示名加都道府縣。
 *
 * 輸入是国土数値情報（鐵道資料）2025 年度版（國土交通省，創用 CC 姓名標示 4.0）。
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

// 原資料站名帶那兩個拉丁字母前綴的六家公司車站：只處理這份明確對照表（N02-25 實際命中 11 站）。
// 不在表內的名稱若含該字樣（半形或全形），建置直接失敗並印出名稱，不靜默改名。
const LATIN_PREFIX = 'JR';
const PREFIX_RENAME = {
  [LATIN_PREFIX + '藤森']: '藤森', // 006199 奈良線
  [LATIN_PREFIX + '小倉']: '小倉', // 006339 奈良線（京都府宇治市）
  [LATIN_PREFIX + '総持寺']: '総持寺', // 006498 東海道線
  [LATIN_PREFIX + '三山木']: '三山木', // 006636 片町線
  [LATIN_PREFIX + '淡路']: '淡路', // 006872 おおさか東線
  [LATIN_PREFIX + '野江']: '野江', // 007041 おおさか東線
  [LATIN_PREFIX + '難波']: '難波', // 007321 関西線
  [LATIN_PREFIX + '河内永和']: '河内永和', // 007344 おおさか東線
  [LATIN_PREFIX + '俊徳道']: '俊徳道', // 007376 おおさか東線
  [LATIN_PREFIX + '長瀬']: '長瀬', // 007422 おおさか東線
  [LATIN_PREFIX + '五位堂']: '五位堂', // 007782 和歌山線
};
const LATIN_GUARD = /[JＪ][RＲ]/;
// 都道府縣名轉成台灣繁體中文寫法（只換字形，不改名稱）
const PREF_CHARS = { '県': '縣', '静': '靜', '徳': '德', '児': '兒', '広': '廣', '縄': '繩' };
function prefZh(name) {
  return name.replace(/[県静徳児広縄]/g, (c) => PREF_CHARS[c]);
}

/** 點是否在多邊形環內（射線法，[lng,lat]）。 */
function inRing(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** 由都道府縣界線（国土数値情報行政區域資料，經 Listmap 簡化）判斷站位置所屬都道府縣；落在簡化後的界外時取最近的頂點。 */
function makePrefLookup(file) {
  const feats = JSON.parse(fs.readFileSync(file, 'utf8')).features;
  const polys = [];
  feats.forEach((f) => {
    const list = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    list.forEach((p) => polys.push({ name: f.properties.name, rings: p }));
  });
  return (lat, lng) => {
    for (const p of polys) {
      if (inRing(lng, lat, p.rings[0]) && !p.rings.slice(1).some((h) => inRing(lng, lat, h))) return { name: p.name, inside: true };
    }
    let best = null;
    let bestD = Infinity;
    for (const p of polys) {
      for (const c of p.rings[0]) {
        const d = haversineKm(lat, lng, c[1], c[0]);
        if (d < bestD) {
          bestD = d;
          best = p.name;
        }
      }
    }
    return { name: best, inside: false, km: bestD };
  };
}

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
  const prefPath = path.resolve(args.prefectures || path.join(ROOT, 'data/boundaries/japan-prefectures.geojson'));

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
  const latinFailures = [];
  const parenFailures = [];
  const nodes = nodeIds.map((id) => {
    const g = groups.get(id);
    const lat = g.lats.reduce((a, b) => a + b, 0) / g.lats.length;
    const lng = g.lngs.reduce((a, b) => a + b, 0) / g.lngs.length;
    // 站名若帶那兩個拉丁字母前綴（京阪神一帶為區別私鐵同名站而加的），依 PREFIX_RENAME 對照表改顯示名；
    // 原名保留在 names，供任務草稿比對
    const raw = [...g.names][0];
    [...g.names].forEach((nm) => {
      if (LATIN_GUARD.test(nm) && !Object.prototype.hasOwnProperty.call(PREFIX_RENAME, nm)) latinFailures.push(id + ' ' + nm);
      if (/[（）()]/.test(nm)) parenFailures.push(id + ' ' + nm);
    });
    const base = Object.prototype.hasOwnProperty.call(PREFIX_RENAME, raw) ? PREFIX_RENAME[raw] : raw;
    return { id, name: base, baseName: base, rawName: raw, names: [...g.names, base], lat, lng, ops: [...g.ops], lines: [...g.lines] };
  });
  if (latinFailures.length) {
    throw new Error('站名含拉丁字母前綴但不在 PREFIX_RENAME 對照表內（請人工確認後加入對照表）：\n  ' + latinFailures.join('\n  '));
  }
  if (parenFailures.length) {
    // 顯示名的括號保留給重名區分用（引擎以結尾括號辨識），原名不得自帶括號
    throw new Error('站名本身含括號，與重名區分的括號衝突：\n  ' + parenFailures.join('\n  '));
  }
  const hitPrefix = new Set(nodes.filter((n) => n.rawName !== n.baseName).map((n) => n.rawName));
  const unusedPrefix = Object.keys(PREFIX_RENAME).filter((k) => !hitPrefix.has(k));
  const multiName = nodes.filter((n) => groups.get(n.id).names.size > 1);
  const renamed = nodes.filter((n) => n.rawName !== n.baseName);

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
    if (!LINE_RENAME[raw] && LATIN_GUARD.test(raw)) throw new Error('線名含拉丁字母前綴但不在 LINE_RENAME 對照表內：' + raw);
    const name = LINE_RENAME[raw] || raw;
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

  // ---- 5b. 重名站：顯示名重複者一律加括號區分（都道府縣；同一都道府縣內再重複時改用線名） ----
  const prefLookup = makePrefLookup(prefPath);
  const lineRecordCount = new Map();
  sixRecords.forEach((r) => lineRecordCount.set(r.line, (lineRecordCount.get(r.line) || 0) + 1));
  const byBase = new Map();
  nodes.forEach((n) => {
    if (!byBase.has(n.baseName)) byBase.set(n.baseName, []);
    byBase.get(n.baseName).push(n);
  });
  const duplicates = [];
  for (const [base, list] of byBase) {
    if (list.length < 2) continue;
    list.forEach((n) => {
      n.pref = prefLookup(n.lat, n.lng);
    });
    const prefCount = new Map();
    list.forEach((n) => prefCount.set(n.pref.name, (prefCount.get(n.pref.name) || 0) + 1));
    list.forEach((n) => {
      if (prefCount.get(n.pref.name) === 1) {
        n.name = base + '（' + prefZh(n.pref.name) + '）';
        n.suffixBy = 'prefecture';
        return;
      }
      // 同一都道府縣內同名：取這站獨有的線名（優先在來線，再取全國站數較多的線，最後依字串排序）
      const others = new Set();
      list.filter((o) => o !== n && o.pref.name === n.pref.name).forEach((o) => o.lines.forEach((l) => others.add(l)));
      const own = n.lines.filter((l) => !others.has(l));
      own.sort((a, b) => (/新幹線/.test(a) - /新幹線/.test(b)) || (lineRecordCount.get(b) - lineRecordCount.get(a)) || (a < b ? -1 : a > b ? 1 : 0));
      if (!own.length) fail('同名站 ' + base + '（' + n.id + '）找不到可區分的線名');
      n.name = base + '（' + (LINE_RENAME[own[0]] || own[0]) + '）';
      n.suffixBy = 'line';
    });
    duplicates.push({
      base,
      nodes: list.map((n) => ({ id: n.id, name: n.name, by: n.suffixBy, prefecture: n.pref.name, prefectureInside: n.pref.inside, lines: n.lines })),
    });
  }
  nodes.forEach((n) => {
    if (n.name !== n.baseName) n.names.push(n.name);
  });
  {
    const seenNames = new Map();
    nodes.forEach((n) => {
      if (seenNames.has(n.name)) fail('顯示名仍重複：' + n.name + '（' + seenNames.get(n.name) + '、' + n.id + '）');
      seenNames.set(n.name, n.id);
    });
  }

  // ---- 6. 輸出 ----
  const network = {
    meta: {
      title: '背包客車站旅程（實驗）車站與路網資料',
      source: '国土数値情報（鉄道データ）2025年度版',
      publisher: '国土交通省',
      source_url: 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html',
      license: 'CC BY 4.0',
      license_url: 'https://creativecommons.org/licenses/by/4.0/',
      terms_url: 'https://nlftp.mlit.go.jp/ksj/other/agreement.html',
      data_date: '2025-12-31',
      retrieved: '2026-11-29',
      version: 'N02-25',
      processing:
        'Listmap 加工：篩選六家日本旅客鐵道公司（北海道、東日本、東海、西日本、四國、九州）的車站、依群組代碼（N02_005g）合併共站、' +
        '由鐵道區間算出相鄰站與路徑公里（沿折線大圓距離加總，取 1 位小數）、座標取 ' + coordDigits + ' 位小數、' +
        '必要時以其他鐵道的連接段銜接孤島（旗標 1，只過不停）；' +
        '站名的拉丁字母前綴依明確對照表去除（' + renamed.length + ' 站）；顯示名重複的站加括號區分（' + duplicates.length + ' 組），' +
        '括號內為都道府縣（依「国土数値情報（行政区域データ）」2026年版〔国土交通省，CC BY 4.0，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html 〕經 Listmap 簡化的界線判斷）或線名。',
      disclaimer:
        '本資料由 Listmap 加工，不是政府或各鐵路公司製作；Listmap 與日本政府及各鐵路公司沒有隸屬、授權或背書關係。' +
        '資料不作導航、測量或購票，遊戲旅費不是真實票價。',
      companies: SIX_OPS,
      node_fields_inherited:
        '每個節點的來源與擷取日不在節點重複，統一繼承本 meta 的 source、source_url、terms_url、license、license_url、data_date、retrieved。',
      format: {
        nodes: '[群組代碼, 站名, 緯度, 經度, [營運公司索引（指向 meta.companies）...]]，依群組代碼排序，位置即索引',
        edges: '[節點索引a, 節點索引b, 路徑公里, 線名索引, 旗標(0 一般；1 其他鐵道連接段，只過不停)]',
      },
    },
    lines: lineNames,
    nodes: nodes.map((n) => [n.id, n.name, round(n.lat, coordDigits), round(n.lng, coordDigits), n.ops.map((o) => SIX_OPS.indexOf(o)).sort((a, b) => a - b)]),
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
    renamedStations: renamed.map((n) => ({ id: n.id, raw: n.rawName, base: n.baseName, name: n.name })),
    prefixRenameUnused: unusedPrefix,
    duplicateNames: duplicates,
    multiCompanyNodes: nodes.filter((n) => n.ops.length > 1).map((n) => n.id + ' ' + n.name + '：' + n.ops.join('、')),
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
  console.log('去除前綴 ' + renamed.length + ' 站：' + renamed.map((n) => n.id + ' ' + n.name).join('、') + (unusedPrefix.length ? '（對照表未命中 ' + unusedPrefix.length + '）' : ''));
  console.log('重名 ' + duplicates.length + ' 組：' + duplicates.map((d) => d.nodes.map((x) => x.name).join('／')).join('；'));
  if (missionReport) console.log('任務 ' + missionReport.count + ' 題；未解析站名 ' + missionReport.unresolved.length);
  if (args.report) console.log('建置報告寫入 ' + path.resolve(args.report));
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
