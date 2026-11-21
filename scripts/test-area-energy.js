#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT, readCsv } = require('./csv-data');
const {
  storyScore,
  landmarkWeight,
  haversineKm,
  averageCentroid,
  bloomReady,
  computeAreaEnergy
} = require('./area-energy');

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL: ' + msg);
    process.exit(1);
  }
}

assert(storyScore('吃,去過') === 8, 'highest tier 去過 beats 吃');
assert(storyScore('渡假,想去') === 5, '想去 scores 5; 渡假 is not a tier');
assert(storyScore('整理') === 3, '整理 scores 3');
assert(storyScore('去過,想去,整理') === 8, 'highest tier only');
assert(storyScore('吃,渡假') === 0, 'non-tier tags score 0');

assert(landmarkWeight(10, 30, true) === 1, 'd ≤ 0.6R → 1');
assert(landmarkWeight(18, 30, true) === 1, 'd = 0.6R → 1');
assert(landmarkWeight(18.1, 30, true) === 0.5, '0.6R < d ≤ R → 0.5');
assert(landmarkWeight(30, 30, true) === 0.5, 'd = R → 0.5');
assert(landmarkWeight(30.1, 30, true) === 0, 'd > R → 0');
assert(landmarkWeight(1, 30, false) === 0, 'cross-country → 0 even if nearby');

assert(bloomReady('weekend', 22, 2, 6, true) === true, 'weekend bloom all gates');
assert(bloomReady('weekend', 21.9, 2, 6, true) === false, 'weekend energy gate');
assert(bloomReady('weekend', 22, 1, 6, true) === false, 'weekend story gate');
assert(bloomReady('weekend', 22, 2, 5, true) === false, 'weekend landmark gate');
assert(bloomReady('weekend', 99, 9, 99, false) === false, 'need 去過 or pocket');
assert(bloomReady('week', 40, 3, 12, true) === true, 'week bloom all gates');
assert(bloomReady('fortnight', 70, 5, 20, true) === true, 'fortnight bloom all gates');
assert(bloomReady('week', 39.9, 3, 12, true) === false, 'week energy gate');

const c = averageCentroid([
  { lat: 24.0, lng: 120.0 },
  { lat: 26.0, lng: 122.0 }
]);
assert(c.lat === 25 && c.lng === 121, 'centroid is the mean of pins');

const taipeiPt = { lat: 25.033, lng: 121.565 };
const hsinchuApprox = { lat: 24.804, lng: 120.968 };
const d = haversineKm(taipeiPt, hsinchuApprox);
assert(d > 60 && d < 90, 'Hsinchu–Taipei haversine should be ~70–80km, got ' + d);

const stories = readCsv('stories.csv');
const landmarks = readCsv('landmarks.csv');
const areasSeed = JSON.parse(fs.readFileSync(path.join(ROOT, 'exp', 'areas.json'), 'utf8'));
const storyMaps = JSON.parse(fs.readFileSync(path.join(ROOT, 'exp', 'story_areas.json'), 'utf8'));
const energyJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'exp', 'area_energy.json'), 'utf8'));

assert(energyJson.version === 'v0.2', 'energy json version');
assert(energyJson.do_not_merge === true, 'energy json must say do_not_merge');
assert(energyJson.mark_only === true, 'energy json is mark-only');
assert(stories.some((s) => String(s.story_id) === '1028' && s.visibility === 'public'), 'S1028 must be public on master');
assert(energyJson.areas.some((a) => a.id === 'fr-nantes'), 'fr-nantes must be seeded from S1028');

const ids = energyJson.areas.map((a) => a.id).sort();
assert(
  ids.join(',') === 'fr-nantes,jp-makuhari,jp-tokyo,tw-hsinchu,tw-taipei,tw-yangmingshan',
  'six seed areas (added tw-taipei, jp-tokyo on 2026-11-21)'
);

const recomputed = computeAreaEnergy({
  areas: areasSeed.areas,
  storyMaps: storyMaps.stories,
  stories,
  landmarks
});

recomputed.forEach((area) => {
  const frozen = energyJson.areas.find((a) => a.id === area.id);
  assert(frozen, 'missing frozen area ' + area.id);
  ['weekend', 'week', 'fortnight'].forEach((flower) => {
    const a = area.flowers[flower];
    const b = frozen.flowers[flower];
    assert(a.energy === b.energy, area.id + ' ' + flower + ' energy drift');
    assert(a.story_count === b.story_count, area.id + ' ' + flower + ' story_count drift');
    assert(a.landmark_count === b.landmark_count, area.id + ' ' + flower + ' landmark_count drift');
    assert(a.bloom_ready === b.bloom_ready, area.id + ' ' + flower + ' bloom drift');
    assert(a.radius_km === b.radius_km, area.id + ' ' + flower + ' radius drift');
  });
});

const hsinchu = energyJson.areas.find((a) => a.id === 'tw-hsinchu');
const yangming = energyJson.areas.find((a) => a.id === 'tw-yangmingshan');
const makuhari = energyJson.areas.find((a) => a.id === 'jp-makuhari');
const nantes = energyJson.areas.find((a) => a.id === 'fr-nantes');
const taipei = energyJson.areas.find((a) => a.id === 'tw-taipei');
const tokyo = energyJson.areas.find((a) => a.id === 'jp-tokyo');

assert(hsinchu.stories.length === 1 && hsinchu.stories[0].story_id === '1024', 'S1024 → tw-hsinchu');
// 2026-11-21: 人工補 S100132〈陽明山巫雲山莊半日〉→ tw-yangmingshan (second story in this area).
assert(yangming.stories.length === 2, 'Yangmingshan now has 2 stories (1025 + 100132)');
assert(yangming.stories.some((s) => s.story_id === '1025') && yangming.stories.some((s) => s.story_id === '100132'),
  'S1025 and S100132 → tw-yangmingshan');
assert(makuhari.stories.length === 1 && makuhari.stories[0].story_id === '1027', 'S1027 → jp-makuhari');
assert(nantes.stories.length === 1 && nantes.stories[0].story_id === '1028', 'S1028 → fr-nantes');
// 2026-11-21: 新開台北、東京兩區，人工收錄明確屬於該區的已公開故事。
assert(taipei.stories.length === 1 && taipei.stories[0].story_id === '100039', 'S100039 → tw-taipei');
assert(taipei.country === 'tw', 'Taipei country is tw');
const tokyoIds = tokyo.stories.map((s) => s.story_id).sort().join(',');
assert(tokyoIds === '100036,100088,100099,100102,100166,100223,100243',
  'Tokyo收錄七篇已公開東京都故事，got ' + tokyoIds);
assert(tokyo.country === 'jp', 'Tokyo country is jp');
assert(tokyo.stories.every((s) => s.score === 5), 'Tokyo seven stories are all 想去 (score 5)');
assert(hsinchu.stories[0].score === 8, 'S1024 去過 = 8');
assert(makuhari.stories[0].score === 5, 'S1027 想去 = 5');
assert(nantes.stories[0].score === 5, 'S1028 想去 = 5');
assert(nantes.stories[0].pocket === true, 'S1028 is pocket-style 想去地景');
assert(nantes.country === 'fr', 'Nantes country is fr');
assert(nantes.centroid.lat === 47.203462 && nantes.centroid.lng === -1.569861,
  'Nantes centroid is mean of landmarks 495–499, got ' + JSON.stringify(nantes.centroid));

// Frozen v0.2 snapshot after the 2026-11-21 hand-mapping (rule constants unchanged;
// energies move because more published pins now fall inside same-country radii).
assert(hsinchu.flowers.weekend.energy === 13, 'Hsinchu weekend = 8 + 5 own pins');
assert(hsinchu.flowers.weekend.story_count === 1, 'Hsinchu story count');
assert(hsinchu.flowers.weekend.landmark_count === 5, 'Hsinchu weekend landmarks stay local');
assert(hsinchu.flowers.week.landmark_count === 23, 'Hsinchu week now picks up Taipei/Yangmingshan pins');
assert(hsinchu.flowers.week.energy === 22, 'Hsinchu week recomputed');
assert(hsinchu.flowers.fortnight.landmark_count === 23, 'Hsinchu fortnight same-country pins');
assert(hsinchu.flowers.fortnight.energy === 31, 'Hsinchu fortnight recomputed');

assert(yangming.flowers.weekend.energy === 31, 'Yangmingshan weekend recomputed (8 + 5 story + nearby Taipei pins)');
assert(yangming.flowers.weekend.story_count === 2, 'Yangmingshan weekend 2 stories');
assert(yangming.flowers.weekend.landmark_count === 18, 'Yangmingshan weekend landmarks');
assert(yangming.flowers.weekend.bloom_ready === true,
  'Yangmingshan weekend now blooms (去過 + 2 stories + ≥6 pins + E≥22)');
assert(yangming.flowers.week.energy === 33.5, 'Yangmingshan week recomputed');
assert(yangming.flowers.fortnight.energy === 36, 'Yangmingshan fortnight recomputed');

assert(makuhari.flowers.weekend.energy === 19.5, 'Makuhari weekend recomputed (Tokyo pins are same-country jp)');
assert(makuhari.flowers.week.energy === 35, 'Makuhari week recomputed');
assert(makuhari.flowers.fortnight.energy === 37, 'Makuhari fortnight recomputed');
assert(makuhari.flowers.weekend.landmark_count === 25, 'Makuhari weekend now sees nearby Tokyo pins');
assert(makuhari.has_been_or_pocket === false, 'Makuhari has 想去, not 去過/pocket');
assert(nantes.has_been_or_pocket === true, 'Nantes pocket-style satisfies 去過-or-pocket gate');

assert(taipei.flowers.weekend.energy === 23 && taipei.flowers.weekend.landmark_count === 18, 'Taipei weekend snapshot');
assert(taipei.flowers.week.energy === 25.5, 'Taipei week snapshot');
assert(taipei.flowers.fortnight.energy === 28, 'Taipei fortnight snapshot');
assert(taipei.has_been_or_pocket === false, 'Taipei only 想去, no 去過/pocket');

assert(tokyo.flowers.weekend.energy === 60.5 && tokyo.flowers.weekend.landmark_count === 26, 'Tokyo weekend snapshot');
assert(tokyo.flowers.week.energy === 66.5 && tokyo.flowers.week.story_count === 7, 'Tokyo week snapshot');
assert(tokyo.flowers.fortnight.energy === 67, 'Tokyo fortnight snapshot');
assert(tokyo.has_been_or_pocket === false,
  'Tokyo seven stories are all 想去 → cannot auto-bloom; demo flower uses manual override');

// Nantes stays fully local; nothing new within France.
['weekend', 'week', 'fortnight'].forEach((flower) => {
  assert(nantes.flowers[flower].energy === 10, 'Nantes ' + flower + ' = 5 + 5 own pins');
  assert(nantes.flowers[flower].story_count === 1, 'Nantes ' + flower + ' story count');
  assert(nantes.flowers[flower].landmark_count === 5, 'Nantes ' + flower + ' landmarks stay local');
  assert(nantes.flowers[flower].bloom_ready === false, 'Nantes ' + flower + ' not bloom_ready');
  assert(hsinchu.flowers[flower].bloom_ready === false, 'Hsinchu ' + flower + ' not bloom_ready');
  assert(makuhari.flowers[flower].bloom_ready === false, 'Makuhari ' + flower + ' not bloom_ready');
  // Tokyo has the highest energy but all-想去 → no auto-bloom on any flower.
  assert(tokyo.flowers[flower].bloom_ready === false, 'Tokyo ' + flower + ' not auto-bloom (no 去過/pocket)');
});
// Yangmingshan auto-blooms only at weekend; week/fortnight still miss a gate.
assert(yangming.flowers.week.bloom_ready === false, 'Yangmingshan week not yet bloom_ready');
assert(yangming.flowers.fortnight.bloom_ready === false, 'Yangmingshan fortnight not yet bloom_ready');

const nantesPins = landmarks.filter((l) => String(l.story_id) === '1028');
assert(nantesPins.length === 5, 'S1028 has 5 landmarks');
['495', '496', '497', '498', '499'].forEach((id) => {
  assert(nantesPins.some((l) => String(l.landmark_id) === id), 'S1028 missing landmark ' + id);
});

assert(hsinchu.has_been_or_pocket === true, 'Hsinchu has 去過');
assert(yangming.has_been_or_pocket === true, 'Yangmingshan has 去過');

const html = fs.readFileSync(path.join(ROOT, 'exp', 'flower-energy.html'), 'utf8');
assert(html.includes('area_energy.json'), 'page loads exp/area_energy.json');
assert(html.includes('fr-nantes'), 'page keeps fr-nantes as an internal id');
assert(/bloom_ready|bloom-ready/.test(html), 'page still reads bloom_ready from JSON');
assert(html.includes('區域能量試算（實驗）'), 'page title is Traditional Chinese');
assert(html.includes('可以開花（草稿）'), 'bloom mark uses 可以開花（草稿）');
assert(html.includes('長週末花') && html.includes('一週花') && html.includes('兩週花'),
  'flower types use 長週末花／一週花／兩週花');
assert(html.includes('故事篇數') && html.includes('地圖釘點') && html.includes('涵蓋範圍'),
  'counts use 故事篇數／地圖釘點／涵蓋範圍');
assert(html.includes('怎麼算'), 'formula is collapsed under 怎麼算');
assert(!html.includes('bloom_ready ·') && !html.includes('not bloom_ready'),
  'English bloom_ready must not be user-facing');
assert(!/auto-publish|自動發布/.test(html) || /不自動|never auto-publish|不會自動/.test(html),
  'page must not auto-publish collections');

const mapHtml = fs.readFileSync(path.join(ROOT, 'exp', 'map-flower.html'), 'utf8');
assert(mapHtml.includes('area_energy.json'), 'map page loads exp/area_energy.json');
assert(mapHtml.includes('區域能量地圖（實驗）'), 'map page title is Traditional Chinese');
assert(mapHtml.includes('新竹') && mapHtml.includes('陽明山') && mapHtml.includes('幕張') && mapHtml.includes('南特'),
  'map page uses 新竹／陽明山／幕張／南特');
assert(mapHtml.includes('長週末花') && mapHtml.includes('一週花') && mapHtml.includes('兩週花'),
  'map page flower types use 長週末花／一週花／兩週花');
assert(mapHtml.includes('可以開花（草稿）'), 'map page bloom mark uses 可以開花（草稿）');
assert(mapHtml.includes('flower-energy.html'), 'map page links to exp/flower-energy.html');
assert(mapHtml.includes('#E8A838') && mapHtml.includes('#5B8C5A') && mapHtml.includes('#4A90A4') && mapHtml.includes('#C45C6A'),
  'map page uses locked halo fill colors');
assert(mapHtml.includes('WEEK_RADIUS_KM = 80'), 'map halo is the single 一週花 80km radius');
assert(mapHtml.includes('0.12 + 0.43'), 'map fillOpacity = 0.12 + 0.43 * max_progress');
assert(mapHtml.includes('min(') && mapHtml.includes('story_count') && mapHtml.includes('landmark_count'),
  'progress uses min of energy / stories / landmarks');
assert(!/radius_km: 30[\s\S]*radius_km: 80[\s\S]*radius_km: 200/.test(mapHtml) || mapHtml.includes('Do NOT draw three rings'),
  'map page documents a single halo, not three rings');
assert(mapHtml.includes("'區域能量'") && mapHtml.includes("'故事釘點'"),
  'map page has toggleable 區域能量 / 故事釘點 layers');
assert(mapHtml.includes('areaLayer.addTo(map)') && mapHtml.includes('storyLayer.addTo(map)'),
  'this exp page turns 區域能量 and 故事釘點 ON by default');

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const blogHtml = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8');
assert(!/exp\//.test(indexHtml), 'homepage must not link into exp/');
assert(!/exp\//.test(blogHtml), 'blog.html must not link into exp/');
assert(!/flower-energy/.test(indexHtml), 'homepage must not mention flower-energy');
assert(!/flower-energy/.test(blogHtml), 'blog.html must not mention flower-energy');
assert(!/map-flower/.test(indexHtml), 'homepage must not mention map-flower');
assert(!/map-flower/.test(blogHtml), 'blog.html must not mention map-flower');

console.log('OK: v0.2 area-flower energy checks passed');
energyJson.areas.forEach((area) => {
  const parts = ['weekend', 'week', 'fortnight'].map((k) => {
    const f = area.flowers[k];
    return k + '=' + f.energy + (f.bloom_ready ? '*' : '');
  });
  console.log('  ' + area.id + ' ' + parts.join(' '));
});
