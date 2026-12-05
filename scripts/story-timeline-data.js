'use strict';

/**
 * Optional timeline data for a story: data/timelines/<story_id>.json.
 * npm run compile-data validates it and merges it into data/stories/<story_id>.json under "timeline";
 * only then does the story page get the timeline-mode assets. Stories without a file are untouched.
 * Format: SPEC.md, "Timeline field (時間軸欄位)".
 */

const fs = require('fs');
const path = require('path');
const { ROOT } = require('./csv-data');

const TIMELINE_DIR = path.join(ROOT, 'data', 'timelines');
const GEOMETRY_DEPTH = { LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function timelinePath(storyId) {
  return path.join(TIMELINE_DIR, String(storyId) + '.json');
}

function timelineStoryIds() {
  if (!fs.existsSync(TIMELINE_DIR)) return [];
  return fs.readdirSync(TIMELINE_DIR)
    .filter((name) => /^\d+\.json$/.test(name))
    .map((name) => name.replace(/\.json$/, ''))
    .sort();
}

function loadTimeline(storyId) {
  const file = timelinePath(storyId);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** "start" < any year < "present". */
function yearValue(v) {
  if (v === 'start') return -Infinity;
  if (v === 'present') return Infinity;
  return Number(v);
}

function isYearToken(v) {
  if (v === 'start' || v === 'present') return true;
  return Number.isInteger(v) || (typeof v === 'string' && /^-?\d+$/.test(v));
}

/** data-step-year of each .story-step in the story's blog.html section, in page order. */
function stepYearsInSection(sectionHtml) {
  const html = String(sectionHtml || '').replace(/<!--[\s\S]*?-->/g, '');
  const tags = html.match(/<div\b[^>]*\bclass="[^"]*\bstory-step\b[^"]*"[^>]*>/g) || [];
  return tags
    .map((tag) => (tag.match(/\bdata-step-year="([^"]+)"/) || [])[1])
    .filter((y) => y != null);
}

/** data-step-landmark of each .story-step that has data-step-year. */
function stepLandmarksInSection(sectionHtml) {
  const html = String(sectionHtml || '').replace(/<!--[\s\S]*?-->/g, '');
  const tags = html.match(/<div\b[^>]*\bclass="[^"]*\bstory-step\b[^"]*"[^>]*>/g) || [];
  return tags
    .filter((tag) => /\bdata-step-year="/.test(tag))
    .map((tag) => (tag.match(/\bdata-step-landmark="([^"]+)"/) || [])[1])
    .filter((id) => id != null);
}

function checkPosition(pos, errors, where) {
  if (!Array.isArray(pos) || pos.length < 2 || !pos.every((n) => typeof n === 'number' && isFinite(n))) {
    errors.push(where + ': position must be [lng, lat] numbers');
    return;
  }
  const [lng, lat] = pos;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) errors.push(where + ': position out of range ' + JSON.stringify(pos));
}

function checkCoordinates(coords, depth, errors, where) {
  if (depth === 0) return checkPosition(coords, errors, where);
  if (!Array.isArray(coords) || !coords.length) {
    errors.push(where + ': coordinates must be a non-empty array');
    return;
  }
  coords.forEach((c, i) => checkCoordinates(c, depth - 1, errors, where + '[' + i + ']'));
}

/** states: [{from, to?, status, label, source}], ordered and not overlapping. */
function checkStates(states, ctx, errors, where) {
  if (!Array.isArray(states) || !states.length) {
    errors.push(where + ': states must be a non-empty array');
    return;
  }
  let prevEnd = -Infinity;
  states.forEach((s, i) => {
    const w = where + '.states[' + i + ']';
    if (!s || typeof s !== 'object') { errors.push(w + ': not an object'); return; }
    ['from', 'status', 'label', 'source'].forEach((k) => {
      if (s[k] == null || s[k] === '') errors.push(w + ': missing ' + k);
    });
    if (s.from != null && !isYearToken(s.from)) errors.push(w + ': from must be a year, "start" or "present"');
    if (s.to != null && !isYearToken(s.to)) errors.push(w + ': to must be a year or "present"');
    const from = yearValue(s.from);
    const to = s.to == null ? Infinity : yearValue(s.to);
    if (s.to != null && !(to > from)) errors.push(w + ': to (' + s.to + ') must be after from (' + s.from + ')');
    if (from < prevEnd) errors.push(w + ': overlaps or comes before the previous state');
    prevEnd = to;
    if (s.status && !Object.prototype.hasOwnProperty.call(ctx.statuses, s.status)) errors.push(w + ': unknown status ' + s.status);
    if (s.source && !Object.prototype.hasOwnProperty.call(ctx.sources, s.source)) errors.push(w + ': source key not in sources: ' + s.source);
    if (s.label != null && typeof s.label !== 'string') errors.push(w + ': label must be text');
  });
}

/**
 * Validate one timeline. opts:
 *   storyId        expected story id (file name)
 *   landmarkIds    landmark ids of the story (from data/landmarks.csv)
 *   stepYears      data-step-year values of the story's sections, in order (from blog.html)
 *   stepLandmarks  data-step-landmark values of those sections (optional)
 * Returns a list of error strings (empty = valid).
 */
function validateTimeline(tl, opts) {
  const o = opts || {};
  const errors = [];
  const where = 'data/timelines/' + (o.storyId || '?') + '.json';
  if (!tl || typeof tl !== 'object' || Array.isArray(tl)) return [where + ': not a JSON object'];

  if (o.storyId != null && String(tl.story_id) !== String(o.storyId)) errors.push(where + ': story_id ' + tl.story_id + ' does not match the file name');
  if (tl.default_mode != null && tl.default_mode !== 'timeline') errors.push(where + ': default_mode must be "timeline" or left out');

  const statuses = tl.statuses;
  if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) errors.push(where + ': statuses must be an object {status: label}');
  const sources = tl.sources;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) errors.push(where + ': sources must be an object {key: {...}}');
  const ctx = { statuses: statuses || {}, sources: sources || {} };

  Object.keys(ctx.sources).forEach((key) => {
    const s = ctx.sources[key] || {};
    const w = where + ': sources.' + key;
    if (!s.url || !/^https?:\/\//.test(s.url)) errors.push(w + ': url must be an http(s) address');
    if (!s.used_for) errors.push(w + ': used_for (what the source is used for) is missing');
    if (!s.checked_at || !DATE_RE.test(String(s.checked_at))) errors.push(w + ': checked_at must be YYYY-MM-DD');
  });

  // Ticks: the order of the timeline, equal to the sections' data-step-year.
  const ticks = tl.ticks;
  if (!Array.isArray(ticks) || ticks.length < 2) {
    errors.push(where + ': ticks must list at least two years');
  } else {
    ticks.forEach((t, i) => {
      if (!isYearToken(t)) errors.push(where + ': ticks[' + i + '] must be a year, "start" or "present"');
      if (i > 0 && !(yearValue(t) > yearValue(ticks[i - 1]))) errors.push(where + ': ticks must go forward in time (' + ticks[i - 1] + ' then ' + t + ')');
    });
    if (o.stepYears) {
      const a = ticks.map(String);
      const b = o.stepYears.map(String);
      if (a.join('|') !== b.join('|')) {
        errors.push(where + ': ticks [' + a.join(', ') + '] do not match the sections\' data-step-year [' + b.join(', ') + '] in blog.html');
      }
    }
  }

  const landmarkIds = o.landmarkIds ? new Set(o.landmarkIds.map(String)) : null;
  const ids = new Set();
  const usedLandmarks = new Set();
  if (!Array.isArray(tl.points)) {
    errors.push(where + ': points must be an array');
  } else {
    tl.points.forEach((p, i) => {
      const w = where + ': points[' + i + ']' + (p && p.id ? ' (' + p.id + ')' : '');
      if (!p || typeof p !== 'object') { errors.push(w + ': not an object'); return; }
      if (!p.id) errors.push(w + ': missing id');
      else if (ids.has(String(p.id))) errors.push(w + ': duplicate id');
      else ids.add(String(p.id));
      if (!p.name) errors.push(w + ': missing name');
      if (!p.landmark) errors.push(w + ': missing landmark');
      else {
        usedLandmarks.add(String(p.landmark));
        if (landmarkIds && !landmarkIds.has(String(p.landmark))) errors.push(w + ': landmark ' + p.landmark + ' is not a landmark of this story');
      }
      if (p.founded_source != null && !Object.prototype.hasOwnProperty.call(ctx.sources, p.founded_source)) {
        errors.push(w + ': founded_source not in sources: ' + p.founded_source);
      }
      checkStates(p.states, ctx, errors, w);
    });
  }

  if (tl.ranges != null && !Array.isArray(tl.ranges)) errors.push(where + ': ranges must be an array');
  (Array.isArray(tl.ranges) ? tl.ranges : []).forEach((r, i) => {
    const w = where + ': ranges[' + i + ']' + (r && r.id ? ' (' + r.id + ')' : '');
    if (!r || typeof r !== 'object') { errors.push(w + ': not an object'); return; }
    if (!r.id) errors.push(w + ': missing id');
    else if (ids.has(String(r.id))) errors.push(w + ': id already used by a point or range');
    else ids.add(String(r.id));
    if (!r.name) errors.push(w + ': missing name');
    const g = r.geometry;
    const depth = g && GEOMETRY_DEPTH[g.type];
    if (!depth) errors.push(w + ': geometry.type must be LineString, MultiLineString, Polygon or MultiPolygon');
    else checkCoordinates(g.coordinates, depth, errors, w + '.geometry.coordinates');
    if (!r.geometry_source) errors.push(w + ': missing geometry_source');
    else if (!Object.prototype.hasOwnProperty.call(ctx.sources, r.geometry_source)) errors.push(w + ': geometry_source not in sources: ' + r.geometry_source);
    if (!r.license) errors.push(w + ': missing license of the geometry');
    if (!r.retrieved_at || !/^\d{4}-\d{2}-\d{2}/.test(String(r.retrieved_at))) errors.push(w + ': retrieved_at must start with YYYY-MM-DD');
    if (r.extent_source != null && !Object.prototype.hasOwnProperty.call(ctx.sources, r.extent_source)) errors.push(w + ': extent_source not in sources: ' + r.extent_source);
    checkStates(r.states, ctx, errors, w);
  });

  if (o.stepLandmarks && landmarkIds) {
    o.stepLandmarks.forEach((id) => {
      if (!landmarkIds.has(String(id))) errors.push(where + ': a section flies to landmark ' + id + ', which is not a landmark of this story');
    });
  }
  return errors;
}

module.exports = {
  TIMELINE_DIR,
  GEOMETRY_DEPTH,
  timelinePath,
  timelineStoryIds,
  loadTimeline,
  validateTimeline,
  stepYearsInSection,
  stepLandmarksInSection,
  yearValue,
};
