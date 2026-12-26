/* 每日全球五大事 daily-five.html：讀 data/daily-five/index.json 與 data/daily-five/<date>.json，
   畫五個編號釘點與五件清單。 */
(function () {
  'use strict';

  var DATA_DIR = 'data/daily-five/';
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  var CATEGORY = {
    technology: { label: '科技', color: '#1d4ed8' },
    economy: { label: '經濟', color: '#a16207' },
    health: { label: '公共衛生', color: '#047857' },
    disaster: { label: '天災', color: '#c2410c' },
    policy: { label: '政策', color: '#6d28d9' },
    security: { label: '安全', color: '#b91c1c' },
    diplomacy: { label: '外交', color: '#0e7490' },
    science: { label: '科學', color: '#4338ca' },
    environment: { label: '環境', color: '#3f6212' },
    other: { label: '其他', color: '#475569' }
  };
  var SOURCE_TYPE = { official: '官方公告', wire: '通訊社', media: '媒體' };
  var PRECISION = { site: '精確地點', building: '建築物', district: '行政區', city: '城市', region: '區域（約略位置）' };
  var FLY_ZOOM = { site: 12, building: 13, district: 11, city: 9, region: 6 };
  var WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

  var LEAD_DAILY = '每天選五件全世界最重要的事，標在事件發生的地點。點地圖上的編號或清單上的事件，就能看到地點。';
  var LEAD_HEAT = '把已刊出的每日五件疊在同一張地圖上，顏色越深代表該處累計事件越多。點熱區或右側排行，可看該處事件並回到那一天。';
  var CLUSTER_PX = 42;
  var RANK_KM = 80;

  var state = {
    index: null, date: null, items: [], markers: {}, active: null, flying: false, requestId: 0,
    followArmed: false, followPaused: false, ignoreScroll: false,
    mode: 'daily', heatRange: 'all', heatCategory: '', heatEvents: [], heatDays: 0,
    heatClusters: [], heatActive: null, heatReady: false, heatLoading: false
  };
  var map = null;
  var markerLayer = null;
  var heatLayer = null;
  var finishFlight = null;
  var followObserver = null;
  var followRaf = 0;
  var dayCache = {};
  var els = {};

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function isValidDate(text) {
    if (typeof text !== 'string' || !DATE_RE.test(text)) return false;
    var date = new Date(text + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
  }

  function formatDate(text, withWeekday) {
    if (!isValidDate(text)) return String(text || '');
    var p = text.split('-').map(Number);
    var out = p[0] + ' 年 ' + p[1] + ' 月 ' + p[2] + ' 日';
    if (withWeekday) out += '（週' + WEEKDAY[new Date(text + 'T00:00:00Z').getUTCDay()] + '）';
    return out;
  }

  function formatCoord(lat, lng) {
    var la = Number(lat), ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln)) return '';
    return (la >= 0 ? '北緯 ' : '南緯 ') + Math.abs(la).toFixed(2) + '°、' +
      (ln >= 0 ? '東經 ' : '西經 ') + Math.abs(ln).toFixed(2) + '°';
  }

  function category(key) {
    return Object.prototype.hasOwnProperty.call(CATEGORY, key) ? CATEGORY[key] : CATEGORY.other;
  }

  function safeUrl(url) {
    if (typeof url !== 'string' || !/^https:\/\/[^\s]+$/.test(url)) return null;
    try {
      var parsed = new URL(url);
      return parsed.username || parsed.password ? null : parsed.href;
    } catch {
      return null;
    }
  }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
      return res.json();
    });
  }

  function showNotice(text) {
    if (text) {
      els.notice.textContent = text;
      els.notice.hidden = false;
    } else {
      els.notice.textContent = '';
      els.notice.hidden = true;
    }
  }

  function syncUrl(date) {
    try {
      var url = new URL(window.location.href);
      if (date) url.searchParams.set('date', date);
      if (state.mode === 'heat') url.searchParams.set('view', 'heatmap');
      else url.searchParams.delete('view');
      window.history.replaceState({ date: date, mode: state.mode }, '', url.pathname + url.search + url.hash);
    } catch (e) { /* 舊瀏覽器：不同步網址也能看 */ }
  }

  function addDays(iso, delta) {
    var date = new Date(iso + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + delta);
    return date.toISOString().slice(0, 10);
  }

  function shortText(text, max) {
    var chars = Array.from(String(text || ''));
    if (chars.length <= max) return chars.join('');
    return chars.slice(0, max).join('') + '…';
  }

  function haversineKm(aLat, aLng, bLat, bLng) {
    var toRad = Math.PI / 180;
    var dLat = (bLat - aLat) * toRad;
    var dLng = (bLng - aLng) * toRad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  /* ---------- 地圖 ---------- */
  function isDesktop() {
    return window.matchMedia('(min-width: 800px)').matches;
  }

  function syncWheelZoom() {
    if (!map) return;
    if (isDesktop()) map.scrollWheelZoom.enable();
    else map.scrollWheelZoom.disable();
  }

  function initMap() {
    // 電腦：滑鼠在地圖上滾輪可縮放。窄螢幕關閉滾輪縮放，避免把頁面捲動困在地圖裡；觸控拖移／縮放維持 Leaflet 預設。
    map = L.map('df-map', { worldCopyJump: false, zoomSnap: 0.5, minZoom: 0, scrollWheelZoom: isDesktop() });
    L.tileLayer(TILE_URL, {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.setView([20, 20], 1);
    markerLayer = L.layerGroup().addTo(map);
    if (window.matchMedia) {
      var mq = window.matchMedia('(min-width: 800px)');
      if (mq.addEventListener) mq.addEventListener('change', syncWheelZoom);
      else if (mq.addListener) mq.addListener(syncWheelZoom);
    }
  }

  function mapIsVisible() {
    var box = $('df-map');
    if (!box) return false;
    var r = box.getBoundingClientRect();
    return r.bottom > 0 && r.top < (window.innerHeight || 0) && r.width > 0 && r.height > 0;
  }

  function pinIcon(item) {
    var pin = el('div', 'df-pin', item.rank);
    pin.style.background = category(item.category).color;
    return L.divIcon({ className: 'df-pin-wrap', html: pin, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -16] });
  }

  function popupContent(item) {
    var box = el('div', 'df-popup');
    box.appendChild(el('span', 'df-popup__rank', item.rank + '. ' + category(item.category).label));
    box.appendChild(el('strong', 'df-popup__title', item.title));
    return box;
  }

  function fitAll() {
    var pts = state.items.map(function (it) { return [Number(it.place.lat), Number(it.place.lng)]; });
    var bounds = L.latLngBounds(pts);
    var spread = Math.max(bounds.getNorth() - bounds.getSouth(), (bounds.getEast() - bounds.getWest()) / 2);
    // 五點相距很遠時最多放大到 3 級，避免地圖只剩一角；集中在同一區時允許放大到 5 級。
    var maxZoom = spread > 30 ? 3 : 5;
    map.invalidateSize();
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: maxZoom, animate: false });
  }

  function renderMarkers() {
    stopFlight();
    markerLayer.clearLayers();
    map.closePopup();
    state.markers = {};
    state.items.forEach(function (item) {
      var marker = L.marker([Number(item.place.lat), Number(item.place.lng)], {
        icon: pinIcon(item),
        title: item.rank + '. ' + item.title,
        alt: item.rank + '. ' + item.title,
        riseOnHover: true
      });
      marker.on('click', function () { select(item.rank, 'map'); });
      marker.addTo(markerLayer);
      marker.getElement().setAttribute('aria-label', item.rank + '. ' + item.title);
      state.markers[item.rank] = marker;
    });
    fitAll();
  }

  /* ---------- 清單 ---------- */
  function renderList() {
    els.list.textContent = '';
    state.items.forEach(function (item) {
      var cat = category(item.category);
      var li = el('li', 'df-item');
      li.setAttribute('data-rank', String(item.rank));
      li.style.setProperty('--df-cat', cat.color);

      var main = el(map ? 'button' : 'div', 'df-item__main');
      if (map) {
        main.type = 'button';
        main.setAttribute('aria-pressed', 'false');
      }

      var head = el('span', 'df-item__head');
      var num = el('span', 'df-item__num', item.rank);
      num.style.background = cat.color;
      head.appendChild(num);
      head.appendChild(el('span', 'df-item__cat', cat.label));
      main.appendChild(head);
      main.appendChild(el('span', 'df-item__title', item.title));
      main.appendChild(el('span', 'df-item__summary', item.summary));

      var place = el('span', 'df-item__meta df-item__place');
      place.appendChild(el('span', 'df-item__label', '地點'));
      place.appendChild(document.createTextNode(item.place.name + '（' + formatCoord(item.place.lat, item.place.lng) +
        (PRECISION[item.place.precision] ? '，定位：' + PRECISION[item.place.precision] : '') + '）'));
      main.appendChild(place);

      var when = el('span', 'df-item__meta df-item__date');
      when.appendChild(el('span', 'df-item__label', '事件日期'));
      when.appendChild(document.createTextNode(formatDate(item.eventDate, false) +
        (item.eventDateNote ? '（' + item.eventDateNote + '）' : '')));
      main.appendChild(when);

      main.addEventListener('click', function () { select(item.rank, 'list'); });
      li.appendChild(main);

      var srcWrap = el('div', 'df-sources');
      srcWrap.appendChild(el('span', 'df-item__label', '來源'));
      var ul = el('ul', 'df-sources__list');
      (item.sources || []).forEach(function (src) {
        var row = el('li', 'df-source');
        var type = Object.prototype.hasOwnProperty.call(SOURCE_TYPE, src.type) ? SOURCE_TYPE[src.type] : '來源';
        row.appendChild(el('span', 'df-source__type', type));
        var url = safeUrl(src.url);
        if (url) {
          var a = el('a', 'df-source__link', src.name);
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          row.appendChild(a);
        } else {
          row.appendChild(el('span', 'df-source__link', src.name));
        }
        ul.appendChild(row);
      });
      srcWrap.appendChild(ul);
      li.appendChild(srcWrap);

      // 整塊可點：點到清單項目空白處也算選取；來源連結不觸發飛行。
      li.addEventListener('click', function (e) {
        if (e.target.closest('a') || e.target.closest('.df-item__main')) return;
        select(item.rank, 'list');
      });
      els.list.appendChild(li);
    });
  }

  function highlight(rank) {
    Array.prototype.forEach.call(els.list.children, function (li) {
      var on = li.getAttribute('data-rank') === String(rank);
      li.classList.toggle('is-active', on);
      var btn = li.querySelector('.df-item__main');
      if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    Object.keys(state.markers).forEach(function (key) {
      var m = state.markers[key];
      m.getElement().classList.toggle('is-active', key === String(rank));
      m.setZIndexOffset(key === String(rank) ? 1000 : 0);
    });
  }

  function stopFlight() {
    if (finishFlight) map.off('moveend', finishFlight);
    finishFlight = null;
    state.flying = false;
    map.stop();
  }

  function teardownFollow() {
    if (followObserver) {
      followObserver.disconnect();
      followObserver = null;
    }
    if (followRaf) {
      cancelAnimationFrame(followRaf);
      followRaf = 0;
    }
  }

  function setupFollow() {
    teardownFollow();
    if (!els.list || typeof IntersectionObserver === 'undefined') return;
    followObserver = new IntersectionObserver(onFollowIntersect, {
      root: null,
      rootMargin: '-20% 0px -50% 0px',
      threshold: [0, 0.25, 0.5, 0.75, 1]
    });
    Array.prototype.forEach.call(els.list.children, function (li) {
      followObserver.observe(li);
    });
  }

  function resetFollow() {
    teardownFollow();
    state.followArmed = false;
    state.followPaused = false;
    state.ignoreScroll = false;
  }

  function readingRank() {
    var items = els.list ? els.list.children : [];
    if (!items.length) return null;
    var line = (window.innerHeight || 0) * 0.35;
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < items.length; i++) {
      var rect = items[i].getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= (window.innerHeight || 0)) continue;
      var dist = Math.abs(rect.top - line);
      if (dist < bestDist) {
        bestDist = dist;
        best = Number(items[i].getAttribute('data-rank'));
      }
    }
    return best;
  }

  function openItemPopup(item, marker) {
    var target = marker.getLatLng();
    L.popup({ autoPan: false, className: 'df-leaflet-popup', offset: [0, -14], maxWidth: 240 })
      .setLatLng(target)
      .setContent(popupContent(item))
      .openOn(map);
  }

  var inFollowTo = false;

  function followTo(rank) {
    var item = state.items.find(function (it) { return it.rank === rank; });
    var marker = state.markers[rank];
    if (!item || !marker || inFollowTo) return;
    var same = state.active === rank;
    inFollowTo = true;
    state.active = rank;
    highlight(rank);
    try {
      if (!map || !mapIsVisible()) return;
      var target = marker.getLatLng();
      var zoom = map.getZoom();
      var already = map.getCenter().equals(target, 1e-6) && map.getZoom() === zoom;
      if (same && already) {
        openItemPopup(item, marker);
        return;
      }
      var animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      stopFlight();
      map.closePopup();
      if (already || !animate) {
        map.setView(target, zoom, { animate: false });
        openItemPopup(item, marker);
        return;
      }
      state.flying = true;
      finishFlight = function () {
        map.off('moveend', finishFlight);
        finishFlight = null;
        state.flying = false;
        openItemPopup(item, marker);
        pickAndFollow();
      };
      map.on('moveend', finishFlight);
      map.setView(target, zoom, { animate: animate, duration: 0.5 });
    } finally {
      inFollowTo = false;
    }
  }

  function pickAndFollow() {
    if (!state.followArmed || state.followPaused || state.flying || state.ignoreScroll) return;
    var rank = readingRank();
    if (rank) followTo(rank);
  }

  function onFollowIntersect() {
    pickAndFollow();
  }

  function onWindowScroll() {
    if (state.mode === 'heat' || state.ignoreScroll) return;
    state.followPaused = false;
    state.followArmed = true;
    if (followRaf) return;
    followRaf = requestAnimationFrame(function () {
      followRaf = 0;
      pickAndFollow();
    });
  }

  function pauseFollowForSelect() {
    state.followPaused = true;
    state.ignoreScroll = true;
    if (followRaf) {
      cancelAnimationFrame(followRaf);
      followRaf = 0;
    }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { state.ignoreScroll = false; });
    });
  }

  function select(rank, from) {
    var item = state.items.find(function (it) { return it.rank === rank; });
    var marker = state.markers[rank];
    if (!item || !marker) return;

    pauseFollowForSelect();
    stopFlight();
    state.active = rank;
    highlight(rank);
    if (from === 'list' && $('df-map').getBoundingClientRect().bottom <= 0) {
      $('df-map').scrollIntoView({ block: 'start' });
    } else if (from === 'map' && isDesktop()) {
      els.list.children[rank - 1].scrollIntoView({ block: 'nearest' });
    }

    map.closePopup();
    var target = marker.getLatLng();
    var zoom = FLY_ZOOM[item.place.precision] || 8;
    var animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    state.flying = true;
    finishFlight = function () {
      map.off('moveend', finishFlight);
      finishFlight = null;
      state.flying = false;
      openItemPopup(item, marker);
    };
    map.on('moveend', finishFlight);
    map.flyTo(target, zoom, { animate: animate, duration: 1.2 });
  }

  /* ---------- 累計熱度圖 ---------- */
  function heatColor(t) {
    var stops = [
      [0, 253, 230, 138],
      [0.35, 251, 146, 60],
      [0.7, 234, 88, 12],
      [1, 185, 28, 28]
    ];
    var i = 0;
    while (i < stops.length - 2 && t > stops[i + 1][0]) i += 1;
    var a = stops[i], b = stops[i + 1];
    var u = (t - a[0]) / (b[0] - a[0] || 1);
    return [
      Math.round(a[1] + (b[1] - a[1]) * u),
      Math.round(a[2] + (b[2] - a[2]) * u),
      Math.round(a[3] + (b[3] - a[3]) * u)
    ];
  }

  var HeatCanvasLayer = typeof L === 'undefined' ? null : L.Layer.extend({
    initialize: function () {
      this._points = [];
    },
    setPoints: function (points) {
      this._points = points || [];
      this._redraw();
    },
    onAdd: function (mapInstance) {
      this._map = mapInstance;
      if (!this._canvas) {
        this._canvas = document.createElement('canvas');
        this._canvas.className = 'df-heat-canvas';
        this._canvas.setAttribute('aria-hidden', 'true');
      }
      mapInstance.getPanes().overlayPane.appendChild(this._canvas);
      mapInstance.on('move zoom resize viewreset', this._reset, this);
      mapInstance.on('zoomanim', this._hideForZoom, this);
      mapInstance.on('zoomend', this._showAfterZoom, this);
      this._reset();
    },
    onRemove: function (mapInstance) {
      if (this._canvas && this._canvas.parentNode) this._canvas.parentNode.removeChild(this._canvas);
      mapInstance.off('move zoom resize viewreset', this._reset, this);
      mapInstance.off('zoomanim', this._hideForZoom, this);
      mapInstance.off('zoomend', this._showAfterZoom, this);
      this._map = null;
    },
    _hideForZoom: function () {
      if (this._canvas) this._canvas.style.visibility = 'hidden';
    },
    _showAfterZoom: function () {
      if (this._canvas) this._canvas.style.visibility = '';
      this._reset();
    },
    _reset: function () {
      if (!this._map || !this._canvas) return;
      var size = this._map.getSize();
      var topLeft = this._map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(this._canvas, topLeft);
      if (this._canvas.width !== size.x) this._canvas.width = size.x;
      if (this._canvas.height !== size.y) this._canvas.height = size.y;
      this._redraw();
    },
    _redraw: function () {
      if (!this._map || !this._canvas) return;
      var ctx = this._canvas.getContext('2d');
      if (!ctx) return;
      var width = this._canvas.width;
      var height = this._canvas.height;
      ctx.clearRect(0, 0, width, height);
      if (!this._points.length || width < 2 || height < 2) return;
      var zoom = this._map.getZoom();
      var radius = Math.max(22, Math.min(56, 16 + zoom * 7));
      ctx.globalCompositeOperation = 'lighter';
      this._points.forEach(function (point) {
        var pixel = this._map.latLngToContainerPoint([point.lat, point.lng]);
        var gradient = ctx.createRadialGradient(pixel.x, pixel.y, 0, pixel.x, pixel.y, radius);
        gradient.addColorStop(0, 'rgba(0,0,0,0.55)');
        gradient.addColorStop(0.45, 'rgba(0,0,0,0.22)');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(pixel.x, pixel.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }, this);
      ctx.globalCompositeOperation = 'source-over';
      var image = ctx.getImageData(0, 0, width, height);
      var data = image.data;
      for (var i = 0; i < data.length; i += 4) {
        var intensity = data[i + 3] / 255;
        if (intensity < 0.04) {
          data[i + 3] = 0;
          continue;
        }
        var rgb = heatColor(Math.min(1, intensity * 1.15));
        data[i] = rgb[0];
        data[i + 1] = rgb[1];
        data[i + 2] = rgb[2];
        data[i + 3] = Math.round(Math.min(0.58, 0.12 + intensity * 0.5) * 255);
      }
      ctx.putImageData(image, 0, 0);
    }
  });

  function filteredHeatEvents() {
    var latest = state.index && state.index.latest;
    var start = latest;
    if (state.heatRange === '7' && latest) start = addDays(latest, -6);
    else if (state.heatRange === '30' && latest) start = addDays(latest, -29);
    return state.heatEvents.filter(function (event) {
      if (state.heatRange !== 'all' && latest && (event.date < start || event.date > latest)) return false;
      if (state.heatCategory && event.category !== state.heatCategory) return false;
      return true;
    });
  }

  function clusterByPixels(events) {
    var used = events.map(function () { return false; });
    var clusters = [];
    events.forEach(function (event, i) {
      if (used[i] || !map) return;
      var origin = map.latLngToContainerPoint([event.lat, event.lng]);
      var group = [event];
      used[i] = true;
      events.forEach(function (other, j) {
        if (used[j]) return;
        var point = map.latLngToContainerPoint([other.lat, other.lng]);
        if (Math.hypot(origin.x - point.x, origin.y - point.y) <= CLUSTER_PX) {
          used[j] = true;
          group.push(other);
        }
      });
      clusters.push(makeCluster(group));
    });
    return clusters;
  }

  function clusterByKm(events, km) {
    var used = events.map(function () { return false; });
    var clusters = [];
    events.forEach(function (event, i) {
      if (used[i]) return;
      var group = [event];
      used[i] = true;
      events.forEach(function (other, j) {
        if (used[j]) return;
        if (haversineKm(event.lat, event.lng, other.lat, other.lng) <= km) {
          used[j] = true;
          group.push(other);
        }
      });
      clusters.push(makeCluster(group));
    });
    clusters.sort(function (a, b) {
      if (b.events.length !== a.events.length) return b.events.length - a.events.length;
      return a.events[0].date < b.events[0].date ? 1 : -1;
    });
    return clusters;
  }

  function makeCluster(events) {
    var lat = 0, lng = 0;
    events.forEach(function (event) { lat += event.lat; lng += event.lng; });
    var names = {};
    events.forEach(function (event) {
      names[event.placeName] = (names[event.placeName] || 0) + 1;
    });
    var label = events[0].placeName;
    Object.keys(names).forEach(function (name) {
      if (names[name] > names[label] || (names[name] === names[label] && name.length < label.length)) label = name;
    });
    var sorted = events.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.rank - b.rank;
    });
    return {
      lat: lat / events.length,
      lng: lng / events.length,
      label: label,
      events: sorted
    };
  }

  function heatPopupOptions(autoPan) {
    var mapW = map ? map.getSize().x : 360;
    var maxWidth = 260;
    var padRight = 40;
    // 窄地圖（手機寬度）：Leaflet 會把內容寬設成 maxWidth + 1，外框再加上左右內距與邊框約 40 像素，
    // 原本外框約 301 像素，加上左側避開縮放按鈕的 60 像素已超過地圖寬度，右緣會超出地圖。
    // 右側留白改為 16 像素，並依地圖寬度縮小 maxWidth，讓外框加上左 60、右 16 仍在地圖內。
    // 地圖夠寬（外框加左 60、右 12 仍放得下）時維持原本設定；桌機版面（視窗寬 800 像素以上）地圖較窄，也維持原本設定。
    if (!isDesktop() && mapW < 60 + maxWidth + 1 + 40 + 12) {
      padRight = 16;
      maxWidth = Math.max(120, Math.min(240, mapW - 60 - padRight - 1 - 40 - 4));
    }
    return {
      autoPan: autoPan !== false,
      autoPanPaddingTopLeft: [60, 16],
      autoPanPaddingBottomRight: [padRight, 16],
      className: 'df-leaflet-popup',
      offset: [0, -14],
      maxWidth: maxWidth,
      maxHeight: 260
    };
  }

  function heatPopupContent(cluster) {
    var box = el('div', 'df-heat-popup');
    box.appendChild(el('strong', 'df-heat-popup__head', cluster.label + '・' + cluster.events.length + ' 則事件'));
    cluster.events.forEach(function (event) {
      var item = el('div', 'df-heat-popup__item');
      item.appendChild(el('span', 'df-heat-popup__date', formatDate(event.date, false) + '・' + category(event.category).label));
      item.appendChild(el('strong', 'df-heat-popup__title', event.title));
      item.appendChild(el('span', 'df-heat-popup__place', event.placeName));
      item.appendChild(el('span', 'df-heat-popup__summary', shortText(event.summary, 72)));
      var dayBtn = el('button', 'df-heat-popup__day', '看這一天');
      dayBtn.type = 'button';
      dayBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openDayFromHeat(event.date);
      });
      item.appendChild(dayBtn);
      box.appendChild(item);
    });
    return box;
  }

  function heatPinIcon(count) {
    var pin = el('div', 'df-heat-pin', count);
    return L.divIcon({
      className: 'df-heat-pin-wrap',
      html: pin,
      iconSize: [Math.max(28, 16 + String(count).length * 10), 28],
      iconAnchor: [14, 14],
      popupAnchor: [0, -16]
    });
  }

  function highlightHeat(index) {
    state.heatActive = index;
    Array.prototype.forEach.call(els.heatRank.children, function (li, i) {
      var btn = li.querySelector('.df-heat-rank__btn');
      if (btn) btn.classList.toggle('is-active', i === index);
    });
    Object.keys(state.markers).forEach(function (key) {
      var marker = state.markers[key];
      if (marker.getElement()) marker.getElement().classList.toggle('is-active', Number(key) === index);
    });
  }

  function openHeatCluster(index, fly) {
    var cluster = state.heatClusters[index];
    if (!cluster) return;
    highlightHeat(index);
    if (!map) return;
    var zoom = Math.max(map.getZoom(), cluster.events.length > 1 ? 4 : (FLY_ZOOM[cluster.events[0].precision] || 6));
    var animate = fly && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stopFlight();
    map.closePopup();
    state.heatPopup = { lat: cluster.lat, lng: cluster.lng };
    var show = function () {
      L.popup(heatPopupOptions(true))
        .setLatLng([cluster.lat, cluster.lng])
        .setContent(heatPopupContent(cluster))
        .openOn(map);
    };
    if (!fly) {
      show();
      return;
    }
    state.flying = true;
    finishFlight = function () {
      map.off('moveend', finishFlight);
      finishFlight = null;
      state.flying = false;
      renderHeatClusters(filteredHeatEvents());
      show();
    };
    map.on('moveend', finishFlight);
    map.flyTo([cluster.lat, cluster.lng], zoom, { animate: animate, duration: 1.1 });
  }

  function renderHeatRank(events) {
    els.heatRank.textContent = '';
    var ranks = clusterByKm(events, RANK_KM);
    ranks.forEach(function (cluster, index) {
      var li = el('li', 'df-heat-rank__item');
      var btn = el('button', 'df-heat-rank__btn');
      btn.type = 'button';
      btn.appendChild(el('span', 'df-heat-rank__num', index + 1));
      var body = el('span', 'df-heat-rank__body');
      body.appendChild(el('span', 'df-heat-rank__place', cluster.label));
      body.appendChild(el('span', 'df-heat-rank__meta', cluster.events.length + ' 則事件・最近 ' + formatDate(cluster.events[0].date, false)));
      body.appendChild(el('span', 'df-heat-rank__latest', cluster.events[0].title));
      btn.appendChild(body);
      btn.addEventListener('click', function () {
        var match = 0;
        var best = Infinity;
        state.heatClusters.forEach(function (item, i) {
          var dist = haversineKm(cluster.lat, cluster.lng, item.lat, item.lng);
          if (dist < best) { best = dist; match = i; }
        });
        openHeatCluster(match, true);
        if ($('df-map').getBoundingClientRect().bottom <= 0) $('df-map').scrollIntoView({ block: 'start' });
      });
      li.appendChild(btn);
      els.heatRank.appendChild(li);
    });
  }

  function renderHeatClusters(events) {
    if (!map) return;
    var keepPopup = state.heatPopup;
    state.reclusterPopup = true;
    markerLayer.clearLayers();
    map.closePopup();
    state.heatPopup = keepPopup;
    state.markers = {};
    state.heatClusters = clusterByPixels(events);
    state.heatClusters.forEach(function (cluster, index) {
      var marker = L.marker([cluster.lat, cluster.lng], {
        icon: heatPinIcon(cluster.events.length),
        title: cluster.label + '・' + cluster.events.length + ' 則事件',
        alt: cluster.label + '・' + cluster.events.length + ' 則事件',
        riseOnHover: true
      });
      marker.on('click', function () { openHeatCluster(index, false); });
      marker.addTo(markerLayer);
      if (marker.getElement()) marker.getElement().setAttribute('aria-label', cluster.label + '・' + cluster.events.length + ' 則事件');
      state.markers[index] = marker;
    });
    if (keepPopup) {
      var nearest = 0;
      var best = Infinity;
      state.heatClusters.forEach(function (cluster, i) {
        var dist = haversineKm(keepPopup.lat, keepPopup.lng, cluster.lat, cluster.lng);
        if (dist < best) { best = dist; nearest = i; }
      });
      if (state.heatClusters[nearest]) {
        highlightHeat(nearest);
        state.heatPopup = { lat: state.heatClusters[nearest].lat, lng: state.heatClusters[nearest].lng };
        L.popup(heatPopupOptions(true))
          .setLatLng([state.heatClusters[nearest].lat, state.heatClusters[nearest].lng])
          .setContent(heatPopupContent(state.heatClusters[nearest]))
          .openOn(map);
      }
    }
    state.reclusterPopup = false;
  }

  function fitHeat(events) {
    if (!map) return;
    map.invalidateSize();
    if (!events.length) {
      map.setView([20, 20], 1, { animate: false });
      return;
    }
    var bounds = L.latLngBounds(events.map(function (event) { return [event.lat, event.lng]; }));
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 3, animate: false });
  }

  function updateHeatStats(events) {
    var days = {};
    events.forEach(function (event) { days[event.date] = true; });
    var dayCount = Object.keys(days).length;
    els.heading.textContent = '累計熱度圖・共 ' + dayCount + ' 天・' + events.length + ' 則事件';
  }

  function renderHeat() {
    var events = filteredHeatEvents();
    updateHeatStats(events);
    renderHeatRank(events);
    if (!map) return;
    if (!heatLayer && HeatCanvasLayer) {
      heatLayer = new HeatCanvasLayer();
      heatLayer.addTo(map);
    }
    if (heatLayer) heatLayer.setPoints(events);
    state.heatPopup = null;
    fitHeat(events);
    renderHeatClusters(events);
    if (heatLayer) heatLayer._reset();
    document.body.setAttribute('data-heat-ready', 'true');
    state.heatReady = true;
  }

  function fillHeatCategories() {
    var seen = {};
    state.heatEvents.forEach(function (event) { seen[event.category] = true; });
    els.heatCategory.textContent = '';
    var all = el('option', null, '全部類別');
    all.value = '';
    els.heatCategory.appendChild(all);
    Object.keys(CATEGORY).forEach(function (key) {
      if (!seen[key]) return;
      var opt = el('option', null, CATEGORY[key].label);
      opt.value = key;
      els.heatCategory.appendChild(opt);
    });
    els.heatCategory.value = state.heatCategory;
  }

  function loadDayCached(date) {
    if (Object.prototype.hasOwnProperty.call(dayCache, date)) return Promise.resolve(dayCache[date]);
    return fetchJson(DATA_DIR + date + '.json').then(function (data) {
      if (!data || data.date !== date || !Array.isArray(data.items)) {
        dayCache[date] = null;
        return null;
      }
      dayCache[date] = data;
      return data;
    }).catch(function () {
      dayCache[date] = null;
      return null;
    });
  }

  function collectHeatEvents(days) {
    var events = [];
    var loaded = 0;
    days.forEach(function (day) {
      if (!day) return;
      loaded += 1;
      day.items.forEach(function (item) {
        if (!item || !item.place) return;
        var lat = Number(item.place.lat);
        var lng = Number(item.place.lng);
        if (!isFinite(lat) || !isFinite(lng)) return;
        events.push({
          date: day.date,
          rank: item.rank,
          id: item.id,
          category: item.category,
          title: item.title,
          summary: item.summary,
          placeName: item.place.name,
          lat: lat,
          lng: lng,
          precision: item.place.precision
        });
      });
    });
    state.heatDays = loaded;
    state.heatEvents = events;
  }

  function loadAllHeatDays() {
    if (state.heatLoading) return Promise.resolve();
    state.heatLoading = true;
    document.body.setAttribute('data-heat-ready', 'false');
    showNotice('正在載入累計資料…');
    return Promise.all(state.index.dates.map(loadDayCached)).then(function (days) {
      collectHeatEvents(days);
      fillHeatCategories();
      var skipped = state.index.dates.length - state.heatDays;
      showNotice(skipped ? '有 ' + skipped + ' 天的資料暫時讀不到，已略過。' : '');
      state.heatLoading = false;
      if (state.mode === 'heat') renderHeat();
    }).catch(function () {
      state.heatLoading = false;
      showNotice('累計資料暫時讀不到，請稍後再試。');
      document.body.setAttribute('data-heat-ready', 'error');
    });
  }

  function setModeButtons() {
    var heat = state.mode === 'heat';
    els.modeDaily.classList.toggle('is-active', !heat);
    els.modeHeat.classList.toggle('is-active', heat);
    els.modeDaily.setAttribute('aria-pressed', heat ? 'false' : 'true');
    els.modeHeat.setAttribute('aria-pressed', heat ? 'true' : 'false');
    els.datebar.hidden = heat;
    els.heatbar.hidden = !heat;
    els.dailyPanel.hidden = heat;
    els.heatPanel.hidden = !heat;
    els.lead.textContent = heat ? LEAD_HEAT : LEAD_DAILY;
    document.body.setAttribute('data-mode', heat ? 'heat' : 'daily');
    var mapBox = $('df-map');
    if (mapBox) mapBox.setAttribute('aria-label', heat ? '每日全球五大事累計熱度圖' : '每日全球五大事地圖：五個編號地點');
  }

  function enterDailyMode() {
    state.mode = 'daily';
    state.heatActive = null;
    state.heatPopup = null;
    setModeButtons();
    if (heatLayer && map) {
      map.removeLayer(heatLayer);
      heatLayer = null;
    }
    if (map) {
      markerLayer.clearLayers();
      map.closePopup();
    }
    if (state.date && state.items.length) {
      renderDateControls();
      renderList();
      if (map) renderMarkers();
      setupFollow();
      syncUrl(state.date);
      document.body.setAttribute('data-date', state.date);
      document.body.setAttribute('data-ready', 'true');
    }
  }

  function enterHeatMode() {
    state.mode = 'heat';
    resetFollow();
    setModeButtons();
    if (map) {
      markerLayer.clearLayers();
      map.closePopup();
    }
    syncUrl(state.date);
    if (state.heatEvents.length) renderHeat();
    else loadAllHeatDays();
  }

  function openDayFromHeat(date) {
    enterDailyMode();
    go(date);
  }

  function onHeatZoomEnd() {
    if (state.mode !== 'heat' || !state.heatReady || state.flying) return;
    renderHeatClusters(filteredHeatEvents());
    if (state.heatActive != null) highlightHeat(state.heatActive);
  }

  function onHeatPopupClose() {
    if (state.reclusterPopup) return;
    if (state.mode === 'heat') state.heatPopup = null;
  }

  /* ---------- 日期 ---------- */
  function renderDateControls() {
    var dates = state.index.dates;
    var i = dates.indexOf(state.date);
    els.prev.disabled = i < 0 || i >= dates.length - 1;
    els.next.disabled = i <= 0;
    els.select.disabled = dates.length < 2;
    els.select.value = state.date;
    els.heading.textContent = formatDate(state.date, true) + '・台北時間';
  }

  function fillSelect() {
    els.select.textContent = '';
    state.index.dates.forEach(function (d) {
      var opt = el('option', null, d);
      opt.value = d;
      els.select.appendChild(opt);
    });
  }

  function loadDate(date, notice) {
    var reqId = ++state.requestId;
    document.body.setAttribute('data-ready', 'false');
    return fetchJson(DATA_DIR + date + '.json').then(function (data) {
      if (reqId !== state.requestId) return;
      if (data.date !== date || !Array.isArray(data.items) || data.items.length !== 5) {
        throw new Error('invalid daily data');
      }
      var items = data.items.slice().sort(function (a, b) { return a.rank - b.rank; });
      state.date = date;
      state.items = items;
      state.active = null;
      resetFollow();
      showNotice([notice, map ? '' : '地圖暫時無法載入，仍可閱讀事件清單。'].filter(Boolean).join(' '));
      renderDateControls();
      if (state.mode !== 'heat') {
        renderList();
        if (map) renderMarkers();
        setupFollow();
      }
      syncUrl(date);
      document.body.setAttribute('data-date', date);
      document.body.setAttribute('data-ready', 'true');
    }).catch(function () {
      if (reqId !== state.requestId) return;
      var latest = state.index.latest;
      if (date !== latest) {
        return loadDate(latest, formatDate(date, false) + ' 的資料暫時讀不到，先顯示最新一天（' + formatDate(latest, false) + '）。');
      }
      showNotice('資料暫時讀不到，請稍後重新整理頁面。');
      els.heading.textContent = '';
      document.body.setAttribute('data-ready', 'error');
    });
  }

  function go(date) {
    if (!state.index || state.index.dates.indexOf(date) === -1) return;
    loadDate(date, '');
  }

  function start() {
    els = {
      prev: $('df-prev'), next: $('df-next'), select: $('df-date-select'),
      heading: $('df-date-heading'), notice: $('df-notice'), list: $('df-list'),
      lead: $('df-lead'), modeDaily: $('df-mode-daily'), modeHeat: $('df-mode-heat'),
      datebar: $('df-datebar'), heatbar: $('df-heatbar'),
      heatCategory: $('df-heat-category'), dailyPanel: $('df-daily-panel'),
      heatPanel: $('df-heat-panel'), heatRank: $('df-heat-rank')
    };
    if (typeof L !== 'undefined') initMap();
    else $('df-map').hidden = true;
    if (map) {
      map.on('zoomend', onHeatZoomEnd);
      map.on('popupclose', onHeatPopupClose);
    }

    els.prev.addEventListener('click', function () {
      var i = state.index.dates.indexOf(state.date);
      if (i >= 0 && i < state.index.dates.length - 1) go(state.index.dates[i + 1]);
    });
    els.next.addEventListener('click', function () {
      var i = state.index.dates.indexOf(state.date);
      if (i > 0) go(state.index.dates[i - 1]);
    });
    els.select.addEventListener('change', function () { go(els.select.value); });
    els.modeDaily.addEventListener('click', function () {
      if (state.mode !== 'daily') enterDailyMode();
    });
    els.modeHeat.addEventListener('click', function () {
      if (state.mode !== 'heat') enterHeatMode();
    });
    Array.prototype.forEach.call(document.querySelectorAll('.df-range-btn'), function (btn) {
      btn.addEventListener('click', function () {
        state.heatRange = btn.getAttribute('data-range') || 'all';
        Array.prototype.forEach.call(document.querySelectorAll('.df-range-btn'), function (other) {
          var on = other === btn;
          other.classList.toggle('is-active', on);
          other.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (state.mode === 'heat' && state.heatEvents.length) renderHeat();
      });
    });
    els.heatCategory.addEventListener('change', function () {
      state.heatCategory = els.heatCategory.value;
      if (state.mode === 'heat' && state.heatEvents.length) renderHeat();
    });
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    document.body.setAttribute('data-mode', 'daily');

    fetchJson('data/daily-five/index.json').then(function (index) {
      var dates = (index && Array.isArray(index.dates) ? index.dates : []).filter(isValidDate);
      if (!dates.length) throw new Error('empty index');
      state.index = { latest: isValidDate(index.latest) && dates.indexOf(index.latest) !== -1 ? index.latest : dates[0], dates: dates };
      fillSelect();

      var params = new URLSearchParams(window.location.search);
      var asked = params.get('date');
      var notice = '';
      var date = state.index.latest;
      if (asked != null) {
        if (!isValidDate(asked)) {
          notice = '網址裡的日期「' + asked.slice(0, 40) + '」格式不正確（應為 YYYY-MM-DD），先顯示最新一天（' + formatDate(date, false) + '）。';
        } else if (dates.indexOf(asked) === -1) {
          notice = '還沒有 ' + formatDate(asked, false) + ' 的每日五件，先顯示最新一天（' + formatDate(date, false) + '）。';
        } else {
          date = asked;
        }
      }
      var wantHeat = params.get('view') === 'heatmap';
      return loadDate(date, notice).then(function () {
        if (wantHeat) enterHeatMode();
      });
    }).catch(function () {
      showNotice('日期清單暫時讀不到，請稍後重新整理頁面。');
      els.heading.textContent = '';
      document.body.setAttribute('data-ready', 'error');
    });
  }

  // 給測試與除錯用的唯讀狀態。
  window.dailyFive = {
    date: function () { return state.date; },
    active: function () { return state.active; },
    flying: function () { return state.flying; },
    center: function () { if (!map) return null; var c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }; },
    markerCount: function () { return Object.keys(state.markers).length; },
    mode: function () { return state.mode; },
    heatReady: function () { return state.heatReady; },
    heatEventCount: function () { return filteredHeatEvents().length; },
    heatClusterCount: function () { return state.heatClusters.length; },
    scrollWheelZoomEnabled: function () { return !!(map && map.scrollWheelZoom && map.scrollWheelZoom.enabled()); },
    pointOffset: function (lat, lng) {
      if (!map) return null;
      var point = map.latLngToContainerPoint([lat, lng]);
      var center = map.latLngToContainerPoint(map.getCenter());
      return { x: point.x - center.x, y: point.y - center.y };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
