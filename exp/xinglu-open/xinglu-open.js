/*
 * 行旅闖關開放世界版：瀏覽器介面。規則在 xinglu-open-core.js（XingluOpenCore）。
 * 地圖、走路動畫、鏡頭跟隨、觸控、圖載入失敗退回程式繪圖的做法沿用第 1 版的概念，在本檔重寫。
 *
 * 本機儲存只透過 XingluOpenCore 的 loadGame／saveGame／loadAlbum／saveAlbum，
 * 只碰本遊戲自己的兩個鍵；不列舉、不清空本機儲存，也不讀其他遊戲的存檔。
 */
(function () {
    'use strict';

    var Core = window.XingluOpenCore;
    var DEBUG = /[?&]debug=1(&|$)/.test(window.location.search);

    var worlds = {};            // 東京、台北兩區的地點池（每次載入即時算出）
    var world = null;           // 本局所在區域
    var state = null;
    var album = null;
    var mapView = null;
    var walk = null;
    var selected = null;        // 地圖上選中的目的地（只在畫面上）
    var pickerNote = '';        // 選區域畫面上的提示（例如壞檔已備份）
    var albumView = { region: 'tokyo', tab: 'items', page: 0 };
    var toastTimer = 0;

    var el = {
        status: document.getElementById('xo-status'),
        panel: document.getElementById('xo-panel'),
        map: document.getElementById('xo-map'),
        toast: document.getElementById('xo-toast')
    };

    function storage() {
        try { return window.localStorage; } catch (e) { return null; }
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
        toastTimer = setTimeout(function () { el.toast.hidden = true; }, ms || 2400);
    }
    function nodeName(id) {
        var n = world && world.byId[id];
        return n ? n.name : id;
    }
    // 「路牌被遮住」生效時，選目的地的畫面不顯示地名。
    function shownName(id) {
        return state && Core.namesHidden(state) && id !== state.current ? '？？？' : nodeName(id);
    }
    function km(v) { return v < 10 ? v.toFixed(1) : String(Math.round(v)); }

    /* ================= 美術：正式圖與程式繪圖備援 ================= */
    // 新圖在 assets/（markers、frames、album、badges）；卡面、行走圖、卡背、標題、交通卡引用第 1 版 ../xinglu/assets/。
    // 每張圖都有 1 倍與 2 倍（檔名多 @2x）。某張圖載入失敗時，記下來並改用程式繪圖，不在主控台丟錯誤。
    var Art = (function () {
        var V1 = '../xinglu/assets/';
        var FILES = {
            'marker-unexplored': ['assets/markers/unexplored.png', 40, 48],
            'marker-visited': ['assets/markers/visited.png', 40, 48],
            'marker-quest': ['assets/markers/quest-active.png', 40, 48],
            'marker-event': ['assets/markers/event.png', 40, 48],
            'frame-stamp-empty': ['assets/frames/stamp-empty.png', 120, 120],
            'frame-stamp-collected': ['assets/frames/stamp-collected.png', 120, 120],
            'frame-manhole-empty': ['assets/frames/manhole-empty.png', 120, 120],
            'frame-manhole-collected': ['assets/frames/manhole-collected.png', 120, 120],
            'album-page': ['assets/album/album-page.png', 360, 560],
            'album-taipei-empty': ['assets/album/album-taipei-empty.png', 360, 560],
            'tab-tokyo': ['assets/album/tab-tokyo.png', 120, 42],
            'tab-taipei': ['assets/album/tab-taipei.png', 120, 42],
            'tab-active': ['assets/album/tab-active.png', 120, 42],
            'tab-inactive': ['assets/album/tab-inactive.png', 120, 42],
            'badge-region': ['assets/badges/region-complete.png', 96, 96],
            'title': [V1 + 'title/title.png', 360, 200],
            'card-back': [V1 + 'cards/card-back.png', 200, 280],
            'card-frame-challenge': [V1 + 'cards/challenge-frame.png', 200, 280],
            'card-frame-penalty': [V1 + 'cards/penalty-frame.png', 200, 280],
            'transit-card': [V1 + 'cards/transit-card.png', 240, 150]
        };
        // 11 張通用卡對應第 1 版的卡面插畫（與第 1 版 assets/manifest.json 的 cardFaces 相同）。
        var CARD_ART = {
            'challenge-no-hint': 'challenge-03', 'challenge-no-mistake': 'challenge-06', 'challenge-north-south': 'challenge-04',
            'challenge-nearest': 'challenge-08', 'challenge-perfect': 'challenge-07',
            'penalty-no-hint': 'penalty-01', 'penalty-extra-question': 'penalty-02', 'penalty-hide-names': 'penalty-03',
            'penalty-more-options': 'penalty-05', 'penalty-next-no-hint': 'penalty-04', 'penalty-next-extra': 'penalty-06'
        };
        Object.keys(CARD_ART).forEach(function (id) { FILES['card-art-' + CARD_ART[id]] = [V1 + 'cards/' + CARD_ART[id] + '.png', 200, 280]; });
        ['down', 'left', 'right', 'up'].forEach(function (d) {
            [1, 2, 3].forEach(function (n) { FILES['player-' + d + '-' + n] = [V1 + 'sprites/player-' + d + '-' + n + '.png', 48, 48]; });
        });
        var broken = {};
        var listeners = [];
        var queued = false;

        function has(key) { return !!FILES[key] && !broken[key]; }
        function two(file) { return file.replace(/\.png$/, '@2x.png'); }
        function url(key, big) { return big ? two(FILES[key][0]) : FILES[key][0]; }
        // opts.big：只用 2 倍圖；否則 srcset 依螢幕像素密度選 1 倍或 2 倍。
        function img(key, opts) {
            if (!has(key)) return '';
            opts = opts || {};
            var f = FILES[key], one = f[0], k = opts.big ? 2 : 1;
            return '<img data-art="' + key + '"' +
                (opts.big ? ' src="' + two(one) + '"' : ' src="' + one + '" srcset="' + one + ' 1x, ' + two(one) + ' 2x"') +
                ' width="' + f[1] * k + '" height="' + f[2] * k + '" alt="' + escapeHtml(opts.alt || '') + '"' +
                (opts.cls ? ' class="' + opts.cls + '"' : '') + ' draggable="false">';
        }
        // 已上線的車站戳章、人孔蓋縮圖（../../images/…），載入失敗也退回程式繪圖。
        function photo(node, big, cls) {
            var key = 'item-' + node.id + (big ? '-large' : '');
            if (broken[key]) return itemPlaceholder(node);
            var src = '../../' + (big ? node.large : node.thumb);
            if (!/^images\/(station-stamps|manhole-covers)\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/.test(big ? node.large : node.thumb)) return itemPlaceholder(node);
            return '<img data-art="' + key + '" src="' + escapeHtml(src) + '" alt="' + escapeHtml(node.alt || node.name) + '"' +
                (cls ? ' class="' + cls + '"' : '') + ' draggable="false" loading="lazy">';
        }

        document.addEventListener('error', function (ev) {
            var t = ev.target;
            if (!t || t.tagName !== 'IMG') return;
            var key = t.getAttribute('data-art');
            if (!key || broken[key]) return;
            broken[key] = true;
            if (queued) return;
            queued = true;
            setTimeout(function () { queued = false; listeners.forEach(function (fn) { fn(); }); }, 0);
        }, true);
        function onBroken(fn) { listeners.push(fn); }
        function brokenKeys() { return Object.keys(broken); }

        /* ---- 地點圖示（程式繪圖備援：40×48，尖端在 (20, 44)） ---- */
        var PIN = {
            unexplored: { fill: '#fbf3df', mark: '<circle cx="20" cy="18" r="6" fill="none" stroke="#2c3550" stroke-width="2.5"/>' },
            visited: { fill: '#6d8a3d', mark: '<path d="M13 18 l5 5 l9 -10" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>' },
            quest: { fill: '#b8443a', mark: '<path d="M15 10 v17 M15 11 h11 l-3 4 l3 4 h-11" fill="#e3b04b" stroke="#fff" stroke-width="2"/>' },
            event: { fill: '#4f8f95', mark: '<path d="M20 9 l3 7 l7 3 l-7 3 l-3 7 l-3 -7 l-7 -3 l7 -3 z" fill="#e3b04b"/>' }
        };
        function pinSvg(kind) {
            var p = PIN[kind] || PIN.unexplored;
            return '<svg viewBox="0 0 40 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<path d="M20 44 C14 34 5 28 5 18 a15 15 0 0 1 30 0 c0 10 -9 16 -15 26 z" fill="' + p.fill + '" stroke="#2c3550" stroke-width="2.5"/>' +
                p.mark + '</svg>';
        }
        function pin(kind) {
            var key = 'marker-' + kind;
            return has(key) ? img(key, { alt: '' }) : pinSvg(kind);
        }
        /* ---- 實物框：120×120，內容區 (14, 14) 92×92 ---- */
        function frameSvg(kind, collected) {
            var c = collected ? '#b8443a' : '#4f8f95';
            var shape = kind === 'manhole'
                ? '<circle cx="60" cy="60" r="52" fill="none" stroke="' + c + '" stroke-width="7"/><circle cx="60" cy="60" r="46" fill="none" stroke="#2c3550" stroke-width="2"/>'
                : '<rect x="7" y="7" width="106" height="106" rx="6" fill="none" stroke="' + c + '" stroke-width="7"/><rect x="13" y="13" width="94" height="94" fill="none" stroke="#2c3550" stroke-width="2"/>';
            return '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + shape + '</svg>';
        }
        function frame(kind, collected) {
            var key = 'frame-' + kind + '-' + (collected ? 'collected' : 'empty');
            return has(key) ? img(key, { alt: '', cls: 'xo-frame-img' }) : frameSvg(kind, collected);
        }
        function itemPlaceholder(node) {
            var round = node.kind === 'manhole';
            return '<svg class="xo-photo-fallback" viewBox="0 0 92 92" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                (round ? '<circle cx="46" cy="46" r="44" fill="#d9d2c3"/>' : '<rect x="2" y="2" width="88" height="88" rx="8" fill="#e8dcc0"/>') +
                '<text x="46" y="52" text-anchor="middle" font-size="16" font-weight="700" fill="#2c3550" font-family="sans-serif">' +
                escapeHtml(node.baseName || '') + '</text></svg>';
        }
        // 實物：框＋（已收集才放）縮圖。size 為 CSS 像素。
        function item(node, collected, big) {
            var inner = collected ? '<span class="xo-photo' + (node.kind === 'manhole' ? ' is-round' : '') + '">' + photo(node, false) + '</span>' : '';
            return '<span class="xo-itemart is-' + node.kind + (collected ? ' is-collected' : ' is-empty') + (big ? ' is-big' : '') + '">' +
                inner + '<span class="xo-frame">' + frame(node.kind, collected) + '</span></span>';
        }

        // 圖例：只畫框，不放任何實物的縮圖（未收集的不提前秀圖）。
        function legend(kind, collected) {
            return '<span class="xo-itemart is-' + kind + (collected ? ' is-collected' : ' is-empty') + '"><span class="xo-frame">' + frame(kind, collected) + '</span></span>';
        }

        /* ---- 旅人 ---- */
        function playerSvg(frameNo) {
            var swing = [0, 7, 2, -7, -2][frameNo] || 0;
            return '<svg viewBox="0 0 40 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<ellipse cx="20" cy="41" rx="9" ry="2.5" fill="rgba(0,0,0,0.25)"/>' +
                '<line x1="18" y1="28" x2="' + (18 - swing) + '" y2="39" stroke="#2b2620" stroke-width="4" stroke-linecap="round"/>' +
                '<line x1="22" y1="28" x2="' + (22 + swing) + '" y2="39" stroke="#2b2620" stroke-width="4" stroke-linecap="round"/>' +
                '<rect x="24" y="14" width="8" height="12" rx="2" fill="#d98a1c" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<rect x="13" y="13" width="14" height="17" rx="5" fill="#e3b04b" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<circle cx="20" cy="8" r="6" fill="#f6d7b0" stroke="#7a4b0a" stroke-width="1.5"/>' +
                '<path d="M13.5 6 q6.5 -7 13 0 z" fill="#2f4a3a"/></svg>';
        }
        var WALK_CYCLE = [1, 2, 3, 2];
        function playerKey(dir, step) { return 'player-' + dir + '-' + (step ? WALK_CYCLE[(step - 1) % 4] : 2); }
        function player(dir, step) {
            var key = playerKey(dir, step);
            return has(key) ? img(key) : playerSvg(step);
        }

        /* ---- 車票（第 1 版空白交通卡，程式排起訖與旅費） ---- */
        function ticketSvg() {
            return '<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<rect x="2" y="2" width="236" height="146" rx="14" fill="#fdfbf5" stroke="#1f5f8b" stroke-width="4"/>' +
                '<rect x="2" y="2" width="236" height="34" rx="14" fill="#1f5f8b"/>' +
                '<text x="120" y="26" text-anchor="middle" font-size="18" font-weight="700" fill="#fdfbf5" font-family="sans-serif">車票</text></svg>';
        }
        function ticket(from, to, fare) {
            var art = has('transit-card') ? img('transit-card', { alt: '車票' }) : ticketSvg();
            return '<div class="xo-ticketface' + (has('transit-card') ? '' : ' is-drawn') + '">' + art +
                '<span class="xo-ticketface-text"><span class="xo-tk-route">' + escapeHtml(from) + ' → ' + escapeHtml(to) + '</span>' +
                '<b class="xo-tk-fare">旅費 ' + fare + '</b></span></div>';
        }

        /* ---- 卡片 ---- */
        function cardBackSvg() {
            return '<svg viewBox="0 0 200 280" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                '<rect x="4" y="4" width="192" height="272" rx="18" fill="#2c3550"/>' +
                '<rect x="18" y="18" width="164" height="244" rx="10" fill="none" stroke="#e3b04b" stroke-width="4" stroke-dasharray="10 6"/>' +
                '<circle cx="100" cy="140" r="36" fill="none" stroke="#e3b04b" stroke-width="7"/></svg>';
        }
        function cardBack() { return has('card-back') ? img('card-back', { alt: '' }) : cardBackSvg(); }
        function cardFrontSvg(type) {
            var challenge = type === 'challenge';
            var c = challenge ? '#5f7f4a' : '#b8443a', soft = challenge ? '#e7b84e' : '#e0927a';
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
            var lines = '<b class="xo-cf-title">' + escapeHtml(card.title) + '</b>';
            if (card.type === 'challenge') {
                var reward = card.rewards.length > 1
                    ? card.rewards.map(function (r) { return REWARD_TICKETS[r]; }).join('與') + '各一張'
                    : Core.REWARD_FACES[card.rewards[0]];
                lines += '<span class="xo-cf-rule">' + escapeHtml(card.face) + '</span>' +
                    '<span class="xo-cf-label">成功獎勵</span><span class="xo-cf-rule">' + escapeHtml(reward) + '</span>';
            } else {
                lines += '<span class="xo-cf-label">抽到即套用</span><span class="xo-cf-rule">' + escapeHtml(card.face) + '</span>';
            }
            return '<span class="xo-cf-text">' + lines + '</span>';
        }
        function cardFace(card, big) {
            var frameKey = 'card-frame-' + card.type, artKey = 'card-art-' + CARD_ART[card.id];
            var cls = 'xo-cf is-' + card.type + (big ? ' is-big' : '');
            if (has(frameKey) && has(artKey)) {
                return '<span class="' + cls + '">' + img(frameKey, { big: big, cls: 'xo-cf-frame' }) +
                    img(artKey, { big: big, cls: 'xo-cf-art' }) + cardText(card) + '</span>';
            }
            return '<span class="' + cls + ' is-drawn">' + cardFrontSvg(card.type) + cardText(card) + '</span>';
        }

        /* ---- 收集冊用圖 ---- */
        function tab(key, label, active, attrs) {
            var art = has(key) ? img(key, { alt: '', cls: 'xo-tab-img' }) : '';
            return '<button type="button" class="xo-tab' + (active ? ' is-active' : '') + (art ? '' : ' is-drawn') + '" ' + attrs +
                ' aria-pressed="' + (active ? 'true' : 'false') + '">' + art + '<span class="xo-tab-text">' + escapeHtml(label) + '</span></button>';
        }
        function badge(cls) {
            if (has('badge-region')) return img('badge-region', { alt: '區域完成徽章', cls: cls });
            return '<svg class="' + (cls || '') + '" viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="區域完成徽章">' +
                '<circle cx="48" cy="44" r="34" fill="#e3b04b" stroke="#2c3550" stroke-width="3"/><circle cx="48" cy="44" r="24" fill="#6d8a3d"/>' +
                '<path d="M37 44 l8 8 l14 -16" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        }
        function taipeiEmpty() {
            if (!has('album-taipei-empty')) return '';
            return img('album-taipei-empty', { alt: '', cls: 'xo-tpe-img' });
        }

        return {
            has: has, url: url, onBroken: onBroken, brokenKeys: brokenKeys,
            pin: pin, pinPlaceholder: pinSvg, item: item, legend: legend, photo: photo, itemPlaceholder: itemPlaceholder,
            player: player, playerKey: playerKey, playerPlaceholder: playerSvg,
            ticket: ticket, cardBack: cardBack, cardFace: cardFace, tab: tab, badge: badge, taipeiEmpty: taipeiEmpty,
            title: function () { return has('title') ? img('title', { alt: '行旅闖關', cls: 'xo-rules-title' }) : ''; }
        };
    })();

    /* ================= 地圖 ================= */
    function itemCollected(node) {
        return Core.albumHas(album, node.id) || (state && state.itemsFound.indexOf(node.id) >= 0);
    }
    // 地點圖示種類：已到過並答對、委託進行中、事件點、未探索。
    function pinKind(node) {
        if (state.cleared.indexOf(node.id) >= 0) return 'visited';
        if (state.quests.some(function (q) { return !q.done && q.targets.indexOf(node.id) >= 0; })) return 'quest';
        if (state.events[node.id]) return 'event';
        return 'unexplored';
    }
    var PIN_W = 32, PIN_H = 38;                   // 40×48 的圖以 0.8 倍顯示，尖端錨點 (16, 35)
    var ITEM_W = 34;                              // 實物框 120×120 以 34×34 顯示，中心錨點
    var SPREAD = 26;                              // 兩個圖示中心至少相距這麼多像素，否則錯開

    function playerIcon(dir, step) {
        return L.divIcon({ className: 'xo-player', html: Art.player(dir, step), iconSize: [44, 44], iconAnchor: [22, 39] });
    }

    function markerHtml(node) {
        if (Core.isItem(node)) return '<span class="xo-mk-in is-item">' + Art.item(node, itemCollected(node)) + '</span>';
        return '<span class="xo-mk-in is-pin is-' + pinKind(node) + '">' + Art.pin(pinKind(node)) + '</span>';
    }

    function createLeafletView(container) {
        var map = L.map(container, { zoomControl: true, attributionControl: true, zoomSnap: 0.5 });
        // 先給初始視野：網址直接指定區域開局時，畫圈與釘點前地圖必須已有中心與縮放。
        map.setView([30.4, 130.6], 4);
        var tiles = window.ListmapMapCore && window.ListmapMapCore.createTileLayer
            ? window.ListmapMapCore.createTileLayer()
            : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 });
        tiles.on('tileerror', function () { /* 圖磚失敗時只是沒有底圖，遊戲照常 */ });
        tiles.addTo(map);
        var layer = L.layerGroup().addTo(map);
        var markers = {};
        var dots = {};
        var lastHtml = {};
        var rings = [];
        var routeLine = null;
        var playerMarker = null;
        var playerKeyNow = '';
        var ringRegion = null;

        function drawRings() {
            rings.forEach(function (r) { map.removeLayer(r); });
            rings = [];
            if (!world) return;
            world.rings.forEach(function (radius, i) {
                var open = state && state.unlocked >= i + 1;
                rings.push(L.circle([world.center.lat, world.center.lng], {
                    radius: radius * 1000, interactive: false, fill: false,
                    color: open ? '#2f4a3a' : '#8a7d68', weight: open ? 2 : 1.5, opacity: open ? 0.7 : 0.5, dashArray: open ? '8 6' : '3 7'
                }).addTo(map));
            });
        }

        // 圖示錯開：依優先順序擺放，太近的往外繞圈找空位（只移動圖示，實際位置留一個小點）。
        function declutter() {
            if (!state) return;
            var placed = [];
            var ids = Object.keys(markers);
            var prio = function (id) {
                var n = world.byId[id];
                if (selected === id) return 0;
                if (Core.isItem(n)) return 1;
                var k = pinKind(n);
                return k === 'quest' ? 2 : k === 'event' ? 3 : k === 'unexplored' ? 4 : 5;
            };
            ids.sort(function (a, b) { return prio(a) - prio(b) || (a < b ? -1 : 1); });
            var here = state.current && markers[state.current] ? null : null;
            if (playerMarker) {
                var pp = map.latLngToContainerPoint(playerMarker.getLatLng());
                placed.push({ x: pp.x, y: pp.y - 18 });
            }
            ids.forEach(function (id) {
                var m = markers[id];
                var n = world.byId[id];
                var p = map.latLngToContainerPoint(m.getLatLng());
                var cy = Core.isItem(n) ? p.y : p.y - 19;
                var best = { dx: 0, dy: 0 };
                function free(x, y) { return placed.every(function (q) { return Math.abs(q.x - x) >= SPREAD || Math.abs(q.y - y) >= SPREAD; }); }
                if (!free(p.x, cy) && id !== state.current) {
                    var found = false;
                    for (var ring = 1; ring <= 4 && !found; ring++) {
                        for (var a = 0; a < 8 && !found; a++) {
                            var ang = (a / 8) * Math.PI * 2 - Math.PI / 2;
                            var dx = Math.round(Math.cos(ang) * SPREAD * ring), dy = Math.round(Math.sin(ang) * SPREAD * ring);
                            if (free(p.x + dx, cy + dy)) { best = { dx: dx, dy: dy }; found = true; }
                        }
                    }
                }
                placed.push({ x: p.x + best.dx, y: cy + best.dy });
                var elm = m.getElement && m.getElement();
                var inner = elm && elm.firstChild;
                if (inner) inner.style.transform = best.dx || best.dy ? 'translate(' + best.dx + 'px,' + best.dy + 'px)' : '';
                if (elm) elm.classList.toggle('is-shifted', !!(best.dx || best.dy));
            });
        }

        function refresh() {
            if (!state || !world) return;
            if (ringRegion !== world.region + ':' + state.unlocked) { ringRegion = world.region + ':' + state.unlocked; drawRings(); }
            var vis = Core.visibleIds(state, world);
            var keep = {};
            vis.forEach(function (id) {
                keep[id] = true;
                var n = world.byId[id];
                var isItem = Core.isItem(n);
                var html = markerHtml(n);
                var cls = 'xo-mk' + (isItem ? ' xo-mk-item' : ' xo-mk-pin') + (selected === id ? ' is-selected' : '') + (id === state.current ? ' is-here' : '');
                if (!markers[id]) {
                    if (!isItem) dots[id] = L.circleMarker([n.lat, n.lng], { radius: 2.5, color: '#2c3550', weight: 1, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(layer);
                    markers[id] = L.marker([n.lat, n.lng], {
                        icon: L.divIcon({ className: cls, html: html, iconSize: isItem ? [ITEM_W, ITEM_W] : [PIN_W, PIN_H], iconAnchor: isItem ? [ITEM_W / 2, ITEM_W / 2] : [PIN_W / 2, 35] }),
                        keyboard: true, title: Core.namesHidden(state) ? '' : n.name, zIndexOffset: isItem ? 200 : 0
                    }).addTo(layer);
                    markers[id].on('click', function () { pickNode(id); });
                    lastHtml[id] = html + cls;
                } else if (lastHtml[id] !== html + cls) {
                    markers[id].setIcon(L.divIcon({ className: cls, html: html, iconSize: isItem ? [ITEM_W, ITEM_W] : [PIN_W, PIN_H], iconAnchor: isItem ? [ITEM_W / 2, ITEM_W / 2] : [PIN_W / 2, 35] }));
                    lastHtml[id] = html + cls;
                }
                markers[id].setZIndexOffset(selected === id ? 900 : isItem ? 200 : 0);
                var label = shownName(id);
                if (selected === id) {
                    markers[id].unbindTooltip();
                    markers[id].bindTooltip(label, { permanent: true, direction: 'top', offset: [0, isItem ? -18 : -34], className: 'xo-label' }).openTooltip();
                } else {
                    markers[id].unbindTooltip();
                }
            });
            Object.keys(markers).forEach(function (id) {
                if (keep[id]) return;
                layer.removeLayer(markers[id]);
                if (dots[id]) layer.removeLayer(dots[id]);
                delete markers[id]; delete dots[id]; delete lastHtml[id];
            });
            if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
            var from = world.byId[state.current];
            var to = state.travel ? world.byId[state.travel.to] : selected ? world.byId[selected] : null;
            if (to && from) {
                routeLine = L.polyline([[from.lat, from.lng], [to.lat, to.lng]], { color: '#b8443a', weight: 3, opacity: 0.8, dashArray: '6 6', interactive: false }).addTo(map);
            }
            declutter();
        }

        map.on('zoomend moveend', function () { declutter(); });

        return {
            kind: 'leaflet',
            refresh: refresh,
            reset: function () {
                layer.clearLayers();
                markers = {}; dots = {}; lastHtml = {}; ringRegion = null;
                if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
            },
            setPlayer: function (lat, lng, step, dir) {
                if (!playerMarker) {
                    playerMarker = L.marker([lat, lng], { icon: playerIcon('down', 0), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
                    playerKeyNow = '';
                }
                playerMarker.setLatLng([lat, lng]);
                var k = Art.playerKey(dir || 'down', step);
                var key = k + (Art.has(k) ? '' : ':' + step);
                if (key !== playerKeyNow) { playerKeyNow = key; playerMarker.setIcon(playerIcon(dir || 'down', step)); }
            },
            hidePlayer: function () { if (playerMarker) { map.removeLayer(playerMarker); playerMarker = null; } },
            redrawPlayer: function () { playerKeyNow = ''; },
            follow: function (lat, lng) { map.panTo([lat, lng], { animate: false }); },
            fitTrip: function (a, b) {
                map.fitBounds(L.latLngBounds([[a.lat, a.lng], [b.lat, b.lng]]), { padding: [50, 50], maxZoom: 15, animate: false });
            },
            overview: function () {
                if (!state) return;
                var vis = Core.visibleIds(state, world).map(function (id) { return [world.byId[id].lat, world.byId[id].lng]; });
                if (vis.length < 2) { map.setView(vis[0], 13); return; }
                map.fitBounds(L.latLngBounds(vis), { padding: [36, 36], maxZoom: 15, animate: false });
            },
            focus: function (lat, lng) { map.setView([lat, lng], Math.max(map.getZoom() || 0, 13), { animate: false }); },
            showRing: function (ring) {
                var r = world.rings[ring - 1] * 1000;
                map.fitBounds(L.latLng(world.center.lat, world.center.lng).toBounds(r * 2), { padding: [10, 10], animate: false });
            },
            showRegions: function () {
                this.reset();
                this.hidePlayer();
                rings.forEach(function (r) { map.removeLayer(r); });
                rings = [];
                ringRegion = null;
                var pts = [];
                Object.keys(worlds).forEach(function (rid) {
                    var w = worlds[rid];
                    pts.push([w.center.lat, w.center.lng]);
                    rings.push(L.circle([w.center.lat, w.center.lng], { radius: w.rings[1] * 1000, color: '#2f4a3a', weight: 2, fill: true, fillOpacity: 0.12, interactive: false }).addTo(map));
                    var m = L.marker([w.center.lat, w.center.lng], {
                        icon: L.divIcon({ className: 'xo-region-pin', html: '<span>' + escapeHtml(w.regionName) + '</span>', iconSize: [64, 30], iconAnchor: [32, 15] })
                    }).addTo(layer);
                    m.on('click', function () { startRegion(rid); });
                });
                map.fitBounds(L.latLngBounds(pts), { padding: [60, 60], animate: false });
            },
            markerRects: function () {
                return Object.keys(markers).map(function (id) {
                    var elm = markers[id].getElement();
                    var r = elm && elm.firstChild ? elm.firstChild.getBoundingClientRect() : null;
                    return r ? { id: id, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } : null;
                }).filter(Boolean);
            },
            resize: function () { map.invalidateSize(false); }
        };
    }

    // Leaflet 載入失敗時的簡易地點圖（只畫已顯示的點，不需要網路）。
    function createFallbackView(container) {
        var NS = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 400 400');
        svg.setAttribute('class', 'xo-fallback-map');
        container.appendChild(svg);
        var note = document.createElement('div');
        note.className = 'xo-fallback-note';
        note.textContent = '底圖未載入，改用簡易地點圖';
        container.appendChild(note);
        var player = null;
        svg.addEventListener('click', function (ev) {
            var g = ev.target.closest ? ev.target.closest('[data-node]') : null;
            if (g) pickNode(g.getAttribute('data-node'));
            var r = ev.target.closest ? ev.target.closest('[data-region]') : null;
            if (r) startRegion(r.getAttribute('data-region'));
        });
        function projector(points) {
            var lats = points.map(function (p) { return p.lat; }), lngs = points.map(function (p) { return p.lng; });
            var minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
            var minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
            return function (lat, lng) {
                return [40 + (lng - minLng) / (maxLng - minLng || 1) * 320, 40 + (maxLat - lat) / (maxLat - minLat || 1) * 320];
            };
        }
        var project = null;
        function draw() {
            if (!state) return;
            var vis = Core.visibleIds(state, world).map(function (id) { return world.byId[id]; });
            project = projector(vis);
            svg.innerHTML = vis.map(function (n) {
                var p = project(n.lat, n.lng);
                var inner = Core.isItem(n)
                    ? '<rect x="' + (p[0] - 9) + '" y="' + (p[1] - 9) + '" width="18" height="18" fill="' + (itemCollected(n) ? '#b8443a' : '#fff') + '" stroke="#2c3550" stroke-width="2"/>'
                    : '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="8" fill="' + ({ visited: '#6d8a3d', quest: '#b8443a', event: '#4f8f95', unexplored: '#fbf3df' })[pinKind(n)] + '" stroke="#2c3550" stroke-width="2"/>';
                return '<g class="xo-node" data-node="' + escapeHtml(n.id) + '">' + inner +
                    '<text x="' + p[0] + '" y="' + (p[1] - 12) + '" text-anchor="middle" font-size="10" fill="#2b2620">' + escapeHtml(shownName(n.id)).slice(0, 12) + '</text></g>';
            }).join('') + '<g id="xo-fb-player"></g>';
            player = svg.querySelector('#xo-fb-player');
        }
        return {
            kind: 'fallback',
            refresh: draw,
            reset: function () { svg.innerHTML = ''; },
            setPlayer: function (lat, lng, step) {
                if (!project || !player) return;
                var p = project(lat, lng);
                player.innerHTML = '<svg x="' + (p[0] - 12) + '" y="' + (p[1] - 28) + '" width="24" height="27" viewBox="0 0 40 44">' +
                    Art.playerPlaceholder(step).replace(/^<svg[^>]*>|<\/svg>$/g, '') + '</svg>';
            },
            hidePlayer: function () {},
            redrawPlayer: function () {},
            follow: function () {}, fitTrip: function () {}, overview: function () {}, focus: function () {}, showRing: function () {},
            showRegions: function () {
                var pts = Object.keys(worlds).map(function (rid) { return worlds[rid].center; });
                var pr = projector(pts);
                svg.innerHTML = Object.keys(worlds).map(function (rid) {
                    var p = pr(worlds[rid].center.lat, worlds[rid].center.lng);
                    return '<g data-region="' + rid + '"><circle cx="' + p[0] + '" cy="' + p[1] + '" r="26" fill="#dfe6da" stroke="#2f4a3a" stroke-width="2"/>' +
                        '<text x="' + p[0] + '" y="' + (p[1] + 5) + '" text-anchor="middle" font-size="14" fill="#2b2620">' + escapeHtml(worlds[rid].regionName) + '</text></g>';
                }).join('');
            },
            markerRects: function () { return []; },
            resize: function () {}
        };
    }

    /* ================= 狀態保存 ================= */
    function persist() {
        if (!state) return;
        Core.saveGame(storage(), state);
        var r = Core.syncAlbum(album, state, world, Date.now());
        album = r.album;
        if (r.changed) Core.saveAlbum(storage(), album);
    }
    function setState(next) {
        state = next;
        persist();
        render();
    }

    /* ================= 移動：直線內插、鏡頭跟隨、抵達觸發 ================= */
    function walkDirection(a, b) {
        var dLat = b.lat - a.lat;
        var dLng = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180);
        if (Math.abs(dLng) > Math.abs(dLat)) return dLng > 0 ? 'right' : 'left';
        return dLat > 0 ? 'up' : 'down';
    }
    function startWalk() {
        var t = state.travel;
        if (!t) return;
        var a = world.byId[t.from], b = world.byId[t.to];
        walk = { a: a, b: b, started: 0, duration: Math.max(900, Math.min(2600, t.km * 160)), raf: 0, dir: walkDirection(a, b) };
        mapView.fitTrip(a, b);
        walk.raf = requestAnimationFrame(stepWalk);
    }
    function stepWalk(now) {
        if (!walk) return;
        if (!walk.started) walk.started = now;
        var p = Math.min(1, (now - walk.started) / walk.duration);
        if (p >= 1) { finishWalk(); return; }
        var lat = walk.a.lat + (walk.b.lat - walk.a.lat) * p, lng = walk.a.lng + (walk.b.lng - walk.a.lng) * p;
        var step = 1 + Math.floor((now - walk.started) / 150) % 4;
        mapView.setPlayer(lat, lng, step, walk.dir);
        if (p > 0.15) mapView.follow(lat, lng);
        walk.raf = requestAnimationFrame(stepWalk);
    }
    function stopWalk() {
        if (walk && walk.raf) cancelAnimationFrame(walk.raf);
        walk = null;
    }
    function finishWalk() {
        stopWalk();
        var next = Core.arrive(state, world);
        var n = world.byId[next.current];
        mapView.setPlayer(n.lat, n.lng, 0, 'down');
        setState(next);
        mapView.focus(n.lat, n.lng);
        toast('抵達「' + n.name + '」，先抽一張卡。');
    }
    function placePlayerAtCurrent() {
        var n = world.byId[state.current];
        mapView.setPlayer(n.lat, n.lng, 0, 'down');
    }

    /* ================= 玩家操作 ================= */
    function pickNode(id) {
        if (!state) return;
        if (state.phase === 'traveling') { toast('移動中，請稍候。'); return; }
        if (id === state.current) {
            var here = world.byId[id];
            mapView.focus(here.lat, here.lng);
            toast('你在「' + here.name + '」。');
            return;
        }
        if (state.phase !== 'map' && state.phase !== 'finished') {
            toast(state.phase === 'cleared' ? '先按「回到地圖」，再選目的地。' : '先答完這一站的題目，才能出發。');
            return;
        }
        if (state.phase === 'finished') setState(Core.keepExploring(state));
        selected = id;
        render();
    }
    function doDepart() {
        if (!selected) return;
        var check = Core.canDepart(state, world, selected);
        if (!check.ok) { toast(check.message, 3000); return; }
        var to = selected;
        selected = null;
        var next = Core.depart(state, world, to);
        setState(next);
        toast('出發前往「' + shownName(to) + '」，付旅費 ' + next.travel.fare + '。');
        startWalk();
    }
    function doRestart(regionId, seed) {
        stopWalk();
        selected = null;
        world = worlds[regionId];
        var s = seed == null ? Core.nextSeed(state ? state.seed : Date.now()) : Core.normalizeSeed(seed);
        var recovered = state && state.recovered ? state.recovered : null;
        state = Core.newGame(world, s);
        if (pendingRecovered) { state.recovered = pendingRecovered; pendingRecovered = null; }
        else if (recovered) state.recovered = recovered;
        mapView.reset();
        persist();
        placePlayerAtCurrent();
        render();
        mapView.showRing(1);
    }
    var pendingRecovered = null;
    function startRegion(regionId) {
        if (!worlds[regionId]) return;
        closeModal();
        doRestart(regionId, null);
        toast('開局：' + worlds[regionId].regionName + '，起點「' + nodeName(state.current) + '」。', 3000);
    }
    function showPicker(note) {
        stopWalk();
        state = null;
        selected = null;
        pickerNote = note || '';
        mapView.showRegions();
        render();
    }

    function doAnswer(response) {
        var before = state;
        var next = Core.answer(state, world, response, album);
        var unlocked = next.unlocked > before.unlocked;
        setState(next);
        if (unlocked) {
            toast('解鎖 ' + Core.RINGS_KM[next.unlocked - 1] + ' 公里圈！地圖上多了新的地點。', 3500);
            mapView.showRing(next.unlocked);
        }
    }

    /* ================= 畫面 ================= */
    function effectChips() {
        var list = Core.describeEffects(state);
        if (!list.length) return '';
        return '<div class="xo-effects">' + list.map(function (e) {
            var good = e.kind === 'hint-plus' || e.kind === 'retry';
            return '<span class="xo-chip ' + (good ? 'is-good' : 'is-bad') + '">' + escapeHtml(e.text) + '</span>';
        }).join('') + '</div>';
    }

    // 狀態列進度：回傳三段文字（區域與公里數、實物、委託），由 renderStatus 各自包成不斷行的小段，
    // 窄螢幕時只在段與段之間換行，數字與名詞不會被拆開或被省略號切掉。
    function progressParts() {
        var p = Core.ringProgress(state, world, state.unlocked);
        // 實物算已解鎖範圍內的累計（第二圈本身可能沒有實物，只算那一圈會誤顯示 0 筆）。
        var items = Core.itemsInRing(world, state.unlocked);
        var found = items.filter(function (n) { return state.itemsFound.indexOf(n.id) >= 0; }).length;
        return [
            world.regionName + ' ' + p.km + ' 公里：',
            items.length ? '實物 ' + found + '／' + items.length + ' 件' : '實物 0 筆',
            '委託 ' + p.questsDone + '／' + p.questsTotal + ' 篇'
        ];
    }
    // 解鎖下一圈還差幾件實物、幾篇委託（實物用上限後的需求數字）。已解鎖到最後一圈或都已達標時回傳空陣列；
    // 實物數為 0 的圈（台北）不提實物。回傳可各自不斷行的小段，例如「解鎖 80 公里圈：」「還差實物 6 件、」「委託 2 篇」。
    function unlockNeedParts() {
        var need = Core.unlockShortfall(state, world);
        if (!need || (need.itemsLeft === 0 && need.questsLeft === 0)) return [];
        var parts = [];
        if (need.itemsLeft > 0) parts.push('實物 ' + need.itemsLeft + ' 件');
        if (need.questsLeft > 0) parts.push('委託 ' + need.questsLeft + ' 篇');
        parts[0] = '還差' + parts[0];
        return ['解鎖 ' + need.nextKm + ' 公里圈：'].concat(parts.map(function (t, i) { return i < parts.length - 1 ? t + '、' : t; }));
    }
    function unlockNeedText() { return unlockNeedParts().join(''); }
    function renderStatus() {
        if (!state) { el.status.textContent = '選擇區域開局'; return; }
        // 每一小段不斷行，窄螢幕只在段與段之間換行，數字與名詞不會被拆開或被省略號切掉。
        var nw = function (t) { return '<span class="xo-nw">' + escapeHtml(t) + '</span>'; };
        var prog = progressParts();
        var need = unlockNeedParts();
        el.status.innerHTML = '<b class="xo-money">旅費 ' + state.money + '</b>' +
            '<span class="xo-prog">' + nw(prog[0]) + nw(prog[1]) + '・' + nw(prog[2]) + '</span>' +
            (need.length ? '<span class="xo-prog xo-need">' + need.map(nw).join('') + '</span>' : '');
    }

    function renderPicker() {
        var saved = Core.peekGameRegion(storage());
        var cards = Object.keys(worlds).map(function (rid) {
            var w = worlds[rid];
            var s1 = Core.poolStats(w, 1), s2 = Core.poolStats(w, 2);
            var items = s1.items ? '可收集實物 ' + s1.items + ' 筆（車站戳章 ' + s1.stamps + '、人孔蓋 ' + s1.manholes + '）'
                : '目前沒有可收集的實物（收集冊先空著）';
            return '<button type="button" class="xo-region" data-region="' + rid + '">' +
                '<span class="xo-region-tab">' + Art.tab('tab-' + rid, w.regionName, false, 'tabindex="-1" aria-hidden="true"').replace(/^<button[^>]*>|<\/button>$/g, '') + '</span>' +
                '<span class="xo-region-body"><b>' + escapeHtml(w.regionName) + '</b>' +
                '<small>30 公里圈 ' + s1.places + ' 個地點，解鎖後 80 公里圈共 ' + s2.places + ' 個</small>' +
                '<small>' + escapeHtml(items) + '</small></span></button>';
        }).join('');
        return '<h2>選擇區域開局</h2>' +
            (pickerNote ? '<div class="xo-feedback is-bad">' + escapeHtml(pickerNote) + '</div>' : '') +
            '<p class="xo-muted">在 Listmap 文章的真實地點之間自由選目的地：付旅費出發、到站抽卡、答題賺旅費，沿途收集車站戳章與人孔蓋。</p>' +
            '<div class="xo-regions">' + cards + '</div>' +
            (saved ? '<button type="button" class="xo-btn xo-secondary" data-act="resume">繼續上次的' + escapeHtml(worlds[saved] ? worlds[saved].regionName : '') + '對局</button>' +
                '<p class="xo-muted">開新局會取代目前的對局；收集冊會保留。</p>' : '') +
            '<p class="xo-muted">區域中心點與 30、80 公里半徑為暫定值（待確認）。</p>';
    }

    function renderCard() {
        var card = Core.cardById(state.station.cardId);
        var isChallenge = card.type === 'challenge';
        var applied = isChallenge
            ? '<p class="xo-muted">挑戰成功的獎勵：' + card.rewards.map(function (r) { return escapeHtml(Core.REWARD_NAMES[r]); }).join('；') + '。失敗也能繼續作答，只是沒有獎勵。</p>'
            : '<p class="xo-muted">懲罰已套用，到指定的站後自動消除。</p>';
        var n = world.byId[state.current];
        return '<h2>第 ' + (state.stage + 1) + ' 站：' + escapeHtml(n.name) + '</h2>' +
            (n.storyTitle ? '<p class="xo-muted">出自文章《' + escapeHtml(n.storyTitle) + '》</p>' : '') +
            '<div class="xo-deck"><div class="xo-deck-art">' + Art.cardBack() + '</div>' +
            '<p class="xo-muted">抵達後先抽一張卡（牌堆剩 ' + state.deck.length + ' 張，抽完重洗）。</p></div>' +
            '<div class="xo-card ' + (isChallenge ? 'is-challenge' : 'is-penalty') + '" data-card="' + card.id + '">' +
            '<button type="button" class="xo-card-open" data-act="zoom-card" aria-haspopup="dialog" aria-label="點開大圖：' + escapeHtml(card.title) + '">' +
            Art.cardFace(card, false) + '</button>' +
            '<div class="xo-card-body"><span class="xo-card-kind">' + (isChallenge ? '挑戰卡' : '懲罰卡') + '</span>' +
            '<span class="xo-card-title">' + escapeHtml(card.title) + '</span>' +
            '<p>' + escapeHtml(card.rule) + '</p><p class="xo-muted">點卡片可看大圖。</p></div></div>' +
            applied + effectChips() +
            '<button type="button" class="xo-btn" data-act="begin" data-primary="1">開始這一站的題目</button>';
    }

    function feedbackBlock() {
        var r = state.lastResult;
        if (!r || r.kind !== 'answer') return '';
        if (r.role === 'challenge') {
            return r.challenge === 'success'
                ? '<div class="xo-feedback is-good">挑戰成功！獎勵會帶到下一站。</div>'
                : '<div class="xo-feedback is-bad">挑戰失敗，這一站沒有獎勵，但仍可繼續作答。</div>';
        }
        if (r.correct) {
            var got = r.rewards.filter(function (x) { return x.kind === 'quiz'; });
            return '<div class="xo-feedback is-good">答對了！' + (got.length ? '旅費 +' + got[0].amount + '。' : '') + '</div>';
        }
        if (r.saved) return '<div class="xo-feedback is-good">答錯了，但重來券生效：同一題再答一次，不算失誤。</div>';
        return '<div class="xo-feedback is-bad">答錯了，不扣旅費。換一組選項再試一次。</div>';
    }

    function renderQuiz() {
        var st = state.station;
        var task = Core.currentTask(state);
        var q = task.question;
        var roleName = { challenge: '挑戰題（只有一次機會）', extra: '加考題', main: '這一站的題目', supply: '補給點加碼題', nearby: '附近問答', rescue: '救急問答' }[task.role];
        var reward = task.role === 'rescue' ? '答對發旅費 ' + st.rescueAmount
            : task.rewardId ? (state.rewarded.indexOf(task.rewardId) < 0 ? '第一次答對發旅費 ' + Core.QUIZ_REWARD : '已領過旅費（練習）')
            : task.role === 'main' ? '這一點的題目都領過旅費了（練習）' : '';
        var hintText = task.role === 'challenge' ? '挑戰題不能用提示' : st.hintsBlocked ? '這一站不能使用提示' : '提示（剩 ' + st.hintsLeft + ' 次）';
        var options = q.options.map(function (o, i) {
            var out = q.eliminated.indexOf(o.id) >= 0;
            return '<button type="button" class="xo-opt' + (out ? ' is-out' : '') + '" data-opt="' + escapeHtml(o.id) + '"' + (out ? ' disabled' : '') + '>' +
                '<span class="xo-key">' + (i + 1) + '</span>' + escapeHtml(o.label) + '</button>';
        }).join('');
        var hint = q.hintShown && q.hint ? '<div class="xo-hint">提示：' + escapeHtml(q.hint) + '</div>' : '';
        var where = st.mode === 'arrival' ? '第 ' + (state.stage + 1) + ' 站：' + nodeName(st.nodeId)
            : (st.mode === 'rescue' ? '救急問答：' : '附近問答：') + nodeName(st.nodeId);
        var hintDisabled = task.role === 'challenge' || st.hintsBlocked || st.hintsLeft <= 0 || q.hintShown;
        return '<h2>' + escapeHtml(where) + '</h2>' + feedbackBlock() +
            '<div class="xo-quiz' + (task.role === 'challenge' ? ' is-challenge' : '') + '" data-qtype="' + q.type + '">' +
            '<div class="xo-quiz-head"><span>' + roleName + '・' + escapeHtml(q.typeName) + '</span><span>第 ' + (st.taskIndex + 1) + '／' + st.tasks.length + ' 題</span></div>' +
            '<p class="xo-question">' + escapeHtml(q.prompt) + '</p>' +
            (q.source ? '<p class="xo-muted">文字取自 Listmap 文章《' + escapeHtml(q.source) + '》的地點欄位。</p>' : '') +
            (reward ? '<p class="xo-reward-note">' + escapeHtml(reward) + '</p>' : '') + hint +
            '<div class="xo-options">' + options + '</div></div>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="hint"' + (hintDisabled ? ' disabled' : '') + '>' + hintText + '</button>' +
            (st.mode !== 'arrival' ? '<button type="button" class="xo-btn xo-secondary" data-act="cancel-task">先不答，回地圖</button>' : '') +
            effectChips();
    }

    function rewardLines(r) {
        return (r.rewards || []).map(function (x) {
            if (x.kind === 'quiz') return '<li>題目旅費 <b>+' + x.amount + '</b></li>';
            if (x.kind === 'collect') {
                var n = world.byId[x.item];
                return '<li class="xo-collect-line">' + Art.item(n, true) + '<span>收入收集冊：<b>' + escapeHtml(n.name) + '</b><br>收集獎賞 <b>+' + x.amount + '</b></span></li>';
            }
            if (x.kind === 'collect-again') return '<li>「' + escapeHtml(nodeName(x.item)) + '」收集冊裡已經有了，這次不再發收集獎賞。</li>';
            if (x.kind === 'quest') return '<li>完成委託《' + escapeHtml(Core.storyTitle(world, x.storyId)) + '》 <b>+' + x.amount + '</b></li>';
            if (x.kind === 'unlock') return '<li class="xo-unlock">' + Art.badge('xo-badge-sm') + '<span>達到門檻，解鎖 <b>' + x.km + ' 公里圈</b>！</span></li>';
            if (x.kind === 'rescue') return '<li>救急旅費 <b>+' + x.amount + '</b></li>';
            return '';
        }).join('');
    }

    function renderCleared() {
        var r = state.lastResult || {};
        var last = state.history[state.history.length - 1];
        var challenge = r.challenge === 'success'
            ? '<p>挑戰成功，獲得：' + r.cardRewards.map(function (k) { return escapeHtml(Core.REWARD_NAMES[k]); }).join('；') + '。</p>'
            : r.challenge === 'fail' ? '<p>挑戰失敗，這一站沒有卡片獎勵。</p>' : '';
        var lines = rewardLines(r);
        return '<div class="xo-box">' +
            '<h2>答完「' + escapeHtml(nodeName(state.current)) + '」</h2>' +
            '<p>這一站失誤 ' + last.mistakes + ' 次，用了提示 ' + last.hintsUsed + ' 次。目前旅費 <b>' + state.money + '</b>。</p>' + challenge +
            (lines ? '<ul class="xo-rewards">' + lines + '</ul>' : '<p class="xo-muted">這一點的題目旅費之前已經領過了。</p>') +
            '</div>' + effectChips() +
            (r.rewards.some(function (x) { return x.kind === 'collect' || x.kind === 'collect-again'; }) ? '<button type="button" class="xo-btn xo-secondary" data-act="album">打開收集冊</button>' : '') +
            '<button type="button" class="xo-btn" data-act="close" data-primary="1">' + (r.regionCleared ? '看破關結算' : '回到地圖選下一站') + '</button>';
    }

    function questList() {
        var open = state.quests.filter(function (q) { return q.ring <= state.unlocked; });
        if (!open.length) return '';
        return '<details class="xo-quests"><summary>委託（輔助進度）' + open.filter(function (q) { return q.done; }).length + '／' + open.length + '</summary><ul>' +
            open.map(function (q) {
                var done = q.targets.filter(function (t) { return state.cleared.indexOf(t) >= 0; }).length;
                return '<li' + (q.done ? ' class="is-done"' : '') + '>《' + escapeHtml(Core.storyTitle(world, q.storyId)) + '》' + done + '／' + q.targets.length +
                    '：' + q.targets.map(function (t) { return escapeHtml(shownName(t)) + (state.cleared.indexOf(t) >= 0 ? '✓' : ''); }).join('、') + '</li>';
            }).join('') + '</ul></details>';
    }

    function nearbyBlock(broke) {
        var opts = Core.nearbyOptions(state, world);
        var items = opts.map(function (o) {
            return '<li><button type="button" class="xo-stop' + (o.open ? '' : ' is-done') + '" data-nearby="' + escapeHtml(o.id) + '"' + (o.open ? '' : ' disabled') + '>' +
                (o.here ? '在這裡：' : '附近：') + escapeHtml(shownName(o.id)) +
                '<small>' + (o.open ? '還有 ' + o.open + ' 題可賺旅費（每題 ' + Core.QUIZ_REWARD + '）' : '題目旅費都領過了') + '</small></button></li>';
        }).join('');
        var rescue = Core.rescueStatus(state, world);
        var rescueHtml = rescue.available
            ? '<div class="xo-rescue"><p>附近的第一次報酬都領完了。救急問答：答對發給此刻最便宜行程的旅費 <b>' + rescue.amount + '</b>（每停留一站只能用一次）。</p>' +
              '<button type="button" class="xo-btn" data-act="rescue"' + (broke ? ' data-primary="1"' : '') + '>救急問答</button></div>'
            : (broke && rescue.reason === 'used-here' ? '<p class="xo-muted">這一站已用過救急問答；先移動到另一個點才能再用。</p>' : '');
        return '<section class="xo-tasks' + (broke ? ' is-broke' : '') + '" id="xo-tasks">' +
            '<h3>' + (broke ? '在這裡做任務' : '附近問答（不用先付旅費）') + '</h3>' +
            (broke ? '<p>旅費 ' + state.money + ' 不夠去任何還沒完成的地點（最便宜要 ' + Core.cheapestOpenFare(state, world) + '）。在所在的點或附近已顯示的點答題賺旅費，不用等，這一局不會結束。</p>' : '') +
            '<ul class="xo-stops">' + items + '</ul>' + rescueHtml + '</section>';
    }

    function renderMap() {
        var hidden = Core.namesHidden(state);
        if (selected && Core.visibleIds(state, world).indexOf(selected) >= 0) {
            var f = Core.fareTo(state, world, selected);
            var enough = f.total <= state.money;
            var n = world.byId[selected];
            var kindText = Core.isItem(n) ? (itemCollected(n) ? '實物（收集冊已有）' : '實物（未收集）')
                : { visited: '已到過', quest: '委託進行中', event: state.events[n.id] === 'toll' ? '事件：加價路段' : '事件：補給點', unexplored: '未探索' }[pinKind(n)];
            return '<h2>前往「' + escapeHtml(shownName(selected)) + '」？</h2>' +
                '<div class="xo-ticket">' + Art.ticket(nodeName(state.current), shownName(selected), f.total) +
                '<div class="xo-ticket-text"><span class="xo-chip">' + escapeHtml(kindText) + '</span>' +
                '<p>直線 ' + km(f.km) + ' 公里<br>旅費 ' + Core.FARE_BASE + '＋' + Core.FARE_PER_KM + '×' + km(f.km) + '＝' + f.base +
                (f.toll ? '<br>加價路段 +' + f.toll : '') + '</p></div></div>' +
                '<p class="xo-fare-line">共 <b>' + f.total + '</b>｜目前 ' + state.money + '｜' +
                (enough ? '出發後剩 <b>' + (state.money - f.total) + '</b>' : '<span class="xo-bad">還差 ' + (f.total - state.money) + '</span>') + '</p>' +
                (!hidden && !Core.isItem(n) && n.storyTitle ? '<p class="xo-muted">出自文章《' + escapeHtml(n.storyTitle) + '》</p>' : '') +
                '<div class="xo-row"><button type="button" class="xo-btn xo-secondary" data-act="unselect">取消</button>' +
                '<button type="button" class="xo-btn" data-act="depart" data-primary="1"' + (enough ? '' : ' disabled') + '>付 ' + f.total + ' 出發</button></div>' +
                (enough ? '' : nearbyBlock(Core.isBroke(state, world)));
        }
        var broke = Core.isBroke(state, world);
        var dests = Core.destinations(state, world).filter(function (d) { return !d.cleared; }).slice(0, 8);
        var list = dests.map(function (d) {
            var n = world.byId[d.id];
            var tag = Core.isItem(n) ? (itemCollected(n) ? '實物・已收集' : '實物・未收集') : { quest: '委託', event: '事件', unexplored: '未探索', visited: '已到過' }[pinKind(n)];
            return '<li><button type="button" class="xo-stop' + (d.affordable ? '' : ' is-poor') + '" data-node="' + escapeHtml(d.id) + '">' +
                escapeHtml(shownName(d.id)) + '<small>' + tag + '・' + km(d.km) + ' 公里・旅費 ' + d.fare + (d.toll ? '（加價）' : '') + '</small></button></li>';
        }).join('');
        return '<h2>' + (broke ? '旅費不夠了' : '選下一個目的地') + '</h2>' +
            (state.lastResult && state.lastResult.kind === 'nearby' ? '<div class="xo-feedback is-good">附近問答答對了！' + (state.lastResult.rewards.length ? '旅費 +' + state.lastResult.rewards[0].amount + '。' : '') + '</div>' : '') +
            (state.lastResult && state.lastResult.kind === 'rescue' ? '<div class="xo-feedback is-good">救急問答答對了！旅費 +' + state.lastResult.rewards[0].amount + '。</div>' : '') +
            (broke ? nearbyBlock(true) : '<p class="xo-muted">點地圖上的點或下面的地點，先看旅費再決定。' + (hidden ? '「路牌被遮住」生效中，地名暫時看不到。' : '') + '</p>' +
                '<ul class="xo-stops">' + list + '</ul>') +
            effectChips() + questList() +
            (broke ? '' : nearbyBlock(false)) +
            '<div class="xo-row"><button type="button" class="xo-btn xo-secondary" data-act="album">收集冊</button>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="summary">區域完成度</button></div>';
    }

    function renderTraveling() {
        var t = state.travel;
        return '<h2>移動中…</h2><p>正在前往「' + escapeHtml(nodeName(t.to)) + '」，直線 ' + km(t.km) + ' 公里，已付旅費 ' + t.fare + '。</p>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="skip-walk" data-primary="1">直接抵達</button>';
    }

    function completionBlock() {
        var sum = Core.summary(state, world);
        var rings = sum.rings.map(function (p) {
            var open = state.unlocked >= p.ring;
            return '<tr><th>' + p.km + ' 公里圈' + (open ? '' : '（未解鎖）') + '</th><td>' + p.places + '／' + p.placesTotal + '</td><td>' +
                (p.itemsTotal ? p.itemsFound + '／' + p.itemsTotal : '—') + '</td><td>' + (open ? p.questsDone + '／' + p.questsTotal : '—') + '</td></tr>';
        }).join('');
        var need = unlockNeedText();
        return '<table class="xo-table"><thead><tr><th></th><th>地點</th><th>實物</th><th>委託</th></tr></thead><tbody>' + rings + '</tbody></table>' +
            (need ? '<p class="xo-muted xo-need">' + escapeHtml(need) + '。</p>' : '');
    }

    function renderFinished() {
        var sum = Core.summary(state, world);
        return '<div class="xo-box" id="xo-result">' +
            '<div class="xo-result-head">' + Art.badge('xo-badge') + '<div><h2>' + escapeHtml(world.regionName) + '破關！</h2>' +
            '<p>兩圈都達到門檻' + (sum.itemsTotal ? '，本區 ' + sum.itemsTotal + ' 筆實物全部找到' : '') + '。</p></div></div>' +
            completionBlock() +
            '<div class="xo-result">' +
            '<div><b>' + sum.money + '</b>剩餘旅費</div><div><b>' + sum.stats.trips + '</b>出發次數</div>' +
            '<div><b>' + Math.round(sum.stats.km) + '</b>直線公里</div><div><b>' + sum.stats.correct + '</b>答對題數</div>' +
            '<div><b>' + sum.stats.earned + '</b>賺到旅費</div><div><b>' + sum.stats.rescues + '</b>救急問答</div>' +
            '</div></div>' +
            '<button type="button" class="xo-btn" data-act="restart" data-primary="1">再開一局</button>' +
            '<div class="xo-row"><button type="button" class="xo-btn xo-secondary" data-act="explore">回地圖繼續逛</button>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="album">收集冊</button></div>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="picker">換區域</button>';
    }

    function render() {
        renderStatus();
        var html;
        if (!state) html = renderPicker();
        else if (state.phase === 'card') html = renderCard();
        else if (state.phase === 'quiz') html = renderQuiz();
        else if (state.phase === 'cleared') html = renderCleared();
        else if (state.phase === 'map') html = renderMap();
        else if (state.phase === 'traveling') html = renderTraveling();
        else html = renderFinished();
        var phase = state ? state.phase : 'choose';
        el.panel.innerHTML = html;
        // 換到另一個階段（抽卡、答題、地圖…）時，面板捲回最上面。
        if (el.panel.getAttribute('data-phase') !== phase) { var sheet = document.getElementById('xo-sheet'); if (sheet) sheet.scrollTop = 0; }
        el.panel.setAttribute('data-phase', phase);
        document.documentElement.setAttribute('data-region', state ? state.region : '');
        if (mapView && state) {
            mapView.refresh();
            requestAnimationFrame(function () { mapView.resize(); });
        }
        if (modal.open === 'xo-album') fillAlbum();
    }

    /* ================= 疊層 ================= */
    var modal = { open: null, returnFocus: null };
    var MODALS = ['xo-zoom', 'xo-album', 'xo-item', 'xo-rules'];
    function modalEl(id) { return document.getElementById(id); }
    function openModal(id) {
        if (modal.open && modal.open !== id) {
            // 收集冊上再開實物大圖：疊在上面，關掉大圖回到收集冊。
            if (!(modal.open === 'xo-album' && id === 'xo-item')) closeModal();
        }
        var m = modalEl(id);
        if (!modal.open) modal.returnFocus = document.activeElement;
        modal.under = modal.open === 'xo-album' && id === 'xo-item' ? 'xo-album' : null;
        modal.open = id;
        m.hidden = false;
        document.documentElement.classList.add('xo-has-modal');
        var close = m.querySelector('.xo-close');
        if (close) close.focus({ preventScroll: true });
    }
    function closeModal() {
        if (!modal.open) return;
        var id = modal.open;
        modalEl(id).hidden = true;
        if (modal.under) {
            modal.open = modal.under;
            modal.under = null;
            var c = modalEl(modal.open).querySelector('.xo-close');
            if (c) c.focus({ preventScroll: true });
            return;
        }
        modal.open = null;
        document.documentElement.classList.remove('xo-has-modal');
        var back = modal.returnFocus;
        modal.returnFocus = null;
        if (back && document.contains(back) && back.focus) back.focus({ preventScroll: true });
    }
    function trapFocus(ev) {
        var m = modalEl(modal.open);
        var items = Array.prototype.slice.call(m.querySelectorAll('button, a[href], [tabindex="0"]')).filter(function (x) { return !x.disabled; });
        if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        var inside = m.contains(document.activeElement);
        if (ev.shiftKey && (document.activeElement === first || !inside)) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && (document.activeElement === last || !inside)) { ev.preventDefault(); first.focus(); }
    }
    MODALS.forEach(function (id) {
        var m = modalEl(id);
        m.addEventListener('click', function (ev) {
            if (ev.target === m || (ev.target.closest && ev.target.closest('[data-close]'))) { closeModal(); return; }
            var btn = ev.target.closest ? ev.target.closest('button') : null;
            if (!btn) return;
            if (btn.hasAttribute('data-album-region')) { albumView.region = btn.getAttribute('data-album-region'); albumView.page = 0; fillAlbum(); }
            else if (btn.hasAttribute('data-album-tab')) { albumView.tab = btn.getAttribute('data-album-tab'); albumView.page = 0; fillAlbum(); }
            else if (btn.hasAttribute('data-album-page')) {
                albumView.page += btn.getAttribute('data-album-page') === 'next' ? 1 : -1;
                fillAlbum();
                var pager = modalEl('xo-album-body').querySelector('[data-album-page="' + btn.getAttribute('data-album-page') + '"]:not([disabled])') ||
                    modalEl('xo-album-body').querySelector('[data-album-page]:not([disabled])');
                if (pager) pager.focus({ preventScroll: true });
            }
            else if (btn.hasAttribute('data-item')) openItem(btn.getAttribute('data-item'));
        });
    });

    function fillZoom() {
        if (!state || !state.station || !state.station.cardId) return false;
        var card = Core.cardById(state.station.cardId);
        modalEl('xo-zoom-title').textContent = (card.type === 'challenge' ? '挑戰卡' : '懲罰卡') + '「' + card.title + '」';
        var extra = card.type === 'challenge'
            ? '成功獎勵：' + card.rewards.map(function (r) { return Core.REWARD_NAMES[r]; }).join('；') + '。'
            : '抽到即套用，到指定的站後自動消除。';
        modalEl('xo-zoom-body').innerHTML = '<div class="xo-zoom-card">' + Art.cardFace(card, true) + '</div>' +
            '<p class="xo-zoom-rule">' + escapeHtml(card.rule) + '<br>' + escapeHtml(extra) + '</p>';
        return true;
    }
    function openZoom() { if (!fillZoom()) return false; openModal('xo-zoom'); return true; }

    /* ---- 聲明（照已上線頁面的原句，規格第 7.5 節） ---- */
    var NOTE_STAMP = ['不是官方遊戲，與日本旅客鐵道各公司、國營臺灣鐵路股份有限公司、臺灣其他鐵路與大眾捷運營運業者及各地方政府無關，也未經其授權或背書。戳章為 Listmap 原創圖稿，不是車站官方紀念章。'];
    var NOTE_MANHOLE_SHORT = '人工智慧生成的原創圖樣，不是真實人孔蓋';
    var manholeDisclaimer = '';
    var NOTE_MANHOLE_COORD = '鄉鎮中心座標出自維基資料（Wikidata）。';
    function disclaimers(kinds) {
        var out = '';
        if (kinds.stamp) out += '<p class="xo-note" data-note="stamp">' + NOTE_STAMP.map(escapeHtml).join('<br>') + '</p>';
        if (kinds.manhole) {
            out += '<p class="xo-note" data-note="manhole">' + escapeHtml(NOTE_MANHOLE_SHORT) +
                (manholeDisclaimer ? '<br>' + escapeHtml(manholeDisclaimer) : '') + '<br>' + escapeHtml(NOTE_MANHOLE_COORD) + '</p>';
        }
        return out;
    }
    function pageLinks() {
        return '<p class="xo-links">看完整圖鑑（新分頁）：<a href="../../station-stamps.html" target="_blank" rel="noopener">車站戳章集</a>、' +
            '<a href="../../manhole.html" target="_blank" rel="noopener">人孔蓋收集</a>、' +
            '<a href="../jr-station-stamps.html" target="_blank" rel="noopener">背包客車站旅程</a></p>';
    }

    // 實物頁一頁九格，超過九件由「上一頁／下一頁」翻頁（台北空冊美術只有九格）。
    function pagerHtml(pg) {
        if (pg.pages <= 1) return '';
        return '<div class="xo-pager" data-page="' + (pg.page + 1) + '" data-pages="' + pg.pages + '">' +
            '<button type="button" class="xo-btn xo-secondary" data-album-page="prev"' + (pg.page <= 0 ? ' disabled' : '') + '>上一頁</button>' +
            '<span class="xo-pager-text">第 ' + (pg.page + 1) + '／' + pg.pages + ' 頁</span>' +
            '<button type="button" class="xo-btn xo-secondary" data-album-page="next"' + (pg.page >= pg.pages - 1 ? ' disabled' : '') + '>下一頁</button></div>';
    }
    function albumCell(n, cls) {
        var got = Core.albumHas(album, n.id);
        var label = escapeHtml(n.name) + '<small>' + (got ? '已收集・點開看大圖' : '未收集・' + n.km.toFixed(1) + ' 公里') + '</small>';
        return got
            ? '<button type="button" class="' + cls + ' is-got" data-item="' + escapeHtml(n.id) + '" aria-label="' + escapeHtml(n.name) + '（已收集，點開看大圖）">' + Art.item(n, true, true) + '<span class="xo-cell-label">' + label + '</span></button>'
            : '<div class="' + cls + ' is-empty" data-empty="' + escapeHtml(n.id) + '">' + Art.item(n, false, true) + '<span class="xo-cell-label">' + label + '</span></div>';
    }
    function albumItems(regionId) {
        var w = worlds[regionId];
        if (!w) return '';
        var items = w.nodes.filter(Core.isItem);
        var pg = Core.albumPage(items, albumView.page);
        albumView.page = pg.page;
        var got = items.filter(function (n) { return Core.albumHas(album, n.id); }).length;
        var kinds = {};
        items.forEach(function (n) { kinds[n.kind] = true; });
        var after = items.length
            ? '<div class="xo-legend"><span>' + Art.legend(items[0].kind, false) + '未收集（空框，不先秀圖）</span><span>' + Art.legend(items[0].kind, true) + '已收集（實心框）</span></div>' +
              '<p class="xo-muted">地圖上的實物用方框（戳章）與圓框（人孔蓋）標示，和文章地點的釘子圖示分開；走到那裡答對題目就收進來。</p>' +
              disclaimers(kinds) + pageLinks()
            : '';
        if (regionId === 'taipei') {
            // 台北空冊：說明區 (46, 61) 268×75，九格開口各 80×80（座標見美術說明），格位由樣式表依比例擺放。
            var slots = '';
            for (var i = 0; i < Core.ALBUM_PAGE_SIZE; i++) {
                var n = pg.items[i];
                slots += n ? albumCell(n, 'xo-slot xo-slot-' + (i + 1)) : '<div class="xo-slot xo-slot-' + (i + 1) + ' is-blank" aria-hidden="true"></div>';
            }
            var head = items.length
                ? '<b>' + escapeHtml(w.regionName) + '收藏</b><span>實物 ' + got + '／' + items.length + (pg.pages > 1 ? '・第 ' + (pg.page + 1) + '／' + pg.pages + ' 頁' : '') + '</span>'
                : '<b>' + escapeHtml(w.regionName) + '收藏</b><span>目前沒有可收集的實物</span>';
            return '<div class="xo-tpe" data-count="' + items.length + '">' +
                '<div class="xo-tpe-art' + (Art.has('album-taipei-empty') ? '' : ' is-drawn') + '">' + Art.taipeiEmpty() +
                '<div class="xo-tpe-text">' + head + '</div>' + slots + '</div>' + pagerHtml(pg) +
                (items.length ? after : '<div class="xo-empty-note" id="xo-empty-note"><p><b>這一頁是空的，不是讀取失敗。</b></p>' +
                '<p>' + escapeHtml(w.regionName) + ' 30 公里與 80 公里圈內，Listmap 目前還沒有上線的車站戳章或人孔蓋，所以' + escapeHtml(w.regionName) +
                '收集冊的實物頁先空著；遊戲也不會自己編造當地的戳章或人孔蓋。等 Listmap 上線' + escapeHtml(w.regionName) + '的實物，這裡就會出現空框，走到那裡答對題目就能收進來。</p>' +
                '<p>' + escapeHtml(w.regionName) + '的地點、委託與抽到的事件卡，記在「輔助」分頁。</p></div>') + '</div>';
        }
        if (!items.length) {
            return '<div class="xo-empty-note" id="xo-empty-note"><p><b>這一頁是空的，不是讀取失敗。</b></p><p>' + escapeHtml(w.regionName) +
                '圈內目前沒有 Listmap 已上線的車站戳章或人孔蓋。</p></div>';
        }
        return '<p class="xo-album-count">' + escapeHtml(w.regionName) + '實物 ' + got + '／' + items.length + '（車站戳章與人孔蓋）</p>' +
            '<div class="xo-cells">' + pg.items.map(function (n) { return albumCell(n, 'xo-cell'); }).join('') + '</div>' +
            pagerHtml(pg) + after;
    }

    function albumAux(regionId) {
        var w = worlds[regionId];
        var places = album.aux.places.filter(function (id) { return w.byId[id]; });
        var quests = album.aux.quests.filter(function (sid) { return w.nodes.some(function (n) { return n.storyId === sid; }); });
        var clears = album.aux.clears.filter(function (c) { return c.region === regionId; });
        var cards = Core.CARDS.map(function (c) {
            return '<li' + (album.aux.cards.indexOf(c.id) >= 0 ? ' class="is-got"' : '') + '>' + escapeHtml(c.title) + '</li>';
        }).join('');
        var current = state && state.region === regionId ? '<h4>本局區域完成度</h4>' + completionBlock() : '<p class="xo-muted">目前不是在' + escapeHtml(w.regionName) + '的對局，區域完成度在那一區開局後顯示。</p>';
        return '<div class="xo-aux">' +
            '<p class="xo-muted">輔助進度跨局累計，只是記錄，不是收集的主體。</p>' +
            current +
            '<h4>到過並答對的地點</h4><p>' + places.length + '／' + w.nodes.filter(function (n) { return n.kind === 'place'; }).length + ' 個</p>' +
            '<h4>完成的委託</h4>' + (quests.length ? '<ul>' + quests.map(function (sid) { return '<li>《' + escapeHtml(Core.storyTitle(w, sid)) + '》</li>'; }).join('') + '</ul>' : '<p>還沒有。</p>') +
            '<h4>抽過的事件卡 ' + album.aux.cards.length + '／' + Core.CARDS.length + '</h4><ul class="xo-cardlist">' + cards + '</ul>' +
            '<h4>破關紀錄</h4>' + (clears.length ? '<div class="xo-clears">' + Art.badge('xo-badge-sm') + '<span>' + escapeHtml(w.regionName) + '破關 ' + clears.length + ' 次</span></div>' : '<p>還沒有。</p>') +
            '</div>';
    }

    function fillAlbum() {
        var regionTabs = Object.keys(worlds).map(function (rid) {
            return Art.tab('tab-' + rid, worlds[rid].regionName, albumView.region === rid, 'data-album-region="' + rid + '"');
        }).join('');
        var secTabs = Art.tab(albumView.tab === 'items' ? 'tab-active' : 'tab-inactive', '實物', albumView.tab === 'items', 'data-album-tab="items"') +
            Art.tab(albumView.tab === 'aux' ? 'tab-active' : 'tab-inactive', '輔助', albumView.tab === 'aux', 'data-album-tab="aux"');
        var body = albumView.tab === 'items' ? albumItems(albumView.region) : albumAux(albumView.region);
        modalEl('xo-album-body').innerHTML = '<h2 id="xo-album-heading">收集冊</h2>' +
            '<div class="xo-tabs" role="group" aria-label="區域">' + regionTabs + '</div>' +
            '<div class="xo-page' + (Art.has('album-page') ? '' : ' is-drawn') + '" data-album="' + albumView.region + '-' + albumView.tab + '">' +
            '<div class="xo-tabs is-sub" role="group" aria-label="分頁">' + secTabs + '</div>' + body + '</div>';
    }
    function openAlbum(regionId, tab) {
        albumView.region = regionId || (state ? state.region : 'tokyo');
        albumView.tab = tab || 'items';
        albumView.page = 0;
        fillAlbum();
        modalEl('xo-album-body').scrollTop = 0;
        openModal('xo-album');
        return true;
    }

    function fillItem(id) {
        var n = null;
        Object.keys(worlds).forEach(function (rid) { if (worlds[rid].byId[id]) n = worlds[rid].byId[id]; });
        if (!n || !Core.albumHas(album, id)) return false;
        var kinds = {}; kinds[n.kind] = true;
        modalEl('xo-item-body').innerHTML = '<h2 id="xo-item-title">' + escapeHtml(n.name) + '</h2>' +
            '<div class="xo-big' + (n.kind === 'manhole' ? ' is-round' : '') + '">' + Art.photo(n, true, 'xo-big-img') + '</div>' +
            (n.alt ? '<p class="xo-muted">' + escapeHtml(n.alt) + '</p>' : '') +
            disclaimers(kinds) +
            '<p class="xo-links"><a href="../../' + (n.kind === 'stamp' ? 'station-stamps.html' : 'manhole.html') + '" target="_blank" rel="noopener">在' +
            (n.kind === 'stamp' ? '車站戳章集' : '人孔蓋收集') + '看這一枚（新分頁）</a></p>';
        itemOpen = id;
        return true;
    }
    var itemOpen = null;
    function openItem(id) { if (!fillItem(id)) return false; openModal('xo-item'); return true; }

    function rulesHtml() {
        var names = Core.QUIZ_TYPE_NAMES;
        var challenges = Core.CARDS.filter(function (c) { return c.type === 'challenge'; });
        var penalties = Core.CARDS.filter(function (c) { return c.type === 'penalty'; });
        function items(list) {
            return list.map(function (c) {
                var reward = c.type === 'challenge' ? '<br><span class="xo-rules-reward">成功獎勵：' + c.rewards.map(function (r) { return escapeHtml(Core.REWARD_NAMES[r]); }).join('；') + '</span>' : '';
                return '<li><b>' + escapeHtml(c.title) + '</b>：' + escapeHtml(c.rule) + reward + '</li>';
            }).join('');
        }
        return Art.title() +
            '<h2 id="xo-rules-heading">規則說明</h2>' +
            '<p>開放世界版沒有固定路線，也不再「過關發下一站交通卡」：在 Listmap 文章的真實地點之間，自己選目的地、付旅費出發，到站抽卡、答題賺旅費，沿途收集車站戳章與人孔蓋。沒有時間限制。</p>' +
            '<h3>區域與圈</h3><ul>' +
            '<li>東京、台北兩區。開局只開放中心點 ' + Core.RINGS_KM[0] + ' 公里圈；達到門檻解鎖 ' + Core.RINGS_KM[1] + ' 公里圈。中心點與半徑為暫定值（待確認）。</li>' +
            '<li>地點池每次由 Listmap 公開文章的地點即時算出；選手出生地這類行政區代表點不放進來。</li>' +
            '<li>迷霧：只看得到到過的點、目前位置 ' + Core.FOG_KM + ' 公里內的點、最近的 ' + Core.MIN_SHOW + ' 個未完成地點、委託目標，以及附近的實物。</li></ul>' +
            '<h3>旅費</h3><ul>' +
            '<li>起始旅費 ' + Core.START_MONEY + '。旅費＝' + Core.FARE_BASE + '＋' + Core.FARE_PER_KM + '×直線公里，四捨五入；點目的地先看旅費，夠才出發，出發就扣。</li>' +
            '<li>本局第一次答對某一題：+' + Core.QUIZ_REWARD + '。答錯不扣，可以再試，但只有第一次答對給獎。</li>' +
            '<li>第一次把收集冊裡還沒有的實物收進來：+' + Core.COLLECT_REWARD + '（收集冊已有的不再發，換一局也一樣）。</li>' +
            '<li>本局第一次完成一篇委託：+' + Core.QUEST_REWARD + '。</li>' +
            '<li>旅費不夠去任何還沒完成的地點時，在所在的點或附近已顯示的點做「附近問答」賺旅費，不用等。附近的第一次報酬都領完還是走不了，就用「救急問答」：答對只發給此刻最便宜行程的旅費，每停留一站只能用一次。這一局不會因為旅費不夠而結束。</li></ul>' +
            '<h3>委託、事件與解鎖</h3><ul>' +
            '<li>委託（輔助）：每圈由種子挑最多 ' + Core.QUESTS_PER_RING + ' 篇文章，每篇指定最多 ' + Core.QUEST_TARGETS + ' 個點，全部到過並答對就完成。</li>' +
            '<li>地圖事件：「加價路段」到這一點的旅費多 ' + Core.TOLL_FEE + '；「補給點」到達時多一題報酬題。</li>' +
            '<li>解鎖第二圈：第一圈的委託完成一半以上（無條件進位），而且本圈若有實物，也要找到一半以上（無條件進位），但實物最多只要 ' + Core.UNLOCK_ITEM_CAP + ' 筆。還差幾件會寫在上方狀態列。</li>' +
            '<li>破關：第二圈的委託也完成一半以上，而且本區所有實物都在本局找到（不套用 ' + Core.UNLOCK_ITEM_CAP + ' 筆的上限；台北目前沒有實物，這一項自動成立）。</li></ul>' +
            '<h3>題型（只從文章文字與座標出題，不出是非題）</h3><ul>' +
            '<li><b>' + names.guess + '</b>：給一段清掉資料來源備註的文章文字，從圈內附近的點選出是哪一個。文字裡直接寫出地名的點不出這一題。</li>' +
            '<li><b>' + names['north-south'] + '</b>：依座標判斷在另一點的北邊或南邊。</li>' +
            '<li><b>' + names.nearest + '</b>：選出直線距離最近的點。</li></ul>' +
            '<h3>牌庫</h3><p>挑戰卡 ' + challenges.length + ' 張、懲罰卡 ' + penalties.length + ' 張，共 ' + Core.CARDS.length + ' 張；每到一站抽 1 張，抽完重洗。</p>' +
            '<h4>挑戰卡</h4><ul class="xo-rules-cards">' + items(challenges) + '</ul>' +
            '<h4>懲罰卡</h4><ul class="xo-rules-cards">' + items(penalties) + '</ul>' +
            '<h3>收集冊</h3><p>以實物為主（車站戳章、人孔蓋），跨局保留；地點、委託、事件卡與區域完成度放在「輔助」分頁。只存在這台裝置的瀏覽器裡，不連後端、不要帳號，也不讀其他遊戲的存檔。</p>' +
            '<h3>操作</h3><p>觸控：點按鈕。鍵盤：數字鍵選答案、H 提示、Enter 或空白鍵按主要按鈕、M 總覽、Esc 關閉疊層。</p>' +
            '<button type="button" class="xo-btn xo-secondary" data-act="picker">換區域或重新開局</button>' +
            '<p class="xo-muted">卡片與規則文字皆為本專案自寫；卡面、行走圖與標題沿用行旅闖關第 1 版美術。</p>';
    }
    function fillRules() { modalEl('xo-rules-body').innerHTML = rulesHtml(); }
    function openRules() { fillRules(); modalEl('xo-rules-body').scrollTop = 0; openModal('xo-rules'); return true; }
    modalEl('xo-rules').addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-act="picker"]') : null;
        if (b) { closeModal(); showPicker(); }
    });

    Art.onBroken(function () {
        render();
        if (mapView && state) { mapView.redrawPlayer(); if (!walk) placePlayerAtCurrent(); }
        if (modal.open === 'xo-zoom' || modal.under === 'xo-zoom') fillZoom();
        if (modal.open === 'xo-album' || modal.under === 'xo-album') fillAlbum();
        if (modal.open === 'xo-item' && itemOpen) fillItem(itemOpen);
        if (modal.open === 'xo-rules') fillRules();
    });

    /* ================= 輸入 ================= */
    el.panel.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button');
        if (!btn || btn.disabled) return;
        var act = btn.getAttribute('data-act');
        if (btn.hasAttribute('data-region')) return startRegion(btn.getAttribute('data-region'));
        if (act === 'resume') return resumeSaved();
        if (!state) return;
        if (btn.hasAttribute('data-opt')) return chooseOption(btn.getAttribute('data-opt'));
        if (btn.hasAttribute('data-node')) return pickNode(btn.getAttribute('data-node'));
        if (btn.hasAttribute('data-nearby')) { selected = null; return setState(Core.startNearby(state, world, btn.getAttribute('data-nearby'))); }
        if (act === 'zoom-card') openZoom();
        else if (act === 'begin') setState(Core.beginQuiz(state));
        else if (act === 'hint') doHint();
        else if (act === 'close') { setState(Core.closeCleared(state)); if (state.phase === 'map') mapView.overview(); }
        else if (act === 'depart') doDepart();
        else if (act === 'unselect') { selected = null; render(); }
        else if (act === 'skip-walk') { if (walk) finishWalk(); }
        else if (act === 'rescue') { selected = null; setState(Core.startRescue(state, world)); }
        else if (act === 'cancel-task') setState(Core.cancelTask(state));
        else if (act === 'album') openAlbum();
        else if (act === 'summary') openAlbum(state.region, 'aux');
        else if (act === 'restart') doRestart(state.region, null);
        else if (act === 'explore') { setState(Core.keepExploring(state)); mapView.overview(); }
        else if (act === 'picker') showPicker();
    });
    function doHint() {
        var task = Core.currentTask(state);
        if (!task) return;
        if (task.role === 'challenge') { toast('挑戰題不能使用提示。'); return; }
        if (state.station.hintsBlocked) { toast('懲罰生效中：這一站不能使用提示。'); return; }
        if (task.question.hintShown) { toast('這一題已經看過提示。'); return; }
        if (state.station.hintsLeft <= 0) { toast('這一站的提示已用完。'); return; }
        setState(Core.useHint(state));
    }
    function chooseOption(id) {
        var task = Core.currentTask(state);
        if (!task || task.question.eliminated.indexOf(id) >= 0) return;
        doAnswer(id);
    }
    document.addEventListener('keydown', function (ev) {
        if (modal.open) {
            if (ev.key === 'Escape') { ev.preventDefault(); closeModal(); }
            else if (ev.key === 'Tab') trapFocus(ev);
            return;
        }
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        var tag = ev.target && ev.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        var k = ev.key;
        if (state && /^[1-9]$/.test(k) && state.phase === 'quiz') {
            var task = Core.currentTask(state);
            var o = task && task.question.options[Number(k) - 1];
            if (o) { ev.preventDefault(); chooseOption(o.id); }
        } else if (state && (k === 'h' || k === 'H') && state.phase === 'quiz') {
            doHint();
        } else if (state && (k === 'm' || k === 'M')) {
            mapView.overview();
        } else if (k === 'Enter' || k === ' ') {
            if (ev.target && (ev.target.tagName === 'BUTTON' || ev.target.tagName === 'A' || ev.target.tagName === 'SUMMARY') && ev.target.getAttribute('data-primary') !== '1') return;
            var primary = el.panel.querySelector('[data-primary="1"]');
            if (primary && !primary.disabled) { ev.preventDefault(); primary.click(); }
        }
    });
    document.getElementById('xo-btn-album').addEventListener('click', function () { openAlbum(); });
    document.getElementById('xo-btn-rules').addEventListener('click', openRules);
    document.getElementById('xo-btn-overview').addEventListener('click', function () { if (state) mapView.overview(); else mapView.showRegions(); });
    document.getElementById('xo-btn-follow').addEventListener('click', function () {
        if (!state) return;
        var n = world.byId[state.current];
        mapView.focus(n.lat, n.lng);
    });

    /* ================= 測試用除錯物件（只供自動測試與截圖） ================= */
    function exposeDebug() {
        function snapshot() { return state ? JSON.parse(JSON.stringify(state)) : null; }
        var api = {
            getState: snapshot,
            getAlbum: function () { return JSON.parse(JSON.stringify(album)); },
            getWorld: function () {
                return world ? { region: world.region, center: world.center, rings: world.rings,
                    nodes: world.nodes.map(function (n) { return { id: n.id, kind: n.kind, name: n.name, ring: n.ring, km: n.km, storyId: n.storyId || null, guessable: n.guessable }; }) } : null;
            },
            stats: function (regionId, ring) { return Core.poolStats(worlds[regionId], ring); },
            visible: function () { return state ? Core.visibleIds(state, world) : []; },
            destinations: function () { return state ? Core.destinations(state, world) : []; },
            mapKind: function () { return mapView ? mapView.kind : null; },
            markerRects: function () { return mapView ? mapView.markerRects() : []; },
            select: function (id) { pickNode(String(id)); return selected; },
            // 立刻抵達（force 為真時略過迷霧與旅費檢查，只供測試）。
            travelTo: function (id, opts) {
                id = String(id);
                if (state.phase === 'cleared') state = Core.closeCleared(state);
                if (state.phase === 'finished') state = Core.keepExploring(state);
                if (opts && opts.force && state.phase === 'map') {
                    stopWalk();
                    var forced = JSON.parse(JSON.stringify(state));
                    forced.travel = { from: forced.current, to: id, fare: 0, km: 0 };
                    forced.phase = 'traveling';
                    selected = null;
                    setState(Core.arrive(forced, world));
                    placePlayerAtCurrent();
                    return { ok: true };
                }
                var check = Core.canDepart(state, world, id);
                if (!check.ok) { render(); return { ok: false, reason: check.reason }; }
                stopWalk();
                selected = null;
                state = Core.depart(state, world, id);
                setState(Core.arrive(state, world));
                placePlayerAtCurrent();
                return { ok: true, fare: check.fare.total };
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
                if (state.phase === 'card') setState(Core.beginQuiz(state));
                else if (state.phase === 'cleared') setState(Core.closeCleared(state));
                else return false;
                return true;
            },
            startNearby: function (id) { setState(Core.startNearby(state, world, String(id))); return state.phase; },
            startRescue: function () { setState(Core.startRescue(state, world)); return state.phase; },
            openCard: function () { return openZoom(); },
            openAlbum: function (regionId, tab) { return openAlbum(regionId, tab); },
            openItem: function (id) { return openItem(String(id)); },
            albumPage: function () { return albumView.page; },
            openRules: function () { return openRules(); },
            closeOverlay: function () { closeModal(); return true; },
            overlay: function () { return modal.open; },
            brokenArt: function () { return Art.brokenKeys(); },
            overview: function () { if (state) mapView.overview(); return true; },
            showRing: function (ring) { if (state) mapView.showRing(ring); return true; },
            newGame: function (regionId, seed) { closeModal(); doRestart(regionId, seed); return state.seed; },
            picker: function () { closeModal(); showPicker(); return true; },
            // 只有網址帶 debug=1 時才可直接改旅費（截圖「旅費不夠」畫面用）。
            setMoney: function (n) {
                if (!DEBUG || !state) return false;
                var s = JSON.parse(JSON.stringify(state));
                s.money = Math.max(0, Math.floor(Number(n) || 0));
                selected = null;
                setState(s);
                return true;
            }
        };
        Object.defineProperty(window, '__xingluOpen', { value: Object.freeze(api), writable: false, configurable: false });
    }

    /* ================= 啟動 ================= */
    function param(name) {
        var m = new RegExp('[?&]' + name + '=([^&]*)').exec(window.location.search);
        return m ? decodeURIComponent(m[1]) : null;
    }
    function fetchJson(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        });
    }
    function resumeSaved() {
        var rid = Core.peekGameRegion(storage());
        if (!rid || !worlds[rid]) { showPicker(); return; }
        var loaded = Core.loadGame(storage(), worlds[rid]);
        if (!loaded.state) { pendingRecovered = loaded.corrupt; showPicker('上次的存檔讀不到（格式不符），已保留一份備份在新的對局存檔裡；請重新選區域開局。'); return; }
        world = worlds[rid];
        state = loaded.state;
        mapView.reset();
        placePlayerAtCurrent();
        render();
        if (state.dropped && state.dropped.length) toast('資料有變動，存檔裡 ' + state.dropped.length + ' 個地點已不存在，已略過。', 3500);
        if (state.phase === 'traveling') startWalk();
        else mapView.overview();
    }

    function boot() {
        var optional = function (url) { return fetchJson(url).catch(function () { return null; }); };
        Promise.all([
            fetchJson('../../data/static.json'),
            optional('../../data/station-stamps.json'),
            optional('../../data/manhole-covers.json'),
            optional('../../data/boundaries/japan-prefectures.geojson'),
            optional('../../data/boundaries/taiwan-counties.geojson'),
            optional('exclusions.json')
        ]).then(function (r) {
            var data = { staticData: r[0], stamps: r[1], manholes: r[2], boundaries: { jp: r[3], tw: r[4] }, exclusions: r[5] };
            if (!r[5]) {
                // 排除清單讀不到時，仍排除這兩篇（與 exclusions.json 相同），避免把行政區代表點放進地點池。
                data.exclusions = { stories: ['100289', '100291'] };
            }
            manholeDisclaimer = r[2] && typeof r[2].ai_disclaimer === 'string' ? r[2].ai_disclaimer : '';
            Object.keys(Core.REGIONS).forEach(function (rid) { worlds[rid] = Core.buildWorld(rid, data); });
            album = Core.loadAlbum(storage(), Date.now()).album;
            if (album.recovered) Core.saveAlbum(storage(), album);
            try {
                mapView = typeof window.L !== 'undefined' ? createLeafletView(el.map) : createFallbackView(el.map);
            } catch (e) {
                el.map.innerHTML = '';
                mapView = createFallbackView(el.map);
            }
            exposeDebug();
            var region = param('region'), seed = param('seed');
            var savedRegion = Core.peekGameRegion(storage());
            if (region && worlds[region] && seed !== null && /^-?\d+$/.test(seed)) {
                doRestart(region, Core.normalizeSeed(seed));
            } else if (region && worlds[region] && savedRegion !== region) {
                doRestart(region, Math.floor(Math.random() * 2147483646) + 1);
            } else if (savedRegion) {
                resumeSaved();
            } else {
                var raw = null;
                var loaded = Core.loadGame(storage(), worlds.tokyo);
                raw = loaded.corrupt;
                if (raw) { pendingRecovered = raw; showPicker('上次的存檔讀不到（格式不符），已保留一份備份在新的對局存檔裡；請重新選區域開局。'); }
                else showPicker();
            }
            document.documentElement.setAttribute('data-xinglu-open-ready', '1');
        }).catch(function () {
            el.panel.innerHTML = '<p>地點資料讀取失敗，請重新整理頁面再試一次。</p>';
            el.status.textContent = '載入失敗';
        });
    }

    boot();
})();
