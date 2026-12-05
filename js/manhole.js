/* 人孔蓋收集 manhole.html
 * 上半：日本地圖，一個鄉鎮（市町村）一個釘點；釘點圖示是該鄉鎮人孔蓋的縮圖，
 *       樣式刻意不同於故事釘點與城市繪本集的方形釘點。
 * 下半：全部人孔蓋的卡片清單，每張卡片都有「設計理念」。
 * 地圖沿用 ListmapMapCore（Leaflet + OpenStreetMap 圖磚）。
 */
(function () {
  'use strict';

  var DATA_URL = 'data/manhole-covers.json';
  var AI_NOTE = '人工智慧生成的原創圖樣，不是真實人孔蓋';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* 讀 JSON 失敗時重試：一次短暫的網路中斷不該讓整頁空白。 */
  function fetchJsonWithRetry(url, attempts) {
    attempts = attempts || 3;
    return new Promise(function (resolve, reject) {
      var tries = 0;
      function go() {
        tries += 1;
        fetch(url, { cache: 'no-store' })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(resolve)
          .catch(function (err) {
            if (tries < attempts) setTimeout(go, 300 * tries);
            else reject(err);
          });
      }
      go();
    });
  }

  /* ---------- Lightbox ---------- */
  var lightbox, lightboxImg, lightboxCap;
  function ensureLightbox() {
    if (lightbox) return;
    lightbox = document.getElementById('mh-lightbox');
    lightboxImg = lightbox.querySelector('img');
    lightboxCap = lightbox.querySelector('.mh-lightbox__cap');
    lightbox.addEventListener('click', function (e) {
      if (e.target === lightbox || e.target.classList.contains('mh-lightbox__close')) closeLightbox();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && lightbox.classList.contains('is-open')) closeLightbox();
    });
  }
  function openLightbox(src, alt, caption) {
    ensureLightbox();
    lightboxImg.src = src;
    lightboxImg.alt = alt || '';
    lightboxCap.textContent = caption || AI_NOTE;
    lightbox.classList.add('is-open');
  }
  function closeLightbox() {
    lightbox.classList.remove('is-open');
    lightboxImg.removeAttribute('src');
  }

  function townLine(town) {
    return town.prefecture + '　' + town.name_zh;
  }

  /* ---------- Map ---------- */
  function buildMap(towns) {
    var map = window.ListmapMapCore.createMap('manhole-map', { center: [36.5, 137], zoom: 5 });
    requestAnimationFrame(function () { requestAnimationFrame(function () { map.invalidateSize(); }); });
    // 允許 1/4 級縮放：fitBounds 在 390px 窄螢幕才挑得到剛好框住全部鄉鎮的倍率。
    map.options.zoomSnap = 0.25;

    // 釘點一律畫在資料的真實座標（town.coord）。低倍縮放時，千代田區與橫濱市、
    // 京都市與大阪市彼此很近，所以改成「小圓點＋短引線＋中文名標籤」，用位移把標籤拉開；
    // 放大到 LABEL_UNTIL_ZOOM 以上才換成人孔蓋縮圖釘點，不擋地圖。
    var LABEL_UNTIL_ZOOM = 9;
    // 引線終點相對真實座標的位移（像素，x 向右、y 向下）。
    var LABEL_OFFSET = {
      chiyoda: [20, -24],
      yokohama: [20, 22],
      kyoto: [-6, -26],
      osaka: [-22, 20],
      sapporo: [-18, 6],
      hiroshima: [-18, 4],
      kagoshima: [20, 6]
    };
    var DEFAULT_OFFSET = [16, 0];

    function pinIcon(town) {
      return L.divIcon({
        className: 'mh-pin-wrap',
        html: '<div class="mh-pin"><img src="' + esc(town.image.thumb) + '" alt="" width="36" height="36"></div>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        popupAnchor: [0, -24]
      });
    }
    function labelIcon(town) {
      var off = LABEL_OFFSET[town.slug] || DEFAULT_OFFSET;
      var dx = off[0], dy = off[1];
      var side = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'w' : 'e') : (dy < 0 ? 'n' : 's');
      return L.divIcon({
        className: 'mh-pin-wrap mh-pin-wrap--labeled',
        html: '' +
          '<svg class="mh-leader" width="1" height="1" aria-hidden="true">' +
          '<line x1="0" y1="0" x2="' + dx + '" y2="' + dy + '"></line></svg>' +
          '<div class="mh-pin mh-pin--dot"></div>' +
          '<span class="mh-label mh-label--' + side + '" style="left:' + dx + 'px;top:' + dy + 'px">' +
          esc(town.name_zh) + '</span>',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        popupAnchor: [0, -6]
      });
    }

    var markers = [];
    towns.forEach(function (town) {
      if (!town.coord) return;
      var marker = L.marker([town.coord.lat, town.coord.lng], { icon: pinIcon(town), title: town.name_zh });
      marker.bindPopup(popupHtml(town), { minWidth: 230, maxWidth: 260, maxHeight: 340, className: 'mh-popup' });
      marker.on('popupopen', function (e) { wirePopup(e.popup, town); });
      marker.addTo(map);
      marker._mhSlug = town.slug;
      marker._mhTown = town;
      markers.push(marker);
    });

    var currentSlug = null;

    function refreshMarkers() {
      var labeled = map.getZoom() < LABEL_UNTIL_ZOOM;
      markers.forEach(function (m) {
        var mode = labeled ? 'label' : 'pin';
        if (m._mhMode !== mode) {
          m._mhMode = mode;
          m.setIcon(labeled ? labelIcon(m._mhTown) : pinIcon(m._mhTown));
        }
        if (m._icon) m._icon.classList.toggle('mh-pin-wrap--current', m._mhSlug === currentSlug);
      });
      window.ManholeDebug = window.ManholeDebug || {};
      window.ManholeDebug.labelMode = labeled;
    }

    function fitAllPins() {
      var pts = towns.map(function (t) { return t.coord; }).filter(Boolean)
        .map(function (c) { return [Number(c.lat), Number(c.lng)]; });
      if (pts.length > 1) {
        map.fitBounds(pts, { paddingTopLeft: [40, 40], paddingBottomRight: [60, 40] });
      } else {
        window.ListmapMapCore.fitLocations(map, towns.map(function (t) { return t.coord; }).filter(Boolean), [24, 24]);
      }
    }
    fitAllPins();
    refreshMarkers();
    map.on('zoomend', refreshMarkers);

    var hasFlown = false;
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        map.invalidateSize();
        if (!hasFlown) fitAllPins();
      }, 150);
    });

    // 卡片上的「在地圖上看」：把地圖捲到畫面上，再平滑飛到該鄉鎮已有的 coord 並開彈出層。
    function flyToTown(town) {
      if (!town || !town.coord) return;
      hasFlown = true;
      currentSlug = town.slug;
      var mapEl = document.getElementById('manhole-map');
      if (mapEl && mapEl.scrollIntoView) mapEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      refreshMarkers();
      var hit = markers.filter(function (m) { return m._mhSlug === town.slug; })[0];
      map.once('moveend', function () {
        refreshMarkers();
        if (hit) hit.openPopup();
      });
      map.flyTo([town.coord.lat, town.coord.lng], 11);
    }

    // 深連結：manhole.html#<slug> 直接打開該鄉鎮的釘點。
    function openFromHash() {
      var slug = (location.hash || '').replace(/^#/, '');
      if (!slug) return;
      var hit = markers.filter(function (m) { return m._mhSlug === slug; })[0];
      if (hit) { map.setView(hit.getLatLng(), 9.5); hit.openPopup(); }
    }
    window.addEventListener('hashchange', openFromHash);
    setTimeout(openFromHash, 0);

    window.ManholeDebug = window.ManholeDebug || {};
    window.ManholeDebug.dataCount = towns.length;
    window.ManholeDebug.pinCount = document.querySelectorAll('#manhole-map .mh-pin').length;
    window.ManholeDebug.map = true;
    window.ManholeDebug.leafletMap = map;
    return { map: map, flyToTown: flyToTown };
  }

  function stationsLine(town) {
    return town.stations && town.stations.length
      ? '<p class="mh-stations">背包客車站旅程對應車站：' + esc(town.stations.join('、')) + '</p>'
      : '';
  }

  function popupHtml(town) {
    return '' +
      '<div class="mh-pop">' +
      '<div class="mh-pop__head">' +
      '<img loading="lazy" data-mh-thumb="' + esc(town.image.thumb) + '" alt="' + esc(town.alt) + '"' +
      ' width="' + esc(town.image.thumb_width || 360) + '" height="' + esc(town.image.thumb_height || 360) + '">' +
      '<div>' +
      '<h3>' + esc(town.name_zh) + '</h3>' +
      '<p class="mh-pop__en">' + esc(town.prefecture) + ' · ' + esc(town.name_en) + '</p>' +
      '<p class="mh-pop__finish">' + esc(town.finish_zh) + '</p>' +
      '</div></div>' +
      '<h4>設計理念</h4>' +
      '<p class="mh-pop__concept">' + esc(town.design_concept_zh) + '</p>' +
      '<p class="mh-pop__ai">' + esc(AI_NOTE) + '</p>' +
      '<div class="mh-pop__actions">' +
      '<button type="button" class="mh-btn" data-mh-large="' + esc(town.image.large) + '">放大看大圖</button>' +
      '</div>' +
      '</div>';
  }

  // 縮圖在彈出層真的開啟時才載入。
  function wirePopup(popup, town) {
    var el = popup.getElement();
    if (!el) return;
    var img = el.querySelector('img[data-mh-thumb]');
    if (img && !img.src) img.src = img.getAttribute('data-mh-thumb');
    var btn = el.querySelector('[data-mh-large]');
    if (btn) {
      btn.addEventListener('click', function () {
        openLightbox(btn.getAttribute('data-mh-large'), town.alt, townLine(town) + '　' + AI_NOTE);
      });
    }
  }

  /* ---------- 卡片清單 ---------- */
  function buildGrid(towns, mapApi) {
    var grid = document.getElementById('mh-grid');
    var count = document.getElementById('mh-count');
    // 新的在前（依繪製日期、同日依資料順序）。
    var order = towns.map(function (t, i) { return { t: t, i: i }; }).sort(function (a, b) {
      var d = String(b.t.drawn_date).localeCompare(String(a.t.drawn_date));
      return d !== 0 ? d : a.i - b.i;
    }).map(function (x) { return x.t; });

    var batches = {};
    towns.forEach(function (t) { batches[t.batch] = true; });
    if (count) count.textContent = '已收集 ' + towns.length + ' 枚（共 ' + Object.keys(batches).length + ' 批）';

    order.forEach(function (town) {
      var card = document.createElement('article');
      card.className = 'mh-card';
      card.id = 'card-' + town.slug;
      card.setAttribute('data-slug', town.slug);
      card.innerHTML = '' +
        '<img class="mh-card__img" loading="lazy" src="' + esc(town.image.large) + '" alt="' + esc(town.alt) + '"' +
        ' width="' + esc(town.image.width || 1024) + '" height="' + esc(town.image.height || 1024) + '">' +
        '<div class="mh-card__body">' +
        '<h3>' + esc(town.name_zh) + ' <span class="mh-en">' + esc(town.name_en) + '</span></h3>' +
        '<p class="mh-meta"><span>' + esc(town.prefecture) + '</span>' +
        '<span class="mh-chip mh-chip--' + esc(town.finish) + '">' + esc(town.finish_zh) + '</span>' +
        '<span class="mh-chip mh-chip--batch">' + esc(town.batch) + '</span></p>' +
        '<p class="mh-theme">' + esc(town.theme_zh) + '</p>' +
        '<h4>設計理念</h4>' +
        '<p class="mh-concept">' + esc(town.design_concept_zh) + '</p>' +
        stationsLine(town) +
        '<p class="mh-ai">' + esc(AI_NOTE) + '　·　繪於 ' + esc(town.drawn_date) + '</p>' +
        '<div class="mh-actions"><button type="button" class="mh-btn" data-mh-fly>在地圖上看</button></div>' +
        '</div>';
      grid.appendChild(card);
      card.querySelector('img').addEventListener('click', function () {
        openLightbox(town.image.large, town.alt, townLine(town) + '　' + AI_NOTE);
      });
      card.querySelector('[data-mh-fly]').addEventListener('click', function () {
        if (mapApi && mapApi.flyToTown) mapApi.flyToTown(town);
      });
    });

    window.ManholeDebug = window.ManholeDebug || {};
    window.ManholeDebug.cardCount = order.length;
  }

  /* ---------- boot ---------- */
  function boot() {
    ensureLightbox();
    fetchJsonWithRetry(DATA_URL, 3).then(function (data) {
      var towns = (data && data.towns) || [];
      var mapApi = buildMap(towns);
      buildGrid(towns, mapApi);
    }).catch(function (err) {
      console.error('manhole: failed to load ' + DATA_URL, err);
      var map = document.getElementById('manhole-map');
      if (map) map.innerHTML = '<p style="padding:16px;text-align:center;">人孔蓋資料載入失敗，請重新整理頁面。</p>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
