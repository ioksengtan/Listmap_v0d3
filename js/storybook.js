/* 城市繪本集 storybook.html
 * 上半：世界地圖，一城市一個釘點（樣式刻意不同於故事釘點）。
 * 下半：翻頁繪本集，依繪製日期排序，支援鍵盤左右鍵與手機左右滑動，圖片延遲載入。
 * 地圖沿用 ListmapMapCore（Leaflet + OpenStreetMap 圖磚）。
 */
(function () {
  'use strict';

  var DATA_URL = 'data/storybook-cities.json';
  var AI_NOTE = '人工智慧繪製插畫，非實地寫生';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* Fetch JSON with retries — same resilience idea as PR #254's CDN retry:
     one transient network blip should not leave the page blank. */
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
            if (tries < attempts) {
              setTimeout(go, 300 * tries);
            } else {
              reject(err);
            }
          });
      }
      go();
    });
  }

  /* ---------- Lightbox ---------- */
  var lightbox, lightboxImg, lightboxCap;
  function ensureLightbox() {
    if (lightbox) return;
    lightbox = document.getElementById('sb-lightbox');
    lightboxImg = lightbox.querySelector('img');
    lightboxCap = lightbox.querySelector('.sb-lightbox__cap');
    lightbox.addEventListener('click', function (e) {
      if (e.target === lightbox || e.target.classList.contains('sb-lightbox__close')) closeLightbox();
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

  /* ---------- Map ---------- */
  function buildMap(cities) {
    var map = window.ListmapMapCore.createMap('storybook-map', { center: [20, 5], zoom: 2 });
    // 允許 1/4 級縮放：fitBounds 在 390px 窄螢幕才挑得到剛好框住七城的倍率，
    // 不會因整數縮放放不下而跳到世界圖重複的 zoom 0。
    map.options.zoomSnap = 0.25;

    // 台北、高雄相距僅約 1.2 度，世界視野下兩個釘點會疊成一點。
    // 縮放低於 PIN_SPREAD_UNTIL_ZOOM 時把兩個「圖示」反向錯開（台北往東北、
    // 高雄往西南，維持真實相對方位；只動圖示，資料座標不變），放大後移回原位。
    var PIN_SPREAD = { taipei: [6, -16], kaohsiung: [-6, 16] };
    var PIN_SPREAD_UNTIL_ZOOM = 4.5;

    var icon = function (offset) {
      var dx = offset ? offset[0] : 0;
      var dy = offset ? offset[1] : 0;
      var style = (dx || dy) ? ' style="margin-left:' + dx + 'px;margin-top:' + dy + 'px"' : '';
      return L.divIcon({
        className: 'sb-pin-wrap',
        html: '<div class="sb-pin"' + style + '><span class="sb-pin__glyph">⌁</span></div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [dx, dy - 16]
      });
    };
    var markers = [];
    cities.forEach(function (city) {
      if (!city.coord) return;
      var marker = L.marker([city.coord.lat, city.coord.lng], { icon: icon(null), title: city.name_zh });
      marker.bindPopup(popupHtml(city), { minWidth: 210, className: 'sb-popup' });
      marker.on('popupopen', function (e) { wirePopup(e.popup, city); });
      marker.addTo(map);
      marker._sbSlug = city.slug;
      markers.push(marker);
    });

    // 目前翻到哪座城市（由 flyToCity 設定）。用來替該城釘點加上選取樣式，
    // 不自動開彈出層——使用者正看下方繪本，不必每翻一頁就彈視窗。
    var currentSlug = null;

    // 同時處理兩件事：低倍縮放時台北／高雄圖示的錯位（PIN_SPREAD），
    // 以及目前城市釘點的選取樣式。放大／縮小（含 flyTo 收尾的 zoomend）都會重跑，
    // 因為 setIcon 會重建釘點的 DOM，選取樣式必須在重建後重新套上。
    function refreshMarkers() {
      var low = map.getZoom() < PIN_SPREAD_UNTIL_ZOOM;
      markers.forEach(function (m) {
        var offset = low ? PIN_SPREAD[m._sbSlug] : null;
        var key = offset ? offset.join() : '';
        if (m._sbSpreadKey !== key) {
          m._sbSpreadKey = key;
          m.setIcon(icon(offset));
        }
        if (m._icon) {
          m._icon.classList.toggle('sb-pin-wrap--current', m._sbSlug === currentSlug);
        }
      });
    }

    // 載入時把七個釘點全部框進畫面並留邊距；視窗改變大小時重新框。
    function fitAllPins() {
      window.ListmapMapCore.fitLocations(
        map,
        cities.map(function (c) { return c.coord; }).filter(Boolean),
        [24, 24]
      );
    }
    fitAllPins();
    refreshMarkers();
    map.on('zoomend', refreshMarkers);

    // 使用者只要依翻頁跳到過某城（hasFlown），改變大小就不再重設回世界全圖：
    // 僅 invalidateSize（維持中心，使該城續留視野）。尚未翻頁前仍維持框住全部釘點。
    var hasFlown = false;
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (hasFlown) map.invalidateSize();
        else fitAllPins();
      }, 150);
    });

    // 翻頁時平滑跳到該頁城市「已有的」coord（lat／lng），不另編座標、
    // 不改用地標座標。縮放 12 與 fitLocations 對單一釘點的倍率一致，清楚看出到站。
    // 沒有 coord 的頁：地圖停在原處（繪本仍可翻到）。
    function flyToCity(city) {
      if (!city || !city.coord) return;
      hasFlown = true;
      currentSlug = city.slug;
      refreshMarkers();
      map.flyTo([city.coord.lat, city.coord.lng], 12);
    }

    // Deep link: storybook.html#<slug> opens that city's pin.
    function openFromHash() {
      var slug = (location.hash || '').replace(/^#/, '');
      if (!slug) return;
      var hit = markers.filter(function (m) { return m._sbSlug === slug; })[0];
      if (hit) { map.setView(hit.getLatLng(), 4); hit.openPopup(); }
    }
    window.addEventListener('hashchange', openFromHash);
    setTimeout(openFromHash, 0);

    window.StorybookDebug = window.StorybookDebug || {};
    window.StorybookDebug.dataCount = cities.length;
    window.StorybookDebug.pinCount = document.querySelectorAll('#storybook-map .sb-pin').length;
    window.StorybookDebug.map = true;
    window.StorybookDebug.leafletMap = map;
    return { map: map, flyToCity: flyToCity };
  }

  function popupHtml(city) {
    var storyLink = city.related_story_id
      ? '<a class="sb-btn sb-btn--ghost" href="stories/' + esc(city.related_story_id) + '.html">看故事</a>'
      : '';
    return '' +
      '<div class="sb-pop">' +
      '<img loading="lazy" data-sb-thumb="' + esc(city.image.thumb) + '" alt="' + esc(city.alt) + '">' +
      '<h3>' + esc(city.name_zh) + '</h3>' +
      '<p class="sb-pop__en">' + esc(city.name_en) + ' · ' + esc(city.country) + '</p>' +
      '<p>' + esc(city.blurb) + '</p>' +
      '<p class="sb-pop__ai">' + esc(AI_NOTE) + '</p>' +
      '<div class="sb-pop__actions">' +
      '<button type="button" class="sb-btn" data-sb-large="' + esc(city.image.large) + '">放大看大圖</button>' +
      storyLink +
      '</div>' +
      '</div>';
  }

  // Thumbnails load lazily: only fetched when a popup actually opens.
  function wirePopup(popup, city) {
    var el = popup.getElement();
    if (!el) return;
    var img = el.querySelector('img[data-sb-thumb]');
    if (img && !img.src) img.src = img.getAttribute('data-sb-thumb');
    var btn = el.querySelector('[data-sb-large]');
    if (btn) {
      btn.addEventListener('click', function () {
        openLightbox(btn.getAttribute('data-sb-large'), city.alt, city.name_zh + '　' + AI_NOTE);
      });
    }
  }

  /* ---------- Flipbook ---------- */
  function buildBook(cities, mapApi) {
    var pages = cities.slice().sort(function (a, b) {
      return String(a.drawn_date).localeCompare(String(b.drawn_date));
    });
    var track = document.getElementById('sb-track');
    var counter = document.getElementById('sb-counter');
    var prev = document.getElementById('sb-prev');
    var next = document.getElementById('sb-next');
    var viewport = document.getElementById('sb-viewport');
    var current = 0;

    pages.forEach(function (city, i) {
      var page = document.createElement('div');
      page.className = 'sb-page';
      var storyLink = city.related_story_id
        ? '<a class="sb-storylink" href="stories/' + esc(city.related_story_id) + '.html">看看這座城市的故事 →</a>'
        : '';
      page.innerHTML = '' +
        '<figure class="sb-figure">' +
        '<img data-sb-src="' + esc(city.image.large) + '" alt="' + esc(city.alt) + '" width="1120" height="1400">' +
        '<figcaption>' +
        '<h3>' + esc(city.name_zh) + ' <span class="sb-en">' + esc(city.name_en) + '</span></h3>' +
        '<p class="sb-blurb">' + esc(city.blurb) + '</p>' +
        '<p class="sb-ai">' + esc(AI_NOTE) + '　·　繪於 ' + esc(city.drawn_date) + '</p>' +
        storyLink +
        '</figcaption>' +
        '</figure>';
      track.appendChild(page);
      var img = page.querySelector('img');
      img.addEventListener('click', function () {
        openLightbox(city.image.large, city.alt, city.name_zh + '　' + AI_NOTE);
      });
    });

    var imgs = track.querySelectorAll('img[data-sb-src]');
    function loadPage(i) {
      [i - 1, i, i + 1].forEach(function (k) {
        if (k < 0 || k >= imgs.length) return;
        var img = imgs[k];
        if (!img.src && img.getAttribute('data-sb-src')) img.src = img.getAttribute('data-sb-src');
      });
    }
    // 第一次呼叫（go(0)）只就定位，不動地圖——保留「框住全部釘點」的世界視野。
    // 之後使用者翻頁（按鈕／鍵盤／滑動都走這裡，含回到第一頁）才平滑跳到該城。
    var started = false;
    function go(i) {
      current = Math.max(0, Math.min(pages.length - 1, i));
      track.style.transform = 'translateX(' + (-current * 100) + '%)';
      counter.textContent = (current + 1) + ' / ' + pages.length;
      prev.disabled = current === 0;
      next.disabled = current === pages.length - 1;
      loadPage(current);
      if (started && mapApi && mapApi.flyToCity) mapApi.flyToCity(pages[current]);
      started = true;
      window.StorybookDebug = window.StorybookDebug || {};
      window.StorybookDebug.currentIndex = current;
      window.StorybookDebug.currentSlug = pages[current] ? pages[current].slug : null;
    }

    prev.addEventListener('click', function () { go(current - 1); });
    next.addEventListener('click', function () { go(current + 1); });

    // Keyboard: left / right arrows flip pages (desktop).
    document.addEventListener('keydown', function (e) {
      if (lightbox && lightbox.classList.contains('is-open')) return;
      if (e.key === 'ArrowLeft') { go(current - 1); }
      else if (e.key === 'ArrowRight') { go(current + 1); }
    });

    // Touch swipe (mobile).
    var startX = null, startY = null, dragging = false;
    viewport.addEventListener('touchstart', function (e) {
      startX = e.touches[0].clientX; startY = e.touches[0].clientY; dragging = true;
    }, { passive: true });
    viewport.addEventListener('touchend', function (e) {
      if (!dragging || startX === null) return;
      dragging = false;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) go(current + 1); else go(current - 1);
      }
      startX = startY = null;
    }, { passive: true });

    go(0);
    window.StorybookDebug = window.StorybookDebug || {};
    window.StorybookDebug.bookPages = pages.length;
  }

  /* ---------- boot ---------- */
  function boot() {
    ensureLightbox();
    fetchJsonWithRetry(DATA_URL, 3).then(function (data) {
      var cities = (data && data.cities) || [];
      var mapApi = buildMap(cities);
      buildBook(cities, mapApi);
    }).catch(function (err) {
      console.error('storybook: failed to load ' + DATA_URL, err);
      var map = document.getElementById('storybook-map');
      if (map) map.innerHTML = '<p style="padding:16px;text-align:center;">繪本資料載入失敗，請重新整理頁面。</p>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
