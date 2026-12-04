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
const STATION_STAMPS_LINK = '<li class="nav-item"><a class="nav-link" href="station-stamps.html" data-i18n="nav.stationStamps">車站戳章集</a></li>';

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

function matchesWithStationStampsLink(base, current) {
  const lines = current.split(/(?<=\n)/);
  const linkLines = lines.flatMap((line, index) => line.trim() === STATION_STAMPS_LINK ? [index] : []);
  if (linkLines.length === 0) return current === base;
  if (linkLines.length !== 1) return false;

  const [index] = linkLines;
  if (lines[index - 1]?.trim() !== '</li>' || !lines[index - 2]?.includes('href="storybook.html"')) {
    return false;
  }
  lines.splice(index, 1);
  return lines.join('') === base;
}

function assertNavigationMatchesBase(repo, files, label) {
  if (!canCompareToBase(repo, label)) return;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const file of files) {
    const base = execFileSync('git', ['show', BASE + ':' + file], { cwd: repo });
    const current = fs.readFileSync(path.join(repo, file));
    assert.ok(matchesWithStationStampsLink(decoder.decode(base), decoder.decode(current)),
      file + ' must match ' + BASE + ' except for the single station stamps navigation link after Storybook');
  }
}

module.exports = { changedSinceBase, BASE, assertNavigationMatchesBase, matchesWithStationStampsLink };
