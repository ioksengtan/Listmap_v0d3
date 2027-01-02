#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, buildStaticPayload, normalizeStoryTags } = require('./csv-data');
const { siteAuthor } = require('./site-config');

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL: ' + msg);
    process.exit(1);
  }
}

function normalizeNewlines(value) {
  return String(value).replace(/\r\n/g, '\n');
}

const payload = buildStaticPayload();
assert(payload.stories.length > 0, 'expected stories');
assert(payload.landmarks.length > 0, 'expected landmarks');

const s1010 = payload.stories.find(s => s.story_id === '1010');
assert(s1010, 'story 1010 missing');
assert(/交通/.test(s1010.title), 'story 1010 title');
assert(s1010.author, 'story 1010 author');

const lm1010 = payload.landmarks.filter(l => l.story_id === '1010');
assert(lm1010.length >= 2, 'story 1010 landmarks');
assert(lm1010.every(l => l.lat && l.lng), 'story 1010 coords');

const s258 = payload.stories.find(s => s.story_id === '258');
assert(s258, 'story 258 missing');
assert(payload.landmarks.some(l => l.story_id === '258'), 'story 258 landmarks');

const col101 = payload.collections.find(c => c.collection_id === '101');
assert(col101, 'collection 101 missing');

const blogJs = fs.readFileSync(path.join(ROOT, 'js', 'blog.js'), 'utf8');
assert(!/appUrl\s*=\s*'\/api'/.test(blogJs), 'blog.js still hardcodes /api');
assert(!/\$\.get\(\s*appUrl/.test(blogJs), 'blog.js still $.get(appUrl)');

const indexJs = fs.readFileSync(path.join(ROOT, 'js', 'index.js'), 'utf8');
assert(!/appUrl\s*=\s*'\/api'/.test(indexJs), 'index.js still hardcodes /api');
assert(indexJs.includes('ListmapData'), 'index.js should use ListmapData');

const s1024 = payload.stories.find(s => s.story_id === '1024');
assert(s1024, 'story 1024 missing');
assert(s1024.title === '新竹牛肉麵五選', 'story 1024 title');
assert(s1024.author === siteAuthor(), 'story 1024 author');
assert(s1024.tags === '吃,去過', 'story 1024 tags must be 吃,去過 (quoted CSV field)');
assert(s1024.visibility === 'public', 'story 1024 visibility must stay public (not shifted by unquoted tags)');
assert(s1024.thumbnail === '', 'story 1024 thumbnail must stay empty');
assert(s1024.avatar === '', 'story 1024 avatar must stay empty');
assert(!payload.stories.some(s => s.story_id === '1022' || s.story_id === '1023'), 'S1022/S1023 should not be added');

const lm1024 = payload.landmarks.filter(l => l.story_id === '1024');
assert(lm1024.length === 5, 'story 1024 should have 5 landmarks');
['475', '476', '477', '478', '479'].forEach(id => {
  const lm = lm1024.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1024');
  assert(lm.lat && lm.lng, 'landmark ' + id + ' coords');
});
assert(lm1024.find(l => l.landmark_id === '476').name === '璽子牛肉麵', '璽子 spelling');
assert(lm1024.find(l => l.landmark_id === '475').content.includes('城隍廟'), '城隍廟 in 475 content');
assert(lm1024.find(l => l.landmark_id === '475').content.includes('清燉'), '清燉 in 475 content');

const s1025 = payload.stories.find(s => s.story_id === '1025');
assert(s1025, 'story 1025 missing');
assert(s1025.title === '陽明山：住一晚，走兩天', 'story 1025 title');
assert(s1025.author === siteAuthor(), 'story 1025 author');
assert(s1025.where === 'Yangmingshan', 'story 1025 where');
assert(s1025.tags === '去過,渡假', 'story 1025 tags must be 去過,渡假 (quoted CSV field)');
assert(s1025.visibility === 'public', 'story 1025 visibility must stay public (not shifted by unquoted tags)');
assert(s1025.thumbnail === '', 'story 1025 thumbnail must stay empty');
assert(s1025.avatar === '', 'story 1025 avatar must stay empty');

const lm1025 = payload.landmarks.filter(l => l.story_id === '1025');
assert(lm1025.length === 6, 'story 1025 should have 6 landmarks');
const lm1025Expected = {
  '480': { name: '陽明山天籟渡假酒店', content: '新北市金山區名流路1-7號。渡假健身基地。弱酸泉。' },
  '481': { name: '七星山主峰', content: '週六。從小油坑上。' },
  '482': { name: '小油坑', content: '週六停車與登山口。短陡、噴氣孔。' },
  '483': { name: '金包里城門', content: '週日魚路北段。' },
  '484': { name: '憨丙厝地', content: '魚路北段。補草鞋遺跡。' },
  '485': { name: '上磺溪停車場', content: '魚路北段近金山側。' }
};
Object.keys(lm1025Expected).forEach(id => {
  const lm = lm1025.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1025');
  assert(lm.lat && lm.lng, 'landmark ' + id + ' coords');
  assert(lm.name === lm1025Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1025Expected[id].content, 'landmark ' + id + ' PM content');
});

const blogHtml = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8');
assert(/id="blog-story-list"/.test(blogHtml), 'blog.html needs the dynamic story-list container');
assert(/function renderBlogStoryList/.test(blogJs), 'blog.js should render the blog story list dynamically');
assert(blogJs.includes("'stories/' + sid + '.html'"), 'blog story cards should link to per-story URLs');
assert(/function blogOpenStory/.test(blogJs), 'blog.js should define blogOpenStory for in-page navigation');
const m1024 = blogHtml.match(/data-story-id="1024"[\s\S]*?<\/section>/);
assert(m1024, 'blog.html missing story 1024 section');
assert(!/javascript:zoomto/.test(m1024[0]), 'story 1024 must not use javascript:zoomto');
assert((m1024[0].match(/class="map-place-link"/g) || []).length >= 5, 'story 1024 place links');
const m1025 = blogHtml.match(/data-story-id="1025"[\s\S]*?<\/section>/);
assert(m1025, 'blog.html missing story 1025 section');
assert(!/javascript:zoomto/.test(m1025[0]), 'story 1025 must not use javascript:zoomto');
assert(!/\/api/.test(m1025[0]), 'story 1025 must not call /api');
assert((m1025[0].match(/class="map-place-link"/g) || []).length >= 9, 'story 1025 place links');
['480', '481', '482', '483', '484', '485'].forEach(id => {
  assert(m1025[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1025 section landmark ' + id);
});
assert(m1025[0].includes('補口氣——以前過路人在這補草鞋'), 'story 1025 keeps 憨丙厝地 補草鞋 line');

const s1027 = payload.stories.find(s => s.story_id === '1027');
assert(s1027, 'story 1027 missing');
assert(s1027.title === '東京桌上遊戲市集：怎麼住幕張、哪天充電（2026 秋）', 'story 1027 title');
assert(s1027.author === siteAuthor(), 'story 1027 author');
assert(s1027.where === 'Makuhari', 'story 1027 where');
assert(s1027.tags === '渡假,想去', 'story 1027 tags must be 渡假,想去 (quoted CSV field)');
assert(s1027.visibility === 'public', 'story 1027 visibility must stay public (not shifted by unquoted tags)');
assert(s1027.thumbnail === '', 'story 1027 thumbnail must stay empty');
assert(s1027.avatar === '', 'story 1027 avatar must stay empty');

const lm1027 = payload.landmarks.filter(l => l.story_id === '1027');
assert(lm1027.length === 4, 'story 1027 should have 4 landmarks');
const lm1027Expected = {
  '491': { name: '幕張メッセ', content: 'ゲームマーケット2026秋會場。展示ホール1–5。不是Big Sight。不畫攤位。', lat: '35.6473', lng: '140.0347' },
  '492': { name: '海浜幕張駅', content: '住宿軸。可10/16先住。メッセ步行約5分。', lat: '35.6487', lng: '140.0415' },
  '493': { name: '幕張海浜公園', content: '充電。走或騎。展後降音量。', lat: '35.6454', lng: '140.0419' },
  '494': { name: '幕張温泉 湯楽の里', content: '充電。美浜区／JFA夢フィールド。試遊後泡湯。', lat: '35.6360', lng: '140.0396' }
};
Object.keys(lm1027Expected).forEach(id => {
  const lm = lm1027.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1027');
  assert(lm.lat === lm1027Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1027Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1027Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1027Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1027.find(l => l.landmark_id === '494').content.includes('美浜区／JFA夢フィールド'), '494 uses PM JFA copy, not 美浜区美浜26');
assert(!lm1027.find(l => l.landmark_id === '494').content.includes('美浜区美浜26'), '494 must not keep CC 美浜区美浜26');
assert(lm1027.find(l => l.landmark_id === '491').link === 'https://www.gamemarket.jp/gamemarket/2026a', '491 official link');
assert(lm1027.find(l => l.landmark_id === '494').link === 'https://www.yurakirari.com/makuhari/', '494 yurakirari link');

const m1027 = blogHtml.match(/data-story-id="1027"[\s\S]*?<\/section>/);
assert(m1027, 'blog.html missing story 1027 section');
assert(!/javascript:zoomto/.test(m1027[0]), 'story 1027 must not use javascript:zoomto');
assert(!/\/api/.test(m1027[0]), 'story 1027 must not call /api');
assert((m1027[0].match(/class="map-place-link"/g) || []).length === 4, 'story 1027 place links');
['491', '492', '493', '494'].forEach(id => {
  assert(m1027[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1027 section landmark ' + id);
});
assert(m1027[0].includes('data-landmark="492"') && m1027[0].includes('海浜幕張'), 'story 1027 station link says 海浜幕張');
assert(m1027[0].includes('幕張，不做新宿來回的傻事'), 'story 1027 heading: stay in Makuhari, not Shinjuku commutes');
assert(m1027[0].includes('兩天在會場，留一天給雙腿'), 'story 1027 heading: two hall days plus a day for the legs');
assert(m1027[0].includes('先把床找好'), 'story 1027 heading: check in first');
assert(!/javascript:zoomto/.test(m1027[0]), 'story 1027 no zoomto');
assert(blogJs.includes('zoomToLandmarkId'), 'blog.js should zoom from static landmark JSON');
assert(/function initBlogMap/.test(blogJs), 'blog.js should define initBlogMap');
assert(blogJs.includes('initBlogMap()'), 'blog.js should call initBlogMap');
assert(!/\binitMap\s*\(/.test(blogJs), 'blog.js must not call map.js initMap');
assert(blogJs.includes('tile.openstreetmap.org'), 'blog map must use OSM tiles');
assert(/scrollWheelZoom:\s*true/.test(blogJs), 'blog map must allow wheel zoom');
assert(!/L\.CRS\.Simple/.test(blogJs), 'blog.js must not use Simple CRS');
assert(!/mapbox/i.test(blogJs), 'blog.js must not use Mapbox tiles');

const mapJs = fs.readFileSync(path.join(ROOT, 'js', 'map.js'), 'utf8');
assert(/function pngMap/.test(mapJs), 'map.js pngMap should remain for non-blog pages');
assert(/crs:\s*L\.CRS\.Simple/.test(mapJs), 'map.js pngMap should keep Simple CRS');
assert(/function initMap/.test(mapJs), 'map.js initMap should remain for non-blog pages');

const s1028 = payload.stories.find(s => s.story_id === '1028');
assert(s1028, 'story 1028 missing');
assert(s1028.title === '南特造船廠裡，有隻會走路的大象', 'story 1028 title');
assert(s1028.author === siteAuthor(), 'story 1028 author');
assert(s1028.where === 'Nantes', 'story 1028 where');
assert(s1028.tags === '想去', 'story 1028 tags must be single token 想去');
assert(s1028.visibility === 'public', 'story 1028 visibility must stay public (not shifted by tags)');
assert(s1028.thumbnail === '', 'story 1028 thumbnail must stay empty');
assert(s1028.avatar === '', 'story 1028 avatar must stay empty');
assert(s1028.created_at === '2026-09-05', 'story 1028 created_at');

const lm1028 = payload.landmarks.filter(l => l.story_id === '1028');
assert(lm1028.length === 5, 'story 1028 should have 5 landmarks');
const lm1028Expected = {
  '495': { name: "Les Machines de l'Île", content: '主針。Parc des Chantiers。大象停Voyage窗見正文。', lat: '47.206472', lng: '-1.564297' },
  '496': { name: 'Les Anneaux', content: '河岸環（Buren & Bouchain）。', lat: '47.20194', lng: '-1.57278' },
  '497': { name: 'Hangar à Bananes', content: 'Quai des Antilles／Hangar 21。座標對齊 WP 47°12′02″N 1°34′23″W。', lat: '47.20056', lng: '-1.57306' },
  '498': { name: 'Grue Titan grise', content: '灰起重機。勿與園區黃 Titan 混淆。', lat: '47.19917', lng: '-1.57389' },
  '499': { name: "Mémorial de l'abolition", content: '北岸。過橋。', lat: '47.20917', lng: '-1.56528' }
};
Object.keys(lm1028Expected).forEach(id => {
  const lm = lm1028.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1028');
  assert(lm.lat === lm1028Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1028Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1028Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1028Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1028.find(l => l.landmark_id === '495').link === 'https://www.lesmachines-nantes.fr/', '495 official link');

const m1028 = blogHtml.match(/data-story-id="1028"[\s\S]*?<\/section>/);
assert(m1028, 'blog.html missing story 1028 section');
assert(!/javascript:zoomto/.test(m1028[0]), 'story 1028 must not use javascript:zoomto');
assert(!/\/api/.test(m1028[0]), 'story 1028 must not call /api');
assert((m1028[0].match(/class="map-place-link"/g) || []).length === 6, 'story 1028 place links');
['495', '496', '497', '498', '499'].forEach(id => {
  assert(m1028[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1028 section landmark ' + id);
});
assert(m1028[0].includes('data-landmark="495"') && m1028[0].includes("Les Machines de l'Île"), 'story 1028 machines link');
assert(m1028[0].includes('Grand Éléphant'), 'story 1028 Grand Éléphant link text');
assert(m1028[0].includes('Les Anneaux'), 'story 1028 Anneaux');
assert(m1028[0].includes('Hangar à Bananes'), 'story 1028 Hangar');
assert(m1028[0].includes('Grue Titan grise'), 'story 1028 grey Titan');
assert(m1028[0].includes("Mémorial de l'abolition"), 'story 1028 memorial');

const s1029 = payload.stories.find(s => s.story_id === '1029');
assert(s1029, 'story 1029 missing');
assert(s1029.title === '福隆：住一晚，騎舊草嶺', 'story 1029 title');
assert(s1029.author === siteAuthor(), 'story 1029 author');
assert(s1029.where === 'Fulong', 'story 1029 where');
assert(s1029.tags === '渡假,想去', 'story 1029 tags must be 渡假,想去 (quoted CSV field)');
assert(s1029.visibility === 'public', 'story 1029 visibility must stay public (not shifted by unquoted tags)');
assert(s1029.thumbnail === '', 'story 1029 thumbnail must stay empty');
assert(s1029.avatar === '', 'story 1029 avatar must stay empty');
assert(s1029.created_at === '2026-09-05', 'story 1029 created_at');

const lm1029 = payload.landmarks.filter(l => l.story_id === '1029');
assert(lm1029.length === 6, 'story 1029 should have 6 landmarks');
const lm1029Expected = {
  '500': { name: '福隆車站', content: '樞紐／便當／站前租車群（約估座標）。', lat: '25.0159', lng: '121.9447' },
  '501': { name: '舊草嶺隧道北口', content: '制天險。觀光署 121.95834／25.003945。', lat: '25.003945', lng: '121.95834' },
  '502': { name: '舊草嶺隧道南口', content: '白雲飛處／石城端。軌跡約值，非單頁官方點。', lat: '24.983971', lng: '121.955542' },
  '503': { name: '福隆遊客中心／海水浴場', content: '內河外海；沙岸練游（海泳季約5/1–10/20、戒護至17:00）。', lat: '25.017177', lng: '121.94255' },
  '504': { name: '龍門吊橋', content: '西側短脊；接龍門—鹽寮。觀光開放資料。', lat: '25.02277', lng: '121.93545' },
  '505': { name: '福容大飯店福隆', content: '過夜極。貼浴場／沙嘴；海洋溫泉收腿。官網 fullon-hotels。', lat: '25.019018', lng: '121.943771' }
};
Object.keys(lm1029Expected).forEach(id => {
  const lm = lm1029.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1029');
  assert(lm.lat === lm1029Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1029Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1029Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1029Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1029.find(l => l.landmark_id === '501').link === 'https://www.necoast-nsa.gov.tw/Attraction-Content.aspx?a=197&l=1', '501 official link');
assert(lm1029.find(l => l.landmark_id === '503').link === 'https://www.fullon-hotels.com.tw/fl/tw/fac-detail/fullonbeach/', '503 beach link');
assert(lm1029.find(l => l.landmark_id === '505').link === 'https://www.fullon-hotels.com.tw/fl/tw/', '505 Fullon link');

const m1029 = blogHtml.match(/data-story-id="1029"[\s\S]*?<\/section>/);
assert(m1029, 'blog.html missing story 1029 section');
assert(!/javascript:zoomto/.test(m1029[0]), 'story 1029 must not use javascript:zoomto');
assert(!/\/api/.test(m1029[0]), 'story 1029 must not call /api');
assert((m1029[0].match(/class="map-place-link"/g) || []).length === 11, 'story 1029 place links');
['500', '501', '502', '503', '504', '505'].forEach(id => {
  assert(m1029[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1029 section landmark ' + id);
});
assert(/data-landmark="501"[^>]*>舊草嶺隧道</.test(m1029[0]), 'story 1029 intro 舊草嶺隧道 maps to 501');
assert(m1029[0].includes('data-landmark="500"') && m1029[0].includes('福隆車站'), 'story 1029 station link');
assert(m1029[0].includes('data-landmark="501"') && m1029[0].includes('北口'), 'story 1029 north mouth');
assert(m1029[0].includes('data-landmark="502"') && m1029[0].includes('南口'), 'story 1029 south mouth');
assert(m1029[0].includes('data-landmark="503"') && m1029[0].includes('遊客中心'), 'story 1029 visitor centre');
assert(m1029[0].includes('海水浴場'), 'story 1029 beach');
assert(m1029[0].includes('data-landmark="504"') && m1029[0].includes('龍門吊橋'), 'story 1029 Longmen');
assert(m1029[0].includes('data-landmark="505"') && m1029[0].includes('福容'), 'story 1029 Fullon');

const s1030 = payload.stories.find(s => s.story_id === '1030');
assert(s1030, 'story 1030 missing');
assert(s1030.title === '秋芳洞：地下十七度，電梯上去是台地', 'story 1030 title');
assert(s1030.author === siteAuthor(), 'story 1030 author');
assert(s1030.where === 'Akiyoshido', 'story 1030 where');
assert(s1030.tags === '想去', 'story 1030 tags must be single token 想去');
assert(s1030.visibility === 'public', 'story 1030 visibility must stay public (not shifted by tags)');
assert(s1030.thumbnail === '', 'story 1030 thumbnail must stay empty');
assert(s1030.avatar === '', 'story 1030 avatar must stay empty');
assert(s1030.created_at === '2026-09-05', 'story 1030 created_at');

const lm1030 = payload.landmarks.filter(l => l.story_id === '1030');
assert(lm1030.length === 5, 'story 1030 should have 5 landmarks');
const lm1030Expected = {
  '506': { name: '秋芳洞正面入口', content: '主針。觀光起點。座標 Wikidata 二次。', lat: '34.2281', lng: '131.3035' },
  '507': { name: '百枚皿', content: '洞內主景；精確點未知，暫釘入口區。', lat: '34.2281', lng: '131.3035' },
  '508': { name: '黃金柱', content: '洞內象徵石柱（黄金柱）；精確點未知，暫釘入口區。', lat: '34.2281', lng: '131.3035' },
  '509': { name: '冒険コース', content: '青天井支線；＋300円、租手電筒。不是未公開探洞。', lat: '34.2281', lng: '131.3035' },
  '510': { name: 'カルスト展望台', content: '地上台地對照；約值。電梯口再走約5–10分。', lat: '34.236', lng: '131.308' }
};
Object.keys(lm1030Expected).forEach(id => {
  const lm = lm1030.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1030');
  assert(lm.lat === lm1030Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1030Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1030Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1030Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1030.find(l => l.landmark_id === '506').link === 'https://karusuto.com/spot/akiyoshido/', '506 official link');
assert(lm1030.find(l => l.landmark_id === '509').link === 'https://caving.karusuto.com/html/adventure.html', '509 adventure link');
assert(lm1030.find(l => l.landmark_id === '510').link === 'https://karusuto.com/spot/akiyoshidai/', '510 plateau link');

const m1030 = blogHtml.match(/data-story-id="1030"[\s\S]*?<\/section>/);
assert(m1030, 'blog.html missing story 1030 section');
assert(!/javascript:zoomto/.test(m1030[0]), 'story 1030 must not use javascript:zoomto');
assert(!/\/api/.test(m1030[0]), 'story 1030 must not call /api');
assert((m1030[0].match(/class="map-place-link"/g) || []).length === 5, 'story 1030 place links');
['506', '507', '508', '509', '510'].forEach(id => {
  assert(m1030[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1030 section landmark ' + id);
});
assert(/data-landmark="506"[^>]*data-zoom="13"[^>]*>秋芳洞正面入口</.test(m1030[0]), 'story 1030 intro entrance maps to 506 zoom 13');
assert(/data-landmark="507"[^>]*data-zoom="16"[^>]*>百枚皿</.test(m1030[0]), 'story 1030 百枚皿 maps to 507 zoom 16');
assert(/data-landmark="508"[^>]*data-zoom="16"[^>]*>黃金柱</.test(m1030[0]), 'story 1030 黃金柱 maps to 508 zoom 16');
assert(/data-landmark="509"[^>]*data-zoom="16"[^>]*>冒険コース</.test(m1030[0]), 'story 1030 冒険コース maps to 509');
assert(/data-landmark="510"[^>]*data-zoom="15"[^>]*>カルスト展望台</.test(m1030[0]), 'story 1030 展望台 maps to 510 zoom 15');
assert(fs.existsSync(path.join(ROOT, 'stories', '1030.html')), 'compile-data must generate stories/1030.html');

const s1031 = payload.stories.find(s => s.story_id === '1031');
assert(s1031, 'story 1031 missing');
assert(s1031.title === '越生：黒山園釣烤，順路三座瀑布', 'story 1031 title');
assert(s1031.author === siteAuthor(), 'story 1031 author');
assert(s1031.where === 'Ogose', 'story 1031 where');
assert(s1031.tags === '想去', 'story 1031 tags must be single token 想去');
assert(s1031.visibility === 'public', 'story 1031 visibility must stay public (not shifted by tags)');
assert(s1031.thumbnail === '', 'story 1031 thumbnail must stay empty');
assert(s1031.avatar === '', 'story 1031 avatar must stay empty');
assert(s1031.created_at === '2026-09-06', 'story 1031 created_at');

const lm1031 = payload.landmarks.filter(l => l.story_id === '1031');
assert(lm1031.length === 4, 'story 1031 should have 4 landmarks');
const lm1031Expected = {
  '511': { name: '黒山園', content: '釣＋烤。門牌黒山1445一帶；座標約值。TEL 049-292-3862。', lat: '35.9372', lng: '139.2472' },
  '512': { name: '黒山三滝', content: '三座瀑布（男／女／天狗）。溪谷步道免門票。', lat: '35.9408', lng: '139.2447' },
  '513': { name: '黒山三滝町營駐車場', content: '步道入口附近；至滝約徒步15分。駐車約值。', lat: '35.9388', lng: '139.2522' },
  '514': { name: '越生駅', content: '東武越生線。再轉巴士／計程車進黒山。', lat: '35.9622', lng: '139.2993' }
};
Object.keys(lm1031Expected).forEach(id => {
  const lm = lm1031.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1031');
  assert(lm.lat === lm1031Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1031Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1031Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1031Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1031.find(l => l.landmark_id === '511').link === 'https://www.kanritsuriba.com/kuroyamaen/', '511 official link');
assert(lm1031.find(l => l.landmark_id === '512').link === 'https://ogose-kanko.jp/tourist_attractions/kuroyamasantaki/', '512 official link');
assert(!lm1031.find(l => l.landmark_id === '513').link, '513 has no official link');
assert(lm1031.find(l => l.landmark_id === '514').link === 'https://www.town.ogose.saitama.jp/', '514 town link');

const m1031 = blogHtml.match(/data-story-id="1031"[\s\S]*?<\/section>/);
assert(m1031, 'blog.html missing story 1031 section');
assert(!/javascript:zoomto/.test(m1031[0]), 'story 1031 must not use javascript:zoomto');
assert(!/\/api/.test(m1031[0]), 'story 1031 must not call /api');
assert((m1031[0].match(/class="map-place-link"/g) || []).length === 4, 'story 1031 place links');
['511', '512', '513', '514'].forEach(id => {
  assert(m1031[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1031 section landmark ' + id);
});
assert(/data-landmark="512"[^>]*data-zoom="14"[^>]*>黒山三滝</.test(m1031[0]), 'story 1031 intro 黒山三滝 maps to 512 zoom 14');
assert(/data-landmark="511"[^>]*data-zoom="16"[^>]*>黒山園</.test(m1031[0]), 'story 1031 黒山園 maps to 511 zoom 16');
assert(/data-landmark="513"[^>]*data-zoom="15"[^>]*>町營停車場</.test(m1031[0]), 'story 1031 町營停車場 maps to 513 zoom 15');
assert(/data-landmark="514"[^>]*data-zoom="14"[^>]*>越生站</.test(m1031[0]), 'story 1031 越生站 maps to 514 zoom 14');
assert(m1031[0].includes('烤大約半小時到四十分鐘，以現場為準'), 'story 1031 keeps grill timing text');
assert(fs.existsSync(path.join(ROOT, 'stories', '1031.html')), 'compile-data must generate stories/1031.html');

const s1032 = payload.stories.find(s => s.story_id === '1032');
assert(s1032, 'story 1032 missing');
assert(s1032.title === '河津：山側七座瀑布，海岸另半天', 'story 1032 title');
assert(s1032.author === siteAuthor(), 'story 1032 author');
assert(s1032.where === 'Kawazu', 'story 1032 where');
assert(s1032.tags === '想去', 'story 1032 tags must be single token 想去');
assert(s1032.visibility === 'public', 'story 1032 visibility must stay public (not shifted by tags)');
assert(s1032.thumbnail === '', 'story 1032 thumbnail must stay empty');
assert(s1032.avatar === '', 'story 1032 avatar must stay empty');
assert(s1032.created_at === '2026-09-06', 'story 1032 created_at');

const lm1032 = payload.landmarks.filter(l => l.story_id === '1032');
assert(lm1032.length === 6, 'story 1032 should have 6 landmarks');
const lm1032Expected = {
  '515': { name: '河津駅', content: '伊豆急／踊り子。門戶。', lat: '34.74756', lng: '138.99597' },
  '516': { name: '河津七滝', content: '遊歩道無料。巴士口約值。', lat: '34.79466', lng: '138.93526' },
  '517': { name: '天城荘', content: '日歸外湯；須泳衣；大人2000。每週三休。', lat: '34.79317', lng: '138.93684' },
  '518': { name: '峰温泉大噴湯公園', content: '整點噴約1分；火金休。無料。', lat: '34.75728', lng: '138.98232' },
  '519': { name: '今井浜海岸', content: '非泳季可散步。2026泳季已結束。', lat: '34.7539', lng: '139.005' },
  '520': { name: '舟戸の番屋', content: '展望露天；一般300；火休。非「船戸」。', lat: '34.75289', lng: '139.00814' }
};
Object.keys(lm1032Expected).forEach(id => {
  const lm = lm1032.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1032');
  assert(lm.lat === lm1032Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1032Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1032Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1032Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(!lm1032.find(l => l.landmark_id === '515').link, '515 has no official link');
assert(!lm1032.find(l => l.landmark_id === '516').link, '516 has no official link');
assert(lm1032.find(l => l.landmark_id === '517').link === 'https://amagisou.jp/', '517 official link');
assert(!lm1032.find(l => l.landmark_id === '518').link, '518 has no official link');
assert(!lm1032.find(l => l.landmark_id === '519').link, '519 has no official link');
assert(!lm1032.find(l => l.landmark_id === '520').link, '520 has no official link');

const m1032 = blogHtml.match(/data-story-id="1032"[\s\S]*?<\/section>/);
assert(m1032, 'blog.html missing story 1032 section');
assert(!/javascript:zoomto/.test(m1032[0]), 'story 1032 must not use javascript:zoomto');
assert(!/\/api/.test(m1032[0]), 'story 1032 must not call /api');
assert((m1032[0].match(/class="map-place-link"/g) || []).length === 6, 'story 1032 place links');
['515', '516', '517', '518', '519', '520'].forEach(id => {
  assert(m1032[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1032 section landmark ' + id);
});
assert(/data-landmark="515"[^>]*data-zoom="13"[^>]*>河津駅</.test(m1032[0]), 'story 1032 河津駅 maps to 515 zoom 13');
assert(/data-landmark="516"[^>]*data-zoom="15"[^>]*>河津七滝</.test(m1032[0]), 'story 1032 河津七滝 maps to 516 zoom 15');
assert(/data-landmark="517"[^>]*data-zoom="16"[^>]*>天城荘</.test(m1032[0]), 'story 1032 天城荘 maps to 517 zoom 16');
assert(/data-landmark="518"[^>]*data-zoom="15"[^>]*>峰温泉大噴湯公園</.test(m1032[0]), 'story 1032 大噴湯 maps to 518 zoom 15');
assert(/data-landmark="519"[^>]*data-zoom="15"[^>]*>今井浜</.test(m1032[0]), 'story 1032 今井浜 maps to 519 zoom 15');
assert(/data-landmark="520"[^>]*data-zoom="16"[^>]*>舟戸の番屋</.test(m1032[0]), 'story 1032 舟戸の番屋 maps to 520 zoom 16');
assert(m1032[0].includes('images/stories/1032/odaru-fall.jpg'), 'story 1032 inline odaru-fall');
assert(m1032[0].includes('images/stories/1032/amagiso-odaru-onsen.jpg'), 'story 1032 inline amagiso');
assert(m1032[0].includes('images/stories/1032/mine-daifunto-jifunsui.jpg'), 'story 1032 inline mine geyser');
assert(m1032[0].includes('images/stories/1032/funado-banya.jpg'), 'story 1032 inline funado-banya');
assert(m1032[0].includes('店名是「舟戸」，不是常被寫錯的「船戸」'), 'story 1032 keeps 舟戸 vs 船戸 note');
assert(fs.existsSync(path.join(ROOT, 'stories', '1032.html')), 'compile-data must generate stories/1032.html');

const s1033 = payload.stories.find(s => s.story_id === '1033');
assert(s1033, 'story 1033 missing');
assert(s1033.title === '立山室堂：兩千四百五十公尺的平地', 'story 1033 title');
assert(s1033.author === siteAuthor(), 'story 1033 author');
assert(s1033.where === 'Tateyama Murodo', 'story 1033 where');
assert(s1033.tags === '想去', 'story 1033 tags must be single token 想去');
assert(s1033.visibility === 'public', 'story 1033 visibility must stay public (not shifted by tags)');
assert(s1033.thumbnail === '', 'story 1033 thumbnail must stay empty');
assert(s1033.avatar === '', 'story 1033 avatar must stay empty');
assert(s1033.created_at === '2026-09-06', 'story 1033 created_at');

const lm1033 = payload.landmarks.filter(l => l.story_id === '1033');
assert(lm1033.length === 4, 'story 1033 should have 4 landmarks');
const lm1033Expected = {
  '521': { name: '立山駅', content: '富山側門戶。座標 Wikipedia。', lat: '36.58332', lng: '137.44522' },
  '522': { name: '彌陀ヶ原', content: '高原濕原。Ramsar 場址中心約值，非巴士站針點。', lat: '36.575', lng: '137.5333' },
  '523': { name: '室堂', content: '路線最高點約2450m。Wikidata 室堂ターミナル。', lat: '36.5773', lng: '137.5955' },
  '524': { name: 'みくりが池', content: '室堂平短散策。二次座標約值。', lat: '36.58056', lng: '137.59722' }
};
Object.keys(lm1033Expected).forEach(id => {
  const lm = lm1033.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1033');
  assert(lm.lat === lm1033Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1033Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1033Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1033Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1033.find(l => l.landmark_id === '521').link === 'https://www.alpen-route.com/', '521 official link');
assert(!lm1033.find(l => l.landmark_id === '522').link, '522 has no official link');
assert(lm1033.find(l => l.landmark_id === '523').link === 'https://alpen-route.com/area/murodo.php', '523 official link');
assert(!lm1033.find(l => l.landmark_id === '524').link, '524 has no official link');

const m1033 = blogHtml.match(/data-story-id="1033"[\s\S]*?<\/section>/);
assert(m1033, 'blog.html missing story 1033 section');
assert(!/javascript:zoomto/.test(m1033[0]), 'story 1033 must not use javascript:zoomto');
assert(!/\/api/.test(m1033[0]), 'story 1033 must not call /api');
assert((m1033[0].match(/class="map-place-link"/g) || []).length === 4, 'story 1033 place links');
['521', '522', '523', '524'].forEach(id => {
  assert(m1033[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1033 section landmark ' + id);
});
assert(/data-landmark="521"[^>]*data-zoom="13"[^>]*>立山駅</.test(m1033[0]), 'story 1033 立山駅 maps to 521 zoom 13');
assert(/data-landmark="522"[^>]*data-zoom="13"[^>]*>彌陀ヶ原</.test(m1033[0]), 'story 1033 彌陀ヶ原 maps to 522 zoom 13');
assert(/data-landmark="523"[^>]*data-zoom="14"[^>]*>室堂</.test(m1033[0]), 'story 1033 室堂 maps to 523 zoom 14');
assert(/data-landmark="524"[^>]*data-zoom="15"[^>]*>みくりが池</.test(m1033[0]), 'story 1033 みくりが池 maps to 524 zoom 15');
assert(fs.existsSync(path.join(ROOT, 'stories', '1033.html')), 'compile-data must generate stories/1033.html');

const s1034 = payload.stories.find(s => s.story_id === '1034');
assert(s1034, 'story 1034 missing');
assert(s1034.title === '稲取赤尾：住一晚，看漁港與相模灣', 'story 1034 title');
assert(s1034.author === siteAuthor(), 'story 1034 author');
assert(s1034.where === 'Inatori Akao', 'story 1034 where');
assert(s1034.tags === '渡假,想去', 'story 1034 tags must stay 渡假,想去');
assert(s1034.visibility === 'public', 'story 1034 visibility must stay public (not shifted by tags)');
assert(s1034.thumbnail === '', 'story 1034 thumbnail must stay empty');
assert(s1034.avatar === '', 'story 1034 avatar must stay empty');
assert(s1034.created_at === '2026-09-06', 'story 1034 created_at');
assert(s1034.contributor === 'ioksengtan', 'story 1034 contributor is ioksengtan');

const lm1034 = payload.landmarks.filter(l => l.story_id === '1034');
assert(lm1034.length === 3, 'story 1034 should have 3 landmarks');
const lm1034Expected = {
  '525': { name: '稲取赤尾ホテル', content: '東伊豆・稲取高台。〒413-0411 東伊豆町稲取1050。MapFan。', lat: '34.769349', lng: '139.0465704' },
  '526': { name: '伊豆稲取駅', content: '伊豆急行 IZ11。送迎起點。Wikipedia 座標。', lat: '34.7743333', lng: '139.0370972' },
  '527': { name: '稲取漁港／こらっしぇ', content: '直売所 MapFan 座標；漁港一帶中心。營業約8:30–15:00、第2火曜休（以現場為準）。', lat: '34.773286', lng: '139.0417534' }
};
Object.keys(lm1034Expected).forEach(id => {
  const lm = lm1034.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 1034');
  assert(lm.lat === lm1034Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm1034Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm1034Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm1034Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm1034.find(l => l.landmark_id === '525').link === 'https://www.akao-hotel.co.jp/', '525 official link');
assert(lm1034.find(l => l.landmark_id === '526').link === 'https://www.akao-hotel.co.jp/access/', '526 official link');
assert(lm1034.find(l => l.landmark_id === '527').link === 'https://www.pref.shizuoka.jp/sangyoshigoto/suisan/suisangyo/uocching/1003392/1043930/1028072.html', '527 official link');

const m1034 = blogHtml.match(/data-story-id="1034"[\s\S]*?<\/section>/);
assert(m1034, 'blog.html missing story 1034 section');
assert(!/javascript:zoomto/.test(m1034[0]), 'story 1034 must not use javascript:zoomto');
assert(!/\/api/.test(m1034[0]), 'story 1034 must not call /api');
assert((m1034[0].match(/class="map-place-link"/g) || []).length === 3, 'story 1034 place links');
['525', '526', '527'].forEach(id => {
  assert(m1034[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 1034 section landmark ' + id);
});
assert(/data-landmark="525"[^>]*data-zoom="15"[^>]*>稲取赤尾ホテル</.test(m1034[0]), 'story 1034 稲取赤尾ホテル maps to 525 zoom 15');
assert(/data-landmark="526"[^>]*data-zoom="15"[^>]*>伊豆稲取駅</.test(m1034[0]), 'story 1034 伊豆稲取駅 maps to 526 zoom 15');
assert(/data-landmark="527"[^>]*data-zoom="15"[^>]*>稲取漁港／こらっしぇ</.test(m1034[0]), 'story 1034 稲取漁港 maps to 527 zoom 15');
assert(m1034[0].includes('不是官方排名'), 'story 1034 keeps marketing-vs-official note');
assert(m1034[0].includes('不要把河津七滝'), 'story 1034 keeps do-not-stuff-Kawazu note');
assert(fs.existsSync(path.join(ROOT, 'stories', '1034.html')), 'compile-data must generate stories/1034.html');

const s100026 = payload.stories.find(s => s.story_id === '100026');
assert(s100026, 'story 100026 missing');
assert(s100026.title === '日本粉雪三選：湯澤、留壽都、富良野', 'story 100026 title');
assert(s100026.author === siteAuthor(), 'story 100026 author');
assert(s100026.where === 'Japan powder ski', 'story 100026 where');
assert(s100026.tags === '想去', 'story 100026 tags must be single token 想去');
assert(s100026.visibility === 'public', 'story 100026 visibility must stay public (not shifted by tags)');
assert(s100026.thumbnail === '', 'story 100026 thumbnail must stay empty');
assert(s100026.avatar === '', 'story 100026 avatar must stay empty');
assert(s100026.created_at === '2026-09-06', 'story 100026 created_at');

const lm100026 = payload.landmarks.filter(l => l.story_id === '100026');
assert(lm100026.length === 3, 'story 100026 should have 3 landmarks');
assert(lm100026.every(l => ['100029', '100030', '100031'].includes(l.landmark_id)),
  'S100026 must use ONLY 100029/100030/100031');
['100001', '100002', '100003', '100015', '100016', '100017'].forEach(id => {
  assert(!lm100026.find(l => l.landmark_id === id), 'S100026 must not reuse landmark ' + id);
});
const lm100026Expected = {
  '100029': { name: '石打丸山スキー場', content: '新潟南魚沼。Wikidata Q11586538。', lat: '36.976111', lng: '138.794722' },
  '100030': { name: 'ルスツリゾート', content: '北海道留壽都。Wikidata Q7382688。', lat: '42.74968', lng: '140.90329' },
  '100031': { name: '富良野スキー場', content: '北海道富良野。OSM 建議針。', lat: '43.3326', lng: '142.3281' }
};
Object.keys(lm100026Expected).forEach(id => {
  const lm = lm100026.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 100026');
  assert(lm.lat === lm100026Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm100026Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm100026Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm100026Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm100026.find(l => l.landmark_id === '100029').link === 'https://ishiuchi.or.jp/winter/hours/', '100029 official link');
assert(lm100026.find(l => l.landmark_id === '100030').link === 'https://rusutsu.com/', '100030 official link');
assert(lm100026.find(l => l.landmark_id === '100031').link === 'https://www.princehotels.co.jp/ski/furano/winter/', '100031 official link');

const m100026 = blogHtml.match(/data-story-id="100026"[\s\S]*?<\/section>/);
assert(m100026, 'blog.html missing story 100026 section');
assert(!/javascript:zoomto/.test(m100026[0]), 'story 100026 must not use javascript:zoomto');
assert(!/\/api/.test(m100026[0]), 'story 100026 must not call /api');
assert((m100026[0].match(/class="map-place-link"/g) || []).length === 3, 'story 100026 place links');
['100029', '100030', '100031'].forEach(id => {
  assert(m100026[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 100026 section landmark ' + id);
});
assert(!/data-landmark="100001"/.test(m100026[0]), 'S100026 body must not use 100001');
assert(!/data-landmark="100015"/.test(m100026[0]), 'S100026 body must not use 100015');
assert(/data-landmark="100029"[^>]*data-zoom="12"[^>]*>石打丸山</.test(m100026[0]), 'story 100026 石打丸山 maps to 100029 zoom 12');
assert(/data-landmark="100030"[^>]*data-zoom="11"[^>]*>留壽都度假村</.test(m100026[0]), 'story 100026 留壽都 maps to 100030 zoom 11');
assert(/data-landmark="100031"[^>]*data-zoom="11"[^>]*>富良野滑雪場</.test(m100026[0]), 'story 100026 富良野 maps to 100031 zoom 11');
assert(fs.existsSync(path.join(ROOT, 'stories', '100026.html')), 'compile-data must generate stories/100026.html');

const s100030 = payload.stories.find(s => s.story_id === '100030');
assert(s100030, 'story 100030 missing');
assert(s100030.title === '雙灣：淺水灣騎到白沙灣', 'story 100030 title');
assert(s100030.author === siteAuthor(), 'story 100030 author');
assert(s100030.where === 'Shuangwan North Coast', 'story 100030 where');
assert(s100030.tags === '渡假,想去', 'story 100030 tags must stay 渡假,想去');
assert(s100030.visibility === 'public', 'story 100030 visibility must stay public (not shifted by tags)');
assert(s100030.thumbnail === '', 'story 100030 thumbnail must stay empty');
assert(s100030.avatar === '', 'story 100030 avatar must stay empty');
assert(s100030.created_at === '2026-09-06', 'story 100030 created_at');

const lm100030 = payload.landmarks.filter(l => l.story_id === '100030');
assert(lm100030.length === 4, 'story 100030 should have 4 landmarks');
assert(lm100030.every(l => ['100032', '100033', '100034', '100035'].includes(l.landmark_id)),
  'S100030 must use ONLY 100032–100035');
['100029', '100030', '100031'].forEach(id => {
  assert(!lm100030.find(l => l.landmark_id === id), 'S100030 must not reuse powder landmark ' + id);
});
const lm100030Expected = {
  '100032': { name: '淺水灣', content: '三芝。雙灣自行車道起點灣。taiwan.net.tw。', lat: '25.251475', lng: '121.46991' },
  '100033': { name: '芝蘭公園海上觀景平台', content: '三芝。雙灣道旁起點側。taiwan.net.tw。', lat: '25.254117', lng: '121.47235' },
  '100034': { name: '白沙灣', content: '石門。雙灣終點灣／戲水。taiwan.net.tw。', lat: '25.284314', lng: '121.51720' },
  '100035': { name: '白沙灣遊客中心', content: '石門德茂里。補給／諮詢。taiwan.net.tw。', lat: '25.282997', lng: '121.51885' }
};
Object.keys(lm100030Expected).forEach(id => {
  const lm = lm100030.find(l => l.landmark_id === id);
  assert(lm, 'landmark ' + id + ' missing for 100030');
  assert(lm.lat === lm100030Expected[id].lat, 'landmark ' + id + ' lat');
  assert(lm.lng === lm100030Expected[id].lng, 'landmark ' + id + ' lng');
  assert(lm.name === lm100030Expected[id].name, 'landmark ' + id + ' name');
  assert(lm.content === lm100030Expected[id].content, 'landmark ' + id + ' PM content');
});
assert(lm100030.find(l => l.landmark_id === '100032').link === 'https://www.taiwan.net.tw/m1.aspx?id=A12-00282&sNo=0001091', '100032 official link');
assert(lm100030.find(l => l.landmark_id === '100033').link === 'https://www.taiwan.net.tw/m1.aspx?id=A12-00619&sNo=0001016', '100033 official link');
assert(lm100030.find(l => l.landmark_id === '100034').link === 'https://www.taiwan.net.tw/m1.aspx?id=10596&sNo=0001091', '100034 official link');
assert(lm100030.find(l => l.landmark_id === '100035').link === 'https://www.taiwan.net.tw/m1.aspx?id=485&sNo=0001091', '100035 official link');

const m100030 = blogHtml.match(/data-story-id="100030"[\s\S]*?<\/section>/);
assert(m100030, 'blog.html missing story 100030 section');
assert(!/javascript:zoomto/.test(m100030[0]), 'story 100030 must not use javascript:zoomto');
assert(!/\/api/.test(m100030[0]), 'story 100030 must not call /api');
assert((m100030[0].match(/class="map-place-link"/g) || []).length === 4, 'story 100030 place links');
['100032', '100033', '100034', '100035'].forEach(id => {
  assert(m100030[0].indexOf('data-landmark="' + id + '"') !== -1, 'story 100030 section landmark ' + id);
});
assert(!/data-landmark="100029"/.test(m100030[0]), 'S100030 body must not use powder 100029');
assert(!/data-landmark="100030"/.test(m100030[0]), 'S100030 body must not use powder 100030');
assert(!/data-landmark="100031"/.test(m100030[0]), 'S100030 body must not use powder 100031');
assert(/data-landmark="100032"[^>]*data-zoom="15"[^>]*>淺水灣</.test(m100030[0]), 'story 100030 淺水灣 maps to 100032 zoom 15');
assert(/data-landmark="100033"[^>]*data-zoom="15"[^>]*>芝蘭公園海上觀景平台</.test(m100030[0]), 'story 100030 芝蘭 maps to 100033 zoom 15');
assert(/data-landmark="100034"[^>]*data-zoom="15"[^>]*>白沙灣</.test(m100030[0]), 'story 100030 白沙灣 maps to 100034 zoom 15');
assert(/data-landmark="100035"[^>]*data-zoom="15"[^>]*>白沙灣遊客中心</.test(m100030[0]), 'story 100030 遊客中心 maps to 100035 zoom 15');
assert(m100030[0].includes('不是貢寮福隆'), 'story 100030 keeps not-Fulong note');
assert(m100030[0].includes('跟福隆那篇不要排同一天'), 'story 100030 keeps do-not-same-day-as-Fulong note');
assert(fs.existsSync(path.join(ROOT, 'stories', '100030.html')), 'compile-data must generate stories/100030.html');

const imgDir1032 = path.join(ROOT, 'images', 'stories', '1032');
['odaru-fall.jpg', 'amagiso-odaru-onsen.jpg', 'mine-daifunto-jifunsui.jpg', 'funado-banya.jpg'].forEach(name => {
  const imgPath = path.join(imgDir1032, name);
  assert(fs.existsSync(imgPath), 'missing ' + name);
  const size = fs.statSync(imgPath).size;
  assert(size > 10000, name + ' too small to be a real photo');
  assert(size < 800 * 1024, name + ' should stay under ~800KB for web');
});
assert(fs.existsSync(path.join(imgDir1032, 'CREDITS.md')), 'S1032 CREDITS.md missing');

assert(mapJs.includes('invalidateSize'), 'map.js should call invalidateSize on resize');
assert(mapJs.includes('orientationchange'), 'map.js should invalidateSize on orientation change');
assert((mapJs.match(/L\.map\(/g) || []).length >= 1, 'map.js should create a Leaflet map');

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
assert(/name="viewport"/.test(blogHtml), 'blog.html needs viewport for mobile media queries');
assert(/name="viewport"/.test(indexHtml), 'index.html needs viewport for mobile media queries');
assert(/class="row map-split"/.test(blogHtml), 'blog.html should use one map-split row');
assert(/class="row map-split"/.test(indexHtml), 'index.html should use one map-split row');
assert(!fs.existsSync(path.join(ROOT, 'blog_m.html')), 'do not add a separate mobile blog HTML');
assert(!fs.existsSync(path.join(ROOT, 'index_m.html')), 'do not add a separate mobile homepage HTML');

const blogCss = fs.readFileSync(path.join(ROOT, 'css', 'blog.css'), 'utf8');
const indexCss = fs.readFileSync(path.join(ROOT, 'css', 'index.css'), 'utf8');
assert(/@media \(max-width:\s*767/.test(blogCss), 'blog.css needs a narrow-screen breakpoint');
assert(/@media \(max-width:\s*767/.test(indexCss), 'index.css needs a narrow-screen breakpoint');
assert(/flex-direction:\s*column/.test(blogCss), 'blog.css should stack map above copy on narrow screens');
assert(/flex-direction:\s*column/.test(indexCss), 'index.css should stack map above copy on narrow screens');
assert(!/javascript:zoomto/.test(indexJs), 'index.js must not use javascript:zoomto');

assert(/\.map-split > #map,\s*\.map-split > \.right\s*\{[^}]*flex: 0 0 50%;[^}]*height: 100%;/.test(indexCss),
  'homepage map and content should each fill one half of the desktop split');
const homepage = { document: {}, $: () => ({ ready() {} }) };
vm.runInNewContext(indexJs, homepage);
let mapHeight = 792;
let minimumZoom;
let resizeMap;
homepage.keepHomepageMapCovered({
  getPixelWorldBounds: () => ({
    getBottomLeft: () => ({ y: 256 }),
    getTopRight: () => ({ y: 0 }),
    getSize: () => ({ y: 256 })
  }),
  unproject: (point) => ({ lat: point.y ? -85 : 85 }),
  setMaxBounds: (bounds) => {
    assert(bounds[0][0] === -85 && bounds[1][0] === 85, 'homepage map stops at the tile latitude limits');
    assert(bounds[0][1] === -Infinity && bounds[1][1] === Infinity, 'homepage map allows horizontal wrapping');
  },
  getSize: () => ({ y: mapHeight }),
  setMinZoom: (zoom) => { minimumZoom = zoom; },
  on: (event, listener) => {
    assert(event === 'resize', 'homepage minimum zoom updates on map resize');
    resizeMap = listener;
  }
});
assert(minimumZoom === 2, 'desktop homepage map requires at least zoom 2 to fill its height');
mapHeight = 309;
resizeMap();
assert(minimumZoom === 1, 'phone homepage map allows zoom 1 while keeping its height covered');

homepage.L = { divIcon: (options) => options };
for (const [count, density, size] of [[9, 'small', 32], [10, 'medium', 40], [99, 'medium', 40], [100, 'large', 48]]) {
  const icon = homepage.homepageClusterIcon({ getChildCount: () => count });
  assert(icon.className.includes('homepage-map-cluster-' + density) && icon.iconSize.every(dimension => dimension === size),
    'homepage cluster diameter increases with the count');
  assert(icon.html === '<span>' + count + '</span>', 'homepage cluster shows its marker count');
}
assert(homepage.homepagePointIcon(false).className === 'homepage-map-point', 'homepage point has the default brand style');
assert(homepage.homepagePointIcon(true).className.includes('homepage-map-point-selected'), 'homepage point has a selected style');
assert(/\.homepage-map-point-selected::before\s*\{[^}]*background: var\(--homepage-map-selection\)/.test(indexCss),
  'homepage selection accent is used on the point shape');

// Homepage covers are decided at compile time (homepage_cover) with the same strictness as the old hardcoded list.
assert(!/HOMEPAGE_REVIEWED_COVERS/.test(indexJs), 'homepage no longer uses a hardcoded cover list');
assert(homepage.homepageThumbnail({ story_id: '1', homepage_cover: 'images/stories/1/cover-a.jpg' }) === 'images/stories/1/cover-a.jpg',
  'homepage uses the compiled homepage_cover');
assert(homepage.homepageThumbnail({ story_id: '1', thumbnail: 'images/stories/1/cover-a.jpg' }) === '',
  'a story without homepage_cover keeps the placeholder');
{
  const { homepageCover } = require('./csv-data');
  const { homepageCoverExclude } = require('./site-config');
  assert(homepageCoverExclude().includes('100131'), 'Beppu story photos stay on the homepage exclude list');
  const coverStories = payload.stories.filter(s => s.homepage_cover);
  assert(coverStories.length > 0, 'some public stories qualify for a homepage cover');
  for (const story of payload.stories) {
    assert(typeof story.homepage_cover === 'string', 'homepage_cover is always a string for ' + story.story_id);
    if (!story.homepage_cover) continue;
    const cover = story.homepage_cover;
    const prefix = 'images/stories/' + story.story_id + '/';
    assert(story.visibility === 'public', 'homepage cover only for public story ' + story.story_id);
    assert(cover === story.thumbnail && cover.startsWith(prefix), 'homepage cover stays in its own folder for ' + story.story_id);
    assert(/^cover-[a-z0-9-]+\.jpg$/.test(cover.slice(prefix.length)), 'homepage cover name is cover-*.jpg for ' + story.story_id);
    assert(fs.existsSync(path.join(ROOT, cover)), 'homepage cover exists for ' + story.story_id);
    const credits = fs.readFileSync(path.join(ROOT, 'images', 'stories', story.story_id, 'CREDITS.md'), 'utf8');
    assert(credits.split('\n').some(line => line.startsWith('| ' + path.basename(cover) + ' |')),
      'homepage cover has an exact credit entry for ' + story.story_id);
  }
  const p100131 = payload.stories.find(s => s.story_id === '100131');
  assert(!p100131 || p100131.homepage_cover === '', 'Beppu story has no homepage cover');
  const good = coverStories[0];
  const goodExclude = { exclude: [] };
  assert(homepageCover(good, goodExclude) === good.homepage_cover, 'a qualifying story keeps its cover');
  assert(homepageCover(good, { exclude: [good.story_id] }) === '', 'an excluded story has no homepage cover');
  assert(homepageCover({ story_id: '100131', visibility: 'public', thumbnail: 'images/stories/100131/cover-photo.jpg' }) === '',
    'a restricted story with a cover field still uses the placeholder');
  assert(homepageCover({ story_id: '100274', visibility: 'public', thumbnail: 'images/stories/100131/cover-photo.jpg' }, goodExclude) === '',
    'a story cannot borrow a cover from another story');
  for (const visibility of ['internal', 'private', '']) {
    assert(homepageCover(Object.assign({}, good, { visibility }), goodExclude) === '',
      'visibility "' + visibility + '" never gets a homepage cover');
  }
  assert(homepageCover(Object.assign({}, good, { thumbnail: good.thumbnail.replace('/cover-', '/photo-') }), goodExclude) === '',
    'a file name without the cover- prefix has no homepage cover');
  assert(homepageCover(Object.assign({}, good, { thumbnail: good.thumbnail.replace(/cover-[a-z0-9-]+\.jpg$/, 'cover-missing-file.jpg') }), goodExclude) === '',
    'a missing file has no homepage cover');
}
assert(/\.visitor-story-thumbnail img\s*\{[^}]*object-fit:\s*contain/.test(indexCss),
  'homepage covers are shown whole, not cropped');
assert(!/\.visitor-story-thumbnail img\s*\{[^}]*object-fit:\s*cover/.test(indexCss), 'homepage covers are never cropped');
{
  // Every card that shows a cover keeps the 圖片署名 link to that story's CREDITS.md.
  const nodes = [];
  function stub(tag) {
    const el = { tag, attrs: {}, classes: new Set(), children: [], text: '' };
    el.addClass = c => { String(c).split(/\s+/).forEach(x => x && el.classes.add(x)); return el; };
    el.removeClass = c => { el.classes.delete(c); return el; };
    el.attr = (k, v) => { if (v === undefined) return el.attrs[k]; el.attrs[k] = v; return el; };
    el.text = v => { el.textValue = v; return el; };
    el.append = (...kids) => { el.children.push(...kids); return el; };
    el.one = () => el; el.on = () => el; el.remove = () => el; el.empty = () => el;
    el.length = 1;
    nodes.push(el);
    return el;
  }
  const rendered = [];
  const context = {
    document: {},
    window: {},
    ListmapData: {
      stories: () => [
        { story_id: '7001', title: 'with', visibility: 'public', created_at: '2026-01-02', homepage_cover: 'images/stories/7001/cover-a.jpg' },
        { story_id: '7002', title: 'without', visibility: 'public', created_at: '2026-01-01', homepage_cover: '' },
      ],
      hashtagsHtml: () => '',
      isLocalhost: () => false,
    },
  };
  const container = { length: 1, empty() { return this; }, append(card) { rendered.push(card); return this; } };
  context.$ = function (arg) {
    if (arg === '#visitor-story-list') return container;
    const m = typeof arg === 'string' && arg.match(/^<(\w+)([^>]*)>$/);
    if (m) {
      const el = stub(m[1]);
      const cls = (m[2].match(/class="([^"]+)"/) || [])[1];
      if (cls) el.addClass(cls);
      return el;
    }
    return { ready() {} };
  };
  vm.runInNewContext(indexJs, context);
  context.renderVisitorStories();
  const cards = rendered.filter(c => c.classes.has('visitor-story-card'));
  assert(cards.length === 2, 'both homepage cards render');
  function find(el, cls) {
    if (el.classes && el.classes.has(cls)) return el;
    for (const k of el.children || []) { const hit = find(k, cls); if (hit) return hit; }
    return null;
  }
  const withCover = cards.find(c => find(c, 'visitor-story-credits'));
  assert(withCover, 'a card with a cover renders the 圖片署名 link');
  const link = find(withCover, 'visitor-story-credits');
  assert(link.attrs.href === 'images/stories/7001/CREDITS.md', 'the 圖片署名 link points to that story CREDITS.md');
  assert(link.textValue === '圖片署名', 'the credit link says 圖片署名');
  assert(cards.filter(c => find(c, 'visitor-story-credits')).length === 1, 'a card without a cover has no credit link');
}
assert(indexCss.includes('.visitor-story-thumbnail-missing'), 'homepage editorial list has a thumbnail fallback style');


const aboutHtml = fs.readFileSync(path.join(ROOT, 'about.html'), 'utf8');
const aboutJs = fs.readFileSync(path.join(ROOT, 'js', 'about.js'), 'utf8');

assert(/個人地圖故事/.test(indexHtml), 'homepage copy should say 個人地圖故事');
assert(indexHtml.includes('css/header.css'), 'homepage loads the shared header stylesheet');
assert(indexHtml.includes('family=Noto+Sans+TC'), 'homepage loads Noto Sans TC used by the shared header');
const sharedHeader = indexHtml.match(/<header class="listmap-shared-header"[\s\S]*?<\/header>/);
assert(sharedHeader, 'homepage has the shared header');
assert(sharedHeader[0].includes('data-lmsh-variant="map-stories"'), 'homepage header uses the map-stories variant');
assert(sharedHeader[0].includes('aria-label="Listmap 產品"'), 'product navigation has its accessible name');
assert(sharedHeader[0].includes('href="https://ioksengtan.github.io/Listmap_v0d3/"'), 'wordmark and 地圖故事 keep the existing homepage URL');
assert(sharedHeader[0].includes('href="https://ioksengtan.github.io/season_rail/"'), '賽季軌道 keeps the existing product URL');
assert(/class="listmap-shared-header__tab is-active"[\s\S]*aria-current="page"[\s\S]*地圖故事/.test(sharedHeader[0]), '地圖故事 is the active tab');
assert(!/target\s*=/.test(sharedHeader[0]), 'shared header links stay in the same tab');
assert(!/class="navbar-brand"/.test(indexHtml), 'navbar does not repeat the Listmap wordmark');
assert(indexHtml.includes('href="blog.html"'), 'story index link stays');
assert(indexHtml.includes('href="about.html"'), 'about link stays');
assert(indexHtml.includes('href="game.html"'), 'game link stays');
const headerCss = fs.readFileSync(path.join(ROOT, 'css', 'header.css'), 'utf8');
assert(headerCss.includes('--lmsh-accent: var(--listmap-brand)'), 'product navigation uses the shared brand color');
assert(/\.lang-btn\.is-active\s*\{[^}]*background: var\(--listmap-brand\)/.test(indexCss),
  'homepage language control uses the shared brand color');
assert(indexCss.includes('--homepage-navigation-height: 44px'), 'homepage navigation keeps a 44px touch target');
assert(/body > \.navbar\s*\{[^}]*padding-block: 0/.test(indexCss), 'homepage secondary navigation uses compact vertical spacing');
assert(headerCss.includes('--lmsh-height: 52px'), 'shared header height stays 52px');
assert(headerCss.includes('--lmsh-touch: 44px'), 'shared header touch target stays 44px');
assert(headerCss.includes('z-index: 1100'), 'shared header file keeps z-index 1100');
assert(headerCss.includes('#1f5f4a') && headerCss.includes('#ffffff') && headerCss.includes('Fraunces') && headerCss.includes('Source Sans 3'), 'shared header keeps the locked color and font tokens');
assert(/\.modal-backdrop\s*\{\s*z-index:\s*1200/.test(indexCss), 'modal backdrop stacks above the shared header');
assert(/\.modal\s*\{\s*z-index:\s*1210/.test(indexCss), 'modal stacks above the shared header');
assert(/個人地圖故事/.test(aboutHtml), 'about copy should say 個人地圖故事');
// Homepage cards are rendered client-side from data/static.json (see js/index.js
// renderVisitorStories), capped at HOMEPAGE_MAX_SHOWN — so individual story links
// no longer appear as literal strings in index.html. Check the mechanism instead
// of any specific story_id, which would go stale every time a new story ships.
assert(/id="visitor-story-list"/.test(indexHtml), 'homepage needs the dynamic story-list container');
assert(/id="explore-map-btn"/.test(indexHtml), 'homepage needs a clear map exploration action');
assert(/href="blog\.html"[^>]*data-i18n="visitor\.allStories"/.test(indexHtml), 'homepage needs an all-stories action');
assert(/renderVisitorStories/.test(indexJs), 'index.js should render the homepage story list');
assert(/visitor-story-preview/.test(indexJs), 'homepage story cards need a map preview action');
assert(/id="blog-story-search"/.test(blogHtml), 'blog index needs story search');
assert(/data-story-filter="去過"/.test(blogHtml), 'blog index needs visited filtering');
assert(/blogIndexFilter/.test(blogJs), 'blog.js should apply index filters');
assert(/stories\/['"]\s*\+\s*\w+\.story_id\s*\+\s*['"]\.html/.test(indexJs) || /'stories\/' \+ s\.story_id \+ '\.html'/.test(indexJs),
  'index.js should link each homepage card to its stories/<id>.html page');
assert(/stories\/1024\.html/.test(aboutHtml), 'about should CTA to stories/1024.html');
assert(/stories\/1025\.html/.test(aboutHtml), 'about should CTA to stories/1025.html');
assert(/stories\/1027\.html/.test(aboutHtml), 'about should CTA to stories/1027.html');
assert(/stories\/1028\.html/.test(aboutHtml), 'about should CTA to stories/1028.html');
assert(/stories\/1029\.html/.test(aboutHtml), 'about should CTA to stories/1029.html');
assert(/stories\/1030\.html/.test(aboutHtml), 'about should CTA to stories/1030.html');
assert(/stories\/1031\.html/.test(aboutHtml), 'about should CTA to stories/1031.html');
assert(/stories\/1032\.html/.test(aboutHtml), 'about should CTA to stories/1032.html');
assert(/stories\/1033\.html/.test(aboutHtml), 'about should CTA to stories/1033.html');
assert(/stories\/1034\.html/.test(aboutHtml), 'about should CTA to stories/1034.html');
assert(/stories\/100023\.html/.test(aboutHtml), 'about should CTA to stories/100023.html');
assert(/stories\/100024\.html/.test(aboutHtml), 'about should CTA to stories/100024.html');
assert(/stories\/100026\.html/.test(aboutHtml), 'about should CTA to stories/100026.html');
assert(/stories\/100030\.html/.test(aboutHtml), 'about should CTA to stories/100030.html');
assert(/stories\/100074\.html/.test(aboutHtml), 'about should CTA to stories/100074.html');
assert(blogJs.includes('storyIdFromPathname'), 'blog.js should read story id from /stories/NNNN.html');
assert(/loadIndexMarkers\(\s*\{\s*attach:\s*!\(pathId \|\| parsed\)\s*\}\)/.test(blogJs), 'permalink pages must not fitBounds the multi-story index');
assert(blogJs.includes("location.hash.replace('#', '')"), 'blog.js should still honor blog.html#NNNN bookmarks');
assert(!/href=["']\/api/.test(indexHtml), 'index.html must not link to /api');
assert(!/href=["']\/api/.test(aboutHtml), 'about.html must not link to /api');
assert(!/>API<\/a>/.test(indexHtml), 'index must not hero a dead API nav item');
assert(!/>API<\/a>/.test(aboutHtml), 'about must not hero a dead API nav item');
assert(!/appUrl\s*=\s*'\/api'/.test(aboutJs), 'about.js must not hardcode /api');
assert(!/-34\.003646/.test(indexHtml), 'wrong Kyushu/Cape Town coords must not be on homepage');
assert(!/map_kyushu/.test(indexHtml), 'Kyushu image map must not be the homepage hero');
assert(!/javascript:zoomto/.test(indexHtml), 'homepage must not use javascript:zoomto');

assert(/var INDEX_MAP_LIMIT\s*=\s*\d+/.test(blogJs), 'blog.js should cap homepage map pins');
assert(/function loadIndexMarkers/.test(blogJs), 'blog.js should define loadIndexMarkers');
assert(blogJs.includes('getStoriesIndex()'), 'loadIndexMarkers should pull from the stories index');
assert(blogJs.includes("s.visibility === 'public' || ListmapData.isLocalhost()"), 'index markers must filter to public stories only (internal/test stories stay hidden)');
assert(/function hideIndexLayer\s*\(/.test(blogJs), 'blog.js must define hideIndexLayer');
assert(/function showIndexLayer\s*\(/.test(blogJs), 'blog.js must define showIndexLayer');
assert(/function storyIdFromHash\s*\(/.test(blogJs), 'blog.js must parse story hashes');
assert(/loadIndexMarkers\(\s*\{\s*attach:\s*!\(pathId \|\| parsed\)\s*\}\)/.test(blogJs), 'story hash or permalink must not attach homepage indexLayer');
assert(/\$\(window\)\.on\(\s*'hashchange'/.test(blogJs), 'blog.js must open stories from hashchange');
const loadStoryFn = blogJs.match(/function loadStory\s*\([\s\S]*?\nfunction injectStoryHashtags/);
assert(loadStoryFn && /hideIndexLayer\s*\(\s*\)/.test(loadStoryFn[0]), 'loadStory must hide indexLayer so homepage pins do not linger');
assert(loadStoryFn && /mymap\.fitBounds\(allLatlngs/.test(loadStoryFn[0]), 'loadStory must still fitBounds to the current story');
const goBackFn = blogJs.match(/function blogGoBack\s*\([\s\S]*?\nfunction loadCollectionById/);
assert(goBackFn && /showIndexLayer\s*\(\s*\)/.test(goBackFn[0]), 'blogGoBack must restore indexLayer on home');
const loadCollFn = blogJs.match(/function loadCollectionById\s*\([\s\S]*?\nfunction loadStoryById/);
assert(loadCollFn && /hideIndexLayer\s*\(\s*\)/.test(loadCollFn[0]), 'loadCollectionById must hide homepage indexLayer');
// Homepage no longer hardcodes an allowlist of story ids (that went stale every
// time a story shipped); it caps how many of the public stories show instead.
assert(/HOMEPAGE_MAX_SHOWN\s*=\s*\d+/.test(indexJs), 'index.js should cap how many stories the homepage shows');
assert(indexJs.includes("stories/' + s.story_id + '.html'"), 'homepage list should link to per-story URLs');

const welcomeMatch = blogHtml.match(/id="blog-welcome"[\s\S]*?<section data-story-id="1001"/);
assert(welcomeMatch, 'blog welcome should precede story 1001 section');
assert(/個人地圖故事/.test(welcomeMatch[0]), 'blog index should say 個人地圖故事');
assert(/id="blog-story-list"/.test(welcomeMatch[0]), 'blog welcome should hold the dynamic story-list container');
const s1001 = payload.stories.find(s => s.story_id === '1001');
assert(!s1001, 'internal Heidelberg (1001) must not be included in the public static payload');

const staticJsonPath = path.join(ROOT, 'data', 'static.json');
assert(fs.existsSync(staticJsonPath), 'data/static.json missing — run npm run compile-data');
const onDisk = JSON.parse(fs.readFileSync(staticJsonPath, 'utf8'));
assert(onDisk.stories.some(s => s.story_id === '1010'), 'checked-in JSON missing 1010');
assert(onDisk.landmarks.some(l => l.story_id === '1010'), 'checked-in JSON missing 1010 landmarks');
assert(onDisk.stories.some(s => s.story_id === '1024'), 'checked-in JSON missing 1024');
assert(onDisk.landmarks.filter(l => l.story_id === '1024').length === 5, 'checked-in JSON missing 1024 landmarks');
const onDisk1024 = onDisk.stories.find(s => s.story_id === '1024');
assert(onDisk1024.tags === '吃,去過', 'checked-in JSON S1024 tags');
assert(onDisk1024.visibility === 'public', 'checked-in JSON S1024 visibility');
assert(onDisk1024.thumbnail === '', 'checked-in JSON S1024 thumbnail');
assert(onDisk.stories.some(s => s.story_id === '1025'), 'checked-in JSON missing 1025');
assert(onDisk.landmarks.filter(l => l.story_id === '1025').length === 6, 'checked-in JSON missing 1025 landmarks');
const onDisk1025 = onDisk.stories.find(s => s.story_id === '1025');
assert(onDisk1025.tags === '去過,渡假', 'checked-in JSON S1025 tags');
assert(onDisk1025.visibility === 'public', 'checked-in JSON S1025 visibility');
assert(onDisk1025.thumbnail === '', 'checked-in JSON S1025 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1025' && l.landmark_id === '480').content.includes('弱酸泉'), 'checked-in JSON 480 PM blurb');
assert(onDisk.landmarks.find(l => l.story_id === '1025' && l.landmark_id === '484').content === '魚路北段。補草鞋遺跡。', 'checked-in JSON 484 PM blurb');
assert(onDisk.stories.some(s => s.story_id === '1027'), 'checked-in JSON missing 1027');
assert(onDisk.landmarks.filter(l => l.story_id === '1027').length === 4, 'checked-in JSON missing 1027 landmarks');
const onDisk1027 = onDisk.stories.find(s => s.story_id === '1027');
assert(onDisk1027.tags === '渡假,想去', 'checked-in JSON S1027 tags');
assert(onDisk1027.visibility === 'public', 'checked-in JSON S1027 visibility');
assert(onDisk1027.thumbnail === '', 'checked-in JSON S1027 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1027' && l.landmark_id === '494').content.includes('美浜区／JFA夢フィールド'), 'checked-in JSON 494 PM blurb');
assert(onDisk.stories.some(s => s.story_id === '1028'), 'checked-in JSON missing 1028');
assert(onDisk.landmarks.filter(l => l.story_id === '1028').length === 5, 'checked-in JSON missing 1028 landmarks');
const onDisk1028 = onDisk.stories.find(s => s.story_id === '1028');
assert(onDisk1028.tags === '想去', 'checked-in JSON S1028 tags');
assert(onDisk1028.visibility === 'public', 'checked-in JSON S1028 visibility');
assert(onDisk1028.thumbnail === '', 'checked-in JSON S1028 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1028' && l.landmark_id === '495').name === "Les Machines de l'Île", 'checked-in JSON 495 name');
assert(onDisk.landmarks.find(l => l.story_id === '1028' && l.landmark_id === '495').link === 'https://www.lesmachines-nantes.fr/', 'checked-in JSON 495 link');
assert(onDisk.landmarks.find(l => l.story_id === '1028' && l.landmark_id === '498').content.includes('勿與園區黃 Titan 混淆'), 'checked-in JSON 498 PM blurb');
assert(onDisk.stories.some(s => s.story_id === '1029'), 'checked-in JSON missing 1029');
assert(onDisk.landmarks.filter(l => l.story_id === '1029').length === 6, 'checked-in JSON missing 1029 landmarks');
const onDisk1029 = onDisk.stories.find(s => s.story_id === '1029');
assert(onDisk1029.tags === '渡假,想去', 'checked-in JSON S1029 tags');
assert(onDisk1029.visibility === 'public', 'checked-in JSON S1029 visibility');
assert(onDisk1029.thumbnail === '', 'checked-in JSON S1029 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1029' && l.landmark_id === '501').name === '舊草嶺隧道北口', 'checked-in JSON 501 name');
assert(onDisk.landmarks.find(l => l.story_id === '1029' && l.landmark_id === '502').content.includes('白雲飛處'), 'checked-in JSON 502 PM blurb');
assert(onDisk.landmarks.find(l => l.story_id === '1029' && l.landmark_id === '505').link === 'https://www.fullon-hotels.com.tw/fl/tw/', 'checked-in JSON 505 link');
assert(onDisk.stories.some(s => s.story_id === '1030'), 'checked-in JSON missing 1030');
assert(onDisk.landmarks.filter(l => l.story_id === '1030').length === 5, 'checked-in JSON missing 1030 landmarks');
const onDisk1030 = onDisk.stories.find(s => s.story_id === '1030');
assert(onDisk1030.tags === '想去', 'checked-in JSON S1030 tags');
assert(onDisk1030.visibility === 'public', 'checked-in JSON S1030 visibility');
assert(onDisk1030.thumbnail === '', 'checked-in JSON S1030 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1030' && l.landmark_id === '506').name === '秋芳洞正面入口', 'checked-in JSON 506 name');
assert(onDisk.landmarks.find(l => l.story_id === '1030' && l.landmark_id === '508').content.includes('黄金柱'), 'checked-in JSON 508 PM blurb');
assert(onDisk.landmarks.find(l => l.story_id === '1030' && l.landmark_id === '510').link === 'https://karusuto.com/spot/akiyoshidai/', 'checked-in JSON 510 link');
assert(onDisk.stories.some(s => s.story_id === '1031'), 'checked-in JSON missing 1031');
assert(onDisk.landmarks.filter(l => l.story_id === '1031').length === 4, 'checked-in JSON missing 1031 landmarks');
const onDisk1031 = onDisk.stories.find(s => s.story_id === '1031');
assert(onDisk1031.tags === '想去', 'checked-in JSON S1031 tags');
assert(onDisk1031.visibility === 'public', 'checked-in JSON S1031 visibility');
assert(onDisk1031.thumbnail === '', 'checked-in JSON S1031 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1031' && l.landmark_id === '511').name === '黒山園', 'checked-in JSON 511 name');
assert(onDisk.landmarks.find(l => l.story_id === '1031' && l.landmark_id === '512').content.includes('男／女／天狗'), 'checked-in JSON 512 PM blurb');
assert(onDisk.landmarks.find(l => l.story_id === '1031' && l.landmark_id === '511').link === 'https://www.kanritsuriba.com/kuroyamaen/', 'checked-in JSON 511 link');
assert(onDisk.stories.some(s => s.story_id === '1032'), 'checked-in JSON missing 1032');
assert(onDisk.landmarks.filter(l => l.story_id === '1032').length === 6, 'checked-in JSON missing 1032 landmarks');
const onDisk1032 = onDisk.stories.find(s => s.story_id === '1032');
assert(onDisk1032.tags === '想去', 'checked-in JSON S1032 tags');
assert(onDisk1032.visibility === 'public', 'checked-in JSON S1032 visibility');
assert(onDisk1032.thumbnail === '', 'checked-in JSON S1032 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1032' && l.landmark_id === '515').name === '河津駅', 'checked-in JSON 515 name');
assert(onDisk.landmarks.find(l => l.story_id === '1032' && l.landmark_id === '516').content.includes('遊歩道無料'), 'checked-in JSON 516 PM blurb');
assert(onDisk.landmarks.find(l => l.story_id === '1032' && l.landmark_id === '517').link === 'https://amagisou.jp/', 'checked-in JSON 517 link');
assert(onDisk.landmarks.find(l => l.story_id === '1032' && l.landmark_id === '520').content.includes('非「船戸」'), 'checked-in JSON 520 舟戸 note');
assert(onDisk.stories.some(s => s.story_id === '1033'), 'checked-in JSON missing 1033');
assert(onDisk.landmarks.filter(l => l.story_id === '1033').length === 4, 'checked-in JSON missing 1033 landmarks');
const onDisk1033 = onDisk.stories.find(s => s.story_id === '1033');
assert(onDisk1033.tags === '想去', 'checked-in JSON S1033 tags');
assert(onDisk1033.visibility === 'public', 'checked-in JSON S1033 visibility');
assert(onDisk1033.thumbnail === '', 'checked-in JSON S1033 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1033' && l.landmark_id === '521').name === '立山駅', 'checked-in JSON 521 name');
assert(onDisk.landmarks.find(l => l.story_id === '1033' && l.landmark_id === '523').link === 'https://alpen-route.com/area/murodo.php', 'checked-in JSON 523 link');
assert(onDisk.stories.some(s => s.story_id === '1034'), 'checked-in JSON missing 1034');
assert(onDisk.landmarks.filter(l => l.story_id === '1034').length === 3, 'checked-in JSON missing 1034 landmarks');
const onDisk1034 = onDisk.stories.find(s => s.story_id === '1034');
assert(onDisk1034.tags === '渡假,想去', 'checked-in JSON S1034 tags');
assert(onDisk1034.visibility === 'public', 'checked-in JSON S1034 visibility');
assert(onDisk1034.thumbnail === '', 'checked-in JSON S1034 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '1034' && l.landmark_id === '525').name === '稲取赤尾ホテル', 'checked-in JSON 525 name');
assert(onDisk.landmarks.find(l => l.story_id === '1034' && l.landmark_id === '526').link === 'https://www.akao-hotel.co.jp/access/', 'checked-in JSON 526 link');
assert(onDisk.stories.some(s => s.story_id === '100026'), 'checked-in JSON missing 100026');
assert(onDisk.landmarks.filter(l => l.story_id === '100026').length === 3, 'checked-in JSON missing 100026 landmarks');
const onDisk100026 = onDisk.stories.find(s => s.story_id === '100026');
assert(onDisk100026.tags === '想去', 'checked-in JSON S100026 tags');
assert(onDisk100026.visibility === 'public', 'checked-in JSON S100026 visibility');
assert(onDisk100026.thumbnail === '', 'checked-in JSON S100026 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '100026' && l.landmark_id === '100029').name === '石打丸山スキー場', 'checked-in JSON 100029 name');
assert(onDisk.landmarks.find(l => l.story_id === '100026' && l.landmark_id === '100030').link === 'https://rusutsu.com/', 'checked-in JSON 100030 link');
assert(onDisk.landmarks.find(l => l.story_id === '100026' && l.landmark_id === '100031').lat === '43.3326', 'checked-in JSON 100031 lat');
['100001', '100002', '100003', '100015', '100016', '100017'].forEach(id => {
  const stolen = onDisk.landmarks.find(l => l.story_id === '100026' && l.landmark_id === id);
  assert(!stolen, 'checked-in JSON S100026 must not reuse landmark ' + id);
});
assert(onDisk.stories.some(s => s.story_id === '100030'), 'checked-in JSON missing 100030');
assert(onDisk.landmarks.filter(l => l.story_id === '100030').length === 4, 'checked-in JSON missing 100030 landmarks');
const onDisk100030 = onDisk.stories.find(s => s.story_id === '100030');
assert(onDisk100030.tags === '渡假,想去', 'checked-in JSON S100030 tags');
assert(onDisk100030.visibility === 'public', 'checked-in JSON S100030 visibility');
assert(onDisk100030.thumbnail === '', 'checked-in JSON S100030 thumbnail');
assert(onDisk.landmarks.find(l => l.story_id === '100030' && l.landmark_id === '100032').name === '淺水灣', 'checked-in JSON 100032 name');
assert(onDisk.landmarks.find(l => l.story_id === '100030' && l.landmark_id === '100033').link === 'https://www.taiwan.net.tw/m1.aspx?id=A12-00619&sNo=0001016', 'checked-in JSON 100033 link');
assert(onDisk.landmarks.find(l => l.story_id === '100030' && l.landmark_id === '100034').lat === '25.284314', 'checked-in JSON 100034 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100030' && l.landmark_id === '100035').name === '白沙灣遊客中心', 'checked-in JSON 100035 name');
['100029', '100030', '100031'].forEach(id => {
  const stolen = onDisk.landmarks.find(l => l.story_id === '100030' && l.landmark_id === id);
  assert(!stolen, 'checked-in JSON S100030 must not reuse powder landmark ' + id);
});
assert(onDisk.landmarks.find(l => l.story_id === '100026' && l.landmark_id === '100030').name === 'ルスツリゾート',
  'powder landmark 100030 must stay on S100026 after shipping S100030');
assert(onDisk.stories.some(s => s.story_id === '100074'), 'checked-in JSON missing 100074');
assert(onDisk.landmarks.filter(l => l.story_id === '100074').length === 3, 'checked-in JSON missing 100074 landmarks');
const onDisk100074 = onDisk.stories.find(s => s.story_id === '100074');
assert(onDisk100074.tags === '渡假,想去', 'checked-in JSON S100074 tags');
assert(onDisk100074.visibility === 'public', 'checked-in JSON S100074 visibility');
assert(onDisk100074.thumbnail === '', 'checked-in JSON S100074 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100200' || id === '100201' || id === '100202').join(',') === '100200,100201,100202',
  'S100074 landmarks must be exactly 100200–100202');
assert(onDisk.landmarks.find(l => l.story_id === '100074' && l.landmark_id === '100200').name === '臺東森林公園／活水湖入園參考', 'checked-in JSON 100200 name');
assert(onDisk.landmarks.find(l => l.story_id === '100074' && l.landmark_id === '100201').link === 'https://www.s-moonlight.com/', 'checked-in JSON 100201 link');
assert(onDisk.landmarks.find(l => l.story_id === '100074' && l.landmark_id === '100202').lat === '22.7699878', 'checked-in JSON 100202 lat');
assert(onDisk.stories.some(s => s.story_id === '100086'), 'checked-in JSON missing 100086');
assert(onDisk.landmarks.filter(l => l.story_id === '100086').length === 4, 'checked-in JSON missing 100086 landmarks');
const onDisk100086 = onDisk.stories.find(s => s.story_id === '100086');
assert(onDisk100086.title === '巴黎 SATISFY：Fuel Station 補給再跑運河', 'checked-in JSON S100086 title');
assert(onDisk100086.author === siteAuthor(), 'checked-in JSON S100086 author');
assert(onDisk100086.tags === '渡假,想去', 'checked-in JSON S100086 tags');
assert(onDisk100086.visibility === 'public', 'checked-in JSON S100086 visibility');
assert(onDisk100086.thumbnail === '', 'checked-in JSON S100086 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100226' || id === '100227' || id === '100228' || id === '100229').join(',') === '100226,100227,100228,100229',
  'S100086 landmarks must be exactly 100226–100229');
assert(onDisk.landmarks.find(l => l.story_id === '100086' && l.landmark_id === '100226').name === 'SATISFY Fuel Station', 'checked-in JSON 100226 name');
assert(onDisk.landmarks.find(l => l.story_id === '100086' && l.landmark_id === '100227').link === 'https://satisfyrunning.com/pages/retail', 'checked-in JSON 100227 link');
assert(onDisk.landmarks.find(l => l.story_id === '100086' && l.landmark_id === '100228').lat === '48.87149', 'checked-in JSON 100228 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100086' && l.landmark_id === '100229').name === 'Square du Temple – Elie Wiesel', 'checked-in JSON 100229 name');
assert(onDisk.landmarks.find(l => l.landmark_id === '100086').story_id === '100040',
  'existing Dolomites landmark 100086 must stay on S100040');
assert(onDisk.stories.some(s => s.story_id === '100088'), 'checked-in JSON missing 100088');
assert(onDisk.landmarks.filter(l => l.story_id === '100088').length === 3, 'checked-in JSON missing 100088 landmarks');
const onDisk100088 = onDisk.stories.find(s => s.story_id === '100088');
assert(onDisk100088.title === '神保町書泉グランデ：五樓鐵道迷的櫃', 'checked-in JSON S100088 title');
assert(onDisk100088.author === siteAuthor(), 'checked-in JSON S100088 author');
assert(onDisk100088.tags === '想去', 'checked-in JSON S100088 tags');
assert(onDisk100088.visibility === 'public', 'checked-in JSON S100088 visibility');
assert(onDisk100088.thumbnail === '', 'checked-in JSON S100088 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100230' || id === '100231' || id === '100232').join(',') === '100230,100231,100232',
  'S100088 landmarks must be exactly 100230–100232');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100230').name === '書泉グランデ', 'checked-in JSON 100230 name');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100230').link === 'https://www.shosen.co.jp/grande/', 'checked-in JSON 100230 link');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100231').name === '神保町駅（靖國通／A7 側）', 'checked-in JSON 100231 name');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100231').lat === '35.695972', 'checked-in JSON 100231 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100232').name === '三省堂書店 神田神保町本店', 'checked-in JSON 100232 name');
assert(onDisk.landmarks.find(l => l.story_id === '100088' && l.landmark_id === '100232').link === 'https://www.books-sanseido.co.jp/shop/kanda/', 'checked-in JSON 100232 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100088').story_id === '100040',
  'existing Dolomites landmark 100088 must stay on S100040');
assert(onDisk.stories.some(s => s.story_id === '100092'), 'checked-in JSON missing 100092');
assert(onDisk.landmarks.filter(l => l.story_id === '100092').length === 1, 'checked-in JSON missing 100092 landmark');
const onDisk100092 = onDisk.stories.find(s => s.story_id === '100092');
assert(onDisk100092.title === '群馬四万温泉・豊島屋：渓流掛流し，住一晚聽川', 'checked-in JSON S100092 title');
assert(onDisk100092.author === siteAuthor(), 'checked-in JSON S100092 author');
assert(onDisk100092.tags === '渡假,想去', 'checked-in JSON S100092 tags');
assert(onDisk100092.visibility === 'public', 'checked-in JSON S100092 visibility');
assert(onDisk100092.thumbnail === '', 'checked-in JSON S100092 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100237').join(',') === '100237',
  'S100092 landmark must be exactly 100237');
assert(!onDisk.landmarks.some(l => l.story_id === '100092' && (l.landmark_id === '100238' || l.landmark_id === '100239')),
  'S100092 must not invent unused reserved landmarks 100238/100239');
assert(onDisk.landmarks.find(l => l.story_id === '100092' && l.landmark_id === '100237').name === '四万温泉 豊島屋', 'checked-in JSON 100237 name');
assert(onDisk.landmarks.find(l => l.story_id === '100092' && l.landmark_id === '100237').lat === '36.6805097', 'checked-in JSON 100237 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100092' && l.landmark_id === '100237').lng === '138.7813816', 'checked-in JSON 100237 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100092' && l.landmark_id === '100237').link === 'https://tosimaya.co.jp/', 'checked-in JSON 100237 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100092').story_id === '100041',
  'existing Garda landmark 100092 must stay on S100041');
assert(onDisk.stories.some(s => s.story_id === '100094'), 'checked-in JSON missing 100094');
assert(onDisk.landmarks.filter(l => l.story_id === '100094').length === 1, 'checked-in JSON missing 100094 landmark');
const onDisk100094 = onDisk.stories.find(s => s.story_id === '100094');
assert(onDisk100094.title === '大分壁湯温泉・福元屋：洞窟混浴，住一晚', 'checked-in JSON S100094 title');
assert(onDisk100094.author === siteAuthor(), 'checked-in JSON S100094 author');
assert(onDisk100094.tags === '想去', 'checked-in JSON S100094 tags');
assert(onDisk100094.visibility === 'public', 'checked-in JSON S100094 visibility');
assert(onDisk100094.thumbnail === '', 'checked-in JSON S100094 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100233').join(',') === '100233',
  'S100094 landmark must be exactly 100233');
assert(onDisk.landmarks.find(l => l.story_id === '100094' && l.landmark_id === '100233').name === '壁湯温泉 旅館 福元屋', 'checked-in JSON 100233 name');
assert(onDisk.landmarks.find(l => l.story_id === '100094' && l.landmark_id === '100233').link === 'https://kabeyu.jp/', 'checked-in JSON 100233 link');
assert(onDisk.landmarks.find(l => l.story_id === '100094' && l.landmark_id === '100233').lat === '33.2052162', 'checked-in JSON 100233 lat');
assert(!onDisk.landmarks.some(l => l.story_id === '100094' && (l.landmark_id === '100234' || l.landmark_id === '100235' || l.landmark_id === '100236')),
  'S100094 must not invent prose-only landmarks 100234–100236');
assert(onDisk.landmarks.find(l => l.landmark_id === '100094').story_id === '100042',
  'existing Kandersteg landmark 100094 must stay on S100042');
assert(onDisk.stories.some(s => s.story_id === '100093'), 'checked-in JSON missing 100093');
assert(onDisk.landmarks.filter(l => l.story_id === '100093').length === 3, 'checked-in JSON missing 100093 landmarks');
const onDisk100093 = onDisk.stories.find(s => s.story_id === '100093');
assert(onDisk100093.title === '群馬法師温泉・長寿館：山間一軒宿，住一晚', 'checked-in JSON S100093 title');
assert(onDisk100093.author === siteAuthor(), 'checked-in JSON S100093 author');
assert(onDisk100093.tags === '想去', 'checked-in JSON S100093 tags');
assert(onDisk100093.visibility === 'public', 'checked-in JSON S100093 visibility');
assert(onDisk100093.thumbnail === '', 'checked-in JSON S100093 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100240' || id === '100241' || id === '100243').join(',') === '100240,100241,100243',
  'S100093 landmarks must be exactly 100240, 100241, 100243');
assert(!onDisk.landmarks.some(l => l.landmark_id === '100242'), 'S100093 must not invent landmark 100242');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100240').name === '法師温泉 長寿館', 'checked-in JSON 100240 name');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100240').link === 'https://hoshi-onsen.com/', 'checked-in JSON 100240 link');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100241').name === '上毛高原駅', 'checked-in JSON 100241 name');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100241').lat === '36.69316', 'checked-in JSON 100241 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100243').name === '猿ヶ京', 'checked-in JSON 100243 name');
assert(onDisk.landmarks.find(l => l.story_id === '100093' && l.landmark_id === '100243').link === 'http://www.hoshi-onsen.com/access/index.html', 'checked-in JSON 100243 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100093').story_id === '100041',
  'existing Garda landmark 100093 must stay on S100041');
assert(onDisk.stories.some(s => s.story_id === '100099'), 'checked-in JSON missing 100099');
assert(onDisk.landmarks.filter(l => l.story_id === '100099').length === 3, 'checked-in JSON missing 100099 landmarks');
const onDisk100099 = onDisk.stories.find(s => s.story_id === '100099');
assert(onDisk100099.title === '神樂坂：簡訊密碼開鎖——燻製泉屋的預約晚餐', 'checked-in JSON S100099 title');
assert(onDisk100099.author === siteAuthor(), 'checked-in JSON S100099 author');
assert(onDisk100099.tags === '想去', 'checked-in JSON S100099 tags');
assert(onDisk100099.visibility === 'public', 'checked-in JSON S100099 visibility');
assert(onDisk100099.thumbnail === '', 'checked-in JSON S100099 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100244' || id === '100245' || id === '100246').join(',') === '100244,100245,100246',
  'S100099 landmarks must be exactly 100244, 100245, 100246');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100244').name === '燻製泉屋（燻製いづみや）', 'checked-in JSON 100244 name');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100244').link === 'https://span-co.jp/shop/izumiya/', 'checked-in JSON 100244 link');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100244').lat === '35.700126', 'checked-in JSON 100244 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100245').name === '神樂坂站', 'checked-in JSON 100245 name');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100245').lat === '35.703930', 'checked-in JSON 100245 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100246').name === '牛込神樂坂站', 'checked-in JSON 100246 name');
assert(onDisk.landmarks.find(l => l.story_id === '100099' && l.landmark_id === '100246').lat === '35.700914', 'checked-in JSON 100246 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100099').story_id === '100043',
  'existing Fuschlsee landmark 100099 must stay on S100043');
assert(onDisk.stories.some(s => s.story_id === '100102'), 'checked-in JSON missing 100102');
assert(onDisk.landmarks.filter(l => l.story_id === '100102').length === 3, 'checked-in JSON missing 100102 landmarks');
const onDisk100102 = onDisk.stories.find(s => s.story_id === '100102');
assert(onDisk100102.title === '東京工藝節’26：到巨人城體育場摸木材質感', 'checked-in JSON S100102 title');
assert(onDisk100102.author === siteAuthor(), 'checked-in JSON S100102 author');
assert(onDisk100102.tags === '想去', 'checked-in JSON S100102 tags');
assert(onDisk100102.visibility === 'public', 'checked-in JSON S100102 visibility');
assert(onDisk100102.thumbnail === '', 'checked-in JSON S100102 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100247' || id === '100248' || id === '100249').join(',') === '100247,100248,100249',
  'S100102 landmarks must be exactly 100247, 100248, 100249');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100247').name === '巨人城體育場（GIANTS TOWN STADIUM）', 'checked-in JSON 100247 name');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100247').link === 'https://tokyocraftfestival.com/2026/', 'checked-in JSON 100247 link');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100247').lat === '35.6291883', 'checked-in JSON 100247 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100248').name === '京王讀賣樂園站（京王よみうりランド駅）', 'checked-in JSON 100248 name');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100248').lat === '35.6329471', 'checked-in JSON 100248 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100249').name === '稻城站（稲城駅）', 'checked-in JSON 100249 name');
assert(onDisk.landmarks.find(l => l.story_id === '100102' && l.landmark_id === '100249').lat === '35.6362354', 'checked-in JSON 100249 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100102').story_id === '100043',
  'existing Hallstätter See landmark 100102 must stay on S100043');
assert(onDisk.stories.some(s => s.story_id === '100104'), 'checked-in JSON missing 100104');
assert(onDisk.landmarks.filter(l => l.story_id === '100104').length === 3, 'checked-in JSON missing 100104 landmarks');
const onDisk100104 = onDisk.stories.find(s => s.story_id === '100104');
assert(onDisk100104.title === '西伊豆雲見園：漁村海鹽泉住一晚', 'checked-in JSON S100104 title');
assert(onDisk100104.author === siteAuthor(), 'checked-in JSON S100104 author');
assert(onDisk100104.tags === '想去', 'checked-in JSON S100104 tags');
assert(onDisk100104.visibility === 'public', 'checked-in JSON S100104 visibility');
assert(onDisk100104.thumbnail === '', 'checked-in JSON S100104 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100250' || id === '100251' || id === '100252').join(',') === '100250,100251,100252',
  'S100104 landmarks must be exactly 100250, 100251, 100252');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100250').name === '可愛小宿 雲見園（かわいいお宿 雲見園）', 'checked-in JSON 100250 name');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100250').link === 'http://www.kumomien.com/', 'checked-in JSON 100250 link');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100250').lat === '34.7256944', 'checked-in JSON 100250 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100251').name === '雲見温泉巴士站', 'checked-in JSON 100251 name');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100251').lat === '34.7243412', 'checked-in JSON 100251 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100252').name === '伊豆急下田駅', 'checked-in JSON 100252 name');
assert(onDisk.landmarks.find(l => l.story_id === '100104' && l.landmark_id === '100252').lat === '34.6794492', 'checked-in JSON 100252 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100104').story_id === '100044',
  'existing 千林とんかつ中村 landmark 100104 must stay on S100044');
assert(onDisk.stories.some(s => s.story_id === '100106'), 'checked-in JSON missing 100106');
assert(onDisk.landmarks.filter(l => l.story_id === '100106').length === 3, 'checked-in JSON missing 100106 landmarks');
const onDisk100106 = onDisk.stories.find(s => s.story_id === '100106');
assert(onDisk100106.title === '新穗高槍見館：山岳絕景住一晚', 'checked-in JSON S100106 title');
assert(onDisk100106.author === siteAuthor(), 'checked-in JSON S100106 author');
assert(onDisk100106.tags === '想去', 'checked-in JSON S100106 tags');
assert(onDisk100106.visibility === 'public', 'checked-in JSON S100106 visibility');
assert(onDisk100106.thumbnail === '', 'checked-in JSON S100106 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100256' || id === '100257' || id === '100258').join(',') === '100256,100257,100258',
  'S100106 landmarks must be exactly 100256, 100257, 100258');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100256').name === '槍見館', 'checked-in JSON 100256 name');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100256').link === 'https://yarimikan.com/', 'checked-in JSON 100256 link');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100256').lat === '36.2670034', 'checked-in JSON 100256 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100257').name === '中尾高原口', 'checked-in JSON 100257 name');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100257').lat === '36.2641542', 'checked-in JSON 100257 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100258').name === '新穗高纜車站側', 'checked-in JSON 100258 name');
assert(onDisk.landmarks.find(l => l.story_id === '100106' && l.landmark_id === '100258').lat === '36.2855422', 'checked-in JSON 100258 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100106').story_id === '100044',
  'existing 万千 landmark 100106 must stay on S100044');
assert(onDisk.stories.some(s => s.story_id === '100105'), 'checked-in JSON missing 100105');
assert(onDisk.landmarks.filter(l => l.story_id === '100105').length === 1, 'checked-in JSON missing 100105 landmark');
const onDisk100105 = onDisk.stories.find(s => s.story_id === '100105');
assert(onDisk100105.title === '栃尾又寶巖堂：外湯溫溫泡住一晚', 'checked-in JSON S100105 title');
assert(onDisk100105.author === siteAuthor(), 'checked-in JSON S100105 author');
assert(onDisk100105.tags === '想去', 'checked-in JSON S100105 tags');
assert(onDisk100105.visibility === 'public', 'checked-in JSON S100105 visibility');
assert(onDisk100105.thumbnail === '', 'checked-in JSON S100105 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100253').join(',') === '100253',
  'S100105 landmark must be exactly 100253');
assert(onDisk.landmarks.find(l => l.story_id === '100105' && l.landmark_id === '100253').name === '栃尾又温泉 宝巌堂（ほうがんどう／寶巖堂）', 'checked-in JSON 100253 name');
assert(onDisk.landmarks.find(l => l.story_id === '100105' && l.landmark_id === '100253').link === 'https://www.ho-gan-do.com/', 'checked-in JSON 100253 link');
assert(onDisk.landmarks.find(l => l.story_id === '100105' && l.landmark_id === '100253').lat === '37.1855885', 'checked-in JSON 100253 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100105' && l.landmark_id === '100253').lng === '139.0861527', 'checked-in JSON 100253 lng');
assert(onDisk.landmarks.find(l => l.landmark_id === '100105').story_id === '100044',
  'existing Mカッセ landmark 100105 must stay on S100044');
assert(onDisk.stories.some(s => s.story_id === '100111'), 'checked-in JSON missing 100111');
assert(onDisk.landmarks.filter(l => l.story_id === '100111').length === 3, 'checked-in JSON missing 100111 landmarks');
const onDisk100111 = onDisk.stories.find(s => s.story_id === '100111');
assert(onDisk100111.title === '京都綠壽庵清水：百萬遍金平糖專賣一訪', 'checked-in JSON S100111 title');
assert(onDisk100111.author === siteAuthor(), 'checked-in JSON S100111 author');
assert(onDisk100111.tags === '想去', 'checked-in JSON S100111 tags');
assert(onDisk100111.visibility === 'public', 'checked-in JSON S100111 visibility');
assert(onDisk100111.thumbnail === '', 'checked-in JSON S100111 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100262' || id === '100263' || id === '100264').join(',') === '100262,100263,100264',
  'S100111 landmarks must be exactly 100262, 100263, 100264');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100262').name === '綠壽庵清水京都本店（緑寿庵清水）', 'checked-in JSON 100262 name');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100262').link === 'https://www.konpeito.co.jp/', 'checked-in JSON 100262 link');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100262').lat === '35.0280830', 'checked-in JSON 100262 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100263').name === '出町柳駅', 'checked-in JSON 100263 name');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100263').lat === '35.0302716', 'checked-in JSON 100263 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100264').name === '百萬遍巴士站', 'checked-in JSON 100264 name');
assert(onDisk.landmarks.find(l => l.story_id === '100111' && l.landmark_id === '100264').lat === '35.0287266', 'checked-in JSON 100264 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100111').story_id === '100045',
  'existing Alp Mora landmark 100111 must stay on S100045');
assert(onDisk.stories.some(s => s.story_id === '100110'), 'checked-in JSON missing 100110');
assert(onDisk.landmarks.filter(l => l.story_id === '100110').length === 3, 'checked-in JSON missing 100110 landmarks');
const onDisk100110 = onDisk.stories.find(s => s.story_id === '100110');
assert(onDisk100110.title === '京都開化堂：手造茶筒老舖一訪', 'checked-in JSON S100110 title');
assert(onDisk100110.author === siteAuthor(), 'checked-in JSON S100110 author');
assert(onDisk100110.tags === '想去', 'checked-in JSON S100110 tags');
assert(onDisk100110.visibility === 'public', 'checked-in JSON S100110 visibility');
assert(onDisk100110.thumbnail === '', 'checked-in JSON S100110 thumbnail');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100259' || id === '100260' || id === '100261').join(',') === '100259,100260,100261',
  'S100110 landmarks must be exactly 100259, 100260, 100261');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100259').name === '開化堂本店（茶筒の開化堂）', 'checked-in JSON 100259 name');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100259').link === 'https://www.kaikado.jp/', 'checked-in JSON 100259 link');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100259').lat === '', 'checked-in JSON 100259 lat must stay empty');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100259').lng === '', 'checked-in JSON 100259 lng must stay empty');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100260').name === '清水五条駅', 'checked-in JSON 100260 name');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100260').lat === '34.9956137', 'checked-in JSON 100260 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100260').lng === '135.7684459', 'checked-in JSON 100260 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100261').name === '開化堂カフェ', 'checked-in JSON 100261 name');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100261').lat === '34.9898989', 'checked-in JSON 100261 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100261').lng === '135.7644162', 'checked-in JSON 100261 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100110' && l.landmark_id === '100261').link === 'https://www.kaikado-cafe.jp/', 'checked-in JSON 100261 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100110').story_id === '100045',
  'existing Caumasee landmark 100110 must stay on S100045');
assert(onDisk.stories.some(s => s.story_id === '100118'), 'checked-in JSON missing 100118');
assert(onDisk.landmarks.filter(l => l.story_id === '100118').length === 4, 'checked-in JSON missing 100118 landmarks');
const onDisk100118 = onDisk.stories.find(s => s.story_id === '100118');
assert(onDisk100118.title === '大阪田尻漁港朝市：週日早鳥海鮮半日', 'checked-in JSON S100118 title');
assert(onDisk100118.author === siteAuthor(), 'checked-in JSON S100118 author');
assert(onDisk100118.tags === '想去', 'checked-in JSON S100118 tags');
assert(onDisk100118.visibility === 'public', 'checked-in JSON S100118 visibility');
assert(onDisk100118.thumbnail === '', 'checked-in JSON S100118 thumbnail');
assert(onDisk100118.contributor === 'ioksengtan', 'checked-in JSON S100118 contributor');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100275' || id === '100276' || id === '100277' || id === '100278').join(',') === '100275,100276,100277,100278',
  'S100118 landmarks must be exactly 100275, 100276, 100277, 100278');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100275').name === '田尻漁港／日曜朝市會場', 'checked-in JSON 100275 name');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100275').link === 'https://tajiri-asaichi.com/', 'checked-in JSON 100275 link');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100275').lat === '34.397916', 'checked-in JSON 100275 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100275').lng === '135.288179', 'checked-in JSON 100275 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100276').name === '吉見ノ里駅', 'checked-in JSON 100276 name');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100276').lat === '34.3911730', 'checked-in JSON 100276 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100277').name === '田尻天空橋（スカイブリッジ）', 'checked-in JSON 100277 name');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100277').lat === '34.3984061', 'checked-in JSON 100277 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100278').name === 'りんくうタウン駅', 'checked-in JSON 100278 name');
assert(onDisk.landmarks.find(l => l.story_id === '100118' && l.landmark_id === '100278').lat === '34.4107517', 'checked-in JSON 100278 lat');
assert(onDisk.landmarks.find(l => l.landmark_id === '100118').story_id === '100046',
  'existing Pietrapertosa landmark 100118 must stay on S100046');
assert(onDisk.stories.some(s => s.story_id === '100112'), 'checked-in JSON missing 100112');
assert(onDisk.landmarks.filter(l => l.story_id === '100112').length === 4, 'checked-in JSON missing 100112 landmarks');
const onDisk100112 = onDisk.stories.find(s => s.story_id === '100112');
assert(onDisk100112.title === '京都永樂屋一帶：室町手拭棉布半日', 'checked-in JSON S100112 title');
assert(onDisk100112.author === siteAuthor(), 'checked-in JSON S100112 author');
assert(onDisk100112.tags === '想去', 'checked-in JSON S100112 tags');
assert(onDisk100112.visibility === 'public', 'checked-in JSON S100112 visibility');
assert(onDisk100112.thumbnail === '', 'checked-in JSON S100112 thumbnail');
assert(onDisk100112.contributor === 'ioksengtan', 'checked-in JSON S100112 contributor');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100279' || id === '100280' || id === '100281' || id === '100282').join(',') === '100279,100280,100281,100282',
  'S100112 landmarks must be exactly 100279, 100280, 100281, 100282');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100279').name === '永樂屋本店／細辻伊兵衛美術館', 'checked-in JSON 100279 name');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100279').link === 'https://www.eirakuya.jp/', 'checked-in JSON 100279 link');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100279').lat === '35.0092756', 'checked-in JSON 100279 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100279').lng === '135.7582358', 'checked-in JSON 100279 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100280').name === '烏丸御池駅', 'checked-in JSON 100280 name');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100280').lat === '35.0108236', 'checked-in JSON 100280 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100281').name === '京都府京都文化博物館', 'checked-in JSON 100281 name');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100281').lat === '35.0094898', 'checked-in JSON 100281 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100281').link === 'https://www.bunpaku.or.jp/', 'checked-in JSON 100281 link');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100282').name === '宮脇賣扇庵 京都本店', 'checked-in JSON 100282 name');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100282').lat === '', 'checked-in JSON 100282 lat must stay empty');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100282').lng === '', 'checked-in JSON 100282 lng must stay empty');
assert(onDisk.landmarks.find(l => l.story_id === '100112' && l.landmark_id === '100282').link === 'https://baisenan.co.jp/about/shop/', 'checked-in JSON 100282 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100112').story_id === '100045',
  'existing Seerenbach landmark 100112 must stay on S100045');
assert(onDisk.stories.some(s => s.story_id === '100122'), 'checked-in JSON missing 100122');
assert(onDisk.landmarks.filter(l => l.story_id === '100122').length === 5, 'checked-in JSON missing 100122 landmarks');
const onDisk100122 = onDisk.stories.find(s => s.story_id === '100122');
assert(onDisk100122.title === '京都一保堂一帶：寺町二条茶葉和菓子半日', 'checked-in JSON S100122 title');
assert(onDisk100122.author === siteAuthor(), 'checked-in JSON S100122 author');
assert(onDisk100122.where === 'Kyoto Ippodo Teramachi Tea Wagashi', 'checked-in JSON S100122 where');
assert(onDisk100122.tags === '想去', 'checked-in JSON S100122 tags');
assert(onDisk100122.visibility === 'public', 'checked-in JSON S100122 visibility');
assert(onDisk100122.thumbnail === '', 'checked-in JSON S100122 thumbnail');
assert(onDisk100122.contributor === 'ioksengtan', 'checked-in JSON S100122 contributor');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100283' || id === '100284' || id === '100285' || id === '100286' || id === '100287').join(',') === '100283,100284,100285,100286,100287',
  'S100122 landmarks must be exactly 100283, 100284, 100285, 100286, 100287');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100283').name === '一保堂茶舗 京都本店', 'checked-in JSON 100283 name');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100283').link === 'https://www.ippodo-tea.co.jp/pages/store-kyoto', 'checked-in JSON 100283 link');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100283').lat === '35.0144633', 'checked-in JSON 100283 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100283').lng === '135.7673552', 'checked-in JSON 100283 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100284').name === '喫茶室嘉木', 'checked-in JSON 100284 name');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100284').lat === '35.0144633', 'checked-in JSON 100284 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100284').lng === '135.7673552', 'checked-in JSON 100284 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100285').name === '京都市役所前駅', 'checked-in JSON 100285 name');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100285').lat === '35.0108986', 'checked-in JSON 100285 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100285').lng === '135.7688702', 'checked-in JSON 100285 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').name === '二條若狭屋 寺町店', 'checked-in JSON 100286 name');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').lat === '35.013382', 'checked-in JSON 100286 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').lng === '135.767517', 'checked-in JSON 100286 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').content.includes('座標為約略位置：日本國土地理院地址查詢「京都市中京区榎木町67」。'), 'checked-in JSON 100286 approximate-location note');
assert(!onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').content.includes('座標未知'), 'checked-in JSON 100286 must drop 座標未知');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100286').link === 'http://www.kyogashi.info/access.html', 'checked-in JSON 100286 link');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').name === '船はしや総本店', 'checked-in JSON 100287 name');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').lat === '35.01383', 'checked-in JSON 100287 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').lng === '135.767069', 'checked-in JSON 100287 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').content.includes('座標為約略位置：取自官網嵌入地圖中心點，與地址寺町通二条上ル要法寺前町722相符；非三条大橋「本家船はしや」。'), 'checked-in JSON 100287 approximate-location note');
assert(!onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').content.includes('座標未知'), 'checked-in JSON 100287 must drop 座標未知');
assert(onDisk.landmarks.find(l => l.story_id === '100122' && l.landmark_id === '100287').link === 'http://www.goshikimame.co.jp/original4.html', 'checked-in JSON 100287 link');
assert(onDisk.landmarks.find(l => l.landmark_id === '100122').story_id === '100048',
  'existing Bled Lake landmark 100122 must stay on S100048');
assert(onDisk.stories.some(s => s.story_id === '100085'), 'checked-in JSON missing 100085');
assert(onDisk.landmarks.filter(l => l.story_id === '100085').length === 3, 'S100085 must have exactly 3 landmarks');
const onDisk100085 = onDisk.stories.find(s => s.story_id === '100085');
assert(onDisk100085.title === '西伊豆堂之島：遊船、公園、海邊隱湯', 'checked-in JSON S100085 title');
assert(onDisk100085.author === siteAuthor(), 'checked-in JSON S100085 author');
assert(onDisk100085.where === 'Nishi-Izu Dogashima boat park onsen', 'checked-in JSON S100085 where');
assert(onDisk100085.tags === '想去', 'checked-in JSON S100085 tags');
assert(onDisk100085.visibility === 'public', 'checked-in JSON S100085 visibility');
assert(onDisk100085.thumbnail === '', 'checked-in JSON S100085 thumbnail');
assert(onDisk100085.contributor === 'ioksengtan', 'checked-in JSON S100085 contributor');
assert(onDisk100085.created_at === '2026-09-24', 'checked-in JSON S100085 created_at');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100295' || id === '100296' || id === '100297').join(',') === '100295,100296,100297',
  'S100085 landmarks must be exactly 100295, 100296, 100297');
assert(!onDisk.landmarks.some(l => l.landmark_id === '100293' || l.landmark_id === '100294'),
  'cancelled waterfall pins 100293/100294 must not be added');
assert(!onDisk.landmarks.some(l => l.story_id === '100085' && (l.landmark_id === '100223' || l.landmark_id === '100224' || l.landmark_id === '100225' || l.landmark_id === '100265')),
  'v1 waterfall/old pins must not stay on S100085');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100295').name === '洞巡遊船（堂ヶ島マリン乗船券売場）', 'checked-in JSON 100295 name');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100295').link === 'https://dogashimamarine.jp/', 'checked-in JSON 100295 link');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100295').lat === '34.7819140', 'checked-in JSON 100295 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100295').lng === '138.7673678', 'checked-in JSON 100295 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100296').name === '海邊隱湯清流（海辺のかくれ湯 清流）', 'checked-in JSON 100296 name');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100296').link === 'https://izuseinan.com/stay/nishiizu-cho/ryokan/seiryu/', 'checked-in JSON 100296 link');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100296').lat === '34.7849475', 'checked-in JSON 100296 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100296').lng === '138.7656418', 'checked-in JSON 100296 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100297').name === '堂之島公園（堂ヶ島公園）', 'checked-in JSON 100297 name');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100297').link === 'https://www.nishiizu-kankou.com/sightseeing/dougashima', 'checked-in JSON 100297 link');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100297').lat === '34.7825951', 'checked-in JSON 100297 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100085' && l.landmark_id === '100297').lng === '138.7671674', 'checked-in JSON 100297 lng');
assert(onDisk.landmarks.find(l => l.landmark_id === '100085').story_id === '100040',
  'existing Seceda landmark 100085 must stay on S100040');
assert(onDisk.stories.some(s => s.story_id === '100126'), 'checked-in JSON missing 100126');
assert(onDisk.landmarks.filter(l => l.story_id === '100126').length === 3, 'S100126 must have exactly 3 landmarks');
const onDisk100126 = onDisk.stories.find(s => s.story_id === '100126');
assert(onDisk100126.title === '礁溪住一晚：走五峰旗短瀑', 'checked-in JSON S100126 title');
assert(onDisk100126.author === siteAuthor(), 'checked-in JSON S100126 author');
assert(onDisk100126.where === 'Jiaoxi overnight Wufengqi short waterfall', 'checked-in JSON S100126 where');
assert(onDisk100126.tags === '想去', 'checked-in JSON S100126 tags');
assert(onDisk100126.visibility === 'public', 'checked-in JSON S100126 visibility');
assert(onDisk100126.thumbnail === '', 'checked-in JSON S100126 thumbnail');
assert(onDisk100126.contributor === 'ioksengtan', 'checked-in JSON S100126 contributor');
assert(onDisk100126.created_at === '2026-09-24', 'checked-in JSON S100126 created_at');
assert(onDisk.landmarks.map(l => l.landmark_id).filter(id => id === '100298' || id === '100299' || id === '100300').join(',') === '100298,100299,100300',
  'S100126 landmarks must be exactly 100298, 100299, 100300');
assert(!onDisk.landmarks.some(l => l.landmark_id === '100301'), 'optional pin 100301 must not be added');
assert(!onDisk.landmarks.some(l => l.story_id === '100126' && (l.landmark_id === '100233' || l.landmark_id === '100234' || l.landmark_id === '100235' || l.landmark_id === '100236' || l.landmark_id === '100091')),
  'S100126 must not reuse cancelled Jiaoxi pins 100233–100236 or 100091');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100298').name === '五峰旗風景特定區／瀑布步道入口', 'checked-in JSON 100298 name');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100298').link === 'https://www.taiwan.net.tw/m1.aspx?sNo=0001106', 'checked-in JSON 100298 link');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100298').content.indexOf('03-988-0940') !== -1, 'checked-in JSON 100298 keeps scenic-area phone');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100298').lat === '24.834224', 'checked-in JSON 100298 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100298').lng === '121.74700', 'checked-in JSON 100298 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100299').name === '礁溪老爺酒店', 'checked-in JSON 100299 name');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100299').link === 'https://www.hotelroyal.com.tw/zh-tw/chiaohsi/', 'checked-in JSON 100299 link');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100299').lat === '24.8277008', 'checked-in JSON 100299 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100299').lng === '121.7556915', 'checked-in JSON 100299 lng');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100300').name === '礁溪火車站／轉運站', 'checked-in JSON 100300 name');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100300').link === '', 'checked-in JSON 100300 link stays empty');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100300').lat === '24.826803', 'checked-in JSON 100300 lat');
assert(onDisk.landmarks.find(l => l.story_id === '100126' && l.landmark_id === '100300').lng === '121.7754851', 'checked-in JSON 100300 lng');
assert(onDisk.landmarks.find(l => l.landmark_id === '100126').story_id === '100049',
  'existing Appenzell landmark 100126 must stay on S100049');


assert(normalizeStoryTags('吃,去過') === '吃,去過', 'normalize keeps allowed tags');
assert(normalizeStoryTags('吃, unknown,去過,想去') === '吃,去過,想去', 'normalize drops unknown tokens');
assert(normalizeStoryTags('bucket list') === '', 'normalize drops non-vocab tags');
assert(normalizeStoryTags('吃,吃,去過') === '吃,去過', 'normalize de-dupes');
assert(normalizeStoryTags('整理') === '整理', 'normalize keeps 整理 tag');
assert(normalizeStoryTags('整理, unknown') === '整理', 'normalize keeps 整理 but still drops unknown tokens');

const storiesCsv = fs.readFileSync(path.join(ROOT, 'data', 'stories.csv'), 'utf8');
assert(/1024,,新竹牛肉麵五選,blog,,@site,blog,Hsinchu,,"吃,去過",,public,2026-09-02,,/.test(storiesCsv),
  'S1024 CSV row must quote the tags field so 吃,去過 stay in tags');
assert(!/Hsinchu,,,吃,去過,,public/.test(storiesCsv), 'S1024 must not split unquoted tags into thumbnail/visibility');
assert(/1025,,陽明山：住一晚，走兩天,blog,,@site,blog,Yangmingshan,,"去過,渡假",,public,2026-09-04,,/.test(storiesCsv),
  'S1025 CSV row must quote the tags field so 去過,渡假 stay in tags');
assert(!/Yangmingshan,,,去過,渡假,,public/.test(storiesCsv), 'S1025 must not split unquoted tags into thumbnail/visibility');
assert(/1027,,東京桌上遊戲市集：怎麼住幕張、哪天充電（2026 秋）,blog,,@site,blog,Makuhari,,"渡假,想去",,public,2026-09-04,,/.test(storiesCsv),
  'S1027 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Makuhari,,,渡假,想去,,public/.test(storiesCsv), 'S1027 must not split unquoted tags into thumbnail/visibility');
assert(/1028,,南特造船廠裡，有隻會走路的大象,blog,,@site,blog,Nantes,,想去,,public,2026-09-05,,/.test(storiesCsv),
  'S1028 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Nantes,,,想去,,public/.test(storiesCsv), 'S1028 must not split tags into thumbnail/visibility');
assert(/1029,,福隆：住一晚，騎舊草嶺,blog,,@site,blog,Fulong,,"渡假,想去",,public,2026-09-05,,/.test(storiesCsv),
  'S1029 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Fulong,,,渡假,想去,,public/.test(storiesCsv), 'S1029 must not split unquoted tags into thumbnail/visibility');
assert(/1030,,秋芳洞：地下十七度，電梯上去是台地,blog,,@site,blog,Akiyoshido,,想去,,public,2026-09-05,,/.test(storiesCsv),
  'S1030 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Akiyoshido,,,想去,,public/.test(storiesCsv), 'S1030 must not split tags into thumbnail/visibility');
assert(/1031,,越生：黒山園釣烤，順路三座瀑布,blog,,@site,blog,Ogose,,想去,,public,2026-09-06,,/.test(storiesCsv),
  'S1031 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Ogose,,,想去,,public/.test(storiesCsv), 'S1031 must not split tags into thumbnail/visibility');
assert(/1032,,河津：山側七座瀑布，海岸另半天,blog,,@site,blog,Kawazu,,想去,,public,2026-09-06,,/.test(storiesCsv),
  'S1032 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kawazu,,,想去,,public/.test(storiesCsv), 'S1032 must not split tags into thumbnail/visibility');
assert(/1033,,立山室堂：兩千四百五十公尺的平地,blog,,@site,blog,Tateyama Murodo,,想去,,public,2026-09-06,,/.test(storiesCsv),
  'S1033 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Tateyama Murodo,,,想去,,public/.test(storiesCsv), 'S1033 must not split tags into thumbnail/visibility');
assert(/1034,,稲取赤尾：住一晚，看漁港與相模灣,blog,,@site,blog,Inatori Akao,,"渡假,想去",,public,2026-09-06,,/.test(storiesCsv),
  'S1034 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Inatori Akao,,,渡假,想去,,public/.test(storiesCsv), 'S1034 must not split unquoted tags into thumbnail/visibility');
assert(/100026,,日本粉雪三選：湯澤、留壽都、富良野,blog,,@site,blog,Japan powder ski,,想去,,public,2026-09-06,,/.test(storiesCsv),
  'S100026 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Japan powder ski,,,想去,,public/.test(storiesCsv), 'S100026 must not split tags into thumbnail/visibility');
assert(/100030,,雙灣：淺水灣騎到白沙灣,blog,,@site,blog,Shuangwan North Coast,,"渡假,想去",,public,2026-09-06,,/.test(storiesCsv),
  'S100030 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Shuangwan North Coast,,,渡假,想去,,public/.test(storiesCsv), 'S100030 must not split unquoted tags into thumbnail/visibility');
assert(/100074,,台東活水湖：住一晚，安靜練開放水域,blog,,@site,blog,Taitung Huoshui Lake,,"渡假,想去",,public,2026-09-14,,/.test(storiesCsv),
  'S100074 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Taitung Huoshui Lake,,,渡假,想去,,public/.test(storiesCsv), 'S100074 must not split unquoted tags into thumbnail/visibility');
assert(/100086,,巴黎 SATISFY：Fuel Station 補給再跑運河,blog,,@site,blog,Paris Satisfy Fuel Station,,"渡假,想去",,public,2026-09-15,,/.test(storiesCsv),
  'S100086 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Paris Satisfy Fuel Station,,,渡假,想去,,public/.test(storiesCsv), 'S100086 must not split unquoted tags into thumbnail/visibility');
assert(/100088,,神保町書泉グランデ：五樓鐵道迷的櫃,blog,,@site,blog,Jimbocho Shosen Grande 5F Railway,,想去,,public,2026-09-16,,/.test(storiesCsv),
  'S100088 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Jimbocho Shosen Grande 5F Railway,,,想去,,public/.test(storiesCsv), 'S100088 must not split tags into thumbnail/visibility');
assert(/100092,,群馬四万温泉・豊島屋：渓流掛流し，住一晚聽川,blog,,@site,blog,Shima Onsen Toshimaya Nakanojo Gunma,,"渡假,想去",,public,2026-09-18,,/.test(storiesCsv),
  'S100092 CSV row must quote the tags field so 渡假,想去 stay in tags');
assert(!/Shima Onsen Toshimaya Nakanojo Gunma,,,渡假,想去,,public/.test(storiesCsv), 'S100092 must not split unquoted tags into thumbnail/visibility');
assert(/100094,,大分壁湯温泉・福元屋：洞窟混浴，住一晚,blog,,@site,blog,Kabeyu Onsen Fukumotoya Oita,,想去,,public,2026-09-18,,/.test(storiesCsv),
  'S100094 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kabeyu Onsen Fukumotoya Oita,,,想去,,public/.test(storiesCsv), 'S100094 must not split tags into thumbnail/visibility');
assert(/100093,,群馬法師温泉・長寿館：山間一軒宿，住一晚,blog,,@site,blog,Hoshi Onsen Chojukan Minakami Gunma,,想去,,public,2026-09-18,,/.test(storiesCsv),
  'S100093 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Hoshi Onsen Chojukan Minakami Gunma,,,想去,,public/.test(storiesCsv), 'S100093 must not split tags into thumbnail/visibility');
assert(/100099,,神樂坂：簡訊密碼開鎖——燻製泉屋的預約晚餐,blog,,@site,blog,Kagurazaka Kunsei Izumiya Shinjuku,,想去,,public,2026-09-19,,/.test(storiesCsv),
  'S100099 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kagurazaka Kunsei Izumiya Shinjuku,,,想去,,public/.test(storiesCsv), 'S100099 must not split tags into thumbnail/visibility');
assert(/100102,,東京工藝節’26：到巨人城體育場摸木材質感,blog,,@site,blog,Tokyo Craft Festival 2026 Giants Town Stadium,,想去,,public,2026-09-19,,/.test(storiesCsv),
  'S100102 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Tokyo Craft Festival 2026 Giants Town Stadium,,,想去,,public/.test(storiesCsv), 'S100102 must not split tags into thumbnail/visibility');
assert(/100104,,西伊豆雲見園：漁村海鹽泉住一晚,blog,,@site,blog,Kumomi-en Kumomi Onsen Matsuzaki Shizuoka,,想去,,public,2026-09-19,,/.test(storiesCsv),
  'S100104 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kumomi-en Kumomi Onsen Matsuzaki Shizuoka,,,想去,,public/.test(storiesCsv), 'S100104 must not split tags into thumbnail/visibility');
assert(/100106,,新穗高槍見館：山岳絕景住一晚,blog,,@site,blog,Yarimikan Shinhotaka Okuhida Gifu,,想去,,public,2026-09-19,,/.test(storiesCsv),
  'S100106 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Yarimikan Shinhotaka Okuhida Gifu,,,想去,,public/.test(storiesCsv), 'S100106 must not split tags into thumbnail/visibility');
assert(/100105,,栃尾又寶巖堂：外湯溫溫泡住一晚,blog,,@site,blog,Hougandou Tochiomata Onsen Uonuma Niigata,,想去,,public,2026-09-19,,/.test(storiesCsv),
  'S100105 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Hougandou Tochiomata Onsen Uonuma Niigata,,,想去,,public/.test(storiesCsv), 'S100105 must not split tags into thumbnail/visibility');
assert(/100111,,京都綠壽庵清水：百萬遍金平糖專賣一訪,blog,,@site,blog,Kyoto Ryokujuan Shimizu Hyakumanben Konpeito,,想去,,public,2026-09-21,,/.test(storiesCsv),
  'S100111 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kyoto Ryokujuan Shimizu Hyakumanben Konpeito,,,想去,,public/.test(storiesCsv), 'S100111 must not split tags into thumbnail/visibility');
assert(/100110,,京都開化堂：手造茶筒老舖一訪,blog,,@site,blog,Kyoto Kaikado Shimogyo Tea Caddy,,想去,,public,2026-09-21,,/.test(storiesCsv),
  'S100110 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kyoto Kaikado Shimogyo Tea Caddy,,,想去,,public/.test(storiesCsv), 'S100110 must not split tags into thumbnail/visibility');
assert(/100118,,大阪田尻漁港朝市：週日早鳥海鮮半日,blog,,@site,blog,Tajiri Asaichi Sennan Osaka,,想去,,public,2026-09-24,,,ioksengtan/.test(storiesCsv),
  'S100118 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Tajiri Asaichi Sennan Osaka,,,想去,,public/.test(storiesCsv), 'S100118 must not split tags into thumbnail/visibility');
assert(/100112,,京都永樂屋一帶：室町手拭棉布半日,blog,,@site,blog,Kyoto Eirakuya Muromachi Tenugui,,想去,,public,2026-09-24,,,ioksengtan/.test(storiesCsv),
  'S100112 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kyoto Eirakuya Muromachi Tenugui,,,想去,,public/.test(storiesCsv), 'S100112 must not split tags into thumbnail/visibility');
assert(/100122,,京都一保堂一帶：寺町二条茶葉和菓子半日,blog,,@site,blog,Kyoto Ippodo Teramachi Tea Wagashi,,想去,,public,2026-09-24,,,ioksengtan/.test(storiesCsv),
  'S100122 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Kyoto Ippodo Teramachi Tea Wagashi,,,想去,,public/.test(storiesCsv), 'S100122 must not split tags into thumbnail/visibility');
assert(/100085,,西伊豆堂之島：遊船、公園、海邊隱湯,blog,,@site,blog,Nishi-Izu Dogashima boat park onsen,,想去,,public,2026-09-24,,,ioksengtan/.test(storiesCsv),
  'S100085 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Nishi-Izu Dogashima boat park onsen,,,想去,,public/.test(storiesCsv), 'S100085 must not split tags into thumbnail/visibility');
assert(/100126,,礁溪住一晚：走五峰旗短瀑,blog,,@site,blog,Jiaoxi overnight Wufengqi short waterfall,,想去,,public,2026-09-24,,,ioksengtan/.test(storiesCsv),
  'S100126 CSV row must keep single-token 想去 in tags with no comma spill');
assert(!/Jiaoxi overnight Wufengqi short waterfall,,,想去,,public/.test(storiesCsv), 'S100126 must not split tags into thumbnail/visibility');
const landmarksCsv = fs.readFileSync(path.join(ROOT, 'data', 'landmarks.csv'), 'utf8');
assert(/100259,100110,開化堂本店（茶筒の開化堂）,,,"/.test(landmarksCsv),
  'landmark 100259 must keep empty lat and lng — do not invent coords');
assert(!/100259,100110,開化堂本店（茶筒の開化堂）,[\d]/.test(landmarksCsv),
  'landmark 100259 must not fill a numeric lat');
assert(/100282,100112,宮脇賣扇庵 京都本店,,,/.test(landmarksCsv),
  'landmark 100282 must keep empty lat and lng — do not invent coords');
assert(!/100282,100112,宮脇賣扇庵 京都本店,[\d]/.test(landmarksCsv),
  'landmark 100282 must not fill a numeric lat');
assert(/100286,100122,二條若狭屋 寺町店,35\.013382,135\.767517,/.test(landmarksCsv),
  'landmark 100286 lat/lng');
assert(/100286,100122,二條若狭屋 寺町店,35\.013382,135\.767517,.*座標為約略位置：日本國土地理院地址查詢「京都市中京区榎木町67」。/.test(landmarksCsv),
  'landmark 100286 approximate-location note');
assert(!/100286,100122,二條若狭屋 寺町店,.*座標未知/.test(landmarksCsv),
  'landmark 100286 must drop 座標未知');
assert(/100287,100122,船はしや総本店,35\.01383,135\.767069,/.test(landmarksCsv),
  'landmark 100287 lat/lng');
assert(/100287,100122,船はしや総本店,35\.01383,135\.767069,.*非三条大橋「本家船はしや」。/.test(landmarksCsv),
  'landmark 100287 approximate-location note');
assert(!/100287,100122,船はしや総本店,.*座標未知/.test(landmarksCsv),
  'landmark 100287 must drop 座標未知');


assert(blogJs.includes('injectStoryHashtags'), 'blog.js should render story hashtags');
assert(/function refreshDynamicI18n\(\) \{[\s\S]*injectStoryHashtags\(vis/.test(blogJs),
  'language overlay must re-inject hashtags after replacing story HTML');
assert(/function refreshDynamicI18n\(\) \{[\s\S]*injectFieldNoteHeader\(vis/.test(blogJs),
  'language overlay must re-inject the field note after replacing story HTML');
assert(blogJs.includes("i18nText('field.entry', '現場筆記')"), 'field note label is 現場筆記');
assert(!/entryLine = 'FIELD ENTRY'/.test(blogJs), 'field note must not hard-code FIELD ENTRY');
assert(indexJs.includes('hashtagsHtml'), 'index.js should render story hashtags on homepage list');
assert(fs.readFileSync(path.join(ROOT, 'js', 'static-data.js'), 'utf8').includes('parseAllowedTags'),
  'static-data.js should filter tags to the public vocabulary');

// i18n: chrome dictionary + story overlays (no duplicate CSV rows, no /api)
const langJs = fs.readFileSync(path.join(ROOT, 'js', 'language.js'), 'utf8');
assert(langJs.includes('ListmapI18n'), 'language.js should export ListmapI18n');
assert(langJs.includes("'zh-TW'"), 'language.js Traditional Chinese locale');
assert(langJs.includes("'nav.home'"), 'language.js chrome keys');
assert(langJs.includes('data/story-i18n.json'), 'language.js loads static story-i18n JSON');
assert(!/\/api/.test(langJs), 'language.js must not call /api');

const sandbox = {
  window: {
    localStorage: { getItem: function () { return null; }, setItem: function () {} }
  },
  console: console
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(langJs, sandbox);
const I18n = sandbox.window.ListmapI18n;
assert(I18n, 'ListmapI18n attached to window');
assert(I18n.detectLocaleFrom(['en-US']) === 'en', 'en-US → en');
assert(I18n.detectLocaleFrom(['en']) === 'en', 'en → en');
assert(I18n.detectLocaleFrom(['zh-TW']) === 'zh-TW', 'zh-TW stays');
assert(I18n.detectLocaleFrom(['zh-Hant-TW']) === 'zh-TW', 'zh-Hant → zh-TW');
assert(I18n.detectLocaleFrom(['ja-JP']) === 'zh-TW', 'unknown browser language falls back to zh-TW');
assert(I18n.detectLocaleFrom(['zh-CN']) === 'zh-TW', 'zh-CN falls back to Traditional Chinese');
assert(I18n.detectLocaleFrom([]) === 'zh-TW', 'empty languages → zh-TW');
I18n.setLocale('en', { persist: false, force: true });
assert(I18n.t('nav.home') === 'Home', 'English chrome');
I18n.setLocale('zh-TW', { persist: false, force: true });
assert(I18n.t('nav.home') === '首頁', 'Traditional Chinese chrome');
assert(I18n.t('field.entry') === '現場筆記', 'zh-TW field note label');
I18n.setLocale('en', { persist: false, force: true });
assert(I18n.t('field.entry') === 'FIELD ENTRY', 'en field note label');
assert(I18n.t('nav.cityStorybooks') === 'City Storybooks', 'en city storybooks nav label');
assert(I18n.t('nav.dailyFive') === 'Daily World Five', 'en daily world five nav label');
assert(I18n.t('nav.tripGacha') === 'Trip Gacha', 'en trip gacha nav label');
I18n.setLocale('zh-TW', { persist: false, force: true });
assert(I18n.t('nav.cityStorybooks') === '城市繪本集', 'zh-TW city storybooks nav label');
assert(I18n.t('nav.dailyFive') === '每日全球五大事', 'zh-TW daily world five nav label');
assert(I18n.t('nav.tripGacha') === '行程扭蛋機', 'zh-TW trip gacha nav label');

const storyI18nPath = path.join(ROOT, 'data', 'story-i18n.json');
assert(fs.existsSync(storyI18nPath), 'data/story-i18n.json missing');
const storyI18n = JSON.parse(fs.readFileSync(storyI18nPath, 'utf8'));
assert(storyI18n['1024'] && storyI18n['1024'].en, 'S1024 English overlay');
assert(/Hsinchu/i.test(storyI18n['1024'].en.title), 'S1024 English title');
assert((storyI18n['1024'].en.html.match(/class="map-place-link"/g) || []).length >= 5, 'S1024 EN place links');
['475', '476', '477', '478', '479'].forEach(id => {
  assert(storyI18n['1024'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1024 EN landmark ' + id);
});
assert(storyI18n['1024'].en.html.indexOf('璽子牛肉麵') !== -1, 'S1024 EN keeps original shop name');
assert(!storyI18n['1024']['zh-TW'], 'do not duplicate Traditional Chinese body in story-i18n.json');
assert(storyI18n['1025'] && storyI18n['1025'].en, 'S1025 English overlay');
assert(/Yangmingshan/i.test(storyI18n['1025'].en.title), 'S1025 English title');
assert((storyI18n['1025'].en.html.match(/class="map-place-link"/g) || []).length >= 9, 'S1025 EN place links');
['480', '481', '482', '483', '484', '485'].forEach(id => {
  assert(storyI18n['1025'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1025 EN landmark ' + id);
});
assert(storyI18n['1025'].en.html.indexOf('javascript:zoomto') === -1, 'S1025 EN must not use javascript:zoomto');
assert(storyI18n['1025'].en.html.indexOf('憨丙厝地') !== -1, 'S1025 EN keeps 憨丙厝地 name');
assert(storyI18n['1025'].en.html.indexOf('catch your breath') !== -1 || storyI18n['1025'].en.html.indexOf('補草鞋') !== -1,
  'S1025 EN keeps the straw-sandal rest line');
assert(!storyI18n['1025']['zh-TW'], 'do not duplicate Traditional Chinese body for S1025 in story-i18n.json');
assert(storyI18n['1027'] && storyI18n['1027'].en, 'S1027 English overlay');
assert(/Makuhari/i.test(storyI18n['1027'].en.title), 'S1027 English title');
assert((storyI18n['1027'].en.html.match(/class="map-place-link"/g) || []).length === 4, 'S1027 EN place links');
['491', '492', '493', '494'].forEach(id => {
  assert(storyI18n['1027'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1027 EN landmark ' + id);
});
assert(storyI18n['1027'].en.html.indexOf('javascript:zoomto') === -1, 'S1027 EN must not use javascript:zoomto');
assert(storyI18n['1027'].en.html.indexOf('幕張メッセ') !== -1, 'S1027 EN keeps 幕張メッセ name');
assert(storyI18n['1027'].en.html.indexOf('海浜幕張') !== -1, 'S1027 EN station link says 海浜幕張');
assert(storyI18n['1027'].en.html.indexOf('湯楽の里') !== -1, 'S1027 EN keeps 湯楽の里 name');
assert(/tabletop market/i.test(storyI18n['1027'].en.title), 'S1027 EN title matches v5 tabletop-market wording');
assert(storyI18n['1027'].en.html.indexOf('do not commute from Shinjuku') !== -1, 'S1027 EN heading matches v5 Makuhari-not-Shinjuku');
assert(storyI18n['1027'].en.html.indexOf('leave another day for the legs') !== -1, 'S1027 EN heading matches v5 extra day for the legs');
assert(!storyI18n['1027']['zh-TW'], 'do not duplicate Traditional Chinese body for S1027 in story-i18n.json');
assert(storyI18n['1028'] && storyI18n['1028'].en, 'S1028 English overlay');
assert(/Nantes/i.test(storyI18n['1028'].en.title), 'S1028 English title');
assert((storyI18n['1028'].en.html.match(/class="map-place-link"/g) || []).length === 6, 'S1028 EN place links');
['495', '496', '497', '498', '499'].forEach(id => {
  assert(storyI18n['1028'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1028 EN landmark ' + id);
});
assert(storyI18n['1028'].en.html.indexOf('javascript:zoomto') === -1, 'S1028 EN must not use javascript:zoomto');
assert(storyI18n['1028'].en.html.indexOf("Les Machines de l'Île") !== -1, 'S1028 EN keeps Machines name');
assert(storyI18n['1028'].en.html.indexOf('Grand Éléphant') !== -1, 'S1028 EN keeps Grand Éléphant');
assert(storyI18n['1028'].en.html.indexOf('Les Anneaux') !== -1, 'S1028 EN keeps Les Anneaux');
assert(storyI18n['1028'].en.html.indexOf('Hangar à Bananes') !== -1, 'S1028 EN keeps Hangar');
assert(storyI18n['1028'].en.html.indexOf('Grue Titan grise') !== -1, 'S1028 EN keeps grey Titan');
assert(storyI18n['1028'].en.html.indexOf("Mémorial de l'abolition") !== -1, 'S1028 EN keeps memorial name');
assert(!storyI18n['1028']['zh-TW'], 'do not duplicate Traditional Chinese body for S1028 in story-i18n.json');
assert(storyI18n['1029'] && storyI18n['1029'].en, 'S1029 English overlay');
assert(/Fulong/i.test(storyI18n['1029'].en.title), 'S1029 English title');
assert(/Old Caoling/i.test(storyI18n['1029'].en.title), 'S1029 EN title keeps Old Caoling');
assert((storyI18n['1029'].en.html.match(/class="map-place-link"/g) || []).length === 11, 'S1029 EN place links');
['500', '501', '502', '503', '504', '505'].forEach(id => {
  assert(storyI18n['1029'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1029 EN landmark ' + id);
});
assert(storyI18n['1029'].en.html.indexOf('javascript:zoomto') === -1, 'S1029 EN must not use javascript:zoomto');
assert(storyI18n['1029'].en.html.indexOf('福隆車站') !== -1, 'S1029 EN keeps 福隆車站 name');
assert(storyI18n['1029'].en.html.indexOf('舊草嶺隧道') !== -1, 'S1029 EN keeps 舊草嶺隧道');
assert(storyI18n['1029'].en.html.indexOf('北口') !== -1, 'S1029 EN keeps 北口');
assert(storyI18n['1029'].en.html.indexOf('南口') !== -1, 'S1029 EN keeps 南口');
assert(storyI18n['1029'].en.html.indexOf('福隆遊客中心') !== -1, 'S1029 EN keeps visitor centre name');
assert(storyI18n['1029'].en.html.indexOf('海水浴場') !== -1, 'S1029 EN keeps 海水浴場');
assert(storyI18n['1029'].en.html.indexOf('龍門吊橋') !== -1, 'S1029 EN keeps 龍門吊橋');
assert(storyI18n['1029'].en.html.indexOf('福容') !== -1, 'S1029 EN keeps 福容');
assert(!storyI18n['1029']['zh-TW'], 'do not duplicate Traditional Chinese body for S1029 in story-i18n.json');
assert(storyI18n['1030'] && storyI18n['1030'].en, 'S1030 English overlay');
assert(/Akiyoshido/i.test(storyI18n['1030'].en.title), 'S1030 English title');
assert((storyI18n['1030'].en.html.match(/class="map-place-link"/g) || []).length === 5, 'S1030 EN place links');
['506', '507', '508', '509', '510'].forEach(id => {
  assert(storyI18n['1030'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1030 EN landmark ' + id);
});
assert(storyI18n['1030'].en.html.indexOf('javascript:zoomto') === -1, 'S1030 EN must not use javascript:zoomto');
assert(storyI18n['1030'].en.html.indexOf('秋芳洞正面入口') !== -1, 'S1030 EN keeps 秋芳洞正面入口 name');
assert(storyI18n['1030'].en.html.indexOf('百枚皿') !== -1, 'S1030 EN keeps 百枚皿');
assert(storyI18n['1030'].en.html.indexOf('黃金柱') !== -1, 'S1030 EN keeps 黃金柱');
assert(storyI18n['1030'].en.html.indexOf('冒險コース') !== -1, 'S1030 EN keeps 冒險コース');
assert(storyI18n['1030'].en.html.indexOf('カルスト展望台') !== -1, 'S1030 EN keeps カルスト展望台');
assert(!storyI18n['1030']['zh-TW'], 'do not duplicate Traditional Chinese body for S1030 in story-i18n.json');
assert(storyI18n['1031'] && storyI18n['1031'].en, 'S1031 English overlay');
assert(/Ogose/i.test(storyI18n['1031'].en.title), 'S1031 English title');
assert(/Kuroyamaen/i.test(storyI18n['1031'].en.title), 'S1031 EN title keeps Kuroyamaen');
assert((storyI18n['1031'].en.html.match(/class="map-place-link"/g) || []).length === 4, 'S1031 EN place links');
['511', '512', '513', '514'].forEach(id => {
  assert(storyI18n['1031'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1031 EN landmark ' + id);
});
assert(storyI18n['1031'].en.html.indexOf('javascript:zoomto') === -1, 'S1031 EN must not use javascript:zoomto');
assert(storyI18n['1031'].en.html.indexOf('黒山園') !== -1, 'S1031 EN keeps 黒山園 name');
assert(storyI18n['1031'].en.html.indexOf('黒山三滝') !== -1, 'S1031 EN keeps 黒山三滝');
assert(storyI18n['1031'].en.html.indexOf('町營停車場') !== -1, 'S1031 EN keeps 町營停車場');
assert(storyI18n['1031'].en.html.indexOf('越生站') !== -1, 'S1031 EN keeps 越生站');
assert(!storyI18n['1031']['zh-TW'], 'do not duplicate Traditional Chinese body for S1031 in story-i18n.json');
assert(storyI18n['1032'] && storyI18n['1032'].en, 'S1032 English overlay');
assert(/Kawazu/i.test(storyI18n['1032'].en.title), 'S1032 English title');
assert((storyI18n['1032'].en.html.match(/class="map-place-link"/g) || []).length === 6, 'S1032 EN place links');
['515', '516', '517', '518', '519', '520'].forEach(id => {
  assert(storyI18n['1032'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1032 EN landmark ' + id);
});
assert(storyI18n['1032'].en.html.indexOf('javascript:zoomto') === -1, 'S1032 EN must not use javascript:zoomto');
assert(storyI18n['1032'].en.html.indexOf('河津駅') !== -1, 'S1032 EN keeps 河津駅 name');
assert(storyI18n['1032'].en.html.indexOf('河津七滝') !== -1, 'S1032 EN keeps 河津七滝');
assert(storyI18n['1032'].en.html.indexOf('天城荘') !== -1, 'S1032 EN keeps 天城荘');
assert(storyI18n['1032'].en.html.indexOf('峰温泉大噴湯公園') !== -1, 'S1032 EN keeps 峰温泉大噴湯公園');
assert(storyI18n['1032'].en.html.indexOf('今井浜') !== -1, 'S1032 EN keeps 今井浜');
assert(storyI18n['1032'].en.html.indexOf('舟戸の番屋') !== -1, 'S1032 EN keeps 舟戸の番屋');
assert(storyI18n['1032'].en.html.indexOf('images/stories/1032/odaru-fall.jpg') !== -1, 'S1032 EN keeps odaru-fall');
assert(storyI18n['1032'].en.html.indexOf('images/stories/1032/funado-banya.jpg') !== -1, 'S1032 EN keeps funado-banya');
assert(!storyI18n['1032']['zh-TW'], 'do not duplicate Traditional Chinese body for S1032 in story-i18n.json');
assert(storyI18n['1033'] && storyI18n['1033'].en, 'S1033 English overlay');
assert(/Tateyama Murodo/i.test(storyI18n['1033'].en.title), 'S1033 English title');
assert((storyI18n['1033'].en.html.match(/class="map-place-link"/g) || []).length === 4, 'S1033 EN place links');
['521', '522', '523', '524'].forEach(id => {
  assert(storyI18n['1033'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1033 EN landmark ' + id);
});
assert(storyI18n['1033'].en.html.indexOf('javascript:zoomto') === -1, 'S1033 EN must not use javascript:zoomto');
assert(storyI18n['1033'].en.html.indexOf('立山駅') !== -1, 'S1033 EN keeps 立山駅 name');
assert(storyI18n['1033'].en.html.indexOf('室堂') !== -1, 'S1033 EN keeps 室堂');
assert(storyI18n['1033'].en.html.indexOf('みくりが池') !== -1, 'S1033 EN keeps みくりが池');
assert(storyI18n['1033'].en.html.indexOf('彌陀ヶ原') !== -1, 'S1033 EN keeps 彌陀ヶ原');
assert(!storyI18n['1033']['zh-TW'], 'do not duplicate Traditional Chinese body for S1033 in story-i18n.json');
assert(storyI18n['1034'] && storyI18n['1034'].en, 'S1034 English overlay');
assert(/Inatori Akao/i.test(storyI18n['1034'].en.title), 'S1034 English title');
assert((storyI18n['1034'].en.html.match(/class="map-place-link"/g) || []).length === 3, 'S1034 EN place links');
['525', '526', '527'].forEach(id => {
  assert(storyI18n['1034'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S1034 EN landmark ' + id);
});
assert(storyI18n['1034'].en.html.indexOf('javascript:zoomto') === -1, 'S1034 EN must not use javascript:zoomto');
assert(storyI18n['1034'].en.html.indexOf('稲取赤尾ホテル') !== -1, 'S1034 EN keeps 稲取赤尾ホテル name');
assert(storyI18n['1034'].en.html.indexOf('伊豆稲取駅') !== -1, 'S1034 EN keeps 伊豆稲取駅');
assert(storyI18n['1034'].en.html.indexOf('稲取漁港／こらっしぇ') !== -1, 'S1034 EN keeps 稲取漁港／こらっしぇ');
assert(!storyI18n['1034']['zh-TW'], 'do not duplicate Traditional Chinese body for S1034 in story-i18n.json');
assert(storyI18n['100026'] && storyI18n['100026'].en, 'S100026 English overlay');
assert(/powder/i.test(storyI18n['100026'].en.title), 'S100026 English title');
assert((storyI18n['100026'].en.html.match(/class="map-place-link"/g) || []).length === 3, 'S100026 EN place links');
['100029', '100030', '100031'].forEach(id => {
  assert(storyI18n['100026'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S100026 EN landmark ' + id);
});
assert(storyI18n['100026'].en.html.indexOf('javascript:zoomto') === -1, 'S100026 EN must not use javascript:zoomto');
assert(storyI18n['100026'].en.html.indexOf('石打丸山') !== -1, 'S100026 EN keeps 石打丸山');
assert(storyI18n['100026'].en.html.indexOf('留壽都度假村') !== -1, 'S100026 EN keeps 留壽都度假村');
assert(storyI18n['100026'].en.html.indexOf('富良野滑雪場') !== -1, 'S100026 EN keeps 富良野滑雪場');
assert(storyI18n['100026'].en.html.indexOf('data-landmark="100001"') === -1, 'S100026 EN must not reuse 100001');
assert(storyI18n['100026'].en.html.indexOf('data-landmark="100015"') === -1, 'S100026 EN must not reuse 100015');
assert(!storyI18n['100026']['zh-TW'], 'do not duplicate Traditional Chinese body for S100026 in story-i18n.json');
assert(storyI18n['100030'] && storyI18n['100030'].en, 'S100030 English overlay');
assert(/Shuangwan/i.test(storyI18n['100030'].en.title), 'S100030 English title');
assert((storyI18n['100030'].en.html.match(/class="map-place-link"/g) || []).length === 4, 'S100030 EN place links');
['100032', '100033', '100034', '100035'].forEach(id => {
  assert(storyI18n['100030'].en.html.indexOf('data-landmark="' + id + '"') !== -1, 'S100030 EN landmark ' + id);
});
assert(storyI18n['100030'].en.html.indexOf('javascript:zoomto') === -1, 'S100030 EN must not use javascript:zoomto');
assert(storyI18n['100030'].en.html.indexOf('淺水灣') !== -1, 'S100030 EN keeps 淺水灣');
assert(storyI18n['100030'].en.html.indexOf('芝蘭公園海上觀景平台') !== -1, 'S100030 EN keeps 芝蘭公園海上觀景平台');
assert(storyI18n['100030'].en.html.indexOf('白沙灣') !== -1, 'S100030 EN keeps 白沙灣');
assert(storyI18n['100030'].en.html.indexOf('白沙灣遊客中心') !== -1, 'S100030 EN keeps 白沙灣遊客中心');
assert(storyI18n['100030'].en.html.indexOf('data-landmark="100029"') === -1, 'S100030 EN must not reuse powder 100029');
assert(storyI18n['100030'].en.html.indexOf('data-landmark="100030"') === -1, 'S100030 EN must not reuse powder 100030');
assert(storyI18n['100030'].en.html.indexOf('data-landmark="100031"') === -1, 'S100030 EN must not reuse powder 100031');
assert(!storyI18n['100030']['zh-TW'], 'do not duplicate Traditional Chinese body for S100030 in story-i18n.json');
assert(storyI18n['1002'] && storyI18n['1002'].en && storyI18n['1002'].en.html, 'Tokyo S1002 English overlay');
assert(!onDisk.stories.filter(s => s.story_id === '1024').length || onDisk.stories.filter(s => s.story_id === '1024').length === 1, 'S1024 must not duplicate CSV rows');
assert(onDisk.landmarks.find(l => l.story_id === '1024' && l.landmark_id === '476').name === '璽子牛肉麵', 'pin name stays original in static JSON');

assert(blogHtml.includes('data-lang="zh-TW"') && blogHtml.includes('data-lang="en"'), 'blog language switcher');
assert(blogHtml.includes('data-i18n="nav.home"'), 'blog chrome through data-i18n');
assert(blogJs.includes('ListmapI18n'), 'blog.js uses ListmapI18n');
assert(blogJs.includes('invalidateSize'), 'language switch should invalidateSize');
assert(/function afterLanguageChange\(\) \{\s*refreshDynamicI18n\(\);[\s\S]*?invalidateSize/.test(blogJs), 'afterLanguageChange invalidateSize');
const afterLang = blogJs.match(/function afterLanguageChange\(\) \{[\s\S]*?\n    \}/);
assert(afterLang && !/initMap/.test(afterLang[0]), 'language switch must not re-init the map');
assert(!/location\.reload/.test(blogJs), 'language switch must not reload the page');
assert(/bindPopup\('<b>' \+ lm\.name/.test(blogJs), 'pin popup uses original landmark name');

assert(indexHtml.includes('data-i18n="nav.explore"'), 'homepage exploration nav through data-i18n');
assert(indexHtml.includes('data-lang="en"'), 'homepage language switcher');
assert(indexJs.includes('ListmapI18n'), 'index.js uses ListmapI18n');
assert(indexJs.includes('invalidateSize'), 'homepage language switch invalidateSize');

const GOATCOUNTER_SNIPPET = '<script data-goatcounter="https://ioksengtan.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>';
[['index.html', indexHtml], ['blog.html', blogHtml], ['about.html', aboutHtml]].forEach(([name, html]) => {
  assert(html.includes(GOATCOUNTER_SNIPPET), name + ' includes the official GoatCounter snippet verbatim');
  assert(!/googletagmanager|google-analytics|gtag\(/.test(html), name + ' must not load Google Analytics (cookie-less GoatCounter only)');
});

const {
  PAGES_ORIGIN,
  DEFAULT_OG_IMAGE,
  storyPageRel,
  absolutePagesUrl,
  shareableStories,
  buildStoryPageHtml,
  buildStoryPayload,
  storyJsonRel,
  compileStoryPages,
  generatedOgRel,
  ogImageRel,
} = require('./compile-story-pages');
const { listStorySourceImages, destAlreadyPresent, coverCreditLines } = require('./compile-og-images');
const { buildSitemapXml, buildRobotsTxt, compileSitemap } = require('./compile-sitemap');

assert(PAGES_ORIGIN === 'https://ioksengtan.github.io/Listmap_v0d3', 'Pages origin must stay on github.io (no custom domain)');
assert(storyPageRel('1024') === 'stories/1024.html', 'story path');
assert(storyPageRel('100026') === 'stories/100026.html', '100000+ lane story path');
assert(absolutePagesUrl('stories/1024.html') === 'https://ioksengtan.github.io/Listmap_v0d3/stories/1024.html', 'absolute story URL');
assert(absolutePagesUrl(DEFAULT_OG_IMAGE) === 'https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png', 'absolute default OG image');
assert(fs.existsSync(path.join(ROOT, DEFAULT_OG_IMAGE)), 'default OG image must be checked in');
assert(fs.statSync(path.join(ROOT, DEFAULT_OG_IMAGE)).size > 1000, 'default OG image should not be empty');
assert(fs.statSync(path.join(ROOT, DEFAULT_OG_IMAGE)).size < 500000, 'default OG image should stay small for crawlers');

const shareable = shareableStories(payload.stories, blogHtml);
const shareableIds = shareable.map(s => s.story_id);
const expectedShareIds = ['100426', '100421', '100403', '100399', '100398', '100388', '100386', '1024', '1025', '1027', '1028', '1029', '1030', '1031', '1032', '1033', '1034', '100023', '100024', '100026', '100030', '100032', '100033', '100034', '100035', '100036', '100037', '100038', '100039', '100040', '100041', '100042', '100043', '100044', '100045', '100046', '100047', '100048', '100049', '100050', '100051', '100052', '100053', '100054', '100055', '100057', '100059', '100060', '100062', '100063', '100064', '100065', '100066', '100067', '100068', '100069', '100070', '100071', '100072', '100073', '100074', '100075', '100078', '100079', '100080', '100081', '100082', '100083', '100084', '100085', '100086', '100088', '100092', '100093', '100094', '100099', '100102', '100104', '100106', '100105', '100111', '100110', '100116', '100117', '100118', '100112', '100122', '100121', '100126', '100124', '100128', '100129', '100132', '100131', '100135', '100147', '100146', '100149', '100148', '100155', '100156', '100159', '100160', '100161', '100168', '100163', '100164', '100166', '100170', '100174', '100158', '100177', '100172', '100184', '100191', '100192', '100195', '100189', '100197', '100203', '100205', '100207', '100209', '100211', '100213', '100215', '100217', '100219', '100221', '100223', '100228', '100230', '100225', '100232', '100238', '100241', '100243', '100246', '100248', '100252', '100257', '100262', '100265', '100274', '100154', '100285', '100289', '100291', '100295', '100304', '100316', '100329', '100351', '100344', '100349', '100366', '100302', '100307', '100255', '100310', '100312', '100314', '100321', '100346', '100373', '100380'];

expectedShareIds.forEach(id => {
  assert(shareableIds.indexOf(id) !== -1, 'shareable list must include public story ' + id);
});
assert(shareableIds.indexOf('1001') === -1, 'internal Heidelberg must not get a public share page');
assert(shareableIds.indexOf('258') === -1, 'NY test story must not get a public share page');
assert(shareableIds.length === expectedShareIds.length,
  'shareable set must be exactly the public blog stories, got ' + shareableIds.join(','));

assert(coverCreditLines('100156', blogHtml)[0] === '照片：皓月旗／Wikimedia Commons／CC BY-SA 4.0', '100156 cover credit');
assert(coverCreditLines('100158', blogHtml)[0] === '照片：Jakub Hałun／Wikimedia Commons／CC BY-SA 4.0', '100158 cover credit strips the work title');
assert(coverCreditLines('100174', blogHtml)[0] === '照片：Maulits／Wikimedia Commons／CC BY-SA 4.0', '100174 cover credit');
assert(coverCreditLines('100184', blogHtml)[0] === '照片：Suicasmo／Wikimedia Commons／CC BY-SA 4.0（本站裁切）', '100184 cropped share image says 本站裁切 (CREDITS.md og row)');
assert(coverCreditLines('100189', blogHtml)[0] === '照片：Suicasmo／Wikimedia Commons／CC BY-SA 4.0（本站裁切）', '100189 cropped share image says 本站裁切 (CREDITS.md og row)');
assert(coverCreditLines('100228', blogHtml)[0] === '照片：Soica2001／Wikimedia Commons／公有領域（本站裁切）', '100228 cropped share image says 本站裁切 (CREDITS.md og row)');
assert(coverCreditLines('100248', blogHtml)[0] === '照片：Triglav／Wikimedia Commons／CC BY-SA 3.0（本站裁切）', '100248 cropped share image says 本站裁切 (CREDITS.md og row)');
assert(coverCreditLines('100316', blogHtml)[0] === '照片：Qurren／Wikimedia Commons／CC BY-SA 4.0（本站裁切並加署名條）', '100316 share image says 本站裁切並加署名條 (CREDITS.md og row)');
assert(coverCreditLines('1024', blogHtml)[0] === '照片：Jirka Matousek／Wikimedia Commons／CC BY 2.0', '1024 caption credit');
assert(coverCreditLines('100085', blogHtml)[0] === '照片：Photos of Japan／Wikimedia Commons／CC0', '100085 credit comes from CREDITS.md');
assert(coverCreditLines('100131', blogHtml)[0] === '照片：別府市（別府画像ライブラリー）', '100131 keeps the caption credit without inventing a license');
expectedShareIds.forEach(id => {
  const lines = coverCreditLines(id, blogHtml);
  assert(lines[lines.length - 1] === require('./compile-og-images').SITE_SIGNATURE, id + ' share image ends with the site signature');
  lines.forEach(line => {
    assert(!require('./compile-og-images').FORBIDDEN_NAME.test(line), id + ' share credit must not use a personal name');
  });
});

const staticDataJs = fs.readFileSync(path.join(ROOT, 'js', 'static-data.js'), 'utf8');
{
  const tagSandbox = { window: {}, location: { pathname: '/' } };
  tagSandbox.$ = function () { return { on: function () {} }; };
  tagSandbox.document = {};
  vm.createContext(tagSandbox);
  vm.runInContext(staticDataJs, tagSandbox);
  const ListmapDataForTags = tagSandbox.window.ListmapData;
  assert(ListmapDataForTags.ALLOWED_STORY_TAGS.indexOf('整理') !== -1, 'static-data.js allowed tags include 整理');
  assert(ListmapDataForTags.parseAllowedTags('整理').join(',') === '整理', 'frontend keeps 整理 tag');
  assert(ListmapDataForTags.parseAllowedTags('整理,bucket list').join(',') === '整理', 'frontend still drops unknown tags');
  assert(ListmapDataForTags.parseAllowedTags('bucket list').length === 0, 'frontend drops non-vocab tags');
  assert(ListmapDataForTags.hashtagsHtml('整理').indexOf('data-tag="整理"') !== -1, 'hashtagsHtml renders 整理');
}
assert(staticDataJs.includes('l.story_id) === String(s.story_id) && l.lat && l.lng'),
  'getStoriesIndex must skip landmarks with empty lat/lng so S100110 can index on 100260');
assert(staticDataJs.includes('data-asset-base'), 'assetUrl must honor data-asset-base on nested story pages');
assert(staticDataJs.includes('base[href]'), 'assetUrl must honor <base href> on nested story pages');
assert(staticDataJs.includes('data-story-page'), 'catalogUrl must detect data-story-page on permalink pages');
assert(staticDataJs.includes("data/stories/'"), 'story pages must load data/stories/<id>.json');
assert(/\$\.getJSON\(\s*catalogUrl\(\s*\)\s*\)/.test(staticDataJs), 'ListmapData.load must use catalogUrl()');
assert(staticDataJs.includes("assetUrl('data/static.json')"), 'homepage/blog.html still load data/static.json');
assert(staticDataJs.includes("data/site-config.json"), 'bylines load the site author config');
assert(staticDataJs.includes('resolveAuthor'), 'client resolves the site author token');
assert(blogJs.includes('showStoryByline'), 'story pages show the author byline');
assert(blogJs.includes('ListmapData.resolveAuthor'), 'story byline reads the site author');
assert((blogHtml.match(/<section\s+data-story-id="/g) || []).length > 50, 'blog.html remains the multi-story hub');
assert(blogJs.includes('storyPageUrl'), 'blog.js should navigate between permalink pages');
assert(blogJs.includes("ListmapData.assetUrl('blog.html')"), 'permalink back button should return to blog.html via assetUrl');

shareable.forEach(function (story) {
  const pagePath = path.join(ROOT, 'stories', story.story_id + '.html');
  assert(fs.existsSync(pagePath), 'missing generated story page ' + story.story_id);
  const page = fs.readFileSync(pagePath, 'utf8');
  const rebuilt = buildStoryPageHtml(blogHtml, story, payload.landmarks);
  assert(normalizeNewlines(page) === normalizeNewlines(rebuilt), 'stories/' + story.story_id + '.html is stale — run npm run compile-data');
  assert(page.indexOf('type="application/ld+json"') !== -1, story.story_id + ' JSON-LD script present');
  const ldMatch = page.match(/<script type="application\/ld\+json">\r?\n([\s\S]*?)\r?\n\s*<\/script>/);
  assert(ldMatch, story.story_id + ' JSON-LD block parseable');
  const ld = JSON.parse(ldMatch[1]);
  const ldStoryPlaces = payload.landmarks.filter(function (lm) { return lm.story_id === story.story_id && lm.lat && lm.lng; });
  assert(Array.isArray(ld['@graph']) && ld['@graph'].length === (ldStoryPlaces.length ? 3 : 2),
    story.story_id + ' JSON-LD @graph has Article (+ TouristTrip when it has places) + Breadcrumb');
  const ldArticle = ld['@graph'][0];
  assert(ldArticle.author && ldArticle.author.name === 'ioksengtan', story.story_id + ' JSON-LD author is the site author');
  if (ldStoryPlaces.length) {
    const ldTrip = ld['@graph'][1];
    assert(ldTrip['@type'] === 'TouristTrip', story.story_id + ' JSON-LD TouristTrip');
    assert(ldArticle.about && ldArticle.about['@id'] === ldTrip['@id'], story.story_id + ' Article is about the TouristTrip');
    assert(ldTrip.itinerary.itemListElement.length === ldStoryPlaces.length, story.story_id + ' TouristTrip itinerary covers all places');
  }
  assert(ld['@graph'][ld['@graph'].length - 1]['@type'] === 'BreadcrumbList', story.story_id + ' JSON-LD Breadcrumb last');
  const descMatch = page.match(/<meta name="description" content="([^"]*)"/);
  const descText = descMatch ? descMatch[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';
  assert(descText.length >= 20 && descText.length <= 120, story.story_id + ' meta description is a 20–120 character summary');
  assert(!/(照片|Photo)\s*[:：]|CC BY/i.test(descMatch[1]), story.story_id + ' meta description is not a photo credit');
  assert(ldArticle['@type'] === 'BlogPosting', story.story_id + ' JSON-LD Article type');
  assert(ldArticle.headline === story.title, story.story_id + ' JSON-LD headline matches title');
  assert(ldArticle.url === 'https://ioksengtan.github.io/Listmap_v0d3/stories/' + story.story_id + '.html',
    story.story_id + ' JSON-LD url matches canonical');
  const storyLandmarkCount = payload.landmarks.filter(function (lm) { return lm.story_id === story.story_id && lm.lat && lm.lng; }).length;
  if (storyLandmarkCount > 0) {
    assert(Array.isArray(ldArticle.contentLocation) && ldArticle.contentLocation.length === storyLandmarkCount,
      story.story_id + ' JSON-LD contentLocation covers all landmarks');
  }
  assert(page.indexOf('property="og:title"') !== -1, story.story_id + ' og:title');
  assert(page.indexOf('content="' + story.title + '"') !== -1, story.story_id + ' og:title content');
  assert(page.indexOf('property="og:description"') !== -1, story.story_id + ' og:description');
  assert(page.indexOf('property="og:image"') !== -1, story.story_id + ' og:image');
  assert(page.indexOf('property="og:url"') !== -1, story.story_id + ' og:url');
  assert(page.indexOf('name="twitter:card"') !== -1, story.story_id + ' twitter:card');
  assert(page.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/' + story.story_id + '.html') !== -1,
    story.story_id + ' canonical / og:url');
  // 暫時允許：故事 100346 的封面（CC0）因圖片推送限制尚未存入本倉庫，
  // 先外連 upload.wikimedia.org；待封面存入倉庫後移除此例外（只限這一個編號、只限這個網域）。
  // 故事 100373 的封面是 CC BY-SA 4.0，分享卡片無法署名，分享圖暫用預設圖，不在例外內。
  const tempExternalOgAllowIds = ['100346'];
  const tempExternalOgAllowed = tempExternalOgAllowIds.indexOf(story.story_id) !== -1
    && /property="og:image" content="https:\/\/upload\.wikimedia\.org\//.test(page);
  assert(page.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1
    || /property="og:image" content="https:\/\/ioksengtan\.github\.io\/Listmap_v0d3\//.test(page)
    || tempExternalOgAllowed,
    story.story_id + ' og:image must be an absolute github.io URL');
  assert(page.indexOf('rel="canonical"') !== -1, story.story_id + ' canonical');
  assert(page.indexOf('data-asset-base="../"') !== -1, story.story_id + ' data-asset-base');
  assert(page.indexOf('<base href="../">') !== -1, story.story_id + ' <base href>');
  assert(page.indexOf('data-story-id="' + story.story_id + '"') !== -1, story.story_id + ' article section');
  const storySectionOpens = page.match(/<section\b[^>]*\bdata-story-id="/gi) || [];
  assert(storySectionOpens.length === 1, story.story_id + ' page must keep exactly one story section');
  shareableIds.forEach(function (otherId) {
    if (otherId === story.story_id) return;
    assert(page.indexOf('<section data-story-id="' + otherId + '"') === -1,
      story.story_id + ' must not ship sibling story section ' + otherId);
  });
  assert(page.indexOf('vue.min.js') !== -1, story.story_id + ' should load vue.min.js');
  assert(page.indexOf('/dist/vue.js') === -1, story.story_id + ' must not load the unminified Vue build');
  const jsonPath = path.join(ROOT, storyJsonRel(story.story_id));
  assert(fs.existsSync(jsonPath), 'missing per-story JSON ' + story.story_id);
  const storyJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const expectedJson = buildStoryPayload(story, payload.landmarks, payload.routes);
  assert(JSON.stringify(storyJson) === JSON.stringify(expectedJson),
    'data/stories/' + story.story_id + '.json is stale — run npm run compile-data');
  assert(storyJson.stories.length === 1 && storyJson.stories[0].story_id === story.story_id,
    story.story_id + ' JSON must contain only that story');
  assert(storyJson.landmarks.every(function (lm) { return String(lm.story_id) === String(story.story_id); }),
    story.story_id + ' JSON must not include other stories’ landmarks');
  assert(page.indexOf('<section data-story-id="' + story.story_id + '" style="display:none;">') === -1,
    story.story_id + ' article must be visible in static HTML for crawlers');
  assert(!/\/api/.test(page), story.story_id + ' must not call /api');
  assert(page.indexOf('class="map-place-link"') !== -1, story.story_id + ' keeps map-place-link');
  assert(page.indexOf('id="map"') !== -1, story.story_id + ' reuses blog map layout');
});

const page1024 = fs.readFileSync(path.join(ROOT, 'stories', '1024.html'), 'utf8');
assert(/<meta name="description" content="[^"]{20,}"/.test(page1024), 'S1024 OG/body keeps a non-empty description');
assert((page1024.match(/class="map-place-link"/g) || []).length >= 5, 'S1024 page place links');
assert(page1024.indexOf('data-landmark="475"') !== -1, 'S1024 page landmark 475');

const page1025 = fs.readFileSync(path.join(ROOT, 'stories', '1025.html'), 'utf8');
assert(/<meta name="description" content="[^"]{20,}"/.test(page1025), 'S1025 OG/body keeps a non-empty description');
assert(page1025.indexOf('data-landmark="480"') !== -1, 'S1025 page landmark 480');

const page1027 = fs.readFileSync(path.join(ROOT, 'stories', '1027.html'), 'utf8');
assert(/<meta name="description" content="[^"]{20,}"/.test(page1027), 'S1027 OG/body keeps a non-empty description');
assert(page1027.indexOf('data-landmark="491"') !== -1, 'S1027 page landmark 491');
assert(page1027.indexOf('幕張，不做新宿來回的傻事') !== -1, 'S1027 page keeps its heading');

const page1032 = fs.readFileSync(path.join(ROOT, 'stories', '1032.html'), 'utf8');
assert(page1032.indexOf('src="images/stories/1032/odaru-fall.jpg"') !== -1, 'S1032 page keeps root-relative inline image path');
assert(/src="images\/stories\/1032\/odaru-fall\.jpg"[^>]*\bloading="lazy"/.test(page1032), 'S1032 inline image is lazy-loaded');
assert(page1032.indexOf('images/stories/100023/') === -1, 'S1032 must not ship other stories’ images');
assert(page1032.indexOf('<base href="../">') !== -1, 'S1032 nested page uses base href so images/stories resolves');
assert(page1032.indexOf('data-asset-base="../"') !== -1, 'S1032 nested page marks asset base');
assert(fs.existsSync(path.join(ROOT, generatedOgRel('1032'))), 'S1032 generated OG image must be checked in');
assert(ogImageRel(payload.stories.find(s => s.story_id === '1032')) === 'images/og/1032.jpg', 'S1032 ogImageRel prefers generated crop');
assert(page1032.indexOf('https://ioksengtan.github.io/Listmap_v0d3/images/og/1032.jpg') !== -1, 'S1032 og:image uses generated asset');
assert(page1032.indexOf('name="twitter:image" content="https://ioksengtan.github.io/Listmap_v0d3/images/og/1032.jpg"') !== -1, 'S1032 twitter:image uses generated asset');
assert(page1032.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') === -1, 'S1032 must not fall back to default OG when a crop exists');
assert(page1032.indexOf('property="og:image:type" content="image/jpeg"') !== -1, 'S1032 generated OG is jpeg');

const page100023 = fs.readFileSync(path.join(ROOT, 'stories', '100023.html'), 'utf8');
assert(page100023.indexOf('property="og:title"') !== -1, 'S100023 100000+ lane gets OG tags');
assert(page100023.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100023.html') !== -1, 'S100023 absolute Pages URL');

const page100024 = fs.readFileSync(path.join(ROOT, 'stories', '100024.html'), 'utf8');
assert(page100024.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100024.html') !== -1, 'S100024 absolute Pages URL');

const page100026 = fs.readFileSync(path.join(ROOT, 'stories', '100026.html'), 'utf8');
assert(page100026.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100026.html') !== -1, 'S100026 absolute Pages URL');

// 城市繪本集 (storybook.html) must sit right after 故事 in the top nav, carry
// data-i18n="nav.cityStorybooks" and link to storybook.html (base-relative, not ../).
function assertCityStorybookNav(html, label) {
  const storiesPos = html.indexOf('>故事</a>');
  const cityPos = html.indexOf('href="storybook.html" data-i18n="nav.cityStorybooks"');
  const gamesPos = html.indexOf('id="navGames"');
  assert(storiesPos !== -1, label + ': top nav keeps the 故事 link');
  assert(cityPos !== -1, label + ': 城市繪本集 nav link with href="storybook.html" data-i18n="nav.cityStorybooks"');
  assert(cityPos > storiesPos, label + ': 城市繪本集 appears after 故事 in the nav');
  assert(gamesPos !== -1 && cityPos < gamesPos, label + ': 城市繪本集 sits between 故事 and the 遊戲 dropdown');
  assert(html.indexOf('href="../storybook.html"') === -1, label + ': nav must not use ../storybook.html (base-relative only)');
}
const storybookHtml = fs.readFileSync(path.join(ROOT, 'storybook.html'), 'utf8');
const gomokuHtml = fs.readFileSync(path.join(ROOT, 'gomoku.html'), 'utf8');
assertCityStorybookNav(blogHtml, 'blog.html');
assertCityStorybookNav(aboutHtml, 'about.html');
assertCityStorybookNav(indexHtml, 'index.html');
assertCityStorybookNav(gomokuHtml, 'gomoku.html');
assertCityStorybookNav(page100026, 'stories/100026.html');
// 人孔蓋收集 (manhole.html) sits right after 城市繪本集 and before the 遊戲 dropdown.
function assertManholeNav(html, label) {
  const cityPos = html.indexOf('href="storybook.html" data-i18n="nav.cityStorybooks"');
  const manholePos = html.indexOf('href="manhole.html" data-i18n="nav.manholeCovers"');
  const gamesPos = html.indexOf('id="navGames"');
  assert(manholePos !== -1, label + ': 人孔蓋收集 nav link with href="manhole.html" data-i18n="nav.manholeCovers"');
  assert(manholePos > cityPos, label + ': 人孔蓋收集 appears after 城市繪本集 in the nav');
  assert(gamesPos !== -1 && manholePos < gamesPos, label + ': 人孔蓋收集 sits before the 遊戲 dropdown');
  assert(html.indexOf('href="../manhole.html"') === -1, label + ': nav must not use ../manhole.html (base-relative only)');
}
const manholeHtml = fs.readFileSync(path.join(ROOT, 'manhole.html'), 'utf8');
assertManholeNav(blogHtml, 'blog.html');
assertManholeNav(aboutHtml, 'about.html');
assertManholeNav(indexHtml, 'index.html');
assertManholeNav(gomokuHtml, 'gomoku.html');
assertManholeNav(page100026, 'stories/100026.html');
assertManholeNav(storybookHtml, 'storybook.html');
assert(/<a class="nav-link active" aria-current="page" href="manhole.html" data-i18n="nav.manholeCovers">人孔蓋收集<\/a>/.test(manholeHtml),
  'manhole.html keeps its own 人孔蓋收集 entry active + aria-current + data-i18n');
// storybook.html marks its own entry active but still tags it for i18n.
assert(/<a class="nav-link active" aria-current="page" href="storybook.html" data-i18n="nav.cityStorybooks">城市繪本集<\/a>/.test(storybookHtml),
  'storybook.html keeps its own 城市繪本集 entry active + aria-current + data-i18n');

const page1034 = fs.readFileSync(path.join(ROOT, 'stories', '1034.html'), 'utf8');
assert(page1034.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/1034.html') !== -1, 'S1034 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page1034), 'S1034 OG/body keeps a non-empty description');
assert(page1034.indexOf('data-landmark="525"') !== -1, 'S1034 page landmark 525');
assert(page1034.indexOf('<section data-story-id="1034" style="display:none;">') === -1, 'S1034 article must be visible for crawlers');

const page100030 = fs.readFileSync(path.join(ROOT, 'stories', '100030.html'), 'utf8');
assert(page100030.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100030.html') !== -1, 'S100030 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100030), 'S100030 OG/body keeps a non-empty description');
assert(page100030.indexOf('data-landmark="100032"') !== -1, 'S100030 page landmark 100032');
assert(page100030.indexOf('data-landmark="100035"') !== -1, 'S100030 page landmark 100035');
assert(page100030.indexOf('<section data-story-id="100030" style="display:none;">') === -1, 'S100030 article must be visible for crawlers');

const page100086 = fs.readFileSync(path.join(ROOT, 'stories', '100086.html'), 'utf8');
assert(page100086.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100086.html') !== -1, 'S100086 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100086), 'S100086 OG/body keeps a non-empty description');
assert(page100086.indexOf('data-landmark="100226"') !== -1, 'S100086 page landmark 100226');
assert(page100086.indexOf('data-landmark="100227"') !== -1, 'S100086 page landmark 100227');
assert(page100086.indexOf('data-landmark="100228"') !== -1, 'S100086 page landmark 100228');
assert(page100086.indexOf('data-landmark="100229"') !== -1, 'S100086 page landmark 100229');
const section100086 = page100086.match(/<section\s+data-story-id="100086"[\s\S]*?<\/section>/)[0];
assert(section100086.indexOf('javascript:zoomto') === -1, 'S100086 section must not revert to javascript:zoomto');
assert((section100086.match(/class="map-place-link"/g) || []).length === 4, 'S100086 section has 4 map-place-links');
assert(page100086.indexOf('<section data-story-id="100086" style="display:none;">') === -1, 'S100086 article must be visible for crawlers');

const page100088 = fs.readFileSync(path.join(ROOT, 'stories', '100088.html'), 'utf8');
assert(page100088.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100088.html') !== -1, 'S100088 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100088), 'S100088 OG/body keeps a non-empty description');
assert(page100088.indexOf('data-landmark="100230"') !== -1, 'S100088 page landmark 100230');
assert(page100088.indexOf('data-landmark="100231"') !== -1, 'S100088 page landmark 100231');
assert(page100088.indexOf('data-landmark="100232"') !== -1, 'S100088 page landmark 100232');
const section100088 = page100088.match(/<section\s+data-story-id="100088"[\s\S]*?<\/section>/)[0];
assert(section100088.indexOf('javascript:zoomto') === -1, 'S100088 section must not revert to javascript:zoomto');
assert((section100088.match(/class="map-place-link"/g) || []).length === 3, 'S100088 section has 3 map-place-links');
assert(page100088.indexOf('<section data-story-id="100088" style="display:none;">') === -1, 'S100088 article must be visible for crawlers');
assert(page100088.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100088 og:image keeps default fallback');
assert(page100088.indexOf('images/og/100088.jpg') === -1, 'S100088 must not invent a generated OG path');

const page100092 = fs.readFileSync(path.join(ROOT, 'stories', '100092.html'), 'utf8');
assert(page100092.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100092.html') !== -1, 'S100092 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100092), 'S100092 OG/body keeps a non-empty description');
assert(page100092.indexOf('data-landmark="100237"') !== -1, 'S100092 page landmark 100237');
const section100092 = page100092.match(/<section\s+data-story-id="100092"[\s\S]*?<\/section>/)[0];
assert(section100092.indexOf('data-landmark="100238"') === -1, 'S100092 must not invent landmark 100238');
assert(section100092.indexOf('data-landmark="100239"') === -1, 'S100092 must not invent landmark 100239');
assert(section100092.indexOf('javascript:zoomto') === -1, 'S100092 section must not revert to javascript:zoomto');
assert((section100092.match(/class="map-place-link"/g) || []).length === 1, 'S100092 section has 1 map-place-link');
assert(page100092.indexOf('<section data-story-id="100092" style="display:none;">') === -1, 'S100092 article must be visible for crawlers');
assert(page100092.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100092 og:image keeps default fallback');
assert(page100092.indexOf('images/og/100092.jpg') === -1, 'S100092 must not invent a generated OG path');

const page100094 = fs.readFileSync(path.join(ROOT, 'stories', '100094.html'), 'utf8');
assert(page100094.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100094.html') !== -1, 'S100094 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100094), 'S100094 OG/body keeps a non-empty description');
assert(page100094.indexOf('data-landmark="100233"') !== -1, 'S100094 page landmark 100233');
const section100094 = page100094.match(/<section\s+data-story-id="100094"[\s\S]*?<\/section>/)[0];
assert(section100094.indexOf('data-landmark="100234"') === -1, 'S100094 must not invent landmark 100234');
assert(section100094.indexOf('data-landmark="100235"') === -1, 'S100094 must not invent landmark 100235');
assert(section100094.indexOf('data-landmark="100236"') === -1, 'S100094 must not invent landmark 100236');
assert(section100094.indexOf('javascript:zoomto') === -1, 'S100094 section must not revert to javascript:zoomto');
assert((section100094.match(/class="map-place-link"/g) || []).length === 1, 'S100094 section has 1 map-place-link');
assert(page100094.indexOf('<section data-story-id="100094" style="display:none;">') === -1, 'S100094 article must be visible for crawlers');
assert(page100094.indexOf('<section data-story-id="100092"') === -1, 'S100094 must not include S100092 section');
assert(page100094.indexOf('images/stories/1032/') === -1, 'S100094 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100094.html')).size < 150000,
  'S100094 HTML must be much smaller than the 341KB full-blog clone');
assert(page100094.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100094 og:image keeps default fallback');
assert(page100094.indexOf('images/og/100094.jpg') === -1, 'S100094 must not invent a generated OG path');

const page100093 = fs.readFileSync(path.join(ROOT, 'stories', '100093.html'), 'utf8');
assert(page100093.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100093.html') !== -1, 'S100093 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100093), 'S100093 OG/body keeps a non-empty description');
assert(page100093.indexOf('data-landmark="100240"') !== -1, 'S100093 page landmark 100240');
assert(page100093.indexOf('data-landmark="100241"') !== -1, 'S100093 page landmark 100241');
assert(page100093.indexOf('data-landmark="100243"') !== -1, 'S100093 page landmark 100243');
assert(page100093.indexOf('data-landmark="100242"') === -1, 'S100093 page must not invent landmark 100242');
const section100093 = page100093.match(/<section\s+data-story-id="100093"[\s\S]*?<\/section>/)[0];
assert(section100093.indexOf('javascript:zoomto') === -1, 'S100093 section must not revert to javascript:zoomto');
assert((section100093.match(/class="map-place-link"/g) || []).length === 3, 'S100093 section has 3 map-place-links');
assert(page100093.indexOf('<section data-story-id="100093" style="display:none;">') === -1, 'S100093 article must be visible for crawlers');
assert(page100093.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100093 og:image keeps default fallback');
assert(page100093.indexOf('images/og/100093.jpg') === -1, 'S100093 must not invent a generated OG path');

const page100099 = fs.readFileSync(path.join(ROOT, 'stories', '100099.html'), 'utf8');
assert(page100099.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100099.html') !== -1, 'S100099 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100099), 'S100099 OG/body keeps a non-empty description');
assert(page100099.indexOf('data-landmark="100244"') !== -1, 'S100099 page landmark 100244');
assert(page100099.indexOf('data-landmark="100245"') !== -1, 'S100099 page landmark 100245');
assert(page100099.indexOf('data-landmark="100246"') !== -1, 'S100099 page landmark 100246');
const section100099 = page100099.match(/<section\s+data-story-id="100099"[\s\S]*?<\/section>/)[0];
assert(section100099.indexOf('javascript:zoomto') === -1, 'S100099 section must not revert to javascript:zoomto');
assert((section100099.match(/class="map-place-link"/g) || []).length === 3, 'S100099 section has 3 map-place-links');
assert(page100099.indexOf('<section data-story-id="100099" style="display:none;">') === -1, 'S100099 article must be visible for crawlers');
assert(page100099.indexOf('<section data-story-id="100094"') === -1, 'S100099 must not include S100094 section');
assert(page100099.indexOf('images/stories/1032/') === -1, 'S100099 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100099.html')).size < 150000,
  'S100099 HTML must stay a slim one-section permalink');
assert(page100099.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100099 og:image keeps default fallback');
assert(page100099.indexOf('images/og/100099.jpg') === -1, 'S100099 must not invent a generated OG path');

const page100102 = fs.readFileSync(path.join(ROOT, 'stories', '100102.html'), 'utf8');
assert(page100102.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100102.html') !== -1, 'S100102 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100102), 'S100102 OG/body keeps a non-empty description');
assert(page100102.indexOf('data-landmark="100247"') !== -1, 'S100102 page landmark 100247');
assert(page100102.indexOf('data-landmark="100248"') !== -1, 'S100102 page landmark 100248');
assert(page100102.indexOf('data-landmark="100249"') !== -1, 'S100102 page landmark 100249');
const section100102 = page100102.match(/<section\s+data-story-id="100102"[\s\S]*?<\/section>/)[0];
assert(section100102.indexOf('javascript:zoomto') === -1, 'S100102 section must not revert to javascript:zoomto');
assert((section100102.match(/class="map-place-link"/g) || []).length === 3, 'S100102 section has 3 map-place-links');
assert(page100102.indexOf('<section data-story-id="100102" style="display:none;">') === -1, 'S100102 article must be visible for crawlers');
assert(page100102.indexOf('<section data-story-id="100099"') === -1, 'S100102 must not include S100099 section');
assert(page100102.indexOf('images/stories/1032/') === -1, 'S100102 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100102.html')).size < 150000,
  'S100102 HTML must stay a slim one-section permalink');
assert(page100102.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100102 og:image keeps default fallback');
assert(page100102.indexOf('images/og/100102.jpg') === -1, 'S100102 must not invent a generated OG path');

const page100104 = fs.readFileSync(path.join(ROOT, 'stories', '100104.html'), 'utf8');
assert(page100104.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100104.html') !== -1, 'S100104 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100104), 'S100104 OG/body keeps a non-empty description');
assert(page100104.indexOf('data-landmark="100250"') !== -1, 'S100104 page landmark 100250');
assert(page100104.indexOf('data-landmark="100251"') !== -1, 'S100104 page landmark 100251');
assert(page100104.indexOf('data-landmark="100252"') !== -1, 'S100104 page landmark 100252');
const section100104 = page100104.match(/<section\s+data-story-id="100104"[\s\S]*?<\/section>/)[0];
assert(section100104.indexOf('javascript:zoomto') === -1, 'S100104 section must not revert to javascript:zoomto');
assert((section100104.match(/class="map-place-link"/g) || []).length === 3, 'S100104 section has 3 map-place-links');
assert(page100104.indexOf('<section data-story-id="100104" style="display:none;">') === -1, 'S100104 article must be visible for crawlers');
assert(page100104.indexOf('<section data-story-id="100102"') === -1, 'S100104 must not include S100102 section');
assert(page100104.indexOf('images/stories/1032/') === -1, 'S100104 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100104.html')).size < 150000,
  'S100104 HTML must stay a slim one-section permalink');
assert(page100104.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100104 og:image keeps default fallback');
assert(page100104.indexOf('images/og/100104.jpg') === -1, 'S100104 must not invent a generated OG path');

const page100106 = fs.readFileSync(path.join(ROOT, 'stories', '100106.html'), 'utf8');
assert(page100106.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100106.html') !== -1, 'S100106 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100106), 'S100106 OG/body keeps a non-empty description');
assert(page100106.indexOf('data-landmark="100256"') !== -1, 'S100106 page landmark 100256');
assert(page100106.indexOf('data-landmark="100257"') !== -1, 'S100106 page landmark 100257');
assert(page100106.indexOf('data-landmark="100258"') !== -1, 'S100106 page landmark 100258');
const section100106 = page100106.match(/<section\s+data-story-id="100106"[\s\S]*?<\/section>/)[0];
assert(section100106.indexOf('javascript:zoomto') === -1, 'S100106 section must not revert to javascript:zoomto');
assert((section100106.match(/class="map-place-link"/g) || []).length === 3, 'S100106 section has 3 map-place-links');
assert(page100106.indexOf('<section data-story-id="100106" style="display:none;">') === -1, 'S100106 article must be visible for crawlers');
assert(page100106.indexOf('<section data-story-id="100102"') === -1, 'S100106 must not include S100102 section');
assert(page100106.indexOf('images/stories/1032/') === -1, 'S100106 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100106.html')).size < 150000,
  'S100106 HTML must stay a slim one-section permalink');
assert(page100106.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100106 og:image keeps default fallback');
assert(page100106.indexOf('images/og/100106.jpg') === -1, 'S100106 must not invent a generated OG path');

const page100105 = fs.readFileSync(path.join(ROOT, 'stories', '100105.html'), 'utf8');
assert(page100105.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100105.html') !== -1, 'S100105 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100105), 'S100105 OG/body keeps a non-empty description');
assert(page100105.indexOf('data-landmark="100253"') !== -1, 'S100105 page landmark 100253');
const section100105 = page100105.match(/<section\s+data-story-id="100105"[\s\S]*?<\/section>/)[0];
assert(section100105.indexOf('javascript:zoomto') === -1, 'S100105 section must not revert to javascript:zoomto');
assert((section100105.match(/class="map-place-link"/g) || []).length === 1, 'S100105 section has 1 map-place-link');
assert(page100105.indexOf('<section data-story-id="100105" style="display:none;">') === -1, 'S100105 article must be visible for crawlers');
assert(page100105.indexOf('<section data-story-id="100106"') === -1, 'S100105 must not include S100106 section');
assert(page100105.indexOf('<section data-story-id="100104"') === -1, 'S100105 must not include S100104 section');
assert(page100105.indexOf('images/stories/1032/') === -1, 'S100105 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100105.html')).size < 150000,
  'S100105 HTML must stay a slim one-section permalink');
assert(page100105.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100105 og:image keeps default fallback');
assert(page100105.indexOf('images/og/100105.jpg') === -1, 'S100105 must not invent a generated OG path');

const page100111 = fs.readFileSync(path.join(ROOT, 'stories', '100111.html'), 'utf8');
assert(page100111.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100111.html') !== -1, 'S100111 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100111), 'S100111 OG/body keeps a non-empty description');
assert(page100111.indexOf('data-landmark="100262"') !== -1, 'S100111 page landmark 100262');
assert(page100111.indexOf('data-landmark="100263"') !== -1, 'S100111 page landmark 100263');
assert(page100111.indexOf('data-landmark="100264"') !== -1, 'S100111 page landmark 100264');
const section100111 = page100111.match(/<section\s+data-story-id="100111"[\s\S]*?<\/section>/)[0];
assert(section100111.indexOf('javascript:zoomto') === -1, 'S100111 section must not revert to javascript:zoomto');
assert((section100111.match(/class="map-place-link"/g) || []).length === 3, 'S100111 section has 3 map-place-links');
assert(page100111.indexOf('<section data-story-id="100111" style="display:none;">') === -1, 'S100111 article must be visible for crawlers');
assert(page100111.indexOf('<section data-story-id="100110"') === -1, 'S100111 must not include S100110 section');
assert(page100111.indexOf('<section data-story-id="100105"') === -1, 'S100111 must not include S100105 section');
assert(page100111.indexOf('images/stories/1032/') === -1, 'S100111 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100111.html')).size < 150000,
  'S100111 HTML must stay a slim one-section permalink');
assert(page100111.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100111 og:image keeps default fallback');
assert(page100111.indexOf('images/og/100111.jpg') === -1, 'S100111 must not invent a generated OG path');

const page100110 = fs.readFileSync(path.join(ROOT, 'stories', '100110.html'), 'utf8');
assert(page100110.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100110.html') !== -1, 'S100110 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100110), 'S100110 OG/body keeps a non-empty description');
assert(page100110.indexOf('data-landmark="100259"') !== -1, 'S100110 page landmark 100259');
assert(page100110.indexOf('data-landmark="100260"') !== -1, 'S100110 page landmark 100260');
assert(page100110.indexOf('data-landmark="100261"') !== -1, 'S100110 page landmark 100261');
const section100110 = page100110.match(/<section\s+data-story-id="100110"[\s\S]*?<\/section>/)[0];
assert(section100110.indexOf('javascript:zoomto') === -1, 'S100110 section must not revert to javascript:zoomto');
assert((section100110.match(/class="map-place-link"/g) || []).length === 3, 'S100110 section has 3 map-place-links');
assert(page100110.indexOf('<section data-story-id="100110" style="display:none;">') === -1, 'S100110 article must be visible for crawlers');
assert(page100110.indexOf('<section data-story-id="100105"') === -1, 'S100110 must not include S100105 section');
assert(page100110.indexOf('<section data-story-id="100111"') === -1, 'S100110 must not include S100111 section');
assert(page100110.indexOf('images/stories/1032/') === -1, 'S100110 must not ship other stories’ images');
assert(fs.statSync(path.join(ROOT, 'stories', '100110.html')).size < 150000,
  'S100110 HTML must stay a slim one-section permalink');
assert(page100110.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100110 og:image keeps default fallback');
assert(page100110.indexOf('images/og/100110.jpg') === -1, 'S100110 must not invent a generated OG path');

const page100118 = fs.readFileSync(path.join(ROOT, 'stories', '100118.html'), 'utf8');
assert(page100118.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100118.html') !== -1, 'S100118 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100118), 'S100118 OG/body keeps a non-empty description');
assert(page100118.indexOf('data-landmark="100275"') !== -1, 'S100118 page landmark 100275');
assert(page100118.indexOf('data-landmark="100276"') !== -1, 'S100118 page landmark 100276');
assert(page100118.indexOf('data-landmark="100277"') !== -1, 'S100118 page landmark 100277');
assert(page100118.indexOf('data-landmark="100278"') !== -1, 'S100118 page landmark 100278');
const section100118 = page100118.match(/<section\s+data-story-id="100118"[\s\S]*?<\/section>/)[0];
assert(section100118.indexOf('javascript:zoomto') === -1, 'S100118 section must not revert to javascript:zoomto');
assert((section100118.match(/class="map-place-link"/g) || []).length === 4, 'S100118 section has 4 map-place-links');
assert(page100118.indexOf('<section data-story-id="100118" style="display:none;">') === -1, 'S100118 article must be visible for crawlers');
assert(page100118.indexOf('<section data-story-id="100117"') === -1, 'S100118 must not include S100117 section');
assert(page100118.indexOf('<section data-story-id="100110"') === -1, 'S100118 must not include S100110 section');
assert(page100118.indexOf('images/stories/1032/') === -1, 'S100118 must not ship other stories’ images');
assert(page100118.indexOf('大阪田尻漁港朝市：週日早鳥海鮮半日') !== -1, 'S100118 page keeps the Chinese title');
assert(page100118.indexOf('想去') !== -1, 'S100118 page keeps the 想去 honesty line');
assert(fs.statSync(path.join(ROOT, 'stories', '100118.html')).size < 150000,
  'S100118 HTML must stay a slim one-section permalink');
assert(page100118.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100118 og:image keeps default fallback');
assert(page100118.indexOf('images/og/100118.jpg') === -1, 'S100118 must not invent a generated OG path');

const page100112 = fs.readFileSync(path.join(ROOT, 'stories', '100112.html'), 'utf8');
assert(page100112.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100112.html') !== -1, 'S100112 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100112), 'S100112 OG/body keeps a non-empty description');
assert(page100112.indexOf('data-landmark="100279"') !== -1, 'S100112 page landmark 100279');
assert(page100112.indexOf('data-landmark="100280"') !== -1, 'S100112 page landmark 100280');
assert(page100112.indexOf('data-landmark="100281"') !== -1, 'S100112 page landmark 100281');
assert(page100112.indexOf('data-landmark="100282"') !== -1, 'S100112 page landmark 100282');
const section100112 = page100112.match(/<section\s+data-story-id="100112"[\s\S]*?<\/section>/)[0];
assert(section100112.indexOf('javascript:zoomto') === -1, 'S100112 section must not revert to javascript:zoomto');
assert((section100112.match(/class="map-place-link"/g) || []).length === 4, 'S100112 section has 4 map-place-links');
assert(page100112.indexOf('<section data-story-id="100112" style="display:none;">') === -1, 'S100112 article must be visible for crawlers');
assert(page100112.indexOf('<section data-story-id="100118"') === -1, 'S100112 must not include S100118 section');
assert(page100112.indexOf('<section data-story-id="100110"') === -1, 'S100112 must not include S100110 section');
assert(page100112.indexOf('images/stories/1032/') === -1, 'S100112 must not ship other stories’ images');
assert(page100112.indexOf('京都永樂屋一帶：室町手拭棉布半日') !== -1, 'S100112 page keeps the Chinese title');
assert(page100112.indexOf('想去') !== -1, 'S100112 page keeps the 想去 honesty line');
assert(fs.statSync(path.join(ROOT, 'stories', '100112.html')).size < 150000,
  'S100112 HTML must stay a slim one-section permalink');
assert(page100112.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100112 og:image keeps default fallback');
assert(page100112.indexOf('images/og/100112.jpg') === -1, 'S100112 must not invent a generated OG path');

const page100122 = fs.readFileSync(path.join(ROOT, 'stories', '100122.html'), 'utf8');
assert(page100122.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100122.html') !== -1, 'S100122 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100122), 'S100122 OG/body keeps a non-empty description');
assert(page100122.indexOf('data-landmark="100283"') !== -1, 'S100122 page landmark 100283');
assert(page100122.indexOf('data-landmark="100284"') !== -1, 'S100122 page landmark 100284');
assert(page100122.indexOf('data-landmark="100285"') !== -1, 'S100122 page landmark 100285');
assert(page100122.indexOf('data-landmark="100286"') !== -1, 'S100122 page landmark 100286');
assert(page100122.indexOf('data-landmark="100287"') !== -1, 'S100122 page landmark 100287');
const section100122 = page100122.match(/<section\s+data-story-id="100122"[\s\S]*?<\/section>/)[0];
assert(section100122.indexOf('javascript:zoomto') === -1, 'S100122 section must not revert to javascript:zoomto');
assert((section100122.match(/class="map-place-link"/g) || []).length === 5, 'S100122 section has 5 map-place-links');
assert(page100122.indexOf('<section data-story-id="100122" style="display:none;">') === -1, 'S100122 article must be visible for crawlers');
assert(page100122.indexOf('<section data-story-id="100112"') === -1, 'S100122 must not include S100112 section');
assert(page100122.indexOf('<section data-story-id="100118"') === -1, 'S100122 must not include S100118 section');
assert(page100122.indexOf('images/stories/1032/') === -1, 'S100122 must not ship other stories’ images');
assert(page100122.indexOf('京都一保堂一帶：寺町二条茶葉和菓子半日') !== -1, 'S100122 page keeps the Chinese title');
assert(page100122.indexOf('想去') !== -1, 'S100122 page keeps the 想去 honesty line');
assert(page100122.indexOf('京都市役所前駅') !== -1, 'S100122 page keeps 市役所前 as the station');
assert(fs.statSync(path.join(ROOT, 'stories', '100122.html')).size < 150000,
  'S100122 HTML must stay a slim one-section permalink');
assert(page100122.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100122 og:image keeps default fallback');
assert(page100122.indexOf('images/og/100122.jpg') === -1, 'S100122 must not invent a generated OG path');

const page100085 = fs.readFileSync(path.join(ROOT, 'stories', '100085.html'), 'utf8');
assert(page100085.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100085.html') !== -1, 'S100085 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100085), 'S100085 OG/body keeps a non-empty description');
assert(page100085.indexOf('data-landmark="100295"') !== -1, 'S100085 page landmark 100295');
assert(page100085.indexOf('data-landmark="100296"') !== -1, 'S100085 page landmark 100296');
assert(page100085.indexOf('data-landmark="100297"') !== -1, 'S100085 page landmark 100297');
assert(page100085.indexOf('data-landmark="100223"') === -1, 'S100085 page must drop v1 landmark 100223');
assert(page100085.indexOf('data-landmark="100293"') === -1, 'S100085 page must not add 100293');
assert(page100085.indexOf('data-landmark="100294"') === -1, 'S100085 page must not add 100294');
const section100085 = page100085.match(/<section\s+data-story-id="100085"[\s\S]*?<\/section>/)[0];
assert(section100085.indexOf('javascript:zoomto') === -1, 'S100085 section must not revert to javascript:zoomto');
assert((section100085.match(/class="map-place-link"/g) || []).length === 3, 'S100085 section has 3 map-place-links');
assert(page100085.indexOf('<section data-story-id="100085" style="display:none;">') === -1, 'S100085 article must be visible for crawlers');
assert(page100085.indexOf('<section data-story-id="100086"') === -1, 'S100085 must not include S100086 section');
assert(page100085.indexOf('images/stories/1032/') === -1, 'S100085 must not ship other stories’ images');
assert(page100085.indexOf('西伊豆堂之島：遊船、公園、海邊隱湯') !== -1, 'S100085 page keeps the Chinese title');
assert(page100085.indexOf('想去') !== -1, 'S100085 page keeps the 想去 honesty line');
assert(page100085.indexOf('堂ヶ島') !== -1, 'S100085 page keeps the first 堂ヶ島 gloss');
assert(page100085.indexOf('洞巡遊船') !== -1, 'S100085 page keeps 洞巡遊船');
assert(page100085.indexOf('堂之島公園') !== -1, 'S100085 page keeps 堂之島公園');
assert(page100085.indexOf('海邊隱湯清流') !== -1, 'S100085 page keeps 海邊隱湯清流');
assert(fs.statSync(path.join(ROOT, 'stories', '100085.html')).size < 150000,
  'S100085 HTML must stay a slim one-section permalink');
assert(page100085.indexOf('https://ioksengtan.github.io/Listmap_v0d3/images/og/100085.jpg') !== -1, 'S100085 keeps the existing Dogashima OG crop');

const page100126 = fs.readFileSync(path.join(ROOT, 'stories', '100126.html'), 'utf8');
assert(page100126.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100126.html') !== -1, 'S100126 absolute Pages URL');
assert(/<meta name="description" content="[^"]{20,}"/.test(page100126), 'S100126 OG/body keeps a non-empty description');
assert(page100126.indexOf('data-landmark="100298"') !== -1, 'S100126 page landmark 100298');
assert(page100126.indexOf('data-landmark="100299"') !== -1, 'S100126 page landmark 100299');
assert(page100126.indexOf('data-landmark="100300"') !== -1, 'S100126 page landmark 100300');
assert(page100126.indexOf('data-landmark="100301"') === -1, 'S100126 page must not add 100301');
assert(page100126.indexOf('data-landmark="100233"') === -1, 'S100126 page must not reuse 100233');
assert(page100126.indexOf('data-landmark="100091"') === -1, 'S100126 page must not reuse 100091');
const section100126 = page100126.match(/<section\s+data-story-id="100126"[\s\S]*?<\/section>/)[0];
assert(section100126.indexOf('javascript:zoomto') === -1, 'S100126 section must not revert to javascript:zoomto');
assert((section100126.match(/class="map-place-link"/g) || []).length === 3, 'S100126 section has 3 map-place-links');
assert(page100126.indexOf('<section data-story-id="100126" style="display:none;">') === -1, 'S100126 article must be visible for crawlers');
assert(page100126.indexOf('<section data-story-id="100121"') === -1, 'S100126 must not include S100121 section');
assert(page100126.indexOf('images/stories/1032/') === -1, 'S100126 must not ship other stories’ images');
assert(page100126.indexOf('礁溪住一晚：走五峰旗短瀑') !== -1, 'S100126 page keeps the Chinese title');
assert(page100126.indexOf('想去') !== -1, 'S100126 page keeps the 想去 honesty line');
assert(page100126.indexOf('還沒去過') !== -1, 'S100126 page keeps the unvisited honesty line');
assert(page100126.indexOf('五峰旗風景特定區') !== -1, 'S100126 page keeps 五峰旗風景特定區');
assert(page100126.indexOf('礁溪老爺酒店') !== -1, 'S100126 page keeps 礁溪老爺酒店');
assert(page100126.indexOf('礁溪火車站／轉運站') !== -1, 'S100126 page keeps 礁溪火車站／轉運站');
assert(page100126.indexOf('溪聲') !== -1, 'S100126 page keeps 溪聲');
assert(page100126.indexOf('三層瀑布') !== -1, 'S100126 page keeps 三層瀑布');
assert(page100126.indexOf('03-988-0940') !== -1, 'S100126 page keeps scenic-area phone');
assert(page100126.indexOf('現場告示') !== -1, 'S100126 page keeps 現場告示');
assert(page100126.indexOf('不串抹茶山長程') === -1, 'S100126 page drops the matcha-ridge aside');
assert(/data-landmark="100300"[^>]*data-zoom="17"/.test(section100126), 'S100126 station link uses zoom 17');
assert(fs.statSync(path.join(ROOT, 'stories', '100126.html')).size < 150000,
  'S100126 HTML must stay a slim one-section permalink');
assert(page100126.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100126 og:image keeps default fallback');
assert(page100126.indexOf('images/og/100126.jpg') === -1, 'S100126 must not invent a generated OG path');

assert(!fs.existsSync(path.join(ROOT, 'stories', '1001.html')), 'do not generate a share page for internal Heidelberg');
assert(!fs.existsSync(path.join(ROOT, 'CNAME')), 'do not add a custom-domain CNAME');

assert(listStorySourceImages('100086').length === 0, 'S100086 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100086')) === DEFAULT_OG_IMAGE, 'S100086 stays on default OG');
assert(page100086.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100086 og:image keeps default fallback');
assert(page100086.indexOf('images/og/100086.jpg') === -1, 'S100086 must not invent a generated OG path');
assert(listStorySourceImages('100088').length === 0, 'S100088 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100088')) === DEFAULT_OG_IMAGE, 'S100088 stays on default OG');
assert(page100088.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100088 og:image keeps default fallback');
assert(page100088.indexOf('images/og/100088.jpg') === -1, 'S100088 must not invent a generated OG path');
assert(listStorySourceImages('100092').length === 0, 'S100092 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100092')) === DEFAULT_OG_IMAGE, 'S100092 stays on default OG');
assert(page100092.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100092 og:image keeps default fallback');
assert(page100092.indexOf('images/og/100092.jpg') === -1, 'S100092 must not invent a generated OG path');
assert(listStorySourceImages('100094').length === 0, 'S100094 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100094')) === DEFAULT_OG_IMAGE, 'S100094 stays on default OG');
assert(page100094.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100094 og:image keeps default fallback');
assert(page100094.indexOf('images/og/100094.jpg') === -1, 'S100094 must not invent a generated OG path');
assert(listStorySourceImages('100093').length === 0, 'S100093 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100093')) === DEFAULT_OG_IMAGE, 'S100093 stays on default OG');
assert(page100093.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100093 og:image keeps default fallback');
assert(page100093.indexOf('images/og/100093.jpg') === -1, 'S100093 must not invent a generated OG path');
assert(listStorySourceImages('100099').length === 0, 'S100099 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100099')) === DEFAULT_OG_IMAGE, 'S100099 stays on default OG');
assert(page100099.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100099 og:image keeps default fallback');
assert(page100099.indexOf('images/og/100099.jpg') === -1, 'S100099 must not invent a generated OG path');
assert(listStorySourceImages('100102').length === 0, 'S100102 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100102')) === DEFAULT_OG_IMAGE, 'S100102 stays on default OG');
assert(page100102.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100102 og:image keeps default fallback');
assert(page100102.indexOf('images/og/100102.jpg') === -1, 'S100102 must not invent a generated OG path');
assert(listStorySourceImages('100104').length === 0, 'S100104 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100104')) === DEFAULT_OG_IMAGE, 'S100104 stays on default OG');
assert(page100104.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100104 og:image keeps default fallback');
assert(page100104.indexOf('images/og/100104.jpg') === -1, 'S100104 must not invent a generated OG path');
assert(listStorySourceImages('100106').length === 0, 'S100106 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100106')) === DEFAULT_OG_IMAGE, 'S100106 stays on default OG');
assert(page100106.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100106 og:image keeps default fallback');
assert(page100106.indexOf('images/og/100106.jpg') === -1, 'S100106 must not invent a generated OG path');
assert(listStorySourceImages('100105').length === 0, 'S100105 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100105')) === DEFAULT_OG_IMAGE, 'S100105 stays on default OG');
assert(page100105.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100105 og:image keeps default fallback');
assert(page100105.indexOf('images/og/100105.jpg') === -1, 'S100105 must not invent a generated OG path');
assert(listStorySourceImages('100111').length === 0, 'S100111 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100111')) === DEFAULT_OG_IMAGE, 'S100111 stays on default OG');
assert(page100111.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100111 og:image keeps default fallback');
assert(page100111.indexOf('images/og/100111.jpg') === -1, 'S100111 must not invent a generated OG path');
assert(listStorySourceImages('100110').length === 0, 'S100110 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100110')) === DEFAULT_OG_IMAGE, 'S100110 stays on default OG');
assert(page100110.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100110 og:image keeps default fallback');
assert(page100110.indexOf('images/og/100110.jpg') === -1, 'S100110 must not invent a generated OG path');
assert(listStorySourceImages('100118').length === 0, 'S100118 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100118')) === DEFAULT_OG_IMAGE, 'S100118 stays on default OG');
assert(page100118.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100118 og:image keeps default fallback');
assert(page100118.indexOf('images/og/100118.jpg') === -1, 'S100118 must not invent a generated OG path');
assert(listStorySourceImages('100112').length === 0, 'S100112 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100112')) === DEFAULT_OG_IMAGE, 'S100112 stays on default OG');
assert(page100112.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100112 og:image keeps default fallback');
assert(page100112.indexOf('images/og/100112.jpg') === -1, 'S100112 must not invent a generated OG path');
assert(listStorySourceImages('100122').length === 0, 'S100122 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100122')) === DEFAULT_OG_IMAGE, 'S100122 stays on default OG');
assert(page100122.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100122 og:image keeps default fallback');
assert(page100122.indexOf('images/og/100122.jpg') === -1, 'S100122 must not invent a generated OG path');
assert(listStorySourceImages('100126').length === 0, 'S100126 has no images/stories photos');
assert(ogImageRel(payload.stories.find(s => s.story_id === '100126')) === DEFAULT_OG_IMAGE, 'S100126 stays on default OG');
assert(page100126.indexOf('https://ioksengtan.github.io/Listmap_v0d3/img/og-default.png') !== -1, 'S100126 og:image keeps default fallback');
assert(page100126.indexOf('images/og/100126.jpg') === -1, 'S100126 must not invent a generated OG path');

shareable.forEach(function (story) {
  const sources = listStorySourceImages(story.story_id);
  if (!sources.length) return;
  const ogRel = generatedOgRel(story.story_id);
  assert(fs.existsSync(path.join(ROOT, ogRel)), story.story_id + ' with images/stories must have ' + ogRel);
  const page = fs.readFileSync(path.join(ROOT, 'stories', story.story_id + '.html'), 'utf8');
  assert(page.indexOf(absolutePagesUrl(ogRel)) !== -1, story.story_id + ' og:image must point at generated crop');
});

const sitemapPath = path.join(ROOT, 'sitemap.xml');
const robotsPath = path.join(ROOT, 'robots.txt');
assert(fs.existsSync(sitemapPath), 'sitemap.xml must be generated at repo root');
assert(fs.existsSync(robotsPath), 'robots.txt must be generated at repo root');
const sitemapXml = fs.readFileSync(sitemapPath, 'utf8');
const robotsTxt = fs.readFileSync(robotsPath, 'utf8');
assert(normalizeNewlines(sitemapXml) === normalizeNewlines(buildSitemapXml(payload.stories, blogHtml)), 'sitemap.xml is stale — run npm run compile-data');
assert(normalizeNewlines(robotsTxt) === normalizeNewlines(buildRobotsTxt()), 'robots.txt is stale — run npm run compile-data');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/index.html') !== -1, 'sitemap lists homepage');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/about.html') !== -1, 'sitemap lists about');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/blog.html') !== -1, 'sitemap lists blog');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/storybook.html') !== -1, 'sitemap lists storybook');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/manhole.html') !== -1, 'sitemap lists manhole');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/1032.html') !== -1, 'sitemap lists S1032');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100086.html') !== -1, 'sitemap lists S100086');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100088.html') !== -1, 'sitemap lists S100088');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100092.html') !== -1, 'sitemap lists S100092');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100093.html') !== -1, 'sitemap lists S100093');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100094.html') !== -1, 'sitemap lists S100094');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100099.html') !== -1, 'sitemap lists S100099');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100102.html') !== -1, 'sitemap lists S100102');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100104.html') !== -1, 'sitemap lists S100104');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100106.html') !== -1, 'sitemap lists S100106');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100105.html') !== -1, 'sitemap lists S100105');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100111.html') !== -1, 'sitemap lists S100111');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100110.html') !== -1, 'sitemap lists S100110');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100118.html') !== -1, 'sitemap lists S100118');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100112.html') !== -1, 'sitemap lists S100112');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100122.html') !== -1, 'sitemap lists S100122');
assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/100126.html') !== -1, 'sitemap lists S100126');
assert(sitemapXml.indexOf('<lastmod>2026-09-06</lastmod>') !== -1, 'sitemap lastmod uses story created_at when present');
assert(sitemapXml.indexOf('stories/1001.html') === -1, 'sitemap must omit internal Heidelberg');
assert(sitemapXml.indexOf('stories/258.html') === -1, 'sitemap must omit NY test story');
expectedShareIds.forEach(id => {
  assert(sitemapXml.indexOf('https://ioksengtan.github.io/Listmap_v0d3/stories/' + id + '.html') !== -1,
    'sitemap must include public story ' + id);
});
assert(robotsTxt.indexOf('User-agent: *') !== -1, 'robots.txt allows crawlers');
assert(robotsTxt.indexOf('Allow: /') !== -1, 'robots.txt Allow: /');
assert(robotsTxt.indexOf('Sitemap: https://ioksengtan.github.io/Listmap_v0d3/sitemap.xml') !== -1, 'robots.txt points at sitemap');

// Homepage and blog hub share previews, favicon, and the story-page swap.
['index.html', 'blog.html'].forEach(function (rel) {
  const hubHtml = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  ['name="description"', 'rel="canonical"', 'property="og:title"', 'property="og:description"',
    'property="og:image" content="https://ioksengtan.github.io/Listmap_v0d3/img/og-home.png"',
    'property="og:url"', 'name="twitter:card" content="summary_large_image"',
    'rel="icon" type="image/png" sizes="32x32" href="img/favicon-32.png"',
    'rel="apple-touch-icon"'].forEach(function (needle) {
    assert(hubHtml.indexOf(needle) !== -1, rel + ' has ' + needle);
  });
});
['img/og-home.png', 'img/favicon-32.png', 'img/apple-touch-icon.png'].forEach(function (rel) {
  assert(fs.existsSync(path.join(ROOT, rel)), rel + ' is committed');
});
shareable.forEach(function (story) {
  const page = fs.readFileSync(path.join(ROOT, 'stories', story.story_id + '.html'), 'utf8');
  assert(page.indexOf('hub-share-meta') === -1 && page.indexOf('img/og-home.png') === -1,
    story.story_id + ' story page drops the blog hub share block');
  assert((page.match(/<meta name="description"/g) || []).length === 1, story.story_id + ' has exactly one meta description');
  assert((page.match(/rel="canonical"/g) || []).length === 1, story.story_id + ' has exactly one canonical');
  assert(page.indexOf('href="img/favicon-32.png"') !== -1, story.story_id + ' keeps the favicon link');
});

assert(destAlreadyPresent(path.join(ROOT, generatedOgRel('1032'))), 'S1032 crop is committed so CI can skip ffmpeg');
const rewritten = compileStoryPages(payload.stories, payload.landmarks, { routes: payload.routes });
assert(rewritten.join(',') === shareableIds.join(','), 'compileStoryPages should emit exactly the public share set');
const sitemapAfter = compileSitemap(payload.stories);
assert(sitemapAfter.urlCount === require('./compile-sitemap').STATIC_PAGES.length + expectedShareIds.length, 'sitemap url count is static pages + public stories');

const footprintHtml = fs.readFileSync(path.join(ROOT, 'exp', 'footprint-map.html'), 'utf8');
const boundaryReadme = fs.readFileSync(path.join(ROOT, 'data', 'boundaries', 'README.md'), 'utf8');
assert(footprintHtml.includes('離島面積門檻 0.46 km²'), 'footprint map comments the 0.46 km² threshold');
assert(footprintHtml.includes('北方四島不另成一區，仍併在北海道裡計數'), 'footprint map keeps 北方四島 with 北海道');
assert(boundaryReadme.includes('0.46 km²'), 'boundary readme notes the 0.46 km² threshold');
assert(!footprintHtml.includes('小於 5 平方公里'), 'footprint footer no longer says the 5 km² cutoff');

function ringContains(x, y, ring) {
  let inside = false;
  const n = ring.length;
  let j = n - 1;
  for (let i = 0; i < n; i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    j = i;
  }
  return inside;
}
function geometryContains(geom, lng, lat) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (let p = 0; p < polys.length; p++) {
    const rings = polys[p];
    if (!ringContains(lng, lat, rings[0])) continue;
    let inHole = false;
    for (let h = 1; h < rings.length; h++) {
      if (ringContains(lng, lat, rings[h])) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
}
function regionNameAt(collection, lng, lat) {
  const hit = collection.features.find(feature => geometryContains(feature.geometry, lng, lat));
  return hit ? hit.properties.name : '';
}
const taiwanCounties = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'boundaries', 'taiwan-counties.geojson'), 'utf8'));
const japanPrefectures = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'boundaries', 'japan-prefectures.geojson'), 'utf8'));
assert(taiwanCounties.features.length === 22, 'Taiwan stays 22 counties');
assert(japanPrefectures.features.length === 47, 'Japan stays 47 prefectures');
assert(!japanPrefectures.features.some(feature => /北方/.test(feature.properties.name || '')), '北方四島 are not a separate prefecture');
assert(regionNameAt(taiwanCounties, 116.724, 20.703) === '高雄市', '東沙島 counts as 高雄市');
assert(regionNameAt(taiwanCounties, 114.365, 10.377) === '高雄市', '太平島 counts as 高雄市');
assert(regionNameAt(taiwanCounties, 123.474, 25.744) === '宜蘭縣', '釣魚臺 counts as 宜蘭縣');
assert(regionNameAt(taiwanCounties, 123.682, 25.924) === '宜蘭縣', '黃尾嶼 counts as 宜蘭縣');
assert(regionNameAt(japanPrefectures, 147.8, 45.05) === '北海道', '択捉 counts as 北海道');
assert(regionNameAt(japanPrefectures, 145.85, 44.15) === '北海道', '国後 counts as 北海道');
assert(regionNameAt(japanPrefectures, 146.75, 43.8) === '北海道', '色丹 counts as 北海道');
assert(regionNameAt(japanPrefectures, 146.15, 43.5) === '北海道', '歯舞 counts as 北海道');

const runningRoutes = [
  ['brooklyn-bridge', '40.700762,-74.005676,40.712524,-73.990277'],
  ['central-park-reservoir', '40.781988,-73.966721,40.789003,-73.957436'],
  ['central-park-outer-loop', '40.766876,-73.979971,40.799566,-73.953307'],
  ['high-line-to-battery', '40.701495,-74.018229,40.756449,-74.001934'],
  ['roosevelt-island', '40.752842,-73.958543,40.772928,-73.940076'],
  ['riverside-to-cloisters', '40.778285,-73.989539,40.864460,-73.933407'],
];
runningRoutes.forEach(([name, bounds], index) => {
  const filename = '100262-' + name + '.geojson';
  const landmark = payload.landmarks.find(item => item.landmark_id === String(213100 + index));
  assert(landmark && landmark.geojson_file === filename && landmark.bounds === bounds, filename + ' landmark');
  const route = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/areas', filename), 'utf8'));
  assert(route.type === 'FeatureCollection' && route.features.length > 0, filename + ' collection');
  route.features.forEach(feature => {
    assert(['LineString', 'MultiLineString'].includes(feature.geometry.type), filename + ' geometry');
    for (const key of ['source', 'source_ids', 'retrieved', 'license', 'copyright', 'license_url']) {
      assert(feature.properties[key], filename + ' ' + key);
    }
    assert(/OpenStreetMap/.test(feature.properties.copyright), filename + ' attribution');
    assert(feature.properties.license_uri === 'https://opendatacommons.org/licenses/odbl/1-0/', filename + ' license URI');
    assert(/Open Database License|ODbL/.test(feature.properties.license), filename + ' license');
  });
});
const runningStory = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8')
  .match(/<section data-story-id="100262"[\s\S]*?<\/section>/)[0];
assert(/路線為非官方示意[\s\S]*© OpenStreetMap contributors/.test(runningStory), 'running story attribution');
assert(runningStory.includes('https://www.openstreetmap.org/copyright'), 'running story copyright link');
assert(runningStory.includes('西 72 街') && !/東\s*72\s*街/.test(runningStory), 'running story West 72nd Street');
assert(payload.landmarks.find(item => item.landmark_id === '213105').content.includes('西 72 街'), 'running landmark West 72nd Street');
const blogScript = fs.readFileSync(path.join(ROOT, 'js/blog.js'), 'utf8');
assert(/type === 'LineString' \|\| type === 'MultiLineString'[\s\S]*?weight: 5, fill: false/.test(blogScript), 'route line style');

const marathonLandmarks = payload.landmarks.filter(item => item.story_id === '100265');
assert(marathonLandmarks.length === 7, 'marathon story has seven start markers');
const marathonRoutes = {
  '213251': ['100265-boston-marathon.geojson', 'relation/11680552'],
  '213252': ['100265-london-marathon-red.geojson', 'relation/2086183']
};
marathonLandmarks.forEach(landmark => {
  const expected = marathonRoutes[landmark.landmark_id];
  if (!expected) {
    assert(!landmark.geojson_file && !landmark.bounds, landmark.landmark_id + ' stays a point');
    return;
  }
  assert(landmark.geojson_file === expected[0], landmark.landmark_id + ' route file');
  const route = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/areas', expected[0]), 'utf8'));
  assert(route.features.length === 1 && route.features[0].geometry.type === 'LineString', expected[0] + ' single line');
  const properties = route.features[0].properties;
  assert(properties.source_ids.includes(expected[1]), expected[0] + ' relation');
  assert(properties.copyright === '© OpenStreetMap contributors' && properties.license === 'ODbL-1.0', expected[0] + ' attribution');
  assert(properties.license_url === 'https://www.openstreetmap.org/copyright', expected[0] + ' license link');
  assert(properties.license_uri === 'https://opendatacommons.org/licenses/odbl/1-0/', expected[0] + ' license URI');
  assert(properties.length_km >= 41 && properties.length_km <= 43, expected[0] + ' marathon length');
  assert(landmark.bounds.split(',').map(Number).join() === properties.bounds_south_west_north_east.join(), expected[0] + ' bounds');
});
const marathonStory = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8')
  .match(/<section data-story-id="100265"[\s\S]*?<\/section>/)[0];
assert(/路線為非官方示意[\s\S]*© OpenStreetMap contributors/.test(marathonStory), 'marathon story attribution');
assert(marathonStory.includes('https://www.openstreetmap.org/copyright'), 'marathon story copyright link');

const displayedRoutes = new Set();
const zoomCalls = [];
const marathonMap = {
  document: {},
  $: () => ({ ready() {}, on() {} }),
  mymap: {
    fitBounds(bounds) { zoomCalls.push({ bounds }); },
    flyTo(point) { zoomCalls.push({ point }); },
    // Scroll-driven point moves now settle with setView instead of a long flyTo;
    // record it the same way so the point-vs-bounds assertions still hold.
    setView(point) { zoomCalls.push({ point }); }
  }
};
vm.createContext(marathonMap);
vm.runInContext(blogScript, marathonMap);
// The browser suite checks the real projected route fit and viewport bounds.
marathonMap.scrollToLandmarkBounds = function(start) {
  marathonMap.mymap.setView(start);
};
marathonMap.currentStoryLandmarks = marathonLandmarks;
marathonMap.currentStoryBounds = marathonLandmarks.map(landmark => [Number(landmark.lat), Number(landmark.lng)]);
marathonMap.currentLandmarkLayer = { removeLayer: layer => displayedRoutes.delete(layer) };
Object.keys(marathonRoutes).forEach(id => {
  const layer = { addTo() { displayedRoutes.add(layer); } };
  marathonMap.scrollyLandmarkLayers.set(id, layer);
});
marathonMap.flyScrollyStep({ view: 'all' });
assert(displayedRoutes.size === 0 && zoomCalls.at(-1).bounds.length === 7, 'marathon overview shows starts');
marathonMap.zoomToLandmarkId('213251', 13, false);
assert(displayedRoutes.size === 0 && zoomCalls.at(-1).point, 'inactive route link zooms to its start');
for (const id of Object.keys(marathonRoutes)) {
  marathonMap.flyScrollyStep({ landmark: id });
  assert(displayedRoutes.size === 1 && displayedRoutes.has(marathonMap.scrollyLandmarkLayers.get(id)), id + ' route appears alone');
  const landmark = marathonLandmarks.find(item => item.landmark_id === id);
  assert(String(zoomCalls.at(-1).point) === [landmark.lat, landmark.lng].map(Number).join(),
    id + ' route view centres on the start');
}
marathonMap.flyScrollyStep({ landmark: '213253' });
assert(displayedRoutes.size === 0 && zoomCalls.at(-1).point, 'leaving a route removes it and zooms to the next start');
marathonMap.flyScrollyStep({ landmark: '213251' });
marathonMap.flyScrollyStep({ view: 'all' });
assert(displayedRoutes.size === 0 && zoomCalls.at(-1).bounds.length === 7, 'return to overview clears the route');

// ---- 城市繪本集 (storybook.html / data/storybook-cities.json) ----
// 十九座城市；每城都有 WebP 大圖／縮圖與 CREDITS.md，倉庫不放 PNG。
// 台北、高雄、河內、雷克雅維克的城市釘點 coord 必須等於該城第一個已查證主地標
// （真實座標，不再靠 PIN_SPREAD 只錯開圖示）。
{
  const sb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'storybook-cities.json'), 'utf8'));
  const slugs = sb.cities.map((c) => c.slug);
  assert(slugs.join(',') === 'london,taipei,kaohsiung,lisbon,mexico-city,marrakech,buenos-aires,hanoi,reykjavik,sydney,jaipur,istanbul,havana,kyoto,cape-town,prague,vancouver,cusco,samarkand',
    'storybook has the nineteen cities in order, got ' + slugs.join(','));
  const keyShape = Object.keys(sb.cities[0]).join(',');
  sb.cities.forEach((c) => {
    assert(Object.keys(c).join(',') === keyShape, 'storybook ' + c.slug + ' uses the shared field shape');
    assert(c.ai_note === '人工智慧繪製插畫，非實地寫生', 'storybook ' + c.slug + ' ai_note');
    assert(c.image.large === 'images/storybook/' + c.slug + '/' + c.slug + '.webp', 'storybook ' + c.slug + ' large path');
    assert(c.image.thumb === 'images/storybook/' + c.slug + '/' + c.slug + '-thumb.webp', 'storybook ' + c.slug + ' thumb path');
    const dir = path.join(ROOT, 'images', 'storybook', c.slug);
    const large = path.join(ROOT, c.image.large);
    const thumb = path.join(ROOT, c.image.thumb);
    assert(fs.existsSync(large) && fs.statSync(large).size <= 500 * 1024, 'storybook ' + c.slug + ' large WebP exists and <= 500 KB');
    assert(fs.existsSync(thumb) && fs.statSync(thumb).size <= 50 * 1024, 'storybook ' + c.slug + ' thumb WebP exists and <= 50 KB');
    assert(fs.readFileSync(large).slice(8, 12).toString('latin1') === 'WEBP', 'storybook ' + c.slug + ' large is WebP');
    assert(fs.readdirSync(dir).every((f) => !/\.png$/i.test(f)), 'storybook ' + c.slug + ' folder has no PNG');
    const credits = fs.readFileSync(path.join(dir, 'CREDITS.md'), 'utf8');
    assert(credits.indexOf('人工智慧繪製插畫，非實地寫生') !== -1, 'storybook ' + c.slug + ' CREDITS has AI note');
    assert(credits.indexOf('© 版權所有') === -1 && credits.indexOf('原創著作') === -1, 'storybook ' + c.slug + ' CREDITS has no copyright/原創著作 claim');
    assert(/來源定稿檔（未納入本倉庫）：art\/[a-z-]+-storybook\/[a-z0-9-]+\.png\n/.test(credits),
      'storybook ' + c.slug + ' CREDITS uses a relative art/ source path');
    if (c.related_story_id) {
      assert(fs.existsSync(path.join(ROOT, 'stories', c.related_story_id + '.html')), 'storybook ' + c.slug + ' related story page exists');
    }
    (c.main_landmarks || []).forEach((lm) => {
      assert(lm.confirmed === true && /^https:\/\//.test(lm.source || ''), 'storybook ' + c.slug + ' main landmark ' + lm.name_zh + ' has confirmed + source');
    });
  });
  const bySlug = Object.fromEntries(sb.cities.map((c) => [c.slug, c]));
  ['taipei', 'kaohsiung', 'hanoi', 'reykjavik', 'sydney', 'jaipur', 'istanbul', 'havana', 'kyoto', 'cape-town', 'prague', 'vancouver', 'cusco', 'samarkand'].forEach((slug) => {
    const c = bySlug[slug];
    const lm = c.main_landmarks[0];
    assert(c.coord.lat === lm.lat && c.coord.lng === lm.lng,
      'storybook ' + slug + ' pin coord equals its verified main landmark ' + lm.name_zh);
  });
  assert(bySlug.taipei.coord.lat === 25.0336 && bySlug.taipei.coord.lng === 121.5647, 'storybook taipei pin at Taipei 101');
  assert(bySlug.kaohsiung.coord.lat === 22.6117 && bySlug.kaohsiung.coord.lng === 120.3, 'storybook kaohsiung pin at 85 Sky Tower');
  assert(bySlug.hanoi.coord.lat === 21.0279 && bySlug.hanoi.coord.lng === 105.8523, 'storybook hanoi pin at Turtle Tower');
  assert(bySlug.reykjavik.coord.lat === 64.1417 && bySlug.reykjavik.coord.lng === -21.9266, 'storybook reykjavik pin at Hallgrímskirkja');
  assert(bySlug.hanoi.version === 'v2' && bySlug.reykjavik.version === 'v1', 'storybook hanoi v2 / reykjavik v1');
  assert(bySlug.hanoi.drawn_date === '2026-11-27' && bySlug.reykjavik.drawn_date === '2026-11-27', 'storybook hanoi and reykjavik drawn 2026-11-27');
  assert(bySlug.sydney.coord.lat === -33.8568 && bySlug.sydney.coord.lng === 151.2153, 'storybook sydney pin at Sydney Opera House');
  assert(bySlug.jaipur.coord.lat === 26.9239 && bySlug.jaipur.coord.lng === 75.8267, 'storybook jaipur pin at Hawa Mahal');
  assert(bySlug.sydney.version === 'v1' && bySlug.jaipur.version === 'v1', 'storybook sydney v1 / jaipur v1');
  assert(bySlug.sydney.drawn_date === '2026-12-04' && bySlug.jaipur.drawn_date === '2026-12-04', 'storybook sydney and jaipur drawn 2026-12-04');
  assert(bySlug.istanbul.coord.lat === 41.0083 && bySlug.istanbul.coord.lng === 28.98, 'storybook istanbul pin at Hagia Sophia');
  assert(bySlug.havana.coord.lat === 23.1353 && bySlug.havana.coord.lng === -82.3594, 'storybook havana pin at El Capitolio');
  assert(bySlug.istanbul.version === 'v1' && bySlug.havana.version === 'v1', 'storybook istanbul v1 / havana v1');
  assert(bySlug.istanbul.drawn_date === '2026-12-01' && bySlug.havana.drawn_date === '2026-12-01', 'storybook istanbul and havana drawn 2026-12-01');
  assert(bySlug.kyoto.coord.lat === 34.995 && bySlug.kyoto.coord.lng === 135.785, 'storybook kyoto pin at Kiyomizu-dera');
  assert(bySlug['cape-town'].coord.lat === -33.9622 && bySlug['cape-town'].coord.lng === 18.4099, 'storybook cape-town pin at Table Mountain');
  assert(bySlug.kyoto.version === 'v1' && bySlug['cape-town'].version === 'v1', 'storybook kyoto v1 / cape-town v1');
  assert(bySlug.kyoto.drawn_date === '2026-12-18' && bySlug['cape-town'].drawn_date === '2026-12-18', 'storybook kyoto and cape-town drawn 2026-12-18');
  assert(bySlug.prague.coord.lat === 50.0864 && bySlug.prague.coord.lng === 14.4119, 'storybook prague pin at Charles Bridge');
  assert(bySlug.vancouver.coord.lat === 49.2844 && bySlug.vancouver.coord.lng === -123.1089, 'storybook vancouver pin at Gastown Steam Clock');
  assert(bySlug.prague.version === 'v1' && bySlug.vancouver.version === 'v1', 'storybook prague v1 / vancouver v1');
  assert(bySlug.prague.drawn_date === '2026-12-25' && bySlug.vancouver.drawn_date === '2026-12-25', 'storybook prague and vancouver drawn 2026-12-25');
  assert(bySlug.cusco.coord.lat === -13.5163 && bySlug.cusco.coord.lng === -71.9781, 'storybook cusco pin at Cusco Cathedral');
  assert(bySlug.samarkand.coord.lat === 39.6547 && bySlug.samarkand.coord.lng === 66.9756, 'storybook samarkand pin at Registan');
  assert(bySlug.cusco.version === 'v2' && bySlug.samarkand.version === 'v2', 'storybook cusco v2 / samarkand v2');
  assert(bySlug.cusco.drawn_date === '2027-01-01' && bySlug.samarkand.drawn_date === '2027-01-01', 'storybook cusco and samarkand drawn 2027-01-01');

  const sbJs = fs.readFileSync(path.join(ROOT, 'js', 'storybook.js'), 'utf8');
  assert(sbJs.indexOf('PIN_SPREAD') === -1, 'storybook.js no longer fakes pin positions with PIN_SPREAD');
  assert(/LABEL_OFFSET\s*=\s*\{[\s\S]*taipei:[\s\S]*kaohsiung:/.test(sbJs), 'storybook.js gives Taipei and Kaohsiung leader-line labels');
  assert(sbJs.indexOf('sb-leader') !== -1 && sbJs.indexOf('sb-label') !== -1, 'storybook.js renders leader line + label');
  assert(/map\.on\('zoomend', refreshMarkers\)/.test(sbJs), 'storybook.js switches labels on zoom');
  assert(/addEventListener\('resize'[\s\S]*fitAllPins\(\)/.test(sbJs), 'storybook.js refits all pins on resize');
  const sbHtmlText = fs.readFileSync(path.join(ROOT, 'storybook.html'), 'utf8');
  assert(!/(^|[^十])七座城市/.test(sbHtmlText) && sbHtmlText.indexOf('十一座城市') === -1 && sbHtmlText.indexOf('十三座城市') === -1 && sbHtmlText.indexOf('十五座城市') === -1 && sbHtmlText.indexOf('十七座城市') === -1 && !/(^|[^十])九座城市/.test(sbHtmlText) && sbHtmlText.indexOf('十九座城市') !== -1, 'storybook.html says 十九座城市');
  assert(sbHtmlText.indexOf('雪梨') !== -1 && sbHtmlText.indexOf('齋浦爾') !== -1 && sbHtmlText.indexOf('伊斯坦堡') !== -1 && sbHtmlText.indexOf('哈瓦那') !== -1 && sbHtmlText.indexOf('京都') !== -1 && sbHtmlText.indexOf('開普敦') !== -1 && sbHtmlText.indexOf('布拉格') !== -1 && sbHtmlText.indexOf('溫哥華') !== -1 && sbHtmlText.indexOf('庫斯科') !== -1 && sbHtmlText.indexOf('薩馬爾罕') !== -1, 'storybook.html meta lists 雪梨、齋浦爾、伊斯坦堡、哈瓦那、京都、開普敦、布拉格、溫哥華、庫斯科、薩馬爾罕');
  assert(sbHtmlText.indexOf('手繪插畫') === -1, 'storybook.html uses 手繪風插畫, not 手繪插畫');
  const verifySiteJs = fs.readFileSync(path.join(ROOT, 'scripts', 'verify-site.js'), 'utf8');
  assert(verifySiteJs.indexOf('lat: ' + bySlug.taipei.coord.lat + ', lng: ' + bySlug.taipei.coord.lng) !== -1,
    'verify-site storybook flip target matches the Taipei pin coord');
}

// ---- 車站戳章集 ----
{
  const { stations } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/station-stamps.json'), 'utf8'));
  const slugs = stations.map((station) => station.slug);
  assert(new Set(slugs).size === slugs.length, 'station stamp slugs are unique');
  for (const slug of ['ueno', 'tokyo', 'inari']) {
    assert(slugs.includes(slug), 'station stamp collection includes ' + slug);
  }
  for (const station of stations) {
    const { slug, coord, image } = station;
    assert(/^[a-z0-9-]+$/.test(slug), 'valid station stamp slug ' + slug);
    for (const field of ['name_zh', 'region', 'blurb', 'alt']) {
      assert(typeof station[field] === 'string' && station[field].trim(), slug + ' has ' + field);
    }
    assert(Number.isFinite(coord.lat) && Math.abs(coord.lat) <= 90 &&
      Number.isFinite(coord.lng) && Math.abs(coord.lng) <= 180, slug + ' has valid station coordinates');
    assert(/^https:\/\//.test(station.coord_source), slug + ' has a coordinate source');
    const base = 'images/station-stamps/' + slug + '/' + slug;
    assert(image.large === base + '.webp' && image.thumb === base + '-thumb.webp', slug + ' uses the WebP path convention');
    for (const rel of [image.large, image.thumb]) {
      const bytes = fs.readFileSync(path.join(ROOT, rel));
      assert(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP', rel + ' is WebP');
    }
    assert(fs.readdirSync(path.join(ROOT, path.dirname(base))).every((file) => !/\.png$/i.test(file)), slug + ' folder has no PNG');
  }

  const html = fs.readFileSync(path.join(ROOT, 'station-stamps.html'), 'utf8');
  assert(html.includes('不是官方遊戲，與日本旅客鐵道各公司、國營臺灣鐵路股份有限公司、臺灣其他鐵路與大眾捷運營運業者及各地方政府無關，也未經其授權或背書。戳章為 Listmap 原創圖稿，不是車站官方紀念章。'), 'station stamps disclose unofficial status (JP + TW operators)');
  assert(!/臺灣鐵路公司|台灣鐵路/.test(html), 'station stamps use the full operator name');
  assert(html.includes('https://ioksengtan.github.io/Listmap_v0d3/exp/jr-station-stamps.html'), 'station stamps link to the game');
  for (const page of [indexHtml, blogHtml, aboutHtml, storybookHtml, gomokuHtml, page100026, html]) {
    assert(page.includes('href="station-stamps.html" data-i18n="nav.stationStamps"'), 'station stamps are in the public nav');
  }
  assert(sitemapXml.includes('https://ioksengtan.github.io/Listmap_v0d3/station-stamps.html'), 'sitemap lists station stamps');
  // 導覽順序：城市繪本集、人孔蓋收集、車站戳章集、每日全球五大事。
  const dailyFiveHtml = fs.readFileSync(path.join(ROOT, 'daily-five.html'), 'utf8');
  for (const page of [indexHtml, blogHtml, aboutHtml, storybookHtml, gomokuHtml, page100026, html, manholeHtml, dailyFiveHtml]) {
    const order = ['nav.cityStorybooks', 'nav.manholeCovers', 'nav.stationStamps', 'nav.dailyFive'].map((key) => page.indexOf('data-i18n="' + key + '"'));
    assert(order.every((position) => position >= 0) && order[0] < order[1] && order[1] < order[2] && order[2] < order[3], 'nav order is storybooks, manhole covers, station stamps, daily world five');
  }
  assert(/<a class="nav-link active" aria-current="page" href="daily-five.html" data-i18n="nav.dailyFive">每日全球五大事<\/a>/.test(dailyFiveHtml),
    'daily-five.html keeps its own 每日全球五大事 entry active + aria-current + data-i18n');
  assert(sitemapXml.includes('https://ioksengtan.github.io/Listmap_v0d3/daily-five.html'), 'sitemap lists daily world five');
}

// ---- 行程扭蛋機 (gacha.html / data/gacha-itineraries.json) ----
{
  const gachaHtml = fs.readFileSync(path.join(ROOT, 'gacha.html'), 'utf8');
  const dailyFiveHtml = fs.readFileSync(path.join(ROOT, 'daily-five.html'), 'utf8');
  const gachaData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'gacha-itineraries.json'), 'utf8'));
  assert(gachaHtml.includes('css/gacha.css') && gachaHtml.includes('js/gacha.js'), 'gacha.html loads its css and js');
  assert(/<a class="nav-link active" aria-current="page" href="gacha.html" data-i18n="nav.tripGacha">行程扭蛋機<\/a>/.test(gachaHtml),
    'gacha.html keeps its own 行程扭蛋機 entry active + aria-current + data-i18n');
  assert(indexHtml.includes('href="gacha.html" data-i18n="nav.tripGacha"'), 'homepage nav links to trip gacha');
  assert(indexHtml.includes('visitor-action visitor-action-secondary" href="gacha.html" data-i18n="nav.tripGacha"'),
    'homepage visitor actions include trip gacha');
  for (const page of [indexHtml, blogHtml, aboutHtml, storybookHtml, gomokuHtml, page100026, manholeHtml, dailyFiveHtml, gachaHtml]) {
    const dailyPos = page.indexOf('data-i18n="nav.dailyFive"');
    const gachaPos = page.indexOf('data-i18n="nav.tripGacha"');
    const gamesPos = page.indexOf('id="navGames"');
    assert(gachaPos !== -1, 'trip gacha is in the public nav');
    assert(dailyPos !== -1 && gachaPos > dailyPos, 'trip gacha appears after daily world five');
    assert(gamesPos !== -1 && gachaPos < gamesPos, 'trip gacha sits before the 遊戲 dropdown');
  }
  assert(Array.isArray(gachaData.machines) && gachaData.machines.length === 4, 'gacha has four machines');
  assert(Array.isArray(gachaData.itineraries) && gachaData.itineraries.length === 21, 'gacha has 21 itineraries');
  const storyIds = new Set(payload.stories.map((story) => String(story.story_id)));
  gachaData.itineraries.forEach((item) => {
    assert(storyIds.has(String(item.storyId)), 'gacha itinerary ' + item.id + ' points at a public story');
    assert(fs.existsSync(path.join(ROOT, 'stories', item.storyId + '.html')), 'gacha story page exists: ' + item.storyId);
  });
  assert(sitemapXml.includes('https://ioksengtan.github.io/Listmap_v0d3/gacha.html'), 'sitemap lists trip gacha');
}

// ---- 人孔蓋收集 (manhole.html / data/manhole-covers.json) ----
// 每週一批：2026-W49、2026-W50 每批日本七枚，2026-W51 起每批日本七枚加台灣三枚，目前五批共 44 枚；
// 每個都有 WebP 大圖／縮圖與 CREDITS.md，倉庫不放 JPEG／PNG。
// 每枚都要有設計理念（design_concept_zh，約 80 到 150 字），頁面不放任何文字或市徽的宣稱。
{
  const mh = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'manhole-covers.json'), 'utf8'));
  assert(mh.schema_version === 1, 'manhole schema_version 1');
  const slugs = mh.towns.map((t) => t.slug);
  const MH_BATCHES = {
    '2026-W49': ['chiyoda', 'yokohama', 'kyoto', 'osaka', 'sapporo', 'hiroshima', 'kagoshima'],
    '2026-W50': ['minato', 'sumida', 'shibuya', 'taito', 'beppu', 'nagasaki', 'kitakyushu'],
    '2026-W51': ['kumamoto', 'sendai', 'nara', 'kanazawa', 'hakodate', 'takayama', 'shirakawa', 'pingxi', 'yuchi', 'lugang'],
    '2026-W52': ['aomori', 'nikko', 'matsumoto', 'nagoya', 'kobe', 'matsuyama', 'naha', 'ruifang', 'chishang', 'hengchun'],
    '2026-W53': ['morioka', 'mito', 'shizuoka', 'toyama', 'okayama', 'kochi', 'miyazaki', 'jiaoxi', 'meinong', 'magong']
  };
  const mhExpected = [].concat(MH_BATCHES['2026-W49'], MH_BATCHES['2026-W50'], MH_BATCHES['2026-W51'], MH_BATCHES['2026-W52'], MH_BATCHES['2026-W53']);
  assert(mhExpected.length === 44, 'manhole expects five batches totalling 44 covers, got ' + mhExpected.length);
  assert(slugs.join(',') === mhExpected.join(','),
    'manhole has the 2026-W49 + 2026-W50 + 2026-W51 + 2026-W52 + 2026-W53 towns (' + mhExpected.length + ') in order, got ' + slugs.join(','));
  assert(new Set(slugs).size === slugs.length, 'manhole slugs are unique');
  const keyShape = Object.keys(mh.towns[0]).join(',');
  const AI = '人工智慧生成的原創圖樣，非實地拍攝，不是真實人孔蓋';
  mh.towns.forEach((t) => {
    assert(Object.keys(t).join(',') === keyShape, 'manhole ' + t.slug + ' uses the shared field shape');
    // 日本為市、町、村、東京特別區；台灣為鄉、鎮、縣轄市、直轄市的區（不用縣或整個直轄市）。
    assert((t.country === '日本' && /^(市|町|村|特別區)$/.test(t.kind)) || (t.country === '台灣' && /^(鄉|鎮|市|區)$/.test(t.kind)),
      'manhole ' + t.slug + ' is a municipality-level unit');
    assert(MH_BATCHES[t.batch] && MH_BATCHES[t.batch].indexOf(t.slug) !== -1, 'manhole ' + t.slug + ' is in its batch, got ' + t.batch);
    assert(['iron-gray', 'color', 'rust'].indexOf(t.finish) !== -1, 'manhole ' + t.slug + ' finish is one of the three');
    // 台灣經度下限放寬到 119.0，涵蓋澎湖離島（馬公市經度約 119.586）；本島最西約 120.0。
    assert(typeof t.coord.lat === 'number' && typeof t.coord.lng === 'number'
      && (t.country === '日本'
        ? t.coord.lat > 24 && t.coord.lat < 46 && t.coord.lng > 122 && t.coord.lng < 146
        : t.coord.lat > 21.8 && t.coord.lat < 25.4 && t.coord.lng > 119.0 && t.coord.lng < 122.1),
      'manhole ' + t.slug + ' coord is inside ' + t.country);
    assert(t.ai_note === AI, 'manhole ' + t.slug + ' ai_note');
    assert(typeof t.design_concept_zh === 'string'
      && t.design_concept_zh.length >= 80 && t.design_concept_zh.length <= 160, 'manhole ' + t.slug + ' design_concept_zh is 80-160 chars, got ' + (t.design_concept_zh || '').length);
    assert(/[\u4e00-\u9fff]/.test(t.design_concept_zh) && !/[A-Za-z0-9]/.test(t.design_concept_zh), 'manhole ' + t.slug + ' design_concept_zh is Chinese prose with no Latin letters or digits');
    assert(t.alt && t.theme_zh && t.name_zh && t.name_en && t.prefecture, 'manhole ' + t.slug + ' has alt, theme, names and prefecture');
    assert(t.image.large === 'images/manhole-covers/' + t.slug + '/' + t.slug + '.webp', 'manhole ' + t.slug + ' large path');
    assert(t.image.thumb === 'images/manhole-covers/' + t.slug + '/' + t.slug + '-thumb.webp', 'manhole ' + t.slug + ' thumb path');
    const dir = path.join(ROOT, 'images', 'manhole-covers', t.slug);
    const large = path.join(ROOT, t.image.large);
    const thumb = path.join(ROOT, t.image.thumb);
    assert(fs.existsSync(large) && fs.statSync(large).size <= 500 * 1024, 'manhole ' + t.slug + ' large WebP exists and <= 500 KB');
    assert(fs.existsSync(thumb) && fs.statSync(thumb).size <= 50 * 1024, 'manhole ' + t.slug + ' thumb WebP exists and <= 50 KB');
    assert(fs.readFileSync(large).slice(8, 12).toString('latin1') === 'WEBP', 'manhole ' + t.slug + ' large is WebP');
    assert(fs.readdirSync(dir).every((f) => !/\.(png|jpe?g)$/i.test(f)), 'manhole ' + t.slug + ' folder has no PNG or JPEG');
    const credits = fs.readFileSync(path.join(dir, 'CREDITS.md'), 'utf8');
    assert(credits.indexOf('人工智慧生成') !== -1 && credits.indexOf('不是任何真實人孔蓋的描摹') !== -1
      && credits.indexOf('沒有市徽、官方標誌或任何文字') !== -1, 'manhole ' + t.slug + ' CREDITS says AI-generated, not a real cover, no emblem');
    assert(credits.indexOf('© 版權所有') === -1, 'manhole ' + t.slug + ' CREDITS has no copyright claim');
  });
  const mBy = {};
  mh.towns.forEach((t) => { mBy[t.slug] = t; });
  assert(mBy.chiyoda.coord.lat === 35.693944 && mBy.chiyoda.coord.lng === 139.753611, 'manhole chiyoda pin at the ward centre (Wikidata Q214051)');
  assert(mBy.kagoshima.coord.lat === 31.596806 && mBy.kagoshima.coord.lng === 130.557139, 'manhole kagoshima pin at the city centre (Wikidata Q15674)');
  assert(mBy.chiyoda.prefecture === '東京都' && mBy.kyoto.prefecture === '京都府' && mBy.osaka.prefecture === '大阪府', 'manhole prefectures');
  assert(mBy.chiyoda.finish === 'iron-gray' && mBy.yokohama.finish === 'color' && mBy.kyoto.finish === 'rust', 'manhole finishes are mixed');
  // 2026-W49、2026-W50 每批七枚都是 2 素面鐵灰／3 彩色平塗／2 鏽褐素面；2026-W51 起三種質感都要出現。
  ['2026-W49', '2026-W50'].forEach((batch) => {
    const finishes = mh.towns.filter((t) => t.batch === batch).reduce((acc, t) => { acc[t.finish] = (acc[t.finish] || 0) + 1; return acc; }, {});
    assert(finishes['iron-gray'] === 2 && finishes.color === 3 && finishes.rust === 2, 'manhole ' + batch + ' finishes split 2 iron-gray / 3 color / 2 rust');
  });
  assert(mBy.minato.coord.lat === 35.658028 && mBy.minato.coord.lng === 139.751528, 'manhole minato pin at the ward centre (Wikidata Q190088)');
  assert(mBy.kitakyushu.coord.lat === 33.883417 && mBy.kitakyushu.coord.lng === 130.875194, 'manhole kitakyushu pin at the city centre (Wikidata Q188806)');
  {
    const w51 = mh.towns.filter((t) => t.batch === '2026-W51');
    const jp = w51.filter((t) => t.country === '日本'), tw = w51.filter((t) => t.country === '台灣');
    assert(jp.length === 7 && tw.length === 3, 'manhole 2026-W51 is seven in Japan plus three in Taiwan');
    assert(['iron-gray', 'color', 'rust'].every((f) => w51.some((t) => t.finish === f)), 'manhole 2026-W51 mixes all three finishes');
    assert(new Set(tw.map((t) => t.finish)).size === 3, 'manhole 2026-W51 Taiwan covers use three different finishes');
  }
  assert(mBy.pingxi.prefecture === '新北市' && mBy.pingxi.kind === '區' && mBy.yuchi.prefecture === '南投縣' && mBy.yuchi.kind === '鄉'
    && mBy.lugang.prefecture === '彰化縣' && mBy.lugang.kind === '鎮', 'manhole Taiwan units are 區 / 鄉 / 鎮 with their county or city');
  assert(mBy.pingxi.coord.lat === 25.025797 && mBy.pingxi.coord.lng === 121.739144, 'manhole pingxi pin at the district centre (Wikidata Q570249)');
  assert(mBy.sendai.coord.lat === 38.268222 && mBy.sendai.coord.lng === 140.869417, 'manhole sendai pin at the city centre (Wikidata Q46747)');
  {
    const w52 = mh.towns.filter((t) => t.batch === '2026-W52');
    const jp = w52.filter((t) => t.country === '日本'), tw = w52.filter((t) => t.country === '台灣');
    assert(jp.length === 7 && tw.length === 3, 'manhole 2026-W52 is seven in Japan plus three in Taiwan');
    assert(['iron-gray', 'color', 'rust'].every((f) => w52.some((t) => t.finish === f)), 'manhole 2026-W52 mixes all three finishes');
    assert(new Set(tw.map((t) => t.finish)).size === 3, 'manhole 2026-W52 Taiwan covers use three different finishes');
  }
  assert(mBy.ruifang.prefecture === '新北市' && mBy.ruifang.kind === '區' && mBy.chishang.prefecture === '臺東縣' && mBy.chishang.kind === '鄉'
    && mBy.hengchun.prefecture === '屏東縣' && mBy.hengchun.kind === '鎮', 'manhole 2026-W52 Taiwan units are 區 / 鄉 / 鎮 with their county or city');
  assert(mBy.ruifang.coord.lat === 25.1 && mBy.ruifang.coord.lng === 121.81667, 'manhole ruifang pin at the district centre (Wikidata Q570254)');
  assert(mBy.nikko.coord.lat === 36.719833 && mBy.nikko.coord.lng === 139.698167, 'manhole nikko pin at the city centre (Wikidata Q235753)');
  {
    const w53 = mh.towns.filter((t) => t.batch === '2026-W53');
    const jp = w53.filter((t) => t.country === '日本'), tw = w53.filter((t) => t.country === '台灣');
    assert(jp.length === 7 && tw.length === 3, 'manhole 2026-W53 is seven in Japan plus three in Taiwan');
    assert(['iron-gray', 'color', 'rust'].every((f) => w53.some((t) => t.finish === f)), 'manhole 2026-W53 mixes all three finishes');
    assert(new Set(tw.map((t) => t.finish)).size === 3, 'manhole 2026-W53 Taiwan covers use three different finishes');
    assert(w53.every((t) => t.drawn_date === '2026-12-28' && t.version === 'v1'), 'manhole 2026-W53 drawn 2026-12-28 as v1');
  }
  assert(mBy.jiaoxi.prefecture === '宜蘭縣' && mBy.jiaoxi.kind === '鄉' && mBy.meinong.prefecture === '高雄市' && mBy.meinong.kind === '區'
    && mBy.magong.prefecture === '澎湖縣' && mBy.magong.kind === '市', 'manhole 2026-W53 Taiwan units are 鄉 / 區 / 縣轄市 with their county or city');
  assert(mBy.shizuoka.kind === '市' && mBy.okayama.kind === '市', 'manhole designated cities shizuoka / okayama stay whole cities, not wards');
  assert(mBy.morioka.coord.lat === 39.702083 && mBy.morioka.coord.lng === 141.1545, 'manhole morioka pin at the city centre (Wikidata Q200077)');
  assert(mBy.shizuoka.coord.lat === 34.975556 && mBy.shizuoka.coord.lng === 138.3825, 'manhole shizuoka pin at the city centre (Wikidata Q174691)');
  assert(mBy.toyama.coord.lat === 36.695917 && mBy.toyama.coord.lng === 137.213694, 'manhole toyama pin at the city centre (Wikidata Q204266)');
  assert(mBy.jiaoxi.coord.lat === 24.816667 && mBy.jiaoxi.coord.lng === 121.733333, 'manhole jiaoxi pin at the preferred township coord (Wikidata Q706720)');
  assert(mBy.meinong.coord.lat === 22.9 && mBy.meinong.coord.lng === 120.54, 'manhole meinong pin at the district coord (Wikidata Q706754)');
  assert(mBy.magong.coord.lat === 23.565278 && mBy.magong.coord.lng === 119.586389, 'manhole magong pin in Penghu (Wikidata Q701428)');

  const mhJs = fs.readFileSync(path.join(ROOT, 'js', 'manhole.js'), 'utf8');
  assert(/ListmapMapCore\.createMap\('manhole-map'/.test(mhJs), 'manhole.js uses ListmapMapCore');
  assert(mhJs.indexOf('mh-leader') !== -1 && mhJs.indexOf('mh-label') !== -1, 'manhole.js renders leader line + label at low zoom');
  assert(/map\.on\('zoomend', refreshMarkers\)/.test(mhJs), 'manhole.js switches labels on zoom');
  assert(/addEventListener\('resize'[\s\S]*fitAllPins\(\)/.test(mhJs), 'manhole.js refits all pins on resize');
  assert(mhJs.indexOf('design_concept_zh') !== -1 && mhJs.indexOf('設計理念') !== -1, 'manhole.js shows 設計理念 in popup and the current cover');
  assert((mhJs.match(/town\.design_concept_zh/g) || []).length >= 2, 'manhole.js renders design_concept_zh in both popup and the current cover');
  assert(!/stories\//.test(mhJs), 'manhole.js does not link to story pages');
  // 一次只顯示一枚：互動對齊車站戳章集（上一枚／下一枚、N / M、查看全部鄉鎮、點釘點選中、深連結）。
  assert(/function select\(index\)/.test(mhJs) && /function flip\(index\)/.test(mhJs) && /function overview\(\)/.test(mhJs),
    'manhole.js has select / flip / overview like station stamps');
  assert(/\(index \+ 1\) \+ ' \/ ' \+ towns\.length/.test(mhJs), 'manhole.js counter reads "N / M"');
  assert(/map\.closePopup\(\)[\s\S]*map\.setView\(/.test(mhJs), 'manhole.js closes the popup and setViews the map on flip');
  assert(/marker\.on\('popupopen'[\s\S]*select\(index\)/.test(mhJs), 'manhole.js selects the town when its pin popup opens');
  assert(/setAttribute\('aria-current'/.test(mhJs) && mhJs.indexOf('mh-pin-wrap--current') !== -1, 'manhole.js marks the current pin with aria-current and mh-pin-wrap--current');
  assert(/location\.hash/.test(mhJs) && /addEventListener\('hashchange', openFromHash\)/.test(mhJs), 'manhole.js keeps the manhole.html#<slug> deep link');
  assert(/map\.invalidateSize\(\)/.test(mhJs) && /if \(isOverview\) fitAllPins\(\)/.test(mhJs), 'manhole.js invalidates size on resize and refits only while in overview');
  assert(mhJs.indexOf('放大圖樣') !== -1 && /showModal\(\)/.test(mhJs), 'manhole.js enlarges the cover in a <dialog>');
  assert(!/keydown|ArrowLeft|ArrowRight|touchstart|pointerdown/.test(mhJs), 'manhole.js adds no keyboard or swipe paging (station stamps has none)');
  const mhCss = fs.readFileSync(path.join(ROOT, 'css', 'manhole.css'), 'utf8');
  const splitCss = fs.readFileSync(path.join(ROOT, 'css', 'map-split.css'), 'utf8');
  assert(/<body class="lm-map-split-page">/.test(manholeHtml) && manholeHtml.indexOf('href="css/map-split.css"') !== -1,
    'manhole.html uses the shared map / content split');
  assert(/@media \(max-width: 767\.98px\) \{\s*body\.lm-map-split-page > \.lm-map-split \{\s*flex-direction: column;/.test(splitCss)
    && /@media \(max-width: 767\.98px\) \{[\s\S]*\.mh-book \{ flex: 0 0 auto; \}/.test(mhCss),
    'below 768px the map is on top and the current cover is below');
  assert(/overflow-x: hidden/.test(mhCss), 'manhole.css guards against horizontal scroll');
  const mhMapPos = manholeHtml.indexOf('id="manhole-map"');
  assert(mhMapPos !== -1 && mhMapPos < manholeHtml.indexOf('id="mh-book"'), 'manhole.html puts the map before the current cover');
  assert(manholeHtml.indexOf('id="mh-grid"') === -1, 'manhole.html no longer lists every cover at once');
  assert((manholeHtml.match(/class="mh-figure"/g) || []).length === 1, 'manhole.html shows exactly one cover figure');
  for (const id of ['mh-image', 'mh-name', 'mh-prefecture', 'mh-finish', 'mh-batch', 'mh-theme', 'mh-concept', 'mh-ai', 'mh-prev', 'mh-next', 'mh-counter', 'mh-overview', 'mh-dialog']) {
    assert(manholeHtml.indexOf('id="' + id + '"') !== -1, 'manhole.html has #' + id);
  }
  assert(/id="mh-prev">上一枚</.test(manholeHtml) && /id="mh-next">下一枚</.test(manholeHtml) && />查看全部鄉鎮</.test(manholeHtml),
    'manhole.html uses 上一枚 / 下一枚 / 查看全部鄉鎮');
  assert(manholeHtml.indexOf('設計理念') !== -1 && manholeHtml.indexOf('維基資料') !== -1, 'manhole.html keeps 設計理念 and the Wikidata source note');
  assert(manholeHtml.indexOf('rel="canonical" href="https://ioksengtan.github.io/Listmap_v0d3/manhole.html"') !== -1, 'manhole.html canonical');
  assert(manholeHtml.indexOf('人工智慧生成的原創圖樣，不是真實人孔蓋') !== -1, 'manhole.html states the covers are AI-made originals');
  const mhVerify = fs.readFileSync(path.join(ROOT, 'scripts', 'verify-site.js'), 'utf8');
  assert(mhVerify.indexOf('/manhole.html') !== -1 && mhVerify.indexOf('data/manhole-covers.json') !== -1, 'verify-site smoke-checks manhole.html');
}

console.log('OK: static data compile + Pages wiring checks passed');
console.log('  stories=' + payload.stories.length + ' landmarks=' + payload.landmarks.length);
console.log('  share pages=' + shareableIds.join(','));
console.log('  sitemap urls=' + sitemapAfter.urlCount);
