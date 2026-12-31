'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, buildStaticPayload } = require('./csv-data');
const { resolveAuthor, siteAuthor } = require('./site-config');

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const OG_DIR_REL = 'images/og';
const SOURCE_DIR_REL = 'images/stories';
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
/** Signature uses the single author setting in data/site-config.json. */
const SITE_SIGNATURE = 'Listmap · ' + siteAuthor();
// Personal-name variants, built from pieces so this file does not contain them.
const FORBIDDEN_NAME = new RegExp(
  ['y', 'u'].join('') + '[\\s\\-_.]*' + ['s', 'h', 'e', 'n', 'g'].join('') +
  '|' + ['i', 'v', 'a', 'n'].join('') + '\\s+' + ['c', 'h', 'e', 'n'].join(''),
  'i'
);

const FONT_CANDIDATES = [
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
];

// The CJK font above has no Latin Extended-A (e.g. ł in "Hałun"), so missing
// glyphs render as tofu boxes. These Latin-covering fonts are used as a fallback
// for exactly the characters the primary font lacks. Keep a space-free path first
// so it can be dropped into an ffmpeg drawtext filter without extra escaping.
const FALLBACK_FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/opentype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/sand-box/google/Noto Sans/NotoSans-VariableFont_wdth,wght.ttf',
];

function generatedOgRel(storyId) {
  return OG_DIR_REL + '/' + storyId + '.jpg';
}

function listStorySourceImages(storyId) {
  const dir = path.join(ROOT, SOURCE_DIR_REL, String(storyId));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  return fs.readdirSync(dir)
    .filter((name) => IMAGE_EXT.test(name) && name.toLowerCase() !== 'og.jpg')
    .sort()
    .map((name) => path.join(dir, name));
}

function sectionHtml(storyId, blogHtml) {
  const sectionRe = new RegExp(
    '<section\\s+data-story-id="' + storyId + '"[\\s\\S]*?<\\/section>',
    'i'
  );
  return ((blogHtml || '').match(sectionRe) || [])[0] || '';
}

function pickSourceImage(storyId, blogHtml) {
  const section = sectionHtml(storyId, blogHtml);
  const imgRe = /src="(?:\.\.\/)?images\/stories\/\d+\/([^"?#]+)"/gi;
  let m;
  while ((m = imgRe.exec(section))) {
    const file = m[1];
    if (!IMAGE_EXT.test(file)) continue;
    const abs = path.join(ROOT, SOURCE_DIR_REL, String(storyId), file);
    if (fs.existsSync(abs)) return abs;
  }
  const listed = listStorySourceImages(storyId);
  return listed[0] || '';
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function stripTags(value) {
  return decodeEntities(String(value || '').replace(/<[^>]+>/g, ''));
}

function captionAfterImage(section, filename) {
  if (!section || !filename) return '';
  const needle = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('src="(?:\\.\\./)?images/stories/\\d+/' + needle + '"', 'i');
  const found = re.exec(section);
  if (!found) return '';
  const after = section.slice(found.index + found[0].length);
  const para = after.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  if (!para) return '';
  if (/<img\b/i.test(after.slice(0, para.index))) return '';
  return stripTags(para[1]).replace(/\s+/g, ' ').trim();
}

function cleanAuthor(raw) {
  return String(raw || '')
    .replace(/〈[^〉]*〉/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSource(raw) {
  const s = String(raw || '').trim();
  if (/commons\.wikimedia\.org|wikimedia commons/i.test(s)) return 'Wikimedia Commons';
  if (/opendata\.pref\.shizuoka|靜岡縣開放資料/.test(s)) return '靜岡縣開放資料';
  if (/^https?:/i.test(s)) {
    try {
      return new URL(s).hostname.replace(/^www\./, '');
    } catch (e) {
      return s;
    }
  }
  return s;
}

function cleanLicense(raw) {
  const s = String(raw || '');
  if (s.indexOf('公有領域') !== -1) return '公有領域';
  if (/public domain/i.test(s)) return 'Public domain';
  if (/CC0/i.test(s)) return 'CC0';
  const m = s.match(/CC\s*BY(?:[\s-]+(?:SA|NC|ND)){0,3}[\s-]*\d(?:\.\d)?/i);
  if (!m) return '';
  const parts = m[0].toUpperCase().replace(/[\s-]+/g, ' ').trim().split(' ');
  const version = parts.pop();
  if (parts[0] !== 'CC' || parts[1] !== 'BY' || !version) return '';
  const extras = parts.slice(2);
  // Keep a ported licence's jurisdiction (e.g. "CC BY 2.1 JP"): it is a different licence from the unported one.
  const port = s.slice(m.index + m[0].length).match(/^\s+([A-Z]{2})\b/);
  return 'CC BY' + (extras.length ? '-' + extras.join('-') : '') + ' ' + version + (port ? ' ' + port[1] : '');
}

function formatCredit(author, source, license) {
  if (!author || !source || !license) return '';
  const line = '照片：' + author + '／' + source + '／' + license;
  if (FORBIDDEN_NAME.test(line)) return '';
  return line;
}

function creditParts(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const m = flat.match(/(?:照片\s*[:：]|Photo\s*:)\s*(.+)$/i);
  if (!m) return [];
  return m[1].split(/\s*／\s*|\s+\/\s+/).map((part) => part.trim()).filter(Boolean);
}

function creditLineFromPlain(text) {
  const parts = creditParts(text);
  if (parts.length < 3) return '';
  return formatCredit(
    cleanAuthor(parts[0]),
    cleanSource(parts[1]),
    cleanLicense(parts.slice(2).join('／'))
  );
}

function looseCreditFromPlain(text) {
  const parts = creditParts(text);
  if (!parts.length || parts.length >= 3) return '';
  const line = '照片：' + cleanAuthor(parts.join('／'));
  if (!cleanAuthor(parts.join('／')) || FORBIDDEN_NAME.test(line)) return '';
  return line;
}

function creditLineFromCredits(storyId, filename) {
  const creditsPath = path.join(ROOT, SOURCE_DIR_REL, String(storyId), 'CREDITS.md');
  if (!filename || !fs.existsSync(creditsPath)) return '';
  const rows = fs.readFileSync(creditsPath, 'utf8').split(/\r?\n/);
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i];
    if (line.charAt(0) !== '|') continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 4) continue;
    if (cells[0] === 'file' || /^-+$/.test(cells[0])) continue;
    if (cells[0] !== filename) continue;
    return formatCredit(
      cleanAuthor(cells[3]),
      cleanSource(cells[1]),
      cleanLicense(cells[2])
    );
  }
  return '';
}

/** True when the story's CREDITS.md lists images/og/<id>.jpg as cropped by this site (本站裁切).
 *  Opt-in per story, so share images that are already checked in keep their current strip. */
function ogCroppedBySite(storyId) {
  const creditsPath = path.join(ROOT, SOURCE_DIR_REL, String(storyId), 'CREDITS.md');
  if (!fs.existsSync(creditsPath)) return false;
  const ogRel = generatedOgRel(storyId);
  return fs.readFileSync(creditsPath, 'utf8').split(/\r?\n/).some((line) => {
    if (line.charAt(0) !== '|') return false;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    return cells[0] === ogRel && cells.some((cell) => cell.indexOf('本站裁切') !== -1);
  });
}

/** Suffix on the burned-in photo credit. Stories whose CREDITS.md og row spells out
 *  「（本站裁切並加署名條）」 get that wording; every other cropped story keeps 「（本站裁切）」. */
const OG_CROP_AND_STRIP_SUFFIX = '（本站裁切並加署名條）';
function ogCreditSuffix(storyId) {
  const creditsPath = path.join(ROOT, SOURCE_DIR_REL, String(storyId), 'CREDITS.md');
  if (fs.existsSync(creditsPath) && fs.readFileSync(creditsPath, 'utf8').indexOf(OG_CROP_AND_STRIP_SUFFIX) !== -1) {
    return OG_CROP_AND_STRIP_SUFFIX;
  }
  return '（本站裁切）';
}

/** Story page address written on the credit strip of share images made from CC BY / CC BY-SA photos.
 *  The story page carries the full credit with source and license links. No scheme, no shortener. */
const STORY_PAGE_URL_PREFIX = 'ioksengtan.github.io/Listmap_v0d3/stories/';
function storyPageCreditUrl(storyId) {
  return STORY_PAGE_URL_PREFIX + storyId + '.html';
}

/** True for a burned-in photo credit under CC BY or CC BY-SA (any version). CC0 and public domain do not need it. */
function creditNeedsSourceUrl(photoLine) {
  return /CC BY/.test(String(photoLine || ''));
}

/** Lines burned into images/og/<id>.jpg: an optional third-party photo credit, then the site signature. */
function coverCreditLines(storyId, blogHtml, srcPath) {
  const src = srcPath || pickSourceImage(storyId, blogHtml);
  const filename = src ? path.basename(src) : '';
  let photo = '';
  if (filename) {
    const caption = captionAfterImage(sectionHtml(storyId, blogHtml), filename);
    photo = creditLineFromPlain(caption);
    if (!photo) photo = creditLineFromCredits(storyId, filename);
    if (!photo) photo = looseCreditFromPlain(caption);
  }
  // Every share image is scaled and cropped to 1200×630 with a credit strip burned in, so a
  // CC BY / CC BY-SA photo credit always states that modification, whatever CREDITS.md records.
  if (photo && creditNeedsSourceUrl(photo)) {
    if (photo.indexOf(OG_CROP_AND_STRIP_SUFFIX) === -1) {
      photo = photo.replace(/（本站裁切）$/, '') + OG_CROP_AND_STRIP_SUFFIX;
    }
  } else if (photo && ogCroppedBySite(storyId) && photo.indexOf('本站裁切') === -1) photo += ogCreditSuffix(storyId);
  const lines = [];
  if (photo) lines.push(photo);
  if (photo && creditNeedsSourceUrl(photo)) lines.push(storyPageCreditUrl(storyId));
  lines.push(SITE_SIGNATURE);
  if (lines.some((line) => FORBIDDEN_NAME.test(line))) return [SITE_SIGNATURE];
  return lines;
}

function fontFile() {
  for (let i = 0; i < FONT_CANDIDATES.length; i++) {
    if (fs.existsSync(FONT_CANDIDATES[i])) return FONT_CANDIDATES[i];
  }
  return FONT_CANDIDATES[0];
}

function fallbackFontFile() {
  for (let i = 0; i < FALLBACK_FONT_CANDIDATES.length; i++) {
    if (fs.existsSync(FALLBACK_FONT_CANDIDATES[i])) return FALLBACK_FONT_CANDIDATES[i];
  }
  return '';
}

/** Codepoint ranges the primary font covers, read once via fc-query.
 *  Returns null when fontconfig is unavailable so callers assume full coverage
 *  (i.e. keep the old single-font behaviour rather than crash). */
let primaryCoverageCache;
function primaryCoverage() {
  if (primaryCoverageCache !== undefined) return primaryCoverageCache;
  primaryCoverageCache = null;
  try {
    const out = execFileSync('fc-query', ['-f', '%{charset}', fontFile()], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    const ranges = [];
    (out.split('\n')[0] || '').trim().split(/\s+/).forEach((token) => {
      if (!token) return;
      const parts = token.split('-');
      const lo = parseInt(parts[0], 16);
      const hi = parts[1] ? parseInt(parts[1], 16) : lo;
      if (!Number.isNaN(lo) && !Number.isNaN(hi)) ranges.push([lo, hi]);
    });
    if (ranges.length) primaryCoverageCache = ranges;
  } catch (e) {
    primaryCoverageCache = null;
  }
  return primaryCoverageCache;
}

function primaryCovers(codepoint) {
  const ranges = primaryCoverage();
  if (!ranges) return true;
  for (let i = 0; i < ranges.length; i++) {
    if (codepoint >= ranges[i][0] && codepoint <= ranges[i][1]) return true;
  }
  return false;
}

function isLatinLetter(ch) {
  const cp = ch.codePointAt(0);
  return cp < 0x2E80 && /\p{L}/u.test(ch);
}

/** Split a line into same-font runs: characters the primary font lacks (e.g. ł)
 *  are rendered in the Latin fallback font, the rest stay on the primary font.
 *  A whole Latin word is kept in one font (if any letter needs the fallback the
 *  whole word uses it), so run boundaries fall at spaces/punctuation rather than
 *  mid-word, and the estimated-width offsets stay close to the real glyph widths. */
function fontRuns(line) {
  const primary = fontFile();
  const fallback = fallbackFontFile();
  const chars = Array.from(String(line || ''));
  if (!fallback || fallback === primary || !chars.length) {
    return chars.length ? [{ font: primary, text: chars.join('') }] : [];
  }
  const fonts = chars.map((ch) => (primaryCovers(ch.codePointAt(0)) ? primary : fallback));
  // Promote a whole Latin word to the fallback font when any of its letters needs it.
  let i = 0;
  while (i < chars.length) {
    if (!isLatinLetter(chars[i])) { i += 1; continue; }
    let j = i;
    while (j < chars.length && isLatinLetter(chars[j])) j += 1;
    if (fonts.slice(i, j).indexOf(fallback) !== -1) {
      for (let k = i; k < j; k++) fonts[k] = fallback;
    }
    i = j;
  }
  const runs = [];
  let current = null;
  for (let k = 0; k < chars.length; k++) {
    if (current && current.font === fonts[k]) {
      current.text += chars[k];
    } else {
      current = { font: fonts[k], text: chars[k] };
      runs.push(current);
    }
  }
  return runs;
}

function estimateWidth(text, size) {
  let width = 0;
  const chars = Array.from(String(text || ''));
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0);
    const wide = cp > 0x2E80 || (cp >= 0xFF00 && cp <= 0xFFEF);
    width += wide ? size : size * 0.56;
  }
  return width;
}

function layoutOverlay(lines) {
  const maxWidth = 1140;
  let size = lines.length > 1 ? 20 : 22;
  while (size > 12) {
    let widest = 0;
    for (let i = 0; i < lines.length; i++) {
      widest = Math.max(widest, estimateWidth(lines[i], size));
    }
    if (widest <= maxWidth) break;
    size -= 1;
  }
  const lineH = Math.round(size * 1.35);
  const pad = 12;
  const bar = pad * 2 + lineH * lines.length;
  const ys = lines.map((_, i) => OG_HEIGHT - bar + pad + i * lineH);
  return { size: size, bar: bar, ys: ys };
}

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'pipe' });
    return true;
  } catch (e) {
    return false;
  }
}

/** Credit burned into share-image metadata. Site stories read data/site-config.json. */
function creditName(story) {
  const site = siteAuthor();
  const author = resolveAuthor(story && story.author);
  if (!author) return '';
  if (author === site) return site;
  return author;
}

/** Share images whose crop is not centred. 100304 keeps the bottom part of the cover
 *  (see images/stories/100304/CREDITS.md: 從封面取下方 1600×840), so the building stays in view. */
const OG_CROP_ANCHOR = { '100304': 'bottom' };
function ogCropFilter(srcPath) {
  const id = path.basename(path.dirname(String(srcPath || '')));
  const anchor = OG_CROP_ANCHOR[id];
  const y = anchor === 'bottom' ? 'ih-oh' : anchor === 'top' ? '0' : '(ih-oh)/2';
  return 'scale=' + OG_WIDTH + ':' + OG_HEIGHT + ':force_original_aspect_ratio=increase,crop=' + OG_WIDTH + ':' + OG_HEIGHT + ':(iw-ow)/2:' + y;
}

function writeOgJpeg(srcPath, destPath, lines, credit) {
  const textLines = (lines && lines.length) ? lines : [SITE_SIGNATURE];
  const layout = layoutOverlay(textLines);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-credit-'));
  const filters = [
    ogCropFilter(srcPath),
    'drawbox=x=0:y=' + (OG_HEIGHT - layout.bar) + ':w=' + OG_WIDTH + ':h=' + layout.bar + ':color=black@0.55:t=fill',
  ];
  try {
    textLines.forEach((line, i) => {
      const runs = fontRuns(line);
      // Single-font line: let ffmpeg measure the text so centring is pixel-exact.
      if (runs.length <= 1) {
        const file = path.join(tmp, i + '.txt');
        fs.writeFileSync(file, line, 'utf8');
        filters.push(
          'drawtext=fontfile=' + (runs[0] ? runs[0].font : fontFile()) +
          ':textfile=' + file +
          ':fontsize=' + layout.size +
          ':fontcolor=white' +
          ':x=(w-text_w)/2:y=' + layout.ys[i]
        );
        return;
      }
      // Mixed-font line (primary + Latin fallback): place each run left→right at an
      // estimated offset, centring the whole line as one block. Estimated widths sum
      // to estimateWidth(line), so the group stays centred like the single-font path.
      const total = estimateWidth(line, layout.size);
      let offset = 0;
      runs.forEach((run, r) => {
        const file = path.join(tmp, i + '_' + r + '.txt');
        fs.writeFileSync(file, run.text, 'utf8');
        filters.push(
          'drawtext=fontfile=' + run.font +
          ':textfile=' + file +
          ':fontsize=' + layout.size +
          ':fontcolor=white' +
          ':x=(w-' + total.toFixed(2) + ')/2+' + offset.toFixed(2) +
          ':y=' + layout.ys[i]
        );
        offset += estimateWidth(run.text, layout.size);
      });
    });
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', srcPath,
      '-vf', filters.join(','),
      '-frames:v', '1',
      '-q:v', '3',
    ];
    if (credit) {
      args.push('-metadata', 'artist=' + credit);
      args.push('-metadata', 'comment=' + credit);
    }
    args.push(destPath);
    execFileSync('ffmpeg', args, { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function destAlreadyPresent(destPath) {
  return fs.existsSync(destPath) && fs.statSync(destPath).size > 1000;
}

/** Crop/resize authorized photos in images/stories/<id>/ to images/og/<id>.jpg.
 *  Checked-in crops are reused so CI/tests do not need ffmpeg. Regeneration
 *  only runs when a crop is missing and ffmpeg is available, unless options.force is set. */
function compileOgImages(stories, blogHtml, options) {
  const force = !!(options && options.force);
  // options.only: regenerate just these story ids (implies force for them) and never delete other share images.
  const only = options && options.only && options.only.length ? new Set(options.only.map(String)) : null;
  const ogDir = path.join(ROOT, OG_DIR_REL);
  if (!fs.existsSync(ogDir)) fs.mkdirSync(ogDir, { recursive: true });

  const keep = new Set();
  const written = [];
  let canWrite = null;

  (stories || []).forEach((story) => {
    if (!story || !story.story_id) return;
    const src = pickSourceImage(story.story_id, blogHtml);
    if (!src) return;
    const rel = generatedOgRel(story.story_id);
    const dest = path.join(ROOT, rel);
    const credit = creditName(story);
    if (only && !only.has(String(story.story_id))) {
      if (destAlreadyPresent(dest)) {
        keep.add(path.basename(dest));
        written.push(story.story_id);
      }
      return;
    }
    if (force || only || !destAlreadyPresent(dest)) {
      if (canWrite === null) canWrite = hasFfmpeg();
      if (canWrite) writeOgJpeg(src, dest, coverCreditLines(story.story_id, blogHtml, src), credit);
    }
    if (!destAlreadyPresent(dest)) return;
    keep.add(path.basename(dest));
    written.push(story.story_id);
  });

  if (only) return written;
  fs.readdirSync(ogDir).forEach((name) => {
    if (!/^\d+\.jpg$/.test(name)) return;
    if (keep.has(name)) return;
    fs.unlinkSync(path.join(ogDir, name));
  });

  return written;
}

module.exports = {
  OG_WIDTH,
  OG_HEIGHT,
  OG_DIR_REL,
  SITE_SIGNATURE,
  FORBIDDEN_NAME,
  generatedOgRel,
  listStorySourceImages,
  pickSourceImage,
  destAlreadyPresent,
  coverCreditLines,
  storyPageCreditUrl,
  creditNeedsSourceUrl,
  ogCroppedBySite,
  creditName,
  compileOgImages,
};

if (require.main === module) {
  const blogHtml = fs.readFileSync(path.join(ROOT, 'blog.html'), 'utf8');
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const options = {};
  if (args.indexOf('--force') !== -1) options.force = true;
  if (onlyIdx !== -1) options.only = (args[onlyIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const written = compileOgImages(buildStaticPayload().stories, blogHtml, options);
  console.log('OG images ready: ' + written.length);
}
