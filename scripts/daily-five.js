#!/usr/bin/env node
'use strict';

/**
 * 每日全球五大事資料工具（無外部套件）。
 *   node scripts/daily-five.js validate [檔案...]   驗證每日檔與 index.json（含五項規則檢查）
 *   node scripts/daily-five.js index                重建 data/daily-five/index.json
 *   node scripts/daily-five.js new YYYY-MM-DD       產生空白範本（不會通過 validate）
 * 規則見 docs/daily-five.md。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'data', 'daily-five');
const INDEX_FILE = path.join(DIR, 'index.json');
const DAY_FILE_RE = /^\d{4}-\d{2}-\d{2}\.json$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const CATEGORIES = ['technology', 'economy', 'health', 'disaster', 'policy', 'security', 'diplomacy', 'science', 'environment', 'other'];
const PRECISIONS = ['site', 'building', 'district', 'city', 'region'];
const SOURCE_TYPES = ['official', 'wire', 'media'];
const SUMMARY_MIN = 40;
const SUMMARY_MAX = 220;

const EMAIL_RE = /@[\w.-]+\.\w+/;
// 網站擁有者的名字（拆開組合，避免這個檔案本身含有它）。
const OWNER_NAME_RE = new RegExp(['y', 'u'].join('') + '[\\s\\-_.]*' + ['s', 'h', 'e', 'n', 'g'].join(''), 'i');

function isValidDate(text) {
  if (typeof text !== 'string' || !DATE_RE.test(text)) return false;
  const date = new Date(text + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$|\.$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return true;
  // WHATWG URL normalizes IPv6 literals before this check.
  if (h.includes(':')) {
    const mapped = h.match(/^::ffff:([0-9a-f]+):([0-9a-f]+)$/);
    if (mapped) {
      const high = parseInt(mapped[1], 16);
      const low = parseInt(mapped[2], 16);
      return isPrivateHost([high >> 8, high & 255, low >> 8, low & 255].join('.'));
    }
    return !/^[23][0-9a-f]{3}:/.test(h);
  }
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (!h.includes('.')) return true; // 單一名稱（例如 intranet）視為內網
  return false;
}

/** 檢查整份文字：不含 localhost／內網網址、個人真名、電子郵件。 */
function checkText(text, add) {
  if (/localhost/i.test(text)) add('（全文）', '含 localhost');
  const urlRe = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
  let m;
  while ((m = urlRe.exec(text))) {
    let host = '';
    try { host = new URL(m[0]).hostname; } catch (e) { host = ''; }
    if (host && isPrivateHost(host)) add('（全文）', '含內網網址 ' + m[0]);
  }
  if (OWNER_NAME_RE.test(text)) add('（全文）', '含個人真名');
  if (EMAIL_RE.test(text)) add('（全文）', '含電子郵件地址');
}


const BANNED_READER_TERMS = ['釘點', '吃一叢'];
const ACCUSATION_RE = /攻擊|襲擊|遇襲|指控|殺害|挾持|綁架|飛彈|砲擊|空襲|轟炸/;
const OTHER_SIDE_MISSING_RE = /截至台北時間[^。；]{0,80}未(?:查到|見)/;
const ATTRIBUTION_RE = /表示|聲稱|指出|證實|呼籲|說/;
const DEVELOPING_RE = /局勢仍在變化|仍在進行|尚無定論|持續更新|事態仍在發展/;
const CUTOFF_RE = /資訊截至台北時間/;

function itemReaderText(item) {
  const sources = Array.isArray(item && item.sources) ? item.sources : [];
  return [
    item && item.title,
    item && item.summary,
    item && item.eventDateNote,
    item && item.place && item.place.name,
    sources.map((src) => src && src.name).filter(Boolean).join('\n'),
  ].map((value) => (value == null ? '' : String(value))).join('\n');
}

function forEachItem(data, fn) {
  if (!data || !Array.isArray(data.items)) return;
  data.items.forEach((item, i) => {
    if (item && typeof item === 'object') fn(item, i);
  });
}

/** (a) 恰好五件，每件有有效座標與允許的定位精度。 */
function checkFiveItemsAndPlace(data, add) {
  const items = data && data.items;
  if (!Array.isArray(items)) return;
  if (items.length !== 5) add('items', '（檢查 a）必須恰好五件，目前 ' + items.length + ' 件');
  items.forEach((item, i) => {
    const f = (name) => 'items[' + i + '].' + name;
    const place = item && item.place;
    if (!place || typeof place !== 'object') {
      add(f('place'), '（檢查 a）缺少地點物件');
      return;
    }
    if (typeof place.lat !== 'number' || !Number.isFinite(place.lat) || place.lat < -90 || place.lat > 90) {
      add(f('place.lat'), '（檢查 a）必須是 -90 到 90 的有效數字：' + JSON.stringify(place.lat));
    }
    if (typeof place.lng !== 'number' || !Number.isFinite(place.lng) || place.lng < -180 || place.lng > 180) {
      add(f('place.lng'), '（檢查 a）必須是 -180 到 180 的有效數字：' + JSON.stringify(place.lng));
    }
    if (!PRECISIONS.includes(place.precision)) {
      add(f('place.precision'), '（檢查 a）必須是允許的定位精度（' + PRECISIONS.join('、') + '）：' + JSON.stringify(place.precision));
    }
  });
}

/** (b) 每件至少兩個來源，且至少一個是官方公告或通訊社，網址皆為 https。 */
function checkSourcesMinimum(data, add) {
  forEachItem(data, (item, i) => {
    const f = (name) => 'items[' + i + '].' + name;
    const sources = item.sources;
    if (!Array.isArray(sources) || sources.length < 2) {
      add(f('sources'), '（檢查 b）每件至少要有兩個來源，目前 ' + (Array.isArray(sources) ? sources.length : 0) + ' 筆');
      return;
    }
    let hasPrimary = false;
    sources.forEach((src, j) => {
      const g = (name) => f('sources[' + j + '].' + name);
      if (!src || typeof src !== 'object') {
        add(f('sources[' + j + ']'), '（檢查 b）不是物件');
        return;
      }
      if (!nonEmpty(src.url) || !/^https:\/\/[^\s]+$/.test(src.url)) {
        add(g('url'), '（檢查 b）必須是 https:// 開頭：' + JSON.stringify(src.url));
      }
      if (src.type === 'official' || src.type === 'wire') hasPrimary = true;
    });
    if (!hasPrimary) add(f('sources'), '（檢查 b）至少要有一筆 official（官方公告）或 wire（通訊社）來源');
  });
}

/** (c) 涉及指控、攻擊責任或傷亡歸因時，必須有另一方說法，或寫明截至台北時間未查到／未見。 */
function checkTwoSidedClaims(data, add) {
  forEachItem(data, (item, i) => {
    const text = itemReaderText(item);
    if (!ACCUSATION_RE.test(text)) return;
    if (OTHER_SIDE_MISSING_RE.test(text)) return;
    const attributions = text.match(new RegExp(ATTRIBUTION_RE.source, 'g')) || [];
    if (attributions.length >= 2) return;
    add('items[' + i + '].summary', '（檢查 c）涉及攻擊、指控或傷亡歸因時，須同時寫另一方回應，或寫「截至台北時間…未查到／未見…」');
  });
}

/** (d) 仍在發展中的事件，或寫了「未查到／未見」時，須有「資訊截至台北時間」或「截至台北時間」。 */
function checkDevelopingCutoff(data, add) {
  forEachItem(data, (item, i) => {
    const text = itemReaderText(item);
    const developing = DEVELOPING_RE.test(text);
    const missing = OTHER_SIDE_MISSING_RE.test(text);
    if (!developing && !missing) return;
    if (CUTOFF_RE.test(text) || /截至台北時間/.test(text)) return;
    add('items[' + i + '].eventDateNote', '（檢查 d）發展中或尚無對方回應的事件，須寫明「資訊截至台北時間」');
  });
}

/** (e) 讀者看得到的文字不用內部黑話或禁止簡稱。 */
function checkReaderWording(data, add) {
  forEachItem(data, (item, i) => {
    const text = itemReaderText(item);
    BANNED_READER_TERMS.forEach((term) => {
      if (text.includes(term)) {
        add('items[' + i + ']', '（檢查 e）讀者看得到的文字含禁止用語「' + term + '」');
      }
    });
  });
}

const SCRIPT_CHECKS = [
  { id: 'five-items-place', label: '恰好五件且座標與定位精度有效', run: checkFiveItemsAndPlace },
  { id: 'sources-minimum', label: '每件至少兩個來源且含官方公告或通訊社，網址為 https', run: checkSourcesMinimum },
  { id: 'two-sided-claims', label: '指控或傷亡歸因須有另一方或截止未查到說明', run: checkTwoSidedClaims },
  { id: 'developing-cutoff', label: '發展中事件須有資訊截至台北時間', run: checkDevelopingCutoff },
  { id: 'reader-wording', label: '讀者文字不用內部黑話或禁止簡稱', run: checkReaderWording },
];

function runScriptChecks(data, add) {
  SCRIPT_CHECKS.forEach((check) => check.run(data, add));
}

/**
 * 驗證一天的資料。label 是錯誤訊息裡的檔案名稱；fileDate 是檔名上的日期（可省略）。
 * 回傳錯誤字串陣列，格式「檔案：欄位：原因」。
 */
function validateDay(data, label, fileDate) {
  const errors = [];
  const add = (field, reason) => errors.push(label + '：' + field + '：' + reason);

  checkText(JSON.stringify(data), add);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    add('（根）', '不是 JSON 物件');
    return errors;
  }

  const date = data.date;
  if (!isValidDate(date)) add('date', '不是有效的 YYYY-MM-DD 日期：' + JSON.stringify(date));
  if (fileDate != null && date !== fileDate) add('date', '和檔名日期 ' + fileDate + ' 不一致');
  if (data.timezone !== 'Asia/Taipei') add('timezone', '必須是 Asia/Taipei');

  const items = data.items;
  if (!Array.isArray(items)) {
    add('items', '不是陣列');
    return errors;
  }
  if (items.length !== 5) add('items', '必須恰好五件，目前 ' + items.length + ' 件');

  const ranks = new Set();
  const ids = new Set();
  const titles = new Set();
  items.forEach((item, i) => {
    const f = (name) => 'items[' + i + '].' + name;
    if (!item || typeof item !== 'object') {
      add('items[' + i + ']', '不是物件');
      return;
    }
    const rank = item.rank;
    if (!Number.isInteger(rank) || rank < 1 || rank > 5) add(f('rank'), '必須是 1 到 5 的整數：' + JSON.stringify(rank));
    else if (ranks.has(rank)) add(f('rank'), '重複的 rank ' + rank);
    else ranks.add(rank);

    if (!nonEmpty(item.id)) add(f('id'), '不可空白');
    else {
      if (item.id !== date + '-' + rank) add(f('id'), '應為 ' + date + '-' + rank + '，目前 ' + item.id);
      if (ids.has(item.id)) add(f('id'), '同一天 id 重複：' + item.id);
      ids.add(item.id);
    }

    if (!CATEGORIES.includes(item.category)) add(f('category'), '不在允許清單（' + CATEGORIES.join(', ') + '）：' + JSON.stringify(item.category));

    if (!nonEmpty(item.title)) add(f('title'), '不可空白');
    else {
      const t = item.title.trim();
      if (titles.has(t)) add(f('title'), '同一天標題重複：' + t);
      titles.add(t);
    }

    if (!nonEmpty(item.summary)) add(f('summary'), '不可空白');
    else {
      const len = Array.from(item.summary.trim()).length;
      if (len < SUMMARY_MIN || len > SUMMARY_MAX) add(f('summary'), '長度須為 ' + SUMMARY_MIN + '～' + SUMMARY_MAX + ' 字，目前 ' + len + ' 字');
    }

    const place = item.place;
    if (!place || typeof place !== 'object') add(f('place'), '缺少地點物件');
    else {
      if (!nonEmpty(place.name)) add(f('place.name'), '不可空白');
      if (typeof place.lat !== 'number' || !Number.isFinite(place.lat) || place.lat < -90 || place.lat > 90) add(f('place.lat'), '必須是 -90 到 90 的數字：' + JSON.stringify(place.lat));
      if (typeof place.lng !== 'number' || !Number.isFinite(place.lng) || place.lng < -180 || place.lng > 180) add(f('place.lng'), '必須是 -180 到 180 的數字：' + JSON.stringify(place.lng));
      if (!PRECISIONS.includes(place.precision)) add(f('place.precision'), '不在允許清單（' + PRECISIONS.join(', ') + '）：' + JSON.stringify(place.precision));
    }

    if (!isValidDate(item.eventDate)) add(f('eventDate'), '不是有效的 YYYY-MM-DD 日期：' + JSON.stringify(item.eventDate));
    else if (isValidDate(date) && item.eventDate > date) add(f('eventDate'), '晚於檔案日期 ' + date);
    if (item.eventDateNote != null && typeof item.eventDateNote !== 'string') add(f('eventDateNote'), '必須是字串');

    const sources = item.sources;
    if (!Array.isArray(sources) || sources.length < 1) {
      add(f('sources'), '至少要有一筆來源');
      return;
    }
    const urls = new Set();
    let hasPrimary = false;
    sources.forEach((src, j) => {
      const g = (name) => f('sources[' + j + '].' + name);
      if (!src || typeof src !== 'object') {
        add(f('sources[' + j + ']'), '不是物件');
        return;
      }
      if (!nonEmpty(src.name)) add(g('name'), '不可空白');
      if (!nonEmpty(src.url) || !/^https:\/\/[^\s]+$/.test(src.url)) add(g('url'), '必須是 https:// 開頭：' + JSON.stringify(src.url));
      else {
        try {
          const url = new URL(src.url);
          if (url.username || url.password) add(g('url'), '網址不可包含帳號或密碼');
          if (isPrivateHost(url.hostname)) add(g('url'), '不可是 localhost 或內網網址');
        } catch {
          add(g('url'), '網址格式錯誤');
        }
        if (urls.has(src.url)) add(g('url'), '同一件內網址重複');
        urls.add(src.url);
      }
      if (!SOURCE_TYPES.includes(src.type)) add(g('type'), '必須是 official、wire 或 media：' + JSON.stringify(src.type));
      if (src.type === 'official' || src.type === 'wire') hasPrimary = true;
    });
    if (!hasPrimary) add(f('sources'), '至少要有一筆 official（官方公告）或 wire（通訊社）來源');
  });
  runScriptChecks(data, add);
  return errors;
}

function listDayFiles() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && DAY_FILE_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function buildIndex(names) {
  const dates = (names || listDayFiles()).map((name) => name.replace(/\.json$/, '')).sort().reverse();
  return { latest: dates[0] || null, dates };
}

function validateIndex(data, label, names) {
  const errors = [];
  const add = (field, reason) => errors.push(label + '：' + field + '：' + reason);
  if (!data || typeof data !== 'object') {
    add('（根）', '不是 JSON 物件');
    return errors;
  }
  if (!Array.isArray(data.dates) || !data.dates.length) {
    add('dates', '必須是非空的日期陣列');
    return errors;
  }
  data.dates.forEach((d, i) => {
    if (!isValidDate(d)) add('dates[' + i + ']', '不是有效日期：' + JSON.stringify(d));
    if (i > 0 && !(data.dates[i - 1] > d)) add('dates[' + i + ']', '必須由新到舊排列且不重複');
  });
  if (data.latest !== data.dates[0]) add('latest', '必須等於 dates[0]（' + data.dates[0] + '）');
  if (names) {
    const expected = buildIndex(names).dates;
    if (JSON.stringify(expected) !== JSON.stringify(data.dates)) {
      add('dates', '和資料夾內的檔案不一致，請執行 node scripts/daily-five.js index（資料夾：' + expected.join(', ') + '）');
    }
  }
  return errors;
}

function rel(file) {
  return path.relative(ROOT, path.resolve(file)).split(path.sep).join('/');
}

function readJson(file, errors) {
  const label = rel(file);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    errors.push(label + '：（檔案）：讀不到檔案');
    return null;
  }
  try {
    return { data: JSON.parse(raw) };
  } catch (e) {
    errors.push(label + '：（檔案）：JSON 格式錯誤 ' + e.message);
    return null;
  }
}

function validateFile(file) {
  const errors = [];
  const base = path.basename(file);
  const parsed = readJson(file, errors);
  if (!parsed) return errors;
  if (base === 'index.json') {
    const names = path.resolve(path.dirname(file)) === DIR ? listDayFiles() : null;
    return errors.concat(validateIndex(parsed.data, rel(file), names));
  }
  if (!DAY_FILE_RE.test(base)) {
    errors.push(rel(file) + '：（檔名）：必須是 YYYY-MM-DD.json');
    return errors;
  }
  const fileDate = base.replace(/\.json$/, '');
  if (!isValidDate(fileDate)) errors.push(rel(file) + '：（檔名）：不是有效日期');
  return errors.concat(validateDay(parsed.data, rel(file), fileDate));
}

/** 驗證整個資料夾；回傳錯誤陣列。 */
function validateAll() {
  const files = listDayFiles().map((name) => path.join(DIR, name));
  let errors = [];
  if (!files.length) errors.push(rel(DIR) + '：（資料夾）：沒有任何 YYYY-MM-DD.json');
  files.forEach((file) => { errors = errors.concat(validateFile(file)); });
  if (!fs.existsSync(INDEX_FILE)) errors.push(rel(INDEX_FILE) + '：（檔案）：不存在，請執行 node scripts/daily-five.js index');
  else errors = errors.concat(validateFile(INDEX_FILE));
  return errors;
}

function template(date) {
  const items = [1, 2, 3, 4, 5].map((rank) => ({
    rank,
    id: date + '-' + rank,
    category: '',
    title: '',
    summary: '',
    place: { name: '', lat: null, lng: null, precision: '' },
    eventDate: '',
    eventDateNote: '',
    sources: [
      { name: '', url: '', type: '' },
      { name: '', url: '', type: '' },
    ],
  }));
  return { date, timezone: 'Asia/Taipei', items };
}

function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'validate') {
    const errors = args.length ? args.reduce((acc, f) => acc.concat(validateFile(f)), []) : validateAll();
    if (errors.length) {
      errors.forEach((e) => console.error(e));
      console.error('daily-five validate：' + errors.length + ' 個錯誤');
      return 1;
    }
    const count = args.length ? args.length : listDayFiles().length;
    console.log('daily-five validate ok：' + count + (args.length ? ' 個檔案' : ' 天，index.json 一致'));
    return 0;
  }
  if (cmd === 'index') {
    const index = buildIndex();
    if (!index.dates.length) {
      console.error(rel(DIR) + '：（資料夾）：沒有任何 YYYY-MM-DD.json');
      return 1;
    }
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n');
    console.log('已寫入 ' + rel(INDEX_FILE) + '：latest ' + index.latest + '，共 ' + index.dates.length + ' 天');
    return 0;
  }
  if (cmd === 'new') {
    const date = args[0];
    if (!isValidDate(date)) {
      console.error('用法：node scripts/daily-five.js new YYYY-MM-DD（日期格式錯誤：' + JSON.stringify(date) + '）');
      return 1;
    }
    const file = path.join(DIR, date + '.json');
    if (fs.existsSync(file)) {
      console.error(rel(file) + '：（檔案）：已存在，不覆寫');
      return 1;
    }
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(template(date), null, 2) + '\n', { flag: 'wx' });
    console.log('已產生範本 ' + rel(file) + '。填完後先執行 node scripts/daily-five.js validate ' + rel(file) + '，再重建日期清單。');
    return 0;
  }
  console.error('用法：node scripts/daily-five.js validate [檔案...] | index | new YYYY-MM-DD');
  return 2;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  DIR,
  CATEGORIES,
  PRECISIONS,
  SOURCE_TYPES,
  isValidDate,
  isPrivateHost,
  validateDay,
  validateIndex,
  validateFile,
  validateAll,
  buildIndex,
  listDayFiles,
  template,
  SCRIPT_CHECKS,
  runScriptChecks,
  BANNED_READER_TERMS,
};
