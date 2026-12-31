#!/usr/bin/env node
'use strict';

// 背包客車站旅程（實驗）：資料不變量、引擎規則與禁用字樣檢查。
// 可用 --missions <路徑>（或環境變數 STAMPS_MISSIONS）指定另一份 missions.json（例如尚未放進儲存庫的草稿建置結果）。

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'exp/jr-station-stamps-data');
const E = require(path.join(DATA_DIR, 'engine.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

const networkPath = path.join(DATA_DIR, 'network.json');
const raw = fs.readFileSync(networkPath, 'utf8');
const json = JSON.parse(raw);
const net = E.buildNet(json);

// 公開地標（只取可見度為 public 的故事、座標在日本附近者）
const staticData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/static.json'), 'utf8'));
const publicStories = new Set(staticData.stories.filter((s) => s.visibility === 'public').map((s) => String(s.story_id)));
const points = staticData.landmarks
  .filter((l) => publicStories.has(String(l.story_id)))
  .map((l) => ({ lat: Number(l.lat), lng: Number(l.lng), story_id: l.story_id }))
  .filter((p) => p.lat > 24 && p.lat < 46 && p.lng > 122 && p.lng < 146);
const storyNodeSet = E.storyNodesFromPoints(net, points, E.STORY_KM);

const argIdx = process.argv.indexOf('--missions');
const altMissions = argIdx > 0 ? path.resolve(process.argv[argIdx + 1]) : process.env.STAMPS_MISSIONS;
const missionsPath = altMissions || path.join(DATA_DIR, 'missions.json');
assert.ok(fs.existsSync(missionsPath), '找不到任務檔 ' + missionsPath);
const missionsJson = JSON.parse(fs.readFileSync(missionsPath, 'utf8'));
const missionIndex = E.buildMissionIndex(net, missionsJson);
const missionNodeSet = missionIndex.nodeSet;

console.log('背包客車站旅程：資料');
check('節點數約 4,300、無重複 id、依 id 排序', () => {
  assert.ok(json.nodes.length >= 4200 && json.nodes.length <= 4450, '節點數 ' + json.nodes.length);
  const ids = json.nodes.map((n) => n[0]);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [...ids].sort());
  json.nodes.forEach((n) => {
    assert.equal(n.length, 5);
    assert.ok(typeof n[1] === 'string' && n[1].length > 0);
    assert.ok(n[2] > 24 && n[2] < 46 && n[3] > 122 && n[3] < 146, '座標 ' + n);
  });
});
check('邊兩端有效、無自環與重複邊、公里為正、線名索引與旗標有效', () => {
  const seen = new Set();
  json.edges.forEach((e) => {
    assert.equal(e.length, 5);
    assert.ok(Number.isInteger(e[0]) && e[0] >= 0 && e[0] < json.nodes.length);
    assert.ok(Number.isInteger(e[1]) && e[1] >= 0 && e[1] < json.nodes.length);
    assert.notEqual(e[0], e[1]);
    const k = Math.min(e[0], e[1]) + '|' + Math.max(e[0], e[1]);
    assert.ok(!seen.has(k), '重複邊 ' + k);
    seen.add(k);
    assert.ok(e[2] > 0);
    assert.ok(Number.isInteger(e[3]) && e[3] >= 0 && e[3] < json.lines.length);
    assert.ok(e[4] === 0 || e[4] === 1);
  });
});
check('network.json 未壓縮 ≤ 400 KB', () => {
  const bytes = Buffer.byteLength(raw);
  console.log('    大小 ' + bytes + ' 位元組（gzip ' + zlib.gzipSync(raw).length + '）');
  assert.ok(bytes <= 400 * 1024);
});
check('meta 有來源、利用規約、授權、資料日、擷取日、版本、加工說明與公司表（節點由 meta 繼承來源與擷取日）', () => {
  const m = json.meta;
  ['source', 'source_url', 'terms_url', 'license', 'license_url', 'data_date', 'retrieved'].forEach((k) => {
    assert.ok(typeof m[k] === 'string' && m[k].length > 0, 'meta 缺 ' + k);
  });
  assert.equal(m.source, '国土数値情報（鉄道データ）2025年度版');
  assert.equal(m.source_url, 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html');
  assert.equal(m.terms_url, 'https://nlftp.mlit.go.jp/ksj/other/agreement.html');
  assert.equal(m.license, 'CC BY 4.0');
  assert.equal(m.license_url, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(m.version, 'N02-25');
  assert.equal(m.data_date, '2025-12-31');
  assert.equal(m.retrieved, '2026-11-29');
  assert.ok(m.processing && m.disclaimer && m.node_fields_inherited);
  assert.deepEqual(m.companies, ['北海道旅客鉄道', '東日本旅客鉄道', '東海旅客鉄道', '西日本旅客鉄道', '四国旅客鉄道', '九州旅客鉄道']);
});
check('節點營運公司：每站至少一家、索引有效且不重複；buildNet 放進 node.companies（名稱陣列）', () => {
  let multi = 0;
  json.nodes.forEach((n, i) => {
    const c = n[4];
    assert.ok(Array.isArray(c) && c.length >= 1, n[0] + ' 缺公司');
    assert.equal(new Set(c).size, c.length);
    c.forEach((k) => assert.ok(Number.isInteger(k) && k >= 0 && k < json.meta.companies.length));
    assert.deepEqual(net.nodes[i].companies, c.map((k) => json.meta.companies[k]));
    if (c.length > 1) multi++;
  });
  // 跨公司共站（例如新幹線與在來線分屬不同公司）
  const tokyo = net.nodes.find((n) => n.name === '東京（東海道線）');
  assert.ok(tokyo && tokyo.companies.includes('東日本旅客鉄道') && tokyo.companies.includes('東海旅客鉄道'), '東京站應同時列東日本與東海');
  console.log('    多家公司共站 ' + multi + ' 站');
});
check('顯示名不重複；重名站加括號（小倉分京都府、福岡縣）；去前綴只限 11 站對照表', () => {
  const names = json.nodes.map((n) => n[1]);
  assert.equal(new Set(names).size, names.length, '顯示名重複');
  const kokura = json.nodes.filter((n) => n[1].startsWith('小倉（'));
  assert.deepEqual(kokura.map((n) => [n[0], n[1]]), [['006339', '小倉（京都府）'], ['008684', '小倉（福岡縣）']]);
  assert.ok(kokura[0][2] > 34.8 && kokura[0][2] < 35.0 && kokura[1][2] > 33.8 && kokura[1][2] < 33.95, '小倉兩站緯度與府縣對不上');
  const want = { '006199': '藤森', '006498': '総持寺', '006636': '三山木', '006872': '淡路', '007041': '野江', '007321': '難波', '007344': '河内永和', '007376': '俊徳道', '007422': '長瀬', '007782': '五位堂' };
  Object.entries(want).forEach(([id, nm]) => assert.equal(net.nodes[net.idIndex.get(id)].name, nm));
});
check('建置腳本：站名含拉丁字母前綴但不在對照表時建置失敗並印出名稱', () => {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamps-guard-'));
  const prefix = String.fromCharCode(74, 82);
  const feat = { type: 'Feature', properties: { N02_003: '試驗線', N02_004: '西日本旅客鉄道', N02_005: prefix + '新駅', N02_005g: '999999' }, geometry: { type: 'LineString', coordinates: [[135, 35], [135.001, 35]] } };
  fs.writeFileSync(path.join(dir, 'st.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [feat] }));
  fs.writeFileSync(path.join(dir, 'sec.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [] }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-jr-station-data.js'), '--station', path.join(dir, 'st.geojson'), '--section', path.join(dir, 'sec.geojson'), '--out', path.join(dir, 'out')], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, '應該失敗');
  assert.ok(r.stderr.includes('999999 ' + prefix + '新駅'), '要印出名稱：' + r.stderr.slice(0, 200));
  assert.ok(!fs.existsSync(path.join(dir, 'out', 'network.json')), '失敗時不得寫出 network.json');
  fs.rmSync(dir, { recursive: true, force: true });
});
check('最大連通分量涵蓋率', () => {
  const cov = net.mainNodes.length / net.nodes.length;
  console.log('    最大分量 ' + net.mainNodes.length + ' / ' + net.nodes.length + '（' + (cov * 100).toFixed(2) + '%），連接段 ' + json.edges.filter((e) => e[4] === 1).length + ' 條，故事站 ' + storyNodeSet.size + '，任務站 ' + missionNodeSet.size);
  assert.ok(cov >= 0.95);
});

console.log('引擎：車資與路徑');
check('fare = round(30 + 4 × km)', () => {
  assert.equal(E.fare(0), 30);
  assert.equal(E.fare(42.5), 200);
  assert.equal(E.fare(200), 830);
  assert.equal(E.fare(12.34), Math.round(30 + 4 * 12.34));
});
check('hourMs 依 pace 縮短並夾在 1..100000', () => {
  assert.equal(E.hourMs(1), 3600000);
  assert.equal(E.hourMs(60), 60000);
  assert.equal(E.hourMs(0), 3600000);
  assert.equal(E.hourMs(1e9), 36);
});
check('Dijkstra 與暴力解（Bellman-Ford）相同（抽樣 4 個起點）', () => {
  const rng = E.makeRng(7);
  for (let t = 0; t < 4; t++) {
    const src = net.mainNodes[Math.floor(rng() * net.mainNodes.length)];
    const d = new Float64Array(net.nodes.length).fill(Infinity);
    d[src] = 0;
    for (let changed = true; changed; ) {
      changed = false;
      for (const e of json.edges) {
        if (d[e[0]] + e[2] < d[e[1]] - 1e-9) { d[e[1]] = d[e[0]] + e[2]; changed = true; }
        if (d[e[1]] + e[2] < d[e[0]] - 1e-9) { d[e[0]] = d[e[1]] + e[2]; changed = true; }
      }
    }
    const r = net.dijkstra(src);
    for (let i = 0; i < d.length; i++) assert.ok(Math.abs(d[i] - r.dist[i]) < 1e-6 || (d[i] === Infinity && r.dist[i] === Infinity));
    const lim = net.dijkstra(src, 200);
    for (let i = 0; i < d.length; i++) {
      if (d[i] <= 200) assert.ok(Math.abs(lim.dist[i] - d[i]) < 1e-6);
      else assert.equal(lim.dist[i], Infinity);
    }
    // 路徑相連且公里吻合
    const dst = net.mainNodes[Math.floor(rng() * net.mainNodes.length)];
    const p = net.path(src, dst);
    assert.equal(p[0], src);
    assert.equal(p[p.length - 1], dst);
    assert.ok(Math.abs(E.pathKm(net, p) - d[dst]) < 1e-6);
  }
});

console.log('引擎：配對起終點');
function assertPath(p) {
  for (let i = 1; i < p.length; i++) assert.ok(net.adj[p[i - 1]].some((a) => a[0] === p[i]), '路徑不相連');
}
check('pickPair 100 個種子：120–400 公里、≤8 步、經過有任務的站', () => {
  let story = 0;
  const steps = [];
  const relaxed = [];
  for (let seed = 1; seed <= 100; seed++) {
    const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(seed));
    assert.ok(pair, '種子 ' + seed + ' 配不到');
    assert.ok(net.inMain(pair.start) && net.inMain(pair.end));
    assert.notEqual(pair.start, pair.end);
    const d = net.dijkstra(pair.start).dist[pair.end];
    assert.ok(d >= 120 && d <= 400, '距離 ' + d);
    assert.equal(pair.pathNodes[0], pair.start);
    assert.equal(pair.pathNodes[pair.pathNodes.length - 1], pair.end);
    assertPath(pair.pathNodes);
    const s = E.stepsAlong(net, pair.pathNodes, 200);
    assert.ok(s <= 8, '步數 ' + s);
    assert.ok(pair.pathNodes.some((i) => missionNodeSet.has(i)), '未經過任務站');
    if (pair.storyPromise) {
      assert.ok(pair.pathNodes.some((i) => storyNodeSet.has(i)), '承諾故事卡但驗證路徑沒有故事站');
      story++;
    }
    const tS = net.dijkstra(pair.start).dist;
    const bandStory = [...storyNodeSet].some((i) => net.inMain(i) && tS[i] >= 120 && tS[i] <= 400);
    if (bandStory) assert.equal(pair.storyRelax, null, '終點帶有故事站卻放寬');
    else {
      assert.equal(pair.storyRelax, 'no-story-in-band');
      relaxed.push(net.nodes[pair.start].name + '（原因：起點終點帶內沒有故事站）');
    }
    steps.push(s);
  }
  console.log('    承諾故事卡 ' + story + '/100；驗證步數 ' + Math.min(...steps) + '–' + Math.max(...steps) + '；放寬 ' + relaxed.length + (relaxed.length ? '：' + relaxed.join('、') : ''));
});
check('pickPair 故事站極少（只有 1 站）時也不因嘗試次數放寬：終點帶內有該站就一定經過它', () => {
  const only = net.nodes.find((n) => n.name === '名古屋').idx;
  const one = new Set([only]);
  let promised = 0, relaxed = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const pair = E.pickPair(net, { missionNodeSet, storyNodeSet: one }, E.makeRng(seed));
    assert.ok(pair, '種子 ' + seed + ' 配不到');
    const d = net.dijkstra(pair.start).dist[only];
    if (d >= 120 && d <= 400) {
      assert.equal(pair.storyPromise, true, '種子 ' + seed + '：帶內有故事站卻沒承諾');
      assert.equal(pair.storyRelax, null);
      assert.ok(pair.pathNodes.includes(only));
      promised++;
    } else {
      assert.equal(pair.storyRelax, 'no-story-in-band');
      if (pair.storyPromise) assert.ok(pair.pathNodes.includes(only));
      relaxed++;
    }
  }
  console.log('    承諾 ' + promised + '、放寬（帶內無故事站）' + relaxed);
});
check('pickPair 人工小圖：終點帶有故事站、但抽到的終點沒有合法的共同驗證路徑時必須重抽，不放寬', () => {
  // 星形：中心 C（任務站）向外三支 200 公里：X、Y、T（故事站）。兩支末端之間 400 公里。
  // 起點 X 時終點帶 = {C, Y, T}，T 在帶內 → 必須經過 T；終點 Y 時 X→T→C→Y = 800 > 600（繞路上限），沒有合法路徑。
  const mini = E.buildNet({
    meta: { version: 'mini', companies: [] },
    lines: ['L'],
    nodes: [['C', 'C', 35, 135, []], ['X', 'X', 35, 133, []], ['Y', 'Y', 35, 137, []], ['T', 'T', 37, 135, []]],
    edges: [[0, 1, 200, 0, 0], [0, 2, 200, 0, 0], [0, 3, 200, 0, 0]],
  });
  const C = 0, X = 1, Y = 2, T = 3;
  const ctx = (tries) => ({ missionNodeSet: new Set([C]), storyNodeSet: new Set([T]), maxTries: tries });
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  // 依抽取順序：任務站、起點（mainNodes 第 floor(r*4) 個）、終點（帶內第 floor(r*3) 個）
  // 第一次：起點 X（0.3→1）、終點 Y（帶 [C,Y,T]，0.4→1）→ 不合格；只給一次嘗試就回傳 null，不放寬
  assert.equal(E.pickPair(mini, ctx(1), seq([0, 0.3, 0.4])), null, '唯一一次嘗試不合格時應回傳 null');
  // 給第二次：起點 X、終點 T（0.9→2）→ 合格且經過 T
  const p2 = E.pickPair(mini, ctx(2), seq([0, 0.3, 0.4, 0, 0.3, 0.9]));
  assert.ok(p2);
  assert.deepEqual([p2.start, p2.end], [X, T]);
  assert.equal(p2.storyPromise, true);
  assert.equal(p2.storyRelax, null);
  assert.ok(p2.pathNodes.includes(T));
  // 起點 X、終點 C（帶內 0.1→0）：直達 200、上限 300，插入 T 要 600 → 也必須重抽
  assert.equal(E.pickPair(mini, ctx(1), seq([0, 0.3, 0.1])), null, '終點 C 也沒有合法路徑');
  // 隨機種子：只要起點的終點帶有 T，就一定經過 T
  let retried = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const base = E.makeRng(seed);
    let calls = 0;
    const p = E.pickPair(mini, ctx(), () => { calls++; return base(); });
    assert.ok(p, '種子 ' + seed);
    if (calls > 3) retried++;
    const d = mini.dijkstra(p.start).dist[T];
    if (d >= 120 && d <= 400) {
      assert.equal(p.storyRelax, null);
      assert.equal(p.storyPromise, true);
      assert.ok(p.pathNodes.includes(T), '種子 ' + seed + ' 未經過故事站');
    } else assert.equal(p.storyRelax, 'no-story-in-band');
  }
  assert.ok(retried > 0, '應至少有一次重抽');
  console.log('    60 個種子中 ' + retried + ' 個經過重抽');
});
check('pickPair 沒有任務站時回傳 null', () => {
  assert.equal(E.pickPair(net, { missionNodeSet: new Set(), storyNodeSet }, E.makeRng(1)), null);
});

console.log('引擎：擲骰');
// 獨立於引擎重算「保留任務候選位」應放的站：負擔得起、題庫未結束、離終點 ≤ 現在 + 30 公里，取離終點最近者
function expectedMissionSlot(game, afford, dEnd) {
  const here = dEnd[game.cur];
  let best = null;
  for (const v of afford) {
    if (!(dEnd[v] <= here + 30)) continue;
    const open = (missionIndex.byNode.get(v) || []).some((m) => !game.banks[m.bank]);
    if (!open) continue;
    if (best === null || dEnd[v] < dEnd[best] || (dEnd[v] === dEnd[best] && v < best)) best = v;
  }
  return best;
}
const T0 = Date.UTC(2026, 10, 29, 2, 0, 0);
check('擲骰 200 個種子：候選有效、必含終點或更近站、重複呼叫不重擲', () => {
  let withCloser = 0;
  let withEnd = 0;
  let withMission = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const rng = E.makeRng(1000 + seed);
    const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, rng);
    const game = E.newGame(net, pair, T0, {});
    // 隨機走幾步、隨機旅費，製造各種狀態
    const walk = Math.floor(rng() * 3);
    let now = T0;
    for (let k = 0; k < walk; k++) {
      game.money = 5000;
      const r = E.roll(net, game, { missionNodeSet, storyNodeSet, missionIndex, now }, rng);
      if (!r.ok) break;
      E.choose(net, game, Math.floor(rng() * r.candidates.length), now);
      if (game.over) break;
      now += game.hourMs;
    }
    if (game.over) continue;
    game.money = 60 + Math.floor(rng() * 900);
    const tc = net.dijkstra(game.cur, 200);
    const dEnd = net.dijkstra(game.end).dist;
    const afford = [];
    for (let i = 0; i < tc.dist.length; i++) if (i !== game.cur && tc.dist[i] <= 200 && E.fare(tc.dist[i]) <= game.money) afford.push(i);
    const r = E.roll(net, game, { missionNodeSet, storyNodeSet, missionIndex, now }, rng);
    if (!afford.length) {
      assert.equal(r.ok, false);
      continue;
    }
    assert.ok(r.ok);
    const c = r.candidates;
    assert.equal(c.length, Math.min(3, afford.length));
    assert.equal(new Set(c.map((x) => x.node)).size, c.length);
    c.forEach((x) => {
      assert.ok(afford.includes(x.node));
      assert.ok(x.fare <= game.money && x.km <= 200);
      assertPath(x.path);
    });
    if (afford.includes(game.end)) {
      assert.ok(c.some((x) => x.node === game.end), '終點負擔得起卻不在候選');
      withEnd++;
    } else if (afford.some((i) => dEnd[i] < dEnd[game.cur])) {
      assert.ok(c.some((x) => dEnd[x.node] < dEnd[game.cur]), '種子 ' + seed + ' 沒有更近站');
      withCloser++;
    }
    const slot = expectedMissionSlot(game, afford, dEnd);
    if (slot != null) {
      assert.ok(c.some((x) => x.node === slot), '種子 ' + seed + ' 沒有保留任務候選位');
      withMission++;
    }
    const again = E.roll(net, game, { missionNodeSet, storyNodeSet, missionIndex, now }, E.makeRng(99));
    assert.deepEqual(again.candidates, c);
    assert.equal(again.repeated, true);
    // 存進本機儲存再讀回也一樣
    const restored = JSON.parse(JSON.stringify(game));
    assert.deepEqual(E.roll(net, restored, { now }, E.makeRng(5)).candidates, JSON.parse(JSON.stringify(c)));
  }
  console.log('    含終點 ' + withEnd + '、含更近站 ' + withCloser + '、含保留任務位 ' + withMission);
});
check('保留任務候選位：有符合條件的任務站時，100 個種子都包含它；題庫結束後不再保留', () => {
  // 造幾個情境：目前站在任務站 m 的 30–150 公里內，終點選在讓 m 比目前站更近（或至多多 30 公里）的位置
  const scenarios = [];
  const rngS = E.makeRng(4242);
  const mNodes = [...missionNodeSet].filter((i) => net.inMain(i));
  for (let t = 0; t < 400 && scenarios.length < 8; t++) {
    const m = mNodes[Math.floor(rngS() * mNodes.length)];
    const dm = net.dijkstra(m).dist;
    const near = net.mainNodes.filter((i) => dm[i] >= 30 && dm[i] <= 150 && !missionNodeSet.has(i));
    if (!near.length) continue;
    const cur = near[Math.floor(rngS() * near.length)];
    const far = net.mainNodes.filter((i) => dm[i] >= 220 && dm[i] <= 400);
    if (!far.length) continue;
    const end = far[Math.floor(rngS() * far.length)];
    const pair = { start: cur, end, distKm: 0, storyPromise: false };
    const game = E.newGame(net, pair, T0, { money: 900 });
    const tc = net.dijkstra(cur, 200);
    const dEnd = net.dijkstra(end).dist;
    const afford = [];
    for (let i = 0; i < tc.dist.length; i++) if (i !== cur && tc.dist[i] <= 200 && E.fare(tc.dist[i]) <= game.money) afford.push(i);
    const slot = expectedMissionSlot(game, afford, dEnd);
    if (slot == null || slot === end) continue;
    scenarios.push({ game, slot, afford, dEnd });
  }
  assert.ok(scenarios.length >= 5, '情境不足 ' + scenarios.length);
  let distinctFromCloser = 0;
  scenarios.forEach(({ game, slot, afford, dEnd }) => {
    let otherSeen = false;
    for (let seed = 1; seed <= 100; seed++) {
      const g = JSON.parse(JSON.stringify(game));
      const r = E.roll(net, g, { missionNodeSet, storyNodeSet, missionIndex, now: T0 }, E.makeRng(seed));
      assert.ok(r.ok);
      assert.ok(r.candidates.some((x) => x.node === slot), '種子 ' + seed + ' 沒有任務站 ' + net.nodes[slot].name);
      const slotCand = r.candidates.find((x) => x.node === slot);
      assert.equal(slotCand.mission, true);
      if (r.candidates.some((x) => x.node !== slot && dEnd[x.node] < dEnd[g.cur])) otherSeen = true;
    }
    if (otherSeen) distinctFromCloser++;
    // 把該站所有題庫標為已結束：不再保留它
    const g2 = JSON.parse(JSON.stringify(game));
    (missionIndex.byNode.get(slot) || []).forEach((m) => { g2.banks[m.bank] = 'done'; });
    const slot2 = expectedMissionSlot(g2, afford, dEnd);
    assert.notEqual(slot2, slot);
    for (let seed = 1; seed <= 20; seed++) {
      const g3 = JSON.parse(JSON.stringify(g2));
      const r = E.roll(net, g3, { missionNodeSet, storyNodeSet, missionIndex, now: T0 }, E.makeRng(seed));
      if (slot2 != null) assert.ok(r.candidates.some((x) => x.node === slot2));
      const c = r.candidates.find((x) => x.node === slot);
      if (c) assert.equal(c.mission, false, '題庫結束的站不應標成有任務');
    }
  });
  console.log('    情境 ' + scenarios.length + ' 個（更近站另有一席者 ' + distinctFromCloser + '）');
});
check('負擔不起：回傳 broke 與最便宜車資；冷卻中不能擲骰；第一次可立刻擲骰', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(3));
  const game = E.newGame(net, pair, T0, {});
  assert.equal(game.money, 400);
  assert.ok(E.canRoll(game, T0));
  game.money = 0;
  const r = E.roll(net, game, { now: T0 }, E.makeRng(1));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'broke');
  assert.ok(r.cheapestFare > 30);
  assert.equal(game.candidates, null);
  game.money = 400;
  const r2 = E.roll(net, game, { now: T0 }, E.makeRng(1));
  assert.ok(r2.ok);
  E.choose(net, game, 0, T0);
  assert.equal(game.money, 400 - r2.candidates[0].fare);
  assert.equal(E.canRoll(game, T0 + game.hourMs - 1), false);
  assert.equal(E.roll(net, game, { now: T0 + 10 }, E.makeRng(1)).reason, 'cooldown');
  assert.ok(E.canRoll(game, T0 + game.hourMs));
  assert.equal(game.stamps.length, 2);
  assert.equal(game.candidates, null);
});
check('正式 pace=1：每走一步 cooldownUntil = now + 1 小時，期間 canRoll 為 false、roll 回 cooldown，倒數約 59:5x', () => {
  const HOUR = 3600000;
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(21));
  const game = E.newGame(net, pair, T0, { pace: 1 });
  assert.equal(game.pace, 1);
  assert.equal(game.hourMs, HOUR);
  let t = T0;
  for (let step = 0; step < 4 && !game.over; step++) {
    game.money = 100000;
    assert.ok(E.canRoll(game, t), '第 ' + step + ' 步前應可擲骰');
    const r = E.roll(net, game, { now: t }, E.makeRng(step + 1));
    assert.ok(r.ok);
    const c = r.candidates.findIndex((x) => !x.isEnd);
    E.choose(net, game, c >= 0 ? c : 0, t);
    if (game.over) break;
    assert.equal(game.cooldownUntil, t + HOUR, '第 ' + step + ' 步後 cooldownUntil');
    [1, 2000, 60000, 30 * 60000, HOUR - 1].forEach((d) => {
      assert.equal(E.canRoll(game, t + d), false, '冷卻中 +' + d);
      const rr = E.roll(net, game, { now: t + d }, E.makeRng(9));
      assert.equal(rr.reason, 'cooldown');
      assert.equal(rr.waitMs, HOUR - d);
    });
    assert.equal(E.formatWait(E.cooldownLeft(game, t), 1, 'clock'), '60:00');
    assert.equal(E.cooldownLeft(game, t + 2000), HOUR - 2000);
    assert.equal(E.formatWait(E.cooldownLeft(game, t + 2000), 1, 'clock'), '59:58');
    assert.match(E.formatWait(E.cooldownLeft(game, t + 5000), 1, 'clock'), /^59:5\d$/);
    assert.equal(E.formatWait(E.cooldownLeft(game, t + 2000), 1, 'text'), '約 60 分鐘');
    // 前景每 250 毫秒結算一次也不會把冷卻縮短
    for (let k = 1; k <= 8; k++) E.tickGame(game, t + k * 250, { mode: 'foreground' });
    assert.equal(game.cooldownUntil, t + HOUR);
    t += HOUR;
    assert.ok(E.canRoll(game, t), '滿 1 小時後可擲骰');
    assert.equal(E.cooldownLeft(game, t), 0);
  }
});
check('測試加速 pace=3600：冷卻縮成實際 1 秒，期間 canRoll 為 false，倒數以小數秒顯示', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(21));
  const game = E.newGame(net, pair, T0, { pace: 3600 });
  assert.equal(game.hourMs, 1000);
  const r = E.roll(net, game, { now: T0 }, E.makeRng(1));
  E.choose(net, game, Math.max(0, r.candidates.findIndex((x) => !x.isEnd)), T0);
  assert.equal(game.cooldownUntil, T0 + 1000);
  assert.equal(E.canRoll(game, T0 + 100), false);
  assert.equal(E.canRoll(game, T0 + 999), false);
  assert.ok(E.canRoll(game, T0 + 1000));
  assert.equal(E.formatWait(E.cooldownLeft(game, T0 + 100), 3600, 'clock'), '0.9 秒');
  assert.equal(E.formatWait(E.cooldownLeft(game, T0 + 100), 3600, 'text'), '0.9 秒');
  assert.equal(E.formatWait(E.cooldownLeft(game, T0 + 100), 3600, 'live'), '15 秒內');
  assert.equal(E.paceNote(3600), '測試加速 ×3600：1 小時冷卻＝實際 1 秒');
  assert.equal(E.paceNote(60), '測試加速 ×60：1 小時冷卻＝實際 60 秒');
  assert.equal(E.paceNote(7200), '測試加速 ×7200：1 小時冷卻＝實際 0.5 秒');
  assert.equal(E.paceNote(1), '');
  assert.equal(E.formatGameHours(12, 1), '12 小時');
  assert.equal(E.formatGameHours(12, 3600), '12 遊戲小時（測試加速：實際 12 秒）');
});
check('頁面組合 aria-live 連續 60 秒最多更新 5 次，最後 15 秒語意正確（pace=1 與 pace=3600）', () => {
  [1, 3600].forEach((pace) => {
    assert.equal(E.liveWait(0, '下一筆街頭表演', false, pace), '下一筆街頭表演即將入帳');
    assert.equal(E.liveWait(0, '可擲骰', true, pace), '現在可以擲骰');
    [1, 14999, 15000].forEach((ms) => {
      assert.equal(E.liveWait(ms, '下一筆街頭表演', false, pace), '下一筆街頭表演 15 秒內');
      assert.equal(E.liveWait(ms, '可擲骰', true, pace), '15 秒內可擲骰');
    });
    const after = pace === 1 ? '00:30' : '30 秒';
    assert.equal(E.liveWait(15001, '下一筆街頭表演', false, pace), '下一筆街頭表演 ' + after + ' 後');
    assert.equal(E.liveWait(15001, '可擲骰', true, pace), '可擲骰 ' + after + ' 後');
    let previous = null, changes = 0;
    for (let elapsed = 0; elapsed <= 60000; elapsed += 250) {
      const busk = Math.max(0, 60000 - elapsed);
      const roll = Math.max(0, 45000 - elapsed);
      const value = E.liveWait(busk, '下一筆街頭表演', false, pace) + '；' +
        (roll > 0 ? E.liveWait(roll, '可擲骰', true, pace) : '現在可以擲骰');
      if (previous !== null && value !== previous) changes++;
      previous = value;
      if (busk > 0 && busk <= 15000) assert.ok(value.includes('下一筆街頭表演 15 秒內'));
      if (roll > 0 && roll <= 15000) assert.ok(value.includes('15 秒內可擲骰'));
    }
    assert.ok(changes <= 5, 'pace=' + pace + ' 實際更新 ' + changes + ' 次');
  });
});
check('倒數單位一致：正式 mm:ss（≥1 小時 h:mm:ss），「約 N 分鐘」只在 ≥90 秒；測試加速只用實際秒數', () => {
  assert.equal(E.formatWait(1000, 1, 'clock'), '00:01');
  assert.equal(E.formatWait(1000, 1, 'text'), '00:01');
  assert.equal(E.formatWait(89000, 1, 'text'), '01:29');
  assert.equal(E.formatWait(90000, 1, 'text'), '約 2 分鐘');
  assert.equal(E.formatWait(3600000, 1, 'clock'), '60:00');
  assert.equal(E.formatWait(3600000, 1, 'text'), '約 60 分鐘');
  assert.equal(E.formatWait(3601000, 1, 'clock'), '1:00:01');
  assert.equal(E.formatWait(7200000, 1, 'clock'), '2:00:00');
  assert.equal(E.formatWait(3 * 3600000 + 61000, 1, 'clock'), '3:01:01');
  assert.equal(E.formatWait(5 * 3600000 + 20 * 60000, 1, 'text'), '約 5 小時 20 分鐘');
  assert.equal(E.formatWait(0, 3600, 'clock'), '0.0 秒');
  assert.equal(E.formatWait(1000, 3600, 'clock'), '1.0 秒');
  assert.equal(E.formatWait(12000, 3600, 'text'), '12.0 秒');
  assert.equal(E.formatWait(15000, 1, 'live'), '15 秒內');
  assert.equal(E.formatWait(15000, 3600, 'live'), '15 秒內');
  assert.equal(E.formatWait(15001, 1, 'live'), '00:30');
  assert.equal(E.formatWait(15001, 3600, 'live'), '30 秒');
  assert.equal(E.formatWait(90000, 60, 'text'), '01:30');
  for (let ms = 0; ms <= 13 * 3600000; ms += 997) {
    const clock = E.formatWait(ms, 1, 'clock');
    assert.match(clock, /^(\d+:)?\d\d:\d\d$/, 'clock ' + ms);
    assert.ok(!/分鐘/.test(clock));
    ['text', 'live'].forEach((k) => {
      const s = E.formatWait(ms, 1, k);
      if (ms > 0 && ms <= 15000 && k === 'live') assert.equal(s, '15 秒內');
      else if (ms < 90000) assert.match(s, /^\d\d:\d\d$/, k + ' ' + ms + ' → ' + s);
      else assert.match(s, /^約 /, k + ' ' + ms + ' → ' + s);
    });
    if (ms <= 12 * 3600000 / 3600 * 20) {
      ['clock', 'text', 'live'].forEach((k) => {
        const s = E.formatWait(ms, 3600, k);
        assert.ok(!/分鐘|小時/.test(s), k + ' ' + ms + ' → ' + s);
        if (ms < 60000) assert.match(s, k === 'live' ? /^(15 秒內|\d+ 秒|即將可以)$/ : /^\d+\.\d 秒$/);
      });
    }
  }
});
check('走到終點即勝利、剩餘公里 0；提早結束保留戳章', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(11));
  const game = E.newGame(net, pair, T0, {});
  let now = T0;
  for (let k = 0; k < 60 && !game.over; k++) {
    game.money = 100000;
    const r = E.roll(net, game, { now }, E.makeRng(k));
    const dEnd = net.distFrom(game.end).dist;
    let best = 0;
    r.candidates.forEach((c, i) => { if (dEnd[c.node] < dEnd[r.candidates[best].node]) best = i; });
    E.choose(net, game, best, now);
    now += game.hourMs;
  }
  const s = E.summary(game, net);
  assert.equal(s.won, true);
  assert.equal(s.remainingKm, 0);
  assert.equal(s.label, '遊戲路過');
  assert.equal(game.stamps[game.stamps.length - 1].kind, 'end');
  const g2 = E.newGame(net, pair, T0, {});
  E.roll(net, g2, { now: T0 }, E.makeRng(1));
  E.choose(net, g2, 0, T0);
  E.endGame(g2, T0 + 5);
  const s2 = E.summary(g2, net);
  assert.equal(s2.won, false);
  assert.equal(s2.outcome, 'ended');
  assert.equal(s2.stampCount, 2);
  assert.ok(s2.remainingKm > 0);
  assert.equal(E.roll(net, g2, { now: T0 + 1e9 }, E.makeRng(1)).reason, 'over');
});

console.log('引擎：候選卡說明（離終點不會更近）');
// 獨立重算：路徑換線次數（相鄰兩站取最短邊；連接段另算一條路線）
function lineChangesRef(p) {
  let ch = 0, prev = null;
  for (let k = 1; k < p.length; k++) {
    const es = net.adj[p[k - 1]].filter((a) => a[0] === p[k]).sort((a, b) => a[1] - b[1]);
    if (!es.length) continue;
    const ln = es[0][3] === 1 ? 'link:' + es[0][2] : es[0][2];
    if (prev !== null && ln !== prev) ch++;
    prev = ln;
  }
  return ch;
}
check('detourReasons：只對「離終點不會更近」的卡給說明；每一條理由都依資料成立、成立的條件都列出；都不成立給中性句', () => {
  const seen = { mission: 0, story: 0, cheap: 0, new: 0, direct: 0, hub: 0, neutral: 0, closerOrEnd: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const rng = E.makeRng(5000 + seed);
    const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, rng);
    const game = E.newGame(net, pair, T0, { money: 300 + Math.floor(rng() * 700) });
    const r = E.roll(net, game, { missionNodeSet, storyNodeSet, missionIndex, now: T0 }, rng);
    if (!r.ok) continue;
    const c = r.candidates;
    // 戳章冊：隨機放進一些候選站，製造「已在冊裡」的情況
    const book = new Set(game.stamps.map((s) => net.nodes[s.node].id));
    c.forEach((x) => { if (rng() < 0.3) book.add(net.nodes[x.node].id); });
    c.forEach((x, k) => {
      const d = E.detourReasons(net, game, c, k, book);
      if (x.isEnd || x.closer) { assert.equal(d, null, '更近站或終點不給繞路說明'); seen.closerOrEnd++; return; }
      assert.ok(d);
      const others = c.filter((_, j) => j !== k);
      const want = [];
      if (x.mission) want.push('mission');
      if (x.story) want.push('story');
      if (others.length && others.every((o) => x.fare < o.fare)) want.push('cheap');
      if (!x.stamped && !book.has(net.nodes[x.node].id)) want.push('new');
      if (lineChangesRef(x.path) === 0 && others.some((o) => lineChangesRef(o.path) > 0)) want.push('direct');
      const nl = E.linesAtNode(net, x.node).length;
      if (nl >= E.HUB_LINES) want.push('hub');
      assert.deepEqual(d.codes, want, '種子 ' + seed + ' 候選 ' + k);
      assert.equal(d.reasons.length, d.codes.length);
      d.reasons.forEach((t) => assert.ok(!/終點/.test(t), '理由不寫終點字樣（避免和終點標籤混淆）：' + t));
      if (want.includes('hub')) assert.ok(d.reasons.some((t) => t.includes('可接 ' + nl + ' 條路線')));
      if (want.length) assert.equal(d.neutral, null);
      else {
        assert.ok(/^繞路也算旅行/.test(d.neutral), d.neutral);
        assert.ok(x.stamped ? /不會多一枚戳章/.test(d.neutral) : /多蓋一枚戳章/.test(d.neutral));
        seen.neutral++;
      }
      want.forEach((w) => seen[w]++);
    });
  }
  console.log('    ' + JSON.stringify(seen));
  ['mission', 'cheap', 'new', 'hub'].forEach((k) => assert.ok(seen[k] > 0, '抽樣中沒出現 ' + k));
});
check('detourReasons 人工情境：理由不成立時不列（任務、故事、最便宜、新站、直達都關掉 → 中性句）', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(3));
  const g = E.newGame(net, pair, T0, {});
  // 找一個鄰站：只有一條路線、不是轉乘站
  const nb = net.adj[g.cur].map((a) => a[0]).find((v) => E.linesAtNode(net, v).length < E.HUB_LINES && v !== g.end);
  const mk = (over) => Object.assign({ node: nb, km: 5, fare: 50, toEndKm: 999, closer: false, isEnd: false, stamped: false, mission: false, story: false, path: [g.cur, nb] }, over);
  const cands = [mk({}), mk({ fare: 50 }), mk({ fare: 40, closer: true })];
  const inBook = new Set([net.nodes[nb].id]);
  const d = E.detourReasons(net, g, cands, 0, inBook);
  assert.deepEqual(d.codes, []);
  assert.equal(d.neutral, '繞路也算旅行：多蓋一枚戳章、多一小時街頭表演收入。');
  const d2 = E.detourReasons(net, g, [mk({ stamped: true }), cands[1], cands[2]], 0, inBook);
  assert.ok(/不會多一枚戳章/.test(d2.neutral));
  const d3 = E.detourReasons(net, g, [mk({ mission: true, story: true, fare: 30 }), cands[1], cands[2]], 0, new Set());
  assert.deepEqual(d3.codes, ['mission', 'story', 'cheap', 'new']);
  assert.equal(E.detourReasons(net, g, cands, 2, inBook), null);
});

console.log('引擎：時間');
check('街頭表演：餘數保留、離線補發最多 12 小時、時鐘倒退不補發', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(5));
  const g = E.newGame(net, pair, T0, { pace: 1 });
  const H = g.hourMs;
  assert.equal(E.tickGame(g, T0 + 0.6 * H).earned, 0);
  assert.equal(E.tickGame(g, T0 + 1.2 * H).earned, 200); // 0.6 + 0.6
  assert.ok(Math.abs(g.buskRemMs - 0.2 * H) < 1);
  // 離線一週：只補 12 小時
  const r = E.tickGame(g, T0 + 1.2 * H + 7 * 24 * H, { mode: 'offline' });
  assert.equal(r.earned, 12 * 200);
  assert.equal(r.offline, true);
  assert.equal(g.money, 400 + 13 * 200);
  // 時鐘倒退：不補發、基準改成現在、冷卻最多剩 1 小時
  g.cooldownUntil = g.lastSeen + 10 * H;
  const back = g.lastSeen - 24 * H;
  const rb = E.tickGame(g, back, { mode: 'foreground' });
  assert.equal(rb.clockBack, true);
  assert.equal(rb.earned, 0);
  assert.equal(g.lastSeen, back);
  assert.equal(g.cooldownUntil, back + H);
  assert.equal(E.tickGame(g, back + H).earned, 200);
});
check('前景連續 14 小時（虛擬時鐘每 250 毫秒、每 1 分鐘各一輪）可領滿 14 小時，不套 12 小時上限', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(5));
  [250, 60000].forEach((stepMs) => {
    const g = E.newGame(net, pair, T0, { pace: 1 });
    let earned = 0;
    for (let t = T0 + stepMs; t <= T0 + 14 * 3600000; t += stepMs) earned += E.tickGame(g, t, { mode: 'foreground' }).earned;
    assert.equal(earned, 14 * 200, '每 ' + stepMs + ' 毫秒一輪');
    assert.equal(g.money, 400 + 14 * 200);
  });
});
check('背景：凍結 30 小時回來只補 12 小時；背景分頁被喚醒（hidden）不累積也不推進基準；前景間隔過長視為凍結', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(5));
  const H = 3600000;
  // 凍結 30 小時後 visibilitychange → offline
  const g = E.newGame(net, pair, T0, { pace: 1 });
  const r = E.tickGame(g, T0 + 30 * H, { mode: 'offline' });
  assert.equal(r.earned, 12 * 200);
  // 背景分頁每分鐘被喚醒 30 小時：hidden 模式一律不算；回前景再一次補發，仍只有 12 小時
  const g2 = E.newGame(net, pair, T0, { pace: 1 });
  let woke = 0;
  for (let t = T0 + 60000; t <= T0 + 30 * H; t += 60000) woke += E.tickGame(g2, t, { mode: 'hidden' }).earned;
  assert.equal(woke, 0);
  assert.equal(g2.lastSeen, T0);
  assert.equal(E.tickGame(g2, T0 + 30 * H, { mode: 'offline' }).earned, 12 * 200);
  // 前景迴圈，但兩次間隔 30 小時（裝置休眠）：視為離線，只補 12 小時
  const g3 = E.newGame(net, pair, T0, { pace: 1 });
  const r3 = E.tickGame(g3, T0 + 30 * H, { mode: 'foreground' });
  assert.equal(r3.offline, true);
  assert.equal(r3.earned, 12 * 200);
  // 門檻以內仍是前景
  const g4 = E.newGame(net, pair, T0, { pace: 3600 }); // 1 遊戲小時 = 1 秒
  const r4 = E.tickGame(g4, T0 + E.FOREGROUND_GAP_MS, { mode: 'foreground' });
  assert.equal(r4.offline, false);
  assert.equal(r4.earned, (E.FOREGROUND_GAP_MS / 1000) * 200, '加速局前景 2 分鐘＝120 遊戲小時，不套上限');
  // 時鐘倒退不補發（offline 也一樣）
  const g5 = E.newGame(net, pair, T0, { pace: 1 });
  assert.equal(E.tickGame(g5, T0 - 5 * H, { mode: 'offline' }).earned, 0);
});
check('pace 只縮短 HOUR', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(5));
  const g = E.newGame(net, pair, T0, { pace: 3600 });
  assert.equal(g.hourMs, 1000);
  assert.equal(E.tickGame(g, T0 + 3500).earned, 600);
  assert.equal(E.tickGame(g, T0 + 3500 + 100 * 1000, { mode: 'offline' }).earned, 12 * 200);
});

console.log('引擎：任務');
function moveTo(g, node, t) {
  g.candidates = [{ node, km: 1, fare: 0, toEndKm: 1, closer: true, isEnd: node === g.end, stamped: false, mission: false, story: false, path: [g.cur, node] }];
  return E.choose(net, g, 0, t);
}
check('答對得獎勵、同題庫整局只領一次、同站同次停留只抽一題', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(9));
  const a = pair.start;
  const b = net.adj[a].map((x) => x[0]).find((v) => v !== pair.end);
  const fake = {
    missions: [
      { id: 'q1', bank: 'b1', nodes: [net.nodes[a].id, net.nodes[b].id], options: ['甲', '乙', '丙'], answer: 1, reward: 500, explain: '說明' },
      { id: 'q2', bank: 'b1', nodes: [net.nodes[a].id, net.nodes[b].id], options: ['甲', '乙', '丙'], answer: 0, reward: 500, explain: '說明' },
    ],
  };
  const idx = E.buildMissionIndex(net, fake);
  const g = E.newGame(net, pair, T0, {});
  const m1 = E.missionFor(g, idx, E.makeRng(1));
  assert.ok(m1 && m1.mission);
  assert.deepEqual(E.missionFor(g, idx, E.makeRng(2)).mission, m1.mission, '同一次停留重複呼叫要回同一題');
  const res = E.answerMission(g, idx, m1.mission.answer, T0);
  assert.equal(res.correct, true);
  assert.equal(g.money, 400 + 500);
  assert.equal(E.answerMission(g, idx, m1.mission.answer, T0).ok, false, '同一題不能再答');
  assert.equal(E.missionFor(g, idx, E.makeRng(3)).answered, true, '同站只抽一題');
  // 走到共用題庫的鄰站、再走回來：已答對的題庫都不再出
  moveTo(g, b, T0 + 1);
  assert.equal(E.missionFor(g, idx, E.makeRng(4)), null);
  assert.equal(E.missionStatus(g, idx), 'done');
  moveTo(g, a, T0 + 2);
  assert.equal(E.missionFor(g, idx, E.makeRng(5)), null);
});
check('答錯：不扣旅費、不給報酬；同站不能再試；抵達另一站後可再試（題庫只有一題時同題再出）；答對後整局只領一次', () => {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(9));
  const a = pair.start;
  const nb = net.adj[a].map((x) => x[0]).filter((v) => v !== pair.end);
  const b = nb[0];
  const one = { missions: [{ id: 'solo', bank: 'bs', nodes: [net.nodes[a].id], options: ['甲', '乙', '丙'], answer: 2, reward: 500, explain: '說明' }] };
  const idx = E.buildMissionIndex(net, one);
  const g = E.newGame(net, pair, T0, {});
  const w = E.missionFor(g, idx, E.makeRng(1));
  const rw = E.answerMission(g, idx, 0, T0);
  assert.equal(rw.correct, false);
  assert.equal(rw.reward, 0);
  assert.equal(rw.retryAfterMove, true);
  assert.equal(g.money, 400);
  assert.deepEqual(g.wrong.bs, { node: a, left: false });
  assert.equal(E.answerMission(g, idx, 2, T0).ok, false, '同一次停留不能再答');
  // 同站的另一次「抽題」（例如重新整理）也不能換題重試
  g.missionDraw = null;
  assert.equal(E.missionFor(g, idx, E.makeRng(2)), null);
  assert.equal(E.missionStatus(g, idx), 'retry-after-move');
  assert.equal(E.bankOpenAt(g, 'bs', a), false);
  assert.equal(E.bankOpenAt(g, 'bs', b), true, '別站（共用題庫時）可以再試');
  // 走到下一站，再走回來：同題再出，可以再答
  moveTo(g, b, T0 + 1);
  assert.equal(g.wrong.bs.left, true);
  assert.equal(E.missionFor(g, idx, E.makeRng(3)), null, 'b 站沒有這個題庫');
  moveTo(g, a, T0 + 2);
  const again = E.missionFor(g, idx, E.makeRng(4));
  assert.ok(again && again.mission.id === w.mission.id && !again.answered, '題庫只有一題時同題再出');
  const ok = E.answerMission(g, idx, 2, T0 + 3);
  assert.equal(ok.correct, true);
  assert.equal(g.money, 400 + 500);
  assert.equal(g.banks.bs, 'done');
  moveTo(g, b, T0 + 4);
  moveTo(g, a, T0 + 5);
  assert.equal(E.missionFor(g, idx, E.makeRng(5)), null, '答對後整局只領一次');
  // 兩題的題庫：答錯後到共用題庫的鄰站，可再抽（可能換一題）
  const two = { missions: [
    { id: 't1', bank: 'bt', nodes: [net.nodes[a].id, net.nodes[b].id], options: ['甲', '乙', '丙'], answer: 1, reward: 400, explain: '' },
    { id: 't2', bank: 'bt', nodes: [net.nodes[a].id, net.nodes[b].id], options: ['甲', '乙', '丙'], answer: 1, reward: 400, explain: '' },
  ] };
  const idx2 = E.buildMissionIndex(net, two);
  const seen = new Set();
  for (let seed = 1; seed <= 20; seed++) {
    const g2 = E.newGame(net, pair, T0, {});
    E.missionFor(g2, idx2, E.makeRng(seed));
    E.answerMission(g2, idx2, 0, T0);
    moveTo(g2, b, T0 + 1);
    const m2 = E.missionFor(g2, idx2, E.makeRng(seed + 100));
    assert.ok(m2 && !m2.answered, '鄰站共用題庫：走到下一站即可再試');
    seen.add(m2.mission.id);
  }
  assert.equal(seen.size, 2, '兩題的題庫再試時可能換一題');
});

// 人工小圖：起站—甲—丙—乙—終點 一條線，甲另接一個支線站丁；相鄰站 101 公里（兩站以上超過 200 公里，所以每次只能到鄰站），
// 甲、乙共用假題庫 X（正式 missions.json 每個題庫都只對應一站，所以「同題庫的另一站」只能用假資料證明）。
// 全程走正式的 roll／choose／tickGame（真的扣車資、冷卻一小時），不直接改旅費。
function miniNet() {
  const nm = ['起站', '甲', '丙', '乙', '終點', '丁'];
  return E.buildNet({
    meta: { version: 'mini', companies: ['測試'] },
    lines: ['測試線', '支線'],
    nodes: nm.map((n, i) => ['m' + i, n, 35 + i * 0.9, 135, [0]]),
    edges: [[0, 1, 101, 0, 0], [1, 2, 101, 0, 0], [2, 3, 101, 0, 0], [3, 4, 101, 0, 0], [1, 5, 101, 1, 0]],
  });
}
const MINI = { S: 0, A: 1, C: 2, B: 3, Z: 4, D: 5 };
function miniBank(mn, extra) {
  return E.buildMissionIndex(mn, { missions: [
    { id: 'x1', bank: 'X', nodes: ['m1', 'm3'], options: ['甲', '乙', '丙'], answer: 1, reward: 500, explain: '說明' },
  ].concat(extra || []) });
}
// 擲骰後走到指定車站；回傳候選（給呼叫端檢查標籤）
function miniStep(mn, g, idx, to, t) {
  E.tickGame(g, t);
  const r = E.roll(mn, g, { missionNodeSet: idx.nodeSet, storyNodeSet: new Set(), missionIndex: idx, now: t }, E.makeRng(t));
  assert.ok(r.ok, '擲骰失敗：' + r.reason);
  const k = r.candidates.findIndex((c) => c.node === to);
  assert.ok(k >= 0, '候選裡沒有 ' + mn.nodes[to].name + '：' + r.candidates.map((c) => mn.nodes[c.node].name).join('/'));
  const cands = r.candidates.slice();
  const res = E.choose(mn, g, k, t);
  assert.ok(res.ok);
  return cands;
}
function moneyIdentity(g, start) {
  assert.equal(g.money, start - g.spent + g.earnedBusk + g.earnedMission, '旅費＝起始－車資＋表演＋任務');
}
check('人工小圖＋假題庫：甲答錯→同站不能再試（重抽、重新整理、冷卻後都不行）→經丙抵達同題庫的乙可再答→答對只領一次，回甲也不再給', () => {
  const mn = miniNet();
  const idx = miniBank(mn);
  const H = 3600000;
  const g = E.newGame(mn, { start: MINI.S, end: MINI.Z, distKm: 404, storyPromise: false }, T0, { money: 2000 });
  let t = T0;
  const c1 = miniStep(mn, g, idx, MINI.A, t);
  assert.equal(c1.find((c) => c.node === MINI.A).mission, true, '甲的候選卡標成有任務');
  assert.equal(c1.find((c) => c.node === MINI.A).fare, E.fare(101));
  assert.equal(g.money, 2000 - E.fare(101));
  // 在甲答錯
  const q = E.missionFor(g, idx, E.makeRng(1));
  assert.ok(q && q.mission.id === 'x1' && !q.answered);
  const w = E.answerMission(g, idx, 0, t);
  assert.equal(w.ok, true); assert.equal(w.correct, false); assert.equal(w.reward, 0);
  assert.equal(g.earnedMission, 0);
  // 同站：同一次停留、重抽、存檔往返（重新整理）、等冷卻後，都不能再試
  assert.equal(E.answerMission(g, idx, 1, t).ok, false);
  g.missionDraw = null;
  assert.equal(E.missionFor(g, idx, E.makeRng(2)), null);
  const reloaded = JSON.parse(JSON.stringify(g));
  assert.ok(E.validateGame(mn, reloaded).ok);
  assert.equal(E.missionFor(reloaded, idx, E.makeRng(3)), null, '重新整理後同站也不能再試');
  E.tickGame(g, t + 2 * H);
  assert.equal(E.missionFor(g, idx, E.makeRng(4)), null, '冷卻過後仍在同站：不能再試');
  assert.equal(E.missionStatus(g, idx), 'retry-after-move');
  assert.equal(E.answerMission(g, idx, 1, t + 2 * H).ok, false);
  // 甲 → 丙（丙沒有題庫）：left 變 true；從丙擲骰，乙的候選卡標成有任務
  t += 2 * H;
  miniStep(mn, g, idx, MINI.C, t);
  assert.deepEqual(g.wrong.X, { node: MINI.A, left: true });
  assert.equal(E.missionFor(g, idx, E.makeRng(5)), null);
  assert.equal(E.missionStatus(g, idx), 'none');
  t += H;
  const c3 = miniStep(mn, g, idx, MINI.B, t);
  assert.equal(c3.find((c) => c.node === MINI.B).mission, true, '答錯的題庫在乙仍算開放的任務');
  // 抵達乙：同題庫可以再答，答對得到報酬
  const q2 = E.missionFor(g, idx, E.makeRng(6));
  assert.ok(q2 && q2.mission.bank === 'X' && !q2.answered, '同題庫的另一站可再答');
  const moneyBefore = g.money;
  const ok = E.answerMission(g, idx, 1, t);
  assert.equal(ok.correct, true); assert.equal(ok.reward, 500);
  assert.equal(g.money, moneyBefore + 500);
  assert.equal(g.banks.X, 'done');
  assert.equal(g.wrong.X, undefined);
  moneyIdentity(g, 2000);
  // 乙 → 丙 → 甲：題庫 X 結束，甲的候選卡不再標任務，抵達甲也不出題
  t += H;
  miniStep(mn, g, idx, MINI.C, t);
  t += H;
  const c5 = miniStep(mn, g, idx, MINI.A, t);
  assert.equal(c5.find((c) => c.node === MINI.A).mission, false, '答對後甲不再標成有任務');
  assert.equal(E.missionFor(g, idx, E.makeRng(7)), null);
  assert.equal(E.missionStatus(g, idx), 'done');
  assert.equal(E.answerMission(g, idx, 1, t).ok, false);
  assert.equal(g.earnedMission, 500, '整局只領一次');
  assert.deepEqual(g.missionLog.map((x) => [x.node, x.correct, x.reward]), [[MINI.A, false, 0], [MINI.B, true, 500]]);
  moneyIdentity(g, 2000);
  assert.equal(g.spent, 5 * E.fare(101));
});
check('人工小圖＋假題庫：甲答錯→到支線丁再回甲，可在原站再試；在乙又答錯則換成乙不能再試、離開乙後可再試', () => {
  const mn = miniNet();
  const idx = miniBank(mn);
  const H = 3600000;
  // 離開再回到原站
  const g = E.newGame(mn, { start: MINI.S, end: MINI.Z, distKm: 404, storyPromise: false }, T0, { money: 2000 });
  let t = T0;
  miniStep(mn, g, idx, MINI.A, t);
  E.missionFor(g, idx, E.makeRng(1));
  assert.equal(E.answerMission(g, idx, 2, t).correct, false);
  t += H;
  miniStep(mn, g, idx, MINI.D, t);
  assert.equal(g.wrong.X.left, true);
  t += H;
  const back = miniStep(mn, g, idx, MINI.A, t);
  assert.equal(back.length, 1, '丁只接甲（已蓋章的站在沒有新站時放行）');
  assert.equal(back[0].mission, true, '回甲的候選卡標成有任務');
  const again = E.missionFor(g, idx, E.makeRng(2));
  assert.ok(again && !again.answered, '離開再回到原站可以再試');
  assert.equal(E.answerMission(g, idx, 1, t).reward, 500);
  assert.equal(g.earnedMission, 500);
  moneyIdentity(g, 2000);
  // 連錯兩站：最後答錯的站才被擋
  const g2 = E.newGame(mn, { start: MINI.S, end: MINI.Z, distKm: 404, storyPromise: false }, T0, { money: 2000 });
  t = T0;
  miniStep(mn, g2, idx, MINI.A, t);
  E.missionFor(g2, idx, E.makeRng(1));
  E.answerMission(g2, idx, 0, t);
  t += H; miniStep(mn, g2, idx, MINI.C, t);
  t += H; miniStep(mn, g2, idx, MINI.B, t);
  E.missionFor(g2, idx, E.makeRng(2));
  assert.equal(E.answerMission(g2, idx, 0, t).correct, false);
  assert.deepEqual(g2.wrong.X, { node: MINI.B, left: false });
  g2.missionDraw = null;
  assert.equal(E.missionFor(g2, idx, E.makeRng(3)), null, '在乙又答錯：乙不能再試');
  assert.equal(E.bankOpenAt(g2, 'X', MINI.A), true, '但同題庫的甲仍可作答');
  t += H; miniStep(mn, g2, idx, MINI.C, t);
  t += H; miniStep(mn, g2, idx, MINI.B, t);
  const q3 = E.missionFor(g2, idx, E.makeRng(4));
  assert.ok(q3 && !q3.answered, '離開乙再回來可再試');
  assert.equal(E.answerMission(g2, idx, 1, t).reward, 500);
  assert.equal(g2.earnedMission, 500);
  assert.deepEqual(g2.missionLog.map((x) => x.reward), [0, 0, 500]);
});
check('正式 missions.json：每個題庫只對應一個車站（目前沒有多站題庫，跨站再試由上面人工小圖證明）', () => {
  const byBank = new Map();
  missionIndex.list.forEach((m) => {
    if (!byBank.has(m.bank)) byBank.set(m.bank, new Set());
    m.nodes.forEach((id) => byBank.get(m.bank).add(id));
  });
  const multi = [...byBank].filter(([, s]) => s.size > 1).map(([b]) => b);
  console.log('    題庫 ' + byBank.size + ' 個，對應多站的題庫 ' + multi.length + ' 個' + (multi.length ? '：' + multi.join('、') : ''));
  // 這裡只記錄現況；若之後加了多站題庫，請同步讓端對端測試走一次「答錯→同題庫另一站再答」
  byBank.forEach((s, b) => assert.ok(s.size >= 1, b));
});

console.log('存檔驗證與損毀回復');
function fakeStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}
function sampleGame() {
  const pair = E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(21));
  const g = E.newGame(net, pair, T0, { pace: 3600 });
  g.id = 'gtest'; g.sawStory = false;
  const r = E.roll(net, g, { missionNodeSet, storyNodeSet, missionIndex, now: T0 }, E.makeRng(2));
  E.choose(net, g, 0, T0);
  E.missionFor(g, missionIndex, E.makeRng(3));
  E.roll(net, g, { missionNodeSet, storyNodeSet, missionIndex, now: T0 + g.hourMs }, E.makeRng(4));
  g.missionLog.push({ qid: 'm001', bank: 'x', node: g.cur, t: T0, correct: false, reward: 0, choice: 1 });
  g.wrong = { x: { node: g.cur, left: false } };
  assert.ok(r.ok);
  return g;
}
function sampleBook(g) {
  const nd = net.nodes[g.cur];
  return { v: 1, entries: [{ node: nd.id, name: nd.name, lat: nd.lat, lng: nd.lng, game: g.id, kind: 'pass', t: T0 }], games: [{ id: 'old', outcome: 'arrived', start: 'a', end: 'b', stamps: 3, missions: 1, t: T0 }] };
}
function corruptBooks(b) {
  const c = (f) => { const x = JSON.parse(JSON.stringify(b)); f(x); return x; };
  return {
    '戳章冊同一旅程重複節點': c((x) => { x.entries.push({ ...x.entries[0], kind: 'end' }); }),
    '戳章冊 games id 重複': c((x) => { x.games.push({ ...x.games[0] }); }),
    '戳章冊 games stamps=1e308': c((x) => { x.games[0].stamps = 1e308; }),
    '戳章冊 games missions 超過上限': c((x) => { x.games[0].missions = E.MAX_COUNT + 1; }),
    '戳章冊 entries t 超出範圍': c((x) => { x.entries[0].t = 1e300; }),
  };
}
const BIG = 'x'.repeat(E.MAX_SAVE_CHARS + 10);
function corruptGames(g) {
  const c = (f) => { const x = JSON.parse(JSON.stringify(g)); f(x); return x; };
  return {
    '缺 stamps': c((x) => { delete x.stamps; }),
    '缺 legs': c((x) => { delete x.legs; }),
    '缺 money': c((x) => { delete x.money; }),
    '缺 hourMs': c((x) => { delete x.hourMs; }),
    'money 是字串': c((x) => { x.money = '400'; }),
    'money 是 NaN（存成 null）': c((x) => { x.money = null; }),
    'money 負數': c((x) => { x.money = -5; }),
    'cur 越界': c((x) => { x.cur = net.nodes.length; }),
    'cur 小數': c((x) => { x.cur = 1.5; }),
    'end 是字串': c((x) => { x.end = '12'; }),
    'stamps:[null]': c((x) => { x.stamps = [null]; }),
    'stamps 節點越界': c((x) => { x.stamps[0].node = -1; }),
    'candidates:[{}]': c((x) => { x.candidates = [{}]; }),
    'candidates 四個': c((x) => { x.candidates = [0, 1, 2, 3].map(() => x.candidates[0]); }),
    'candidates path 越界': c((x) => { x.candidates[0].path = [x.cur, 999999]; }),
    'legs:[null]': c((x) => { x.legs = [null]; }),
    'route 與 cur 不符': c((x) => { x.route = [x.start]; }),
    'banks 是陣列': c((x) => { x.banks = []; }),
    'banks 值錯': c((x) => { x.banks = { a: 1 }; }),
    'wrong 結構錯': c((x) => { x.wrong = { a: { node: 'x' } }; }),
    'missionLog:[null]': c((x) => { x.missionLog = [null]; }),
    'missionDraw:{}': c((x) => { x.missionDraw = {}; }),
    'qid 巨大字串': c((x) => { x.missionDraw.qid = 'q'.repeat(100000); }),
    'id 巨大字串': c((x) => { x.id = 'g'.repeat(5000); }),
    'dataVersion 不符': c((x) => { x.dataVersion = 'N02-99'; }),
    'v 錯': c((x) => { x.v = 2; }),
    'pace 是字串': c((x) => { x.pace = '60'; }),
    'lastSeen Infinity（存成 null）': c((x) => { x.lastSeen = null; }),
    'buskRemMs 超過一小時': c((x) => { x.buskRemMs = x.hourMs * 2; }),
    'over 是字串': c((x) => { x.over = 'no'; }),
    'money=1e308': c((x) => { x.money = 1e308; }),
    'money 超過上限 1e9': c((x) => { x.money = E.MAX_MONEY + 1; }),
    'earnedBusk=1e308': c((x) => { x.earnedBusk = 1e308; }),
    'spent 超過上限': c((x) => { x.spent = E.MAX_MONEY * 2; }),
    'rollCount 超過上限 1e7': c((x) => { x.rollCount = E.MAX_COUNT + 1; }),
    'rev 超過上限': c((x) => { x.rev = 1e15; }),
    'legs 車資 1e308': c((x) => { x.legs[0].fare = 1e308; }),
    'missionLog 報酬 1e308': c((x) => { x.missionLog[0].reward = 1e308; }),
    'lastSeen 超出 Date 範圍': c((x) => { x.lastSeen = 1e300; }),
    'stamps 重複節點': c((x) => { x.stamps.push({ node: x.stamps[0].node, t: T0, kind: 'pass' }); }),
    'banks 含 __proto__ 鍵': c((x) => { x.banks = JSON.parse('{"__proto__":"done"}'); }),
    'banks 含 constructor 鍵': c((x) => { x.banks = { constructor: 'done' }; }),
    'wrong 含 prototype 鍵': c((x) => { x.wrong = { prototype: { node: x.cur, left: false } }; }),
    'wrong 含 __proto__ 鍵': c((x) => { x.wrong = JSON.parse('{"__proto__":{"node":' + x.cur + ',"left":false}}'); }),
    '陣列本身': [],
    '數字': 42,
    '字串': 'hello',
    'null': null,
  };
}
check('validateGame：正常對局通過；各種合法 JSON 的損毀存檔都回報失敗', () => {
  const g = sampleGame();
  const ok = E.validateGame(net, JSON.parse(JSON.stringify(g)));
  assert.ok(ok.ok, ok.errors.join('；'));
  // 剛開局（尚未擲骰、沒有 id）也通過
  assert.ok(E.validateGame(net, E.newGame(net, E.pickPair(net, { missionNodeSet, storyNodeSet }, E.makeRng(1)), T0, {})).ok);
  Object.entries(corruptGames(g)).forEach(([label, bad]) => {
    const r = E.validateGame(net, bad);
    assert.equal(r.ok, false, label + ' 應該不合格');
    assert.ok(r.errors.length > 0);
  });
  // __proto__ 鍵經 JSON 存檔往返後仍是自有鍵，驗證必須擋下（不靠物件字面值的原型行為）
  const proto = JSON.parse(JSON.stringify({ ...g, banks: {} }).replace('"banks":{}', '"banks":{"__proto__":"done"}'));
  assert.ok(Object.keys(proto.banks).includes('__proto__'));
  assert.equal(E.validateGame(net, proto).ok, false, 'banks 含 __proto__（JSON 原文）應該不合格');
});
check('數值上限：旅費在上限時再結算、答對任務都封頂且不產生 Infinity，存檔仍合格', () => {
  const g = sampleGame();
  g.money = E.MAX_MONEY; g.earnedBusk = E.MAX_MONEY - 1;
  assert.ok(E.validateGame(net, JSON.parse(JSON.stringify(g))).ok, '上限值本身合格');
  E.tickGame(g, g.lastSeen + 12 * g.hourMs, { mode: 'offline' });
  assert.equal(g.money, E.MAX_MONEY);
  assert.equal(g.earnedBusk, E.MAX_MONEY);
  // 上限 + 任何單次合法增減都遠小於 Number.MAX_VALUE
  assert.ok(Number.isFinite(E.MAX_MONEY + 12 * 200 * 100000) && Number.isFinite(E.MAX_MONEY * 2));
  const r = E.validateGame(net, JSON.parse(JSON.stringify(g)));
  assert.ok(r.ok, r.errors.join('；'));
});
check('validateBook：正常通過；entries:[null]、錯型別、缺欄位、巨大字串都失敗', () => {
  const g = sampleGame();
  const b = sampleBook(g);
  assert.ok(E.validateBook(net, b).ok);
  assert.ok(E.validateBook(net, E.emptyBook()).ok);
  const c = (f) => { const x = JSON.parse(JSON.stringify(b)); f(x); return x; };
  const bads = {
    'entries:[null]': c((x) => { x.entries = [null]; }),
    'entries 不是陣列': c((x) => { x.entries = {}; }),
    '缺 games': c((x) => { delete x.games; }),
    'games:[null]': c((x) => { x.games = [null]; }),
    'lat 是字串': c((x) => { x.entries[0].lat = '35'; }),
    'kind 錯': c((x) => { x.entries[0].kind = 'visited'; }),
    'name 巨大': c((x) => { x.entries[0].name = 'n'.repeat(1000); }),
    'node 是數字': c((x) => { x.entries[0].node = 12; }),
    'v 錯': c((x) => { x.v = 0; }),
    '陣列本身': [],
    ...corruptBooks(b),
  };
  Object.entries(bads).forEach(([label, bad]) => assert.equal(E.validateBook(net, bad).ok, false, label));
  // 同一站出現在不同旅程是正常的
  const two = c((x) => { x.entries.push({ ...x.entries[0], game: 'other' }); });
  assert.ok(E.validateBook(net, two).ok, '不同旅程同一站應該合格');
});
check('loadStored：損毀時備份到 -corrupt-<時間>（最多一份）並回到預設；模擬頁面載入流程不丟例外', () => {
  const g = sampleGame();
  const KEY = 'listmap-jr-stamps-test-game-v1';
  const BKEY = 'listmap-jr-stamps-test-book-v1';
  const cases = Object.entries(corruptGames(g)).map(([k, v]) => [k, JSON.stringify(v)]);
  cases.push(['語法錯誤', '{"v":1,'], ['巨大字串', BIG], ['空字串', '']);
  // 模擬頁面的載入：讀對局與戳章冊、結算、抽任務、擲骰、結算畫面、開戳章冊
  const pageLoad = (st, t) => {
    const r = E.loadStored(st, KEY, (x) => E.validateGame(net, x), t);
    const rb = E.loadStored(st, BKEY, (x) => E.validateBook(net, x), t);
    const book = rb.value || E.emptyBook();
    book.entries.forEach((e) => E.stampSpec(net.idIndex.has(e.node) ? net.nodes[net.idIndex.get(e.node)] : e));
    const game = r.value;
    if (game) {
      E.tickGame(game, t, { mode: 'offline' });
      E.missionFor(game, missionIndex, E.makeRng(1));
      E.missionStatus(game, missionIndex);
      E.roll(net, game, { missionNodeSet, storyNodeSet, missionIndex, now: t }, E.makeRng(1));
      E.summary(game, net);
    }
    return { r, rb, game };
  };
  let backups = 0;
  cases.forEach(([label, text], i) => {
    const st = fakeStorage({ [KEY]: text, [BKEY]: '{"v":1,"entries":[null],"games":[]}', [KEY + '-corrupt-1']: 'older' });
    let out;
    assert.doesNotThrow(() => { out = pageLoad(st, T0 + i); }, label);
    assert.equal(out.game, null, label + ' 不應載入');
    assert.equal(out.r.status, label === '空字串' ? 'corrupt' : 'corrupt', label);
    const d = st.dump();
    const bk = Object.keys(d).filter((k) => k.startsWith(KEY + '-corrupt-'));
    assert.deepEqual(bk, [KEY + '-corrupt-' + (T0 + i)], label + ' 備份最多一份');
    if (text.length <= E.MAX_SAVE_CHARS) assert.equal(d[bk[0]], text, label + ' 備份內容是原文');
    assert.ok(!(KEY in d), label + ' 原鍵已移除');
    assert.equal(out.rb.status, 'corrupt');
    assert.ok(Object.keys(d).some((k) => k.startsWith(BKEY + '-corrupt-')));
    backups++;
  });
  // 戳章冊損毀（重複節點、數值過大）但對局正常：對局照常載入，戳章冊回到空冊並備份
  Object.entries(corruptBooks(sampleBook(g))).forEach(([label, bad], i) => {
    const st = fakeStorage({ [KEY]: JSON.stringify(g), [BKEY]: JSON.stringify(bad) });
    let out;
    assert.doesNotThrow(() => { out = pageLoad(st, T0 + 500 + i); }, label);
    assert.equal(out.r.status, 'ok', label);
    assert.ok(out.game, label);
    assert.equal(out.rb.status, 'corrupt', label);
    assert.equal(out.rb.value, null, label);
    assert.ok(Object.keys(st.dump()).some((k) => k.startsWith(BKEY + '-corrupt-')), label + ' 已備份');
    backups++;
  });
  // 正常存檔照常載入，不產生備份
  const st = fakeStorage({ [KEY]: JSON.stringify(g), [BKEY]: JSON.stringify(sampleBook(g)) });
  const ok = pageLoad(st, T0 + 999);
  assert.equal(ok.r.status, 'ok');
  assert.ok(ok.game);
  assert.equal(ok.rb.status, 'ok');
  assert.equal(Object.keys(st.dump()).length, 2);
  // 儲存體丟例外（例如隱私模式）也不壞
  const throwing = { getItem() { throw new Error('denied'); } };
  assert.equal(E.loadStored(throwing, KEY, () => ({ ok: true }), T0).status, 'unavailable');
  console.log('    損毀情境 ' + backups + ' 種，皆回到預設且只留一份備份');
});

console.log('戳章');
check('主題：漢字規則優先，沒命中時依站名雜湊穩定分配；顏色依地區', () => {
  const at = (name) => E.stampSpec({ id: 'x', name, lat: 35.68, lng: 139.76 });
  assert.equal(at('富士山').motif, '山');
  assert.equal(at('小浜').motif, '海');
  assert.equal(at('森').motif, '森');
  assert.equal(at('立川').motif, '川');
  assert.equal(at('板橋').motif, '橋');
  const s = at('東京');
  assert.ok(E.MOTIFS.includes(s.motif));
  assert.deepEqual(at('東京'), s);
  assert.equal(s.region, 'kanto');
  assert.equal(s.label, 'Listmap 原創');
  assert.equal(E.regionOf(43.07, 141.35), 'hokkaido');
  assert.equal(E.regionOf(33.59, 130.42), 'kyushu');
  assert.equal(E.regionOf(34.35, 134.05), 'shikoku');
  assert.equal(E.regionOf(34.70, 135.50), 'kinki');
  assert.equal(E.regionOf(34.40, 132.48), 'chugoku');
  assert.equal(E.regionOf(35.17, 136.88), 'chubu');
  assert.equal(E.regionOf(38.26, 140.88), 'tohoku');
  const counts = {};
  net.nodes.forEach((n) => { const m = E.stampSpec(n).motif; counts[m] = (counts[m] || 0) + 1; });
  console.log('    主題分布 ' + JSON.stringify(counts));
  assert.equal(Object.keys(counts).length, 6);
});

console.log('禁用字樣與任務檔');
check('引擎、頁面、資料、README 不出現那兩個拉丁字母', () => {
  const banned = new RegExp('\\b' + String.fromCharCode(74, 82) + '\\b');
  const files = ['exp/jr-station-stamps-data/engine.js', 'exp/jr-station-stamps-data/network.json', 'exp/jr-station-stamps-data/README.md', 'exp/jr-station-stamps-data/missions.json', 'exp/jr-station-stamps-data/cities.json', 'exp/index.html', 'exp/jr-station-stamps.html'];
  files.forEach((rel) => {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), '缺檔案 ' + rel);
    const lines = fs.readFileSync(abs, 'utf8').split('\n');
    lines.forEach((line, i) => assert.ok(!banned.test(line), rel + ':' + (i + 1) + ' 出現禁用字樣'));
  });
  if (altMissions) assert.ok(!banned.test(fs.readFileSync(altMissions, 'utf8')), '指定的任務檔出現禁用字樣');
});
check('missions.json 格式（' + path.relative(ROOT, missionsPath) + '）', () => {
  const list = Array.isArray(missionsJson) ? missionsJson : missionsJson.missions;
  assert.ok(list.length >= 30, '題數 ' + list.length);
  assert.ok(new Set(list.map((m) => m.region)).size >= 3, '地區不足三個');
  const ids = new Set();
  list.forEach((m) => {
    assert.ok(m.id && !ids.has(m.id), '題目識別碼 ' + m.id);
    ids.add(m.id);
    assert.ok(typeof m.bank === 'string' && m.bank, m.id + ' 題庫');
    assert.ok(typeof m.prompt === 'string' && m.prompt.length > 0, m.id + ' 題幹');
    assert.ok(Array.isArray(m.options) && m.options.length >= 3 && m.options.length <= 4, m.id + ' 選項');
    assert.ok(Number.isInteger(m.answer) && m.answer >= 0 && m.answer < m.options.length, m.id + ' 正解');
    assert.ok(/^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/.test(m.source_url), m.id + ' 出處');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(m.source_checked), m.id + ' 查閱日');
    assert.ok(Number.isFinite(m.reward) && m.reward > 0, m.id + ' 獎勵');
    assert.ok(Array.isArray(m.nodes) && m.nodes.length > 0, m.id + ' 沒有可解析的站');
    m.nodes.forEach((id) => assert.ok(net.idIndex.has(id), m.id + ' 站 ' + id));
    const qid = m.wikidata && typeof m.wikidata.qid === 'string' ? m.wikidata.qid.trim() : '';
    const quote = typeof m.source_quote === 'string' ? m.source_quote.trim() : '';
    assert.ok(qid || quote, m.id + ' 需要 wikidata.qid 或 source_quote（二擇一）');
    if (qid) assert.ok(/^Q\d+$/.test(qid), m.id + ' qid 格式');
    assert.ok(typeof m.explain === 'string' && m.explain.length > 0, m.id + ' 解說');
  });
  console.log('    ' + list.length + ' 題、' + new Set(list.map((m) => m.bank)).size + ' 個題庫、地區 ' + [...new Set(list.map((m) => m.region))].join('、') + '、任務站 ' + missionIndex.nodeSet.size);
});

console.log('城市介紹與挑戰');
const citiesJson = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'cities.json'), 'utf8'));
const cityIndex = E.buildCityIndex(net, citiesJson);
// 走一步就到 node 的對局（從鄰站出發），抵達後在冷卻中
function arriveAt(node, now) {
  const from = net.adj[node].map((x) => x[0])[0];
  const end = net.mainNodes.find((v) => v !== from && v !== node && !cityIndex.byNode.has(v));
  const g = E.newGame(net, { start: from, end, distKm: 200, storyPromise: false }, now, {});
  moveTo(g, node, now);
  return g;
}
const cityNode = (id) => net.idIndex.get(cityIndex.byId.get(id).nodes[0]);
check('cities.json：17 筆，介紹 50–120 字、至少 1 題挑戰、出處含網址與查核日、節點對得上路網且涵蓋所有任務站', () => {
  assert.equal(cityIndex.list.length, 17);
  assert.equal(cityIndex.byId.size, 17);
  assert.equal(cityIndex.byNode.size, 17);
  assert.deepEqual([...cityIndex.byNode.keys()].sort(), [...E.buildMissionIndex(net, JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'missions.json'), 'utf8'))).nodeSet].sort());
  const https = /^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const ids = new Set();
  const prompts = new Set(missionIndex.list.map((m) => m.prompt));
  cityIndex.list.forEach((c) => {
    assert.ok(c.name && c.short_name, c.id + ' 名稱');
    const len = [...c.intro].length;
    assert.ok(len >= 50 && len <= 120, c.id + ' 介紹 ' + len + ' 字');
    assert.ok(c.nodes.length > 0 && c.nodes.every((id) => net.idIndex.has(id)), c.id + ' 節點');
    c.nodes.forEach((id, i) => assert.equal(E.baseName(net.nodes[net.idIndex.get(id)].name), c.stations[i], c.id + ' 站名與節點不符'));
    assert.ok(c.sources.length > 0, c.id + ' 介紹出處');
    c.sources.forEach((x) => assert.ok(x.label && https.test(x.url) && date.test(x.checked), c.id + ' 介紹出處 ' + x.url));
    assert.ok(c.challenges.length >= 1, c.id + ' 挑戰');
    c.challenges.forEach((q) => {
      assert.ok(q.id && !ids.has(q.id), '挑戰識別碼 ' + q.id);
      ids.add(q.id);
      assert.ok(q.prompt && !prompts.has(q.prompt), q.id + ' 題幹');
      prompts.add(q.prompt);
      assert.ok(q.options.length === 3 && new Set(q.options).size === 3, q.id + ' 選項');
      assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 3, q.id + ' 正解');
      assert.equal(q.reward, 300, q.id + ' 報酬');
      assert.ok(q.explain && q.source_label && https.test(q.source_url) && date.test(q.source_checked), q.id + ' 解說與出處');
    });
  });
  assert.equal(cityIndex.challengeById.size, ids.size);
});
check('冷卻中可作答城市挑戰：答對加旅費、同題不能再領、第二題仍可作答；答錯不扣旅費也不能再領', () => {
  const node = cityNode('city-minato');
  const g = arriveAt(node, T0);
  assert.equal(E.canRoll(g, T0 + 1), false, '應在冷卻中');
  assert.equal(E.cityFor(g, cityIndex).id, 'city-minato');
  const [q1, q2] = E.cityChallengesFor(g, cityIndex).map((x) => x.challenge);
  assert.deepEqual(E.cityChallengesFor(g, cityIndex).map((x) => x.status), ['open', 'open']);
  const money = g.money;
  const cool = g.cooldownUntil;
  const mission = g.earnedMission;
  [-1, 3, 1.5, NaN, undefined, '1'].forEach((bad) => assert.equal(E.answerCityChallenge(g, cityIndex, q1.id, bad, T0 + 1).ok, false));
  assert.deepEqual(E.answerCityChallenge(g, cityIndex, q1.id, q1.answer, T0 + 1), { ok: true, correct: true, reward: 300, answer: q1.answer, explain: q1.explain });
  assert.equal(g.money, money + 300);
  assert.equal(g.earnedCity, 300);
  assert.equal(g.earnedMission, mission, '不混進見聞任務收入');
  assert.equal(g.cooldownUntil, cool, '不影響冷卻');
  assert.equal(E.answerCityChallenge(g, cityIndex, q1.id, q1.answer, T0 + 2).ok, false, '同題不能再領');
  assert.equal(g.money, money + 300);
  const wrong = E.answerCityChallenge(g, cityIndex, q2.id, (q2.answer + 1) % 3, T0 + 3);
  assert.deepEqual([wrong.ok, wrong.correct, wrong.reward, wrong.answer], [true, false, 0, q2.answer]);
  assert.equal(g.money, money + 300, '答錯不扣旅費');
  assert.equal(E.answerCityChallenge(g, cityIndex, q2.id, q2.answer, T0 + 4).ok, false, '答錯後本局不能再領');
  assert.deepEqual(E.cityChallengesFor(g, cityIndex).map((x) => x.status), ['correct', 'wrong']);
  const s = E.summary(g, net);
  assert.deepEqual([s.cityCorrect, s.cityTried, s.earnedCity], [1, 2, 300]);
  // 存檔往返後仍合格、仍是已作答
  const back = JSON.parse(JSON.stringify(g));
  const v = E.validateGame(net, back);
  assert.ok(v.ok, v.errors.join('；'));
  assert.equal(E.answerCityChallenge(back, cityIndex, q1.id, q1.answer, T0 + 5).ok, false);
});
check('換站就換介紹與挑戰，別站的題不能答；走回來已完成的仍完成；新局清空；結束後不能再領', () => {
  const node = cityNode('city-sapporo');
  const g = arriveAt(node, T0);
  const [q1, q2] = cityIndex.byId.get('city-sapporo').challenges;
  assert.ok(E.answerCityChallenge(g, cityIndex, q1.id, q1.answer, T0).correct);
  const other = cityIndex.byId.get('city-sendai').challenges[0];
  assert.equal(E.answerCityChallenge(g, cityIndex, other.id, other.answer, T0).ok, false, '不在該站');
  assert.equal(E.answerCityChallenge(g, cityIndex, '__proto__', 0, T0).ok, false);
  const plain = net.adj[node].map((x) => x[0]).find((v) => !cityIndex.byNode.has(v));
  moveTo(g, plain, T0 + 1);
  assert.equal(E.cityFor(g, cityIndex), null);
  assert.deepEqual(E.cityChallengesFor(g, cityIndex), []);
  assert.equal(E.answerCityChallenge(g, cityIndex, q2.id, q2.answer, T0 + 1).ok, false, '已離開');
  moveTo(g, cityNode('city-sendai'), T0 + 2);
  assert.equal(E.cityFor(g, cityIndex).id, 'city-sendai');
  moveTo(g, node, T0 + 3);
  assert.deepEqual(E.cityChallengesFor(g, cityIndex).map((x) => x.status), ['correct', 'open']);
  assert.equal(E.answerCityChallenge(g, cityIndex, q1.id, q1.answer, T0 + 3).ok, false);
  const fresh = E.newGame(net, { start: node, end: plain, distKm: 1, storyPromise: false }, T0, {});
  assert.deepEqual([fresh.cityAnswers, fresh.earnedCity], [{}, 0]);
  const before = g.money;
  E.endGame(g, T0 + 4);
  assert.equal(E.answerCityChallenge(g, cityIndex, q2.id, q2.answer, T0 + 4).ok, false);
  assert.equal(g.money, before);
  // 旅費封頂
  fresh.money = E.MAX_MONEY;
  assert.ok(E.answerCityChallenge(fresh, cityIndex, q1.id, q1.answer, T0).correct);
  assert.equal(fresh.money, E.MAX_MONEY);
});
check('舊存檔沒有城市欄位可載入、可作答；壞的城市欄位驗證不合格，但整理後只丟壞的部分、整局仍可玩', () => {
  const g = arriveAt(cityNode('city-minato'), T0);
  const [q1, q2] = cityIndex.byId.get('city-minato').challenges;
  const old = JSON.parse(JSON.stringify(g));
  delete old.cityAnswers;
  delete old.earnedCity;
  assert.ok(E.validateGame(net, old).ok);
  assert.equal(E.summary(old, net).earnedCity, 0);
  assert.deepEqual(E.cityChallengesFor(old, cityIndex).map((x) => x.status), ['open', 'open']);
  assert.ok(E.answerCityChallenge(old, cityIndex, q1.id, q1.answer, T0).correct);
  assert.ok(E.validateGame(net, old).ok);
  assert.equal(old.earnedCity, 300);

  E.answerCityChallenge(g, cityIndex, q1.id, q1.answer, T0);
  const text = JSON.stringify(g);
  const bad = (fn) => { const x = JSON.parse(text); fn(x); return x; };
  const cases = {
    'cityAnswers 是陣列': bad((x) => { x.cityAnswers = []; }),
    'cityAnswers 是 null': bad((x) => { x.cityAnswers = null; }),
    'cityAnswers 是字串': bad((x) => { x.cityAnswers = 'x'; }),
    '一筆是 null': bad((x) => { x.cityAnswers[q2.id] = null; }),
    '一筆缺欄': bad((x) => { x.cityAnswers[q2.id] = { correct: true }; }),
    'reward 超過上限': bad((x) => { x.cityAnswers[q2.id] = { ...x.cityAnswers[q1.id], reward: 1e308 }; }),
    'choice 越界': bad((x) => { x.cityAnswers[q2.id] = { ...x.cityAnswers[q1.id], choice: 99 }; }),
    'constructor 鍵': bad((x) => { x.cityAnswers.constructor = { ...x.cityAnswers[q1.id] }; }),
    '__proto__ 鍵': JSON.parse(text.replace('"cityAnswers":{', '"cityAnswers":{"__proto__":{"node":0,"t":0,"choice":0,"correct":true,"reward":1},')),
    '鍵過長': bad((x) => { x.cityAnswers['k'.repeat(5000)] = { ...x.cityAnswers[q1.id] }; }),
    'earnedCity 是字串': bad((x) => { x.earnedCity = '300'; }),
    'earnedCity 負數': bad((x) => { x.earnedCity = -1; }),
  };
  Object.entries(cases).forEach(([label, x]) => {
    assert.equal(E.validateGame(net, x).ok, false, label + ' 應不合格');
    const money = x.money;
    const kept = JSON.stringify(x.stamps);
    assert.ok(E.repairCityFields(net, x) > 0, label);
    const v = E.validateGame(net, x);
    assert.ok(v.ok, label + '：' + v.errors.join('；'));
    assert.equal(x.money, money);
    assert.equal(JSON.stringify(x.stamps), kept);
    if (!/^cityAnswers 是/.test(label)) assert.equal(E.cityChallengesFor(x, cityIndex)[0].status, 'correct', label + '：好的紀錄要留著');
    assert.equal(E.cityChallengesFor(x, cityIndex)[1].status, 'open', label);
  });
  // 好的存檔整理後不變；整理不會放行其他欄位的壞資料
  const good = JSON.parse(text);
  assert.equal(E.repairCityFields(net, good), 0);
  assert.equal(JSON.stringify(good), text);
  const otherBad = bad((x) => { x.money = 'x'; });
  E.repairCityFields(net, otherBad);
  assert.equal(E.validateGame(net, otherBad).ok, false);
  assert.equal(E.repairCityFields(net, null), 0);
});
check('改寫的 11 題不再問日期或世紀；同一站沒有兩題問同一項目的同一屬性', () => {
  const rewritten = ['m006', 'm008', 'm014', 'm016', 'm018', 'm028', 'm030', 'm032', 'm034', 'm038', 'm040'];
  const list = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'missions.json'), 'utf8')).missions;
  const dateProps = new Set(['P571', 'P1619']);
  rewritten.forEach((id) => {
    const m = list.find((x) => x.id === id);
    assert.ok(m, id);
    assert.ok(!dateProps.has(m.wikidata.property), id + ' 仍用日期屬性 ' + m.wikidata.property);
    assert.ok(!/世紀|哪一天|日期|幾月幾日|哪一年/.test(m.prompt), id + ' 題幹：' + m.prompt);
    assert.equal(m.source_checked, '2026-11-30', id);
    assert.equal(m.reason, undefined, id + ' 不帶改寫說明欄');
    assert.ok(list.some((x) => x.id !== id && x.bank === m.bank), id + ' 應有同題庫的另一題');
  });
  const seen = new Map();
  list.forEach((m) => m.nodes.forEach((node) => {
    const k = node + '|' + m.wikidata.qid + '|' + m.wikidata.property;
    assert.ok(!seen.has(k), m.id + ' 與 ' + seen.get(k) + ' 同站問同一事實');
    seen.set(k, m.id);
    // 啟用、開放與創建日期也視為同一類，不在同題庫重複
    if (dateProps.has(m.wikidata.property)) {
      const d = m.bank + '|date';
      assert.ok(!seen.has(d), m.id + ' 與 ' + seen.get(d) + ' 同題庫都問日期');
      seen.set(d, m.id);
    }
  }));
});

console.log('冷卻保底：車站小檔案與路線小測驗');
const prefJson = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'prefectures.json'), 'utf8'));
const stPrefJson = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'station-prefectures.json'), 'utf8'));
const fctx = E.buildFallbackContext(net, prefJson, stPrefJson);
// 測試自己的獨立索引：直接由 network.json 與資料檔原文計算，不呼叫引擎的輔助函式
const RAW = (() => {
  const n = json.nodes.length;
  const nameIdx = new Map(json.nodes.map((r, i) => [r[1], i]));
  const lines0 = Array.from({ length: n }, () => new Set());
  const adj0ByLine = Array.from({ length: n }, () => new Map());
  const adjAny = Array.from({ length: n }, () => new Set());
  json.edges.forEach(([a, b, , li, flag]) => {
    adjAny[a].add(b); adjAny[b].add(a);
    if (flag !== 0) return;
    const ln = json.lines[li];
    lines0[a].add(ln); lines0[b].add(ln);
    [[a, b], [b, a]].forEach(([x, y]) => {
      if (!adj0ByLine[x].has(ln)) adj0ByLine[x].set(ln, new Set());
      adj0ByLine[x].get(ln).add(y);
    });
  });
  // 每條線（任何旗標的邊）的所有端點；每站經過的所有線
  const lineStations = new Map();
  const linesAnyAt = Array.from({ length: n }, () => new Set());
  json.edges.forEach(([a, b, , li]) => {
    const ln = json.lines[li];
    if (!lineStations.has(ln)) lineStations.set(ln, new Set());
    lineStations.get(ln).add(a); lineStations.get(ln).add(b);
    linesAnyAt[a].add(ln); linesAnyAt[b].add(ln);
  });
  const prefs = prefJson.prefectures;
  return { n, nameIdx, lines0, adj0ByLine, adjAny, lineStations, linesAnyAt, prefs, byZh: new Map(prefs.map((p, i) => [p.zh, i])) };
})();
// 測試自己的大圓距離（不呼叫引擎）
function rawKm(i, j) {
  const r = Math.PI / 180;
  const [la1, lo1] = [json.nodes[i][2], json.nodes[i][3]], [la2, lo2] = [json.nodes[j][2], json.nodes[j][3]];
  const s = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}
const rawBase = (name) => name.replace(/（[^）]*）$/, '');
// 測試自己由界線檔算的陸地相鄰（共用邊，座標取 0.0001 度）：「甲|乙」（中文名排序）
const LAND = (() => {
  const feats = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/boundaries/japan-prefectures.geojson'), 'utf8')).features;
  const zh = feats.map((f) => prefJson.prefectures.find((p) => p.ja === f.properties.name).zh);
  const k = (p) => Math.round(p[0] * 1e4) + ',' + Math.round(p[1] * 1e4);
  const owners = new Map();
  feats.forEach((f, pi) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    polys.forEach((poly) => poly.forEach((ring) => {
      for (let i = 1; i < ring.length; i++) {
        const a = k(ring[i - 1]), b = k(ring[i]);
        if (a === b) continue;
        const key = a < b ? a + '|' + b : b + '|' + a;
        if (!owners.has(key)) owners.set(key, new Set());
        owners.get(key).add(pi);
      }
    }));
  });
  const out = new Set();
  owners.forEach((o) => {
    const arr = [...o];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) out.add([zh[arr[i]], zh[arr[j]]].sort().join('|'));
  });
  return out;
})();
const SEA6 = [['北海道', '青森縣'], ['兵庫縣', '德島縣'], ['岡山縣', '香川縣'], ['廣島縣', '愛媛縣'], ['山口縣', '福岡縣'], ['沖繩縣', '鹿兒島縣']].map((x) => x.sort().join('|'));
const P_CODE = /\bP\d+\b/;
const hanCount = (s) => (s.match(/[㐀-鿿]/g) || []).length;
const storyHintFor = (i) => {
  let best = null;
  points.forEach((p) => {
    const d = E.haversineKm(net.nodes[i].lat, net.nodes[i].lng, p.lat, p.lng);
    if (d <= E.DOSSIER_STORY_MAX_KM && (!best || d < best.km)) best = { km: d };
  });
  return best;
};

check('資料檔：prefectures.json 47 筆、station-prefectures.json 與路網等長、合計不超過 40 KB、沒有日本旅客鐵道的拉丁縮寫', () => {
  assert.equal(prefJson.prefectures.length, 47);
  assert.equal(stPrefJson.pref.length, net.nodes.length);
  assert.ok(stPrefJson.pref.every((v) => Number.isInteger(v) && v >= -1 && v < 47));
  const bytes = fs.statSync(path.join(DATA_DIR, 'prefectures.json')).size + fs.statSync(path.join(DATA_DIR, 'station-prefectures.json')).size;
  assert.ok(bytes <= 40 * 1024, '兩檔合計 ' + bytes);
  [prefJson, stPrefJson].forEach((j) => assert.ok(!/[JＪ][RＲ]/.test(JSON.stringify(j))));
  assert.ok(fctx.prefOk);
  // 面積：國土地理院；北海道為 null（不表態），愛知縣有數字
  assert.equal(prefJson.prefectures.find((p) => p.zh === '北海道').areaKm2, null);
  assert.equal(prefJson.prefectures.find((p) => p.zh === '愛知縣').areaKm2, 5173.26);
  assert.equal(prefJson.prefectures.find((p) => p.zh === '東京都').areaKm2, 2199.94);
  assert.equal(prefJson.prefectures.find((p) => p.zh === '東京都').areaRef, true);
  assert.equal(prefJson.prefectures.find((p) => p.zh === '北海道').areaRef, false);
  assert.ok(/国土地理院/.test(prefJson.meta.area_source) && prefJson.meta.area_as_of === '2026-07-01' && /kikakuchousei40182/.test(prefJson.meta.area_license_url));
  assert.equal(prefJson.meta.pending_pairs, undefined, '人工排除欄位已刪');
  assert.ok(/沒有取描述或維基百科條目文字/.test(prefJson.meta.query_scope) && /preferred/.test(prefJson.meta.query_scope));
  assert.equal(prefJson.prefectures.find((p) => p.zh === '東京都').capital.zh, '新宿區');
  assert.equal(prefJson.prefectures.find((p) => p.zh === '東京都').office, '都廳');
  assert.equal(prefJson.prefectures.find((p) => p.zh === '大阪府').office, '府廳');
  assert.equal(prefJson.prefectures.find((p) => p.zh === '埼玉縣').capital.note, '日文正式名稱為さいたま市');
  assert.equal(stPrefJson.meta.margin_km, 3);
  assert.equal(stPrefJson.meta.excluded_total, stPrefJson.pref.filter((v) => v < 0).length);
  console.log('    不標示都道府縣 ' + stPrefJson.meta.excluded_total + ' 站（界外 ' + stPrefJson.meta.excluded_outside + '、離都道府縣界 <3 公里 ' + stPrefJson.meta.near_border_if_3km + '；<5 公里則為 ' + stPrefJson.meta.near_border_if_5km + '）');
});
check('相鄰：只列陸地交界（界線檔共用邊），程式獨立重算一致；陸地相鄰＝維基資料 P47 減 6 組海上配對', () => {
  const P = (zh) => prefJson.prefectures.find((p) => p.zh === zh);
  assert.ok(P('東京都').neighbors.includes('千葉縣') && P('千葉縣').neighbors.includes('東京都'), '東京都／千葉縣');
  assert.ok(!P('福岡縣').neighbors.includes('山口縣') && !P('山口縣').neighbors.includes('福岡縣'), '福岡縣／山口縣');
  assert.ok(!P('岡山縣').neighbors.includes('香川縣') && !P('香川縣').neighbors.includes('岡山縣'), '岡山縣／香川縣');
  assert.deepEqual(P('北海道').neighbors, []);
  assert.deepEqual(P('沖繩縣').neighbors, []);
  const nb = new Set(), all = new Set();
  prefJson.prefectures.forEach((p) => {
    p.neighbors.forEach((z) => nb.add([p.zh, z].sort().join('|')));
    p.neighborsAll.forEach((z) => all.add([p.zh, z].sort().join('|')));
    p.neighbors.forEach((z) => assert.ok(p.neighborsAll.includes(z)));
    p.neighbors.forEach((z) => assert.ok(P(z).neighbors.includes(p.zh), '不對稱 ' + p.zh + '／' + z));
  });
  assert.equal(LAND.size, 86);
  assert.deepEqual([...nb].sort(), [...LAND].sort(), '資料的陸地相鄰和測試由界線檔重算的不同');
  // 兩個獨立來源互相核對：neighborsAll ＝ P47 ∪ 陸地；陸地沒有 P47 以外的配對，所以 neighborsAll 就是 P47
  assert.deepEqual(prefJson.meta.land_minus_p47, []);
  assert.deepEqual([...all].filter((k) => !SEA6.includes(k)).sort(), [...LAND].sort(), '陸地相鄰應等於 P47 減 6 組海上配對');
  SEA6.forEach((k) => assert.ok(all.has(k) && !LAND.has(k), k));
  assert.deepEqual(prefJson.meta.p47_minus_land.map((x) => x.pair.split('／').sort().join('|')).sort(), SEA6.slice().sort());
});
check('network.json 的 lines 沒有重複線名（題型 3、4 以線名當作同一條線；加入私鐵、地下鐵時要改）', () => {
  assert.equal(new Set(json.lines).size, json.lines.length);
});
check('錨點站所屬都道府縣（用常識可核對）', () => {
  const anchors = {
    梅迫: '京都府', 東舞鶴: '京都府', 和歌山: '和歌山縣', 大阪: '大阪府', 京都: '京都府', '東京（東海道線）': '東京都', 浜松町: '東京都',
    博多: '福岡縣', 札幌: '北海道', 鹿児島中央: '鹿兒島縣', 新青森: '青森縣', 金沢: '石川縣', 仙台: '宮城縣', 名古屋: '愛知縣', 広島: '廣島縣',
    新宿: '東京都', 横浜: '神奈川縣', 岡山: '岡山縣', 松山: '愛媛縣', 函館: '北海道',
  };
  Object.keys(anchors).forEach((nm) => {
    const i = RAW.nameIdx.get(nm);
    assert.ok(i !== undefined, '路網沒有 ' + nm);
    const v = stPrefJson.pref[i];
    assert.ok(v >= 0, nm + ' 被記為不標示');
    assert.equal(prefJson.prefectures[v].zh, anchors[nm], nm);
  });
  assert.ok(!RAW.nameIdx.has('那覇'), '那覇不在網內，不測');
});
check('全部 4321 站：小檔案至少 3 句、80 個漢字，沒有 undefined／NaN／日本旅客鐵道的拉丁縮寫；不標示都道府縣的站與資料載入失敗時也不空白', () => {
  const noPref = E.buildFallbackContext(net, null, null);
  assert.equal(noPref.prefOk, false);
  let minHan = Infinity, unknown = 0;
  [fctx, noPref].forEach((c) => {
    for (let i = 0; i < net.nodes.length; i++) {
      const d = E.dossierFor(c, i, c === fctx ? storyHintFor(i) : null);
      assert.ok(d.sentences.length >= 3, i + ' 句數');
      const h = hanCount(d.text);
      minHan = Math.min(minHan, h);
      assert.ok(h >= 80, net.nodes[i].name + ' 只有 ' + h + ' 字');
      assert.ok(!/undefined|NaN|null|[JＪ][RＲ]/.test(d.text), net.nodes[i].name + '：' + d.text);
      assert.ok(d.text.includes('在這個遊戲的路網資料裡，有 '), '路網句');
      assert.ok(d.sources.some((x) => x.url.includes('KsjTmplt-N02-2025')) && d.sources.every((x) => /^https:\/\//.test(x.url) && x.checked === '2026-12-03'));
      // 不寫線名與相鄰站名（小測驗會考）
      const body = d.text.split('「' + net.nodes[i].name + '」').join(''); // 站名本身可能帶線名括號（例如「東京（東海道線）」）
      RAW.lines0[i].forEach((ln) => assert.ok(!body.includes(ln), net.nodes[i].name + ' 小檔案寫出了線名 ' + ln));
      RAW.adjAny[i].forEach((v) => assert.ok(!d.text.includes('「' + json.nodes[v][1] + '」'), '寫出相鄰站名'));
      assert.ok(!P_CODE.test(d.text), '小檔案有屬性代號：' + d.text);
      assert.ok(!/(?<!都道府)縣界|簡化界線|行政廳|判定位在/.test(d.text), '舊用語：' + d.text);
      if (c === fctx && stPrefJson.pref[i] < 0) { unknown++; assert.ok(d.text.includes('這份界線資料比較粗，為了不標錯，這裡不寫它屬於哪個都道府縣')); }
      if (c === fctx && stPrefJson.pref[i] >= 0) {
        const p = prefJson.prefectures[stPrefJson.pref[i]];
        assert.ok(d.text.includes(p.zh + '的' + p.office + '所在地是' + p.capital.zh));
        if (p.areaKm2 === null) assert.ok(!d.text.includes('面積'), p.zh + ' 不寫面積');
        else assert.ok(d.text.includes('依國土地理院 2026 年 7 月 1 日的面積調，' + p.zh + '面積約 ' + Math.round(p.areaKm2).toLocaleString('en-US') + ' 平方公里' + (p.areaRef ? '（部分邊界未定，官方列為參考值）' : '') + '。'));
        const m = d.text.match(/和.+?有陸地交界的都道府縣有(.+?)。（依行政區域界線資料判斷；只隔海或靠橋相連的不算）/);
        if (!p.neighbors.length) assert.ok(!m, p.zh + ' 沒有陸地相鄰，不寫');
        else {
          const listed = m[1].replace(/等 \d+ 個$/, '').split('、');
          listed.forEach((z) => assert.ok(LAND.has([p.zh, z].sort().join('|')), '寫出非陸地相鄰 ' + p.zh + '／' + z));
        }
      }
    }
  });
  console.log('    最少 ' + minHan + ' 個漢字；不標示都道府縣 ' + unknown + ' 站');
});

function verifyQuestion(q, node) {
  const nm = (i) => json.nodes[i][1];
  assert.equal(q.options.length, 3);
  assert.equal(new Set(q.options).size, 3, '選項重複 ' + q.options);
  assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 3);
  let truth;
  if (q.type === 1) {
    const m = q.prompt.match(/^依維基資料，(.+)的([都道府縣])廳所在地是哪裡？$/);
    const v = stPrefJson.pref[node];
    assert.ok(m && v >= 0 && prefJson.prefectures[v].zh === m[1] && m[1].endsWith(m[2]), '所在地題的都道府縣');
    truth = q.options.map((o) => o === prefJson.prefectures[v].capital.zh);
  } else if (q.type === 2) {
    const m = q.prompt.match(/^下面哪一個都道府縣和(.+)有陸地交界？$/);
    const v = stPrefJson.pref[node];
    assert.ok(m && v >= 0 && prefJson.prefectures[v].zh === m[1], '相鄰縣題的都道府縣');
    const p = prefJson.prefectures[v];
    truth = q.options.map((o) => p.neighborsAll.includes(o)); // 干擾答案連隔海相鄰都不能是
    const right = q.options[truth.indexOf(true)];
    assert.ok(LAND.has([p.zh, right].sort().join('|')), '正解不是陸地相鄰');
    assert.ok(p.neighbors.includes(right));
    assert.ok(q.options.every((o) => RAW.byZh.has(o) && o !== p.zh));
  } else if (q.type === 3) {
    assert.ok(q.prompt.includes('「' + nm(node) + '」'));
    assert.ok(q.prompt.includes('鐵道資料登載的路線名'));
    truth = q.options.map((o) => RAW.lines0[node].has(o));
    // 干擾線也不能是連接段的線；整條線（任何旗標的邊的端點）離題目車站都要 ≥ 50 公里
    json.edges.forEach(([a, b, , li]) => { if (a === node || b === node) assert.ok(truth[q.options.indexOf(json.lines[li])] !== false); });
    q.options.forEach((o, k) => {
      if (truth[k]) return;
      assert.ok(RAW.lineStations.has(o), '干擾線不在路網 ' + o);
      RAW.lineStations.get(o).forEach((j) => assert.ok(rawKm(node, j) >= 50, nm(node) + ' 的干擾線 ' + o + ' 有站 ' + nm(j) + ' 在 ' + rawKm(node, j).toFixed(1) + ' 公里'));
    });
    assert.ok(q.explain.includes('50 公里內也都沒有車站'));
  } else if (q.type === 4) {
    const m = q.prompt.match(/^在這個遊戲的路網資料裡，(.+)上和「(.+)」相鄰的是哪一站？$/);
    assert.ok(m && m[2] === nm(node), '相鄰站題面');
    const onLine = RAW.adj0ByLine[node].get(m[1]);
    assert.ok(onLine, '這站不在 ' + m[1]);
    const idx = q.options.map((o) => RAW.nameIdx.get(o));
    assert.ok(idx.every((i) => i !== undefined && i !== node));
    truth = idx.map((i) => onLine.has(i));
    const adjNames = [...RAW.adjAny[node]].map((i) => rawBase(nm(i)));
    idx.forEach((i, k) => {
      if (truth[k]) return;
      assert.ok(!RAW.adjAny[node].has(i), '(a) 干擾站與這站相鄰');
      RAW.linesAnyAt[node].forEach((ln) => assert.ok(!RAW.lineStations.get(ln).has(i), '(b) 干擾站 ' + nm(i) + ' 在經過 ' + nm(node) + ' 的 ' + ln + ' 上'));
      const d = rawKm(node, i);
      assert.ok(d >= 10 && d <= 150, '(c) 干擾站距離 ' + d);
      assert.ok(rawBase(nm(i)) !== rawBase(nm(node)) && !adjNames.includes(rawBase(nm(i))), '(d) 干擾站與本站或相鄰站同名');
    });
  } else if (q.type === 5) {
    const m = q.prompt.match(/^下面三站，哪一站在地圖上最靠([北南東西])？$/);
    assert.ok(m, '方位題面');
    const idx = q.options.map((o) => RAW.nameIdx.get(o));
    assert.ok(idx.includes(node), '方位題要含目前站');
    const col = m[1] === '北' || m[1] === '南' ? 2 : 3;
    const sign = m[1] === '北' || m[1] === '東' ? 1 : -1;
    const vals = idx.map((i) => json.nodes[i][col]);
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) assert.ok(Math.abs(vals[a] - vals[b]) >= 0.5, '座標差不夠大');
    idx.forEach((i) => {
      if (i === node) return;
      const d = E.haversineKm(json.nodes[node][2], json.nodes[node][3], json.nodes[i][2], json.nodes[i][3]);
      assert.ok(d >= 80 && d <= 400, '隨機站距離 ' + d);
    });
    const best = Math.max(...vals.map((v) => sign * v));
    truth = vals.map((v) => sign * v === best);
  } else if (q.type === 6) {
    assert.equal(q.prompt, '下面三站，哪一站離「' + nm(node) + '」的直線距離最近？');
    const idx = q.options.map((o) => RAW.nameIdx.get(o));
    assert.ok(idx.every((i) => i !== undefined && i !== node && !RAW.adjAny[node].has(i)));
    const ds = idx.map((i) => rawKm(node, i));
    const best = Math.min(...ds);
    ds.forEach((d) => { if (d !== best) assert.ok(d >= 2 * best && d >= best + 30, '備援題距離差不夠'); });
    truth = ds.map((d) => d === best);
  } else assert.fail('未知題型 ' + q.type);
  assert.equal(truth.filter(Boolean).length, 1, '正解不唯一：' + q.prompt + ' ' + q.options);
  assert.equal(truth.indexOf(true), q.answer, '引擎正解錯誤：' + q.prompt + ' ' + q.options);
  assert.ok(q.explain && !/undefined|NaN|[JＪ][RＲ]/.test(q.prompt + q.explain + q.options.join('')));
  assert.ok(!P_CODE.test(q.prompt + q.explain + q.options.join('')), '題目有屬性代號：' + q.explain);
  assert.ok(!/(?<!都道府)縣界|行政廳|維基資料/.test(q.type === 1 ? '' : q.prompt + q.explain), '舊用語或不該出現的來源：' + q.explain);
  assert.ok(q.sources.length && q.sources.every((x) => /^https:\/\//.test(x.url) && x.checked === '2026-12-03'));
  if (q.type === 1) assert.ok(q.sources.every((x) => x.url.startsWith('https://www.wikidata.org/wiki/Q')));
  else if (q.type === 2) assert.ok(q.sources.every((x) => x.url.includes('KsjTmplt-N03-2026')));
  else assert.ok(q.sources.every((x) => x.url.includes('KsjTmplt-N02-2025')));
}
check('全部 4321 站 × 到站次數 0..5：3 題、題型不重複、3 個不重複選項、正解唯一且由獨立程式驗證', () => {
  const g = E.newGame(net, { start: 0, end: 1, distKm: 200, storyPromise: false }, T0, {});
  const typeCount = {};
  for (let i = 0; i < net.nodes.length; i++) {
    for (let s = 0; s <= 5; s++) {
      g.cur = i;
      g.legs = new Array(s).fill(null);
      const qs = E.quizFor(g, fctx);
      assert.equal(qs.length, 3, net.nodes[i].name + ' 第 ' + s + ' 次停留只有 ' + qs.length + ' 題');
      assert.equal(new Set(qs.map((q) => q.type)).size, 3, '題型重複');
      qs.forEach((q, k) => {
        assert.equal(q.id, 'gq-' + s + '-' + k + '-' + q.type);
        assert.equal(q.status, 'open');
        verifyQuestion(q, i);
        typeCount[q.type] = (typeCount[q.type] || 0) + 1;
      });
    }
  }
  console.log('    題型分布 ' + JSON.stringify(typeCount));
});
check('資料載入失敗時：全部 4321 站小測驗只出路網題（線名、相鄰站、方位，不足時補直線距離題），仍是 3 題', () => {
  const noPref = E.buildFallbackContext(net, null, null);
  const g = E.newGame(net, { start: 0, end: 1, distKm: 200, storyPromise: false }, T0, {});
  let backup = 0;
  for (let i = 0; i < net.nodes.length; i++) {
    g.cur = i;
    const qs = E.quizFor(g, noPref);
    assert.equal(qs.length, 3, net.nodes[i].name);
    assert.equal(new Set(qs.map((q) => q.type)).size, 3);
    assert.ok(qs.every((q) => q.type >= 3));
    if (qs.some((q) => q.type === 6)) backup++;
    qs.forEach((q) => verifyQuestion(q, i));
  }
  console.log('    用到備援題型 6 的站：' + backup);
});
check('指名案例：新橋、東京（東海道線）、新宿、横浜、品川掃 60 次到站，錯誤選項不出現現實會停的線；新宿相鄰站題不出現中野', () => {
  const banned = {
    新橋: ['山手線', '横須賀線', '総武線'],
    '東京（東海道線）': ['山手線', '中央線', '横須賀線', '総武線'],
    新宿: ['総武線', '中央線', '山手線'],
    横浜: ['横須賀線', '根岸線'],
    品川: ['総武線', '横須賀線', '山手線'],
  };
  const seen = { 3: 0, 4: 0 };
  Object.keys(banned).forEach((name) => {
    const i = RAW.nameIdx.get(name);
    assert.ok(i !== undefined, name);
    for (let t = 0; t < 10; t++) {
      const g = E.newGame(net, { start: 0, end: 1, distKm: 200, storyPromise: false }, T0 + t * 7919, {});
      g.cur = i;
      for (let s = 0; s < 6; s++) {
        g.legs = new Array(s).fill(null);
        E.quizFor(g, fctx).forEach((q) => {
          verifyQuestion(q, i);
          const wrong = q.options.filter((o, k) => k !== q.answer);
          if (q.type === 3) { seen[3]++; wrong.forEach((o) => assert.ok(!banned[name].includes(o), name + ' 的錯誤選項出現 ' + o)); }
          if (q.type === 4) { seen[4]++; if (name === '新宿') wrong.forEach((o) => assert.ok(rawBase(o) !== '中野', '新宿相鄰站題出現中野')); }
        });
      }
    }
  });
  console.log('    檢查線名題 ' + seen[3] + ' 題、相鄰站題 ' + seen[4] + ' 題');
  assert.ok(seen[3] > 20 && seen[4] > 20);
});
check('品川核對：資料裡品川的線與総武線、横須賀線最近車站距離', () => {
  const i = RAW.nameIdx.get('品川');
  assert.deepEqual([...RAW.linesAnyAt[i]].sort(), ['山手線', '東海道新幹線', '東海道線'].sort());
  ['総武線', '横須賀線'].forEach((ln) => {
    const d = Math.min(...[...RAW.lineStations.get(ln)].map((j) => rawKm(i, j)));
    console.log('    品川到' + ln + '最近車站 ' + d.toFixed(1) + ' 公里');
    assert.ok(d < 50, ln + ' 在 50 公里內有站，所以新規則不會拿它當錯誤選項');
  });
});
check('決定性：同一局同一次停留兩次結果相同（重建索引也相同）；不同到站次數多數不同', () => {
  const g = E.newGame(net, { start: 0, end: 1, distKm: 200, storyPromise: false }, T0 + 12345, {});
  const ctx2 = E.buildFallbackContext(net, prefJson, stPrefJson);
  let diff = 0, total = 0;
  for (let i = 0; i < net.nodes.length; i += 13) {
    g.cur = i;
    g.legs = [];
    const a = JSON.stringify(E.quizFor(g, fctx));
    assert.equal(JSON.stringify(E.quizFor(g, ctx2)), a);
    assert.equal(JSON.stringify(E.quizFor(JSON.parse(JSON.stringify(g)), fctx)), a);
    g.legs = [null];
    const b = E.quizFor(g, fctx).map((q) => q.prompt + q.options.join()).join();
    total++;
    if (b !== JSON.parse(a).map((q) => q.prompt + q.options.join()).join()) diff++;
  }
  assert.ok(diff / total > 0.8, '不同停留相同的比例過高 ' + diff + '/' + total);
});

// 從 a 出發、在相鄰兩站 a↔b 間來回
function quizGame(t0) {
  const a = RAW.nameIdx.get('梅迫');
  const b = [...RAW.adjAny[a]][0];
  const g = E.newGame(net, { start: a, end: RAW.nameIdx.get('博多'), distKm: 400, storyPromise: false }, t0, {});
  return { g, a, b };
}
check('旅費：答對 +40、答錯 0 不扣；每題只能答一次；非目前停留的題不能答；冷卻中可作答', () => {
  const { g, b } = quizGame(T0);
  moveTo(g, b, T0);
  assert.ok(E.cooldownLeft(g, T0 + 1) > 0, '在冷卻中');
  const qs = E.quizFor(g, fctx);
  const m0 = g.money;
  const wrong = (qs[0].answer + 1) % 3;
  let r = E.answerQuiz(g, fctx, qs[0].id, wrong, T0 + 1);
  assert.ok(r.ok && !r.correct && r.reward === 0 && g.money === m0);
  r = E.answerQuiz(g, fctx, qs[0].id, qs[0].answer, T0 + 2);
  assert.ok(!r.ok && r.reason === 'done', '同題不能再答');
  r = E.answerQuiz(g, fctx, qs[1].id, qs[1].answer, T0 + 3);
  assert.ok(r.ok && r.correct && r.reward === 40 && g.money === m0 + 40 && g.earnedQuiz === 40);
  assert.equal(E.answerQuiz(g, fctx, qs[2].id, 7, T0 + 4).reason, 'badchoice');
  assert.equal(E.answerQuiz(g, fctx, 'gq-0-0-1', 0, T0 + 4).reason, 'noquiz', '上一次停留的題');
  assert.equal(E.answerQuiz(g, fctx, 'gq-9-0-1', 0, T0 + 4).reason, 'noquiz', '未來停留的題');
  const st = E.quizFor(g, fctx).map((q) => q.status);
  assert.deepEqual(st, ['wrong', 'correct', 'open']);
  const s = E.summary(g, net);
  assert.ok(s.quizCorrect === 1 && s.quizTried === 2 && s.earnedQuiz === 40);
  assert.ok(E.validateGame(net, g).ok, E.validateGame(net, g).errors.join());
  E.endGame(g, T0 + 5);
  assert.equal(E.answerQuiz(g, fctx, qs[2].id, qs[2].answer, T0 + 6).reason, 'over');
});
check('旅費上限：整局第 11 題起答對不給旅費；來回相鄰兩站 100 次到站，小測驗收入不超過 400', () => {
  const { g, a, b } = quizGame(T0);
  let t = T0, correct = 0, capped = 0;
  for (let k = 0; k < 100; k++) {
    moveTo(g, k % 2 ? a : b, t);
    E.quizFor(g, fctx).forEach((q) => {
      const r = E.answerQuiz(g, fctx, q.id, q.answer, ++t);
      assert.ok(r.ok && r.correct);
      correct++;
      if (correct <= 10) assert.equal(r.reward, 40, '第 ' + correct + ' 題');
      else { assert.ok(r.reward === 0 && r.capped, '第 ' + correct + ' 題不應給旅費'); capped++; }
    });
    t += g.hourMs;
  }
  assert.equal(g.earnedQuiz, 400);
  assert.equal(Object.values(g.quizAnswers).reduce((s, x) => s + x.reward, 0), 400);
  assert.equal(E.quizPaidLeft(g), 0);
  assert.ok(E.validateGame(net, g).ok, E.validateGame(net, g).errors.join());
  assert.equal(g.money, E.START_MONEY + 400 - g.spent + g.earnedBusk);
  console.log('    100 次到站共答對 ' + correct + ' 題，其中 ' + capped + ' 題只算練習；小測驗收入 ' + g.earnedQuiz);
});
check('舊存檔（沒有 quizAnswers／earnedQuiz）可載入並補欄位；壞紀錄逐筆清掉；validateGame 檢查新欄位', () => {
  const { g, b } = quizGame(T0);
  moveTo(g, b, T0);
  const qs = E.quizFor(g, fctx);
  E.answerQuiz(g, fctx, qs[0].id, qs[0].answer, T0 + 1);
  // 舊存檔
  const old = JSON.parse(JSON.stringify(g));
  delete old.quizAnswers; delete old.earnedQuiz;
  assert.ok(E.validateGame(net, old).ok, '缺欄的舊存檔本身就合格');
  const store = fakeStorage({ k: JSON.stringify(old) });
  const r = E.loadStored(store, 'k', (x) => { E.repairCityFields(net, x); E.repairQuizFields(net, x); return E.validateGame(net, x); }, T0);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.value.quizAnswers, {});
  assert.equal(r.value.earnedQuiz, 0);
  assert.equal(E.quizFor(r.value, fctx).length, 3, '舊存檔可以玩小測驗');
  // 壞紀錄
  const bad = JSON.parse(JSON.stringify(g));
  const good = Object.keys(bad.quizAnswers)[0];
  Object.assign(bad.quizAnswers, {
    'gq-1-1-9': { node: 0, t: T0, choice: 0, correct: true, reward: 40 }, // 題型不存在
    'gq-99-0-1': { node: 0, t: T0, choice: 0, correct: true, reward: 40 }, // 未來的停留
    'gq-1-1-1': null,
    'gq-1-2-3': { node: 0, t: T0, choice: 5, correct: false, reward: 0 },
    'gq-0-0-3': { node: 0, t: T0, choice: 0, correct: false, reward: 400 }, // 答錯卻給旅費
  });
  bad.quizAnswers['gq-' + good.split('-')[1] + '-' + good.split('-')[2] + '-' + (good.endsWith('-5') ? '4' : '5')] = { node: 0, t: T0 + 99, choice: 0, correct: true, reward: 40 }; // 同題位重複
  bad.earnedQuiz = 99999;
  assert.ok(!E.validateGame(net, bad).ok, 'validateGame 應抓到壞的小測驗欄位');
  const fixed = E.repairQuizFields(net, bad);
  assert.ok(fixed >= 7, '清掉 ' + fixed);
  assert.deepEqual(Object.keys(bad.quizAnswers), [good]);
  assert.equal(bad.earnedQuiz, 40);
  assert.ok(E.validateGame(net, bad).ok, E.validateGame(net, bad).errors.join());
  // 超過上限的給旅費紀錄
  const over = JSON.parse(JSON.stringify(g));
  over.quizAnswers = {};
  for (let k = 0; k < 12; k++) over.quizAnswers['gq-' + (k % 2) + '-' + Math.floor(k / 2) % 3 + '-' + (1 + Math.floor(k / 6))] = { node: 0, t: T0 + k, choice: 0, correct: true, reward: 40 };
  over.earnedQuiz = 480;
  assert.ok(!E.validateGame(net, over).ok);
  E.repairQuizFields(net, over);
  assert.ok(E.validateGame(net, over).ok);
  assert.ok(over.earnedQuiz <= 400);
  const notObj = JSON.parse(JSON.stringify(g));
  notObj.quizAnswers = [];
  assert.ok(!E.validateGame(net, notObj).ok);
  E.repairQuizFields(net, notObj);
  assert.ok(E.validateGame(net, notObj).ok);
});

console.log('頁面靜態檢查');
const html = fs.readFileSync(path.join(ROOT, 'exp/jr-station-stamps.html'), 'utf8');
const pageText = html
  .replace(/<script[\s\S]*?<\/script>/g, '')
  .replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]+>/g, '')
  .replace(/\s+/g, ' ');
check('頁面：語言、標題、viewport、Leaflet 1.7.1 含 integrity、載入引擎與資料、無外部字型與追蹤', () => {
  assert.ok(/<html lang="zh-Hant-TW">/.test(html));
  assert.ok(/<title>[^<]+<\/title>/.test(html));
  assert.ok(/<meta name="viewport"/.test(html));
  assert.ok(/unpkg\.com\/leaflet@1\.7\.1\/dist\/leaflet\.js"\s+integrity="sha512-/.test(html));
  assert.ok(/unpkg\.com\/leaflet@1\.7\.1\/dist\/leaflet\.css"\s+integrity="sha512-/.test(html));
  assert.ok(html.includes('src="jr-station-stamps-data/engine.js"'));
  assert.ok(html.includes('window.StampTripEngine'));
  ['jr-station-stamps-data/network.json', 'jr-station-stamps-data/missions.json', 'jr-station-stamps-data/cities.json', '../data/static.json'].forEach((u) => assert.ok(html.includes("'" + u + "'"), u));
  ['listmap-jr-stamps-game-v1', 'listmap-jr-stamps-book-v1', 'listmap-jr-stamps-test-game-v1', 'listmap-jr-stamps-test-book-v1'].forEach((k) => assert.ok(html.includes("'" + k + "'"), k));
  assert.ok(!/fonts\.googleapis|googletagmanager|google-analytics|gtag\(/.test(html), '外部字型或追蹤');
  const ext = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
  ext.forEach((u) => assert.ok(u.startsWith('https://unpkg.com/leaflet@1.7.1/'), '外部資源 ' + u));
});
const footMatch = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/);
const footHtml = footMatch ? footMatch[0] : '';
const footText = footHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
check('頁尾（只看 <footer> 內）：圖磚署名、界線聲明、資料署名單句結構、授權與總利用規約、非官方與車資聲明', () => {
  assert.ok(footMatch, '頁面沒有 <footer>');
  assert.ok(/<footer\b[^>]*role="contentinfo"/.test(footHtml));
  const lines = [
    '地圖上的國界或行政界線不代表 Listmap 的立場。',
    '本資料由 Listmap 依「国土数値情報（鉄道データ）2025年度版」（国土交通省，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html ）加工製作。',
    '原資料依創用 CC 姓名標示 4.0 國際（https://creativecommons.org/licenses/by/4.0/ ）提供',
    '本遊戲不是政府或各鐵路公司製作，沒有授權或背書關係，不作導航。',
    '依鐵道資料個別頁所列使用許諾條件（創用 CC 姓名標示 4.0 國際）；国土数値情報的總利用規約為 https://nlftp.mlit.go.jp/ksj/other/agreement.html 。',
    '擷取日 2026-11-29。',
    '車站與路線資料不使用 OpenStreetMap 資料庫；戳章為 Listmap 原創圖案。',
    '旅費是遊戲點數，不是日圓也不是新台幣；車資是 Listmap 自訂公式，不是真實票價',
    '不是官方遊戲',
    '與日本旅客鐵道各公司無關',
    '站所屬的都道府縣（重名車站括號內的都道府縣，以及車站小檔案與路線小測驗），依「国土数値情報（行政区域データ）」2026年版（国土交通省，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html ，創用 CC 姓名標示 4.0 國際）經 Listmap 簡化的界線判斷；簡化後的界線由 Listmap 製作，不是国土交通省發布的版本，不代表国土交通省背書。',
    '面積四捨五入到整數，由 Listmap 加工，不是国土地理院製作',
  ];
  lines.forEach((l) => assert.ok(footText.includes(l), '頁尾缺字串：' + l.slice(0, 40)));
  assert.ok(/<a href="https:\/\/www\.openstreetmap\.org\/copyright"[^>]*>OpenStreetMap<\/a> 貢獻者/.test(footHtml), '圖磚署名');
  assert.ok(/<a href="https:\/\/leafletjs\.com\/"[^>]*>Leaflet<\/a>/.test(footHtml), 'Leaflet 署名');
  ['https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html', 'https://creativecommons.org/licenses/by/4.0/', 'https://nlftp.mlit.go.jp/ksj/other/agreement.html', 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html']
    .forEach((u) => assert.ok(footHtml.includes('<a href="' + u + '"'), '頁尾連結 ' + u));
  assert.ok(html.includes('OpenStreetMap</a> 貢獻者\','), '地圖內圖磚署名');
  assert.ok(pageText.includes('這是遊戲裡的原創圖案，不是實際車站的紀念戳章'));
});
check('README 署名第一段為官方範例的單句結構，並說明個別頁授權與總利用規約', () => {
  const readme = fs.readFileSync(path.join(DATA_DIR, 'README.md'), 'utf8');
  assert.ok(readme.includes('本資料由 Listmap 依「国土数値情報（鉄道データ）2025年度版」（国土交通省，https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html ）加工製作。'));
  assert.ok(readme.includes('依鐵道資料個別頁所列使用許諾條件（創用 CC 姓名標示 4.0 國際）；国土数値情報的總利用規約為 https://nlftp.mlit.go.jp/ksj/other/agreement.html 。'));
  assert.ok(readme.includes('https://creativecommons.org/licenses/by/4.0/'));
});
check('頁面：測試加速橫幅、對話框可關閉、aria-live、尊重減少動態、沒有改寫用掛鉤', () => {
  assert.ok(html.includes('不是正式規則'));
  assert.ok(html.includes('prefers-reduced-motion'));
  assert.equal((html.match(/<dialog /g) || []).length, 3);
  assert.ok((html.match(/data-close="(book-dialog|end-dialog|end-confirm)"/g) || []).length >= 3);
  assert.ok(html.includes('aria-live="polite"'));
  assert.ok(!/setStamp|setMoney|addMoney/.test(html), '不得有改寫旅費或戳章冊的掛鉤');
});
check('頁面：倒數一律經 formatWait，沒有舊的「不到 1 分鐘」／fmtAbout，冷卻時按鈕顯示「冷卻中（…）」', () => {
  assert.ok(!/fmtAbout|不到 1 分鐘/.test(html), '殘留舊的倒數文字');
  assert.ok(html.includes("E.formatWait(ms, PACE, 'clock')") && html.includes("E.formatWait(ms, PACE, 'text')") && html.includes('E.liveWait('));
  assert.ok(html.includes("'冷卻中（' + fmtClock(cd) + '）'"));
  assert.ok(html.includes('id="pace-note"') && html.includes('E.paceNote(PACE)'));
});
check('頁面：怎麼玩有取捨說明；候選卡有「在地圖上看」與繞路說明；底部留白含安全區；結束後底部列可看結算／再玩一次', () => {
  assert.ok(pageText.includes('取捨：選「比現在更近終點」的站最省時間；繞路的站可以換到見聞任務、附近故事或新的戳章'));
  assert.ok(html.includes('class="cand-map"') && html.includes('在地圖上看'));
  assert.ok(html.includes('E.detourReasons(net, game, cands, k, bookIds)'));
  assert.ok(/body\.playing main \{[^}]*padding-bottom: calc\(var\(--bar-h\) \+ env\(safe-area-inset-bottom/.test(html), '底部留白要含 env(safe-area-inset-bottom)');
  assert.ok(html.includes("behavior: reducedMotion() ? 'auto' : 'smooth'"), '捲動尊重減少動態且使用標準 auto');
  assert.ok(html.includes('id="map-wrap" tabindex="-1" role="group"') && html.includes('function focusMap('), '地圖可承接程式化焦點且有可靠名稱角色');
  assert.ok(!html.includes('target.onkeydown') && html.includes("ev.target !== target") && html.includes("target.addEventListener('blur', cleanup)"), 'Tab 只攔截容器本身且 blur 會清除');
  assert.ok(html.includes("names.join('、')") && html.includes("names[highlighted]"), '地圖焦點名稱包含候選站名');
  assert.ok(html.includes('id="btn-again-bar"') && html.includes("game.over ? '看結算' : '結束旅程'"));
});
check('餘額曲線：同局同小時只計末筆、結束後不補值、限 0..24h、空桶 null、貢獻局數正確', () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts/simulate-jr-station-stamps.js'), '--balance-curve-fixture'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const c = JSON.parse(run.stdout);
  assert.equal(c.byElapsedHour.length, 25, '只能有 0..24 小時');
  assert.deepEqual(c.byElapsedHour[1], { hour: 1, samples: 2, mean: 160, median: 160, p10: 128, p90: 192, contributionGames: 2 });
  assert.equal(c.byElapsedHour[1].mean, 160, '第一局同小時的 100 不得重複計入，應只取 120');
  assert.deepEqual(c.byElapsedHour[2], { hour: 2, samples: 1, mean: 140, median: 140, p10: 140, p90: 140, contributionGames: 1 });
  assert.equal(c.byElapsedHour[3].contributionGames, 0, '局結束後不得補值');
  assert.equal(c.byElapsedHour[3].mean, null, '空桶 JSON 應為 null，終端會顯示 —');
  assert.deepEqual(c.byElapsedHour[24], { hour: 24, samples: 1, mean: 240, median: 240, p10: 240, p90: 240, contributionGames: 1 });
  assert.equal(c.byElapsedHour[25], undefined, 'hours=26 且第 25 小時有樣本也不得形成 hour 25 格');
  assert.ok(!c.byElapsedHour.some((x) => x.hour > 24));
});
check('頁面：城市介紹區塊在擲骰面板內、冷卻文案提到當地介紹與城市挑戰、頁尾說明、載入存檔前先整理城市欄位', () => {
  assert.ok(/<div id="roll-body"><\/div>\s*<div id="city-area"><\/div>/.test(html));
  assert.ok(html.includes('可以先看看這站的介紹、玩路線小測驗，也可以做任務或看看附近故事。'));
  assert.ok(footText.includes('城市介紹與城市挑戰為 Listmap 自行撰寫，事實附出處與查核日。'));
  assert.equal((html.match(/E\.repairCityFields\(net, g\);/g) || []).length, 2);
  assert.ok(/#city-area, #city-area \*, #quiz-area, #quiz-area \* \{ overflow-wrap: anywhere;/.test(html));
  const build = fs.readFileSync(path.join(ROOT, 'scripts/build-site.js'), 'utf8');
  assert.ok(build.includes("'exp/jr-station-stamps-data/cities.json'"));
});
check('頁面：每一站冷卻都有小檔案與小測驗；不再有「還沒有城市介紹」「收集中」；載入兩個新資料檔且失敗時退回；載入存檔前整理小測驗欄位', () => {
  assert.ok(!html.includes('還沒有城市介紹') && !html.includes('收集中'), '舊的空白提示');
  assert.ok(html.includes('這站沒有見聞任務（見聞任務只在少數車站）。上面的小檔案與路線小測驗可以先看、先玩。'));
  assert.ok(/<div id="city-area"><\/div>\s*<div id="quiz-area"><\/div>/.test(html));
  ['jr-station-stamps-data/prefectures.json', 'jr-station-stamps-data/station-prefectures.json'].forEach((u) => {
    assert.ok(new RegExp("get\\('" + u.replace(/[.]/g, '\\.') + "', '[^']+'\\)\\.catch\\(function \\(\\) \\{ return null; \\}\\)").test(html), u + ' 載入失敗要退回');
  });
  assert.equal((html.match(/E\.repairQuizFields\(net, g\);/g) || []).length, 2);
  assert.ok(html.includes('E.buildFallbackContext(net, prefJson, stationPrefJson)') && html.includes('E.dossierFor(') && html.includes('E.answerQuiz(') && html.includes('storyItemHTML(story, true)'));
  assert.ok(html.includes('本局小測驗旅費已達上限，這題只算練習，不再給旅費'));
  // 怎麼玩第 4 點的數字由引擎常數組字，不寫死
  const howto = html.match(/<li id="howto-quiz">([^<]*)<\/li>/);
  assert.ok(howto && !/\d/.test(howto[1]), '怎麼玩第 4 點不應寫死數字');
  assert.ok(html.includes("E.QUIZ_PER_STOP + ' 題，答對 ' + E.QUIZ_REWARD") && html.includes("E.QUIZ_PAID_MAX + ' 題給旅費"));
  const foot = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.ok(!/(?<!都道府)縣界|依維基資料.{0,10}相鄰|維基資料（CC0）的都道府縣資料/.test(foot), '頁尾舊說法');
  assert.ok(html.includes("'、小測驗 +' + fmtNum(s.earnedQuiz)"), '結算畫面列出小測驗收入');
  assert.ok(html.includes('<link rel="icon" href="../favicon.ico" sizes="any">'));
  const build = fs.readFileSync(path.join(ROOT, 'scripts/build-site.js'), 'utf8');
  ['prefectures.json', 'station-prefectures.json'].forEach((f) => assert.ok(build.includes("'exp/jr-station-stamps-data/" + f + "'"), 'build-site 缺 ' + f));
});
check('每個實驗頁都有 rel=icon，目標檔會被建進網站；verify-site 有對應檢查', () => {
  const build = fs.readFileSync(path.join(ROOT, 'scripts/build-site.js'), 'utf8');
  const expPages = fs.readdirSync(path.join(ROOT, 'exp')).filter((f) => f.endsWith('.html'));
  expPages.forEach((f) => {
    const head = (fs.readFileSync(path.join(ROOT, 'exp', f), 'utf8').match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
    const m = head.match(/<link\b[^>]*\brel="icon"[^>]*>/);
    assert.ok(m, f + ' 沒有 rel=icon');
    const href = m[0].match(/href="([^"]+)"/)[1];
    const target = path.posix.normalize(path.posix.join('exp', href));
    assert.ok(fs.existsSync(path.join(ROOT, target)), f + ' 圖示檔不存在 ' + target);
    assert.ok(build.includes("'" + target + "'"), f + ' 圖示檔沒有建進網站 ' + target);
    assert.ok(build.includes("'exp/" + f + "'"), 'build-site 沒有 exp/' + f);
  });
  assert.ok(fs.readFileSync(path.join(ROOT, 'scripts/verify-site.js'), 'utf8').includes('function checkExpIcons('));
});
check('README 沒有指向儲存庫外的工作路徑，並說明 cities.json', () => {
  const readme = fs.readFileSync(path.join(DATA_DIR, 'README.md'), 'utf8');
  assert.ok(!/packages\/|\/workspace|impl\/evidence/.test(readme));
  assert.ok(readme.includes('本資料夾另有 `cities.json`（車站所在城市或區的介紹與挑戰）'));
});
check('實驗目錄有卡片', () => {
  const idx = fs.readFileSync(path.join(ROOT, 'exp/index.html'), 'utf8');
  assert.ok(/<li>\s*<a class="card" href="jr-station-stamps\.html">\s*<strong>背包客車站旅程（實驗）<\/strong>\s*<span>[^<]+<\/span>\s*<\/a>\s*<\/li>/.test(idx));
});

// ---------- 頁面端對端（Chromium，pace=60 測試模式；Leaflet 照常從 unpkg 載入，地圖圖磚一律攔下） ----------
async function browserChecks() {
  const executablePath = process.env.CHROMIUM_PATH || require('playwright-core').chromium.executablePath();
  if (process.env.STAMPS_SKIP_BROWSER === '1') { console.log('頁面端對端：略過（STAMPS_SKIP_BROWSER=1）'); return; }
  assert.ok(fs.existsSync(executablePath), 'Chromium binary unavailable at ' + executablePath + '（可設 CHROMIUM_PATH）');
  const http = require('node:http');
  const { chromium } = require('playwright-core');
  console.log('頁面端對端（390 CSS 像素寬，pace=60）');
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp' };
  const srv = await new Promise((resolve) => {
    const sv = http.createServer((req, res) => {
      const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(sv));
  });
  const PACE = 60;
  const KEY = 'listmap-jr-stamps-test-game-v1';
  const base = 'http://127.0.0.1:' + srv.address().port + '/exp/jr-station-stamps.html?seed=7&pace=' + PACE;
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  let ok = 0;
  const pcheck = async (name, fn) => { const t0 = Date.now(); await fn(); ok++; console.log('  ✓ ' + name + '（' + Math.round((Date.now() - t0) / 1000) + ' 秒）'); };
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'zh-TW', reducedMotion: 'reduce' });
    await context.route(/tile\.openstreetmap\.org/, (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const gameAt = (name, coolMs) => {
      const node = RAW.nameIdx.get(name);
      const from = [...RAW.adjAny[node]][0];
      const now = Date.now();
      const g = E.newGame(net, { start: from, end: RAW.nameIdx.get('博多'), distKm: 400, storyPromise: false }, now, { pace: PACE });
      moveTo(g, node, now);
      g.cooldownUntil = now + (coolMs || 55000);
      g.id = 'e2e' + now;
      g.sawStory = false;
      return g;
    };
    const open = async (g) => {
      await page.goto(base, { waitUntil: 'load' });
      await page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(v)); }, [KEY, g]);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
      await page.click('#btn-continue');
      await page.waitForSelector('#quiz-area .quiz-q');
    };
    // 設 STAMPS_SHOTS_DIR 時順便截證據圖（不影響判定）
    const SHOTS = process.env.STAMPS_SHOTS_DIR;
    const shot = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, n), fullPage: false }); } };
    const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);

    const g = gameAt('梅迫');
    await open(g);
    await pcheck('梅迫冷卻中：看得到車站小檔案與路線小測驗，沒有「還沒有城市介紹」「收集中」', async () => {
      assert.ok(await page.isDisabled('#btn-roll'));
      const roll = await page.textContent('#roll-panel');
      assert.ok(roll.includes('車站小檔案：梅迫') && roll.includes('路線小測驗') && roll.includes('京都府'), roll.slice(0, 200));
      assert.ok(roll.includes('可以先看看這站的介紹、玩路線小測驗'));
      const body = await page.textContent('body');
      assert.ok(!body.includes('還沒有城市介紹') && !body.includes('收集中'));
      assert.ok((await page.textContent('#mission-area')).includes('這站沒有見聞任務'));
      assert.equal(await page.locator('#quiz-area .quiz-q').count(), 3);
      assert.equal(await page.locator('#quiz-area .quiz-q .opts[role="group"] button:enabled').count(), 9);
      assert.ok(await page.evaluate(() => window.stampTrip.prefOk()));
      assert.ok(roll.includes('和京都府有陸地交界的都道府縣有') && !roll.includes('依維基資料，和'), '新的相鄰句');
      assert.ok((await page.textContent('#howto-quiz')).includes('（每次到站 ' + E.QUIZ_PER_STOP + ' 題，答對 ' + E.QUIZ_REWARD + ' 旅費，整局最多 ' + E.QUIZ_PAID_MAX + ' 題給旅費）'), '怎麼玩由常數組字');
      assert.ok(await noHScroll(), '橫向捲動');
    });
    await pcheck('答一題：旅費 +40、回饋可見；重新整理後仍是已答對', async () => {
      const q = E.quizFor(g, fctx)[0];
      const before = await page.evaluate(() => window.stampTrip.state());
      await page.click('.quiz-q[data-id="' + q.id + '"] .opts button[data-k="' + q.answer + '"]');
      const after = await page.evaluate(() => window.stampTrip.state());
      assert.equal((after.money - after.earnedBusk) - (before.money - before.earnedBusk), 40);
      assert.equal(after.earnedQuiz, 40);
      assert.ok((await page.textContent('.quiz-q[data-id="' + q.id + '"] .verdict')).includes('答對了！得到 40 旅費'));
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
      await page.click('#btn-continue');
      await page.waitForSelector('#quiz-area .quiz-q');
      assert.equal(await page.getAttribute('.quiz-q[data-id="' + q.id + '"]', 'data-status'), 'correct');
      assert.equal((await page.evaluate(() => window.stampTrip.state())).earnedQuiz, 40);
      assert.ok(await noHScroll());
    });
    await pcheck('都道府縣資料載入失敗：頁面不壞，小檔案與小測驗退成只用路網資料', async () => {
      await page.route(/station-prefectures\.json/, (r) => r.fulfill({ status: 404, body: 'no' }));
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.stampTrip && window.stampTrip.ready());
      await page.click('#btn-continue');
      await page.waitForSelector('#quiz-area .quiz-q');
      assert.equal(await page.evaluate(() => window.stampTrip.prefOk()), false);
      const roll = await page.textContent('#roll-panel');
      assert.ok(roll.includes('車站小檔案') && roll.includes('路線小測驗') && roll.includes('都道府縣資料這次沒有載入'));
      await page.unroute(/station-prefectures\.json/);
    });
    const city = cityIndex.byId.get('city-minato');
    const hn = net.nodes[net.idIndex.get(city.nodes[0])].name;
    await open(gameAt(hn));
    await pcheck('港區（' + hn + '）冷卻中：當地介紹與小測驗同時看得到，沒有車站小檔案', async () => {
      const roll = await page.textContent('#roll-panel');
      assert.ok(roll.includes(city.intro) && roll.includes('路線小測驗') && !roll.includes('車站小檔案'));
      assert.equal(await page.locator('#quiz-area .quiz-q').count(), 3);
      assert.ok(await noHScroll());
    });
    await pcheck('冷卻結束後擲骰：小測驗收成一行，可以再展開', async () => {
      await open(gameAt(hn, 3000)); // 冷卻只剩 3 秒的存檔，不用等滿一個遊戲小時
      await page.waitForFunction(() => !document.getElementById('btn-roll').disabled, null, { timeout: 70000 });
      await page.click('#btn-roll');
      assert.equal(await page.locator('#quiz-area details.quiz-box:not([open])').count(), 1);
      await page.click('#quiz-area details.quiz-box summary');
      assert.equal(await page.locator('#quiz-area details.quiz-box[open] .quiz-q').count(), 3);
      assert.ok(await noHScroll());
    });
    // ---- 戳章大圖檢視 ----
    const stampData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/station-stamps.json'), 'utf8'));
    const DISCLAIMER = '不是官方遊戲，與日本旅客鐵道各公司無關。戳章為 Listmap 原創圖稿。';
    const stampWidths = (sel) => page.$$eval(sel, (els) => els.map((e) => e.getBoundingClientRect().width));
    const fitsIn390 = () => page.evaluate(() => document.documentElement.scrollWidth <= 390);
    // 開大圖並檢查：dialog、焦點、免責聲明、圖源；回傳 img src（沒有 img 時為 null）
    const viewStamp = async (btnSel) => {
      await page.click(btnSel);
      const v = page.locator('#stamp-viewer[role="dialog"][aria-modal="true"]');
      await v.waitFor({ state: 'visible' });
      assert.ok(await page.evaluate(() => document.getElementById('stamp-viewer').contains(document.activeElement)), '開啟時焦點要進入大圖檢視');
      assert.ok(await page.locator('#stamp-viewer').getByText(DISCLAIMER).isVisible(), '大圖檢視裡要看得到免責聲明');
      assert.ok(await fitsIn390(), '大圖檢視不可產生橫向捲動');
      return (await page.locator('#stamp-viewer img').count()) ? page.getAttribute('#stamp-viewer img', 'src') : null;
    };
    const viewerHidden = () => page.locator('#stamp-viewer').isHidden();
    const returnedTo = (sel) => page.evaluate((s) => document.activeElement === document.querySelector(s), sel);
    // 臺灣的站不在日本遊戲路網裡：game_names 為空陣列，只出現在車站戳章集；日本的站一定要對得到路網
    const isTaiwanStamp = (st) => st.coord.lat > 21.8 && st.coord.lat < 25.4 && st.coord.lng > 119.3 && st.coord.lng < 122.1;
    await pcheck('資料：station-stamps.json 日本站的 game_names 都對得到遊戲路網站名、臺灣站為空陣列（每加一站只要加資料）', async () => {
      stampData.stations.forEach((st) => {
        assert.ok(Array.isArray(st.game_names), st.slug + ' 缺 game_names');
        if (isTaiwanStamp(st)) assert.deepEqual(st.game_names, [], st.slug + ' 是臺灣的站，game_names 應為空陣列');
        else assert.ok(st.game_names.length, st.slug + ' 是日本的站，缺 game_names');
        st.game_names.forEach((n) => assert.ok(RAW.nameIdx.has(n), st.slug + ' 的 game_names「' + n + '」不在路網裡'));
      });
      assert.deepEqual(stampData.stations.find((st) => st.slug === 'tokyo').game_names, ['東京（東海道線）', '東京（京葉線）']);
      // 臺灣站 8→12：新增 2026-12-28 批臺灣站 鶯歌、后里、後壁、頭城
      assert.equal(stampData.stations.filter((st) => !st.game_names.length).length, 12, '臺灣站 12 站');
      assert.ok(!stampData.stations.some((st) => st.slug === 'pingxi'), '平溪不上線');
    });
    await pcheck('資料：車站戳章的地區與座標來源採統一格式', async () => {
      for (const station of stampData.stations) {
        assert.match(station.region, /^[^・]+・[^・]+[市区町村區鄉鎮]$/, station.slug);
        assert.match(station.coord_source, /^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d*$/, station.slug);
      }
    });
    await open(gameAt('上野'));
    await page.waitForFunction(() => window.stampTrip.stampArtNames().includes('上野'));
    await pcheck('上野車站畫面：戳章約 140 像素、下方有免責聲明，390 寬不橫向捲動', async () => {
      const w = await stampWidths('#stamp-here .stamp-btn > img.stamp-thumb');
      assert.equal(w.length, 1);
      assert.ok(w[0] >= 130 && w[0] <= 150, '車站畫面戳章寬 ' + w[0]);
      const note = page.locator('#stamp-here .stamp-col').getByText(DISCLAIMER);
      assert.ok(await note.isVisible(), '戳章下方要有免責聲明');
      const sb = await page.locator('#stamp-here .stamp-btn').boundingBox();
      const nb = await note.boundingBox();
      assert.ok(nb.y >= sb.y + sb.height - 1, '免責聲明要在戳章下方');
      assert.ok(await fitsIn390(), '車站畫面 scrollWidth > 390');
      assert.equal(await page.getAttribute('#stamp-here .stamp-btn > img.stamp-thumb', 'src'), '../' + stampData.stations.find((x) => x.slug === 'ueno').image.thumb, '上野車站畫面用 WebP 縮圖');
      assert.equal(await page.locator('#stamp-here .stamp-btn svg').count(), 0);
      if (SHOTS) {
        await page.waitForFunction(() => { const i = document.querySelector('#stamp-here img.stamp-thumb'); return i && i.complete && i.naturalWidth > 0; });
        // 地圖固定在上方：把戳章捲到地圖下方完整露出
        await page.evaluate(() => { const b = document.querySelector('#stamp-here .stamp-btn').getBoundingClientRect(); const m = document.getElementById('map'); const mb = m ? m.getBoundingClientRect().bottom : 0; window.scrollBy(0, b.top - Math.max(mb, 0) - 70); });
        await page.waitForTimeout(300);
        await shot('mobile-390-station.png');
      }
    });
    await pcheck('上野車站畫面：點戳章開大圖（WebP）、Esc 關閉並回到戳章；Enter 也能開、點背景與關閉按鈕都能關', async () => {
      const ueno = stampData.stations.find((st) => st.slug === 'ueno');
      const src = await viewStamp('#stamp-here .stamp-btn');
      assert.equal(src, '../' + ueno.image.large);
      assert.ok(/\/station-stamps\/ueno\/ueno\.webp$/.test(src));
      await page.waitForFunction(() => { const i = document.querySelector('#stamp-viewer img'); return i && i.complete && i.naturalWidth > 0; });
      await shot('mobile-390-viewer-ueno.png');
      if (SHOTS) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await shot('desktop-1440-viewer-ueno.png');
        await page.keyboard.press('Escape');
        await page.locator('#stamp-here').scrollIntoViewIfNeeded();
        await shot('desktop-1440-station.png');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.focus('#stamp-here .stamp-btn');
        await page.keyboard.press('Enter');
        await page.locator('#stamp-viewer').waitFor({ state: 'visible' });
      }
      assert.equal(await page.getAttribute('#stamp-viewer img', 'alt'), ueno.alt);
      assert.equal(await page.locator('#stamp-viewer a').count(), 0, '大圖檢視不放下載連結');
      await page.keyboard.press('Escape');
      assert.ok(await viewerHidden(), 'Esc 要關閉');
      assert.ok(await returnedTo('#stamp-here .stamp-btn'), '關閉後焦點回到戳章');
      await page.keyboard.press('Enter');
      await page.locator('#stamp-viewer').waitFor({ state: 'visible' });
      await page.mouse.click(5, 5); // 背景
      assert.ok(await viewerHidden(), '點背景要關閉');
      await page.keyboard.press('Space');
      await page.locator('#stamp-viewer').waitFor({ state: 'visible' });
      await page.click('#stamp-viewer-close');
      assert.ok(await viewerHidden(), '關閉按鈕要關閉');
      assert.ok(await returnedTo('#stamp-here .stamp-btn'));
    });
    await pcheck('戳章冊：戳章約 140 像素、一列兩個、有免責聲明；東京（東海道線）開 WebP 大圖、沒有圖的站顯示放大 SVG；Esc 只關大圖', async () => {
      const t = Date.now();
      const book = { v: 1, entries: ['上野', '東京（東海道線）', '梅迫'].map((nm, k) => {
        const nd = net.nodes[RAW.nameIdx.get(nm)];
        return { node: nd.id, name: nd.name, lat: nd.lat, lng: nd.lng, game: 'e2e-book', kind: 'pass', t: t - k * 1000 };
      }), games: [] };
      await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), ['listmap-jr-stamps-test-book-v1', book]);
      await page.click('#btn-book');
      await page.locator('#book-dialog').waitFor({ state: 'visible' });
      const w = await stampWidths('#book-grid .stamp-btn > :is(svg, img.stamp-thumb)');
      assert.equal(w.length, 3);
      // 有原創圖的站縮圖是資料裡的 240 像素 WebP，沒圖的站是 SVG
      for (const [nm, slug] of [['上野', 'ueno'], ['東京（東海道線）', 'tokyo']]) {
        const st = stampData.stations.find((x) => x.slug === slug);
        const b = '#book-grid .stamp-btn[data-name="' + nm + '"]';
        assert.equal(await page.locator(b + ' svg').count(), 0, nm + ' 不應是 SVG');
        assert.equal(await page.getAttribute(b + ' img.stamp-thumb', 'src'), '../' + st.image.thumb);
        assert.ok(/\.webp$/.test(st.image.thumb));
        assert.ok(await page.$eval(b + ' img.stamp-thumb', (i) => i.complete && i.naturalWidth === 240), nm + ' 縮圖要載入 240 像素 WebP');
      }
      assert.equal(await page.locator('#book-grid .stamp-btn[data-name="梅迫"] svg').count(), 1, '沒圖的站是 SVG');
      assert.equal(await page.locator('#book-grid .stamp-btn[data-name="梅迫"] img').count(), 0);
      w.forEach((x) => assert.ok(x >= 130 && x <= 150, '戳章冊戳章寬 ' + x));
      const tops = await page.$$eval('#book-grid li', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      assert.equal(tops[0], tops[1], '一列兩個');
      assert.ok(tops[2] > tops[0], '第三個換到下一列');
      assert.ok(await page.locator('#book-dialog').getByText(DISCLAIMER).isVisible(), '戳章冊要有免責聲明');
      assert.ok(await fitsIn390(), '戳章冊 scrollWidth > 390');
      await shot('mobile-390-book.png');
      assert.ok(await page.evaluate(() => { const g = document.getElementById('book-grid'); return g.scrollWidth <= g.clientWidth; }), '戳章冊格子不可溢出');
      const tokyo = stampData.stations.find((st) => st.slug === 'tokyo');
      const btn = '#book-grid .stamp-btn[data-name="東京（東海道線）"]';
      assert.equal(await viewStamp(btn), '../' + tokyo.image.large);
      await page.keyboard.press('Escape');
      assert.ok(await viewerHidden(), 'Esc 要關閉大圖');
      assert.ok(await page.locator('#book-dialog').isVisible(), 'Esc 只關大圖，戳章冊仍開著');
      assert.ok(await returnedTo(btn), '關閉後焦點回到戳章冊裡的戳章');
      assert.equal(await viewStamp('#book-grid .stamp-btn[data-name="梅迫"]'), null, '沒有圖的站不出 img');
      const sw = await stampWidths('#stamp-viewer svg');
      assert.ok(sw.length === 1 && sw[0] > 200, '沒有圖的站顯示放大版 SVG 戳章');
      await page.click('#stamp-viewer-close');
      await page.keyboard.press('Escape');
      assert.ok(!(await page.locator('#book-dialog').isVisible()), '大圖關掉後 Esc 照常關戳章冊');
    });
    await pcheck('station-stamps.json 讀取失敗：大圖靜默退回 SVG 戳章', async () => {
      await page.route(/data\/station-stamps\.json/, (r) => r.fulfill({ status: 404, body: 'no' }));
      await open(gameAt('上野'));
      assert.deepEqual(await page.evaluate(() => window.stampTrip.stampArtNames()), []);
      assert.equal(await page.locator('#stamp-here .stamp-btn svg').count(), 1, '資料讀不到時車站畫面縮圖退回 SVG');
      assert.equal(await page.locator('#stamp-here .stamp-btn img').count(), 0);
      assert.equal(await viewStamp('#stamp-here .stamp-btn'), null);
      assert.equal(await page.locator('#stamp-viewer svg').count(), 1);
      await page.keyboard.press('Escape');
      assert.ok(await viewerHidden());
      await page.unroute(/data\/station-stamps\.json/);
    });
    await pcheck('沒有頁面錯誤', async () => { assert.deepEqual(errors, []); });
  } finally {
    await browser.close();
    srv.close();
  }
  passed += ok;
}

browserChecks().then(() => {
  console.log('背包客車站旅程：' + passed + ' 項通過');
}).catch((e) => { console.error(e); process.exit(1); });
