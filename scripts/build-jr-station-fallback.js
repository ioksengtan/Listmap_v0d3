#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）：冷卻保底內容（車站小檔案、路線小測驗）用的兩個資料檔。
 *
 * 用法：
 *   node scripts/build-jr-station-fallback.js [--wikidata <prefectures-wikidata.json> --gsi <gsi-r8-07-areas.json>] [--margin-km 3] [--report]
 *
 * 輸出（都在 exp/jr-station-stamps-data/）：
 *   prefectures.json          47 個都道府縣：維基資料條目、中文與日文名、都道府縣廳所在地、國土地理院面積、
 *                             陸地相鄰（由界線檔的共用邊算出）與「維基資料 P47 ∪ 陸地相鄰」（只供出題避開）、八大地方分組。
 *   station-prefectures.json  依 network.json 節點順序，每站一個都道府縣索引；-1 代表不標示（界外或靠近都道府縣界）。
 *
 * --wikidata：離線整理好的維基資料（CC0）都道府縣檔（名稱、都道府縣廳所在地、P47）。
 * --gsi：國土地理院令和 8 年 7 月 1 日面積調的數字（只有數字，見 README）。
 *   兩個都沒給時沿用既有 prefectures.json 的名稱、所在地與面積，但陸地相鄰一律由界線檔重算。
 * --margin-km：邊界保守距離（預設 3 公里）。站到「其他都道府縣」多邊形邊線的最短距離小於這個值，就記 -1。
 * --report：另外印出 3 公里與 5 公里各排除幾站、陸地相鄰清單（不寫檔）。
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
// 陸地相鄰的判定：兩個都道府縣的多邊形有共用的邊（座標取到 0.0001 度後，連續兩個頂點構成的線段兩邊都有），共用邊總長 > 0 才算。
// 只隔海、只靠橋連接的配對沒有共用邊，不算；只有零星重合點（沒有連續兩點）也不算。
const LAND_COORD_DECIMALS = 4;
// 維基資料 P47 有、但界線檔沒有共用邊的配對，寫進 meta 時附的說明（只用於說明文字；是否相鄰仍由程式算）。
// 程式算出的差異若不在這張表，建置直接失敗，避免說明與資料脫節。
const SEA_PAIR_NOTES = {
  '北海道|青森縣': '隔津輕海峽',
  '兵庫縣|德島縣': '隔鳴門海峽（淡路島與四國之間），靠橋相連',
  '岡山縣|香川縣': '隔瀨戶內海，靠瀨戶大橋相連；界線只有零星重合點、沒有共用邊',
  '廣島縣|愛媛縣': '隔瀨戶內海，靠島波海道的橋相連',
  '山口縣|福岡縣': '隔關門海峽',
  '沖繩縣|鹿兒島縣': '隔海',
};
// 都道府縣廳所在地的補充說明（只放需要讓讀者查得到或避免誤會的兩筆）
const CAPITAL_NOTES = {
  東京都: { note: '依東京都官方說明，都廳位在新宿區西新宿', source: { label: '東京都政策企画局：都廳所在地', url: 'https://www.seisakukikaku.metro.tokyo.lg.jp/about/syozaichi' } },
  埼玉縣: { note: '日文正式名稱為さいたま市' },
};
const GSI_META = {
  source: '出典：国土地理院ウェブサイト（令和8年全国都道府県市区町村別面積調，2026年7月1日時點）',
  source_urls: ['https://www.gsi.go.jp/KOKUJYOHO/MENCHO-title.htm', 'https://www.gsi.go.jp/KOKUJYOHO/MENCHO/backnumber/R8_07_sanko.pdf'],
  license: '国土地理院コンテンツ利用規約（公共資料利用規約第 1.0 版）',
  license_url: 'https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html',
  processing: '面積四捨五入到整數，由 Listmap 加工；不是国土地理院製作的頁面或資料。',
  as_of: '2026-07-01',
};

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
  return { names: feats.map((f) => f.properties.name), polys, feats };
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

/** 每個圖徵的所有環（[lng,lat] 陣列），多重多邊形攤平。 */
function ringsOf(f) {
  const list = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  return list.flat();
}

/**
 * 陸地相鄰：座標取到 LAND_COORD_DECIMALS 位後，找兩個都道府縣的環上都出現的線段（連續兩個頂點，方向不拘）。
 * 回傳 Map「i|j」（i<j，界線檔索引）→ 共用邊總長（公里）。只有零星重合點、沒有連續兩點的不算。
 */
function landAdjacency(feats) {
  const scale = 10 ** LAND_COORD_DECIMALS;
  const key = (p) => Math.round(p[0] * scale) + ',' + Math.round(p[1] * scale);
  const segs = new Map();
  feats.forEach((f, pi) => ringsOf(f).forEach((r) => {
    for (let i = 1; i < r.length; i++) {
      const a = key(r[i - 1]), b = key(r[i]);
      if (a === b) continue;
      const k = a < b ? a + '|' + b : b + '|' + a;
      if (!segs.has(k)) segs.set(k, { owners: new Set(), km: haversineKm(r[i - 1][1], r[i - 1][0], r[i][1], r[i][0]) });
      segs.get(k).owners.add(pi);
    }
  }));
  const out = new Map();
  segs.forEach((v) => {
    if (v.owners.size < 2) return;
    const o = [...v.owners].sort((x, y) => x - y);
    for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) {
      const k = o[i] + '|' + o[j];
      out.set(k, (out.get(k) || 0) + v.km);
    }
  });
  return out;
}

/** 兩個都道府縣界線之間的最短距離（公里，頂點到線段；只用來寫說明）。 */
function nearestKm(fa, fb) {
  const ra = ringsOf(fa), rb = ringsOf(fb);
  const box = (rs) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; rs.forEach((r) => r.forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); })); return [x0, y0, x1, y1]; };
  const pad = 0.5;
  const bb = box(rb), ba = box(ra);
  let best = Infinity;
  ra.forEach((r) => r.forEach(([x, y]) => {
    if (x < bb[0] - pad || x > bb[2] + pad || y < bb[1] - pad || y > bb[3] + pad) return;
    rb.forEach((s) => {
      for (let i = 1; i < s.length; i++) {
        const a = s[i - 1], b = s[i];
        if (Math.min(a[0], b[0]) > ba[2] + pad || Math.max(a[0], b[0]) < ba[0] - pad || Math.min(a[1], b[1]) > ba[3] + pad || Math.max(a[1], b[1]) < ba[1] - pad) continue;
        if (Math.abs(a[0] - x) > pad && Math.abs(b[0] - x) > pad) continue;
        if (Math.abs(a[1] - y) > pad && Math.abs(b[1] - y) > pad) continue;
        const d = segKm(y, x, a, b);
        if (d < best) best = d;
      }
    });
  }));
  return best;
}

const officeOf = (zh) => ({ 都: '都廳', 道: '道廳', 府: '府廳', 縣: '縣廳' })[zh.slice(-1)];

function buildPrefectures(wikidataPath, gsiPath, B) {
  const boundaryNames = B.names;
  if (!!wikidataPath !== !!gsiPath) fail('--wikidata 與 --gsi 要一起給（或都不給，沿用既有 prefectures.json）');
  let base; // 47 筆：{ qid, zh, ja, capital{qid,zh}, p47:[zh], areaKm2, areaRef }
  let retrieved = RETRIEVED;
  if (!wikidataPath) {
    if (!fs.existsSync(OUT_PREF)) fail('沒有 --wikidata，也找不到既有的 prefectures.json');
    const old = JSON.parse(fs.readFileSync(OUT_PREF, 'utf8'));
    if (!old.meta.p47_minus_land) fail('既有 prefectures.json 是舊格式，請給 --wikidata 與 --gsi 重建');
    retrieved = old.meta.retrieved;
    // 舊檔的 neighborsAll ＝ P47 ∪ 陸地；P47 ＝ neighborsAll 扣掉「陸地有、P47 沒有」的配對（meta.land_minus_p47）
    const landOnly = new Set(old.meta.land_minus_p47.map((x) => x.pair.split('／').sort().join('|')));
    base = old.prefectures.map((p) => ({
      qid: p.qid, zh: p.zh, ja: p.ja, capital: { qid: p.capital.qid, zh: p.capital.zh }, areaKm2: p.areaKm2, areaRef: p.areaRef,
      p47: p.neighborsAll.filter((z) => !landOnly.has([p.zh, z].sort().join('|'))),
    }));
  } else {
    const src = JSON.parse(fs.readFileSync(wikidataPath, 'utf8'));
    const gsi = JSON.parse(fs.readFileSync(gsiPath, 'utf8'));
    const list = src.prefectures;
    if (!Array.isArray(list) || list.length !== 47) fail('維基資料檔應有 47 筆都道府縣');
    if (!Array.isArray(gsi.areas) || gsi.areas.length !== 47 || gsi.asOf !== GSI_META.as_of) fail('國土地理院面積檔應有 47 筆、時點 ' + GSI_META.as_of);
    const gsiByJa = new Map(gsi.areas.map((a) => [a.ja, a]));
    const byQid = new Map(list.map((p) => [p.qid, p]));
    retrieved = src.retrievedAt || RETRIEVED;
    base = list.map((p) => {
      // P47 兩個方向取聯集，只留 47 個都道府縣內的值
      const all = new Set(p.neighbors.map((n) => n.qid));
      list.forEach((o) => { if (o.neighbors.some((n) => n.qid === p.qid)) all.add(o.qid); });
      const p47 = [...all].map((q) => {
        if (!byQid.has(q)) fail(p.ja + ' 的 P47 指向白名單外的 ' + q);
        return byQid.get(q).zh;
      });
      const g = gsiByJa.get(p.ja);
      if (!g || !(typeof g.areaKm2 === 'number' && g.areaKm2 > 0) || typeof g.isReference !== 'boolean') fail('國土地理院面積檔沒有 ' + p.ja);
      // 北海道不寫面積：維基資料兩個值分別是「包含」與「不含」北方領土爭議地區，國土地理院的數字是包含的口徑；選哪一個都等於表態。
      const skipArea = p.ja === '北海道';
      return { qid: p.qid, zh: p.zh, ja: p.ja, capital: p.capital, p47, areaKm2: skipArea ? null : g.areaKm2, areaRef: skipArea ? false : g.isReference };
    });
  }
  const byJa = new Map(base.map((p) => [p.ja, p]));
  const regionByJa = new Map();
  Object.keys(REGION_OF).forEach((r) => REGION_OF[r].forEach((ja) => regionByJa.set(ja, r)));

  // 陸地相鄰（界線檔索引 → 中文名）
  const zhAt = boundaryNames.map((ja) => {
    if (!byJa.has(ja)) fail('都道府縣資料沒有 ' + ja);
    return byJa.get(ja).zh;
  });
  const landMap = landAdjacency(B.feats);
  const land = new Map(); // 「甲|乙」（中文名排序）→ 公里
  landMap.forEach((km, k) => {
    const [i, j] = k.split('|').map(Number);
    land.set([zhAt[i], zhAt[j]].sort().join('|'), km);
  });
  const p47 = new Set();
  base.forEach((p) => p.p47.forEach((z) => p47.add([p.zh, z].sort().join('|'))));
  const p47MinusLand = [...p47].filter((k) => !land.has(k)).sort();
  const landMinusP47 = [...land.keys()].filter((k) => !p47.has(k)).sort();
  p47MinusLand.forEach((k) => { if (!SEA_PAIR_NOTES[k]) fail('維基資料 P47 有、界線沒有共用邊的配對沒有說明：' + k); });
  Object.keys(SEA_PAIR_NOTES).forEach((k) => { if (!p47MinusLand.includes(k)) fail('SEA_PAIR_NOTES 的配對不在差異清單：' + k); });
  const featByZh = new Map(zhAt.map((z, i) => [z, B.feats[i]]));
  const order = (a, b) => zhAt.indexOf(a) - zhAt.indexOf(b);

  const prefectures = boundaryNames.map((ja) => {
    const p = byJa.get(ja);
    if (!regionByJa.has(ja)) fail('沒有地方分組：' + ja);
    if (!p.capital || !/^Q\d+$/.test(p.capital.qid) || !p.capital.zh) fail(ja + ' 都道府縣廳所在地');
    if (!(p.areaKm2 === null || (typeof p.areaKm2 === 'number' && p.areaKm2 > 0))) fail(ja + ' 面積');
    if (!officeOf(p.zh)) fail(ja + ' 無法判斷都／道／府／縣');
    const landNb = zhAt.filter((z) => z !== p.zh && land.has([p.zh, z].sort().join('|'))).sort(order);
    const all = [...new Set(p.p47.concat(landNb))].sort(order);
    const capital = { qid: p.capital.qid, zh: p.capital.zh };
    const cn = CAPITAL_NOTES[p.zh];
    if (cn) { capital.note = cn.note; if (cn.source) capital.noteSource = cn.source; }
    return {
      qid: p.qid,
      zh: p.zh,
      ja: p.ja,
      region: regionByJa.get(ja),
      office: officeOf(p.zh),
      capital,
      areaKm2: p.areaKm2,
      areaRef: p.areaKm2 === null ? false : !!p.areaRef,
      neighbors: landNb,
      neighborsAll: all,
    };
  });
  const pairText = (k) => k.split('|').join('／');
  return {
    meta: {
      title: '背包客車站旅程（實驗）都道府縣小檔案資料',
      source: 'Wikidata（維基資料）結構化資料：P36（都道府縣廳所在地）、P47（相鄰的行政實體，只用來讓出題避開）；面積見 area_source；陸地相鄰見 land_rule',
      source_url: 'https://www.wikidata.org/',
      license: 'CC0 1.0',
      license_url: 'https://www.wikidata.org/wiki/Wikidata:Licensing',
      retrieved,
      version: 'wikidata-' + retrieved + '+gsi-' + GSI_META.as_of + '+n03-2026',
      query_scope: '維基資料查詢只取項目標籤與屬性值（P36、P47），沒有取描述或維基百科條目文字。東京都的 P36 在維基資料有多個值（preferred 為新宿區），日後重跑要帶 rank 篩選，只取 preferred。',
      processing: 'Listmap 加工：以現行 47 個都道府縣篩選、依界線檔順序排列；中文名稱只轉台灣繁體字形；office 依名稱最後一字（都／道／府／縣）寫成都廳／道廳／府廳／縣廳；' +
        'neighbors 為陸地相鄰（見 land_rule），neighborsAll 為「維基資料 P47 ∪ 陸地相鄰」，只供出題時避開、不顯示；region 為八大地方區分，只用來挑干擾答案。',
      capital_notes: '東京都的都廳所在地依維基資料 P36（preferred）為新宿區，並以東京都官方頁 https://www.seisakukikaku.metro.tokyo.lg.jp/about/syozaichi 核對事實（2026-12-03，不引用原文）；埼玉縣的縣廳所在地中文寫「埼玉市」，日文正式名稱為さいたま市。',
      area_source: GSI_META.source,
      area_source_urls: GSI_META.source_urls,
      area_license: GSI_META.license,
      area_license_url: GSI_META.license_url,
      area_as_of: GSI_META.as_of,
      area_processing: GSI_META.processing + ' areaRef＝true 表示原表以參考值刊登（部分邊界未定）。北海道 areaKm2 為 null、不寫面積：維基資料兩個值分別是「包含」與「不含」北方領土爭議地區（Q389717 限定），國土地理院的數字是包含的口徑；選哪一個都等於表態，所以不寫。不再使用維基資料面積。',
      land_rule: '陸地相鄰＝兩個都道府縣在 data/boundaries/japan-prefectures.geojson（「国土数値情報（行政区域データ）」2026年版，国土交通省，創用 CC 姓名標示 4.0 國際；經 Listmap 簡化）裡有共用的邊。只隔海、只靠橋連接的不算。',
      land_algorithm: '座標取到小數 ' + LAND_COORD_DECIMALS + ' 位（0.0001 度），把每個環上連續兩個頂點構成的線段（方向不拘）當作邊；兩個都道府縣都有的邊即共用邊，共用邊總長 > 0 才算陸地相鄰。只有零星重合點、沒有連續兩點的不算。由 scripts/build-jr-station-fallback.js 計算，不手填。',
      land_pairs: land.size,
      p47_pairs: p47.size,
      p47_minus_land: p47MinusLand.map((k) => ({ pair: pairText(k), reason: SEA_PAIR_NOTES[k], nearest_km: Math.round(nearestKm(featByZh.get(k.split('|')[0]), featByZh.get(k.split('|')[1])) * 100) / 100 })),
      land_minus_p47: landMinusP47.map((k) => ({ pair: pairText(k), shared_km: Math.round(land.get(k) * 10) / 10 })),
      fields: ['qid', 'zh', 'ja', 'region', 'office', 'capital{qid,zh,note?,noteSource?}', 'areaKm2', 'areaRef', 'neighbors', 'neighborsAll'],
    },
    prefectures,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const marginKm = args['margin-km'] != null ? Number(args['margin-km']) : 3;
  if (!(marginKm >= 0 && marginKm <= 50)) fail('--margin-km 要在 0..50');
  const B = loadBoundaries();
  const prefJson = buildPrefectures(args.wikidata ? path.resolve(args.wikidata) : null, args.gsi ? path.resolve(args.gsi) : null, B);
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
        '落在多邊形內但離其他都道府縣多邊形的邊線不到邊界保守距離也記 -1（簡化界線在都道府縣界附近可能判錯）。海岸線屬於自己縣的多邊形，不計入距離。',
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
  console.log('陸地相鄰 ' + prefJson.meta.land_pairs + ' 組；維基資料 P47 ' + prefJson.meta.p47_pairs + ' 組；P47 有、陸地沒有：' +
    prefJson.meta.p47_minus_land.map((x) => x.pair + '（最近約 ' + x.nearest_km + ' 公里）').join('、') + '；陸地有、P47 沒有：' + (prefJson.meta.land_minus_p47.map((x) => x.pair).join('、') || '無'));
  if (args.report) {
    console.log('各都道府縣站數：' + JSON.stringify(counts));
    console.log('陸地相鄰：' + prefJson.prefectures.map((p) => p.zh + '→' + (p.neighbors.join('、') || '無')).join('；'));
    return;
  }
  fs.writeFileSync(OUT_PREF, JSON.stringify(prefJson) + '\n');
  fs.writeFileSync(OUT_STATION, JSON.stringify(stationJson) + '\n');
  console.log('已寫入 ' + path.relative(ROOT, OUT_PREF) + '（' + fs.statSync(OUT_PREF).size + ' 位元組）、' + path.relative(ROOT, OUT_STATION) + '（' + fs.statSync(OUT_STATION).size + ' 位元組）');
}

main();
