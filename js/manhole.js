/* 人孔蓋收集 manhole.html
 * 版面與互動對齊車站戳章集（station-stamps.html）：地圖一欄、內文一欄，內文一次只顯示一枚。
 * - 點地圖釘點：選中該鄉鎮、更新內文，並打開彈出說明。
 * - 「上一枚」「下一枚」：關掉彈出說明，地圖 setView 到該鄉鎮。
 * - 「查看全部鄉鎮」：總覽全部釘點。初次載入先顯示第一枚，地圖做總覽。
 * - 點大圖用 <dialog> 放大。
 * 地圖保留人孔蓋頁自己的釘點：低倍縮放是小圓點＋引線＋中文名標籤，放大後換成人孔蓋縮圖。
 * 地圖沿用 ListmapMapCore（Leaflet + OpenStreetMap 圖磚）。
 */
(function () {
  'use strict';

  var DATA_URL = 'data/manhole-covers.json';
  var AI_NOTE = '人工智慧生成的原創圖樣，不是真實人孔蓋';
  // 翻到上一枚／下一枚時的地圖縮放；與舊版「在地圖上看」的 flyTo 倍率相同，會顯示縮圖釘點。
  var FLIP_ZOOM = 11;

  function byId(id) { return document.getElementById('mh-' + id); }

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

  function townLine(town) {
    return town.prefecture + '　' + town.name_zh;
  }

  /* ---------- 放大大圖（<dialog>，對齊車站戳章集） ---------- */
  function showLarge(town) {
    var dialog = byId('dialog');
    var img = dialog.querySelector('img');
    img.src = town.image.large;
    img.alt = town.alt;
    byId('dialog-title').textContent = town.name_zh + '人孔蓋';
    dialog.querySelector('.mh-dialog__cap').textContent = townLine(town) + '　' + AI_NOTE;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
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
      '<button type="button" class="mh-btn" data-mh-large>放大圖樣</button>' +
      '</div>' +
      '</div>';
  }

  // 縮圖在彈出說明真的開啟時才載入。
  function wirePopup(popup, town) {
    var el = popup.getElement();
    if (!el) return;
    var img = el.querySelector('img[data-mh-thumb]');
    if (img && !img.src) img.src = img.getAttribute('data-mh-thumb');
    var btn = el.querySelector('[data-mh-large]');
    if (btn && !btn._mhWired) {
      btn._mhWired = true;
      btn.addEventListener('click', function () { showLarge(town); });
    }
  }

  /* ---------- 收集 ---------- */
  function buildCollection(allTowns) {
    var towns = allTowns.filter(function (t) { return t.coord; });
    // 新的在前（依繪製日期、同日依資料順序）。
    towns = towns.map(function (t, i) { return { t: t, i: i }; }).sort(function (a, b) {
      var d = String(b.t.drawn_date).localeCompare(String(a.t.drawn_date));
      return d !== 0 ? d : a.i - b.i;
    }).map(function (x) { return x.t; });

    var map = window.ListmapMapCore.createMap('manhole-map', { center: [36.5, 137], zoom: 5 });
    // 允許 1/4 級縮放：fitBounds 在 390px 窄螢幕才挑得到剛好框住全部鄉鎮的倍率。
    map.options.zoomSnap = 0.25;

    var book = byId('book');
    var picture = byId('image');
    var counter = byId('counter');
    var prev = byId('prev');
    var next = byId('next');
    var current = 0;
    var isOverview = true;

    // 釘點一律畫在資料的真實座標（town.coord）。低倍縮放時，東京一帶、九州、近畿與中部、
    // 台灣三個鄉鎮區彼此很近，所以改成「小圓點＋引線＋中文名標籤」，用位移把標籤拉開；
    // 放大到 LABEL_UNTIL_ZOOM 以上才換成人孔蓋縮圖釘點，不擋地圖。
    var LABEL_UNTIL_ZOOM = 9;
    // 引線終點相對真實座標的位移（像素，x 向右、y 向下）。
    // 標籤朝哪一側由 |x| 與 |y| 較大者決定（labelIcon），所以同一欄的 |x| 要不小於 |y|。
    // 總覽地圖同時框住日本與台灣（390 像素寬時約 390×309）：
    // 右側（太平洋）一欄由北到南：札幌市、函館市、青森市、仙台市、日光市、東京一帶五區、橫濱市；
    // 盛岡市、水戶市、靜岡市朝右，疊成夾在釘點與右側一欄之間的內側一欄；
    // 金澤市、富山市、白川村、高山市、松本市朝上（日本海）疊成一欄；
    // 名古屋市、京都市、奈良市、大阪市、神戶市、松山市、高知市朝下（太平洋）疊成一欄，底端留給右下角的地圖版權列；
    // 左側（東海）一欄由北到南：岡山市、廣島市、北九州市、別府市、長崎市、熊本市、鹿兒島市、宮崎市；
    // 沖繩與台灣：那霸市朝上，瑞芳區、平溪區、礁溪鄉、池上鄉朝右，
    // 鹿港鎮、魚池鄉、馬公市（澎湖）、美濃區、恆春鎮朝左，避開左下角的「查看全部鄉鎮」按鈕。
    // 以 390×844 視窗的總覽量測過（44 枚）：任兩個標籤不重疊、標籤不蓋到釘點、按鈕與地圖版權列，也都在地圖容器內。
    var LABEL_OFFSET = {
      // 右側（太平洋）一欄由北到南（11 枚）
      sapporo: [72, -42],
      hakodate: [76, -34],
      aomori: [76, -23],
      sendai: [75, -25],
      nikko: [83, -18],
      taito: [83, -7],
      sumida: [82, 13],
      chiyoda: [83, 33],
      shibuya: [83, 53],
      minato: [83, 73],
      yokohama: [92, 91],
      // 東北與關東、東海內側一欄朝右（3 枚），夾在釘點與右側一欄之間
      morioka: [12, 0],
      mito: [17, 0],
      shizuoka: [31, 10],
      // 北陸與中部朝上（日本海）一欄（5 枚）
      kanazawa: [-3, -93],
      toyama: [-7, -72],
      shirakawa: [-5, -56],
      takayama: [-7, -37],
      matsumoto: [-12, -17],
      // 中部與近畿、四國朝下（太平洋）一欄（7 枚）
      nagoya: [20, 23],
      kyoto: [31, 41],
      nara: [30, 59],
      osaka: [33, 79],
      kobe: [35, 99],
      matsuyama: [51, 112],
      kochi: [46, 130],
      // 左側（東海）一欄由北到南（8 枚）
      okayama: [-84, -83],
      hiroshima: [-74, -66],
      kitakyushu: [-63, -50],
      beppu: [-67, -35],
      nagasaki: [-56, -19],
      kumamoto: [-62, 1],
      kagoshima: [-61, 12],
      miyazaki: [-67, 34],
      // 沖繩與台灣（10 枚），避開左下角「查看全部鄉鎮」按鈕
      naha: [0, -10],
      ruifang: [24, 9],
      pingxi: [28, 28],
      jiaoxi: [47, 47],
      chishang: [54, 54],
      lugang: [-56, -45],
      yuchi: [-59, -26],
      magong: [-50, -9],
      meinong: [-56, 6],
      hengchun: [-58, 20]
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

    var markers = towns.map(function (town, index) {
      var marker = L.marker([town.coord.lat, town.coord.lng], { icon: pinIcon(town), title: town.name_zh });
      marker.bindPopup(popupHtml(town), { minWidth: 230, maxWidth: 260, maxHeight: 340, className: 'mh-popup', autoPanPadding: [12, 12] });
      marker.on('popupopen', function (e) {
        wirePopup(e.popup, town);
        select(index);
      });
      marker.addTo(map);
      marker._mhSlug = town.slug;
      marker._mhTown = town;
      return marker;
    });

    // 換圖示（縮放切換標籤／縮圖）後，目前釘點的樣式與 aria 屬性都要重新標上。
    function refreshMarkers() {
      var labeled = map.getZoom() < LABEL_UNTIL_ZOOM;
      markers.forEach(function (m, i) {
        var mode = labeled ? 'label' : 'pin';
        if (m._mhMode !== mode) {
          m._mhMode = mode;
          m.setIcon(labeled ? labelIcon(m._mhTown) : pinIcon(m._mhTown));
        }
        var el = m.getElement();
        if (!el) return;
        el.classList.toggle('mh-pin-wrap--current', i === current);
        el.setAttribute('aria-current', i === current ? 'true' : 'false');
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', m._mhTown.name_zh);
      });
      window.ManholeDebug = window.ManholeDebug || {};
      window.ManholeDebug.labelMode = labeled;
    }

    function select(index) {
      current = index;
      var town = towns[index];
      picture.src = town.image.large;
      picture.alt = town.alt;
      picture.width = town.image.width || 1024;
      picture.height = town.image.height || 1024;
      byId('name').innerHTML = esc(town.name_zh) + ' <span class="mh-en">' + esc(town.name_en) + '</span>';
      byId('prefecture').textContent = town.prefecture;
      var finish = byId('finish');
      finish.className = 'mh-chip mh-chip--' + town.finish;
      finish.textContent = town.finish_zh;
      byId('batch').textContent = town.batch;
      byId('theme').textContent = town.theme_zh;
      byId('concept').textContent = town.design_concept_zh;
      var stations = byId('stations');
      var hasStations = !!(town.stations && town.stations.length);
      stations.hidden = !hasStations;
      stations.textContent = hasStations ? '背包客車站旅程對應車站：' + town.stations.join('、') : '';
      byId('ai').textContent = AI_NOTE + '　·　繪於 ' + town.drawn_date;
      counter.textContent = (index + 1) + ' / ' + towns.length;
      prev.disabled = index === 0;
      next.disabled = index === towns.length - 1;
      refreshMarkers();
      window.ManholeDebug = window.ManholeDebug || {};
      window.ManholeDebug.currentSlug = town.slug;
      window.ManholeDebug.currentIndex = index;
    }

    function flip(index) {
      if (index < 0 || index >= towns.length) return;
      map.closePopup();
      map.stop();
      isOverview = false;
      select(index);
      map.setView([towns[index].coord.lat, towns[index].coord.lng], FLIP_ZOOM);
    }

    // 不做縮放動畫：Leaflet 縮放動畫進行中會忽略接著的 setView，翻頁或深連結就對不到鄉鎮。
    function fitAllPins() {
      var pts = towns.map(function (t) { return [Number(t.coord.lat), Number(t.coord.lng)]; });
      if (pts.length > 1) {
        map.fitBounds(pts, { paddingTopLeft: [40, 40], paddingBottomRight: [60, 70], animate: false });
      } else {
        window.ListmapMapCore.fitLocations(map, towns.map(function (t) { return t.coord; }), [24, 24]);
      }
    }

    function overview() {
      map.closePopup();
      map.stop();
      isOverview = true;
      fitAllPins();
    }

    // 深連結：manhole.html#<slug> 直接選中並打開該鄉鎮的釘點。
    function openFromHash() {
      var slug = decodeURIComponent((location.hash || '').replace(/^#/, ''));
      if (!slug) return false;
      for (var i = 0; i < towns.length; i += 1) {
        if (towns[i].slug === slug) {
          map.closePopup();
          map.stop();
          isOverview = false;
          select(i);
          map.setView(markers[i].getLatLng(), FLIP_ZOOM);
          markers[i].openPopup();
          return true;
        }
      }
      return false;
    }

    map.on('zoomend', refreshMarkers);
    // 使用者自己拖曳地圖後就不再是總覽，視窗改變大小時不要把畫面拉回總覽。
    map.on('dragstart', function () { isOverview = false; });

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        map.invalidateSize();
        if (isOverview) fitAllPins();
      }, 150);
    });
    window.addEventListener('hashchange', openFromHash);

    prev.addEventListener('click', function () { flip(current - 1); });
    next.addEventListener('click', function () { flip(current + 1); });
    byId('enlarge').addEventListener('click', function () { showLarge(towns[current]); });
    byId('overview').addEventListener('click', overview);
    byId('overview').disabled = false;

    var batches = {};
    towns.forEach(function (t) { batches[t.batch] = true; });
    byId('count').textContent = '已收集 ' + towns.length + ' 枚（共 ' + Object.keys(batches).length + ' 批）';

    select(0);
    book.hidden = false;
    byId('status').hidden = true;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        map.invalidateSize();
        if (!openFromHash()) overview();
      });
    });

    window.ManholeDebug = window.ManholeDebug || {};
    window.ManholeDebug.dataCount = allTowns.length;
    window.ManholeDebug.pinCount = document.querySelectorAll('#manhole-map .mh-pin').length;
    window.ManholeDebug.coversCount = document.querySelectorAll('#mh-book:not([hidden]) .mh-figure').length;
    window.ManholeDebug.order = towns.map(function (t) { return t.slug; });
    window.ManholeDebug.map = true;
    window.ManholeDebug.leafletMap = map;
  }

  /* ---------- boot ---------- */
  function boot() {
    fetchJsonWithRetry(DATA_URL, 3).then(function (data) {
      var towns = (data && data.towns) || [];
      if (!towns.length) throw new Error('No manhole covers');
      buildCollection(towns);
    }).catch(function (err) {
      console.error('manhole: failed to load ' + DATA_URL, err);
      byId('status').textContent = '人孔蓋資料載入失敗，請重新整理頁面。';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
