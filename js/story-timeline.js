/*
 * Timeline mode on a story page (stories/<id>.html). Loaded only on pages whose story has
 * data/timelines/<id>.json (scripts/compile-story-pages.js adds this script, the shared
 * js/story-timeline-core.js and css/story-timeline.css to those pages and to no others).
 *
 * - The story is first shown as usual by js/blog.js (markers, scrollytelling).
 * - A 「時間軸模式」 switch sits right under the map: #map and the bar are wrapped in one map column
 *   (#story-timeline-map-col, left on wide screens, on top of the text on phones), so the text
 *   column starts with the story itself. On: the usual markers, edges and
 *   scrollytelling are put aside and the timeline (year, slider, ticks, this year's places,
 *   固定視角) drives the map, like exp/timeline-map.html. Off: the controls are removed and the
 *   usual story behaviour is restored.
 * - ?timeline=1 / ?timeline=0 picks the mode; otherwise the data's default_mode ("timeline" = on).
 * - The map column keeps the width of every story page's map (css/blog.css); the map gets shorter
 *   so that map + bar fill the column. Whenever the bar changes height the map is told to
 *   recompute its size (invalidateSize).
 */
(function (root, $) {
  'use strict';
  if (!$ || !root.ListmapTimeline || !root.ListmapData) return;

  var FIXED_KEY = 'listmap-story-timeline-fixed-view';

  var section = null;
  var scroller = null;
  var bar = null;
  var panel = null;
  var modeBtn = null;
  var timeline = null;
  var data = null;
  var ctrl = null;
  var parked = [];

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }

  function urlMode() {
    var m = String(root.location.search || '').match(/[?&]timeline=([^&#]*)/);
    if (!m) return null;
    if (m[1] === '1') return true;
    if (m[1] === '0') return false;
    return null;
  }

  function storySteps() {
    return Array.prototype.slice.call(section.querySelectorAll('.story-step[data-step-year]'));
  }

  function buildBar() {
    bar = el('div', { 'class': 'story-timeline', id: 'story-timeline', 'data-mode': 'off' });
    var head = el('div', { 'class': 'story-timeline-head' });
    modeBtn = el('button', { type: 'button', 'class': 'story-timeline-btn story-timeline-mode', id: 'story-timeline-mode', 'aria-pressed': 'false' });
    modeBtn.appendChild(document.createTextNode('時間軸模式：'));
    modeBtn.appendChild(el('span', { 'class': 'story-timeline-mode-state' }, '關'));
    modeBtn.addEventListener('click', function () { setMode(!ctrl); });
    head.appendChild(modeBtn);
    bar.appendChild(head);
    // Map column: #map (the same node, so Leaflet keeps its container) with the bar under it.
    var mapEl = root.mymap.getContainer();
    var mapCol = el('div', { 'class': 'col left story-timeline-map-col', id: 'story-timeline-map-col' });
    mapEl.parentNode.insertBefore(mapCol, mapEl);
    mapCol.appendChild(mapEl);
    mapCol.appendChild(bar);
    resizeMap();
    // Any later change of the map's box (window, switch, bar height): keep Leaflet in step.
    if (typeof root.ResizeObserver === 'function') {
      new root.ResizeObserver(function () { resizeMap(); }).observe(mapEl);
    }
  }

  // The map column's height is shared with the bar; tell Leaflet when the map's box changes.
  function resizeMap() {
    if (root.mymap) root.mymap.invalidateSize();
  }

  function buildPanel() {
    var head = bar.querySelector('.story-timeline-head');
    var year = el('span', { 'class': 'story-timeline-year', id: 'story-timeline-year', 'aria-live': 'polite' }, '開始');
    var hint = el('span', { 'class': 'story-timeline-hint' }, '拖動時間軸，或往下捲段落');
    var fixedBtn = el('button', { type: 'button', 'class': 'story-timeline-btn story-timeline-fixed', id: 'story-timeline-fixed',
      'aria-pressed': 'false', title: '開啟後地圖不再跟著跳，只改地標與範圍的顯示' });
    fixedBtn.appendChild(document.createTextNode('固定視角：'));
    var fixedState = el('span', { id: 'story-timeline-fixed-state' }, '關');
    fixedBtn.appendChild(fixedState);
    head.appendChild(year);
    head.appendChild(hint);
    head.appendChild(fixedBtn);

    panel = el('div', { 'class': 'story-timeline-panel', id: 'story-timeline-panel' });
    var scale = el('div', { 'class': 'story-timeline-scale' });
    var range = el('input', { type: 'range', id: 'story-timeline-range', min: '0', max: '1', step: '1', value: '0', 'aria-label': '時間軸' });
    var ticks = el('div', { 'class': 'story-timeline-ticks', id: 'story-timeline-ticks' });
    scale.appendChild(range);
    scale.appendChild(ticks);
    var list = el('ul', { 'class': 'story-timeline-points', id: 'story-timeline-points', 'aria-label': '這一年地圖上的地點與路段' });
    // The wrap carries the phones' swipe hint (css/story-timeline.css): a fade on the right while
    // the one-line list has more to the right.
    var listWrap = el('div', { 'class': 'story-timeline-points-wrap', id: 'story-timeline-points-wrap', 'data-more': 'false' });
    listWrap.appendChild(list);
    panel.appendChild(scale);
    panel.appendChild(listWrap);
    bar.appendChild(panel);
    watchListOverflow(list, listWrap);
    return { range: range, year: year, ticks: ticks, list: list, fixedBtn: fixedBtn, fixedState: fixedState, extra: [year, hint, fixedBtn] };
  }

  // data-more="true" while the list is cut off on the right: set when the list is wider than its
  // box and not scrolled to the end; updated on scroll, on every rewrite (new year) and on resize.
  var listWatch = null;
  function watchListOverflow(list, wrap) {
    unwatchListOverflow();
    var update = function () {
      var more = list.scrollWidth - list.clientWidth - list.scrollLeft > 2;
      wrap.setAttribute('data-more', more ? 'true' : 'false');
    };
    var observers = [];
    if (typeof root.MutationObserver === 'function') {
      var mo = new root.MutationObserver(function () { list.scrollLeft = 0; update(); });
      mo.observe(list, { childList: true, subtree: true, characterData: true });
      observers.push(mo);
    }
    if (typeof root.ResizeObserver === 'function') {
      var ro = new root.ResizeObserver(update);
      ro.observe(list);
      observers.push(ro);
    }
    list.addEventListener('scroll', update, { passive: true });
    root.addEventListener('resize', update);
    listWatch = function () {
      observers.forEach(function (o) { o.disconnect(); });
      list.removeEventListener('scroll', update);
      root.removeEventListener('resize', update);
    };
    update();
  }
  function unwatchListOverflow() {
    if (listWatch) listWatch();
    listWatch = null;
  }

  function landmarkTable() {
    var out = {};
    (data.landmarks || []).forEach(function (lm) {
      if (String(lm.story_id) !== String(timeline.story_id)) return;
      var lat = parseFloat(lm.lat), lng = parseFloat(lm.lng);
      if (isNaN(lat) || isNaN(lng)) return;
      out[String(lm.landmark_id)] = { lat: lat, lng: lng, name: lm.name };
    });
    return out;
  }

  // The usual story layers (blog.js globals) step aside while the timeline owns the map.
  function parkStoryLayers() {
    parked = [];
    if (typeof root.stopScrollytelling === 'function') root.stopScrollytelling();
    ['currentLandmarkLayer', 'currentStoryVectorLayer', 'currentStoryRegionLayer'].forEach(function (name) {
      var layer = root[name];
      if (layer && root.mymap.hasLayer(layer)) {
        root.mymap.removeLayer(layer);
        parked.push(layer);
      }
    });
    root.mymap.closePopup();
    $('.map-layers-panel').hide();
    $(section).find('.story-step-active').removeClass('story-step-active');
  }

  function restoreStoryLayers() {
    parked.forEach(function (layer) { layer.addTo(root.mymap); });
    parked = [];
    $('.map-layers-panel').show();
    if (root.currentStoryBounds && root.currentStoryBounds.length) {
      root.mymap.fitBounds(root.currentStoryBounds, { padding: [40, 40] });
    }
    if (typeof root.initScrollytelling === 'function') root.initScrollytelling(section);
  }

  function enable() {
    if (ctrl) return;
    parkStoryLayers();
    var els = buildPanel();
    bar.setAttribute('data-mode', 'on');
    document.body.classList.add('story-timeline-on');
    resizeMap();
    var tlData = {
      statuses: timeline.statuses || {},
      points: timeline.points || [],
      ranges: timeline.ranges || [],
      landmarks: landmarkTable()
    };
    ctrl = root.ListmapTimeline.create({
      map: root.mymap,
      data: tlData,
      steps: storySteps(),
      els: els,
      fixedKey: FIXED_KEY,
      scrollTarget: scroller,
      textTop: function () { return scroller.getBoundingClientRect().top; },
      textBottom: function () { return scroller.getBoundingClientRect().bottom; },
      atEnd: function () { return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2; },
      scrollToStep: function (index, steps) {
        if (index === 0) { scroller.scrollTop = 0; return; }
        // The bar is under the map, not in the text column: the section goes near the column's top.
        var top = steps[index].getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
        scroller.scrollTop = Math.max(0, scroller.scrollTop + top);
      },
      stateEl: bar,
      activeClass: 'story-step-active',
      rangePane: 'storyTimelineRanges'
    });
    ctrl.extra = els.extra;
    modeBtn.setAttribute('aria-pressed', 'true');
    modeBtn.querySelector('.story-timeline-mode-state').textContent = '開';
  }

  function disable() {
    if (!ctrl) return;
    ctrl.destroy();
    unwatchListOverflow();
    ctrl.extra.forEach(function (node) { if (node.parentNode) node.parentNode.removeChild(node); });
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
    ctrl = null;
    bar.setAttribute('data-mode', 'off');
    document.body.classList.remove('story-timeline-on');
    modeBtn.setAttribute('aria-pressed', 'false');
    modeBtn.querySelector('.story-timeline-mode-state').textContent = '關';
    resizeMap();
    restoreStoryLayers();
  }

  function setMode(on) {
    if (on) enable(); else disable();
  }

  // In timeline mode a place link only moves the map (unless the view is fixed); the usual
  // handler would open a marker that is not on the map right now.
  function onPlaceLink(e) {
    if (!ctrl) return;
    var a = e.target.closest && e.target.closest('.map-place-link');
    if (!a || !section.contains(a)) return;
    e.preventDefault();
    e.stopPropagation();
    if (ctrl.api.fixedView()) return;
    var lm = landmarkTable()[String(a.getAttribute('data-landmark'))];
    if (lm) root.mymap.setView([lm.lat, lm.lng], Number(a.getAttribute('data-zoom')) || 17);
  }

  function init(catalog) {
    timeline = catalog && catalog.timeline;
    var sid = root.document.documentElement.getAttribute('data-story-page');
    if (!timeline || !sid || String(timeline.story_id) !== String(sid)) return;
    section = root.document.querySelector('section[data-story-id="' + sid + '"]');
    scroller = root.document.getElementById('gpstory_main');
    if (!section || !scroller || !root.mymap || !storySteps().length) return;
    data = catalog;
    buildBar();
    section.addEventListener('click', onPlaceLink, true);
    // A language switch may rewrite the section; rebuild the timeline on the new steps.
    $(section).on('listmap:story-content-changed', function () {
      if (!ctrl) return;
      disable();
      enable();
    });
    var mode = urlMode();
    if (mode === null) mode = timeline.default_mode === 'timeline';
    setMode(mode);
    bar.setAttribute('data-ready', 'true');
  }

  root.storyTimeline = {
    enabled: function () { return Boolean(ctrl); },
    setMode: setMode,
    steps: function () { return ctrl ? ctrl.api.steps() : []; },
    active: function () { return ctrl ? ctrl.api.active() : -1; },
    visible: function () { return ctrl ? ctrl.api.visible() : []; },
    ranges: function () { return ctrl ? ctrl.api.ranges() : []; },
    goTo: function (i) { if (ctrl) ctrl.api.goTo(i); },
    center: function () { var c = root.mymap.getCenter(); return { lat: c.lat, lng: c.lng, zoom: root.mymap.getZoom() }; },
    rangeStyle: function (id) { return ctrl ? ctrl.api.rangeStyle(id) : null; },
    fixedView: function () { return ctrl ? ctrl.api.fixedView() : false; },
    frame: function () { return ctrl ? ctrl.api.frame() : null; },
    fullBounds: function () { return ctrl ? ctrl.api.fullBounds() : null; }
  };

  $(function () {
    root.ListmapData.load().done(init);
  });
})(window, window.jQuery);
