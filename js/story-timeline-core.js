/*
 * Shared timeline logic for timeline stories (Leaflet 1.7.1).
 *
 * Used by:
 *   - exp/timeline-map.html (the 大稻埕沿時間 experiment, scrolls the window)
 *   - js/story-timeline.js (timeline mode on stories/<id>.html, scrolls #gpstory_main)
 *
 * Moved here unchanged from the experiment page's inline script; only the page-specific
 * parts (where the text scrolls, where the controls live, the storage key) are options.
 *
 * Data shape (see SPEC.md, "Timeline field"):
 *   { statuses: {status: 中文}, landmarks: {id: {lat, lng}},
 *     points: [{id, landmark, name, states: [{from, to?, status, label, source}]}],
 *     ranges: [{id, name, geometry: GeoJSON geometry, states: [...]}] }
 * A section carries its narrative year in data-step-year: "start", a year, or "present".
 */
(function (root) {
  'use strict';

  var COLORS = { present: '#8a3b12', rebuilding: '#7d7468', reopened: '#2a7a72', demolished: '#7d7468', unknown: '#7d7468',
    planned: '#c26a1b', preserved: '#5b4a8b' };
  // Dashed means the thing is gone; everything else (including the preserved street) is solid.
  var DASHED = { rebuilding: true, demolished: true };
  var GEOMETRY_DEPTH = { LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };

  function yearValue(v) {
    if (v === 'start') return -Infinity;
    if (v === 'present') return Infinity;
    return Number(v);
  }
  function stepLabel(step, long) {
    var y = step.getAttribute('data-step-year');
    if (y === 'start') return '開始';
    if (y === 'present') return '現在';
    return long ? y + ' 年' : y;
  }
  function stateAt(item, year) {
    for (var i = 0; i < item.states.length; i++) {
      var s = item.states[i];
      var from = yearValue(String(s.from));
      var to = s.to == null ? null : yearValue(String(s.to));
      if (year >= from && (to === null || year < to)) return s;
    }
    return null;
  }
  function pointsAt(data, year) {
    if (!data) return [];
    var out = [];
    data.points.forEach(function (p) {
      var s = stateAt(p, year);
      if (s) out.push({ id: p.id, landmark: p.landmark, name: p.name, status: s.status, label: s.label });
    });
    return out;
  }
  function rangesAt(data, year) {
    if (!data || !data.ranges) return [];
    var out = [];
    data.ranges.forEach(function (r) {
      var s = stateAt(r, year);
      if (s) out.push({ id: r.id, name: r.name, status: s.status, label: s.label });
    });
    return out;
  }
  // GeoJSON [lng, lat] positions of a LineString / MultiLineString / Polygon / MultiPolygon, as Leaflet latlngs.
  function toLatLngs(coords, depth) {
    if (depth === 0) return [coords[1], coords[0]];
    return coords.map(function (c) { return toLatLngs(c, depth - 1); });
  }
  function rangeLayer(g, pane) {
    var depth = GEOMETRY_DEPTH[g.type];
    if (!depth) return null;
    var opts = { pane: pane, className: 'tl-range', weight: 6, opacity: 0.9, fillOpacity: 0.15 };
    var latlngs = toLatLngs(g.coordinates, depth);
    return /Polygon$/.test(g.type) ? L.polygon(latlngs, opts) : L.polyline(latlngs, opts);
  }
  function readFixed(key) {
    try { return root.localStorage.getItem(key) === '1'; } catch (e) { return false; }
  }
  function saveFixed(key, on) {
    try { root.localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* private mode: just not remembered */ }
  }
  function boundsObject(b) {
    return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
  }

  /**
   * Wire a timeline to a map and a list of .story-step elements.
   *
   * o.map            Leaflet map
   * o.data           timeline data (see top of file)
   * o.steps          array of step elements, in page order
   * o.els            { range, year, ticks, list, fixedBtn, fixedState } (existing elements)
   * o.fixedKey       localStorage key for the fixed-view choice
   * o.scrollTarget   window or the scrolling element whose scroll moves the timeline
   * o.textTop()      viewport y where the story text starts (below a sticky map or bar)
   * o.textBottom()   viewport y where the story text ends
   * o.atEnd()        true when the text is scrolled to the very bottom
   * o.scrollToStep(i, steps)  scroll the text so step i sits under the map / bar
   * o.stateEl        element that gets data-active-year / data-fixed-view (optional)
   * o.activeClass    class put on the active step (default "is-active")
   * o.rangePane      Leaflet pane for ranges (default "ranges", z-index 390: under the points)
   */
  function create(o) {
    var map = o.map;
    var data = o.data;
    var steps = o.steps.slice();
    var els = o.els;
    var activeClass = o.activeClass || 'is-active';
    var paneName = o.rangePane || 'ranges';
    var stateEl = o.stateEl || null;
    var markers = {};
    var rangeLayers = {};
    var fixedView = readFixed(o.fixedKey);
    var active = -1;
    var lockUntil = 0;
    var destroyed = false;

    if (!map.getPane(paneName)) map.createPane(paneName).style.zIndex = 390;

    function visibleAt(year) { return pointsAt(data, year); }
    function rangesNow(year) { return rangesAt(data, year); }

    els.range.min = '0';
    els.range.max = String(steps.length - 1);
    els.range.step = '1';
    els.ticks.innerHTML = '';
    steps.forEach(function (step, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = stepLabel(step, false);
      b.setAttribute('aria-label', '跳到' + stepLabel(step, true));
      // Line the label up with the range thumb (about 16px wide).
      b.style.left = 'calc(' + (i / (steps.length - 1)) + ' * (100% - 16px) + 8px)';
      b.addEventListener('click', function () { goTo(i, true); });
      els.ticks.appendChild(b);
    });

    function allBounds() {
      var pts = Object.keys(data.landmarks).map(function (k) { return [data.landmarks[k].lat, data.landmarks[k].lng]; });
      return L.latLngBounds(pts);
    }
    // Every point and every range, whatever the year: the frame for the fixed view.
    function fullBounds() {
      var b = allBounds();
      Object.keys(rangeLayers).forEach(function (id) { b.extend(rangeLayers[id].getBounds()); });
      return b;
    }
    function fitAll() {
      // The street runs north-south and the phone map is short, so whole zoom steps would leave it far too small.
      // Allow quarter steps for this one frame only; everything else keeps whole-step zoom.
      var snap = map.options.zoomSnap;
      map.options.zoomSnap = 0.25;
      map.fitBounds(fullBounds(), { padding: [12, 12], maxZoom: 17, animate: false });
      map.options.zoomSnap = snap;
    }

    function render(index) {
      var step = steps[index];
      var year = yearValue(step.getAttribute('data-step-year'));
      var vis = visibleAt(year);
      var focus = step.getAttribute('data-step-landmark');
      var visIds = {};
      vis.forEach(function (v) { visIds[v.id] = v; });

      Object.keys(markers).forEach(function (id) {
        var m = markers[id];
        var v = visIds[id];
        if (!v) {
          if (map.hasLayer(m)) map.removeLayer(m);
          return;
        }
        var isFocus = v.landmark === focus;
        m.setStyle({
          color: COLORS[v.status] || COLORS.present,
          fillColor: COLORS[v.status] || COLORS.present,
          fillOpacity: v.status === 'rebuilding' ? 0 : 0.85,
          dashArray: v.status === 'rebuilding' ? '4 4' : null,
          weight: isFocus ? 3 : 2
        });
        m.setRadius(isFocus ? 11 : 8);
        m.setTooltipContent(v.name + '：' + v.label);
        if (!map.hasLayer(m)) m.addTo(map);
        if (isFocus) m.openTooltip(); else m.closeTooltip();
      });

      var visRanges = rangesNow(year);
      var visRangeIds = {};
      visRanges.forEach(function (r) { visRangeIds[r.id] = r; });
      Object.keys(rangeLayers).forEach(function (id) {
        var layer = rangeLayers[id];
        var r = visRangeIds[id];
        if (!r) {
          if (map.hasLayer(layer)) map.removeLayer(layer);
          return;
        }
        var c = COLORS[r.status] || COLORS.present;
        layer.setStyle({ color: c, fillColor: c, dashArray: DASHED[r.status] ? '8 6' : null });
        layer.setTooltipContent(r.name + '：' + r.label);
        if (!map.hasLayer(layer)) layer.addTo(map);
        var path = layer.getElement && layer.getElement();
        if (path) path.setAttribute('data-range', id);
      });

      var listEl = els.list;
      listEl.innerHTML = '';
      if (!vis.length && !visRanges.length) {
        var li = document.createElement('li');
        li.className = 'empty';
        li.textContent = '這時地圖上還沒有點';
        listEl.appendChild(li);
      }
      vis.forEach(function (v) {
        var li = document.createElement('li');
        li.setAttribute('data-point', v.id);
        li.setAttribute('data-status', v.status);
        li.textContent = v.name + '（' + (data.statuses[v.status] || v.status) + '）';
        listEl.appendChild(li);
      });
      visRanges.forEach(function (r) {
        var li = document.createElement('li');
        li.setAttribute('data-range', r.id);
        li.setAttribute('data-status', r.status);
        li.title = r.label;
        li.textContent = r.name + '（' + (data.statuses[r.status] || r.status) + '）';
        listEl.appendChild(li);
      });

      if (fixedView) {
        // Fixed view: the frame was set once by fitAll(); sections only change what is shown.
      } else if (step.getAttribute('data-step-view') === 'all') {
        var b = vis.length ? L.latLngBounds(vis.map(function (v) {
          var l = data.landmarks[v.landmark]; return [l.lat, l.lng];
        })).pad(0.35) : allBounds().pad(0.35);
        visRanges.forEach(function (r) { b.extend(rangeLayers[r.id].getBounds()); });
        map.fitBounds(b, { maxZoom: 17 });
      } else if (focus && data.landmarks[focus]) {
        var l = data.landmarks[focus];
        map.setView([l.lat, l.lng], Number(step.getAttribute('data-step-zoom')) || 17);
      }
    }

    function setActive(index) {
      if (index === active) return;
      active = index;
      steps.forEach(function (s, i) { s.classList.toggle(activeClass, i === index); });
      Array.prototype.forEach.call(els.ticks.children, function (b, i) {
        b.setAttribute('aria-current', i === index ? 'true' : 'false');
      });
      els.range.value = String(index);
      els.range.setAttribute('aria-valuetext', stepLabel(steps[index], true));
      els.year.textContent = stepLabel(steps[index], true);
      if (stateEl) stateEl.setAttribute('data-active-year', steps[index].getAttribute('data-step-year'));
      render(index);
    }

    function goTo(index, scroll) {
      index = Math.max(0, Math.min(steps.length - 1, index));
      lockUntil = Date.now() + 400;
      setActive(index);
      if (scroll) o.scrollToStep(index, steps);
    }

    function fromScroll() {
      if (destroyed || Date.now() < lockUntil) return;
      var top = o.textTop();
      var bottom = o.textBottom();
      var line = top + (bottom - top) * 0.35;
      var idx = 0;
      steps.forEach(function (s, i) {
        if (s.getBoundingClientRect().top <= line) idx = i;
      });
      // At the very bottom the last section counts as reached.
      if (o.atEnd()) {
        var last = steps[steps.length - 1].getBoundingClientRect();
        if (last.top < bottom) idx = steps.length - 1;
      }
      setActive(idx);
    }

    var ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      root.requestAnimationFrame(function () { ticking = false; fromScroll(); });
    }
    function onInput() { goTo(Number(els.range.value), true); }
    o.scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    els.range.addEventListener('input', onInput);

    function applyFixed(on) {
      fixedView = on;
      els.fixedBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      els.fixedState.textContent = on ? '開' : '關';
      if (stateEl) stateEl.setAttribute('data-fixed-view', on ? 'true' : 'false');
      if (on) fitAll();
      else if (active >= 0) render(active);
    }
    function onFixedClick() {
      applyFixed(!fixedView);
      saveFixed(o.fixedKey, fixedView);
    }
    els.fixedBtn.addEventListener('click', onFixedClick);
    els.fixedBtn.setAttribute('aria-pressed', fixedView ? 'true' : 'false');
    els.fixedState.textContent = fixedView ? '開' : '關';
    if (stateEl) stateEl.setAttribute('data-fixed-view', fixedView ? 'true' : 'false');

    data.points.forEach(function (p) {
      var l = data.landmarks[p.landmark];
      markers[p.id] = L.circleMarker([l.lat, l.lng], { radius: 8, className: 'tl-point' }).bindTooltip(p.name, { direction: 'top', offset: [0, -8] });
    });
    (data.ranges || []).forEach(function (r) {
      var layer = rangeLayer(r.geometry, paneName);
      if (layer) rangeLayers[r.id] = layer.bindTooltip(r.name, { sticky: true });
    });

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      o.scrollTarget.removeEventListener('scroll', onScroll);
      els.range.removeEventListener('input', onInput);
      els.fixedBtn.removeEventListener('click', onFixedClick);
      Object.keys(markers).forEach(function (id) { if (map.hasLayer(markers[id])) map.removeLayer(markers[id]); });
      Object.keys(rangeLayers).forEach(function (id) { if (map.hasLayer(rangeLayers[id])) map.removeLayer(rangeLayers[id]); });
      steps.forEach(function (s) { s.classList.remove(activeClass); });
      els.ticks.innerHTML = '';
      els.list.innerHTML = '';
      if (stateEl) {
        stateEl.removeAttribute('data-active-year');
        stateEl.removeAttribute('data-fixed-view');
      }
      active = -1;
    }

    var api = {
      steps: function () { return steps.map(function (s) { return s.getAttribute('data-step-year'); }); },
      active: function () { return active; },
      visible: function () { return active < 0 ? [] : visibleAt(yearValue(steps[active].getAttribute('data-step-year'))); },
      goTo: function (i) { goTo(i, true); },
      center: function () { var c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }; },
      ranges: function () { return active < 0 ? [] : rangesNow(yearValue(steps[active].getAttribute('data-step-year'))); },
      rangeStyle: function (id) {
        var l = rangeLayers[id];
        return l ? { onMap: map.hasLayer(l), color: l.options.color, dashArray: l.options.dashArray || null, type: data.ranges.filter(function (r) { return r.id === id; })[0].geometry.type } : null;
      },
      fixedView: function () { return fixedView; },
      frame: function () { return boundsObject(map.getBounds()); },
      fullBounds: function () { return boundsObject(fullBounds()); }
    };

    // Start where the text already is (the top, unless the reader scrolled before the data arrived).
    setActive(0);
    fromScroll();
    if (fixedView) fitAll();

    return { api: api, destroy: destroy, fromScroll: fromScroll };
  }

  root.ListmapTimeline = {
    COLORS: COLORS,
    DASHED: DASHED,
    GEOMETRY_DEPTH: GEOMETRY_DEPTH,
    yearValue: yearValue,
    stepLabel: stepLabel,
    stateAt: stateAt,
    pointsAt: pointsAt,
    rangesAt: rangesAt,
    create: create
  };
})(typeof window !== 'undefined' ? window : this);
