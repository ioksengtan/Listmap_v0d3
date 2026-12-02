'use strict';
// 「這些檔案不應被改到」檢查共用：列出相對於 origin/master 有改動的檔案。
// 淺複製（例如 actions/checkout 沒設 fetch-depth: 0）時沒有 origin/master，git diff 會報 bad revision。
//   - 在持續整合（CI 或 GITHUB_ACTIONS 環境變數有值）裡：直接失敗並說明原因，不讓檢查被靜默跳過。
//   - 在本機：印出略過原因後回傳 null，呼叫端略過這一項檢查。
const { execFileSync } = require('node:child_process');

const BASE = 'origin/master';

function hasRef(repo, ref) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch (e) {
    return false;
  }
}

/** 回傳相對於 origin/master 有改動的檔名字串（以換行分隔、已 trim）；本機缺 ref 時回傳 null。 */
function changedSinceBase(repo, files, label) {
  if (!hasRef(repo, BASE)) {
    const why = '找不到 ' + BASE + '（多半是淺複製或沒有遠端）；無法比對「' + label + '」是否被改到。';
    if (process.env.CI || process.env.GITHUB_ACTIONS) {
      throw new Error(why + '持續整合請在 actions/checkout 設定 fetch-depth: 0。');
    }
    console.warn('  略過：' + why + '本機可先執行 git fetch origin master 再跑一次。');
    return null;
  }
  return execFileSync('git', ['diff', '--name-only', BASE, '--'].concat(files), { cwd: repo, encoding: 'utf8' }).trim();
}

module.exports = { changedSinceBase, BASE };
