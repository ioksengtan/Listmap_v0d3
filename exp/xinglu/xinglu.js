/*
 * 行旅闖關：瀏覽器介面。規則在 xinglu-core.js（XingluCore）。
 * 地點圖的移動與尋路邏輯參考 tacticsrpg 專案的大地圖程式改寫：
 * 逐步移動（沿路徑在緯度經度間內插）、鏡頭跟隨（Leaflet panTo）、抵達觸發、
 * 總覽（fitBounds 顯示全部站點）、持交通卡出發。
 */
(function () {
    'use strict';

    var Core = window.XingluCore;
    var STORAGE_KEY = Core.STORAGE_KEY;
    var WALK_ZOOM = 13;

    var world = null;
    var state = null;
    var mapView = null;
    var walk = null;            // 走路動畫進行中的資料
    var orderPicks = [];        // 排順序題目前點選的順序（只在畫面上）
    var orderKey = '';
    var toastTimer = 0;

    var el = {
        status: document.getElementById('xl-status'),
        panel: document.getElementById('xl-panel'),
        map: document.getElementById('xl-map'),
        toast: document.getElementById('xl-toast'),
        overview: document.getElementById('xl-btn-overview'),
        follow: document.getElementById('xl-btn-follow')
    };

    /* ================= 美術：正式圖與程式繪圖備援 ================= */
    // 正式圖在 assets/（清單見 assets/manifest.json）：每張圖都有 1 倍與 2 倍（檔名多 @2x）。
    // 一般用 srcset 讓瀏覽器依螢幕像素密度挑選；點開的卡片大圖固定用 2 倍圖。
    // 清單讀不到、或某張圖載入失敗時，該圖改用下面的程式繪圖，不在主控台丟錯誤。
    var Art = (function () {
        var manifest = null;
        var broken = {};
        var listeners = [];
        var queued = false;
        var FILE_1X = /^[a-z]+\/[a-z0-9-]+\.png$/;
        var FILE_2X = /^[a-z]+\/[a-z0-9-]+@2x\.png$/;

        function load() {
            return fetch('assets/manifest.json', { cache: 'no-cache' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .catch(function () { return null; })
                .then(function (m) { manifest = m && m.assets && typeof m.assets === 'object' ? m : null; });
        }

        function entry(key) {
            if (!manifest || !key || broken[key]) return null;
            var a = manifest.assets[key];
            if (!a || !FILE_1X.test(a.file) || !FILE_2X.test(a.file2x) || !Array.isArray(a.size)) return null;
            return a;
        }
        function has(key) { return !!entry(key); }

        // opts.big：只用 2 倍圖（大圖）；否則 srcset 依螢幕像素密度選 1 倍或 2 倍。
        function img(key, opts) {
            var a = entry(key);
            if (!a) return '';
            opts = opts || {};
            var one = 'assets/' + a.file, two = 'assets/' + a.file2x;
            var k = opts.big ? 2 : 1;
            return '<img data-art="' + key + '"' +
                (opts.big ? ' src="' + two + '"' : ' src="' + one + '" srcset="' + one + ' 1x, ' + two + ' 2x"') +
                ' width="' + a.size[0] * k + '" height="' + a.size[1] * k + '"' +
                ' alt="' + escapeHtml(opts.alt || '') + '"' + (opts.cls ? ' class="' + opts.cls + '"' : '') +
                ' draggable="false">';
        }

        // 圖片載入失敗：記下來，重畫成程式繪圖。
        function markBroken(key) {
            if (!key || broken[key]) return;
            broken[key] = true;
            if (queued) return;
            queued = true;
            setTimeout(function () {
                queued = false;
                listeners.forEach(function (fn) { fn(); });
            }, 0);
        }
        document.addEventListener('error', function (ev) {
            var t = ev.target;
            if (!t || t.tagName !== 'IMG') return;
            markBroken(t.getAttribute('data-art'));
        }, true);
        // 先在背景請求稍後才會第一次出現的圖（例如過關畫面的交通卡），
        // 載入失敗的話在顯示前就改用程式繪圖，不會先閃一下破圖再換掉。
        function preload(key) {
            var a = entry(key);
            if (!a) return;
            var im = new Image();
            im.onerror = function () { markBroken(key); };
            im.srcset = 'assets/' + a.file + ' 1x, assets/' + a.file2x + ' 2x';
            im.src = 'assets/' + a.file;
        }
        function onBroken(fn) { listeners.push(fn); }
        function brokenKeys() { return Object.keys(broken); }

        /* ---- 地點圖示 ---- */
        var STATION_COLORS = { pending: '#8a7d68', current: '#c0392b', cleared: '#3f7a4f', target: '#1f5f8b' };
        function stationSvg(status, label) {
            var c = STATION_COLORS[status] || STATION_COLORS.pending;
            var inner = status === 'cleared'
                ? '<path d="M11 18 l5 5 l9 -11" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>'
                : '<text x="18" y="23" text-anchor="middle" font-size="14" font-weight="700" fill="#fff" font-family="sans-serif">' + label + '</text>';
            var ring = status === 'target' ? '<circle cx="18" cy="18" r="16.5" fill="none" stroke="#e3b04b" stroke-width="3" stroke-dasharray="4 3"/>' : '';
            return '<svg viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<circle cx="18" cy="18" r="13" fill="' + c + '" stroke="#fff" stroke-width="3"/>' + inner + ring + '</svg>';
        }
        // status：pending／current／target／cleared；done：這一站是否已過關（決定用哪一張插畫）。
        function station(id, status, label, done) {
            var key = 'station-' + id + '-' + (done ? 'cleared' : 'locked');
            if (!has(key)) return stationSvg(status, label);
            return '<span class="xl-pin-art is-' + status + '">' + img(key) + '<b class="xl-pin-num">' + label + '</b></span>';
        }

        /* ---- 玩家 ---- */
        // 程式繪圖的背包旅人：frame 0 為站立，1～4 為行走幀。
        function playerSvg(frame) {
            var swing = [0, 7, 2, -7, -2][frame] || 0;
            return '<svg viewBox="0 0 40 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<ellipse cx="20" cy="41" rx="9" ry="2.5" fill="rgba(0,0,0,0.25)"/>' +
                '<line x1="18" y1="28" x2="' + (18 - swing) + '" y2="39" stroke="#2b2620" stroke-width="4" stroke-linecap="round"/>' +
                '<line x1="22" y1="28" x2="' + (22 + swing) + '" y2="39" stroke="#2b2620" stroke-width="4" stroke-linecap="round"/>' +
                '<rect x="24" y="14" width="8" height="12" rx="2" fill="#d98a1c" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<rect x="13" y="13" width="14" height="17" rx="5" fill="#e3b04b" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<circle cx="20" cy="8" r="6" fill="#f6d7b0" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<path d="M13.5 6 q6.5 -7 13 0 z" fill="#2f4a3a"/>' +
                '</svg>';
        }
        // 行走格依 1 → 2 → 3 → 2 循環；站立用第 2 格。
        var WALK_CYCLE = [1, 2, 3, 2];
        function playerKey(dir, step) {
            return 'player-' + dir + '-' + (step ? WALK_CYCLE[(step - 1) % 4] : 2);
        }
        // dir：down／left／right／up；step：0 為站立，1～4 為行走循環第幾格。
        function player(dir, step) {
            var key = playerKey(dir, step);
            return has(key) ? img(key) : playerSvg(step);
        }

        /* ---- 交通卡 ---- */
        function ticketSvg() {
            return '<svg viewBox="0 0 96 54" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<rect x="1" y="1" width="94" height="52" rx="7" fill="#fdfbf5" stroke="#1f5f8b" stroke-width="2"/>' +
                '<rect x="1" y="1" width="20" height="52" rx="7" fill="#1f5f8b"/>' +
                '<circle cx="11" cy="27" r="5" fill="#fdfbf5"/>' +
                '<line x1="28" y1="16" x2="86" y2="16" stroke="#1f5f8b" stroke-width="2"/>' +
                '<text x="57" y="35" text-anchor="middle" font-size="12" font-weight="700" fill="#1f5f8b" font-family="sans-serif">交通卡</text>' +
                '<line x1="28" y1="44" x2="70" y2="44" stroke="#c9bda6" stroke-width="2" stroke-dasharray="3 2"/>' +
                '</svg>';
        }
        // 正式圖是空白交通卡，站名由程式排在卡面中央。
        function ticket(name) {
            if (!has('transit-card')) return '<div class="xl-ticket-art">' + ticketSvg() + '</div>';
            return '<div class="xl-ticketface">' + img('transit-card', { alt: '交通卡' }) +
                '<span class="xl-ticketface-name">' + escapeHtml(name) + '</span></div>';
        }

        /* ---- 卡片 ---- */
        function cardBackSvg() {
            return '<svg viewBox="0 0 200 280" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<rect x="4" y="4" width="192" height="272" rx="18" fill="#2c3550"/>' +
                '<rect x="18" y="18" width="164" height="244" rx="10" fill="none" stroke="#e3b04b" stroke-width="4" stroke-dasharray="10 6"/>' +
                '<circle cx="100" cy="140" r="36" fill="none" stroke="#e3b04b" stroke-width="7"/></svg>';
        }
        function cardBack() {
            return has('card-back') ? img('card-back', { alt: '' }) : cardBackSvg();
        }
        // 程式繪製的卡面底圖：與正式圖同樣是 200×280，插畫區與文字區位置相同，文字另外疊上。
        function cardFrontSvg(type) {
            var challenge = type === 'challenge';
            var c = challenge ? '#5f7f4a' : '#b8443a';
            var soft = challenge ? '#e7b84e' : '#e0927a';
            var mark = challenge
                ? '<path d="M100 72 l11 22 l24 3 l-18 16 l5 24 l-22 -12 l-22 12 l5 -24 l-18 -16 l24 -3 z" fill="#fff"/>'
                : '<path d="M108 66 l-26 50 h18 l-9 34 l32 -56 h-18 l12 -28 z" fill="#fff"/>';
            return '<svg viewBox="0 0 200 280" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<rect x="4" y="4" width="192" height="272" rx="18" fill="' + c + '"/>' +
                '<rect x="60" y="14" width="80" height="28" rx="12" fill="#fdf6e6"/>' +
                '<text x="100" y="35" text-anchor="middle" font-size="18" font-weight="700" fill="#2b2620" font-family="sans-serif">' + (challenge ? '挑戰' : '懲罰') + '</text>' +
                '<rect x="25" y="56" width="149" height="91" rx="10" fill="' + soft + '"/>' + mark +
                '<rect x="18" y="160" width="164" height="104" rx="10" fill="#fdf6e6"/></svg>';
        }
        var REWARD_TICKETS = { 'hint-plus': '提示券', 'retry': '重來券' };
        function cardText(card) {
            var lines = '<b class="xl-cf-title">' + escapeHtml(card.title) + '</b>';
            if (card.type === 'challenge') {
                var reward = card.rewards.length > 1
                    ? card.rewards.map(function (r) { return REWARD_TICKETS[r]; }).join('與') + '各一張'
                    : Core.REWARD_FACES[card.rewards[0]];
                lines += '<span class="xl-cf-rule">' + escapeHtml(card.face) + '</span>' +
                    '<span class="xl-cf-label">成功獎勵</span><span class="xl-cf-rule">' + escapeHtml(reward) + '</span>';
            } else {
                lines += '<span class="xl-cf-label">抽到即套用</span><span class="xl-cf-rule">' + escapeHtml(card.face) + '</span>';
            }
            return '<span class="xl-cf-text">' + lines + '</span>';
        }
        // 卡面：空白框＋卡面插畫（只露出插畫區）＋程式排的卡名與規則。big 為大圖（用 2 倍圖）。
        function cardFace(card, big) {
            var frameKey = 'card-frame-' + card.type;
            var artKey = manifest && manifest.cardFaces && manifest.cardFaces.map ? manifest.cardFaces.map[card.id] : null;
            var cls = 'xl-cf is-' + card.type + (big ? ' is-big' : '');
            if (has(frameKey) && has(artKey)) {
                return '<span class="' + cls + '">' + img(frameKey, { big: big, cls: 'xl-cf-frame' }) +
                    img(artKey, { big: big, cls: 'xl-cf-art' }) + cardText(card) + '</span>';
            }
            return '<span class="' + cls + ' is-drawn">' + cardFrontSvg(card.type) + cardText(card) + '</span>';
        }

        function title() {
            return has('title') ? img('title', { alt: '行旅闖關', cls: 'xl-rules-title' }) : '';
        }

        return {
            load: load, has: has, onBroken: onBroken, brokenKeys: brokenKeys, preload: preload,
            station: station, stationPlaceholder: stationSvg,
            player: player, playerKey: playerKey, playerPlaceholder: playerSvg,
            ticket: ticket, cardBack: cardBack, cardFace: cardFace, title: title
        };
    })();

    /* ================= 地圖 ================= */
    function stationStatus(id) {
        if (!state) return 'pending';
        if (id === state.current && state.phase !== 'traveling') return 'current';
        if (state.tickets.indexOf(id) >= 0 || (state.travel && state.travel.to === id)) return 'target';
        if (state.cleared.indexOf(id) >= 0) return 'cleared';
        return 'pending';
    }
    function routeNumber(id) { return world.route.indexOf(id) + 1; }
    function displayName(id) {
        return Core.namesHidden(state) && id !== state.current ? '？？？' : world.byId[id].name;
    }

    // 地點圖示 44×44（正式圖 64×64 縮小顯示）；總覽（縮放層級低於 WALK_ZOOM）時縮成 34×34。玩家 48×48，腳底錨點 (24, 42)。
    var PIN_FULL = 44, PIN_COMPACT = 34;
    function pinSize(zoom) { return zoom < WALK_ZOOM ? PIN_COMPACT : PIN_FULL; }
    function playerIcon(dir, step) {
        return L.divIcon({ className: 'xl-player', html: Art.player(dir, step), iconSize: [48, 48], iconAnchor: [24, 42] });
    }

    /*
     * 圖示錯開（只動畫面，不改站點座標資料）：
     * 依目前縮放層級把每站的真實位置換成像素座標，兩兩比對；太近的就沿兩點連線各推開一半，
     * 反覆幾輪直到任兩個圖示的橫向或縱向中心距離至少「圖示邊長 + 間隙」（正方形外框不相交）。順序與次數固定，結果是確定的。
     * gap 是圖示之間至少留的間隙（像素）。回傳每站的顯示像素位置；沒被推開的站就是原位。
     */
    // 總覽先用最小間隙；站名擠到放不下（會壓到圖示或別的站名）時，依序加大間隙再排一次。
    var DECLUTTER_GAPS = [4, 10, 16, 24, 34, 46];
    function declutterPoints(points, size, gap) {
        var min = size + gap;
        var pos = points.map(function (p) { return { x: p.x, y: p.y }; });
        for (var round = 0; round < 200; round++) {
            var moved = false;
            for (var i = 0; i < pos.length; i++) {
                for (var j = i + 1; j < pos.length; j++) {
                    var dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
                    // 圖示是正方形：橫向或縱向任一方向的距離達到 min 就不重疊。
                    var d = Math.max(Math.abs(dx), Math.abs(dy));
                    if (d >= min - 0.01) continue;
                    if (d < 0.5) {   // 幾乎同一點：依序號給固定方向
                        var a = (j * 2.399963) % (2 * Math.PI);
                        dx = Math.cos(a); dy = Math.sin(a); d = Math.max(Math.abs(dx), Math.abs(dy));
                    }
                    // 沿兩點連線各推開一半，直到橫或縱距離剛好是 min。
                    var k = ((min + 0.1) / d - 1) / 2;
                    pos[i].x -= dx * k; pos[i].y -= dy * k;
                    pos[j].x += dx * k; pos[j].y += dy * k;
                    moved = true;
                }
            }
            if (!moved) break;
        }
        return pos;
    }
    function overlapArea(a, b) {
        var w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
        var h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
        return w > 0 && h > 0 ? w * h : 0;
    }

    function createLeafletView(container) {
        var map = L.map(container, { zoomControl: true, attributionControl: true });
        var tiles = window.ListmapMapCore && window.ListmapMapCore.createTileLayer
            ? window.ListmapMapCore.createTileLayer()
            : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 });
        tiles.on('tileerror', function () { /* 圖磚失敗時只是沒有底圖，遊戲照常 */ });
        tiles.addTo(map);
        world.edges.forEach(function (pair) {
            var a = world.byId[pair[0]], b = world.byId[pair[1]];
            L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: '#2f4a3a', weight: 3, opacity: 0.55, dashArray: '6 6', interactive: false }).addTo(map);
        });
        // 被錯開的站：細線連回真實位置，真實位置畫一個小點。
        var leaders = L.layerGroup().addTo(map);
        var markers = {};
        var lastHtml = {};
        var shown = {};          // 每站目前的顯示位置 [lat, lng]（錯開後）
        var size = PIN_FULL;
        function pinIcon(html) {
            return L.divIcon({ className: 'xl-pin', html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
        }
        world.stations.forEach(function (st) {
            var marker = L.marker([st.lat, st.lng], {
                icon: pinIcon(''),
                keyboard: true,
                riseOnHover: true
            }).addTo(map);
            // 站名可點：點站名等於點圖示。方向在 layout() 依周圍空間挑選。
            marker.bindTooltip(st.name, { permanent: true, direction: 'top', offset: [0, -size / 2], className: 'xl-label', interactive: true });
            marker.on('click', function () { pickStation(st.id); });
            markers[st.id] = marker;
            shown[st.id] = [st.lat, st.lng];
        });
        var playerMarker = L.marker([world.stations[0].lat, world.stations[0].lng], {
            icon: playerIcon('down', 0),
            interactive: false,
            keyboard: false,
            zIndexOffset: 1000
        }).addTo(map);
        var playerKey = Art.playerKey('down', 0);
        var playerAt = null;     // 玩家停在某站時的站號：站在該站（錯開後）的圖示上
        var bounds = L.latLngBounds(world.stations.map(function (s) { return [s.lat, s.lng]; }));
        // 上方留給站名、右側留給「總覽／跟隨／規則說明」按鈕。
        var OVERVIEW_PAD = { paddingTopLeft: [24, 56], paddingBottomRight: [24, 16] };
        var mode = 'overview';   // 'overview' 時，地圖尺寸改變會重新取景
        map.fitBounds(bounds, OVERVIEW_PAD);

        function stationHtml(st) {
            return Art.station(st.id, stationStatus(st.id), String(routeNumber(st.id)), state ? state.cleared.indexOf(st.id) >= 0 : false);
        }
        function setIcons() {
            world.stations.forEach(function (st) {
                var html = state ? stationHtml(st) : '';
                var key = size + '|' + html;
                if (lastHtml[st.id] !== key) {
                    markers[st.id].setIcon(pinIcon(html));
                    lastHtml[st.id] = key;
                }
            });
        }
        // 依目前縮放：決定圖示大小、錯開太近的圖示、畫連回原位的細線、挑站名方向。
        function layout() {
            // 縮放動畫進行中不動圖示（動畫結束的 zoomend 會再排一次）。
            if (!map._loaded || map._animatingZoom) return;
            var nextSize = pinSize(map.getZoom());
            if (nextSize !== size) { size = nextSize; setIcons(); }
            if (size === PIN_COMPACT) L.DomUtil.addClass(container, 'xl-compact'); else L.DomUtil.removeClass(container, 'xl-compact');
            var truePts = world.stations.map(function (st) { return map.latLngToLayerPoint([st.lat, st.lng]); });
            // 放大到單站附近（非總覽大小）只做最小間隙的錯開，離得夠遠的站就留在原位。
            var gaps = size === PIN_COMPACT ? DECLUTTER_GAPS : DECLUTTER_GAPS.slice(0, 1);
            var pos = null, plan = null;
            for (var g = 0; g < gaps.length; g++) {
                var tryPos = declutterPoints(truePts, size, gaps[g]);
                var tryPlan = planLabels(tryPos, truePts);
                if (!plan || tryPlan.clash < plan.clash - 0.5) { pos = tryPos; plan = tryPlan; }
                if (plan.clash < 0.5) break;
            }
            leaders.clearLayers();
            world.stations.forEach(function (st, i) {
                var off = Math.abs(pos[i].x - truePts[i].x) + Math.abs(pos[i].y - truePts[i].y);
                var ll = off < 0.5 ? L.latLng(st.lat, st.lng) : map.layerPointToLatLng(L.point(pos[i].x, pos[i].y));
                shown[st.id] = [ll.lat, ll.lng];
                markers[st.id].setLatLng(ll);
                if (off >= 0.5) {
                    L.polyline([[st.lat, st.lng], ll], { color: '#2f4a3a', weight: 1.5, opacity: 0.9, interactive: false, className: 'xl-leader' }).addTo(leaders);
                    L.circleMarker([st.lat, st.lng], { radius: 3, color: '#fff', weight: 1.5, fillColor: '#2f4a3a', fillOpacity: 1, interactive: false, className: 'xl-true-pos' }).addTo(leaders);
                }
            });
            if (playerAt && shown[playerAt]) playerMarker.setLatLng(shown[playerAt]);
            applyLabels(plan);
        }
        function placeLabels(pos) { applyLabels(planLabels(pos)); }
        /*
         * 站名方向：依路線順序逐站挑「上、下、右、左」中與其他圖示、已放好的站名、地圖邊緣與按鈕重疊最少的一個。
         * 回傳 picks（每站選到的方向）與 clash：站名壓到圖示、別的站名或按鈕的總面積，
         * 加上原本在畫面內、錯開後圖示或站名被推出畫面的面積（layout 用來決定要不要加大間隙）。
         */
        function planLabels(pos, truePts) {
            var origin = map.containerPointToLayerPoint([0, 0]);
            var cs = map.getSize();
            var half = size / 2, tip = 6;
            var icons = pos.map(function (p) { return { x1: p.x - half, y1: p.y - half, x2: p.x + half, y2: p.y + half }; });
            var mapRect = container.getBoundingClientRect();
            var obstacles = Array.prototype.slice.call(document.querySelectorAll('.xl-map-tools, .leaflet-control-zoom')).map(function (n) {
                var r = n.getBoundingClientRect();
                return { x1: r.left - mapRect.left + origin.x, y1: r.top - mapRect.top + origin.y, x2: r.right - mapRect.left + origin.x, y2: r.bottom - mapRect.top + origin.y };
            }).filter(function (r) { return r.x2 > r.x1 && r.y2 > r.y1; });
            var view = { x1: origin.x, y1: origin.y, x2: origin.x + cs.x, y2: origin.y + cs.y };
            var placed = [];
            var picks = [];
            var clash = 0;
            function inView(i) {
                var t = truePts[i];
                return t.x >= view.x1 && t.x <= view.x2 && t.y >= view.y1 && t.y <= view.y2;
            }
            if (truePts) {
                pos.forEach(function (p, i) { if (inView(i)) clash += size * size - overlapArea(icons[i], view); });
            }
            var order = world.route.map(function (id) { return world.stations.indexOf(world.byId[id]); });
            world.stations.forEach(function (st, i) { if (order.indexOf(i) < 0) order.push(i); });
            order.forEach(function (i) {
                var tt = markers[world.stations[i].id].getTooltip();
                var el = tt && tt.getElement();
                if (!el) return;
                var w = el.offsetWidth, h = el.offsetHeight, p = pos[i];
                // 上下方向另有靠左、靠右兩種（站名較長時可避開旁邊的圖示或按鈕）。
                var cands = [];
                var shift = Math.max(0, w / 2 - half);
                [0, -shift, shift].forEach(function (dx) {
                    cands.push({ dir: 'top', offset: [dx, -half], box: { x1: p.x + dx - w / 2, y1: p.y - half - tip - h, x2: p.x + dx + w / 2, y2: p.y - half - tip } });
                    cands.push({ dir: 'bottom', offset: [dx, half], box: { x1: p.x + dx - w / 2, y1: p.y + half + tip, x2: p.x + dx + w / 2, y2: p.y + half + tip + h } });
                    if (dx === 0) {
                        cands.push({ dir: 'right', offset: [half, 0], box: { x1: p.x + half + tip, y1: p.y - h / 2, x2: p.x + half + tip + w, y2: p.y + h / 2 } });
                        cands.push({ dir: 'left', offset: [-half, 0], box: { x1: p.x - half - tip - w, y1: p.y - h / 2, x2: p.x - half - tip, y2: p.y + h / 2 } });
                    }
                });
                var best = null;
                cands.forEach(function (c) {
                    var area = w * h;
                    var hit = 0;
                    icons.forEach(function (b) { hit += overlapArea(c.box, b); });
                    placed.forEach(function (b) { hit += overlapArea(c.box, b); });
                    obstacles.forEach(function (b) { hit += overlapArea(c.box, b); });
                    var out = area - overlapArea(c.box, view);
                    var score = out * 4 + hit * 3;   // 超出地圖可見範圍、壓到東西
                    if (!best || score < best.score - 0.01) { best = c; best.score = score; best.hit = hit; best.out = out; }
                });
                placed.push(best.box);
                clash += best.hit + (truePts && inView(i) ? best.out : 0);
                picks.push({ tt: tt, el: el, best: best });
            });
            return { picks: picks, clash: clash };
        }
        function applyLabels(plan) {
            plan.picks.forEach(function (pick) {
                var tt = pick.tt, el = pick.el, best = pick.best;
                if (tt.options.direction !== best.dir || tt.options.offset[0] !== best.offset[0] || tt.options.offset[1] !== best.offset[1]) {
                    tt.options.direction = best.dir;
                    tt.options.offset = best.offset;
                    L.DomUtil.removeClass(el, 'leaflet-tooltip-top');
                    L.DomUtil.removeClass(el, 'leaflet-tooltip-bottom');
                    L.DomUtil.removeClass(el, 'leaflet-tooltip-left');
                    L.DomUtil.removeClass(el, 'leaflet-tooltip-right');
                }
                // 錯位的站名不畫指向圖示的小三角。
                if (best.dir !== 'left' && best.dir !== 'right' && best.offset[0] !== 0) L.DomUtil.addClass(el, 'xl-label-shift'); else L.DomUtil.removeClass(el, 'xl-label-shift');
                tt.update();
            });
        }
        map.on('zoomend viewreset', layout);
        map.on('moveend', function () { if (!map._animatingZoom) placeLabels(world.stations.map(function (st) { return map.latLngToLayerPoint(shown[st.id]); })); });
        map.on('dragstart', function () { mode = null; });
        map.on('zoomstart', function () { if (!fitting) mode = null; });
        var fitting = false;
        var fitSize = map.getSize();   // 上次總覽取景時的地圖尺寸
        function setMode(next, fn) {
            fitting = true;
            try { fn(); } finally { fitting = false; }
            mode = next;
            if (next === 'overview') fitSize = map.getSize();
            layout();
        }
        // 地圖尺寸變了（下方面板換內容、面板裡的圖載入後撐高、視窗旋轉）：總覽就重新取景，否則只重排圖示。
        // 尺寸比對用自己記下的取景尺寸，不靠 Leaflet 的快取（Leaflet 自己處理視窗 resize 時會先更新快取，前後比對就會漏掉）。
        // 不播動畫，以免吃掉緊接著的其他取景。
        function onMapResize() {
            if (mode === 'overview' && !map.getSize().equals(fitSize)) {
                setMode('overview', function () { map.fitBounds(bounds, L.extend({ animate: false }, OVERVIEW_PAD)); });
            } else {
                layout();
            }
        }
        map.on('resize', onMapResize);

        return {
            kind: 'leaflet',
            refresh: function () {
                setIcons();
                world.stations.forEach(function (st) {
                    markers[st.id].setTooltipContent(displayName(st.id));
                });
                layout();
            },
            setPlayer: function (lat, lng, step, dir, atId) {
                playerAt = atId && shown[atId] ? atId : null;
                playerMarker.setLatLng(playerAt ? shown[playerAt] : [lat, lng]);
                var key = Art.playerKey(dir || 'down', step) + (Art.has(Art.playerKey(dir || 'down', step)) ? '' : ':' + step);
                if (key !== playerKey) {
                    playerKey = key;
                    playerMarker.setIcon(playerIcon(dir || 'down', step));
                }
            },
            redrawPlayer: function () { playerKey = ''; },
            follow: function (lat, lng) { map.panTo([lat, lng], { animate: false }); },
            focus: function (lat, lng) {
                setMode('focus', function () { map.setView([lat, lng], Math.max(map.getZoom() || 0, WALK_ZOOM), { animate: false }); });
            },
            overview: function () { setMode('overview', function () { map.fitBounds(bounds, OVERVIEW_PAD); }); },
            showStations: function (ids) {
                var b = L.latLngBounds(ids.map(function (id) { return [world.byId[id].lat, world.byId[id].lng]; }));
                setMode('stations', function () { map.fitBounds(b, { padding: [50, 50], maxZoom: 15 }); });
            },
            // 顯示位置（測試用）：每站圖示目前畫在哪裡、以及真實座標。
            placement: function () {
                return world.stations.map(function (st) { return { id: st.id, lat: st.lat, lng: st.lng, shown: shown[st.id].slice() }; });
            },
            resize: function () {
                map.invalidateSize(false);
                onMapResize();
            }
        };
    }

    // Leaflet 載入失敗時的簡易地點圖（只畫站點與路線，不需要網路）。
    function createFallbackView(container) {
        var NS = 'http://www.w3.org/2000/svg';
        var lats = world.stations.map(function (s) { return s.lat; });
        var lngs = world.stations.map(function (s) { return s.lng; });
        var minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
        var minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
        function project(lat, lng) {
            return [60 + (lng - minLng) / (maxLng - minLng || 1) * 280, 40 + (maxLat - lat) / (maxLat - minLat || 1) * 320];
        }
        var svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 400 400');
        svg.setAttribute('class', 'xl-fallback-map');
        var lines = '';
        world.edges.forEach(function (pair) {
            var a = project(world.byId[pair[0]].lat, world.byId[pair[0]].lng), b = project(world.byId[pair[1]].lat, world.byId[pair[1]].lng);
            lines += '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '" stroke="#2f4a3a" stroke-width="3" stroke-dasharray="6 6" opacity="0.55"/>';
        });
        svg.innerHTML = lines + '<g id="xl-fb-nodes"></g><g id="xl-fb-player"></g>';
        container.appendChild(svg);
        var note = document.createElement('div');
        note.className = 'xl-fallback-note';
        note.textContent = '底圖未載入，改用簡易地點圖';
        container.appendChild(note);
        var nodes = svg.querySelector('#xl-fb-nodes');
        var playerLayer = svg.querySelector('#xl-fb-player');
        nodes.addEventListener('click', function (ev) {
            var g = ev.target.closest ? ev.target.closest('[data-station]') : null;
            if (g) pickStation(g.getAttribute('data-station'));
        });
        return {
            kind: 'fallback',
            refresh: function () {
                nodes.innerHTML = world.stations.map(function (st) {
                    var p = project(st.lat, st.lng);
                    return '<g class="xl-node" data-station="' + st.id + '"><svg x="' + (p[0] - 15) + '" y="' + (p[1] - 15) + '" width="30" height="30" viewBox="0 0 36 36">' +
                        Art.stationPlaceholder(stationStatus(st.id), String(routeNumber(st.id))).replace(/^<svg[^>]*>|<\/svg>$/g, '') + '</svg>' +
                        '<text x="' + p[0] + '" y="' + (p[1] - 19) + '" text-anchor="middle" font-size="12" fill="#2b2620">' + escapeHtml(displayName(st.id)) + '</text></g>';
                }).join('');
            },
            setPlayer: function (lat, lng, step) {
                var p = project(lat, lng);
                playerLayer.innerHTML = '<svg x="' + (p[0] - 14) + '" y="' + (p[1] - 30) + '" width="28" height="31" viewBox="0 0 40 44">' +
                    Art.playerPlaceholder(step).replace(/^<svg[^>]*>|<\/svg>$/g, '') + '</svg>';
            },
            redrawPlayer: function () {},
            follow: function () {},
            focus: function () {},
            overview: function () {},
            showStations: function () {},
            resize: function () {}
        };
    }

    /* ================= 狀態保存 ================= */
    function save() {
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 無法保存時照常遊戲 */ }
    }
    function loadSaved() {
        try {
            var raw = window.localStorage.getItem(STORAGE_KEY);
            return raw ? Core.restore(raw, world) : null;
        } catch (e) {
            return null;
        }
    }

    function setState(next) {
        state = next;
        save();
        render();
    }

    /* ================= 共用小工具 ================= */
    function escapeHtml(text) {
        return String(text).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }
    function toast(message, ms) {
        el.toast.textContent = message;
        el.toast.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.toast.hidden = true; }, ms || 2200);
    }
    function stationName(id) { return world.byId[id] ? world.byId[id].name : id; }

    /* ================= 移動：逐步內插、鏡頭跟隨、抵達觸發 ================= */
    function legDuration(fromId, toId) {
        var km = Core.distanceKm(world.byId[fromId], world.byId[toId]);
        return Math.max(700, Math.min(1800, km * 230));
    }

    function startWalk() {
        var travel = state.travel;
        if (!travel) return;
        var nodes = [travel.from].concat(travel.path);
        walk = { nodes: nodes, progress: 0, started: 0, last: 0, raf: 0 };
        var start = world.byId[travel.from];
        mapView.focus(start.lat, start.lng);
        walk.raf = requestAnimationFrame(stepWalk);
    }

    // 依這一段路的方向選行走圖（東西向的距離以緯度修正）。
    function walkDirection(a, b) {
        var dLat = b.lat - a.lat;
        var dLng = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180);
        if (Math.abs(dLng) > Math.abs(dLat)) return dLng > 0 ? 'right' : 'left';
        return dLat > 0 ? 'up' : 'down';
    }

    function stepWalk(now) {
        if (!walk) return;
        if (!walk.started) { walk.started = now; walk.last = now; }
        var dt = Math.min(100, now - walk.last);
        walk.last = now;
        var leg = Math.min(walk.nodes.length - 2, Math.floor(walk.progress));
        walk.progress += dt / legDuration(walk.nodes[leg], walk.nodes[leg + 1]);
        var legs = walk.nodes.length - 1;
        if (walk.progress >= legs) { finishWalk(); return; }
        var p = Core.pointAlong(world, state.travel.from, state.travel.path, walk.progress);
        var step = 1 + Math.floor((now - walk.started) / 150) % 4;
        walk.dir = walkDirection(world.byId[walk.nodes[p.leg]], world.byId[walk.nodes[p.leg + 1]]);
        mapView.setPlayer(p.lat, p.lng, step, walk.dir);
        mapView.follow(p.lat, p.lng);
        walk.raf = requestAnimationFrame(stepWalk);
    }

    function stopWalk() {
        if (walk && walk.raf) cancelAnimationFrame(walk.raf);
        walk = null;
    }

    // 抵達：開該站流程（抽卡）。
    function finishWalk() {
        stopWalk();
        var next = Core.arrive(state, world);
        var st = world.byId[next.current];
        mapView.setPlayer(st.lat, st.lng, 0, 'down', st.id);
        mapView.follow(st.lat, st.lng);
        setState(next);
        toast('抵達「' + st.name + '」，先抽一張卡。');
    }

    // 有交通卡時，鏡頭框住目前所在站與前往目的地的路線。
    function showTrip() {
        if (!state.tickets.length) { mapView.overview(); return; }
        mapView.resize();
        mapView.showStations([state.current].concat(Core.findPath(world, state.current, state.tickets[0])));
    }

    function placePlayerAtCurrent() {
        var st = world.byId[state.current];
        mapView.setPlayer(st.lat, st.lng, 0, 'down', st.id);
    }

    /* ================= 玩家操作 ================= */
    function pickStation(id) {
        if (!state) return;
        if (state.phase === 'traveling') { toast('移動中，請稍候。'); return; }
        if (id === state.current) {
            var here = world.byId[id];
            mapView.focus(here.lat, here.lng);
            toast('你在「' + here.name + '」。');
            return;
        }
        var check = Core.canDepart(state, world, id);
        if (!check.ok) {
            if (check.reason === 'not-ready') toast(state.phase === 'finished' ? '七站都完成了，可以再開一局。' : '先完成本站題目，才拿得到交通卡。');
            else toast(check.message);
            return;
        }
        departTo(id);
    }

    function departTo(id) {
        var next = Core.depart(state, world, id);
        if (next === state) return;
        setState(next);
        var via = next.travel.path.slice(0, -1).map(displayName);
        toast('前往「' + displayName(id) + '」' + (via.length ? '，途經 ' + via.join('、') : '') + '（' + next.travel.path.length + ' 段）');
        startWalk();
    }

    function doBegin() { setState(Core.beginQuiz(state)); }
    function doHint() {
        var task = Core.currentTask(state);
        if (!task) return;
        if (task.role === 'challenge') { toast('挑戰題不能使用提示。'); return; }
        if (state.station.hintsBlocked) { toast('懲罰生效中：本站不能使用提示。'); return; }
        if (task.question.hintShown) { toast('這一題已經看過提示。'); return; }
        if (state.station.hintsLeft <= 0) { toast('本站提示已用完。'); return; }
        setState(Core.useHint(state));
    }
    function doAnswer(response) {
        orderPicks = [];
        setState(Core.answer(state, world, response));
    }
    function doClose() {
        var next = Core.closeCleared(state);
        setState(next);
        if (next.phase === 'map') {
            showTrip();
            toast('拿到交通卡了，點地圖上的藍色站點或下方按鈕出發。');
        }
    }
    function doRestart(seed) {
        stopWalk();
        orderPicks = [];
        var s = seed == null ? Core.nextSeed(state ? state.seed : Date.now()) : Core.normalizeSeed(seed);
        setState(Core.newGame(world, s));
        placePlayerAtCurrent();
        mapView.overview();
    }

    /* ================= 畫面 ================= */
    function effectChips() {
        var list = Core.describeEffects(state);
        if (!list.length) return '';
        return '<div class="xl-effects">' + list.map(function (e) {
            var good = e.kind === 'hint-plus' || e.kind === 'retry';
            return '<span class="xl-chip ' + (good ? 'is-good' : 'is-bad') + '">' + escapeHtml(e.text) + '</span>';
        }).join('') + '</div>';
    }

    function ticketBlock() {
        if (!state.tickets.length) return '';
        var dest = state.tickets[0];
        var hidden = Core.namesHidden(state);
        return '<div class="xl-ticket">' + Art.ticket(hidden ? '？？？' : stationName(dest)) + '<div class="xl-ticket-text"><b>交通卡</b><br>' +
            (hidden ? '目的地：站名被遮住了，請找地圖上藍色虛線圈的站點。' : '目的地：第 ' + routeNumber(dest) + ' 站「' + escapeHtml(stationName(dest)) + '」') +
            '</div></div>';
    }

    function renderStatus() {
        var done = state.cleared.length, total = world.route.length;
        var text = '已過關 ' + done + '／' + total + ' 站';
        if (state.phase !== 'finished' && state.phase !== 'traveling') text += '｜目前：第 ' + (state.stage + 1) + ' 站';
        if (state.tickets.length) text += '｜交通卡 1 張';
        el.status.textContent = text;
    }

    function renderCard() {
        var card = Core.cardById(state.station.cardId);
        var isChallenge = card.type === 'challenge';
        var applied = '';
        if (!isChallenge) {
            applied = '<p class="xl-muted">懲罰已套用，本機已記下，到指定的站後自動消除。</p>';
        } else {
            applied = '<p class="xl-muted">挑戰成功的獎勵：' + card.rewards.map(function (r) { return escapeHtml(Core.REWARD_NAMES[r]); }).join('；') +
                '。挑戰失敗也能繼續完成本站、拿到交通卡，只是沒有獎勵。</p>';
        }
        return '<h2>第 ' + (state.stage + 1) + ' 站：' + escapeHtml(stationName(state.current)) + '</h2>' +
            '<div class="xl-deck"><div class="xl-deck-art">' + Art.cardBack() + '</div>' +
            '<p class="xl-muted">抵達後先從牌堆抽一張卡（牌堆剩 ' + state.deck.length + ' 張，抽過不放回）。</p></div>' +
            '<div class="xl-card ' + (isChallenge ? 'is-challenge' : 'is-penalty') + '" data-card="' + card.id + '">' +
            '<button type="button" class="xl-card-open" data-act="zoom-card" aria-haspopup="dialog" aria-label="點開大圖：' + escapeHtml(card.title) + '">' +
            Art.cardFace(card, false) + '</button>' +
            '<div class="xl-card-body"><span class="xl-card-kind">' + (isChallenge ? '挑戰卡' : '懲罰卡') + '</span>' +
            '<span class="xl-card-title">' + escapeHtml(card.title) + '</span>' +
            '<p>' + escapeHtml(card.rule) + '</p>' +
            '<p class="xl-muted">點卡片可看大圖。</p></div></div>' +
            applied + effectChips() +
            '<button type="button" class="xl-btn" data-act="begin" data-primary="1">開始本站題目</button>';
    }

    function feedbackBlock() {
        var r = state.lastResult;
        if (!r || r.kind !== 'answer') return '';
        if (r.role === 'challenge') {
            return r.challenge === 'success'
                ? '<div class="xl-feedback is-good">挑戰成功！獎勵會帶到下一站。</div>'
                : '<div class="xl-feedback is-bad">挑戰失敗，這一站沒有獎勵，但仍可繼續完成本站。</div>';
        }
        if (r.correct) return '<div class="xl-feedback is-good">答對了！</div>';
        if (r.saved) return '<div class="xl-feedback is-good">答錯了，但重來券生效：同一題再答一次，不算失誤。</div>';
        return '<div class="xl-feedback is-bad">答錯了，記一次失誤，換一題再試。</div>';
    }

    function renderQuiz() {
        var st = state.station;
        var task = Core.currentTask(state);
        var q = task.question;
        var key = st.stage + ':' + st.taskIndex + ':' + q.prompt + ':' + q.options.map(function (o) { return o.id; }).join(',');
        if (key !== orderKey) { orderKey = key; orderPicks = []; }
        var roleName = task.role === 'challenge' ? '挑戰題（只有一次機會）' : task.role === 'extra' ? '加考題' : '本站題目';
        var hintText = task.role === 'challenge' ? '挑戰題不能用提示'
            : st.hintsBlocked ? '本站不能使用提示'
            : '提示（剩 ' + st.hintsLeft + ' 次）';
        var options = q.options.map(function (o, i) {
            var picked = orderPicks.indexOf(o.id);
            var out = q.eliminated.indexOf(o.id) >= 0;
            var cls = 'xl-opt' + (picked >= 0 ? ' is-picked' : '') + (out ? ' is-out' : '');
            var mark = q.multi && picked >= 0 ? '第 ' + (picked + 1) + ' ' : '';
            return '<button type="button" class="' + cls + '" data-opt="' + escapeHtml(o.id) + '"' + (out ? ' disabled' : '') + '>' +
                '<span class="xl-key">' + (i + 1) + '</span>' + mark + escapeHtml(o.label) + '</button>';
        }).join('');
        var hint = q.hintShown && q.hint ? '<div class="xl-hint">提示：' + escapeHtml(q.hint) + '</div>' : '';
        var progress = '第 ' + (st.taskIndex + 1) + '／' + st.tasks.length + ' 題';
        var hintDisabled = task.role === 'challenge' || st.hintsBlocked || st.hintsLeft <= 0 || q.hintShown;
        return '<h2>第 ' + (state.stage + 1) + ' 站：' + escapeHtml(stationName(state.current)) + '</h2>' +
            feedbackBlock() +
            '<div class="xl-quiz' + (task.role === 'challenge' ? ' is-challenge' : '') + '">' +
            '<div class="xl-quiz-head"><span>' + roleName + '・' + escapeHtml(q.typeName) + '</span><span>' + progress + '</span></div>' +
            '<p class="xl-question">' + escapeHtml(q.prompt) + '</p>' + hint +
            '<div class="xl-options">' + options + '</div></div>' +
            (q.multi ? '<button type="button" class="xl-btn xl-secondary" data-act="reset-order">重新點選順序</button>' : '') +
            '<button type="button" class="xl-btn xl-secondary" data-act="hint"' + (hintDisabled ? ' disabled' : '') + '>' + hintText + '</button>' +
            effectChips();
    }

    function renderCleared() {
        var r = state.lastResult || {};
        var last = state.history[state.history.length - 1];
        var challenge = '';
        if (r.challenge === 'success') {
            challenge = '<p>挑戰成功，獲得：' + r.rewards.map(function (k) { return escapeHtml(Core.REWARD_NAMES[k]); }).join('；') + '。</p>';
            if (!r.ticketTo) challenge += '<p class="xl-muted">這是最後一站，獎勵算進結算成績。</p>';
        } else if (r.challenge === 'fail') {
            challenge = '<p>挑戰失敗，這一站沒有獎勵。</p>';
        }
        return '<div class="xl-frame">' +
            '<h2>過關！第 ' + (state.stage + 1) + ' 站「' + escapeHtml(stationName(state.current)) + '」</h2>' +
            '<p>本站失誤 ' + last.mistakes + ' 次，用了提示 ' + last.hintsUsed + ' 次。</p>' + challenge +
            ticketBlock() +
            (r.ticketTo ? '' : '<p>七站全部完成！</p>') +
            '</div>' + effectChips() +
            '<button type="button" class="xl-btn" data-act="close" data-primary="1">' + (r.ticketTo ? '收下交通卡，回到地圖' : '看結算') + '</button>';
    }

    function renderMap() {
        var dest = state.tickets[0];
        var stops = world.route.map(function (id) {
            var status = stationStatus(id);
            var label = { current: '你在這裡', cleared: '已過關', target: '持有交通卡', pending: '未到' }[status];
            return '<li><button type="button" class="xl-stop is-' + (status === 'current' ? 'here' : status) + '" data-station="' + id + '">' +
                routeNumber(id) + '. ' + escapeHtml(displayName(id)) + '<small>' + label + '</small></button></li>';
        }).join('');
        var path = Core.findPath(world, state.current, dest);
        var via = path.slice(0, -1).map(function (id) { return displayName(id); });
        return '<h2>選擇下一站</h2>' + ticketBlock() +
            '<p class="xl-muted">只能前往交通卡上的站。' + (via.length ? '路線會途經 ' + escapeHtml(via.join('、')) + '。' : '路線直達。') + '點站名或地圖上的站點就會自動走過去。</p>' +
            effectChips() +
            '<button type="button" class="xl-btn" data-act="go" data-primary="1">用交通卡出發</button>' +
            '<ul class="xl-stops">' + stops + '</ul>';
    }

    function renderTraveling() {
        var t = state.travel;
        return '<h2>移動中…</h2><p>正在前往「' + escapeHtml(displayName(t.to)) + '」，共 ' + t.path.length + ' 段路線。</p>' +
            '<button type="button" class="xl-btn xl-secondary" data-act="skip-walk" data-primary="1">直接抵達</button>';
    }

    function renderFinished() {
        var sum = Core.summary(state, world);
        var rows = state.history.map(function (h, i) {
            var card = Core.cardById(h.cardId);
            var ch = h.challenge === 'success' ? '（挑戰成功）' : h.challenge === 'fail' ? '（挑戰失敗）' : '';
            return '<li>' + (i + 1) + '. ' + escapeHtml(stationName(h.stationId)) + '：' + (card.type === 'challenge' ? '挑戰卡' : '懲罰卡') +
                '「' + escapeHtml(card.title) + '」' + ch + '，失誤 ' + h.mistakes + ' 次</li>';
        }).join('');
        return '<div class="xl-frame" id="xl-result">' +
            '<h2>結算：七站全部過關</h2>' +
            '<div class="xl-result">' +
            '<div><b>' + sum.stations + '／' + sum.total + '</b>過關站數</div>' +
            '<div><b>' + sum.mistakes + '</b>失誤</div>' +
            '<div><b>' + sum.hintsUsed + '</b>用過提示</div>' +
            '<div><b>' + sum.challengesWon + '／' + (sum.challengesWon + sum.challengesLost) + '</b>挑戰成功</div>' +
            '<div><b>' + sum.penalties + '</b>抽到懲罰卡</div>' +
            '<div><b>' + sum.saved + '</b>重來券救回</div>' +
            '</div><ol class="xl-muted" style="margin:0;padding-left:0;list-style:none;">' + rows + '</ol></div>' +
            '<p class="xl-muted">想再走一次？新的一局會重新洗牌、重新出題。</p>' +
            '<button type="button" class="xl-btn" data-act="restart" data-primary="1">再開一局</button>';
    }

    function render() {
        if (!state) return;
        renderStatus();
        var html = '';
        if (state.phase === 'card') html = renderCard();
        else if (state.phase === 'quiz') html = renderQuiz();
        else if (state.phase === 'cleared') html = renderCleared();
        else if (state.phase === 'map') html = renderMap();
        else if (state.phase === 'traveling') html = renderTraveling();
        else if (state.phase === 'finished') html = renderFinished();
        el.panel.innerHTML = html;
        el.panel.setAttribute('data-phase', state.phase);
        if (mapView) {
            mapView.refresh();
            requestAnimationFrame(function () { mapView.resize(); });
        }
    }

    /* ================= 疊層：卡片大圖、規則說明 ================= */
    var modal = { open: null, returnFocus: null };

    function modalEl(id) { return document.getElementById(id); }

    function openModal(id) {
        if (modal.open && modal.open !== id) closeModal();
        var m = modalEl(id);
        if (!modal.open) modal.returnFocus = document.activeElement;
        modal.open = id;
        m.hidden = false;
        document.documentElement.classList.add('xl-has-modal');
        var close = m.querySelector('.xl-close');
        if (close) close.focus({ preventScroll: true });
    }

    function closeModal() {
        if (!modal.open) return;
        var id = modal.open;
        modalEl(id).hidden = true;
        modal.open = null;
        document.documentElement.classList.remove('xl-has-modal');
        var back = modal.returnFocus;
        modal.returnFocus = null;
        // 卡片按鈕可能已重畫，找現在畫面上的那一個。
        if (id === 'xl-zoom' && (!back || !document.contains(back))) back = el.panel.querySelector('[data-act="zoom-card"]');
        if (back && document.contains(back) && back.focus) back.focus({ preventScroll: true });
    }

    // 疊層開著時，Tab 只在疊層內循環。
    function trapFocus(ev) {
        var m = modalEl(modal.open);
        var items = Array.prototype.slice.call(m.querySelectorAll('button, a[href], [tabindex="0"]')).filter(function (x) { return !x.disabled; });
        if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        var inside = m.contains(document.activeElement);
        if (ev.shiftKey && (document.activeElement === first || !inside)) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && (document.activeElement === last || !inside)) { ev.preventDefault(); first.focus(); }
    }

    ['xl-zoom', 'xl-rules'].forEach(function (id) {
        var m = modalEl(id);
        m.addEventListener('click', function (ev) {
            // 點到背景（疊層本身）或關閉鈕就關閉；點卡片或文字不關。
            if (ev.target === m || (ev.target.closest && ev.target.closest('[data-close]'))) closeModal();
        });
    });

    function fillZoom() {
        if (!state || !state.station) return false;
        var card = Core.cardById(state.station.cardId);
        var kind = card.type === 'challenge' ? '挑戰卡' : '懲罰卡';
        modalEl('xl-zoom-title').textContent = kind + '「' + card.title + '」';
        var extra = card.type === 'challenge'
            ? '成功獎勵：' + card.rewards.map(function (r) { return Core.REWARD_NAMES[r]; }).join('；') + '。'
            : '抽到即套用，到指定的站後自動消除。';
        modalEl('xl-zoom-body').innerHTML = '<div class="xl-zoom-card">' + Art.cardFace(card, true) + '</div>' +
            '<p class="xl-zoom-rule">' + escapeHtml(card.rule) + '<br>' + escapeHtml(extra) + '</p>';
        return true;
    }
    function openZoom() {
        if (!fillZoom()) return false;
        openModal('xl-zoom');
        return true;
    }

    function cardRuleItems(type) {
        return Core.CARDS.filter(function (c) { return c.type === type; }).map(function (c) {
            var reward = type === 'challenge'
                ? '<br><span class="xl-rules-reward">成功獎勵：' + c.rewards.map(function (r) { return escapeHtml(Core.REWARD_NAMES[r]); }).join('；') + '</span>'
                : '';
            return '<li data-card="' + c.id + '"><b>' + escapeHtml(c.title) + '</b>：' + escapeHtml(c.rule) + reward + '</li>';
        }).join('');
    }

    function rulesHtml() {
        var challenges = Core.CARDS.filter(function (c) { return c.type === 'challenge'; }).length;
        var penalties = Core.CARDS.length - challenges;
        var route = world ? '<p>路線依序是：' + world.route.map(function (id, i) { return (i + 1) + '. ' + escapeHtml(stationName(id)); }).join('、') + '。</p>' : '';
        var names = Core.QUIZ_TYPE_NAMES;
        return Art.title() +
            '<h2 id="xl-rules-heading">規則說明</h2>' +
            '<p>在 Listmap 故事《東京沒那麼觀光的15個地方》的七個地點之間移動，每到一站抽一張卡、答本站題目，過關才拿得到下一站的交通卡。沒有時間限制。</p>' +
            route +
            '<h3>每一站的流程</h3><ol>' +
            '<li>抵達後先從牌堆抽 1 張卡，卡片效果立刻生效。</li>' +
            '<li>作答本站題目（挑戰卡或懲罰卡可能先加一題）。</li>' +
            '<li>全部答對就過關：結算挑戰，並拿到下一站的交通卡。</li></ol>' +
            '<h3>過關與交通卡</h3><ul>' +
            '<li>本站過關才發下一站的交通卡；一次只會有一張。</li>' +
            '<li>只有持有交通卡的站才能前往，出發時交通卡收回。</li>' +
            '<li>點下方的站名、地圖上的站點或「用交通卡出發」，旅人會沿路線自動走過去；途經的站不會觸發，抵達終點才開始該站。</li>' +
            '<li>第 1 站直接開始，不需要交通卡。七站全部過關後看結算，可以再開一局（重新洗牌、重新出題）。</li></ul>' +
            '<h3>牌庫</h3>' +
            '<p>挑戰卡 ' + challenges + ' 張、懲罰卡 ' + penalties + ' 張，共 ' + Core.CARDS.length + ' 張。開局洗成一疊，每到一站抽 1 張，同一局抽過的牌不放回。</p>' +
            '<h4>挑戰卡 ' + challenges + ' 張</h4>' +
            '<p class="xl-muted">挑戰成功才把獎勵帶到下一站；失敗仍可完成本站、拿交通卡，只是沒有獎勵。最後一站的獎勵只算進結算。</p>' +
            '<ul class="xl-rules-cards">' + cardRuleItems('challenge') + '</ul>' +
            '<h4>懲罰卡 ' + penalties + ' 張</h4>' +
            '<p class="xl-muted">抽到即套用。本站的限制在本站過關時消除；寫「下一站」的在下一站過關時消除；「路牌被遮住」在抵達下一站時消除。</p>' +
            '<ul class="xl-rules-cards">' + cardRuleItems('penalty') + '</ul>' +
            '<h3>小遊戲題型</h3>' +
            '<p>本站題目在下面三種之間輪流出，只出文字題，題目取自該篇正文與地標欄位：</p><ul>' +
            '<li><b>' + names['which-station'] + '</b>：給正文介紹某一站的那一段，選出是哪一站。</li>' +
            '<li><b>' + names['order'] + '</b>：三個地方，依正文清單的先後依序點選。</li>' +
            '<li><b>' + names['judge'] + '</b>：依正文判斷一句話對不對。</li></ul>' +
            '<p>挑戰題（部分挑戰卡會在本站題目前先加一題，只有一次機會，不能用提示）：' +
            ['article-number', 'pair-order', 'keyword', 'north-south', 'nearest'].map(function (t) { return names[t]; }).join('、') + '。</p>' +
            '<p>加考題（懲罰卡要求先多答的一題）：用本站題目以外的另一種題型。</p>' +
            '<h3>提示、失誤與獎勵券</h3><ul>' +
            '<li>每站基本有 ' + Core.BASE_HINTS + ' 次提示。「' + names['which-station'] + '」的提示會刪去一半錯誤選項，其他題型顯示一句提示文字。</li>' +
            '<li>答錯記一次失誤，並換一題同題型再答。</li>' +
            '<li>提示券：下一站多一次提示。重來券：下一站答錯一次可以重答同一題，不算失誤。</li></ul>' +
            '<h3>操作</h3>' +
            '<p>觸控：點按鈕作答。鍵盤：數字鍵 1～6 選答案（排序題依序按）、H 提示、Backspace 重選順序、Enter 或空白鍵按主要按鈕、M 總覽、Esc 關閉疊層。</p>' +
            '<p class="xl-muted">卡片與規則文字皆為本專案自寫。</p>';
    }
    function fillRules() { modalEl('xl-rules-body').innerHTML = rulesHtml(); }
    function openRules() {
        fillRules();
        modalEl('xl-rules-body').scrollTop = 0;
        openModal('xl-rules');
        return true;
    }
    document.getElementById('xl-btn-rules').addEventListener('click', openRules);

    // 圖片載入失敗時重畫畫面，改用程式繪圖。
    Art.onBroken(function () {
        if (!state || !world) return;
        render();
        if (mapView) {
            mapView.redrawPlayer();
            if (!walk) placePlayerAtCurrent();
        }
        if (modal.open === 'xl-zoom') fillZoom();
        if (modal.open === 'xl-rules') fillRules();
    });

    /* ================= 輸入：觸控、滑鼠、鍵盤 ================= */
    el.panel.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button');
        if (!btn || btn.disabled || !state) return;
        var act = btn.getAttribute('data-act');
        var opt = btn.getAttribute('data-opt');
        var stationId = btn.getAttribute('data-station');
        if (opt !== null) return chooseOption(opt);
        if (stationId) return pickStation(stationId);
        if (act === 'zoom-card') openZoom();
        else if (act === 'begin') doBegin();
        else if (act === 'hint') doHint();
        else if (act === 'reset-order') { orderPicks = []; render(); }
        else if (act === 'close') doClose();
        else if (act === 'go') pickStation(state.tickets[0]);
        else if (act === 'skip-walk') { if (walk) finishWalk(); }
        else if (act === 'restart') doRestart();
    });

    function chooseOption(id) {
        var task = Core.currentTask(state);
        if (!task) return;
        var q = task.question;
        if (q.eliminated.indexOf(id) >= 0) return;
        if (!q.multi) { doAnswer(id); return; }
        if (orderPicks.indexOf(id) >= 0) return;
        orderPicks.push(id);
        if (orderPicks.length === q.options.length) doAnswer(orderPicks.slice());
        else render();
    }

    document.addEventListener('keydown', function (ev) {
        if (modal.open) {
            // 疊層開著時只處理 Esc 與 Tab，其餘按鍵不動到遊戲。
            if (ev.key === 'Escape') { ev.preventDefault(); closeModal(); }
            else if (ev.key === 'Tab') trapFocus(ev);
            return;
        }
        if (!state || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        var tag = ev.target && ev.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        var k = ev.key;
        if (/^[1-9]$/.test(k) && state.phase === 'quiz') {
            var task = Core.currentTask(state);
            var o = task && task.question.options[Number(k) - 1];
            if (o) { ev.preventDefault(); chooseOption(o.id); }
        } else if ((k === 'h' || k === 'H') && state.phase === 'quiz') {
            doHint();
        } else if (k === 'm' || k === 'M') {
            mapView.overview();
        } else if (k === 'Backspace' && state.phase === 'quiz') {
            orderPicks = []; render();
        } else if (k === 'Enter' || k === ' ') {
            if (ev.target && ev.target.tagName === 'BUTTON' && ev.target.getAttribute('data-primary') !== '1' && ev.target.closest('#xl-panel')) return;
            var primary = el.panel.querySelector('[data-primary="1"]');
            if (primary && !primary.disabled) { ev.preventDefault(); primary.click(); }
        }
    });

    el.overview.addEventListener('click', function () { mapView.overview(); });
    el.follow.addEventListener('click', function () {
        var st = world.byId[state.current];
        mapView.focus(st.lat, st.lng);
    });

    /* ================= 測試用除錯物件（唯讀，不影響正式玩法） ================= */
    function exposeDebug() {
        var api = {
            getState: function () { return state ? JSON.parse(JSON.stringify(state)) : null; },
            getWorld: function () { return JSON.parse(JSON.stringify({ route: world.route, edges: world.edges, stations: world.stations, missing: world.missing })); },
            mapKind: function () { return mapView ? mapView.kind : null; },
            // 每站圖示目前的顯示位置與真實座標（總覽時太近的站會錯開，座標資料不變）。
            mapPlacement: function () { return mapView && mapView.placement ? mapView.placement() : null; },
            // 立刻抵達：需持有交通卡（force 為真時略過檢查，只供測試）。
            travelTo: function (id, opts) {
                id = String(id);
                if (opts && opts.force && state.phase !== 'traveling') {
                    var forced = JSON.parse(JSON.stringify(state));
                    forced.phase = 'map';
                    forced.tickets = [id];
                    state = forced;
                }
                if (state.phase === 'cleared') state = Core.closeCleared(state);
                var check = Core.canDepart(state, world, id);
                if (!check.ok) { render(); return { ok: false, reason: check.reason }; }
                stopWalk();
                state = Core.depart(state, world, id);
                var arrived = Core.arrive(state, world);
                setState(arrived);
                placePlayerAtCurrent();
                return { ok: true, path: check.path };
            },
            answerCorrect: function () {
                var task = Core.currentTask(state);
                if (!task) return false;
                doAnswer(Core.correctResponse(task.question));
                return true;
            },
            answerWrong: function () {
                var task = Core.currentTask(state);
                if (!task) return false;
                doAnswer(Core.wrongResponse(task.question));
                return true;
            },
            proceed: function () {
                if (state.phase === 'card') doBegin();
                else if (state.phase === 'cleared') doClose();
                else return false;
                return true;
            },
            useHint: function () { doHint(); return state.station ? state.station.hintsUsed : 0; },
            openCard: function () { return openZoom(); },
            openRules: function () { return openRules(); },
            closeOverlay: function () { closeModal(); return true; },
            overlay: function () { return modal.open === 'xl-zoom' ? 'card' : modal.open === 'xl-rules' ? 'rules' : null; },
            brokenArt: function () { return Art.brokenKeys(); },
            newGame: function (seed) { closeModal(); doRestart(seed); return state.seed; }
        };
        Object.defineProperty(api, 'snapshot', { enumerable: true, get: function () { return api.getState(); } });
        Object.defineProperty(api, 'storageKey', { enumerable: true, value: STORAGE_KEY });
        Object.defineProperty(window, '__xinglu', { value: Object.freeze(api), writable: false, configurable: false });
    }

    /* ================= 啟動 ================= */
    function seedFromUrl() {
        var m = /[?&]seed=(-?\d+)/.exec(window.location.search);
        return m ? Core.normalizeSeed(m[1]) : null;
    }

    function fetchJson(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        });
    }

    function boot() {
        Promise.all([
            fetchJson('xinglu-bank.json'),
            fetchJson('../../data/static.json').catch(function () { return null; }),
            Art.load()
        ]).then(function (results) {
            var bank = results[0], staticData = results[1];
            world = Core.buildWorld(bank, staticData);
            Art.preload('transit-card');
            if (!staticData) toast('沒讀到 data/static.json，暫用題庫內的地點資料。', 3500);
            else if (world.missing.length) toast('資料缺少地標：' + world.missing.join('、'), 3500);
            try {
                mapView = typeof window.L !== 'undefined' ? createLeafletView(el.map) : createFallbackView(el.map);
            } catch (e) {
                el.map.innerHTML = '';
                mapView = createFallbackView(el.map);
            }
            var seed = seedFromUrl();
            var saved = seed == null ? loadSaved() : null;
            state = saved || Core.newGame(world, seed == null ? Math.floor(Math.random() * 2147483646) + 1 : seed);
            save();
            placePlayerAtCurrent();
            exposeDebug();
            render();
            // 地圖高度跟著下方面板變（例如面板裡的圖載入後撐高）；Leaflet 只追蹤視窗大小，這裡補上容器大小變化，
            // 讓總覽重新取景、圖示重新錯開，剛載入的畫面也不會重疊或被切掉。
            if (window.ResizeObserver) {
                var resizeQueued = false;
                new ResizeObserver(function () {
                    if (resizeQueued) return;
                    resizeQueued = true;
                    requestAnimationFrame(function () { resizeQueued = false; mapView.resize(); });
                }).observe(el.map);
            }
            if (state.phase === 'traveling') startWalk();
            else if (state.phase === 'map') showTrip();
            document.documentElement.setAttribute('data-xinglu-ready', '1');
        }).catch(function () {
            el.panel.innerHTML = '<p>題庫讀取失敗，請重新整理頁面再試一次。</p>';
            el.status.textContent = '載入失敗';
        });
    }

    boot();
})();
