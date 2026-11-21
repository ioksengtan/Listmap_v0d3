/**
 * 正式故事地圖的「區域能量」圖層（預設關閉）。
 *
 * 行為：
 *  - 在地圖右上角的圖層開關加一個「區域能量」疊加層，預設不勾選。
 *  - 關閉時完全不動作：不 fetch、不載入任何檔案，故事釘點與地圖其餘行為維持原樣。
 *  - 第一次從圖層開關打開時，才去讀 exp/area_energy.json，畫各區域暈染與能量數字。
 *  - 畫法沿用 exp/map-flower.html（實驗乙）：一週花 80 公里光暈、深淺依最佳進度、
 *    達標出現灰色虛線花標、彈窗顯示三種花型進度與能量。
 *
 * 只掛在首頁（index.html 載入本檔並由 index.js 呼叫 attach）。實驗頁與資料不受影響。
 */
(function (root) {
  'use strict';

  var WEEK_RADIUS_M = 80 * 1000;
  var FLOWER_ORDER = ['weekend', 'week', 'fortnight'];
  var FLOWER_LABEL = { weekend: '長週末花', week: '一週花', fortnight: '兩週花' };
  var FLOWER_NEED = {
    weekend: { energy: 22, stories: 2, landmarks: 6 },
    week: { energy: 40, stories: 3, landmarks: 12 },
    fortnight: { energy: 70, stories: 5, landmarks: 20 }
  };
  // 與 exp/map-flower.html 相同的鎖定暈染色。
  var AREA_FILL = {
    'tw-hsinchu': '#E8A838',
    'tw-yangmingshan': '#5B8C5A',
    'jp-makuhari': '#4A90A4',
    'fr-nantes': '#C45C6A',
    'tw-taipei': '#A8584F',
    'jp-tokyo': '#5A6BA8'
  };
  var COUNTRY_LABEL = { tw: '台灣', jp: '日本', fr: '法國' };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clamp01(n) {
    if (!isFinite(n) || n < 0) return 0;
    return n > 1 ? 1 : n;
  }

  function flowerProgress(flower, key) {
    var need = FLOWER_NEED[key];
    return Math.min(
      clamp01(flower.energy / need.energy),
      clamp01(flower.story_count / need.stories),
      clamp01(flower.landmark_count / need.landmarks)
    );
  }

  function maxProgress(area) {
    return Math.max.apply(null, FLOWER_ORDER.map(function (key) {
      return flowerProgress(area.flowers[key], key);
    }));
  }

  function darkenHex(hex, factor) {
    var raw = String(hex || '').replace('#', '');
    var n = parseInt(raw, 16);
    var r = Math.round(((n >> 16) & 255) * factor);
    var g = Math.round(((n >> 8) & 255) * factor);
    var b = Math.round((n & 255) * factor);
    return '#' + [r, g, b].map(function (c) {
      return (c < 16 ? '0' : '') + c.toString(16);
    }).join('');
  }

  function isPublished(area) {
    if (area.published === true) return true;
    return FLOWER_ORDER.some(function (key) {
      var f = area.flowers[key];
      return f && f.published === true;
    });
  }

  function isDraftReady(area) {
    return FLOWER_ORDER.some(function (key) {
      return area.flowers[key] && area.flowers[key].bloom_ready;
    });
  }

  function pct(n) {
    return Math.round(n * 100);
  }

  function popupHtml(area) {
    var rows = FLOWER_ORDER.map(function (key) {
      var f = area.flowers[key];
      var ready = f.bloom_ready ? '可以開花（草稿）' : '尚未達標';
      return FLOWER_LABEL[key] + ' ' + pct(flowerProgress(f, key)) + '%'
        + ' · 能量 ' + esc(f.energy) + ' · ' + ready;
    }).join('<br>');
    return (
      '<strong>' + esc(area.name) + '</strong>'
      + '（' + esc(COUNTRY_LABEL[area.country] || area.country) + '）<br>'
      + rows
      + '<br><span style="color:#6b6258">實驗試算 · 達標只標記草稿，不自動發布</span>'
    );
  }

  function flowerIconHtml(published) {
    var base = 'width:18px;height:18px;border-radius:50%;box-shadow:0 0 0 3px rgba(255,253,248,0.7);';
    if (published) {
      return '<div style="' + base + 'background:#d9a441;border:2px solid #8a3b12;"></div>';
    }
    return '<div style="' + base + 'background:#cfc8bc;border:2px dashed #6b6258;"></div>';
  }

  function renderAreas(layer, areas) {
    areas.forEach(function (area) {
      if (!area || !area.centroid) return;
      var fill = AREA_FILL[area.id];
      if (!fill) return;
      var latlng = [area.centroid.lat, area.centroid.lng];
      var circle = L.circle(latlng, {
        radius: WEEK_RADIUS_M,
        color: darkenHex(fill, 0.68),
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.12 + 0.43 * maxProgress(area),
        opacity: 0.9
      });
      circle.bindPopup(popupHtml(area));
      layer.addLayer(circle);

      if (isDraftReady(area) || isPublished(area)) {
        var marker = L.marker(latlng, {
          icon: L.divIcon({
            className: '',
            html: flowerIconHtml(isPublished(area)),
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          zIndexOffset: 400
        });
        marker.bindPopup(popupHtml(area));
        layer.addLayer(marker);
      }
    });
  }

  /**
   * Attach the (default-off) energy overlay and its toggle to a Leaflet map.
   * Nothing is fetched until the overlay is switched on for the first time.
   */
  function attach(map) {
    if (!map || typeof L === 'undefined' || map._listmapEnergyAttached) return;
    map._listmapEnergyAttached = true;

    var energyLayer = L.layerGroup();
    var loaded = false;
    var loading = false;

    L.control.layers(null, { '區域能量（實驗）': energyLayer }, { collapsed: true }).addTo(map);

    function loadOnce() {
      if (loaded || loading) return;
      loading = true;
      var url = (root.ListmapData && root.ListmapData.assetUrl)
        ? root.ListmapData.assetUrl('exp/area_energy.json')
        : 'exp/area_energy.json';
      fetch(url, { cache: 'no-store' })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          renderAreas(energyLayer, (data && data.areas) || []);
          loaded = true;
          loading = false;
        })
        .catch(function (err) {
          loading = false;
          if (root.console && console.error) {
            console.error('區域能量圖層載入失敗：' + err.message);
          }
        });
    }

    map.on('overlayadd', function (e) {
      if (e && e.layer === energyLayer) loadOnce();
    });
  }

  root.ListmapEnergyLayer = { attach: attach };
})(window);
