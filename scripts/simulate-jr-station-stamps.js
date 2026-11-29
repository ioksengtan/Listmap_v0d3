#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）模擬：用引擎與虛擬時鐘（不真的等待）跑多局，估計到達率與時長。
 *
 * 用法：node scripts/simulate-jr-station-stamps.js --games 200 --pace 1 --seed 1 [--missions <missions.json>] [--out <json>]
 *
 * pace 只把一個遊戲小時（HOUR）縮短為 3600000/pace 毫秒；規則本身不變。
 * 報告裡的「真實小時」一律換算回 pace=1，也就是「經過的毫秒 ÷ HOUR」。
 *
 * 玩家種類（每局同一組起終點，方便比較）：
 *   online   一直在線：冷卻一到就擲骰；能做任務就做（答對率 80%）；選離終點最近的候選。
 *   every3h  每 3 個真實小時上線一次，其餘時間不動（離線補發）；上線時做任務、能擲就擲、選最近的。
 *   daily    每 24 小時上線一次（為了實際觸發 12 小時補發上限，額外加的對照組）。
 *   random   一直在線，但隨機選候選。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'exp/jr-station-stamps-data');
const E = require(path.join(DATA_DIR, 'engine.js'));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const GAMES = Number(args.games || 200);
const PACE = Number(args.pace || 1);
const SEED = Number(args.seed || 1);
const MAX_GAME_HOURS = 24 * 14; // 兩週還沒到就算「卡住／放棄」
const outPath = path.resolve(args.out || '/workspace/listmap-content/packages/game-jr-station-stamps/impl/evidence/simulation.json');

const net = E.buildNet(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'network.json'), 'utf8')));
const staticData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/static.json'), 'utf8'));
const pub = new Set(staticData.stories.filter((s) => s.visibility === 'public').map((s) => String(s.story_id)));
const points = staticData.landmarks
  .filter((l) => pub.has(String(l.story_id)))
  .map((l) => ({ lat: Number(l.lat), lng: Number(l.lng) }))
  .filter((p) => p.lat > 24 && p.lat < 46 && p.lng > 122 && p.lng < 146);
const storyNodeSet = E.storyNodesFromPoints(net, points, E.STORY_KM);

const missionsPath = path.resolve(args.missions || path.join(DATA_DIR, 'missions.json'));
let missionIndex;
let missionSource;
if (fs.existsSync(missionsPath)) {
  missionIndex = E.buildMissionIndex(net, JSON.parse(fs.readFileSync(missionsPath, 'utf8')));
  missionSource = missionsPath.startsWith(ROOT + path.sep) ? path.relative(ROOT, missionsPath) : missionsPath;
} else {
  // 沒有任務檔：用故事站子集合成假題庫（每站一個題庫、獎勵 500），只為了讓規則跑得動
  const fake = [...storyNodeSet].filter((_, i) => i % 3 === 0).map((i, k) => ({
    id: 'sim' + k, bank: 'sim-bank-' + k, nodes: [net.nodes[i].id], options: ['a', 'b', 'c'], answer: 0, reward: 500,
  }));
  missionIndex = E.buildMissionIndex(net, fake);
  missionSource = '合成題庫（找不到 missions.json）';
}
const ctxBase = { missionNodeSet: missionIndex.nodeSet, storyNodeSet, missionIndex };

const PLAYERS = {
  online: { visitEveryH: 0, pick: 'closest' },
  every3h: { visitEveryH: 3, pick: 'closest' },
  daily: { visitEveryH: 24, pick: 'closest' },
  random: { visitEveryH: 0, pick: 'random' },
};

function playOne(pair, kind, seed) {
  const cfg = PLAYERS[kind];
  const rng = E.makeRng(seed);
  const T0 = Date.UTC(2026, 10, 29, 0, 0, 0);
  const game = E.newGame(net, pair, T0, { pace: PACE });
  const H = game.hourMs;
  let now = T0;
  let brokeWaits = 0;
  let sawStory = storyNodeSet.has(pair.start);
  let offeredMission = 0;
  let pickedMission = 0;
  const limit = T0 + MAX_GAME_HOURS * H;

  function act() {
    // 上線時的一輪：結算表演 → 做任務 → 能擲就擲並選一站
    E.tickGame(game, now);
    const m = E.missionFor(game, missionIndex, rng);
    if (m && !m.answered) {
      const right = rng() < 0.8;
      const choice = right ? m.mission.answer : (m.mission.answer + 1) % m.mission.options.length;
      E.answerMission(game, missionIndex, choice, now);
    }
    if (!E.canRoll(game, now)) return 'cooldown';
    const r = E.roll(net, game, Object.assign({ now }, ctxBase), rng);
    if (!r.ok) {
      if (r.reason === 'broke') brokeWaits++;
      return r.reason;
    }
    if (r.candidates.some((c) => c.story)) sawStory = true;
    let idx = 0;
    if (cfg.pick === 'random') idx = Math.floor(rng() * r.candidates.length);
    else r.candidates.forEach((c, i) => { if (c.toEndKm < r.candidates[idx].toEndKm) idx = i; });
    if (r.candidates.some((c) => c.mission)) offeredMission++;
    if (r.candidates[idx].mission) pickedMission++;
    E.choose(net, game, idx, now);
    if (storyNodeSet.has(game.cur)) sawStory = true;
    return 'moved';
  }

  while (!game.over && now <= limit) {
    const res = act();
    if (game.over) break;
    if (cfg.visitEveryH) {
      now += cfg.visitEveryH * H;
      continue;
    }
    // 一直在線：跳到下一個有意義的時刻（冷卻結束或下一筆表演收入）
    if (res === 'cooldown') now = Math.max(now + 1, game.cooldownUntil);
    else if (res === 'broke') now += E.nextBuskIn(game);
    else if (res === 'moved') now = game.cooldownUntil;
    else if (res === 'noroute') break;
    else now += H;
  }
  const s = E.summary(game, net);
  return {
    won: s.won,
    steps: s.steps,
    hours: s.won ? s.gameHours : (now - T0) / H,
    missions: s.missionsCorrect,
    missionsTried: s.missionsTried,
    offeredMission: offeredMission,
    pickedMission: pickedMission,
    stamps: s.stampCount,
    brokeWaits,
    stuck: !s.won,
    sawStory,
    storyPromise: pair.storyPromise,
  };
}

function pct(arr, p) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const i = (a.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round((a[lo] + (a[hi] - a[lo]) * (i - lo)) * 10) / 10;
}
const mean = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : null);

const pairs = [];
for (let g = 0; g < GAMES; g++) {
  const pair = E.pickPair(net, ctxBase, E.makeRng(SEED * 1000003 + g));
  if (!pair) throw new Error('第 ' + g + ' 局配不到起終點');
  pairs.push(pair);
}

const results = {};
Object.keys(PLAYERS).forEach((kind) => {
  const rows = pairs.map((p, g) => playOne(p, kind, SEED * 7919 + g));
  const won = rows.filter((r) => r.won);
  results[kind] = {
    games: rows.length,
    arrivalRate: Math.round((won.length / rows.length) * 1000) / 10,
    steps: { median: pct(won.map((r) => r.steps), 0.5), p10: pct(won.map((r) => r.steps), 0.1), p90: pct(won.map((r) => r.steps), 0.9) },
    realHoursAtPace1: { median: pct(won.map((r) => r.hours), 0.5), p10: pct(won.map((r) => r.hours), 0.1), p90: pct(won.map((r) => r.hours), 0.9), max: pct(won.map((r) => r.hours), 1) },
    avgMissionsCorrect: mean(rows.map((r) => r.missions)),
    avgMissionsTried: mean(rows.map((r) => r.missionsTried)),
    avgRollsOfferingMission: mean(rows.map((r) => r.offeredMission)),
    avgMissionStationsPicked: mean(rows.map((r) => r.pickedMission)),
    avgStamps: mean(rows.map((r) => r.stamps)),
    gamesWithBrokeWait: rows.filter((r) => r.brokeWaits > 0).length,
    stuckGames: rows.filter((r) => r.stuck).length,
    sawStoryCardRate: Math.round((rows.filter((r) => r.sawStory).length / rows.length) * 1000) / 10,
  };
});

const pairStats = {
  distKm: { median: pct(pairs.map((p) => p.distKm), 0.5), p10: pct(pairs.map((p) => p.distKm), 0.1), p90: pct(pairs.map((p) => p.distKm), 0.9) },
  validationSteps: { median: pct(pairs.map((p) => p.steps), 0.5), max: pct(pairs.map((p) => p.steps), 1) },
  storyPromise: pairs.filter((p) => p.storyPromise).length,
};

const report = {
  generated_by: 'scripts/simulate-jr-station-stamps.js',
  params: { games: GAMES, pace: PACE, seed: SEED, maxGameHours: MAX_GAME_HOURS, missionAccuracy: 0.8 },
  note: 'pace 只把 HOUR 縮短為 3600000/pace 毫秒；hours 一律以 HOUR 為單位，即 pace=1 時的真實小時。虛擬時鐘，不真的等待。卡住＝兩週（遊戲時間）內沒到終點。',
  missions: { source: missionSource, questions: missionIndex.list.length, nodes: missionIndex.nodeSet.size },
  storyNodes: storyNodeSet.size,
  pairs: pairStats,
  players: results,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');

console.log('模擬 ' + GAMES + ' 局，pace=' + PACE + '，seed=' + SEED + '；任務來源：' + missionSource + '（' + missionIndex.list.length + ' 題、' + missionIndex.nodeSet.size + ' 站）');
console.log('起終點路徑距離 中位 ' + pairStats.distKm.median + ' 公里（P10 ' + pairStats.distKm.p10 + '、P90 ' + pairStats.distKm.p90 + '）；承諾故事卡 ' + pairStats.storyPromise + '/' + GAMES);
console.log('玩家      到達率  步數(中位/P10/P90)  真實小時(中位/P10/P90)  任務  戳章  曾缺旅費  卡住  看到故事卡');
Object.entries(results).forEach(([k, r]) => {
  console.log(
    k.padEnd(9) + (r.arrivalRate + '%').padStart(6) + '  ' +
    (r.steps.median + '/' + r.steps.p10 + '/' + r.steps.p90).padEnd(18) + '  ' +
    (r.realHoursAtPace1.median + '/' + r.realHoursAtPace1.p10 + '/' + r.realHoursAtPace1.p90).padEnd(22) + '  ' +
    String(r.avgMissionsCorrect).padEnd(4) + '  ' + String(r.avgStamps).padEnd(4) + '  ' +
    String(r.gamesWithBrokeWait).padEnd(8) + '  ' + String(r.stuckGames).padEnd(4) + '  ' + r.sawStoryCardRate + '%'
  );
});
Object.entries(results).forEach(([k, r]) => console.log(k.padEnd(9) + ' 作答 ' + r.avgMissionsTried + '、答對 ' + r.avgMissionsCorrect + '、每局有任務候選的擲骰 ' + r.avgRollsOfferingMission + '、選了任務站 ' + r.avgMissionStationsPicked));
console.log('已寫入 ' + outPath);
