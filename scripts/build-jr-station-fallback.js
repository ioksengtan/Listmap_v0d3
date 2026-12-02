#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）：冷卻保底內容（車站小檔案、路線小測驗）用的兩個資料檔。
 *
 * 用法：
 *   node scripts/build-jr-station-fallback.js [--wikidata <prefectures-wikidata.json>] [--margin-km 3] [--report]
 *
 * 輸出（都在 exp/jr-station-stamps-data/）：
 *   prefectures.json          47 個都道府縣：維基資料條目、中文與日文名、行政廳所在地、面積（單一值才有）、
 *                             相鄰縣（排除待確認配對）與 P47 全部相鄰縣（只供出題避開）、八大地方分組。
 *   station-prefectures.json  依 network.json 節點順序，每站一個都道府縣索引；-1 代表不標示（界外或靠近縣界）。
 *
 * --wikidata：離線整理好的維基資料（CC0）都道府縣檔。沒給時沿用既有 prefectures.json 的都道府縣內容，只重算站的所屬都道府縣。
 * --margin-km：邊界保守距離（預設 3 公里）。站到「其他都道府縣」多邊形邊線的最短距離小於這個值，就記 -1。
 * --report：另外印出 3 公里與 5 公里各排除幾站（不寫檔）。
 * 不需要網路，不新增套件。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'exp/jr-station-stamps-data');
const NETWORK = path.join(DATA_DIR, 'network.json');
const BOUNDARY = path.join(ROOT, 'data/boundaries/japan-prefectures.geojson');
const OUT_PREF = path.join(DATA_DIR, 'prefectures.json');
const OUT_STATION = path.join(DATA_DIR, 'station-prefectures.json');
const RETRIEVED = '2026-12-03';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}
function fail(msg) {
  console.error('建置失敗：' + msg);
  process.exit(1);
}

// 八大地方區分（依都道府縣名稱對應；只用來挑「同地區」的干擾答案，畫面不顯示）
const REGION_OF = {
  hokkaido: ['北海道'],
  tohoku: ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'],
  kanto: ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県'],
  chubu: ['新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県'],
  kinki: ['三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
  chugoku: ['鳥取県', '島根県', '岡山県', '広島県', '山口県'],
  shikoku: ['徳島県', '香川県', '愛媛県', '高知県'],
  kyushu: ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'],
};
// 維基資料 P47 有列、但整理時標「待確認」的配對（陸地、跨橋或海上相鄰無法由查詢證實）：不當正解、不寫進畫面
const PENDING_PAIRS = [
  ['北海道', '青森縣'], ['東京都', '千葉縣'], ['兵庫縣', '德島縣'], ['岡山縣', '香川縣'], ['廣島縣', '愛媛縣'], ['鹿兒島縣', '沖繩縣'],
];

function haversineKm(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLng = (lng2 - lng1) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** 點是否在多邊形環內（射線法，[lng,lat]）；與 build-jr-station-data.js 相同。 */
function inRing(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** 點到線段的距離（公里；在點的緯度做等距圓柱投影，數公里尺度誤差可忽略）。 */
function segKm(lat, lng, a, b) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  const ax = (a[0] - lng) * kx, ay = (a[1] - lat) * ky;
  const bx = (b[0] - lng) * kx, by = (b[1] - lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx, py = ay + t * dy;
  return Math.sqrt(px * px + py * py);
}

function loadBoundaries() {
  const feats = JSON.parse(fs.readFileSync(BOUNDARY, 'utf8')).features;
  if (feats.length !== 47) fail('都道府縣界線應有 47 個圖徵，實際 ' + feats.length);
  const polys = [];
  feats.forEach((f, pi) => {
    const list = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    list.forEach((p) => {
      const rings = p.map((ring) => {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        ring.forEach(([x, y]) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); });
        return { pts: ring, minX, minY, maxX, maxY };
      });
      polys.push({ pref: pi, rings });
    });
  });
  return { names: feats.map((f) => f.properties.name), polys };
}

/** 站在哪個都道府縣的簡化多邊形內（與 build-jr-station-data.js 的 makePrefLookup 同一判斷）；不在任何多邊形內回傳 -1。 */
function insidePref(B, lat, lng) {
  for (const p of B.polys) {
    const outer = p.rings[0];
    if (lng < outer.minX || lng > outer.maxX || lat < outer.minY || lat > outer.maxY) continue;
    if (inRing(lng, lat, outer.pts) && !p.rings.slice(1).some((h) => inRing(lng, lat, h.pts))) return p.pref;
  }
  return -1;
}

/** 站到「其他都道府縣」多邊形邊線的最短距離（公里）；超過 capKm 就回傳 Infinity。海岸線屬於自己縣的多邊形，不計入。 */
function otherPrefEdgeKm(B, pref, lat, lng, capKm) {
  const padY = capKm / 110.57;
  const padX = capKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  let best = Infinity;
  for (const p of B.polys) {
    if (p.pref === pref) continue;
    for (const r of p.rings) {
      if (lng < r.minX - padX || lng > r.maxX + padX || lat < r.minY - padY || lat > r.maxY + padY) continue;
      const pts = r.pts;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if ((a[1] < lat - padY && b[1] < lat - padY) || (a[1] > lat + padY && b[1] > lat + padY)) continue;
        if ((a[0] < lng - padX && b[0] < lng - padX) || (a[0] > lng + padX && b[0] > lng + padX)) continue;
        const d = segKm(lat, lng, a, b);
        if (d < best) best = d;
      }
    }
  }
  return best <= capKm ? best : Infinity;
}

function buildPrefectures(wikidataPath, boundaryNames) {
  if (!wikidataPath) {
    if (!fs.existsSync(OUT_PREF)) fail('沒有 --wikidata，也找不到既有的 prefectures.json');
    const old = JSON.parse(fs.readFileSync(OUT_PREF, 'utf8'));
    return old;
  }
  const src = JSON.parse(fs.readFileSync(wikidataPath, 'utf8'));
  const list = src.prefectures;
  if (!Array.isArray(list) || list.length !== 47) fail('維基資料檔應有 47 筆都道府縣');
  const byJa = new Map(list.map((p) => [p.ja, p]));
  const byQid = new Map(list.map((p) => [p.qid, p]));
  const pending = new Set(PENDING_PAIRS.map((x) => x.slice().sort().join('|')));
  const pairKey = (a, b) => [a, b].sort().join('|');
  // 待確認配對要和來源檔的 flags 對得上（兩邊都標）
  PENDING_PAIRS.forEach(([a, b]) => {
    const pa = list.find((p) => p.zh === a), pb = list.find((p) => p.zh === b);
    if (!pa || !pb) fail('待確認配對找不到：' + a + '／' + b);
    if (!pa.flags.some((f) => f.startsWith(b + '：')) || !pb.flags.some((f) => f.startsWith(a + '：'))) fail('待確認配對與來源 flags 不符：' + a + '／' + b);
    if (!pa.neighbors.some((n) => n.qid === pb.qid)) fail('待確認配對不在 P47：' + a + '／' + b);
  });
  // 來源 flags 裡所有「待確認」的相鄰配對都要在上面的清單
  list.forEach((p) => p.flags.forEach((f) => {
    const m = f.match(/^(.+?)：P47/);
    if (m && !pending.has(pairKey(p.zh, m[1]))) fail('來源有未列入的待確認配對：' + p.zh + '／' + m[1]);
  }));
  const regionByJa = new Map();
  Object.keys(REGION_OF).forEach((r) => REGION_OF[r].forEach((ja) => regionByJa.set(ja, r)));
  const prefectures = boundaryNames.map((ja) => {
    const p = byJa.get(ja);
    if (!p) fail('維基資料檔沒有 ' + ja);
    if (!regionByJa.has(ja)) fail('沒有地方分組：' + ja);
    if (!p.capital || !/^Q\d+$/.test(p.capital.qid) || !p.capital.zh) fail(ja + ' 行政廳所在地');
    if (!(p.areaKm2 === null || (typeof p.areaKm2 === 'number' && p.areaKm2 > 0))) fail(ja + ' 面積');
    // P47 兩個方向取聯集（來源檔已是對稱的；這裡再保險一次）
    const all = new Set(p.neighbors.map((n) => n.qid));
    list.forEach((o) => { if (o.neighbors.some((n) => n.qid === p.qid)) all.add(o.qid); });
    const allZh = [...all].map((q) => {
      if (!byQid.has(q)) fail(ja + ' 的 P47 指向白名單外的 ' + q);
      return byQid.get(q).zh;
    });
    const order = (a, b) => boundaryNames.indexOf(byQid.get(list.find((x) => x.zh === a).qid).ja) - boundaryNames.indexOf(byQid.get(list.find((x) => x.zh === b).qid).ja);
    allZh.sort(order);
    return {
      qid: p.qid,
      zh: p.zh,
      ja: p.ja,
      region: regionByJa.get(ja),
      capital: { qid: p.capital.qid, zh: p.capital.zh },
      areaKm2: p.areaKm2,
      neighbors: allZh.filter((z) => !pending.has(pairKey(p.zh, z))),
      neighborsAll: allZh,
    };
  });
  return {
    meta: {
      title: '背包客車站旅程（實驗）都道府縣小檔案資料',
      source: 'Wikidata（維基資料）結構化資料：P36 行政廳所在地、P2046 面積、P47 相鄰行政實體',
      source_url: 'https://www.wikidata.org/',
      license: 'CC0 1.0',
      license_url: 'https://www.wikidata.org/wiki/Wikidata:Licensing',
      retrieved: src.retrievedAt || RETRIEVED,
      version: 'wikidata-' + (src.retrievedAt || RETRIEVED),
      processing: 'Listmap 加工：以現行 47 個都道府縣篩選、依界線檔順序排列；中文名稱只轉台灣繁體字形；面積只在維基資料有單一值時收錄（北海道與愛知縣有兩個值，記 null）；' +
        'neighbors 為 P47 相鄰縣扣除 6 組關係類型待確認的配對（' + PENDING_PAIRS.map((x) => x.join('／')).join('、') + '），neighborsAll 為 P47 全部（只供出題時避開，不顯示）；region 為八大地方區分，只用來挑干擾答案。',
      tokyo_capital_note: '東京都的行政廳所在地依維基資料 P36 為新宿區，並以東京都官方頁 https://www.seisakukikaku.metro.tokyo.lg.jp/about/syozaichi 核對（2026-12-03）。',
      fields: ['qid', 'zh', 'ja', 'region', 'capital{qid,zh}', 'areaKm2', 'neighbors', 'neighborsAll'],
      pending_pairs: PENDING_PAIRS.map((x) => x.join('／')),
    },
    prefectures,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const marginKm = args['margin-km'] != null ? Number(args['margin-km']) : 3;
  if (!(marginKm >= 0 && marginKm <= 50)) fail('--margin-km 要在 0..50');
  const B = loadBoundaries();
  const prefJson = buildPrefectures(args.wikidata ? path.resolve(args.wikidata) : null, B.names);
  if (prefJson.prefectures.length !== 47) fail('prefectures.json 應有 47 筆');
  prefJson.prefectures.forEach((p, i) => { if (p.ja !== B.names[i]) fail('都道府縣順序與界線檔不符：' + p.ja); });

  const net = JSON.parse(fs.readFileSync(NETWORK, 'utf8'));
  const cap = Math.max(marginKm, 5);
  const rows = net.nodes.map((n) => {
    const lat = n[2], lng = n[3];
    const inside = insidePref(B, lat, lng);
    const edgeKm = inside < 0 ? null : otherPrefEdgeKm(B, inside, lat, lng, cap);
    return { inside, edgeKm };
  });
  const outside = rows.filter((r) => r.inside < 0).length;
  const within = (km) => rows.filter((r) => r.inside >= 0 && r.edgeKm < km).length;
  const pref = rows.map((r) => (r.inside < 0 || r.edgeKm < marginKm ? -1 : r.inside));
  const counts = {};
  pref.forEach((p) => { if (p >= 0) counts[prefJson.prefectures[p].zh] = (counts[prefJson.prefectures[p].zh] || 0) + 1; });

  const stationJson = {
    meta: {
      title: '背包客車站旅程（實驗）車站所屬都道府縣',
      network_version: (net.meta && net.meta.version) || '',
      nodes: net.nodes.length,
      boundary_source: '「国土数値情報（行政区域データ）」2026年版（国土交通省，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html ），經 Listmap 簡化（data/boundaries/japan-prefectures.geojson）',
      boundary_license: 'CC BY 4.0',
      boundary_license_url: 'https://creativecommons.org/licenses/by/4.0/',
      station_source: '「国土数値情報（鉄道データ）」2025年度版（国土交通省，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html ），經 Listmap 加工（network.json）',
      retrieved: RETRIEVED,
      algorithm: '站座標（network.json）落在哪個都道府縣的簡化多邊形內（射線法，與 build-jr-station-data.js 判斷重名站的方式相同）；落在所有多邊形外記 -1；' +
        '落在多邊形內但離其他都道府縣多邊形的邊線不到邊界保守距離也記 -1（簡化界線在縣界附近可能判錯）。海岸線屬於自己縣的多邊形，不計入距離。',
      margin_km: marginKm,
      excluded_outside: outside,
      excluded_near_border: within(marginKm),
      excluded_total: pref.filter((p) => p < 0).length,
      near_border_if_3km: within(3),
      near_border_if_5km: within(5),
      index_meaning: '陣列位置＝network.json 節點索引；值＝prefectures.json 的都道府縣索引（0..46），-1＝不標示',
    },
    pref,
  };
  if (pref.length !== net.nodes.length) fail('站數不符');

  console.log('都道府縣 47 筆；站 ' + net.nodes.length + '：界外 ' + outside + '、離他縣邊線 <3 公里 ' + within(3) + '、<5 公里 ' + within(5) +
    '；保守距離 ' + marginKm + ' 公里時共記 -1 ' + stationJson.meta.excluded_total + ' 站');
  if (args.report) {
    console.log('各都道府縣站數：' + JSON.stringify(counts));
    return;
  }
  fs.writeFileSync(OUT_PREF, JSON.stringify(prefJson) + '\n');
  fs.writeFileSync(OUT_STATION, JSON.stringify(stationJson) + '\n');
  console.log('已寫入 ' + path.relative(ROOT, OUT_PREF) + '（' + fs.statSync(OUT_PREF).size + ' 位元組）、' + path.relative(ROOT, OUT_STATION) + '（' + fs.statSync(OUT_STATION).size + ' 位元組）');
}

main();
