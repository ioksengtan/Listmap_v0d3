/**
 * Story 100399 only: draw the fan-made Hsinchu MRT sketch on the blog map.
 * Other stories never call into this file's render path.
 */
(function (root) {
    var STORY_ID = '100399';
    var GEOJSON_PATH = 'data/areas/100399-hsinchu-mrt-fantasy.geojson';
    var overlayLayer = null;
    var legendControl = null;
    var lineLayers = {};
    var stationLayer = null;
    var geoCache = null;
    var loadToken = 0;
    var visibleLines = { R: true, G: true, BL: true, O: true };
    var originalBaseLayer = null;
    var activeBasemap = 'satellite';
    var baseLayers = {};

    var LINE_META = {
        R: { name: '紅線', color: '#e31c23' },
        G: { name: '綠線', color: '#00a651' },
        BL: { name: '藍線', color: '#0072ce' },
        O: { name: '橘線', color: '#f58220' }
    };

    var LABEL_SIDE = {
        'G15': 'right',
        'R14/G9': 'left',
        'G5/BL8': 'top',
        'R1/G1': 'right',
        'R8/BL9': 'left',
        'R5/O8': 'left',
        'R3/O1': 'bottom',
        'R1c/BL1': 'left',
        'BL6': 'left'
    };

    var BASEMAPS = {
        satellite: {
            name: '衛星',
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            options: {
                attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
                maxZoom: 19
            }
        },
        dark: {
            name: '深色',
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
            options: {
                attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, FAO, NOAA, USGS, &copy; OpenStreetMap contributors, and the GIS User Community',
                maxZoom: 16
            }
        },
        street: {
            name: '街道',
            url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            options: {
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
                maxZoom: 19
            }
        }
    };

    function isTargetStory(story) {
        return story && String(story.story_id) === STORY_ID;
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function lineColor(lineId) {
        return (LINE_META[lineId] && LINE_META[lineId].color) || '#333';
    }

    function popupHtml(title, body) {
        return '<div class="hsinchu-mrt-popup">' +
            '<b>' + escapeHtml(title) + '</b>' +
            (body ? '<br>' + body : '') +
            '<br><span class="hsinchu-mrt-disclaimer">假想路線僅供參考，非官方規劃或建設依據。座標依假想圖位置約略描繪，非官方站點。</span>' +
            '</div>';
    }

    function currentZoom() {
        return (typeof mymap !== 'undefined' && mymap) ? mymap.getZoom() : 12;
    }

    function stationIcon(feature) {
        var props = feature.properties || {};
        var lines = props.lines || [];
        var transfer = lines.length > 1;
        var color = transfer ? '#111' : lineColor(lines[0]);
        var code = props.code || '';
        var side = LABEL_SIDE[code] || 'right';
        return L.divIcon({
            className: 'hsinchu-mrt-station-icon',
            html: '<div class="hsinchu-mrt-station' + (transfer ? ' is-transfer' : '') + '" data-code="' + escapeHtml(code) + '" data-side="' + side + '" style="--station-color:' + color + '">' +
                '<span class="hsinchu-mrt-dot"></span>' +
                '<span class="hsinchu-mrt-code">' + escapeHtml(code) + '</span>' +
                '</div>',
            iconSize: [86, 28],
            iconAnchor: [7, 7]
        });
    }

    function applyLineVisibility() {
        Object.keys(lineLayers).forEach(function (lineId) {
            var group = lineLayers[lineId];
            if (!group || !overlayLayer) return;
            if (visibleLines[lineId]) {
                if (!overlayLayer.hasLayer(group)) overlayLayer.addLayer(group);
            } else if (overlayLayer.hasLayer(group)) {
                overlayLayer.removeLayer(group);
            }
        });
        if (!stationLayer) return;
        stationLayer.eachLayer(function (marker) {
            var lines = (marker.feature && marker.feature.properties && marker.feature.properties.lines) || [];
            var show = lines.some(function (lineId) { return visibleLines[lineId]; });
            var el = marker.getElement && marker.getElement();
            if (el) el.style.display = show ? '' : 'none';
        });
    }

    function lineWeights() {
        var zoom = currentZoom();
        if (zoom <= 12) return { halo: 5, line: 3.5 };
        if (zoom <= 14) return { halo: 7, line: 4.5 };
        return { halo: 8, line: 5.5 };
    }

    function refreshLineWeights() {
        var weights = lineWeights();
        Object.keys(lineLayers).forEach(function (lineId) {
            var group = lineLayers[lineId];
            if (!group) return;
            var index = 0;
            group.eachLayer(function (layer) {
                if (!layer.setStyle) return;
                layer.setStyle({ weight: index === 0 ? weights.halo : weights.line });
                index += 1;
            });
        });
    }

    function boxesOverlap(a, b) {
        return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
    }

    function refreshStationAppearance() {
        if (typeof mymap === 'undefined' || !mymap) return;
        var zoom = mymap.getZoom();
        var compact = zoom <= 12;
        var mapEl = mymap.getContainer();
        if (mapEl) {
            mapEl.classList.toggle('hsinchu-mrt-compact', compact);
            mapEl.classList.toggle('hsinchu-mrt-darkbase', activeBasemap !== 'street');
        }
        var nodes = document.querySelectorAll('.hsinchu-mrt-station');
        Array.prototype.forEach.call(nodes, function (el) {
            var transfer = el.classList.contains('is-transfer');
            if (!compact || transfer) el.classList.add('show-label');
            else el.classList.remove('show-label');
        });
        if (!compact) return;

        var sides = ['right', 'left', 'top', 'bottom'];
        var shown = [];
        Array.prototype.forEach.call(document.querySelectorAll('.hsinchu-mrt-station.show-label'), function (station) {
            var label = station.querySelector('.hsinchu-mrt-code');
            if (!label) return;
            var placed = false;
            for (var i = 0; i < sides.length; i++) {
                station.setAttribute('data-side', sides[i]);
                var rect = label.getBoundingClientRect();
                var hit = shown.some(function (prev) { return boxesOverlap(rect, prev); });
                if (!hit) {
                    shown.push(rect);
                    placed = true;
                    break;
                }
            }
            if (!placed) station.classList.remove('show-label');
        });
    }

    function findCurrentBaseLayer() {
        var found = null;
        if (typeof mymap === 'undefined' || !mymap) return null;
        mymap.eachLayer(function (layer) {
            if (!found && layer instanceof L.TileLayer) found = layer;
        });
        return found;
    }

    function ensureBaseLayers() {
        Object.keys(BASEMAPS).forEach(function (key) {
            if (baseLayers[key]) return;
            var spec = BASEMAPS[key];
            baseLayers[key] = L.tileLayer(spec.url, spec.options);
        });
    }

    function setBasemap(key) {
        if (typeof mymap === 'undefined' || !mymap) return;
        if (!BASEMAPS[key]) key = 'satellite';
        ensureBaseLayers();
        if (!originalBaseLayer) originalBaseLayer = findCurrentBaseLayer();
        Object.keys(baseLayers).forEach(function (name) {
            if (mymap.hasLayer(baseLayers[name])) mymap.removeLayer(baseLayers[name]);
        });
        if (originalBaseLayer && mymap.hasLayer(originalBaseLayer)) {
            mymap.removeLayer(originalBaseLayer);
        }
        activeBasemap = key;
        baseLayers[key].addTo(mymap);
        if (baseLayers[key].bringToBack) baseLayers[key].bringToBack();
        refreshStationAppearance();
        var buttons = document.querySelectorAll('.hsinchu-mrt-basemap-btn');
        Array.prototype.forEach.call(buttons, function (btn) {
            btn.classList.toggle('is-active', btn.getAttribute('data-basemap') === key);
        });
    }

    function restoreBasemap() {
        if (typeof mymap === 'undefined' || !mymap) return;
        Object.keys(baseLayers).forEach(function (name) {
            if (baseLayers[name] && mymap.hasLayer(baseLayers[name])) mymap.removeLayer(baseLayers[name]);
        });
        if (originalBaseLayer && !mymap.hasLayer(originalBaseLayer)) {
            originalBaseLayer.addTo(mymap);
            if (originalBaseLayer.bringToBack) originalBaseLayer.bringToBack();
        }
        var mapEl = mymap.getContainer();
        if (mapEl) {
            mapEl.classList.remove('hsinchu-mrt-compact');
            mapEl.classList.remove('hsinchu-mrt-darkbase');
        }
        activeBasemap = 'satellite';
    }

    function isPhoneLegend() {
        return window.matchMedia && window.matchMedia('(max-width: 767.98px)').matches;
    }

    function buildLegend() {
        var Legend = L.Control.extend({
            options: { position: 'topright' },
            onAdd: function () {
                var box = L.DomUtil.create('div', 'hsinchu-mrt-legend');
                box.setAttribute('role', 'region');
                box.setAttribute('aria-label', '假想路網圖例');
                var collapsed = isPhoneLegend();
                if (collapsed) box.classList.add('is-collapsed');
                var html = '<button type="button" class="hsinchu-mrt-legend-toggle" aria-expanded="' + (collapsed ? 'false' : 'true') + '">圖例／路線</button>';
                html += '<div class="hsinchu-mrt-legend-body">';
                html += '<div class="hsinchu-mrt-legend-title">假想路網示意</div>';
                html += '<div class="hsinchu-mrt-legend-note">僅供參考，非官方規劃</div>';
                ['R', 'G', 'BL', 'O'].forEach(function (lineId) {
                    var meta = LINE_META[lineId];
                    html += '<label class="hsinchu-mrt-legend-item">' +
                        '<input type="checkbox" checked data-line="' + lineId + '">' +
                        '<span class="hsinchu-mrt-swatch" style="background:' + meta.color + '"></span>' +
                        meta.name + '</label>';
                });
                html += '<div class="hsinchu-mrt-legend-real">圖釘為真實參考地標</div>';
                html += '<div class="hsinchu-mrt-basemap" role="group" aria-label="底圖切換">';
                ['satellite', 'dark', 'street'].forEach(function (key) {
                    html += '<button type="button" class="hsinchu-mrt-basemap-btn' + (key === activeBasemap ? ' is-active' : '') + '" data-basemap="' + key + '">' + BASEMAPS[key].name + '</button>';
                });
                html += '</div></div>';
                box.innerHTML = html;
                L.DomEvent.disableClickPropagation(box);
                L.DomEvent.disableScrollPropagation(box);
                box.addEventListener('click', function (ev) {
                    var target = ev.target;
                    if (!target) return;
                    if (target.classList.contains('hsinchu-mrt-legend-toggle')) {
                        var collapsedNow = box.classList.toggle('is-collapsed');
                        target.setAttribute('aria-expanded', collapsedNow ? 'false' : 'true');
                    }
                    var basemap = target.getAttribute && target.getAttribute('data-basemap');
                    if (basemap) setBasemap(basemap);
                });
                box.addEventListener('change', function (ev) {
                    var input = ev.target;
                    if (!input || !input.getAttribute) return;
                    var lineId = input.getAttribute('data-line');
                    if (!lineId) return;
                    visibleLines[lineId] = !!input.checked;
                    applyLineVisibility();
                });
                return box;
            }
        });
        return new Legend();
    }

    function collectBounds(geojson) {
        var bounds = [];
        (geojson.features || []).forEach(function (feature) {
            var geom = feature.geometry;
            if (!geom) return;
            if (geom.type === 'Point') {
                bounds.push([geom.coordinates[1], geom.coordinates[0]]);
            } else if (geom.type === 'LineString') {
                geom.coordinates.forEach(function (c) {
                    bounds.push([c[1], c[0]]);
                });
            }
        });
        return bounds;
    }

    function softenRealPins() {
        var items = root.storyMarkerItems || [];
        items.forEach(function (item) {
            if (item && item.marker && item.marker.setZIndexOffset) {
                item.marker.setZIndexOffset(-400);
            }
        });
    }

    function onMapViewChange() {
        refreshLineWeights();
        refreshStationAppearance();
    }

    function renderGeojson(geojson) {
        if (typeof mymap === 'undefined' || !mymap) return;
        hide(true);
        setBasemap(activeBasemap || 'satellite');
        overlayLayer = L.layerGroup().addTo(mymap);
        lineLayers = {};
        stationLayer = L.layerGroup().addTo(overlayLayer);
        var weights = lineWeights();

        (geojson.features || []).forEach(function (feature) {
            var props = feature.properties || {};
            var geom = feature.geometry;
            if (!geom) return;
            if (geom.type === 'LineString' && props.kind === 'line') {
                var lineId = props.line;
                var latlngs = geom.coordinates.map(function (c) { return [c[1], c[0]]; });
                var group = L.layerGroup();
                L.polyline(latlngs, {
                    color: '#ffffff',
                    weight: weights.halo,
                    opacity: 0.92,
                    lineJoin: 'round',
                    lineCap: 'round',
                    interactive: false
                }).addTo(group);
                var line = L.polyline(latlngs, {
                    color: props.color || lineColor(lineId),
                    weight: weights.line,
                    opacity: 0.96,
                    lineJoin: 'round',
                    lineCap: 'round'
                });
                line.bindPopup(popupHtml(
                    (LINE_META[lineId] ? LINE_META[lineId].name : props.name) + '（假想）',
                    escapeHtml(props.summary || '粉絲創作假想路網，路線僅供參考。')
                ));
                line.addTo(group);
                group.addTo(overlayLayer);
                lineLayers[lineId] = group;
            }
        });

        (geojson.features || []).forEach(function (feature) {
            var props = feature.properties || {};
            var geom = feature.geometry;
            if (!geom || geom.type !== 'Point' || props.kind !== 'station') return;
            var marker = L.marker([geom.coordinates[1], geom.coordinates[0]], {
                icon: stationIcon(feature),
                keyboard: true,
                title: props.code + ' ' + (props.name || ''),
                zIndexOffset: 600
            });
            marker.feature = feature;
            marker.bindPopup(popupHtml(
                (props.code || '') + '　' + (props.name || '假想車站'),
                escapeHtml(props.summary || '假想站點，位置為示意。')
            ));
            marker.addTo(stationLayer);
        });

        legendControl = buildLegend();
        legendControl.addTo(mymap);
        applyLineVisibility();
        softenRealPins();
        onMapViewChange();
        mymap.off('zoomend', onMapViewChange);
        mymap.on('zoomend', onMapViewChange);
        mymap.off('moveend', refreshStationAppearance);
        mymap.on('moveend', refreshStationAppearance);

        var extra = collectBounds(geojson);
        if (extra.length && typeof currentStoryBounds !== 'undefined') {
            currentStoryBounds = (currentStoryBounds || []).concat(extra);
            if (currentStoryBounds.length) {
                mymap.fitBounds(currentStoryBounds, { padding: [28, 28], animate: false });
                onMapViewChange();
            }
        }
    }

    function show(story) {
        if (!isTargetStory(story)) {
            hide();
            return;
        }
        visibleLines = { R: true, G: true, BL: true, O: true };
        var url = (root.ListmapData && ListmapData.assetUrl)
            ? ListmapData.assetUrl(GEOJSON_PATH)
            : GEOJSON_PATH;
        var token = ++loadToken;
        if (geoCache) {
            renderGeojson(geoCache);
            return;
        }
        $.getJSON(url).done(function (geojson) {
            if (token !== loadToken) return;
            geoCache = geojson;
            renderGeojson(geojson);
        });
    }

    function hide(keepBasemap) {
        loadToken += 1;
        if (typeof mymap !== 'undefined' && mymap) {
            mymap.off('zoomend', onMapViewChange);
            mymap.off('moveend', refreshStationAppearance);
        }
        if (legendControl && typeof mymap !== 'undefined' && mymap) {
            mymap.removeControl(legendControl);
        }
        legendControl = null;
        if (overlayLayer && typeof mymap !== 'undefined' && mymap) {
            mymap.removeLayer(overlayLayer);
        }
        overlayLayer = null;
        lineLayers = {};
        stationLayer = null;
        if (!keepBasemap) restoreBasemap();
    }

    function wrapBlogMap() {
        if (typeof root.loadStory === 'function' && !root.loadStory._hsinchuMrtWrapped) {
            var originalLoad = root.loadStory;
            var wrappedLoad = function (story, fromCollection) {
                originalLoad(story, fromCollection);
                show(story);
            };
            wrappedLoad._hsinchuMrtWrapped = true;
            root.loadStory = wrappedLoad;
        }
        if (typeof root.clearMapLayers === 'function' && !root.clearMapLayers._hsinchuMrtWrapped) {
            var originalClear = root.clearMapLayers;
            var wrappedClear = function () {
                hide();
                return originalClear.apply(this, arguments);
            };
            wrappedClear._hsinchuMrtWrapped = true;
            root.clearMapLayers = wrappedClear;
        }
    }

    wrapBlogMap();

    root.ListmapHsinchuMrt = {
        show: show,
        hide: hide,
        setBasemap: setBasemap
    };
})(window);
