(function () {
  'use strict';

  var D = window.TokyoPrepData;
  if (!D) return;

  var STORAGE_KEY = 'listmap-tokyo-prep-v1';
  var SEEN_BANK_KEY = 'listmap-tokyo-prep-seen-v2';

  function loadSeenBank() {
    try {
      var raw = window.localStorage.getItem(SEEN_BANK_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveSeenBank(bank) {
    try {
      window.localStorage.setItem(SEEN_BANK_KEY, JSON.stringify(bank));
    } catch (e) {
      // ignore storage errors
    }
  }

  function shuffleArray(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function getItemKey(item, fallbackIdx) {
    return item.id || item.targetId || item.prompt || ('q-' + fallbackIdx);
  }

  function drawFromPool(poolKey, pool, count) {
    if (!Array.isArray(pool) || pool.length === 0) return [];
    var n = Math.min(count, pool.length);
    var bank = loadSeenBank();
    var seen = Array.isArray(bank[poolKey]) ? bank[poolKey] : [];
    var unseen = [];
    var already = [];
    pool.forEach(function (item, idx) {
      var key = getItemKey(item, idx);
      if (seen.indexOf(key) === -1) unseen.push({ item: item, key: key });
      else already.push({ item: item, key: key });
    });
    var picked = [];
    var shuffledUnseen = shuffleArray(unseen);
    if (shuffledUnseen.length >= n) {
      picked = shuffledUnseen.slice(0, n);
      bank[poolKey] = seen.concat(picked.map(function (x) { return x.key; }));
    } else {
      picked = shuffledUnseen.slice();
      var need = n - picked.length;
      var shuffledSeen = shuffleArray(already);
      var extra = shuffledSeen.slice(0, need);
      picked = picked.concat(extra);
      bank[poolKey] = extra.map(function (x) { return x.key; });
    }
    saveSeenBank(bank);
    return picked.map(function (entry) {
      var q = entry.item;
      if (Array.isArray(q.options)) {
        return {
          id: q.id,
          scenario: q.scenario,
          prompt: q.prompt,
          options: shuffleArray(q.options),
          correctId: q.correctId,
          explain: q.explain
        };
      }
      return q;
    });
  }

  function getPoolMetaForLevel(lvl) {
    var counts = D.DRAW_COUNTS || { airport: 3, transit: 3, manner: 3, westPlace: 5, eastPlace: 5, final: 5 };
    if (lvl === 2) return { key: 'airport', pool: D.AIRPORT_QS, count: counts.airport || 3 };
    if (lvl === 5) return { key: 'transit', pool: D.TRANSIT_QS, count: counts.transit || 3 };
    if (lvl === 8) return { key: 'manner', pool: D.MANNER_QS, count: counts.manner || 3 };
    if (lvl === 9) return { key: 'westPlace', pool: D.WEST_PLACE_QS, count: counts.westPlace || 5 };
    if (lvl === 10) return { key: 'eastPlace', pool: D.EAST_PLACE_QS, count: counts.eastPlace || 5 };
    if (lvl === 11) return { key: 'final', pool: D.FINAL_QS, count: counts.final || 5 };
    return null;
  }

  function emptyResults() {
    return D.LEVELS.map(function () { return 'unplayed'; });
  }

  function loadState() {
    var base = {
      level: 0,
      results: emptyResults(),
      unlocked: 1,
      view: 'play',
      mapMode: 'real'
    };
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.results) || parsed.results.length !== D.LEVELS.length) {
        return base;
      }
      base.level = Math.max(0, Math.min(D.LEVELS.length - 1, Number(parsed.level) || 0));
      base.results = parsed.results.map(function (r) {
        return r === 'first' || r === 'retry' ? r : 'unplayed';
      });
      base.unlocked = Math.max(1, Math.min(D.LEVELS.length, Number(parsed.unlocked) || 1));
      base.view = (parsed.view === 'certificate' || parsed.view === 'cheatsheet') ? parsed.view : 'play';
      base.mapMode = parsed.mapMode === 'schematic' ? 'schematic' : 'real';
    } catch (e) {
      // ignore storage errors
    }
    return base;
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        level: state.level,
        results: state.results,
        unlocked: state.unlocked,
        view: state.view,
        mapMode: state.mapMode
      }));
    } catch (e) {
      // ignore storage errors
    }
  }

  function scoreOf(results) {
    return results.reduce(function (sum, r) {
      if (r === 'first') return sum + 10;
      if (r === 'retry') return sum + 5;
      return sum;
    }, 0);
  }

  function clearedCount(results) {
    return results.filter(function (r) { return r !== 'unplayed'; }).length;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var state = loadState();
  var stageState = {};
  var map = null;
  var stageLayer = null;
  var lastFitFn = null;

  var elMap = document.getElementById('tokyo-prep-map');
  var elSchematic = document.getElementById('tokyo-prep-schematic');
  var elModeReal = document.getElementById('tp-mode-real');
  var elModeSchematic = document.getElementById('tp-mode-schematic');
  var elMapReset = document.getElementById('tp-map-reset');
  var elMapCaption = document.getElementById('tp-map-caption');
  var elProgress = document.getElementById('tp-progress-pill');
  var elStepper = document.getElementById('tp-stepper');
  var elStageBody = document.getElementById('tp-stage-body');
  var elBtnCheat = document.getElementById('tp-btn-cheatsheet');
  var elBtnCert = document.getElementById('tp-btn-cert');
  var elBtnRestart = document.getElementById('tp-btn-restart');

  function initMap() {
    if (!window.ListmapMapCore || !window.L || !elMap) return;
    var minimalCoastTile = window.L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png',
      {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
        subdomains: 'abcd',
        maxZoom: 19
      }
    );
    map = window.ListmapMapCore.createMap('tokyo-prep-map', {
      center: [35.6852, 139.7528],
      zoom: 12,
      tileLayer: minimalCoastTile
    });
    stageLayer = window.L.layerGroup().addTo(map);
  }

  function setMapCaption(text) {
    if (elMapCaption) {
      elMapCaption.innerHTML = '<span>' + esc(text) + '</span>';
    }
  }

  function applyMapMode(mode) {
    state.mapMode = mode === 'schematic' ? 'schematic' : 'real';
    saveState();
    var isReal = state.mapMode === 'real';
    if (elMap) elMap.hidden = !isReal;
    if (elSchematic) elSchematic.hidden = isReal;
    if (elMapReset) elMapReset.hidden = !isReal;
    if (elModeReal) {
      elModeReal.classList.toggle('is-active', isReal);
      elModeReal.setAttribute('aria-pressed', String(isReal));
    }
    if (elModeSchematic) {
      elModeSchematic.classList.toggle('is-active', !isReal);
      elModeSchematic.setAttribute('aria-pressed', String(!isReal));
    }
    if (isReal && map) {
      setTimeout(function () {
        map.invalidateSize();
        if (typeof lastFitFn === 'function') lastFitFn();
      }, 40);
    }
  }

  function makePinIcon(label, variant, num) {
    var cls = 'tp-pin' + (variant ? ' tp-pin--' + variant : '');
    var numHtml = num != null ? '<span class="tp-pin__num">' + esc(num) + '</span>' : '';
    return window.L.divIcon({
      className: 'tp-pin-wrapper',
      html: '<div class="' + cls + '">' + numHtml + '<span>' + esc(label) + '</span></div>',
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
  }

  function addYamanoteLoop(weight) {
    if (!stageLayer || !window.L) return;
    window.L.polyline(D.GEO.yamanoteLoop, {
      color: '#2f855a',
      weight: weight || 4,
      opacity: 0.78
    }).addTo(stageLayer);
  }

  function addImperialPin() {
    if (!stageLayer || !window.L) return;
    window.L.marker([D.GEO.imperial.lat, D.GEO.imperial.lng], {
      icon: makePinIcon('皇居', 'imperial'),
      interactive: false
    }).addTo(stageLayer);
  }

  function fitPoints(points, padding, maxZoom) {
    if (!map || !window.L || !points.length) return;
    lastFitFn = function () {
      if (points.length === 1) {
        map.setView(points[0], maxZoom || 14, { animate: true });
      } else {
        map.fitBounds(points, { padding: padding || [34, 34], maxZoom: maxZoom || 14 });
      }
    };
    if (state.mapMode === 'real') lastFitFn();
  }

  function resetStageState(lvl) {
    var meta = getPoolMetaForLevel(lvl);
    var drawnQs = meta ? drawFromPool(meta.key, meta.pool, meta.count) : [];
    var eastPrompt = (lvl === 4 && D.EAST_PROMPTS) ? drawFromPool('eastMap', D.EAST_PROMPTS, 1)[0] : null;
    var outerPrompt = (lvl === 7 && D.OUTER_PROMPTS) ? drawFromPool('outerMap', D.OUTER_PROMPTS, 1)[0] : null;
    stageState = {
      lvl: lvl,
      mistakes: 0,
      solved: false,
      picked: null,
      idx: 0,
      wrongIds: [],
      step: 0,
      placed: {},
      wrongSlot: null,
      matched: {},
      selectedArea: null,
      wrongMsg: null,
      phase: 'cards',
      openId: lvl === 9 ? D.WEST_PLACES[0].id : (lvl === 10 ? D.EAST_PLACES[0].id : null),
      seen: lvl === 9 ? [D.WEST_PLACES[0].id] : (lvl === 10 ? [D.EAST_PLACES[0].id] : []),
      questions: drawnQs,
      poolSize: meta ? meta.pool.length : 0,
      mapPrompt: eastPrompt || outerPrompt
    };
  }

  function redrawCurrentStage(keepPhase) {
    var lvl = state.level;
    var prevPhase = stageState.phase;
    var prevSeen = stageState.seen ? stageState.seen.slice() : [];
    var prevOpen = stageState.openId;
    resetStageState(lvl);
    if (keepPhase && (lvl === 9 || lvl === 10)) {
      stageState.phase = prevPhase || 'quiz';
      stageState.seen = prevSeen;
      stageState.openId = prevOpen;
    }
    renderAll();
    scrollPanelTop();
  }

  function finishCurrentLevel(mistakes) {
    var status = mistakes === 0 ? 'first' : 'retry';
    var cur = state.results[state.level];
    if (cur === 'unplayed' || (cur === 'retry' && status === 'first')) {
      state.results[state.level] = status;
    }
    if (state.level + 2 > state.unlocked) {
      state.unlocked = Math.min(D.LEVELS.length, state.level + 2);
    }
    saveState();
    if (state.level + 1 < D.LEVELS.length) {
      state.level += 1;
      resetStageState(state.level);
      saveState();
      renderAll();
      scrollPanelTop();
    } else {
      state.view = 'certificate';
      saveState();
      renderAll();
      scrollPanelTop();
    }
  }

  function scrollPanelTop() {
    var panel = document.querySelector('.tp-panel');
    if (panel) panel.scrollTop = 0;
  }

  function goLevel(i) {
    if (i + 1 > state.unlocked && state.results[i] === 'unplayed') return;
    state.level = i;
    state.view = 'play';
    resetStageState(i);
    saveState();
    renderAll();
    scrollPanelTop();
  }

  function renderHud() {
    var cleared = clearedCount(state.results);
    var score = scoreOf(state.results);
    if (elProgress) {
      elProgress.textContent = '已過 ' + cleared + ' / ' + D.LEVELS.length + ' 關 · ' + score + ' 分';
    }
    if (elBtnCheat) {
      elBtnCheat.classList.toggle('is-active', state.view === 'cheatsheet');
    }
    if (elBtnCert) {
      elBtnCert.hidden = cleared < D.LEVELS.length;
      elBtnCert.classList.toggle('is-active', state.view === 'certificate');
    }
    if (!elStepper) return;
    var html = '';
    for (var i = 0; i < D.LEVELS.length; i++) {
      var res = state.results[i];
      var locked = (i + 1 > state.unlocked) && res === 'unplayed';
      var cls = 'tp-step-dot';
      if (state.view === 'play' && state.level === i) cls += ' is-current';
      if (res === 'first') cls += ' is-first';
      if (res === 'retry') cls += ' is-retry';
      var mark = res === 'first' ? '★' : (res === 'retry' ? '✓' : '');
      html += '<button type="button" class="' + cls + '" data-lvl="' + i + '"' +
        (locked ? ' disabled' : '') +
        ' title="第 ' + (i + 1) + ' 關：' + esc(D.LEVELS[i].title) + '">' +
        (i + 1) + mark + '</button>';
    }
    elStepper.innerHTML = html;
    elStepper.querySelectorAll('button[data-lvl]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        goLevel(Number(btn.getAttribute('data-lvl')));
      });
    });
  }

  // ========= SVG 示意圖產生器 =========
  function svgShell(inner, mode) {
    var bay = mode === 'outer'
      ? '<path d="M 196 298 Q 270 298 328 338 L 360 380 L 176 380 Z" fill="#d9eaf7" stroke="#9ec5e5" stroke-width="1"/>' +
        '<text x="288" y="368" font-size="11" fill="#3a6b94" font-weight="600">東京灣</text>'
      : '<path d="M 262 332 Q 312 328 360 348 L 360 380 L 244 380 Z" fill="#d9eaf7" stroke="#9ec5e5" stroke-width="1"/>' +
        '<text x="308" y="368" font-size="11" fill="#3a6b94" font-weight="600">東京灣</text>';

    var ring = mode === 'outer'
      ? '<circle cx="182" cy="188" r="40" fill="#e9f7ef" stroke="#2f855a" stroke-width="3"/>' +
        '<text x="182" y="192" text-anchor="middle" font-size="12" font-weight="700" fill="#1e5c3a">東京市區</text>'
      : '<ellipse cx="178" cy="198" rx="84" ry="102" fill="none" stroke="#2f855a" stroke-width="4.5" opacity="0.85"/>' +
        '<circle cx="180" cy="202" r="17" fill="#fef6e4" stroke="#b7791f" stroke-width="2"/>' +
        '<text x="180" y="206" text-anchor="middle" font-size="11" font-weight="700" fill="#744210">皇居</text>' +
        '<text x="178" y="88" text-anchor="middle" font-size="11" font-weight="700" fill="#2f855a">山手線</text>';

    var compass = '<g transform="translate(28, 30)">' +
      '<circle cx="0" cy="0" r="15" fill="#ffffff" stroke="#cfc8bc" stroke-width="1.2"/>' +
      '<path d="M 0 -10 L 4 0 L 0 -3 L -4 0 Z" fill="#c0392b"/>' +
      '<text x="0" y="10" text-anchor="middle" font-size="9" font-weight="700" fill="#52606d">北</text>' +
      '</g>';

    return '<svg viewBox="0 0 360 380" role="img" aria-label="東京概念示意圖">' +
      '<rect x="0" y="0" width="360" height="380" rx="14" fill="#faf8f2" stroke="#dfd9ce" stroke-width="1.5"/>' +
      bay + ring + inner + compass +
      '</svg>';
  }

  function renderSchematic(svgMarkup, bindHandlers) {
    if (!elSchematic) return;
    elSchematic.innerHTML = svgMarkup;
    if (typeof bindHandlers === 'function') bindHandlers(elSchematic);
  }

  // ========= 每一關的地圖＋示意圖同步 =========
  function updateMapForCurrentView() {
    if (stageLayer) stageLayer.clearLayers();

    if (state.view === 'certificate' || state.view === 'cheatsheet') {
      addYamanoteLoop(4);
      addImperialPin();
      Object.keys(D.GEO.hubs).forEach(function (k) {
        var h = D.GEO.hubs[k];
        window.L.marker([h.lat, h.lng], { icon: makePinIcon(h.name, 'yamanote') }).addTo(stageLayer);
      });
      fitPoints(D.GEO.yamanoteLoop, [26, 26], 12);
      setMapCaption('東京市區總覽：皇居居中、山手線環繞');
      var hubsSvg = D.STOPS.map(function (s) {
        return '<circle cx="' + s.x + '" cy="' + s.y + '" r="7" fill="#2f855a" stroke="#fff" stroke-width="2"/>' +
          '<text x="' + s.x + '" y="' + (s.y - 11) + '" text-anchor="middle" font-size="12" font-weight="700" fill="#1f2933">' + esc(s.label) + '</text>';
      }).join('');
      renderSchematic(svgShell(hubsSvg, 'overview'));
      return;
    }

    var lvl = state.level;

    // Level 1: 東西方位
    if (lvl === 0) {
      var westPoly = [[35.62, 139.66], [35.75, 139.66], [35.75, 139.7528], [35.62, 139.7528]];
      var eastPoly = [[35.62, 139.7528], [35.75, 139.7528], [35.75, 139.84], [35.62, 139.84]];
      var wColor = stageState.picked === 'west' ? '#c0392b' : '#2c5282';
      var eColor = stageState.solved ? '#237a4b' : '#b7791f';

      if (stageLayer) {
        var pw = window.L.polygon(westPoly, { color: wColor, weight: 2, fillOpacity: stageState.picked === 'west' ? 0.25 : 0.1 }).addTo(stageLayer);
        var pe = window.L.polygon(eastPoly, { color: eColor, weight: 2, fillOpacity: stageState.solved ? 0.25 : 0.12 }).addTo(stageLayer);
        pw.on('click', function () { handleLevel1Pick('west'); });
        pe.on('click', function () { handleLevel1Pick('east'); });
        addYamanoteLoop(4);
        addImperialPin();
        window.L.marker([35.688, 139.701], { icon: makePinIcon('西側（新宿・澀谷）', stageState.picked === 'west' ? 'wrong' : '') })
          .on('click', function () { handleLevel1Pick('west'); }).addTo(stageLayer);
        window.L.marker([35.706, 139.795], { icon: makePinIcon('東側（淺草・上野）', stageState.solved ? 'ok' : '') })
          .on('click', function () { handleLevel1Pick('east'); }).addTo(stageLayer);
        fitPoints([[35.64, 139.68], [35.74, 139.82]], [24, 24], 12);
      }
      setMapCaption('直接點地圖的東側或西側作答');

      var svg1 = D.SIDE_ZONES.map(function (z) {
        var fill = 'rgba(44,82,130,0.06)';
        var stroke = '#cfc8bc';
        if (z.id === 'west' && stageState.picked === 'west') { fill = 'rgba(192,57,43,0.16)'; stroke = '#c0392b'; }
        if (z.id === 'east' && stageState.solved) { fill = 'rgba(35,122,75,0.18)'; stroke = '#237a4b'; }
        return '<g class="tp-svg-click" data-pick="' + z.id + '" style="cursor:pointer">' +
          '<rect x="' + (z.x + 6) + '" y="14" width="' + (z.w - 12) + '" height="352" rx="12" fill="' + fill + '" stroke="' + stroke + '" stroke-width="2" stroke-dasharray="6 4"/>' +
          '<text x="' + (z.x + z.w / 2) + '" y="48" text-anchor="middle" font-size="16" font-weight="700" fill="#1f2933">' + esc(z.name) + '</text>' +
          '<text x="' + (z.x + z.w / 2) + '" y="68" text-anchor="middle" font-size="11.5" fill="#52606d">' + (z.id === 'west' ? '新宿・澀谷' : '淺草・上野') + '</text>' +
          '</g>';
      }).join('');
      renderSchematic(svgShell(svg1, 'overview'), function (root) {
        root.querySelectorAll('[data-pick]').forEach(function (g) {
          g.addEventListener('click', function () { handleLevel1Pick(g.getAttribute('data-pick')); });
        });
      });
      return;
    }

    // Level 2: 山手線四大樞紐歸位
    if (lvl === 1) {
      var order = ['tokyo', 'ueno', 'shinjuku', 'shibuya'];
      var currentHubId = order[stageState.step];
      if (stageLayer) {
        addYamanoteLoop(5);
        addImperialPin();
        Object.keys(D.GEO.hubs).forEach(function (id) {
          var h = D.GEO.hubs[id];
          var placedId = stageState.placed[h.slot];
          var label = placedId ? D.GEO.hubs[placedId].name + ' ✓' : '空位：' + h.slot;
          var variant = placedId ? 'ok' : (stageState.wrongSlot === h.slot ? 'wrong' : 'slot');
          window.L.marker([h.lat, h.lng], { icon: makePinIcon(label, variant) })
            .on('click', function () { handleLevel2Slot(h.slot); })
            .addTo(stageLayer);
        });
        fitPoints(D.GEO.yamanoteLoop, [36, 36], 12);
      }
      setMapCaption(stageState.solved ? '四大樞紐全數歸位！' : '點地圖上的方位空位放置「' + D.GEO.hubs[currentHubId].name + '」');

      var svg2 = D.SLOT_LIST.map(function (slot) {
        var placedId = stageState.placed[slot.key];
        var label = placedId ? D.GEO.hubs[placedId].name : slot.key;
        var fill = placedId ? '#237a4b' : (stageState.wrongSlot === slot.key ? '#c0392b' : '#ffffff');
        var textFill = (placedId || stageState.wrongSlot === slot.key) ? '#ffffff' : '#2c5282';
        return '<g data-slot="' + esc(slot.key) + '" style="cursor:pointer">' +
          '<rect x="' + (slot.cx - 42) + '" y="' + (slot.cy - 18) + '" width="84" height="36" rx="18" fill="' + fill + '" stroke="#2c5282" stroke-width="2" stroke-dasharray="' + (placedId ? 'none' : '5 3') + '"/>' +
          '<text x="' + slot.cx + '" y="' + (slot.cy + 5) + '" text-anchor="middle" font-size="13" font-weight="700" fill="' + textFill + '">' + esc(label) + '</text>' +
          '</g>';
      }).join('');
      renderSchematic(svgShell(svg2, 'hubs'), function (root) {
        root.querySelectorAll('[data-slot]').forEach(function (g) {
          g.addEventListener('click', function () { handleLevel2Slot(g.getAttribute('data-slot')); });
        });
      });
      return;
    }

    // Level 3: 成田與羽田機場
    if (lvl === 2) {
      var curApQ = (stageState.questions && stageState.questions[stageState.idx]) || D.AIRPORT_QS[0];
      var isNarita = curApQ && ((curApQ.scenario || '') + (curApQ.prompt || '')).indexOf('成田') !== -1 && ((curApQ.scenario || '') + (curApQ.prompt || '')).indexOf('羽田') === -1;
      var ap = D.GEO.airports;
      if (stageLayer) {
        addYamanoteLoop(3);
        if (!isNarita) {
          window.L.polyline([[ap.haneda.lat, ap.haneda.lng], [ap.shinagawa.lat, ap.shinagawa.lng]], { color: '#c0392b', weight: 3.5, dashArray: '7 5' }).addTo(stageLayer);
          window.L.polyline([[ap.haneda.lat, ap.haneda.lng], [ap.hamamatsucho.lat, ap.hamamatsucho.lng]], { color: '#2c5282', weight: 3.5, dashArray: '7 5' }).addTo(stageLayer);
          window.L.marker([ap.haneda.lat, ap.haneda.lng], { icon: makePinIcon('羽田機場（南邊）', 'active') }).addTo(stageLayer);
          window.L.marker([ap.shinagawa.lat, ap.shinagawa.lng], { icon: makePinIcon('品川・京急線', 'yamanote') }).addTo(stageLayer);
          window.L.marker([ap.hamamatsucho.lat, ap.hamamatsucho.lng], { icon: makePinIcon('濱松町・單軌', '') }).addTo(stageLayer);
          fitPoints([[ap.haneda.lat, ap.haneda.lng], [35.6812, 139.7671]], [40, 40], 12);
          setMapCaption('羽田機場位在東京南邊東京灣旁');
        } else {
          window.L.polyline([[ap.narita.lat, ap.narita.lng], [ap.ueno.lat, ap.ueno.lng]], { color: '#2c5282', weight: 3.5, dashArray: '7 5' }).addTo(stageLayer);
          window.L.polyline([[ap.narita.lat, ap.narita.lng], [ap.tokyo.lat, ap.tokyo.lng]], { color: '#c0392b', weight: 3.5, dashArray: '7 5' }).addTo(stageLayer);
          window.L.marker([ap.narita.lat, ap.narita.lng], { icon: makePinIcon('成田機場（東邊千葉）', 'active') }).addTo(stageLayer);
          window.L.marker([ap.ueno.lat, ap.ueno.lng], { icon: makePinIcon('上野・Skyliner', 'yamanote') }).addTo(stageLayer);
          window.L.marker([ap.tokyo.lat, ap.tokyo.lng], { icon: makePinIcon('東京車站・成田特快', '') }).addTo(stageLayer);
          fitPoints([[ap.narita.lat, ap.narita.lng], [ap.tokyo.lat, ap.tokyo.lng]], [40, 40], 10);
          setMapCaption('成田機場位在東京東邊的千葉縣');
        }
      }
      var svg3 = !isNarita
        ? '<line x1="182" y1="228" x2="182" y2="322" stroke="#c0392b" stroke-width="3" stroke-dasharray="6 4"/>' +
          '<rect x="112" y="318" width="140" height="34" rx="17" fill="#2c5282"/>' +
          '<text x="182" y="340" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">羽田機場（南・20-30分）</text>'
        : '<line x1="220" y1="188" x2="275" y2="188" stroke="#2c5282" stroke-width="3" stroke-dasharray="6 4"/>' +
          '<rect x="234" y="168" width="118" height="40" rx="12" fill="#2c5282"/>' +
          '<text x="293" y="186" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">成田機場（千葉）</text>' +
          '<text x="293" y="201" text-anchor="middle" font-size="10.5" fill="#dce9f7">東邊・40-60分</text>';
      renderSchematic(svgShell(svg3, 'outer'));
      return;
    }

    // Level 4: 西側四大名區
    if (lvl === 3) {
      var pts4 = [];
      if (stageLayer) {
        addYamanoteLoop(4);
        D.WEST_AREAS.forEach(function (a) {
          var g = D.GEO.westAreas[a.id];
          pts4.push([g.lat, g.lng]);
          var isMatched = !!stageState.matched[a.id];
          var isFocus = stageState.selectedArea === a.id || stageState.focusId === a.id;
          var variant = isMatched ? 'ok' : (isFocus ? 'active' : 'yamanote');
          window.L.marker([g.lat, g.lng], { icon: makePinIcon(a.name, variant) })
            .on('click', function () {
              if (!stageState.matched[a.id]) {
                stageState.selectedArea = a.id;
                stageState.focusId = a.id;
                renderAll();
              }
            }).addTo(stageLayer);
        });
        fitPoints(pts4, [45, 45], 14);
      }
      setMapCaption('山手線西側四大名區：由北到南新宿→原宿→表參道→澀谷');
      var coords4 = {
        shinjuku: [96, 175], harajuku: [108, 218], omotesando: [138, 248], shibuya: [112, 282]
      };
      var svg4 = D.WEST_AREAS.map(function (a) {
        var c = coords4[a.id];
        var fill = stageState.matched[a.id] ? '#237a4b' : (stageState.selectedArea === a.id ? '#2c5282' : '#ffffff');
        var tf = (stageState.matched[a.id] || stageState.selectedArea === a.id) ? '#ffffff' : '#1f2933';
        return '<rect x="' + (c[0] - 34) + '" y="' + (c[1] - 15) + '" width="68" height="30" rx="15" fill="' + fill + '" stroke="#2c5282" stroke-width="2"/>' +
          '<text x="' + c[0] + '" y="' + (c[1] + 5) + '" text-anchor="middle" font-size="12.5" font-weight="700" fill="' + tf + '">' + esc(a.name) + '</text>';
      }).join('');
      renderSchematic(svgShell(svg4, 'overview'));
      return;
    }

    // Level 5: 東側下町尋寶
    if (lvl === 4) {
      var pts5 = [];
      if (stageLayer) {
        addYamanoteLoop(4);
        D.EAST_SPOTS.forEach(function (s) {
          var g = D.GEO.eastSpots[s.id];
          pts5.push([g.lat, g.lng]);
          var variant = '';
          if (stageState.solved && s.id === 'asakusa') variant = 'ok';
          else if (stageState.picked === s.id && !stageState.solved) variant = 'wrong';
          window.L.marker([g.lat, g.lng], { icon: makePinIcon(s.label, variant) })
            .on('click', function () { handleLevel5Pick(s.id); })
            .addTo(stageLayer);
        });
        fitPoints(pts5, [42, 42], 13);
      }
      setMapCaption('點地圖上的東側五個地點，找出雷門與淺草寺');
      var svg5 = D.EAST_SPOTS.map(function (s) {
        var fill = '#ffffff';
        var tf = '#1f2933';
        if (stageState.solved && s.id === 'asakusa') { fill = '#237a4b'; tf = '#ffffff'; }
        else if (stageState.picked === s.id && !stageState.solved) { fill = '#c0392b'; tf = '#ffffff'; }
        return '<g data-east="' + esc(s.id) + '" style="cursor:pointer">' +
          '<circle cx="' + s.x + '" cy="' + s.y + '" r="10" fill="' + fill + '" stroke="#2c5282" stroke-width="2.2"/>' +
          '<text x="' + (s.x + (s.dx || 0)) + '" y="' + (s.y + (s.dy || -14)) + '" text-anchor="' + (s.anchor || 'middle') + '" font-size="12.5" font-weight="700" fill="' + (fill === '#ffffff' ? '#1f2933' : fill) + '">' + esc(s.label) + '</text>' +
          '</g>';
      }).join('');
      renderSchematic(svgShell(svg5, 'east'), function (root) {
        root.querySelectorAll('[data-east]').forEach(function (g) {
          g.addEventListener('click', function () { handleLevel5Pick(g.getAttribute('data-east')); });
        });
      });
      return;
    }

    // Level 6: 電車與交通卡
    if (lvl === 5) {
      if (stageLayer) {
        addYamanoteLoop(5);
        addImperialPin();
        Object.keys(D.GEO.hubs).forEach(function (k) {
          var h = D.GEO.hubs[k];
          window.L.marker([h.lat, h.lng], { icon: makePinIcon(h.name, 'yamanote') }).addTo(stageLayer);
        });
        fitPoints(D.GEO.yamanoteLoop, [32, 32], 12);
      }
      setMapCaption('JR 山手線環狀線＋東京地鐵與都營地下鐵交織市區');
      var svg6 = '<rect x="82" y="138" width="196" height="44" rx="10" fill="#ffffff" stroke="#2f855a" stroke-width="1.8"/>' +
        '<text x="180" y="158" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1e5c3a">JR・Tokyo Metro・都營地下鐵</text>' +
        '<text x="180" y="174" text-anchor="middle" font-size="11" fill="#52606d">Suica / PASMO 大多通用</text>';
      renderSchematic(svgShell(svg6, 'overview'));
      return;
    }

    // Level 7: 一日順路排行程
    if (lvl === 6) {
      var activeRouteId = stageState.picked || 'west';
      var routePts = D.GEO.routes[activeRouteId];
      var isGood = activeRouteId === 'west';
      if (stageLayer) {
        addYamanoteLoop(3);
        if (stageState.picked) {
          var latlngs = routePts.map(function (p) { return [p.lat, p.lng]; });
          window.L.polyline(latlngs, {
            color: isGood ? '#237a4b' : '#c0392b',
            weight: 4.5,
            dashArray: isGood ? null : '8 6'
          }).addTo(stageLayer);
          routePts.forEach(function (p, i) {
            window.L.marker([p.lat, p.lng], {
              icon: makePinIcon(p.name, isGood ? 'ok' : 'wrong', i + 1)
            }).addTo(stageLayer);
          });
          fitPoints(latlngs, [44, 44], 13);
          setMapCaption(isGood ? '順路！由北往南一路都在西側' : '這條路線在東西兩側來回折返');
        } else {
          Object.keys(D.GEO.hubs).forEach(function (k) {
            var h = D.GEO.hubs[k];
            window.L.marker([h.lat, h.lng], { icon: makePinIcon(h.name, '') }).addTo(stageLayer);
          });
          fitPoints(D.GEO.yamanoteLoop, [32, 32], 12);
          setMapCaption('點選下方路線，在地圖上比較哪條最順路');
        }
      }
      var sMap7 = {
        '明治神宮': [102, 206], '原宿': [108, 232], '表參道': [132, 256], '澀谷': [114, 286],
        '淺草': [296, 112], '上野': [214, 120], '新宿': [96, 176], '銀座': [242, 276], '秋葉原': [248, 172]
      };
      var svg7 = '';
      if (stageState.picked) {
        var r = D.ROUTES.find(function (x) { return x.id === stageState.picked; });
        var ptsStr = r.stops.map(function (st) { return sMap7[st].join(','); }).join(' ');
        svg7 += '<polyline points="' + ptsStr + '" fill="none" stroke="' + (isGood ? '#237a4b' : '#c0392b') + '" stroke-width="4"' + (isGood ? '' : ' stroke-dasharray="7 5"') + '/>';
        r.stops.forEach(function (st, idx) {
          var xy = sMap7[st];
          svg7 += '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="10" fill="' + (isGood ? '#237a4b' : '#c0392b') + '"/>' +
            '<text x="' + xy[0] + '" y="' + (xy[1] + 4) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">' + (idx + 1) + '</text>' +
            '<text x="' + xy[0] + '" y="' + (xy[1] - 13) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1f2933">' + esc(st) + '</text>';
        });
      }
      renderSchematic(svgShell(svg7, 'overview'));
      return;
    }

    // Level 8: 東京灣與近郊一日遊
    if (lvl === 7) {
      var pts8 = [[35.6852, 139.7528]];
      if (stageLayer) {
        window.L.marker([35.6852, 139.7528], { icon: makePinIcon('東京市區', 'imperial') }).addTo(stageLayer);
        Object.keys(D.GEO.outer).forEach(function (id) {
          var o = D.GEO.outer[id];
          pts8.push([o.lat, o.lng]);
          var variant = '';
          if (stageState.solved && id === 'fuji') variant = 'ok';
          else if (stageState.picked === id && !stageState.solved) variant = 'wrong';
          window.L.marker([o.lat, o.lng], { icon: makePinIcon(o.name, variant) })
            .on('click', function () { handleLevel8Pick(id); })
            .addTo(stageLayer);
        });
        fitPoints(pts8, [34, 34], 9);
      }
      setMapCaption('點地圖上的近郊方向，找出看富士山的一日遊去處');
      var svg8 = D.OUTER_ZONES.map(function (z) {
        var fill = '#ffffff';
        var stroke = '#2c5282';
        var tf = '#1f2933';
        if (stageState.solved && z.id === 'fuji') { fill = '#237a4b'; stroke = '#237a4b'; tf = '#ffffff'; }
        else if (stageState.picked === z.id && !stageState.solved) { fill = '#c0392b'; stroke = '#c0392b'; tf = '#ffffff'; }
        return '<g data-outer="' + esc(z.id) + '" style="cursor:pointer">' +
          '<rect x="' + z.x + '" y="' + z.y + '" width="' + z.w + '" height="' + z.h + '" rx="12" fill="' + fill + '" stroke="' + stroke + '" stroke-width="2"/>' +
          '<text x="' + (z.x + z.w / 2) + '" y="' + (z.y + z.h / 2 + 4) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="' + tf + '">' + esc(z.name) + '</text>' +
          '</g>';
      }).join('');
      renderSchematic(svgShell(svg8, 'outer'), function (root) {
        root.querySelectorAll('[data-outer]').forEach(function (g) {
          g.addEventListener('click', function () { handleLevel8Pick(g.getAttribute('data-outer')); });
        });
      });
      return;
    }

    // Level 9: 街頭生存小常識
    if (lvl === 8) {
      if (stageLayer) {
        addYamanoteLoop(4);
        var mPts = [
          { name: '澀谷（電扶梯靠左）', lat: 35.6595, lng: 139.7004 },
          { name: '東京車站（車廂安靜）', lat: 35.6812, lng: 139.7671 },
          { name: '銀座（不收小費）', lat: 35.6717, lng: 139.7649 }
        ];
        mPts.forEach(function (p, i) {
          window.L.marker([p.lat, p.lng], {
            icon: makePinIcon(p.name, stageState.idx === i ? 'active' : '')
          }).addTo(stageLayer);
        });
        fitPoints(mPts.map(function (p) { return [p.lat, p.lng]; }), [44, 44], 13);
      }
      setMapCaption('東京街頭與電車禮儀小常識');
      var svg9 = '<rect x="74" y="138" width="212" height="62" rx="12" fill="#ffffff" stroke="#2c5282" stroke-width="1.8"/>' +
        '<text x="180" y="160" text-anchor="middle" font-size="13" font-weight="700" fill="#1f2933">東京街頭三原則</text>' +
        '<text x="180" y="180" text-anchor="middle" font-size="11.5" fill="#52606d">電扶梯靠左 · 車廂安靜 · 不收小費</text>';
      renderSchematic(svgShell(svg9, 'overview'));
      return;
    }

    // Level 10 & 11: 名點圖鑑（西半部 8 點 / 東半部 8 點）
    if (lvl === 9 || lvl === 10) {
      var places = lvl === 9 ? D.WEST_PLACES : D.EAST_PLACES;
      var qs = stageState.questions;
      var highlightId = stageState.phase === 'cards'
        ? stageState.openId
        : (stageState.solved ? qs[stageState.idx].correctId : null);

      if (stageLayer) {
        addYamanoteLoop(3.5);
        var ptsP = [];
        var focusPt = null;
        places.forEach(function (p) {
          ptsP.push([p.lat, p.lng]);
          var isHi = p.id === highlightId;
          if (isHi) focusPt = [p.lat, p.lng];
          var isSeen = stageState.seen.indexOf(p.id) !== -1;
          var variant = isHi ? 'active' : (isSeen ? 'ok' : '');
          window.L.marker([p.lat, p.lng], {
            icon: makePinIcon(p.name, variant),
            zIndexOffset: isHi ? 500 : 0
          }).on('click', function () {
            if (stageState.phase === 'cards') {
              openPlaceCard(p.id);
            }
          }).addTo(stageLayer);
        });
        if (focusPt) {
          fitPoints([focusPt], [40, 40], 14);
        } else {
          fitPoints(ptsP, [40, 40], 13);
        }
      }
      var activePlace = places.find(function (p) { return p.id === highlightId; });
      setMapCaption(activePlace
        ? '目前聚焦：' + activePlace.name + '（' + activePlace.where + '）'
        : '點選下方圖鑑卡或地圖標記，聚焦每個東京名點');

      var svgP = places.map(function (p) {
        var isHi = p.id === highlightId;
        var isSeen = stageState.seen.indexOf(p.id) !== -1;
        var fill = isHi ? '#2c5282' : (isSeen ? '#237a4b' : '#ffffff');
        var stroke = isHi ? '#1e3a5f' : '#2c5282';
        return '<g data-place="' + esc(p.id) + '" style="cursor:pointer">' +
          '<circle cx="' + p.sx + '" cy="' + p.sy + '" r="' + (isHi ? 9 : 6.5) + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="2"/>' +
          '<text x="' + p.sx + '" y="' + (p.sy - 11) + '" text-anchor="middle" font-size="' + (isHi ? 12.5 : 10.5) + '" font-weight="' + (isHi ? 700 : 600) + '" fill="' + (isHi ? '#1e3a5f' : '#1f2933') + '">' + esc(p.name) + '</text>' +
          '</g>';
      }).join('');
      renderSchematic(svgShell(svgP, 'overview'), function (root) {
        root.querySelectorAll('[data-place]').forEach(function (g) {
          g.addEventListener('click', function () {
            if (stageState.phase === 'cards') openPlaceCard(g.getAttribute('data-place'));
          });
        });
      });
      return;
    }

    // Level 12: 總驗收
    if (lvl === 11) {
      if (stageLayer) {
        addYamanoteLoop(3.5);
        if (stageState.idx === 0) {
          var u = D.GEO.airports.ueno;
          var n = D.GEO.airports.narita;
          window.L.polyline([[u.lat, u.lng], [n.lat, n.lng]], { color: '#2c5282', weight: 4, dashArray: '7 5' }).addTo(stageLayer);
          window.L.marker([u.lat, u.lng], { icon: makePinIcon('上野（住處）', 'active') }).addTo(stageLayer);
          window.L.marker([n.lat, n.lng], { icon: makePinIcon('成田機場', 'ok') }).addTo(stageLayer);
          fitPoints([[u.lat, u.lng], [n.lat, n.lng]], [42, 42], 10);
          setMapCaption('總驗收 1/3：從上野出發前往成田機場');
        } else if (stageState.idx === 1) {
          var wRoute = D.GEO.routes.west;
          window.L.polyline(wRoute.map(function (p) { return [p.lat, p.lng]; }), { color: '#237a4b', weight: 4.5 }).addTo(stageLayer);
          wRoute.forEach(function (p, i) {
            window.L.marker([p.lat, p.lng], { icon: makePinIcon(p.name, 'active', i + 1) }).addTo(stageLayer);
          });
          fitPoints(wRoute.map(function (p) { return [p.lat, p.lng]; }), [44, 44], 14);
          setMapCaption('總驗收 2/3：西側半日順路行程');
        } else {
          var asakusa = D.GEO.eastSpots.asakusa;
          var ginza = D.GEO.eastSpots.ginza;
          window.L.marker([asakusa.lat, asakusa.lng], { icon: makePinIcon('淺草（雷門・淺草寺）', 'active') }).addTo(stageLayer);
          window.L.marker([ginza.lat, ginza.lng], { icon: makePinIcon('銀座', 'active') }).addTo(stageLayer);
          addImperialPin();
          fitPoints([[asakusa.lat, asakusa.lng], [ginza.lat, ginza.lng], [D.GEO.imperial.lat, D.GEO.imperial.lng]], [44, 44], 13);
          setMapCaption('總驗收 3/3：淺草與銀座位在皇居哪一側？');
        }
      }
      var svg12 = '<text x="180" y="34" text-anchor="middle" font-size="14" font-weight="700" fill="#2c5282">總驗收 第 ' + (stageState.idx + 1) + ' / ' + ((stageState.questions && stageState.questions.length) || 5) + ' 題</text>';
      renderSchematic(svgShell(svg12, 'overview'));
    }
  }

  // ========= 各關卡互動處理 =========
  function handleLevel1Pick(id) {
    if (stageState.solved) return;
    stageState.picked = id;
    if (id === 'east') stageState.solved = true;
    else stageState.mistakes += 1;
    renderAll();
  }

  function handleLevel2Slot(slotKey) {
    if (stageState.solved) return;
    var order = ['tokyo', 'ueno', 'shinjuku', 'shibuya'];
    var slotOf = { tokyo: '東', ueno: '北', shinjuku: '西', shibuya: '西南' };
    var currentId = order[stageState.step];
    if (slotOf[currentId] === slotKey) {
      stageState.placed[slotKey] = currentId;
      stageState.wrongSlot = null;
      if (stageState.step + 1 >= order.length) {
        stageState.solved = true;
      } else {
        stageState.step += 1;
      }
    } else {
      stageState.wrongSlot = slotKey;
      stageState.mistakes += 1;
    }
    renderAll();
  }

  function handleLevel5Pick(id) {
    if (stageState.solved) return;
    stageState.picked = id;
    var target5 = (stageState.mapPrompt && stageState.mapPrompt.targetId) || 'asakusa';
    if (id === target5) stageState.solved = true;
    else stageState.mistakes += 1;
    renderAll();
  }

  function handleLevel8Pick(id) {
    if (stageState.solved) return;
    stageState.picked = id;
    var target8 = (stageState.mapPrompt && stageState.mapPrompt.targetId) || 'fuji';
    if (id === target8) stageState.solved = true;
    else stageState.mistakes += 1;
    renderAll();
  }

  function openPlaceCard(id) {
    stageState.openId = id;
    if (stageState.seen.indexOf(id) === -1) stageState.seen.push(id);
    renderAll();
  }

  // ========= 渲染互動面板 =========
  function renderChoiceBlock(questions, finishLabel) {
    var q = questions[stageState.idx];
    var totalBank = (D.CITY_META && D.CITY_META.totalQuizBank) || 80;
    var poolSz = stageState.poolSize || questions.length;
    var html = '<div class="tp-card">';
    html += '<div class="tp-bank-bar">' +
      '<span class="tp-bank-info">第 ' + (stageState.idx + 1) + ' / ' + questions.length + ' 題 · 本關題庫 ' + poolSz + ' 題（總題庫 ' + totalBank + ' 題）</span>' +
      '<button type="button" class="tp-redraw-btn" id="tp-redraw-stage">換一批新題目</button>' +
      '</div>';
    if (q.scenario) html += '<p class="tp-scenario">' + esc(q.scenario) + '</p>';
    html += '<p class="tp-prompt">' + esc(q.prompt) + '</p>';
    html += '<div class="tp-options">';
    q.options.forEach(function (opt) {
      var isCorrect = stageState.solved && opt.id === q.correctId;
      var isWrong = stageState.wrongIds.indexOf(opt.id) !== -1;
      var cls = 'tp-opt-btn' + (isCorrect ? ' is-correct' : (isWrong ? ' is-wrong' : ''));
      html += '<button type="button" class="' + cls + '" data-opt="' + esc(opt.id) + '"' +
        ((stageState.solved || isWrong) ? ' disabled' : '') + '>' +
        esc(opt.label) +
        ((isWrong || isCorrect) ? '<span class="tp-opt-note">' + esc(opt.note) + '</span>' : '') +
        '</button>';
    });
    html += '</div>';

    if (stageState.solved) {
      html += '<div class="tp-feedback tp-feedback--ok">' +
        '<div class="tp-feedback-title">答對了！</div>' +
        '<div>' + esc(q.explain) + '</div></div>';
      var isLast = stageState.idx + 1 >= questions.length;
      html += '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-choice-next">' +
        esc(isLast ? (finishLabel || '完成本關 →') : '下一題 →') + '</button></div>';
    }
    html += '</div>';
    return html;
  }

  function bindChoiceBlock(questions) {
    var redrawBtn = document.getElementById('tp-redraw-stage');
    if (redrawBtn) {
      redrawBtn.addEventListener('click', function () {
        redrawCurrentStage(true);
      });
    }
    elStageBody.querySelectorAll('button[data-opt]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (stageState.solved) return;
        var id = btn.getAttribute('data-opt');
        var q = questions[stageState.idx];
        stageState.picked = id;
        if (id === q.correctId) {
          stageState.solved = true;
        } else {
          stageState.mistakes += 1;
          if (stageState.wrongIds.indexOf(id) === -1) stageState.wrongIds.push(id);
        }
        renderAll();
      });
    });
    var nextBtn = document.getElementById('tp-choice-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (stageState.idx + 1 < questions.length) {
          stageState.idx += 1;
          stageState.picked = null;
          stageState.wrongIds = [];
          stageState.solved = false;
          renderAll();
        } else {
          finishCurrentLevel(stageState.mistakes);
        }
      });
    }
  }

  function renderPlayView() {
    var lvl = state.level;
    var info = D.LEVELS[lvl];
    var aiNotice = (D.CITY_META && D.CITY_META.artNotice) || '人工智慧繪製插畫，非實地寫生';
    var html = '<div class="tp-stage-head">' +
      '<div class="tp-stage-meta"><span>第 ' + (lvl + 1) + ' / ' + D.LEVELS.length + ' 關</span><span class="tp-badge">' + esc(info.play) + '</span></div>' +
      '<h2 class="tp-stage-title">' + esc(info.title) + '</h2>' +
      '</div>';
    if (info.image && !((lvl === 9 || lvl === 10) && stageState.phase === 'cards')) {
      html += '<figure class="tp-stage-art">' +
        '<img src="' + esc(info.image) + '" alt="' + esc(info.imageAlt || info.title) + '" loading="lazy">' +
        '<figcaption class="tp-ai-note">' + esc(aiNotice) + '</figcaption>' +
        '</figure>';
    }

    // Level 1
    if (lvl === 0) {
      html += '<div class="tp-card">' +
        '<p class="tp-prompt">傳統老街下町（淺草、上野）在山手線的哪一側？</p>' +
        '<p class="tp-subhint">可以直接點上方地圖／示意圖的東側或西側，也可以點下面按鈕。</p>' +
        '<div class="tp-options tp-options--grid2">' +
        '<button type="button" class="tp-opt-btn' + (stageState.picked === 'west' ? ' is-wrong' : '') + '" data-l1="west"' + (stageState.solved ? ' disabled' : '') + '>西側（新宿・澀谷）</button>' +
        '<button type="button" class="tp-opt-btn' + (stageState.solved ? ' is-correct' : '') + '" data-l1="east"' + (stageState.solved ? ' disabled' : '') + '>東側（淺草・上野）</button>' +
        '</div>';
      if (stageState.picked === 'west' && !stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">西側不是下町</div>西側是新宿、澀谷這一帶，比較新。下町在另一側，再點一次。</div>';
      }
      if (stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">對，在東側！</div>皇居大約在中間。東側是淺草、上野這些傳統老街，西側是新宿、澀谷這些比較新的街區。先記住「皇居居中、東舊西新」，後面的關卡都會用到。</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 2 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      elStageBody.querySelectorAll('[data-l1]').forEach(function (b) {
        b.addEventListener('click', function () { handleLevel1Pick(b.getAttribute('data-l1')); });
      });
      var n1 = document.getElementById('tp-next-lvl');
      if (n1) n1.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 2
    if (lvl === 1) {
      var order = ['tokyo', 'ueno', 'shinjuku', 'shibuya'];
      var currentId = order[stageState.step];
      html += '<div class="tp-card">';
      if (!stageState.solved) {
        html += '<p class="tp-prompt">把「' + esc(D.GEO.hubs[currentId].name) + '」放進正確的山手線方位（第 ' + (stageState.step + 1) + ' / 4 站）</p>' +
          '<p class="tp-subhint">可直接點地圖上的虛線空位，或點下方四個方位按鈕。</p>' +
          '<div class="tp-options tp-options--grid2">';
        ['東', '北', '西', '西南'].forEach(function (sk) {
          var placedId = stageState.placed[sk];
          var cls = 'tp-opt-btn' + (placedId ? ' is-correct' : (stageState.wrongSlot === sk ? ' is-wrong' : ''));
          html += '<button type="button" class="' + cls + '" data-l2="' + sk + '"' + (placedId ? ' disabled' : '') + '>' +
            sk + (placedId ? '：' + esc(D.GEO.hubs[placedId].name) + ' ✓' : '（空位）') + '</button>';
        });
        html += '</div>';
        if (stageState.wrongSlot) {
          html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">方位不對喔</div>想想看：東京車站在東邊、上野在北邊、新宿在西邊、澀谷在西南邊。再試一次！</div>';
        }
      } else {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">四大樞紐全部歸位！</div>' +
          '東：東京車站 · 北：上野 · 西：新宿 · 西南：澀谷。把這四個大站記在山手線環上，之後找路就很有方向感。</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 3 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      elStageBody.querySelectorAll('[data-l2]').forEach(function (b) {
        b.addEventListener('click', function () { handleLevel2Slot(b.getAttribute('data-l2')); });
      });
      var n2 = document.getElementById('tp-next-lvl');
      if (n2) n2.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 3: 機場
    if (lvl === 2) {
      html += renderChoiceBlock(stageState.questions, '完成本關，前往第 4 關 →');
      elStageBody.innerHTML = html;
      bindChoiceBlock(stageState.questions);
      return;
    }

    // Level 4: 西側四區配對
    if (lvl === 3) {
      var descOrder = [D.WEST_AREAS[1], D.WEST_AREAS[3], D.WEST_AREAS[0], D.WEST_AREAS[2]];
      html += '<div class="tp-card">' +
        '<p class="tp-prompt">先把西側四個街區，配對到對應的特色描述</p>' +
        '<p class="tp-subhint">先點一個地名（上方地圖會聚焦該區），再點它對應的特色。</p>' +
        '<div class="tp-match-grid">';
      D.WEST_AREAS.forEach(function (a) {
        var matched = !!stageState.matched[a.id];
        var sel = stageState.selectedArea === a.id;
        html += '<button type="button" class="tp-match-item' + (matched ? ' is-matched' : (sel ? ' is-selected' : '')) + '" data-area="' + a.id + '"' + (matched ? ' disabled' : '') + '>' +
          esc(a.name) + (matched ? ' ✓' : '') + '</button>';
      });
      html += '</div><div class="tp-options">';
      descOrder.forEach(function (a) {
        var matched = !!stageState.matched[a.id];
        html += '<button type="button" class="tp-opt-btn' + (matched ? ' is-correct' : '') + '" data-desc="' + a.id + '"' + (matched ? ' disabled' : '') + '>' +
          esc(a.desc) + (matched ? '<span class="tp-opt-note">→ ' + esc(a.name) + '：' + esc(a.note) + '</span>' : '') + '</button>';
      });
      html += '</div>';
      if (stageState.wrongMsg) {
        html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">這組還沒對上</div>' + esc(stageState.wrongMsg) + '</div>';
      }
      if (stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">西側四大名區全數配對完成！</div>由北往南依序是新宿 → 原宿 → 表參道 → 澀谷，排在同一天非常順。</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 5 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      elStageBody.querySelectorAll('[data-area]').forEach(function (b) {
        b.addEventListener('click', function () {
          stageState.selectedArea = b.getAttribute('data-area');
          stageState.focusId = stageState.selectedArea;
          stageState.wrongMsg = null;
          renderAll();
        });
      });
      elStageBody.querySelectorAll('[data-desc]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!stageState.selectedArea) {
            stageState.wrongMsg = '請先點選上面的任一個地名，再點對應的特色。';
            renderAll();
            return;
          }
          var targetId = b.getAttribute('data-desc');
          if (stageState.selectedArea === targetId) {
            stageState.matched[targetId] = true;
            stageState.selectedArea = null;
            stageState.wrongMsg = null;
            if (Object.keys(stageState.matched).length === D.WEST_AREAS.length) {
              stageState.solved = true;
            }
          } else {
            stageState.mistakes += 1;
            var pickedObj = D.WEST_AREAS.find(function (x) { return x.id === stageState.selectedArea; });
            stageState.wrongMsg = pickedObj.name + '的特色不是這個，再試看看！';
          }
          renderAll();
        });
      });
      var n4 = document.getElementById('tp-next-lvl');
      if (n4) n4.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 5: 東側下町
    if (lvl === 4) {
      var p5 = stageState.mapPrompt || D.EAST_PROMPTS[0];
      html += '<div class="tp-card">' +
        '<div class="tp-bank-bar">' +
        '<span class="tp-bank-info">東側尋寶題庫（共 ' + D.EAST_PROMPTS.length + ' 題隨機抽）</span>' +
        '<button type="button" class="tp-redraw-btn" id="tp-redraw-stage">換一題</button>' +
        '</div>' +
        '<p class="tp-prompt">' + esc(p5.prompt) + '</p>' +
        '<p class="tp-subhint">地圖東半邊有五個點，可以直接點地圖標記，或點下方按鈕。</p>' +
        '<div class="tp-options tp-options--grid2">';
      D.EAST_SPOTS.forEach(function (s) {
        var cls = 'tp-opt-btn';
        if (stageState.solved && s.id === p5.targetId) cls += ' is-correct';
        else if (stageState.picked === s.id && !stageState.solved) cls += ' is-wrong';
        html += '<button type="button" class="' + cls + '" data-l5="' + s.id + '"' + (stageState.solved ? ' disabled' : '') + '>' + esc(s.label) + '</button>';
      });
      html += '</div>';
      if (stageState.picked && !stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">再找找看！</div>' +
          esc(D.EAST_NOTES[stageState.picked]) + ' ' + esc(p5.wrongHint) + '</div>';
      }
      if (stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">' + esc(p5.okTitle) + '</div>' +
          esc(p5.okBody) + '</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 6 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      var rd5 = document.getElementById('tp-redraw-stage');
      if (rd5) rd5.addEventListener('click', function () { redrawCurrentStage(false); });
      elStageBody.querySelectorAll('[data-l5]').forEach(function (b) {
        b.addEventListener('click', function () { handleLevel5Pick(b.getAttribute('data-l5')); });
      });
      var n5 = document.getElementById('tp-next-lvl');
      if (n5) n5.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 6: 交通卡
    if (lvl === 5) {
      html += renderChoiceBlock(stageState.questions, '完成本關，前往第 7 關 →');
      elStageBody.innerHTML = html;
      bindChoiceBlock(stageState.questions);
      return;
    }

    // Level 7: 一日順路排行程
    if (lvl === 6) {
      html += '<div class="tp-card">' +
        '<p class="tp-prompt">哪一個一日行程最順路，不用東西來回跑？</p>' +
        '<p class="tp-subhint">點選任一條路線，上方地圖會立刻畫出真實折線讓你看走法。</p>' +
        '<div class="tp-options">';
      D.ROUTES.forEach(function (r, i) {
        var isCorrect = stageState.solved && r.id === 'west';
        var isWrong = stageState.wrongIds.indexOf(r.id) !== -1;
        var cls = 'tp-opt-btn' + (isCorrect ? ' is-correct' : (isWrong ? ' is-wrong' : ''));
        html += '<button type="button" class="' + cls + '" data-route="' + r.id + '"' + ((stageState.solved || isWrong) ? ' disabled' : '') + '>' +
          (i + 1) + '. ' + esc(r.stops.join(' → ')) + '</button>';
      });
      html += '</div>';
      if (stageState.picked && !stageState.solved) {
        var wr = D.ROUTES.find(function (r) { return r.id === stageState.picked; });
        html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">這條會折返</div>' + esc(wr.note) + '</div>';
      }
      if (stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">這條最順路！</div>明治神宮、原宿、表參道和澀谷都在山手線西側，由北往南一路走下去，不用東西兩邊來回搭車。</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 8 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      elStageBody.querySelectorAll('[data-route]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (stageState.solved) return;
          var id = b.getAttribute('data-route');
          stageState.picked = id;
          if (id === 'west') stageState.solved = true;
          else {
            stageState.mistakes += 1;
            if (stageState.wrongIds.indexOf(id) === -1) stageState.wrongIds.push(id);
          }
          renderAll();
        });
      });
      var n7 = document.getElementById('tp-next-lvl');
      if (n7) n7.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 8: 近郊一日遊
    if (lvl === 7) {
      var p8 = stageState.mapPrompt || D.OUTER_PROMPTS[0];
      html += '<div class="tp-card">' +
        '<div class="tp-bank-bar">' +
        '<span class="tp-bank-info">近郊一日遊題庫（共 ' + D.OUTER_PROMPTS.length + ' 題隨機抽）</span>' +
        '<button type="button" class="tp-redraw-btn" id="tp-redraw-stage">換一題</button>' +
        '</div>' +
        '<p class="tp-prompt">' + esc(p8.prompt) + '</p>' +
        '<p class="tp-subhint">上方地圖已拉遠到大東京外圍，可直接點地圖標記或點下方按鈕。</p>' +
        '<div class="tp-options tp-options--grid2">';
      D.OUTER_ZONES.forEach(function (z) {
        var cls = 'tp-opt-btn';
        if (stageState.solved && z.id === p8.targetId) cls += ' is-correct';
        else if (stageState.picked === z.id && !stageState.solved) cls += ' is-wrong';
        html += '<button type="button" class="' + cls + '" data-l8="' + z.id + '"' + (stageState.solved ? ' disabled' : '') + '>' + esc(z.name) + '</button>';
      });
      html += '</div>';
      if (stageState.picked && !stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--danger"><div class="tp-feedback-title">方向不太對喔</div>' +
          esc(D.OUTER_NOTES[stageState.picked]) + ' ' + esc(p8.wrongHint) + '</div>';
      }
      if (stageState.solved) {
        html += '<div class="tp-feedback tp-feedback--ok"><div class="tp-feedback-title">' + esc(p8.okTitle) + '</div>' +
          esc(p8.okBody) + '</div>' +
          '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-next-lvl">完成本關，前往第 9 關 →</button></div>';
      }
      html += '</div>';
      elStageBody.innerHTML = html;
      var rd8 = document.getElementById('tp-redraw-stage');
      if (rd8) rd8.addEventListener('click', function () { redrawCurrentStage(false); });
      elStageBody.querySelectorAll('[data-l8]').forEach(function (b) {
        b.addEventListener('click', function () { handleLevel8Pick(b.getAttribute('data-l8')); });
      });
      var n8 = document.getElementById('tp-next-lvl');
      if (n8) n8.addEventListener('click', function () { finishCurrentLevel(stageState.mistakes); });
      return;
    }

    // Level 9: 街頭禮儀
    if (lvl === 8) {
      html += renderChoiceBlock(stageState.questions, '完成本關，前往第 10 關 →');
      elStageBody.innerHTML = html;
      bindChoiceBlock(stageState.questions);
      return;
    }

    // Level 10 & 11: 名點圖鑑（8 點圖鑑卡 + 5 題挑戰）
    if (lvl === 9 || lvl === 10) {
      var cards = lvl === 9 ? D.WEST_PLACES : D.EAST_PLACES;
      var qs = lvl === 9 ? D.WEST_PLACE_QS : D.EAST_PLACE_QS;
      var intro = lvl === 9
        ? '先點開下面 8 張地點圖鑑卡，地圖會自動飛到該地點。認識西半部與市中心名點後，再做 5 題情境挑戰。'
        : '先點開下面 8 張地點圖鑑卡，地圖會自動飛到該地點。認識東半部、老街與海灣名點後，再做 5 題情境挑戰。';

      html += '<div class="tp-btn-row" style="margin-top:0">' +
        '<button type="button" class="tp-chip-btn' + (stageState.phase === 'cards' ? ' is-active' : '') + '" id="tp-tab-cards">地點圖鑑（已看 ' + stageState.seen.length + ' / ' + cards.length + '）</button>' +
        '<button type="button" class="tp-chip-btn' + (stageState.phase === 'quiz' ? ' is-active' : '') + '" id="tp-tab-quiz">5 題情境挑戰</button>' +
        '</div>';

      if (stageState.phase === 'cards') {
        html += '<p class="tp-subhint" style="margin-bottom:4px">' + esc(intro) + '</p>';
        html += '<div class="tp-place-list">';
        cards.forEach(function (p) {
          var isOpen = stageState.openId === p.id;
          var isSeen = stageState.seen.indexOf(p.id) !== -1;
          html += '<div class="tp-place-card' + (isOpen ? ' is-open' : '') + (isSeen ? ' is-seen' : '') + '">' +
            '<button type="button" class="tp-place-head" data-card="' + esc(p.id) + '">' +
            '<div class="tp-place-head-left">' +
            (p.image ? '<img class="tp-place-thumb" src="' + esc(p.image) + '" alt="' + esc(p.name) + '手繪插畫" loading="lazy">' : '') +
            '<div class="tp-place-text"><div class="tp-place-name">' + esc(p.name) + '</div><div class="tp-place-vibe">' + esc(p.vibe) + '</div></div>' +
            '</div>' +
            '<span class="tp-place-tag">' + (isOpen ? '地圖聚焦中' : (isSeen ? '已看 ✓' : '在地圖上看')) + '</span>' +
            '</button>';
          if (isOpen) {
            html += '<div class="tp-place-body">' +
              (p.image ? '<figure class="tp-place-art"><img src="' + esc(p.image) + '" alt="' + esc(p.name) + '手繪旅遊插畫" loading="lazy"><figcaption class="tp-ai-note">' + esc(aiNotice) + '</figcaption></figure>' : '') +
              '<div class="tp-place-meta">位置：' + esc(p.where) + '</div>' +
              '<div>' + esc(p.what) + '</div>' +
              '<div class="tp-place-tip">小提醒：' + esc(p.tip) + '</div>' +
              '</div>';
          }
          html += '</div>';
        });
        html += '</div>';
        html += '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-start-place-quiz">開始 5 題情境挑戰 →</button></div>';
        elStageBody.innerHTML = html;
        elStageBody.querySelectorAll('[data-card]').forEach(function (b) {
          b.addEventListener('click', function () { openPlaceCard(b.getAttribute('data-card')); });
        });
        document.getElementById('tp-start-place-quiz').addEventListener('click', function () {
          stageState.phase = 'quiz';
          renderAll();
          scrollPanelTop();
        });
      } else {
        html += renderChoiceBlock(qs, lvl === 9 ? '完成本關，前往第 11 關 →' : '完成本關，前往最終總驗收 →');
        elStageBody.innerHTML = html;
        bindChoiceBlock(qs);
      }

      document.getElementById('tp-tab-cards').addEventListener('click', function () {
        stageState.phase = 'cards';
        renderAll();
      });
      document.getElementById('tp-tab-quiz').addEventListener('click', function () {
        stageState.phase = 'quiz';
        renderAll();
      });
      return;
    }

    // Level 12: 最終總驗收
    if (lvl === 11) {
      html += renderChoiceBlock(stageState.questions, '完成總驗收，領取通關證 →');
      elStageBody.innerHTML = html;
      bindChoiceBlock(stageState.questions);
    }
  }

  function renderCertificateView() {
    var score = scoreOf(state.results);
    var firstCount = state.results.filter(function (r) { return r === 'first'; }).length;
    var rank = score >= 105 ? '東京行前達人' : (score >= 85 ? '東京方位熟手' : '東京行前新手通關');
    var certNotice = (D.CITY_META && D.CITY_META.artNotice) || '人工智慧繪製插畫，非實地寫生';
    var html = '<div class="tp-cert">' +
      '<figure class="tp-cert-art"><img src="images/tokyo-prep/hero-tokyo.webp" alt="東京行前導覽師通關紀念手繪插畫" loading="lazy"><figcaption class="tp-ai-note">' + esc(certNotice) + '</figcaption></figure>' +
      '<div class="tp-cert-kicker">Listmap · 東京行前認識十二關</div>' +
      '<h2 class="tp-cert-title">' + esc(rank) + '</h2>' +
      '<p class="tp-subhint" style="margin-bottom:0">你已完成全部 12 關，對東京東西方位、山手線四大樞紐、機場、交通卡、順路動線與 16 個名點都有概念了，祝東京旅途順利！</p>' +
      '<div class="tp-cert-stats">' +
      '<div class="tp-stat-box"><div class="tp-stat-num">12/12</div><div class="tp-stat-label">完成關卡</div></div>' +
      '<div class="tp-stat-box"><div class="tp-stat-num">' + score + '</div><div class="tp-stat-label">總分（滿分 120）</div></div>' +
      '<div class="tp-stat-box"><div class="tp-stat-num">' + firstCount + '</div><div class="tp-stat-label">一次答對關數</div></div>' +
      '</div>' +
      '<div class="tp-btn-row">' +
      '<button type="button" class="tp-btn tp-btn--primary" id="tp-cert-cheat">打開東京一頁速查卡</button>' +
      '<button type="button" class="tp-btn tp-btn--secondary" id="tp-cert-replay">換一批新題目再玩</button>' +
      '<button type="button" class="tp-btn tp-btn--secondary" id="tp-cert-back">回到關卡複習</button>' +
      '</div></div>';
    elStageBody.innerHTML = html;
    document.getElementById('tp-cert-cheat').addEventListener('click', function () {
      state.view = 'cheatsheet';
      saveState();
      renderAll();
      scrollPanelTop();
    });
    document.getElementById('tp-cert-replay').addEventListener('click', function () {
      state.level = 0;
      state.results = emptyResults();
      state.unlocked = D.LEVELS.length;
      state.view = 'play';
      resetStageState(0);
      saveState();
      renderAll();
      scrollPanelTop();
    });
    document.getElementById('tp-cert-back').addEventListener('click', function () {
      state.view = 'play';
      saveState();
      renderAll();
      scrollPanelTop();
    });
  }

  function renderCheatSheetView() {
    var html = '<div class="tp-stage-head">' +
      '<div class="tp-stage-meta"><span>行前隨身備忘</span></div>' +
      '<h2 class="tp-stage-title">東京一頁速查卡</h2>' +
      '</div>';
    D.CHEAT_SHEET.forEach(function (block) {
      html += '<div class="tp-card tp-cheat-block"><h3>' + esc(block.title) + '</h3><ul>';
      block.lines.forEach(function (line) {
        html += '<li>' + esc(line) + '</li>';
      });
      html += '</ul></div>';
    });
    html += '<div class="tp-btn-row"><button type="button" class="tp-btn tp-btn--primary" id="tp-cheat-back">回到目前關卡</button></div>';
    elStageBody.innerHTML = html;
    document.getElementById('tp-cheat-back').addEventListener('click', function () {
      state.view = 'play';
      saveState();
      renderAll();
      scrollPanelTop();
    });
  }

  function renderAll() {
    renderHud();
    if (state.view === 'certificate') renderCertificateView();
    else if (state.view === 'cheatsheet') renderCheatSheetView();
    else renderPlayView();
    updateMapForCurrentView();
  }

  // 事件綁定
  if (elModeReal) {
    elModeReal.addEventListener('click', function () { applyMapMode('real'); });
  }
  if (elModeSchematic) {
    elModeSchematic.addEventListener('click', function () { applyMapMode('schematic'); });
  }
  if (elMapReset) {
    elMapReset.addEventListener('click', function () {
      if (typeof lastFitFn === 'function') lastFitFn();
    });
  }
  if (elBtnCheat) {
    elBtnCheat.addEventListener('click', function () {
      state.view = state.view === 'cheatsheet' ? 'play' : 'cheatsheet';
      saveState();
      renderAll();
      scrollPanelTop();
    });
  }
  if (elBtnCert) {
    elBtnCert.addEventListener('click', function () {
      state.view = state.view === 'certificate' ? 'play' : 'certificate';
      saveState();
      renderAll();
      scrollPanelTop();
    });
  }
  if (elBtnRestart) {
    elBtnRestart.addEventListener('click', function () {
      if (!window.confirm('確定要清除目前進度，從第 1 關重新開始嗎？')) return;
      state.level = 0;
      state.results = emptyResults();
      state.unlocked = 1;
      state.view = 'play';
      resetStageState(0);
      saveState();
      renderAll();
      scrollPanelTop();
    });
  }

  initMap();
  resetStageState(state.level);
  applyMapMode(state.mapMode);
  renderAll();
})();
