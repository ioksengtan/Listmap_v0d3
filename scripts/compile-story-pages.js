'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT } = require('./csv-data');
const { resolveAuthor } = require('./site-config');
const { generatedOgRel, compileOgImages } = require('./compile-og-images');
const {
  timelineStoryIds,
  loadTimeline,
  validateTimeline,
  stepYearsInSection,
  stepLandmarksInSection,
} = require('./story-timeline-data');

/** GitHub project Pages origin. Do not invent a custom domain. */
const PAGES_ORIGIN = 'https://ioksengtan.github.io/Listmap_v0d3';
const DEFAULT_OG_IMAGE = 'img/og-default.png';
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

/**
 * storybook.html deep-links a few stories to their city illustration; those
 * stories get a reciprocal "看城市繪本" link injected into the generated page.
 * Source of truth is data/storybook-cities.json (related_story_id), so adding a
 * city there is enough — no per-story edit here.
 */
function loadStorybookBacklinks() {
  try {
    const raw = fs.readFileSync(path.join(ROOT, 'data', 'storybook-cities.json'), 'utf8');
    const data = JSON.parse(raw);
    const map = {};
    (data.cities || []).forEach((c) => {
      if (c && c.related_story_id) {
        map[String(c.related_story_id)] = { slug: String(c.slug), name: String(c.name_zh) };
      }
    });
    return map;
  } catch (e) {
    return {};
  }
}

const STORYBOOK_BACKLINKS = loadStorybookBacklinks();

function storybookBacklinkHtml(storyId) {
  const info = STORYBOOK_BACKLINKS[String(storyId)];
  if (!info) return '';
  return '<div class="story-storybook-backlink" style="margin:12px auto;max-width:80%;text-align:center;">' +
    '<a href="storybook.html#' + escapeAttr(info.slug) + '" ' +
    'style="display:inline-block;padding:6px 14px;border-radius:999px;background:#f3e4c6;color:#7a5a22;text-decoration:none;font-size:.9rem;">' +
    '看看「' + escapeAttr(info.name) + '」的城市繪本插畫 →</a></div>';
}

function escapeAttr(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .replace(/([〈「『（《])\s+/g, '$1')
    .replace(/\s+([〉」』）》])/g, '$1')
    .trim();
}

function storyPageRel(storyId) {
  return 'stories/' + storyId + '.html';
}

function absolutePagesUrl(relPath) {
  const rel = String(relPath || '').replace(/^\//, '');
  return PAGES_ORIGIN + '/' + rel;
}

function extractCardDesc(blogHtml, storyId) {
  const re = new RegExp(
    'data-i18n-story="' + storyId + '"\\s+data-i18n-story-field="cardDesc">([^<]*)<',
    'i'
  );
  const m = blogHtml.match(re);
  return m ? m[1].trim() : '';
}

/** Optional per-story share-image alt from data-og-image-alt in the story section. */
function extractOgImageAlt(blogHtml, storyId) {
  const section = extractSection(blogHtml, storyId);
  if (!section) return '';
  const m = section.match(/data-og-image-alt="([^"]*)"/i);
  return m ? m[1].trim() : '';
}

function extractSection(blogHtml, storyId) {
  const html = String(blogHtml || '');
  const openRe = new RegExp(
    '<section\\b[^>]*\\bdata-story-id="' + storyId + '"[^>]*>',
    'i'
  );
  const open = html.match(openRe);
  if (!open) return '';
  const start = open.index;
  const end = findMatchingSectionEnd(html, start + open[0].length);
  return end === -1 ? '' : html.slice(start, end);
}

/** Find the </section> that closes the tag that ended at openEnd, counting nested <section>. */
function findMatchingSectionEnd(html, openEnd) {
  const scanner = /<\/section>|<section\b/gi;
  scanner.lastIndex = openEnd;
  let depth = 1;
  let sm;
  while ((sm = scanner.exec(html))) {
    if (sm[0].charAt(1) === '/') {
      depth -= 1;
      if (depth === 0) return sm.index + sm[0].length;
    } else {
      depth += 1;
    }
  }
  return -1;
}

/**
 * Permalink pages keep shared chrome + map + only this story's section.
 * Other <section data-story-id> blocks (and their images) are dropped.
 */
function stripOtherStorySections(html, keepId) {
  const keep = String(keepId);
  const openRe = /<section\b[^>]*\bdata-story-id="(\d+)"[^>]*>/gi;
  let out = '';
  let last = 0;
  let m;
  while ((m = openRe.exec(html))) {
    const start = m.index;
    const end = findMatchingSectionEnd(html, start + m[0].length);
    if (end === -1) break;
    out += html.slice(last, start);
    if (m[1] === keep) out += html.slice(start, end);
    last = end;
    openRe.lastIndex = end;
  }
  out += html.slice(last);
  return out;
}

function stripStoryIdCommentsExcept(html, keepId) {
  return String(html || '').replace(/<!--\s*story_id=(\d+)[\s\S]*?-->\s*/g, function (full, id) {
    return String(id) === String(keepId) ? full : '';
  });
}

function addImgLazyLoading(html) {
  return String(html || '').replace(/<img\b([^>]*?)(\s*\/?)>/gi, function (full, attrs, slash) {
    if (/\bloading\s*=/i.test(attrs)) return full;
    return '<img' + attrs + ' loading="lazy"' + (slash ? slash : '') + '>';
  });
}

function useVueMinBuild(html) {
  return String(html || '').replace(
    /cdn\.jsdelivr\.net\/npm\/vue@2\/dist\/vue\.js/g,
    'cdn.jsdelivr.net/npm/vue@2/dist/vue.min.js'
  );
}

/**
 * blog.html loads js/story-timeline-hub.js between these markers (it sends hub clicks on a
 * timeline story to the story page). Story pages never keep that block: pages without timeline
 * data drop it (so they stay byte-for-byte what they were), and pages with timeline data get the
 * timeline-mode assets in its place. See SPEC.md, "Timeline field (時間軸欄位)".
 */
const TIMELINE_HUB_BLOCK = /[ \t]*<!-- story-timeline:hub-start[\s\S]*?<!-- story-timeline:hub-end -->\r?\n?/;
const TIMELINE_ASSETS = [
  '\t\t<link rel="stylesheet" href="css/story-timeline.css">',
  '\t\t<script src="js/story-timeline-core.js"></script>',
  '\t\t<script src="js/story-timeline.js"></script>',
].join('\n') + '\n';

function applyTimelineAssets(html, hasTimeline) {
  return String(html || '').replace(TIMELINE_HUB_BLOCK, hasTimeline ? TIMELINE_ASSETS : '');
}

/** Only story 100399 loads the fan-made MRT overlay; other pages stay unchanged. */
function applyHsinchuMrtAssets(html, storyId) {
  if (String(storyId) !== '100399') return String(html || '');
  let out = String(html || '');
  if (!out.includes('css/hsinchu-mrt.css')) {
    out = out.replace(
      '<link rel="stylesheet" href="css/blog.css">',
      '<link rel="stylesheet" href="css/blog.css">\n\t  <link rel="stylesheet" href="css/hsinchu-mrt.css">'
    );
  }
  if (!out.includes('js/hsinchu-mrt-overlay.js')) {
    out = out.replace(
      '<script src="js/blog.js"></script>',
      '<script src="js/blog.js"></script>\n\t\t<script src="js/hsinchu-mrt-overlay.js"></script>'
    );
  }
  return out;
}

/**
 * Load and check data/timelines/<id>.json for every story that has one, against the story's
 * landmarks and the data-step-year order of its blog.html section. Throws on any problem so a
 * broken timeline never reaches a page. Returns { storyId: timeline }.
 */
function loadStoryTimelines(stories, landmarks, blogHtml) {
  const byId = {};
  const errors = [];
  const storyIds = new Set((stories || []).map((s) => String(s.story_id)));
  timelineStoryIds().forEach((id) => {
    if (!storyIds.has(id)) {
      errors.push('data/timelines/' + id + '.json: no story ' + id + ' in data/stories.csv');
      return;
    }
    const tl = loadTimeline(id);
    const section = extractSection(blogHtml, id);
    errors.push(...validateTimeline(tl, {
      storyId: id,
      landmarkIds: (landmarks || []).filter((lm) => String(lm.story_id) === id).map((lm) => lm.landmark_id),
      stepYears: stepYearsInSection(section),
      stepLandmarks: stepLandmarksInSection(section),
    }));
    byId[id] = tl;
  });
  // A section that uses data-step-year needs timeline data, or its years would mean nothing.
  (stories || []).forEach((s) => {
    const id = String(s.story_id);
    if (byId[id]) return;
    if (stepYearsInSection(extractSection(blogHtml, id)).length) {
      errors.push('blog.html story ' + id + ' has data-step-year sections but no data/timelines/' + id + '.json');
    }
  });
  if (errors.length) throw new Error('Timeline data problems:\n  ' + errors.join('\n  '));
  return byId;
}

function storyJsonRel(storyId) {
  return 'data/stories/' + storyId + '.json';
}

function buildStoryPayload(story, landmarks, routes, timeline) {
  const sid = String(story.story_id);
  const payload = {
    stories: [story],
    landmarks: (landmarks || []).filter((lm) => String(lm.story_id) === sid),
    collections: [],
    routes: (routes || []).filter((r) => String(r.story_id) === sid),
  };
  // Only stories with data/timelines/<id>.json get the key; every other payload is unchanged.
  // Callers that do not pass the timeline (e.g. freshness checks) get the one on disk.
  const tl = timeline === undefined ? loadTimeline(sid) : timeline;
  if (tl) payload.timeline = tl;
  return payload;
}

const DESCRIPTION_MAX = 120;

/** Photo captions and image rows are not a story summary (they carry credits like 照片：…／CC BY-SA). */
function isCaptionOrImageParagraph(attrs, inner) {
  if (/font-size\s*:/i.test(attrs || '')) return true;
  if (/<img\b/i.test(inner || '')) return true;
  return /(照片|Photo)\s*[:：]/i.test(stripTags(inner));
}

/** First body paragraph of the story that is not a photo caption. */
function firstSummaryParagraph(section) {
  const re = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(section))) {
    if (isCaptionOrImageParagraph(m[1], m[2])) continue;
    const text = stripTags(m[2]);
    if (text) return text;
  }
  return '';
}

/** Trim a Chinese summary for search results: prefer ending on a full sentence. */
function trimDescription(text) {
  const clean = String(text || '').trim();
  if (clean.length <= DESCRIPTION_MAX) return clean;
  const head = clean.slice(0, DESCRIPTION_MAX - 1);
  const stop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'));
  if (stop >= 40) return head.slice(0, stop + 1);
  return head + '…';
}

function descriptionForStory(blogHtml, story) {
  const fromCard = extractCardDesc(blogHtml, story.story_id);
  if (fromCard) return fromCard;
  const section = extractSection(blogHtml, story.story_id);
  const text = firstSummaryParagraph(section) || stripTags(section);
  return trimDescription(text);
}

function ogImageRel(story) {
  const generated = generatedOgRel(story.story_id);
  if (fs.existsSync(path.join(ROOT, generated))) return generated;
  const thumb = String(story.thumbnail || '').trim();
  if (thumb) {
    if (/^https?:\/\//i.test(thumb)) return thumb;
    return thumb.replace(/^\//, '');
  }
  return DEFAULT_OG_IMAGE;
}

function resolveImageUrl(imageRel) {
  return /^https?:\/\//i.test(imageRel) ? imageRel : absolutePagesUrl(imageRel);
}

/** Every public CSV story that has a blog.html section — low lane and 100000+ lane. */
function shareableStories(stories, blogHtml) {
  return (stories || []).filter((s) => {
    if (!s || !s.story_id) return false;
    if (s.visibility !== 'public') return false;
    return blogHtml.indexOf('data-story-id="' + s.story_id + '"') !== -1;
  });
}

function ogBlock(story, description, imageRel, blogHtml) {
  const title = story.title || ('S' + story.story_id);
  const authorName = resolveAuthor(story.author);
  const customAlt = blogHtml ? extractOgImageAlt(blogHtml, story.story_id) : '';
  const imageAlt = customAlt || (authorName ? (title + ' · ' + authorName) : (title + ' · Listmap'));
  const pageUrl = absolutePagesUrl(storyPageRel(story.story_id));
  const imageUrl = resolveImageUrl(imageRel);
  const isDefault = imageRel === DEFAULT_OG_IMAGE;
  const isGeneratedOg = /^images\/og\/\d+\.jpg$/.test(imageRel);
  const lines = [
    '      <!-- Generated share meta: do not edit by hand; npm run compile-data -->',
    '      <base href="../">',
    '      <meta name="description" content="' + escapeAttr(description) + '">',
    '      <link rel="canonical" href="' + escapeAttr(pageUrl) + '">',
    '      <meta property="og:type" content="article">',
    '      <meta property="og:site_name" content="Listmap">',
    '      <meta property="og:locale" content="zh_TW">',
    '      <meta property="og:title" content="' + escapeAttr(title) + '">',
    '      <meta property="og:description" content="' + escapeAttr(description) + '">',
    '      <meta property="og:url" content="' + escapeAttr(pageUrl) + '">',
    '      <meta property="og:image" content="' + escapeAttr(imageUrl) + '">',
    '      <meta property="og:image:alt" content="' + escapeAttr(imageAlt) + '">',
  ];
  if (isDefault || isGeneratedOg) {
    lines.push('      <meta property="og:image:width" content="' + OG_WIDTH + '">');
    lines.push('      <meta property="og:image:height" content="' + OG_HEIGHT + '">');
    lines.push('      <meta property="og:image:type" content="' + (isGeneratedOg ? 'image/jpeg' : 'image/png') + '">');
  }
  lines.push('      <meta name="twitter:card" content="summary_large_image">');
  lines.push('      <meta name="twitter:title" content="' + escapeAttr(title) + '">');
  lines.push('      <meta name="twitter:description" content="' + escapeAttr(description) + '">');
  lines.push('      <meta name="twitter:image" content="' + escapeAttr(imageUrl) + '">');
  return lines.join('\n');
}

/** JSON-LD (schema.org) so AI crawlers and rich results can parse the article + its geography. */
function jsonLdScript(story, description, imageUrl, storyLandmarks) {
  const pageUrl = absolutePagesUrl(storyPageRel(story.story_id));
  const title = story.title || ('S' + story.story_id);

  const places = (storyLandmarks || [])
    .filter((lm) => lm.lat && lm.lng)
    .map((lm) => ({
      '@type': 'Place',
      '@id': pageUrl + '#place-' + lm.landmark_id,
      name: lm.name,
      geo: {
        '@type': 'GeoCoordinates',
        latitude: Number(lm.lat),
        longitude: Number(lm.lng),
      },
    }));

  const article = {
    '@type': 'BlogPosting',
    '@id': pageUrl + '#article',
    mainEntityOfPage: pageUrl,
    headline: title,
    description: description,
    url: pageUrl,
    inLanguage: 'zh-TW',
    image: [imageUrl],
    author: { '@type': 'Person', name: resolveAuthor(story.author) || 'Listmap' },
    publisher: { '@type': 'Organization', name: 'Listmap' },
  };
  if (story.created_at) article.datePublished = story.created_at;
  if (places.length) article.contentLocation = places;

  const graph = { '@context': 'https://schema.org', '@graph': [article] };

  // The story is a multi-stop route, so also describe it as a TouristTrip whose
  // itinerary lists the landmarks in story order.
  if (places.length) {
    const tripId = pageUrl + '#trip';
    article.about = { '@id': tripId };
    graph['@graph'].push({
      '@type': 'TouristTrip',
      '@id': tripId,
      name: title,
      description: description,
      url: pageUrl,
      inLanguage: 'zh-TW',
      provider: { '@type': 'Organization', name: 'Listmap' },
      itinerary: {
        '@type': 'ItemList',
        numberOfItems: places.length,
        itemListElement: places.map((place, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: { '@id': place['@id'] },
        })),
      },
    });
  }

  const breadcrumb = {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Listmap', item: absolutePagesUrl('index.html') },
      { '@type': 'ListItem', position: 2, name: '故事', item: absolutePagesUrl('blog.html') },
      { '@type': 'ListItem', position: 3, name: title, item: pageUrl },
    ],
  };

  graph['@graph'].push(breadcrumb);
  // Escape "<" so a title/description containing "</script>" can't break out of the tag.
  const json = JSON.stringify(graph, null, 2).replace(/</g, '\\u003c');
  return '      <script type="application/ld+json">\n' + json + '\n      </script>';
}

function buildStoryPageHtml(blogHtml, story, landmarks, timeline) {
  const description = descriptionForStory(blogHtml, story);
  const imageRel = ogImageRel(story);
  const imageUrl = resolveImageUrl(imageRel);
  const title = story.title || ('S' + story.story_id);
  const storyLandmarks = (landmarks || []).filter((lm) => lm.story_id === story.story_id);
  const tl = timeline === undefined ? loadTimeline(story.story_id) : timeline;
  let html = String(blogHtml || '').replace(/^\uFEFF/, '');

  // blog.html carries its own hub share tags; each story page writes its own below.
  html = html.replace(/[ \t]*<!-- hub-share-meta:start[\s\S]*?<!-- hub-share-meta:end -->\r?\n?/, '');
  html = applyTimelineAssets(html, Boolean(tl));
  html = applyHsinchuMrtAssets(html, story.story_id);
  html = stripOtherStorySections(html, story.story_id);
  html = stripStoryIdCommentsExcept(html, story.story_id);
  html = useVueMinBuild(html);
  html = addImgLazyLoading(html);

  html = html.replace(
    /<html\b([^>]*)>/i,
    '<html$1 data-story-page="' + escapeAttr(story.story_id) + '" data-asset-base="../">'
  );
  html = html.replace(
    /<title>[\s\S]*?<\/title>/i,
    '<title>' + escapeAttr(title) + ' · Listmap</title>\n' +
      ogBlock(story, description, imageRel, blogHtml) + '\n' +
      jsonLdScript(story, description, imageUrl, storyLandmarks)
  );
  html = html.replace(
    /<div id="blog-welcome">/,
    '<div id="blog-welcome" style="display:none;">'
  );
  html = html.replace(
    new RegExp('<section(\\s+)data-story-id="' + story.story_id + '"\\s+style="display:none;">', 'i'),
    '<section$1data-story-id="' + story.story_id + '">'
  );
  const backlink = storybookBacklinkHtml(story.story_id);
  if (backlink) {
    html = html.replace(
      new RegExp('(<section\\s+data-story-id="' + story.story_id + '">)'),
      '$1\n' + backlink
    );
  }
  html = '<!-- Generated by npm run compile-data from blog.html. Do not edit by hand. -->\n' + html;
  return html;
}

function writeStoryJson(story, landmarks, routes, timeline) {
  const dir = path.join(ROOT, 'data', 'stories');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(ROOT, storyJsonRel(story.story_id));
  fs.writeFileSync(dest, JSON.stringify(buildStoryPayload(story, landmarks, routes, timeline), null, 2) + '\n');
}

function compileStoryPages(stories, landmarks, options) {
  const routes = (options && options.routes) || [];
  const blogPath = path.join(ROOT, 'blog.html');
  const blogHtml = fs.readFileSync(blogPath, 'utf8');
  const timelines = loadStoryTimelines(stories, landmarks, blogHtml);
  compileOgImages(stories, blogHtml);
  const outDir = path.join(ROOT, 'stories');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  fs.readdirSync(outDir).forEach((name) => {
    if (/^\d+\.html$/.test(name)) {
      fs.unlinkSync(path.join(outDir, name));
    }
  });

  const jsonDir = path.join(ROOT, 'data', 'stories');
  if (fs.existsSync(jsonDir)) {
    fs.readdirSync(jsonDir).forEach((name) => {
      if (/^\d+\.json$/.test(name)) {
        fs.unlinkSync(path.join(jsonDir, name));
      }
    });
  }

  const targets = shareableStories(stories, blogHtml);
  const written = [];
  targets.forEach((story) => {
    const timeline = timelines[String(story.story_id)] || null;
    const html = buildStoryPageHtml(blogHtml, story, landmarks, timeline);
    const dest = path.join(outDir, story.story_id + '.html');
    fs.writeFileSync(dest, html);
    writeStoryJson(story, landmarks, routes, timeline);
    written.push(story.story_id);
  });
  return written;
}

module.exports = {
  PAGES_ORIGIN,
  DEFAULT_OG_IMAGE,
  escapeAttr,
  stripTags,
  storyPageRel,
  absolutePagesUrl,
  resolveImageUrl,
  extractCardDesc,
  extractOgImageAlt,
  extractSection,
  descriptionForStory,
  firstSummaryParagraph,
  trimDescription,
  ogImageRel,
  shareableStories,
  jsonLdScript,
  stripOtherStorySections,
  stripStoryIdCommentsExcept,
  addImgLazyLoading,
  useVueMinBuild,
  storyJsonRel,
  buildStoryPayload,
  buildStoryPageHtml,
  compileStoryPages,
  applyTimelineAssets,
  loadStoryTimelines,
  TIMELINE_HUB_BLOCK,
  generatedOgRel,
};
