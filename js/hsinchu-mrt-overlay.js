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

    var LINE_META = {
        R: { name: '紅線', color: '#e31c23' },
        G: { name: '綠線', color: '#00a651' },
        BL: { name: '藍線', color: '#0072ce' },
        O: { name: '橘線', color: '#f58220' }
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

    function stationIcon(feature) {
        var props = feature.properties || {};
        var lines = props.lines || [];
        var transfer = lines.length > 1;
        var color = transfer ? '#222' : lineColor(lines[0]);
        var code = props.code || '';
        var alwaysLabel = transfer || code === 'G15' || code === 'BL6' || code === 'R1c/BL1';
        return L.divIcon({
            className: 'hsinchu-mrt-station-icon',
            html: '<div class="hsinchu-mrt-station' + (transfer ? ' is-transfer' : '') + (alwaysLabel ? ' always-label' : '') + '" style="--station-color:' + color + '">' +
                '<span class="hsinchu-mrt-dot"></span>' +
                '<span class="hsinchu-mrt-code">' + escapeHtml(code) + '</span>' +
                '</div>',
            iconSize: [78, 28],
            iconAnchor: [8, 8]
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

    function buildLegend() {
        var Legend = L.Control.extend({
            options: { position: 'topright' },
            onAdd: function () {
                var box = L.DomUtil.create('div', 'hsinchu-mrt-legend');
                box.setAttribute('role', 'region');
                box.setAttribute('aria-label', '假想路網圖例');
                var html = '<div class="hsinchu-mrt-legend-title">假想路網示意</div>';
                html += '<div class="hsinchu-mrt-legend-note">僅供參考，非官方規劃</div>';
                ['R', 'G', 'BL', 'O'].forEach(function (lineId) {
                    var meta = LINE_META[lineId];
                    html += '<label class="hsinchu-mrt-legend-item">' +
                        '<input type="checkbox" checked data-line="' + lineId + '">' +
                        '<span class="hsinchu-mrt-swatch" style="background:' + meta.color + '"></span>' +
                        meta.name + '</label>';
                });
                html += '<div class="hsinchu-mrt-legend-real">圖釘為真實參考地標</div>';
                box.innerHTML = html;
                L.DomEvent.disableClickPropagation(box);
                L.DomEvent.disableScrollPropagation(box);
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

    function renderGeojson(geojson) {
        if (typeof mymap === 'undefined' || !mymap) return;
        hide();
        overlayLayer = L.layerGroup().addTo(mymap);
        lineLayers = {};
        stationLayer = L.layerGroup().addTo(overlayLayer);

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
                    weight: 8,
                    opacity: 0.9,
                    lineJoin: 'round',
                    lineCap: 'round',
                    interactive: false
                }).addTo(group);
                var line = L.polyline(latlngs, {
                    color: props.color || lineColor(lineId),
                    weight: 5,
                    opacity: 0.95,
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
                zIndexOffset: 400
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
        refreshStationLabels();
        mymap.off('zoomend', refreshStationLabels);
        mymap.on('zoomend', refreshStationLabels);

        var extra = collectBounds(geojson);
        if (extra.length && typeof currentStoryBounds !== 'undefined') {
            currentStoryBounds = (currentStoryBounds || []).concat(extra);
            if (currentStoryBounds.length) {
                mymap.fitBounds(currentStoryBounds, { padding: [28, 28], animate: false });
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

    function refreshStationLabels() {
        if (typeof mymap === 'undefined' || !mymap) return;
        var showAll = mymap.getZoom() >= 13;
        var nodes = document.querySelectorAll('.hsinchu-mrt-station');
        Array.prototype.forEach.call(nodes, function (el) {
            if (showAll || el.classList.contains('always-label')) el.classList.add('show-label');
            else el.classList.remove('show-label');
        });
    }

    function hide() {
        loadToken += 1;
        if (typeof mymap !== 'undefined' && mymap) mymap.off('zoomend', refreshStationLabels);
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
        hide: hide
    };
})(window);
