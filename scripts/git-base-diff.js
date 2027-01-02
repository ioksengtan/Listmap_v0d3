'use strict';
// 「這些檔案不應被改到」檢查共用：列出相對於 origin/master 有改動的檔案。
// 淺複製（例如 actions/checkout 沒設 fetch-depth: 0）時沒有 origin/master，git diff 會報 bad revision。
//   - 在持續整合（CI 或 GITHUB_ACTIONS 環境變數有值）裡：直接失敗並說明原因，不讓檢查被靜默跳過。
//   - 在本機：印出略過原因後回傳 null，呼叫端略過這一項檢查。
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BASE = 'origin/master';

function hasRef(repo, ref) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch (e) {
    return false;
  }
}

function canCompareToBase(repo, label) {
  if (!hasRef(repo, BASE)) {
    const why = '找不到 ' + BASE + '（多半是淺複製或沒有遠端）；無法比對「' + label + '」是否被改到。';
    if (process.env.CI || process.env.GITHUB_ACTIONS) {
      throw new Error(why + '持續整合請在 actions/checkout 設定 fetch-depth: 0。');
    }
    console.warn('  略過：' + why + '本機可先執行 git fetch origin master 再跑一次。');
    return false;
  }
  return true;
}

/** 回傳相對於 origin/master 有改動的檔名字串（以換行分隔、已 trim）；本機缺 ref 時回傳 null。 */
function changedSinceBase(repo, files, label) {
  if (!canCompareToBase(repo, label)) return null;
  return execFileSync('git', ['diff', '--name-only', BASE, '--'].concat(files), { cwd: repo, encoding: 'utf8' }).trim();
}

// 導覽放行清單：只有下面四種新增行，以及瀏覽量統計腳本的置換，可以和 origin/master 不同，其餘必須逐字相同。
//   1. 「人孔蓋收集」導覽項目，必須緊接在「城市繪本集」導覽項目後面（人孔蓋收集頁在 master 上線後，這一項已在 master）。
//   2. 「車站戳章集」導覽項目，必須緊接在「人孔蓋收集」導覽項目後面。
//   3. 「每日全球五大事」導覽項目，必須緊接在「車站戳章集」導覽項目後面。
//   4. 首頁瀏覽動作列裡的「人孔蓋收集」按鈕（只出現在 index.html）。
//   5. 「行程扭蛋機」導覽項目，必須緊接在「每日全球五大事」導覽項目後面。
//   6. 首頁瀏覽動作列裡的「行程扭蛋機」按鈕（只出現在 index.html）。
// 每一項在同一個檔案最多出現一次，也不可以比 master 少；文字、順序、重複、位置任何一項不符就失敗。
// 瀏覽量統計：允許把舊的 Google 分析區塊換成 GoatCounter 官方程式碼（或不改）。是否缺漏 GoatCounter 由 test-static-data 與 verify-site 檢查。
const GOATCOUNTER_LINE = /[ \t]*<script data-goatcounter="https:\/\/ioksengtan\.goatcounter\.com\/count" async src="\/\/gc\.zgo\.at\/count\.js"><\/script>[ \t]*\n/g;
const GA_BLOCK = /(?:[ \t]*<!-- Google tag \(gtag\.js\) -->\r?\n)?[ \t]*<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-T97FXT0K1E"><\/script>\r?\n[ \t]*<script>[\s\S]*?gtag\('config',\s*'G-T97FXT0K1E'\);\s*<\/script>\r?\n?/g;
function stripAnalytics(text) {
  return String(text || '').replace(GA_BLOCK, '').replace(GOATCOUNTER_LINE, '');
}

const NAV_MANHOLE = '[ \\t]*<li class="nav-item">\\s*<a class="nav-link" href="manhole\\.html" data-i18n="nav\\.manholeCovers">人孔蓋收集</a>\\s*</li>[ \\t]*\\n';
const NAV_STATION = '[ \\t]*<li class="nav-item">\\s*<a class="nav-link" href="station-stamps\\.html" data-i18n="nav\\.stationStamps">車站戳章集</a>\\s*</li>[ \\t]*\\n';
const NAV_DAILY_FIVE = '[ \\t]*<li class="nav-item">\\s*<a class="nav-link" href="daily-five\\.html" data-i18n="nav\\.dailyFive">每日全球五大事</a>\\s*</li>[ \\t]*\\n';
const NAV_STORYBOOK = '<a [^>]*href="storybook\\.html"[^>]*>[^<]*</a>\\s*</li>\\s*\\n';
const VISITOR_MANHOLE = '[ \\t]*<a class="visitor-action visitor-action-secondary" href="manhole\\.html" data-i18n="nav\\.manholeCovers">人孔蓋收集</a>[ \\t]*\\n';
const NAV_GACHA = '[ \\t]*<li class="nav-item">\\s*<a class="nav-link" href="gacha\\.html" data-i18n="nav\\.tripGacha">行程扭蛋機</a>\\s*</li>[ \\t]*\\n';
const VISITOR_GACHA = '[ \\t]*<a class="visitor-action visitor-action-secondary" href="gacha\\.html" data-i18n="nav\\.tripGacha">行程扭蛋機</a>[ \\t]*\\n';
const ALLOWED_LINES = [NAV_MANHOLE, NAV_STATION, NAV_DAILY_FIVE, NAV_GACHA, VISITOR_MANHOLE, VISITOR_GACHA];

function countOf(text, source) {
  return (text.match(new RegExp(source, 'g')) || []).length;
}

function matchesAllowedNavigation(base, current) {
  for (const source of ALLOWED_LINES) {
    const inCurrent = countOf(current, source);
    if (inCurrent > 1 || inCurrent < countOf(base, source)) return false;
  }
  // 位置：每日全球五大事緊接在車站戳章集之後；車站戳章集緊接在人孔蓋收集之後；人孔蓋收集緊接在城市繪本集之後。
  const tight = (first, second) => new RegExp(first + second).test(current);
  if (countOf(current, NAV_GACHA) === 1 && !tight(NAV_DAILY_FIVE, NAV_GACHA)) return false;
  if (countOf(current, NAV_DAILY_FIVE) === 1 && !tight(NAV_STATION, NAV_DAILY_FIVE)) return false;
  if (countOf(current, NAV_STATION) === 1 && !tight(NAV_MANHOLE, NAV_STATION)) return false;
  if (countOf(current, NAV_MANHOLE) === 1 && !tight(NAV_STORYBOOK, NAV_MANHOLE)) return false;
  const strip = (text) => ALLOWED_LINES.reduce((acc, source) => acc.replace(new RegExp(source, 'g'), ''), stripAnalytics(text));
  return strip(current) === strip(base);
}

// normalize（可省略）：比對前先套在 master 版與目前版上，例如 blog.html 略過故事段落（每篇新故事都會加一段）。
function assertNavigationMatchesBase(repo, files, label, normalize) {
  if (!canCompareToBase(repo, label)) return;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const norm = typeof normalize === 'function' ? normalize : (text) => text;
  for (const file of files) {
    const base = execFileSync('git', ['show', BASE + ':' + file], { cwd: repo, maxBuffer: 64 * 1024 * 1024 }); // blog.html 已超過 execFileSync 預設的 1 MiB
    const current = fs.readFileSync(path.join(repo, file));
    assert.ok(matchesAllowedNavigation(norm(decoder.decode(base)), norm(decoder.decode(current))),
      file + ' must match ' + BASE + ' except for the allowed navigation lines (人孔蓋收集 after 城市繪本集, 車站戳章集 after 人孔蓋收集, 每日全球五大事 after 車站戳章集, 行程扭蛋機 after 每日全球五大事)');
  }
}

module.exports = { changedSinceBase, BASE, assertNavigationMatchesBase, matchesAllowedNavigation };
