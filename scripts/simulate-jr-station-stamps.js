#!/usr/bin/env node
'use strict';

/**
 * 背包客車站旅程（實驗）模擬：用引擎與虛擬時鐘（不真的等待）跑多局，估計到達率與時長。
 *
 * 用法：node scripts/simulate-jr-station-stamps.js --games 200 --pace 1 --seed 1 [--missions <missions.json>] [--out <json>]
 * 旅費平衡報告：node scripts/simulate-jr-station-stamps.js --economy [<json>] --games 200 --pace 1 --seeds 1,2,3
 *   每種玩家類型各跑「做任務」與「不做任務」，統計表演／任務／城市挑戰收入、車資、每步冷卻與等旅費時數、剩餘旅費。走到有城市挑戰的站時兩種策略都會作答（答對率 80%，每題每局一次）。
 *   加 --quiz-worst：每次上線都把路線小測驗全部答對（最壞情況：每局小測驗旅費拿滿上限 400），看小測驗會不會讓旅費通膨。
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
// --economy [輸出路徑]：改跑旅費平衡報告（每種玩家類型 × 做任務／不做任務），可用 --seeds 1,2,3 跑多個種子
const ECONOMY = !!args.economy;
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
const citiesPath = path.join(DATA_DIR, 'cities.json');
const cityIndex = fs.existsSync(citiesPath)
  ? E.buildCityIndex(net, JSON.parse(fs.readFileSync(citiesPath, 'utf8')))
  : null;
const ctxBase = { missionNodeSet: missionIndex.nodeSet, storyNodeSet, missionIndex };
// --quiz-worst：路線小測驗每題都答對（最壞情況）
const QUIZ_WORST = !!args['quiz-worst'];
const quizCtx = QUIZ_WORST ? E.buildFallbackContext(net,
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'prefectures.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'station-prefectures.json'), 'utf8'))) : null;

const PLAYERS = {
  online: { visitEveryH: 0, pick: 'closest' },
  every3h: { visitEveryH: 3, pick: 'closest' },
  daily: { visitEveryH: 24, pick: 'closest' },
  random: { visitEveryH: 0, pick: 'random' },
};

function playOne(pair, kind, seed, cfgOverride) {
  const cfg = cfgOverride || PLAYERS[kind];
  const doMissions = cfg.missions !== false;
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
  // 經濟統計：每一步（從上一步出發或開局，到這一步出發）的時間拆成
  //   冷卻：到 cooldownUntil 為止；等旅費：冷卻已過、擲骰卻因旅費不足（broke）而等到能出發；其餘為離線閒置（玩家沒上線）。
  let lastMoveT = T0;
  let cdUntilAtLastMove = T0;
  let brokeSince = null;
  const econ = { cooldownMs: 0, brokeMs: 0, idleMs: 0, stepsAfterBroke: 0, rolls: 0, rollsFareLimited: 0, rollsEndUnaffordable: 0, affordShares: [], affordKm: [], balanceSamples: [], maxMoney: game.money };

  function act() {
    // 上線時的一輪：結算表演 → 做任務 → 能擲就擲並選一站
    E.tickGame(game, now);
    econ.maxMoney = Math.max(econ.maxMoney, game.money);
    const m = doMissions ? E.missionFor(game, missionIndex, rng) : null;
    if (m && !m.answered) {
      const right = rng() < 0.8;
      const choice = right ? m.mission.answer : (m.mission.answer + 1) % m.mission.options.length;
      E.answerMission(game, missionIndex, choice, now);
      econ.maxMoney = Math.max(econ.maxMoney, game.money);
    }
    if (cityIndex) {
      E.cityChallengesFor(game, cityIndex).forEach((row) => {
        if (row.status !== 'open') return;
        const q = row.challenge;
        const right = rng() < 0.8;
        const choice = right ? q.answer : (q.answer + 1) % q.options.length;
        E.answerCityChallenge(game, cityIndex, q.id, choice, now);
        econ.maxMoney = Math.max(econ.maxMoney, game.money);
      });
    }
    if (quizCtx) {
      E.quizFor(game, quizCtx).forEach((q) => { if (q.status === 'open') E.answerQuiz(game, quizCtx, q.id, q.answer, now); });
      econ.maxMoney = Math.max(econ.maxMoney, game.money);
    }
    if (!E.canRoll(game, now)) return 'cooldown';
    const r = E.roll(net, game, Object.assign({ now }, ctxBase), rng);
    if (!r.ok) {
      if (r.reason === 'broke') {
        brokeWaits++;
        if (brokeSince === null) brokeSince = now;
      }
      return r.reason;
    }
    if (ECONOMY && !r.repeated) {
      // 這次擲骰時，200 公里內是否有到得了卻付不起的站（旅費限縮了候選）、終點到得了卻付不起
      const tc = net.dijkstra(game.cur, E.STEP_LIMIT_KM);
      let reach = 0, afford = 0;
      for (let i = 0; i < tc.dist.length; i++) {
        if (i === game.cur || !(tc.dist[i] <= E.STEP_LIMIT_KM)) continue;
        reach++;
        if (E.fare(tc.dist[i]) <= game.money) afford++;
      }
      econ.rolls++;
      if (afford < reach) econ.rollsFareLimited++;
      econ.affordShares.push(reach ? afford / reach : 1);
      econ.affordKm.push(Math.min(E.STEP_LIMIT_KM, Math.max(0, (game.money - 30) / 4)));
      if (tc.dist[game.end] <= E.STEP_LIMIT_KM && E.fare(tc.dist[game.end]) > game.money) econ.rollsEndUnaffordable++;
    }
    {
      const wait = now - lastMoveT;
      const cd = Math.min(wait, Math.max(0, cdUntilAtLastMove - lastMoveT));
      const br = brokeSince === null ? 0 : Math.max(0, now - Math.max(brokeSince, cdUntilAtLastMove));
      econ.cooldownMs += cd;
      econ.brokeMs += br;
      econ.idleMs += Math.max(0, wait - cd - br);
      if (brokeSince !== null) econ.stepsAfterBroke++;
      brokeSince = null;
      lastMoveT = now;
    }
    if (r.candidates.some((c) => c.story)) sawStory = true;
    let idx = 0;
    if (cfg.pick === 'random') idx = Math.floor(rng() * r.candidates.length);
    else r.candidates.forEach((c, i) => { if (c.toEndKm < r.candidates[idx].toEndKm) idx = i; });
    if (r.candidates.some((c) => c.mission)) offeredMission++;
    if (r.candidates[idx].mission) pickedMission++;
    E.choose(net, game, idx, now);
    econ.balanceSamples.push({ step: game.legs.length, hours: (now - T0) / H, money: game.money });
    econ.maxMoney = Math.max(econ.maxMoney, game.money);
    cdUntilAtLastMove = game.cooldownUntil;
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
    econ: Object.assign(econ, {
      busk: game.earnedBusk, mission: game.earnedMission, city: game.earnedCity || 0, quiz: game.earnedQuiz || 0, spent: game.spent, finalMoney: game.money,
      legs: game.legs.length,
    }),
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

function balanceStats(samples) {
  const money = samples.map((x) => x.money);
  return { mean: mean(money), median: pct(money, 0.5), p10: pct(money, 0.1), p90: pct(money, 0.9), contributionGames: samples.length };
}

// 仍在進行局的最後已知移動後餘額；每局每個小時格最多只貢獻一筆。
function makeBalanceCurve(rows) {
  const minGames = Math.ceil(rows.length * 0.8);
  const maxStep = rows.reduce((max, r) => {
    const n = r.econ.balanceSamples.length;
    return n > max && rows.filter((x) => x.econ.balanceSamples.length >= n).length >= minGames ? n : max;
  }, 0);
  const byStep = [];
  for (let step = 1; step <= maxStep; step++) {
    const samples = rows.map((r) => r.econ.balanceSamples[step - 1]).filter(Boolean);
    byStep.push(Object.assign({ step }, balanceStats(samples)));
  }
  const byHour = [];
  for (let hour = 0; hour <= 24; hour++) {
    const samples = [];
    rows.forEach((r) => {
      if (r.hours < hour) return; // 局結束後不向後補值
      const known = r.econ.balanceSamples.filter((x) => x.hours <= hour).pop();
      if (known) samples.push(known);
    });
    byHour.push(Object.assign({ hour, samples: samples.length }, balanceStats(samples)));
  }
  return { stepCoverageThreshold: 0.8, stepMax: maxStep, byStep, byElapsedHour: byHour };
}

// 提供單元腳本一組小型固定輸入，直接驗證報告實際使用的純函式。
if (args['balance-curve-fixture']) {
  const rows = [
    { hours: 2, econ: { balanceSamples: [{ hours: 0.2, money: 100 }, { hours: 0.8, money: 120 }, { hours: 1.2, money: 140 }, { hours: 25, money: 999 }] } },
    { hours: 1, econ: { balanceSamples: [{ hours: 0.5, money: 200 }] } },
    { hours: 26, econ: { balanceSamples: [{ hours: 24, money: 240 }, { hours: 25, money: 250 }] } },
  ];
  fs.writeSync(1, JSON.stringify(makeBalanceCurve(rows)) + '\n');
  process.exit(0);
}

if (ECONOMY) {
  economyReport();
  process.exit(0);
}

function economyReport() {
  const seeds = String(args.seeds || SEED).split(',').map(Number).filter((x) => isFinite(x));
  const econOut = path.resolve(typeof args.economy === 'string' ? args.economy : '/workspace/listmap-content/packages/game-jr-station-stamps/impl/evidence/economy-report.json');
  const H = E.hourMs(PACE);
  const median = (arr) => pct(arr, 0.5);
  const r1 = (x) => Math.round(x * 10) / 10;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const kinds = [];
  Object.keys(PLAYERS).forEach((k) => {
    kinds.push({ key: k + '+任務', base: k, cfg: Object.assign({}, PLAYERS[k], { missions: true }) });
    kinds.push({ key: k + '−任務', base: k, cfg: Object.assign({}, PLAYERS[k], { missions: false }) });
  });
  function agg(rows) {
    const e = rows.map((r) => r.econ);
    const legs = e.reduce((a, x) => a + x.legs, 0);
    const sum = (f) => e.reduce((a, x) => a + f(x), 0);
    const totalWait = sum((x) => x.cooldownMs + x.brokeMs + x.idleMs);
    const won = rows.filter((r) => r.won);
    return {
      games: rows.length,
      arrivalRate: r1((won.length / rows.length) * 100),
      steps: { mean: mean(rows.map((r) => r.steps)), median: median(rows.map((r) => r.steps)) },
      hoursMedian: median(won.map((r) => r.hours)),
      perGame: {
        buskIncome: { mean: mean(e.map((x) => x.busk)), median: median(e.map((x) => x.busk)) },
        missionIncome: { mean: mean(e.map((x) => x.mission)), median: median(e.map((x) => x.mission)) },
        cityIncome: { mean: mean(e.map((x) => x.city || 0)), median: median(e.map((x) => x.city || 0)) },
        quizIncome: { mean: mean(e.map((x) => x.quiz || 0)), median: median(e.map((x) => x.quiz || 0)), max: pct(e.map((x) => x.quiz || 0), 1) },
        fareSpent: { mean: mean(e.map((x) => x.spent)), median: median(e.map((x) => x.spent)) },
        finalMoney: { mean: mean(e.map((x) => x.finalMoney)), median: median(e.map((x) => x.finalMoney)), p10: pct(e.map((x) => x.finalMoney), 0.1), min: pct(e.map((x) => x.finalMoney), 0) },
      },
      farePerStep: legs ? r1(sum((x) => x.spent) / legs) : null,
      perStepHours: {
        cooldown: legs ? r3(sum((x) => x.cooldownMs) / H / legs) : null,
        waitMoney: legs ? r3(sum((x) => x.brokeMs) / H / legs) : null,
        offlineIdle: legs ? r3(sum((x) => x.idleMs) / H / legs) : null,
      },
      waitShare: {
        cooldown: totalWait ? r3(sum((x) => x.cooldownMs) / totalWait) : null,
        waitMoney: totalWait ? r3(sum((x) => x.brokeMs) / totalWait) : null,
        offlineIdle: totalWait ? r3(sum((x) => x.idleMs) / totalWait) : null,
      },
      broke: {
        brokeRollAttempts: rows.reduce((a, r) => a + r.brokeWaits, 0),
        stepsDelayedByMoney: sum((x) => x.stepsAfterBroke),
        stepsDelayedByMoneyShare: legs ? r3(sum((x) => x.stepsAfterBroke) / legs) : null,
        gamesWithBrokeWait: rows.filter((r) => r.brokeWaits > 0).length,
      },
      accumulation: {
        gamesEverAbove830: rows.filter((r) => r.econ.maxMoney > 830).length,
        gamesEverAbove830Share: r3(rows.filter((r) => r.econ.maxMoney > 830).length / rows.length),
        gamesEndingAtLeast830: rows.filter((r) => r.econ.finalMoney >= 830).length,
        gamesEndingAtLeast830Share: r3(rows.filter((r) => r.econ.finalMoney >= 830).length / rows.length),
        affordableShareOfReachableMedian: (() => { const a = [].concat(...e.map((x) => x.affordShares)).map((v) => v * 1000); return a.length ? r3(pct(a, 0.5) / 1000) : null; })(),
      },
      rolls: {
        total: sum((x) => x.rolls),
        fareLimitedShare: sum((x) => x.rolls) ? r3(sum((x) => x.rollsFareLimited) / sum((x) => x.rolls)) : null,
        // pct 只留一位小數，所以先放大成千分比再算
        affordableShareOfReachable: (() => { const a = [].concat(...e.map((x) => x.affordShares)).map((v) => v * 1000); return a.length ? { median: r3(pct(a, 0.5) / 1000), p10: r3(pct(a, 0.1) / 1000) } : null; })(),
        affordableRadiusKm: (() => { const a = [].concat(...e.map((x) => x.affordKm)); return { median: median(a), p10: pct(a, 0.1), p90: pct(a, 0.9) }; })(),
        endReachableButUnaffordable: sum((x) => x.rollsEndUnaffordable),
      },
      incomeShare: (() => {
        const b = sum((x) => x.busk), m = sum((x) => x.mission), c = sum((x) => x.city || 0);
        return b + m + c ? { busk: r3(b / (b + m + c)), mission: r3(m / (b + m + c)), city: r3(c / (b + m + c)) } : null;
      })(),
    };
  }
  const bySeed = {};
  const pooled = {};
  kinds.forEach((k) => { pooled[k.key] = []; });
  seeds.forEach((seed) => {
    const ps = [];
    for (let g = 0; g < GAMES; g++) {
      const pair = E.pickPair(net, ctxBase, E.makeRng(seed * 1000003 + g));
      if (!pair) throw new Error('種子 ' + seed + ' 第 ' + g + ' 局配不到起終點');
      ps.push(pair);
    }
    bySeed[seed] = {};
    kinds.forEach((k) => {
      // 做任務／不做任務用同一組起終點與同一個亂數種子，方便直接比較
      const rows = ps.map((p, g) => playOne(p, k.base, seed * 7919 + g, k.cfg));
      pooled[k.key].push(...rows);
      bySeed[seed][k.key] = agg(rows);
    });
  });
  const pooledAgg = {};
  kinds.forEach((k) => { pooledAgg[k.key] = agg(pooled[k.key]); });
  const balanceCurve = {
    name: '仍在進行局的最後已知移動後餘額',
    definition: '步數曲線：每局每步只貢獻該步完成後的一筆餘額。小時曲線：0..24 小時各格末，僅仍在進行的局各自貢獻該時點以前最後一次成功移動後記錄的餘額；同局同小時只計一次，局結束後不再貢獻，超過 24 小時截斷。',
  };
  kinds.forEach((k) => { balanceCurve[k.key] = makeBalanceCurve(pooled[k.key]); });
  const diff = {};
  Object.keys(PLAYERS).forEach((b) => {
    const w = pooledAgg[b + '+任務'], wo = pooledAgg[b + '−任務'];
    diff[b] = {
      missionIncomeMean: w.perGame.missionIncome.mean,
      finalMoneyMedianDelta: r1(w.perGame.finalMoney.median - wo.perGame.finalMoney.median),
      fareSpentMeanDelta: r1(w.perGame.fareSpent.mean - wo.perGame.fareSpent.mean),
      stepsMeanDelta: r1(w.steps.mean - wo.steps.mean),
      hoursMedianDelta: w.hoursMedian != null && wo.hoursMedian != null ? r1(w.hoursMedian - wo.hoursMedian) : null,
      arrivalRateDelta: r1(w.arrivalRate - wo.arrivalRate),
      stepsDelayedByMoneyDelta: w.broke.stepsDelayedByMoney - wo.broke.stepsDelayedByMoney,
    };
  });
  const rewards = missionIndex.list.map((m) => m.reward);
  const uniqRewards = [...new Set(rewards)].sort((a, b) => a - b);
  const report0 = { rewards: uniqRewards, ratio: uniqRewards.map((x) => r1(x / E.BUSK_PAY)) };
  const report = {
    generated_by: 'scripts/simulate-jr-station-stamps.js --economy',
    params: { quizWorst: QUIZ_WORST, quizReward: E.QUIZ_REWARD, quizPaidMax: E.QUIZ_PAID_MAX, gamesPerSeed: GAMES, seeds, pace: PACE, maxGameHours: MAX_GAME_HOURS, missionAccuracy: 0.8, startMoney: E.START_MONEY, buskPerHour: E.BUSK_PAY, fare: '30 + 4 × 公里（四捨五入）', stepLimitKm: E.STEP_LIMIT_KM },
    note: '每種玩家類型各跑「做任務」（+任務：能答就答、答對率 80%）與「不做任務」（−任務：從不作答）兩種策略，起終點與亂數種子相同。走到有城市挑戰的站時，冷卻中以同樣 80% 答對率各答一輪（每題每局一次、答對 300 旅費），兩種策略都會作答，以反映現行規則。' +
      '每步時間＝上一步出發（或開局）到這一步出發：冷卻＝到 cooldownUntil 為止；等旅費＝冷卻已過但擲骰因旅費不足（broke）而延後；離線閒置＝其餘（玩家沒上線）。' +
      'fareLimitedShare＝擲骰當下 200 公里內有「到得了但付不起」的站的比例；affordableRadiusKm＝擲骰當下旅費付得起的最遠路徑公里（上限 200）；affordableShareOfReachable＝200 公里內付得起的站占比（中位）；第一步沒有冷卻，所以每步冷卻平均略低於 1 小時；endReachableButUnaffordable＝終點在 200 公里內卻付不起的擲骰次數。小時一律以 pace=1 真實小時計。',
    missions: { source: missionSource, questions: missionIndex.list.length, rewards: report0.rewards, rewardVsOneHourBusk: report0.ratio },
    cities: cityIndex ? { source: 'exp/jr-station-stamps-data/cities.json', cities: cityIndex.list.length, challenges: cityIndex.challengeById.size, reward: 300, maxPerStation: 600, accuracy: 0.8, bothStrategiesAnswer: true } : null,
    findings: (() => {
      const on = pooledAgg['online+任務'], off = pooledAgg['online−任務'], d3 = pooledAgg['every3h+任務'], dd = pooledAgg['daily+任務'];
      const brokeAll = kinds.reduce((a, k) => a + pooledAgg[k.key].broke.brokeRollAttempts, 0);
      const income = on.perGame.buskIncome.mean + on.perGame.missionIncome.mean + (on.perGame.cityIncome ? on.perGame.cityIncome.mean : 0);
      const completelyBlockedGames = kinds.reduce((a, k) => a + pooledAgg[k.key].broke.gamesWithBrokeWait, 0);
      const stackedKinds = kinds.filter((k) => pooledAgg[k.key].accumulation.gamesEverAbove830Share >= 0.5).map((k) => k.key + '（' + (pooledAgg[k.key].accumulation.gamesEverAbove830Share * 100).toFixed(1) + '%）');
      const pressuredKinds = kinds.filter((k) => pooledAgg[k.key].rolls.affordableShareOfReachable.median < 0.5).map((k) => k.key + '（' + (pooledAgg[k.key].rolls.affordableShareOfReachable.median * 100).toFixed(1) + '%）');
      return [
        '全部 ' + kinds.length + ' 種策略 × ' + seeds.length * GAMES + ' 局共 ' + brokeAll + ' 次因旅費不足擲不了骰；等旅費占等待時數 ' + kinds.map((k) => pooledAgg[k.key].waitShare.waitMoney).reduce((a, b) => Math.max(a, b), 0) * 100 + '%（最大值）。',
        '一直在線（選最近）時每步車資 ' + on.farePerStep + '／' + off.farePerStep + '（做／不做任務），約等於每小時表演 ' + E.BUSK_PAY + '；擲骰時付得起的半徑中位只有 ' + on.rolls.affordableRadiusKm.median + '／' + off.rolls.affordableRadiusKm.median + ' 公里（上限 ' + E.STEP_LIMIT_KM + '），' + (on.rolls.fareLimitedShare * 100).toFixed(1) + '% 的擲骰有到得了卻付不起的站；結束剩餘中位 ' + on.perGame.finalMoney.median + '／' + off.perGame.finalMoney.median + '。',
        '每 3 小時上線者付得起半徑中位 ' + d3.rolls.affordableRadiusKm.median + ' 公里、每日上線者 ' + dd.rolls.affordableRadiusKm.median + ' 公里，剩餘中位 ' + d3.perGame.finalMoney.median + '／' + dd.perGame.finalMoney.median + '：離線補發讓旅費幾乎不構成限制。',
        '任務獎勵 ' + report0.rewards.join('/') + ' ＝表演 ' + report0.ratio.join('/') + ' 小時；城市挑戰每題 300、每站最多 600。一直在線每局平均任務收入 ' + on.perGame.missionIncome.mean + '、城市挑戰收入 ' + on.perGame.cityIncome.mean + '（任務占收入 ' + Math.round((on.perGame.missionIncome.mean / income) * 1000) / 10 + '%，城市占 ' + Math.round((on.perGame.cityIncome.mean / income) * 1000) / 10 + '%），步數 ' + diff.online.stepsMeanDelta + '、時數中位 ' + diff.online.hoursMedianDelta + ' 小時。',
        '堆積判讀：曾超過 830 的局比例 ≥ 50% 的玩家類型：' + (stackedKinds.length ? stackedKinds.join('、') : '無') + '。',
        '旅費限制判讀：(1) 因旅費完全擲不了骰的局數：' + (completelyBlockedGames === 0 ? '0 局，沒有玩家被旅費卡住' : completelyBlockedGames + ' 局') + '；(2) ' + (pressuredKinds.length ? '旅費壓力：能去的範圍被縮小，但仍有下一步可走：' + pressuredKinds.join('、') : '擲骰時付得起的可達站占比中位低於 50% 的玩家類型：無') + '。',
      ];
    })(),
    pooled: pooledAgg,
    missionVsNoMission: diff,
    bySeed,
    balanceCurve,
  };
  fs.mkdirSync(path.dirname(econOut), { recursive: true });
  fs.writeFileSync(econOut, JSON.stringify(report, null, 2) + '\n');

  console.log('旅費平衡報告：pace=' + PACE + '，種子 ' + seeds.join('、') + '，每種子 ' + GAMES + ' 局；起始 ' + E.START_MONEY + '、表演每小時 ' + E.BUSK_PAY + '、任務獎勵 ' + report.missions.rewards.join('/') + '（＝表演 ' + report.missions.rewardVsOneHourBusk.join('/') + ' 小時）');
  const head = ['策略', '到達%', '步數', '表演收入', '任務收入', '城市收入', '小測驗收入', '車資支出', '每步車資', '剩餘中位', '每步冷卻h', '每步等旅費h', '每步離線h', '等旅費占比', '被迫等旅費步(占比)', '限縮擲骰%', '付得起半徑km', '付得起站比'];
  const rowsOut = kinds.map((k) => {
    const a = pooledAgg[k.key];
    return [k.key, a.arrivalRate, a.steps.mean, a.perGame.buskIncome.mean, a.perGame.missionIncome.mean, a.perGame.cityIncome.mean, a.perGame.quizIncome.mean, a.perGame.fareSpent.mean, a.farePerStep, a.perGame.finalMoney.median,
      a.perStepHours.cooldown, a.perStepHours.waitMoney, a.perStepHours.offlineIdle, (a.waitShare.waitMoney * 100).toFixed(2) + '%',
      a.broke.stepsDelayedByMoney + '(' + (a.broke.stepsDelayedByMoneyShare * 100).toFixed(2) + '%)', (a.rolls.fareLimitedShare * 100).toFixed(1), a.rolls.affordableRadiusKm.median, a.rolls.affordableShareOfReachable.median].map(String);
  });
  const w = head.map((h, i) => Math.max(strW(h), ...rowsOut.map((r) => strW(r[i]))));
  const line = (cells) => cells.map((c, i) => c + ' '.repeat(w[i] - strW(c))).join('  ');
  console.log(line(head));
  rowsOut.forEach((r) => console.log(line(r)));
  console.log('做任務 − 不做任務（合併所有種子）：');
  Object.entries(diff).forEach(([b, d]) => console.log('  ' + b.padEnd(8) + ' 任務收入 +' + d.missionIncomeMean + '、剩餘中位 ' + (d.finalMoneyMedianDelta >= 0 ? '+' : '') + d.finalMoneyMedianDelta + '、車資 ' + (d.fareSpentMeanDelta >= 0 ? '+' : '') + d.fareSpentMeanDelta + '、步數 ' + (d.stepsMeanDelta >= 0 ? '+' : '') + d.stepsMeanDelta + '、時數中位 ' + (d.hoursMedianDelta >= 0 ? '+' : '') + d.hoursMedianDelta + '、到達率 ' + (d.arrivalRateDelta >= 0 ? '+' : '') + d.arrivalRateDelta + ' 個百分點'));
  console.log('各種子穩定度（online+任務／online−任務）：');
  seeds.forEach((s) => {
    const a = bySeed[s]['online+任務'], b = bySeed[s]['online−任務'];
    console.log('  seed ' + s + '：表演 ' + a.perGame.buskIncome.mean + '/' + b.perGame.buskIncome.mean + '、任務 ' + a.perGame.missionIncome.mean + '、車資 ' + a.perGame.fareSpent.mean + '/' + b.perGame.fareSpent.mean + '、剩餘中位 ' + a.perGame.finalMoney.median + '/' + b.perGame.finalMoney.median + '、被迫等旅費步 ' + a.broke.stepsDelayedByMoney + '/' + b.broke.stepsDelayedByMoney + '、限縮擲骰 ' + (a.rolls.fareLimitedShare * 100).toFixed(1) + '%/' + (b.rolls.fareLimitedShare * 100).toFixed(1) + '%');
  });
  console.log('仍在進行局的最後已知移動後餘額（+任務；步數前 10 步／小時格末每 3 小時，僅 0..24h；格式：格=平均[中位,P10,P90](局數)，空格為「—」）：');
  const curveValue = (x) => x.mean == null ? '—' : x.mean + '[' + x.median + ',' + x.p10 + ',' + x.p90 + '](' + x.contributionGames + ')';
  ['online+任務', 'every3h+任務', 'daily+任務', 'random+任務'].forEach((key) => {
    const c = balanceCurve[key];
    const steps = c.byStep.slice(0, 10).map((x) => x.step + '=' + curveValue(x)).join(' ');
    const hours = c.byElapsedHour.filter((x) => Number(x.hour) % 3 === 0).map((x) => x.hour + 'h=' + curveValue(x)).join(' ');
    console.log('  ' + key + ' 步 ' + steps);
    console.log('  ' + key + ' 時 ' + hours);
  });
  console.log('重點：');
  report.findings.forEach((f) => console.log('  · ' + f));
  console.log('已寫入 ' + econOut);
}
// 終端機對齊：全形字算兩格
function strW(s) { let n = 0; for (const ch of String(s)) n += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1; return n; }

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
