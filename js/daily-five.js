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

  var state = { index: null, date: null, items: [], markers: {}, active: null, flying: false, requestId: 0, followArmed: false, followPaused: false, ignoreScroll: false };
  var map = null;
  var markerLayer = null;
  var finishFlight = null;
  var followObserver = null;
  var followRaf = 0;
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
      url.searchParams.set('date', date);
      window.history.replaceState({ date: date }, '', url.pathname + url.search + url.hash);
    } catch (e) { /* 舊瀏覽器：不同步網址也能看 */ }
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
    if (state.ignoreScroll) return;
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
      renderList();
      if (map) renderMarkers();
      setupFollow();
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
      heading: $('df-date-heading'), notice: $('df-notice'), list: $('df-list')
    };
    if (typeof L !== 'undefined') initMap();
    else $('df-map').hidden = true;

    els.prev.addEventListener('click', function () {
      var i = state.index.dates.indexOf(state.date);
      if (i >= 0 && i < state.index.dates.length - 1) go(state.index.dates[i + 1]);
    });
    els.next.addEventListener('click', function () {
      var i = state.index.dates.indexOf(state.date);
      if (i > 0) go(state.index.dates[i - 1]);
    });
    els.select.addEventListener('change', function () { go(els.select.value); });
    window.addEventListener('scroll', onWindowScroll, { passive: true });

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
      return loadDate(date, notice);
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
