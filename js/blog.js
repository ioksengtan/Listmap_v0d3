var currentLandmarkLayer = null;
var currentArrowheadLayers = [];
var currentVectorLayer = null;   // hover/click 時 highlight 用的臨時向量
var currentStoryVectorLayer = null; // story 載入時常駐的所有 edge
var currentStoryRegionLayer = null; // story 載入時常駐的所有 region
var currentStoryLandmarks = []; // 當前故事的 landmarks（for vector lookup）
// 圖層面板追蹤
var storyMarkerItems = []; // { name, marker, cluster }
var storyEdgeItems   = []; // { label, color, group }
var storyRegionItems = []; // { label, color, layer }
var regionGeoJsonCache = {}; // regionId → geojson（避免重複載入）
var indexLayer = null;
var mapBackControl = null;
// 'home' | { type: 'collection', id, title } | null
var previousView = null;
var currentStoryBounds = null; // 當前故事所有有效座標（全景視角用）
var currentScrollySection = null;
var cleanupScrolly = null;
var scrollyLandmarkLayers = new Map();
var activeScrollyLandmarkId = null;
var currentScrollyStepId = null; // 當前啟動的 step 標識

// Visitor index heroes: only clearly public stories (S1024, S1025, S1027, S1028, S1029, S1030, S1031, S1032, S1033, S1034, S100026, S100030).
// Internal/test stories and unverified Kyushu hardcodes stay off the first screen.
var INDEX_MAP_LIMIT = 10;
var blogIndexStories = [];
var blogIndexFilter = 'all';

// Public blog map: OSM geographic tiles (EPSG:3857), not map.js pngMap() Simple-CRS floorplan.
function initBlogMap() {
    var osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
    });
    mymap = L.map('map', {
        crs: L.CRS.EPSG3857,
        center: [25.1130643, 121.5227629],
        zoom: 7,
        minZoom: 2,
        maxZoom: 19,
        zoomControl: true,
        scrollWheelZoom: true,
        layers: [osm]
    });
}

$(document).ready(function() {
    function afterLanguageChange() {
        refreshDynamicI18n();
        if (blogIndexStories.length) renderBlogStoryList(blogIndexStories);
        if (typeof mymap !== 'undefined' && mymap && typeof mymap.invalidateSize === 'function') {
            mymap.invalidateSize();
        }
    }

    $(document).on('listmap:story-content-changed', function(event) {
        if (event.target === currentScrollySection) initScrollytelling(currentScrollySection);
    });

    if (window.ListmapI18n) {
        ListmapI18n.init({ onChange: afterLanguageChange });
    }

    initBlogMap();

    ListmapData.load().done(function() {
        var pathId = storyIdFromPathname(location.pathname);
        var parsed = storyIdFromHash();
        // Build index pins always, but do not attach them when a story is already open
        // via permalink (stories/1033.html) or hash deep-link (blog.html#1033).
        loadIndexMarkers({ attach: !(pathId || parsed) });
        if (pathId) {
            loadStoryById(pathId);
        } else if (parsed) {
            loadStoryById(parsed.sid, parsed.cid);
        }
    }).fail(function() {
        console.error('Failed to load Listmap story data');
    });

    $(window).on('hashchange', function() {
        if (storyIdFromPathname(location.pathname)) return;
        var parsed = storyIdFromHash();
        if (parsed) {
            loadStoryById(parsed.sid, parsed.cid);
        } else if (previousView) {
            blogGoBack();
        }
    });

    // 回索引按鈕放在地圖左下角
    var BackControl = L.Control.extend({
        options: { position: 'bottomleft' },
        onAdd: function() {
            var btn = L.DomUtil.create('button', 'map-back-btn');
            btn.innerHTML = '← ' + (window.ListmapI18n ? ListmapI18n.t('home.backIndex') : '回索引');
            btn.style.display = 'none';
            L.DomEvent.on(btn, 'click', function(e) {
                L.DomEvent.stopPropagation(e);
                blogGoBack();
            });
            return btn;
        }
    });
    mapBackControl = new BackControl();
    mymap.addControl(mapBackControl);
});

function i18nText(key, fallback) {
    if (window.ListmapI18n) return ListmapI18n.t(key);
    return fallback;
}

function storyIdFromPathname(pathname) {
    var m = String(pathname || '').match(/\/stories\/(\d+)\.html$/i);
    return m ? m[1] : null;
}

function storyPageUrl(storyId) {
    if (window.ListmapData && typeof ListmapData.assetUrl === 'function') {
        return ListmapData.assetUrl('stories/' + storyId + '.html');
    }
    return 'stories/' + storyId + '.html';
}

function blogOpenStory(event, storyId) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1)) {
        return true;
    }
    if (event && event.preventDefault) event.preventDefault();
    loadStoryById(storyId);
    return false;
}

function refreshDynamicI18n() {
    if (mapBackControl && mapBackControl.getContainer()) {
        var el = mapBackControl.getContainer();
        if (el && el.classList && el.classList.contains('map-back-btn')) {
            el.innerHTML = '← ' + i18nText('home.backIndex', '回索引');
        } else if (el) {
            var btn = el.querySelector ? el.querySelector('.map-back-btn') : null;
            if (btn) btn.innerHTML = '← ' + i18nText('home.backIndex', '回索引');
        }
    }
    var back = $('#blog-back-btn');
    if (back.is(':visible')) {
        if (previousView && previousView.type === 'collection') {
            showPanelBackBtn(previousView.title, 'blogGoBack()');
        } else if (previousView) {
            showPanelBackBtn(i18nText('home.backHome', '回首頁'), 'blogGoBack()');
        }
    }
    var vis = $('[data-story-id]:visible');
    if (vis.length) {
        var sid = vis.attr('data-story-id');
        injectStoryHashtags(vis, tagsForStoryId(sid));
        injectFieldNoteHeader(vis, { story_id: sid });
        buildLayersPanel(sid);
    }
}

function storyIdFromHash() {
    var hash = location.hash.replace('#', '');
    if (!hash) return null;
    var parts = hash.split('/');
    var sid = parts[0];
    if (!/^\d+$/.test(sid)) return null;
    return { sid: sid, cid: parts[1] || null };
}

function loadIndexMarkers(opts) {
    opts = opts || {};
    var attach = opts.attach !== false;
    indexLayer = L.layerGroup();

    (function(data) {
        var storiesWithGps = data.table;

        // 最新 INDEX_MAP_LIMIT 筆 public 故事（按 created_at 降序）
        var publicStories = storiesWithGps.filter(function(s) {
            return s.visibility === 'public' || ListmapData.isLocalhost();
        });
        publicStories.sort(function(a, b) {
            var dc = (b.created_at || '').localeCompare(a.created_at || '');
            if (dc !== 0) return dc;
            return parseInt(b.story_id, 10) - parseInt(a.story_id, 10);
        });
        var mapStories = publicStories.slice(0, INDEX_MAP_LIMIT);

        mapStories.forEach(function(story) {
            var lat = parseFloat(story.lat);
            var lng = parseFloat(story.lng);
            if (isNaN(lat) || isNaN(lng)) return;

            var label = (story.title || story.story_id).split('｜')[0];
            var icon = L.divIcon({
                className: '',
                html: '<div class="index-marker-pin"><span class="index-marker-label">' + label + '</span></div>',
                iconSize: [12, 12],
                iconAnchor: [6, 6],
            });
            L.marker([lat, lng], { icon: icon })
                .on('click', function() { loadStory(story); })
                .addTo(indexLayer);
        });

        if (attach) {
            indexLayer.addTo(mymap);
        }

        // 縮放到索引標記範圍（僅首頁掛上 indexLayer 時）
        if (attach) {
            var bounds = indexLayer.getLayers()
                .filter(function(l) { return l.getLatLng; })
                .map(function(l) { return l.getLatLng(); });
            if (bounds.length === 1) {
                mymap.setView(bounds[0], 10);
            } else if (bounds.length > 1) {
                mymap.fitBounds(bounds, { padding: [60, 60] });
            }
        }

        renderBlogStoryList(ListmapData.stories ? ListmapData.stories() : []);
    })(ListmapData.getStoriesIndex());
}

var BLOG_LIST_PAGE = 8;

function renderBlogStoryList(storiesWithGps) {
    var $container = $('#blog-story-list');
    if (!$container.length) return;

    blogIndexStories = storiesWithGps || blogIndexStories;
    var query = String($('#blog-story-search').val() || '').trim().toLowerCase();
    var stories = blogIndexStories.filter(function(s) {
        return s.visibility === 'public' || ListmapData.isLocalhost();
    }).filter(function(s) {
        var tags = String(s.tags || '');
        if (blogIndexFilter !== 'all' && tags.split(',').map(function(tag) { return tag.trim(); }).indexOf(blogIndexFilter) === -1) return false;
        if (!query) return true;
        return [s.title, s.where, s.author, tags].join(' ').toLowerCase().indexOf(query) !== -1;
    });
    stories.sort(function(a, b) {
        var dc = (b.created_at || '').localeCompare(a.created_at || '');
        if (dc !== 0) return dc;
        return parseInt(b.story_id, 10) - parseInt(a.story_id, 10);
    });

    $container.empty();
    $('#blog-story-count').text(i18nText('visitor.resultCount', '符合條件：{count} 篇').replace('{count}', stories.length));

    function buildCard(s) {
        var sid = String(s.story_id);
        var storyUrl = 'stories/' + sid + '.html';
        var tag = (s.tags || '').split(',')[0].trim() || '';
        var title = s.title || sid;
        var where = s.where || '';
        var dateStr = '';
        if (s.created_at) {
            var d = new Date(s.created_at);
            if (!isNaN(d.getTime())) {
                dateStr = d.getFullYear() + ' · ' + (d.getMonth() + 1) + '月';
            }
        }
        var $card = $('<a class="blog-article-card">')
            .attr('href', storyUrl)
            .attr('onclick', 'return blogOpenStory(event,\'' + sid + '\')');
        var $meta = $('<div class="blog-article-card-meta">');
        if (tag) $meta.append($('<span class="blog-article-card-tag" data-tag="' + tag + '">').text(tag));
        if (where) $meta.append($('<span class="blog-article-card-where">').text(where));
        if (dateStr) $meta.append($('<span class="blog-article-card-date">').text(dateStr));
        $card.append($meta);
        $card.append($('<h4 class="blog-article-card-title">').text(title));
        return $card;
    }

    var shown = stories.slice(0, BLOG_LIST_PAGE);
    var rest = stories.slice(BLOG_LIST_PAGE);

    shown.forEach(function(s) { $container.append(buildCard(s)); });

    if (rest.length > 0) {
        var $more = $('<div class="blog-story-more">');
        var $btn = $('<button class="blog-story-more-btn">').text(i18nText('visitor.showMore', '顯示更多 {count} 篇').replace('{count}', rest.length));
        $btn.on('click', function() {
            rest.forEach(function(s) { $container.append(buildCard(s)); });
            $more.remove();
        });
        $more.append($btn);
        $container.append($more);
    }
}

$(document).on('input', '#blog-story-search', function() {
    renderBlogStoryList(blogIndexStories);
});

$(document).on('click', '.blog-story-filter', function() {
    blogIndexFilter = String($(this).data('story-filter') || 'all');
    $('.blog-story-filter').removeClass('is-active').attr('aria-pressed', 'false');
    $(this).addClass('is-active').attr('aria-pressed', 'true');
    renderBlogStoryList(blogIndexStories);
});

function hideIndexLayer() {
    if (indexLayer && mymap.hasLayer(indexLayer)) {
        mymap.removeLayer(indexLayer);
    }
}

function showIndexLayer() {
    if (indexLayer && !mymap.hasLayer(indexLayer)) {
        indexLayer.addTo(mymap);
    }
}

function showPanelBackBtn(label, onclick) {
    var btn = $('#blog-back-btn');
    btn.html('<button class="btn btn-sm btn-outline-secondary" onclick="' + onclick + '">← ' + label + '</button>');
    btn.show();
}

function showScrollyLandmark(landmarkId) {
    var nextId = landmarkId == null ? null : String(landmarkId);
    if (activeScrollyLandmarkId === nextId) return;
    var previous = scrollyLandmarkLayers.get(activeScrollyLandmarkId);
    if (previous) currentLandmarkLayer.removeLayer(previous);
    var next = scrollyLandmarkLayers.get(nextId);
    if (next) next.addTo(currentLandmarkLayer);
    activeScrollyLandmarkId = next ? nextId : null;
}

function stopScrollytelling() {
    if (cleanupScrolly) cleanupScrolly();
    cleanupScrolly = null;
    currentScrollySection = null;
    currentScrollyStepId = null;
}

function clearMapLayers() {
    stopScrollytelling();
    $('#scrolly-reach-tail').remove();
    currentStoryBounds = null;
    scrollyLandmarkLayers.clear();
    activeScrollyLandmarkId = null;
    if (mymap.getMinZoom() === 0) mymap.setMinZoom(2);
    $('.story-step-active').removeClass('story-step-active');
    if (currentLandmarkLayer) mymap.removeLayer(currentLandmarkLayer);
    if (currentStoryVectorLayer) { mymap.removeLayer(currentStoryVectorLayer); currentStoryVectorLayer = null; }
    if (currentStoryRegionLayer) { mymap.removeLayer(currentStoryRegionLayer); currentStoryRegionLayer = null; }
    currentArrowheadLayers.forEach(function(l) { mymap.removeLayer(l); });
    currentArrowheadLayers = [];
    if (pinnedVectorEl) { $(pinnedVectorEl).removeClass('map-vector-pinned'); pinnedVectorEl = null; }
    clearCurrentVector();
    currentStoryLandmarks = [];
    storyMarkerItems = []; storyEdgeItems = []; storyRegionItems = [];
    $('.map-layers-panel').remove();
    $('.story-internal-badge').remove();
}

function clearCurrentVector() {
    if (currentVectorLayer) {
        // 若是 layerGroup，逐一清除內含的 arrowheads
        if (currentVectorLayer.eachLayer) {
            currentVectorLayer.eachLayer(function(l) {
                if (l._arrowheads) mymap.removeLayer(l._arrowheads);
            });
        } else if (currentVectorLayer._arrowheads) {
            mymap.removeLayer(currentVectorLayer._arrowheads);
        }
        mymap.removeLayer(currentVectorLayer);
        currentVectorLayer = null;
    }
}

// 建立向量/純量 layer，不加到地圖
function buildVectorLayer(fromId, toId, label, type, color) {
    var from = currentStoryLandmarks.find(function(l) { return l.landmark_id === fromId; });
    var to   = currentStoryLandmarks.find(function(l) { return l.landmark_id === toId; });
    if (!from || !to) return null;
    var fromLL = [parseFloat(from.lat), parseFloat(from.lng)];
    var toLL   = [parseFloat(to.lat),   parseFloat(to.lng)];
    var group = L.layerGroup();
    var line = L.polyline([fromLL, toLL], { color: color, weight: 4, opacity: 0.9 });
    if (type === 'vector' && typeof line.arrowheads === 'function') {
        line.arrowheads({ size: '20px', frequency: 'endonly', fill: true, yawn: 50 });
    }
    line.addTo(group);
    if (label) {
        var midLat = (fromLL[0] + toLL[0]) / 2;
        var midLng = (fromLL[1] + toLL[1]) / 2;
        var labelIcon = L.divIcon({
            className: '',
            html: '<div class="vector-label">' + label + '</div>',
            iconAnchor: [0, 0],
        });
        L.marker([midLat, midLng], { icon: labelIcon, interactive: false }).addTo(group);
    }
    group._bounds = [fromLL, toLL];
    return group;
}

var pinnedVectorEl = null; // 目前被 click 固定的連結元素

// Click：zoom 到該 region 或特定 feature 的範圍
$(document).on('click', '.map-region-link', function(e) {
    e.preventDefault();
    var regionId    = $(this).data('region');
    var featureName = $(this).data('feature');

    function zoomTo(geojson) {
        var target = geojson;
        if (featureName && geojson.features) {
            var feat = geojson.features.find(function(f) {
                return f.properties && (f.properties.name === featureName || f.properties.NAME === featureName);
            });
            if (feat) target = feat;
        }
        mymap.fitBounds(L.geoJSON(target).getBounds(), { padding: [40, 40] });
    }

    if (regionGeoJsonCache[regionId]) {
        zoomTo(regionGeoJsonCache[regionId]);
    } else {
        $.getJSON(ListmapData.assetUrl('data/regions/' + regionId + '.geojson')).done(function(geojson) {
            regionGeoJsonCache[regionId] = geojson;
            zoomTo(geojson);
        });
    }
});

// Click：zoom 到該條線的範圍
$(document).on('click', '.map-vector-link', function(e) {
    e.preventDefault();
    var fromId = $(this).data('from').toString();
    var toId   = $(this).data('to').toString();
    var from = currentStoryLandmarks.find(function(l) { return l.landmark_id === fromId; });
    var to   = currentStoryLandmarks.find(function(l) { return l.landmark_id === toId; });
    if (!from || !to) return;
    var fromLL = [parseFloat(from.lat), parseFloat(from.lng)];
    var toLL   = [parseFloat(to.lat),   parseFloat(to.lng)];
    mymap.fitBounds([fromLL, toLL], { padding: [60, 60] });
});

function visibleStoryId() {
    var el = $('[data-story-id]:visible').get(0);
    return el ? String(el.getAttribute('data-story-id')) : '';
}

function findStoryLandmark(landmarkId) {
    var lid = String(landmarkId);
    var lm = (currentStoryLandmarks || []).find(function(l) {
        return String(l.landmark_id) === lid;
    });
    if (lm) return lm;
    if (window.ListmapData && ListmapData.landmarkByIdForStory) {
        return ListmapData.landmarkByIdForStory(lid, visibleStoryId());
    }
    return null;
}

function parseLandmarkBounds(boundsStr) {
    if (!boundsStr) return null;
    var parts = String(boundsStr).split(',').map(function(v) { return parseFloat(v.trim()); });
    if (parts.length !== 4 || parts.some(isNaN)) return null;
    return [[parts[0], parts[1]], [parts[2], parts[3]]];
}

// Fit the feature around its landmark coordinate using symmetric projected bounds.
function scrollToLandmarkBounds(start, bounds) {
    var origin = mymap.project(start, 0);
    var southwest = mymap.project(bounds[0], 0).subtract(origin);
    var northeast = mymap.project(bounds[1], 0).subtract(origin);
    var extent = L.point(
        Math.max(Math.abs(southwest.x), Math.abs(northeast.x)),
        Math.max(Math.abs(southwest.y), Math.abs(northeast.y))
    );
    var centeredBounds = [mymap.unproject(origin.subtract(extent), 0), mymap.unproject(origin.add(extent), 0)];
    var zoom = mymap.getBoundsZoom(centeredBounds, false, [60, 60]);
    mymap.setView(start, zoom, { animate: false });
}

// Scroll-driven camera changes land immediately at the requested view.
function zoomToLandmarkId(landmarkId, zoom, openPopup, scrolly) {
    var lm = findStoryLandmark(landmarkId);
    if (!lm) return false;
    if (typeof mymap === 'undefined' || !mymap) return false;

    var lat = parseFloat(lm.lat);
    var lng = parseFloat(lm.lng);

    // Area landmark: has bounds or geojson_file
    var id = String(landmarkId);
    var scrollRoute = scrollyLandmarkLayers.has(id);
    var showGeometry = !scrollRoute || id === activeScrollyLandmarkId;
    var bounds = showGeometry ? parseLandmarkBounds(lm.bounds) : null;
    if (showGeometry && !bounds && lm.geojson) {
        var geometryBounds = L.geoJSON(lm.geojson).getBounds();
        if (geometryBounds.isValid()) bounds = [geometryBounds.getSouthWest(), geometryBounds.getNorthEast()];
    }
    if (bounds) {
        if (scrolly && Number.isFinite(lat) && Number.isFinite(lng)) {
            scrollToLandmarkBounds([lat, lng], bounds);
        } else if (scrolly || scrollRoute) {
            mymap.fitBounds(bounds, { padding: [30, 30], animate: false });
        } else {
            mymap.flyToBounds(bounds, { padding: [30, 30], animate: true });
        }
        return true;
    }

    if (isNaN(lat) || isNaN(lng)) return false;
    var z = parseInt(zoom, 10);
    if (isNaN(z) || z <= 0) z = 17;
    if (scrolly) {
        mymap.setView([lat, lng], z, { animate: false });
        return true;
    }
    // Scrolling should stay on the landmark. Opening the popup lets the
    // cluster pull the view toward a neighbour on a short map.
    var item = openPopup === false ? null : storyMarkerItems.find(function(it) {
        return String(it.landmark_id) === String(landmarkId);
    });
    if (!item || !item.marker) {
        mymap.flyTo([lat, lng], z, { animate: true });
        return true;
    }
    openLandmarkPopup(item, [lat, lng], z);
    return true;
}

// Show a landmark's popup and keep it open.
// The marker must really be on the map before its popup opens. When it is still
// folded into a cluster icon, Leaflet opens the popup anyway, and the cluster layer
// then removes the marker on the next moveend (the popup's own autoPan fires one),
// which closes the popup: it flashes open and shuts by itself. Earlier code made it
// worse by starting flyTo and the cluster's zoomToShowLayer at the same time.
// So jump to the landmark, zoom in step by step until the cluster layer shows this
// marker on its own, and only then open the popup.
function openLandmarkPopup(item, latlng, zoom) {
    var marker = item.marker;
    var cluster = item.cluster;
    mymap.setView(latlng, zoom, { animate: false });
    if (cluster && typeof cluster.getVisibleParent === 'function') {
        var guard = 0;
        while (cluster.getVisibleParent(marker) !== marker &&
               mymap.getZoom() < mymap.getMaxZoom() && guard++ < 20) {
            mymap.setView(latlng, mymap.getZoom() + 1, { animate: false });
        }
        if (cluster.getVisibleParent(marker) !== marker) {
            // Landmarks that share the exact same coordinate never separate by
            // zooming; the cluster fans them out (spiderfies) instead.
            cluster.zoomToShowLayer(marker, function() { marker.openPopup(); });
            return;
        }
    }
    marker.openPopup();
}

$(document).on('click', '.map-place-link', function(e) {
    e.preventDefault();
    var id = $(this).data('landmark');
    if (id === undefined || id === null || id === '') return;
    zoomToLandmarkId(id, $(this).data('zoom'));
});

function loadStory(story, fromCollection) {
    clearMapLayers();
    hideIndexLayer();

    currentLandmarkLayer = L.layerGroup().addTo(mymap);
    var allLatlngs = [];

    (function(data) {
        currentStoryLandmarks = data.table;
        storyMarkerItems = [];
        var showRoutesOnScroll = String(story.story_id) === '100265';
        if (showRoutesOnScroll) mymap.setMinZoom(0);
        // animate:false makes the cluster split/merge on zoom happen at once. With the
        // animation on, a marker is still folded into a cluster icon for a moment after
        // the map has already moved, and a popup opened on it then closes by itself.
        // removeOutsideVisibleBounds:false keeps markers that are scrolled off screen on
        // the map. A long popup makes the map autoPan so far that its own marker ends up
        // outside the view (the map is short on a phone); the cluster layer then removed
        // that marker on the next moveend and the popup closed with it.
        var clusterLayer = showRoutesOnScroll ? L.layerGroup() : L.markerClusterGroup({
            animate: false,
            removeOutsideVisibleBounds: false
        });
        data.table.forEach(function(lm) {
            // Area landmark: render GeoJSON polygon if available, else rectangle
            if (lm.geojson) {
                var geoLayer = L.geoJSON(lm.geojson, {
                    style: function(feature) {
                        var type = feature.geometry && feature.geometry.type;
                        if (type === 'LineString' || type === 'MultiLineString') {
                            return { color: '#3498db', weight: 5, fill: false };
                        }
                        return { color: '#3498db', weight: 1.5, fillColor: '#3498db', fillOpacity: 0.2 };
                    }
                });
                geoLayer.eachLayer(function(layer) {
                    if (!layer.options || !layer.options.fill || !layer.setStyle) return;
                    layer.on('mouseover', function() { layer.setStyle({ fillOpacity: 0.4 }); });
                    layer.on('mouseout', function() { layer.setStyle({ fillOpacity: 0.2 }); });
                });
                geoLayer.on('click', function() { zoomToLandmarkId(lm.landmark_id); });
                geoLayer.bindPopup('<b>' + lm.name + '</b>' + (lm.content ? '<br>' + lm.content : ''));
                if (showRoutesOnScroll) {
                    scrollyLandmarkLayers.set(String(lm.landmark_id), geoLayer);
                } else {
                    geoLayer.addTo(currentLandmarkLayer);
                    var geometryBounds = geoLayer.getBounds();
                    if (geometryBounds.isValid()) {
                        allLatlngs.push(geometryBounds.getSouthWest(), geometryBounds.getNorthEast());
                    }
                }
            } else {
                var areaBounds = parseLandmarkBounds(lm.bounds);
                if (areaBounds) {
                    var rect = L.rectangle(areaBounds, {
                        color: '#3498db', weight: 1.5,
                        fillColor: '#3498db', fillOpacity: 0.2
                    });
                    rect.on('mouseover', function() { rect.setStyle({ fillOpacity: 0.4 }); });
                    rect.on('mouseout', function() { rect.setStyle({ fillOpacity: 0.2 }); });
                    rect.on('click', function() { zoomToLandmarkId(lm.landmark_id); });
                    rect.bindPopup('<b>' + lm.name + '</b>' + (lm.content ? '<br>' + lm.content : ''));
                    rect.addTo(currentLandmarkLayer);
                    areaBounds.forEach(function(ll) { allLatlngs.push(ll); });
                }
            }

            var lat = parseFloat(lm.lat), lng = parseFloat(lm.lng);
            if (isNaN(lat) || isNaN(lng)) return;
            allLatlngs.push([lat, lng]);
            var marker = L.marker([lat, lng])
                .bindPopup('<b>' + lm.name + '</b>' + (lm.content ? '<br>' + lm.content : ''));
            marker.addTo(clusterLayer);
            storyMarkerItems.push({ name: lm.name, marker: marker, cluster: clusterLayer, landmark_id: lm.landmark_id });
        });
        clusterLayer.addTo(currentLandmarkLayer);
        if (allLatlngs.length > 0) {
            currentStoryBounds = allLatlngs;
            mymap.fitBounds(allLatlngs, { padding: showRoutesOnScroll ? [14, 14] : [40, 40] });
        }

        // edges
        storyEdgeItems = [];
        currentStoryVectorLayer = L.layerGroup().addTo(mymap);
        $('[data-story-id="' + story.story_id + '"] .map-vector-link').each(function() {
            var fromId = $(this).data('from').toString();
            var toId   = $(this).data('to').toString();
            var label  = $(this).data('label') || $(this).text().trim();
            var type   = $(this).data('type') || 'vector';
            var color  = $(this).data('color') || (type === 'vector' ? '#e74c3c' : '#3498db');
            var group  = buildVectorLayer(fromId, toId, label, type, color);
            if (group) {
                group.addTo(currentStoryVectorLayer);
                storyEdgeItems.push({ label: label, color: color, group: group });
            }
        });

        // regions (async, deduplicated by data-region)
        storyRegionItems = [];
        currentStoryRegionLayer = L.layerGroup().addTo(mymap);
        var regionPromises = [];
        var uniqueRegions = {}; // regionId → { color, opacity, label }
        $('[data-story-id="' + story.story_id + '"] .map-region-link').each(function() {
            var rid = $(this).data('region');
            if (!rid || uniqueRegions[rid]) return; // 去重
            uniqueRegions[rid] = {
                color:   $(this).data('color') || '#3498db',
                opacity: parseFloat($(this).data('opacity') || '0.25'),
                label:   $(this).data('label') || ''
            };
        });
        Object.keys(uniqueRegions).forEach(function(regionId) {
            var def = uniqueRegions[regionId];
            function renderRegion(geojson) {
                regionGeoJsonCache[regionId] = geojson;
                var regionLayer = L.geoJSON(geojson, {
                    style: { color: def.color, weight: 1.5, fillColor: def.color, fillOpacity: def.opacity }
                });
                if (def.label) {
                    var center = regionLayer.getBounds().getCenter();
                    L.marker(center, {
                        icon: L.divIcon({ className: '', html: '<div class="vector-label">' + def.label + '</div>', iconAnchor: [0,0] }),
                        interactive: false
                    }).addTo(currentStoryRegionLayer);
                }
                regionLayer.addTo(currentStoryRegionLayer);
                storyRegionItems.push({ label: def.label || regionId, color: def.color, layer: regionLayer });
            }
            if (regionGeoJsonCache[regionId]) {
                var d = $.Deferred(); renderRegion(regionGeoJsonCache[regionId]); d.resolve();
                regionPromises.push(d.promise());
            } else {
                var p = $.getJSON(ListmapData.assetUrl('data/regions/' + regionId + '.geojson')).done(renderRegion);
                regionPromises.push(p);
            }
        });

        var done = function() { buildLayersPanel(story.story_id); };
        if (regionPromises.length > 0) $.when.apply($, regionPromises).always(done);
        else done();
    })(ListmapData.getLandmarksByStoryId(story.story_id));

    if (fromCollection) {
        previousView = { type: 'collection', id: fromCollection.id, title: fromCollection.title };
        showPanelBackBtn(fromCollection.title, "blogGoBack()");
    } else {
        previousView = 'home';
        showPanelBackBtn(i18nText('home.backHome', '回首頁'), "blogGoBack()");
    }
    if (mapBackControl) $(mapBackControl.getContainer()).hide();

    $('#blog-welcome').hide();
    $('[data-story-id], [data-collection-id]').hide();
    var section = $('[data-story-id="' + story.story_id + '"]').show();
    injectStoryHashtags(section, story.tags);
    showStoryByline(story);
    if (story.visibility === 'internal') {
        section.find('h2').first().append('<span class="story-internal-badge">' + i18nText('badge.internal', 'Internal') + '</span>');
    }
    injectReminderButton(section, story);
    injectFieldNoteHeader(section, story);
    initScrollytelling(section.get(0));
}

function scrollyTriggerY() {
    var sc = document.getElementById('gpstory_main');
    if (sc) {
        var box = sc.getBoundingClientRect();
        return box.top + box.height * 0.35;
    }
    return window.innerHeight * 0.35;
}

function scrollyPanelAtEnd() {
    var sc = document.getElementById('gpstory_main');
    if (sc) {
        if (sc.scrollHeight <= sc.clientHeight + 4) return false;
        return sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4;
    }
    var doc = document.scrollingElement || document.documentElement;
    if (!doc || doc.scrollHeight <= window.innerHeight + 4) return false;
    return (window.scrollY || doc.scrollTop || 0) + window.innerHeight >= doc.scrollHeight - 4;
}

function parseZoomtoHref(href) {
    var m = String(href || '').match(/zoomto\(\s*\{\s*['"]lat['"]\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*['"]lng['"]\s*:\s*(-?\d+(?:\.\d+)?)\s*\}\s*(?:,\s*(\d+))?\s*\)/);
    if (!m) return null;
    return {
        lat: parseFloat(m[1]),
        lng: parseFloat(m[2]),
        zoom: m[3] || '16'
    };
}

function fallbackBlockOf(el) {
    return el.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote');
}

// Stories without .story-step: each landmark link is a step.
// A paragraph/heading with a single landmark uses that block as the trigger
// (its first — and only — landmark). Several different landmarks in one block
// each get a step, in order, so the map still advances while that paragraph
// is on screen. The same landmark repeated back-to-back does not fly again.
function collectFallbackSteps(sectionEl) {
    var anchors = sectionEl.querySelectorAll('a');
    var raw = [];
    Array.prototype.forEach.call(anchors, function(a) {
        var landmark = a.getAttribute('data-landmark');
        if (a.classList.contains('map-place-link') && landmark) {
            var zoom = a.getAttribute('data-zoom');
            raw.push({
                el: a,
                block: fallbackBlockOf(a),
                id: String(landmark),
                view: null,
                landmark: String(landmark),
                zoom: zoom || '16',
                latlng: null,
                explicit: false
            });
            return;
        }
        var zoomto = parseZoomtoHref(a.getAttribute('href'));
        if (!zoomto) return;
        raw.push({
            el: a,
            block: fallbackBlockOf(a),
            id: 'll:' + zoomto.lat + ',' + zoomto.lng,
            view: null,
            landmark: null,
            zoom: zoomto.zoom || '16',
            latlng: { lat: zoomto.lat, lng: zoomto.lng },
            explicit: false
        });
    });

    var steps = [];
    raw.forEach(function(step) {
        if (steps.length && steps[steps.length - 1].id === step.id) return;
        steps.push(step);
    });

    steps.forEach(function(step) {
        if (!step.block) return;
        var n = 0;
        for (var i = 0; i < steps.length; i++) {
            if (steps[i].block === step.block) n++;
        }
        if (n === 1) step.el = step.block;
    });
    return steps;
}

function explicitScrollySteps(sectionEl) {
    var nodes = sectionEl.querySelectorAll('.story-step[data-step-landmark], .story-step[data-step-view]');
    return Array.prototype.map.call(nodes, function(el) {
        return {
            el: el,
            id: el.getAttribute('data-step-landmark') || el.getAttribute('data-step-view'),
            view: el.getAttribute('data-step-view'),
            landmark: el.getAttribute('data-step-landmark'),
            zoom: el.getAttribute('data-step-zoom'),
            latlng: null,
            explicit: true
        };
    });
}

function flyScrollyStep(step) {
    if (!step) return;
    showScrollyLandmark(step.view === 'all' ? null : step.landmark);
    if (step.view === 'all') {
        if (currentStoryBounds && currentStoryBounds.length > 0 && typeof mymap !== 'undefined' && mymap) {
            var pad = scrollyLandmarkLayers.size ? [14, 14] : [40, 40];
            mymap.fitBounds(currentStoryBounds, { padding: pad, animate: false });
        }
        return;
    }
    if (step.landmark) {
        zoomToLandmarkId(step.landmark, step.zoom, false, true);
        return;
    }
    if (step.latlng && typeof mymap !== 'undefined' && mymap) {
        var z = parseInt(step.zoom, 10);
        if (isNaN(z) || z <= 0) z = 16;
        mymap.setView([step.latlng.lat, step.latlng.lng], z, { animate: false });
    }
}

function initScrollytelling(sectionEl) {
    stopScrollytelling();
    if (!sectionEl) return;
    currentScrollySection = sectionEl;

    var explicit = explicitScrollySteps(sectionEl);
    var steps = explicit.length ? explicit : collectFallbackSteps(sectionEl);
    if (!steps.length) {
        $('#scrolly-reach-tail').remove();
        return;
    }

    var checkSteps = function() {
        var triggerY = scrollyTriggerY();
        var active = null;
        var lineBias = 0;
        var prevTop = null;

        for (var i = 0; i < steps.length; i++) {
            var rect = steps[i].el.getBoundingClientRect();
            var top = rect.top;
            // Links that share a line (fallback paragraphs with several landmarks)
            // advance one after another as that line moves past the trigger.
            if (!steps[i].explicit && prevTop !== null && Math.abs(top - prevTop) < 3) {
                lineBias += 16;
            } else {
                lineBias = 0;
            }
            prevTop = top;
            if (top + lineBias <= triggerY) active = steps[i];
        }
        if (!active) active = steps[0];
        if (scrollyPanelAtEnd()) active = steps[steps.length - 1];
        if (!active || !active.id) return;

        if (active.explicit) {
            sectionEl.querySelectorAll('.story-step-active').forEach(function(s) {
                s.classList.remove('story-step-active');
            });
            active.el.classList.add('story-step-active');
        }

        if (active.id === currentScrollyStepId) return;
        currentScrollyStepId = active.id;
        flyScrollyStep(active);
    };

    var frame = null;
    var onScroll = function() {
        if (frame !== null) return;
        frame = window.requestAnimationFrame(function() {
            frame = null;
            checkSteps();
        });
    };

    // Short stories (and the last step of a long one) never reach a trigger
    // that sits 35% down the panel unless there is room to scroll them up.
    var ensureScrollyReach = function() {
        var sc = document.getElementById('gpstory_main');
        if (!sc || !steps.length) return;
        var tail = document.getElementById('scrolly-reach-tail');
        var tailH = tail ? tail.offsetHeight : 0;
        var last = steps[steps.length - 1].el;
        var scRect = sc.getBoundingClientRect();
        var lastRect = last.getBoundingClientRect();
        var lastTop = lastRect.top - scRect.top + sc.scrollTop;
        var needed = lastTop - sc.clientHeight * 0.35 + 8;
        var maxWithoutTail = sc.scrollHeight - tailH - sc.clientHeight;
        var want = needed - maxWithoutTail > 8 ? Math.ceil(needed - maxWithoutTail) : 0;
        if (!tail && want === 0) return;
        if (tail && Math.abs(tailH - want) < 2) return;
        if (!tail) {
            tail = document.createElement('div');
            tail.id = 'scrolly-reach-tail';
            tail.setAttribute('aria-hidden', 'true');
            sc.appendChild(tail);
        }
        tail.style.height = want + 'px';
    };

    var onLayout = function() {
        ensureScrollyReach();
        onScroll();
    };

    var panel = $('#gpstory_main');
    var images = $(sectionEl).find('img').filter(function() { return !this.complete; });
    panel.on('scroll.scrolly', onScroll);
    $(window).on('scroll.scrolly resize.scrolly', onLayout);
    images.one('load.scrolly', onLayout);
    var observer = window.ResizeObserver && new ResizeObserver(onLayout);
    if (observer && panel.length) observer.observe(panel.get(0));

    var layoutSoon = setTimeout(onLayout, 150);
    var layoutLater = setTimeout(onLayout, 700);
    cleanupScrolly = function() {
        panel.off('scroll.scrolly', onScroll);
        $(window).off('scroll.scrolly resize.scrolly', onLayout);
        images.off('load.scrolly', onLayout);
        if (observer) observer.disconnect();
        clearTimeout(layoutSoon);
        clearTimeout(layoutLater);
        if (frame !== null) window.cancelAnimationFrame(frame);
    };
}

function displayAuthor(story) {
    var raw = story && story.author ? story.author : '';
    if (window.ListmapData && ListmapData.resolveAuthor) return ListmapData.resolveAuthor(raw);
    return raw;
}

function showStoryByline(story) {
    var authorName = displayAuthor(story);
    $('#blog-story-title').hide();
    $('#blog-story-author').text(authorName);
    if (authorName) $('#blog-story-header').show();
    else $('#blog-story-header').hide();
}

function hideStoryByline() {
    $('#blog-story-author').text('');
    $('#blog-story-header').hide();
}

function injectFieldNoteHeader($section, story) {
    $section.find('.story-field-note').remove();
    var fullStory = (window.ListmapData && ListmapData.stories)
        ? ListmapData.stories().find(function(s) { return String(s.story_id) === String(story.story_id); })
        : null;
    var date = (fullStory && fullStory.created_at) || story.created_at || '';
    var where = (fullStory && fullStory.where) || story.where || '';

    var lms = ListmapData.getLandmarksByStoryId(story.story_id).table || [];
    var validLms = lms.filter(function(lm) { return !isNaN(parseFloat(lm.lat)) && !isNaN(parseFloat(lm.lng)); });
    var coordStr = '';
    if (validLms.length > 0) {
        var sumLat = 0, sumLng = 0;
        validLms.forEach(function(lm) { sumLat += parseFloat(lm.lat); sumLng += parseFloat(lm.lng); });
        var cLat = sumLat / validLms.length;
        var cLng = sumLng / validLms.length;
        var latStr = Math.abs(cLat).toFixed(4) + '°' + (cLat >= 0 ? 'N' : 'S');
        var lngStr = Math.abs(cLng).toFixed(4) + '°' + (cLng >= 0 ? 'E' : 'W');
        coordStr = latStr + ', ' + lngStr + (where ? ' · ' + where : '');
    } else if (where) {
        coordStr = where;
    }

    if (!date && !coordStr) return;

    var $note = $('<div class="story-field-note">');
    var entryLine = i18nText('field.entry', '現場筆記') + (date ? ' · ' + date : '');
    $note.append($('<span class="story-field-note-entry">').text(entryLine));
    if (coordStr) $note.append($('<span class="story-field-note-coords">').text(coordStr));

    var $h2 = $section.find('h2').first();
    if (!$h2.length) {
        $section.prepend($note);
        return;
    }
    var sectionEl = $section.get(0);
    // A cover title lives inside a positioned wrapper, not as a direct child of
    // the section. Inserting the note before that h2 would stretch the wrapper
    // and drop bottom:0 text below the photo. Place the note before the wrapper.
    if ($h2.parent().get(0) === sectionEl) {
        $h2.before($note);
        return;
    }
    var node = $h2.get(0);
    while (node.parentElement && node.parentElement !== sectionEl) {
        node = node.parentElement;
    }
    if (node && node.parentElement === sectionEl) {
        $(node).before($note);
    } else {
        $h2.before($note);
    }
}

function injectReminderButton($section, story) {
    $section.find('.story-reminder-btn').remove();
    // getStoriesIndex() strips start_date; look up the full record
    var fullStory = (window.ListmapData && ListmapData.stories)
        ? ListmapData.stories().find(function(s) { return String(s.story_id) === String(story.story_id); })
        : null;
    var startDate = (fullStory && fullStory.start_date) || story.start_date;
    if (!startDate) return;
    var tripDate = new Date(startDate);
    if (isNaN(tripDate.getTime())) return;
    var reminderDate = new Date(tripDate);
    reminderDate.setMonth(reminderDate.getMonth() - 2);
    // Only show if reminder is in the future
    if (reminderDate <= new Date()) return;

    var fmt = function(d) {
        var y = d.getFullYear();
        var m = String(d.getMonth() + 1).padStart(2, '0');
        var day = String(d.getDate()).padStart(2, '0');
        return y + m + day;
    };
    var startStr = fmt(reminderDate) + 'T090000';
    var endStr   = fmt(reminderDate) + 'T100000';
    var title    = encodeURIComponent('提醒：開始規劃「' + story.title + '」');
    var details  = encodeURIComponent('你有一篇旅遊草案待規劃，出發日：' + startDate + '\n' + window.location.origin + '/blog.html#' + story.story_id);
    var calUrl   = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
        + '&text=' + title
        + '&dates=' + startStr + '/' + endStr
        + '&details=' + details;

    var btn = $('<button class="story-reminder-btn" title="出發前2個月提醒我開始規劃">🔔 提早提醒我</button>');
    btn.on('click', function() { window.open(calUrl, '_blank'); });
    $section.find('h2').first().after(btn);
}

function injectStoryHashtags($root, rawTags) {
    if (!$root || !$root.length) return;
    $root.find('.story-hashtags').remove();
    var html = (window.ListmapData && ListmapData.hashtagsHtml)
        ? ListmapData.hashtagsHtml(rawTags)
        : '';
    if (!html) return;
    var $h2 = $root.children('h2').first();
    if ($h2.length) {
        $h2.after(html);
        return;
    }
    var $title = $root.find('.blog-article-card-title').first();
    if ($title.length) {
        $title.after(html);
        return;
    }
    $root.prepend(html);
}

function tagsForStoryId(storyId) {
    var sid = String(storyId);
    if (!window.ListmapData || !ListmapData.stories) return '';
    var story = ListmapData.stories().find(function (s) {
        return String(s.story_id) === sid;
    });
    return story ? story.tags : '';
}

function buildLayersPanel(storyId) {
    var section = $('[data-story-id="' + storyId + '"]');
    section.find('.map-layers-panel').remove();
    if (!storyMarkerItems.length && !storyEdgeItems.length && !storyRegionItems.length) return;

    var html = '<div class="map-layers-panel">';
    html += '<div class="map-layers-header">' + i18nText('layers.title', '地圖圖層') + ' <span class="map-layers-arrow">▾</span></div>';
    html += '<div class="map-layers-body">';

    if (storyMarkerItems.length) {
        html += '<div class="map-layers-group">' + i18nText('layers.landmarks', '地標') + '</div>';
        storyMarkerItems.forEach(function(item, i) {
            html += '<label class="map-layer-item"><input type="checkbox" checked data-ltype="landmark" data-idx="' + i + '"><span class="layer-dot" style="background:#27ae60"></span>' + item.name + '</label>';
        });
    }
    if (storyEdgeItems.length) {
        html += '<div class="map-layers-group">' + i18nText('layers.routes', '路線') + '</div>';
        storyEdgeItems.forEach(function(item, i) {
            html += '<label class="map-layer-item"><input type="checkbox" checked data-ltype="edge" data-idx="' + i + '"><span class="layer-dot" style="background:' + item.color + '"></span>' + item.label + '</label>';
        });
    }
    if (storyRegionItems.length) {
        html += '<div class="map-layers-group">' + i18nText('layers.regions', '區域') + '</div>';
        storyRegionItems.forEach(function(item, i) {
            html += '<label class="map-layer-item"><input type="checkbox" checked data-ltype="region" data-idx="' + i + '"><span class="layer-dot" style="background:' + item.color + '"></span>' + item.label + '</label>';
        });
    }

    html += '</div></div>';
    section.append(html);
}

// 圖層面板：折疊/展開
$(document).on('click', '.map-layers-header', function() {
    $(this).siblings('.map-layers-body').slideToggle(180);
    $(this).find('.map-layers-arrow').text(function(_, t) { return t === '▾' ? '▸' : '▾'; });
});

// 圖層面板：checkbox 控制顯示
$(document).on('change', '.map-layer-item input[type=checkbox]', function() {
    var ltype = $(this).data('ltype');
    var idx = parseInt($(this).data('idx'));
    var on = this.checked;
    if (ltype === 'landmark') {
        var item = storyMarkerItems[idx];
        if (!item) return;
        if (on) item.cluster.addLayer(item.marker);
        else item.cluster.removeLayer(item.marker);
    } else if (ltype === 'edge') {
        var item = storyEdgeItems[idx];
        if (!item) return;
        if (on) item.group.addTo(currentStoryVectorLayer);
        else currentStoryVectorLayer.removeLayer(item.group);
    } else if (ltype === 'region') {
        var item = storyRegionItems[idx];
        if (!item) return;
        if (on) item.layer.addTo(currentStoryRegionLayer);
        else currentStoryRegionLayer.removeLayer(item.layer);
    }
});

function blogGoBack() {
    clearMapLayers();
    hideStoryByline();
    $('#blog-back-btn').hide();

    if (previousView && previousView.type === 'collection') {
        var collId = previousView.id;
        previousView = 'home';
        loadCollectionById(collId);
        return;
    }

    // Permalink pages are one-story URLs; go back to the blog index.
    if (storyIdFromPathname(location.pathname)) {
        location.href = (window.ListmapData && ListmapData.assetUrl)
            ? ListmapData.assetUrl('blog.html')
            : 'blog.html';
        return;
    }

    // 回首頁
    previousView = null;
    history.replaceState(null, '', location.pathname);
    $('[data-story-id], [data-collection-id]').hide();
    $('#blog-welcome').show();
    if (mapBackControl) $(mapBackControl.getContainer()).hide();
    showIndexLayer();
    if (indexLayer) {
        var pts = indexLayer.getLayers().filter(function(l){ return l.getLatLng; }).map(function(l){ return l.getLatLng(); });
        if (pts.length === 1) mymap.setView(pts[0], 10);
        else if (pts.length > 1) mymap.fitBounds(pts, { padding: [60,60] });
    }
}

function loadCollectionById(collection_id) {
    clearMapLayers();
    hideIndexLayer();

    var data = ListmapData.getStoriesByCollection(collection_id);
    currentLandmarkLayer = L.layerGroup();
    var latlngs = [];
    data.table.forEach(function(s) {
        var lmData = ListmapData.getLandmarksByStoryId(s.story_id);
        if (!lmData.table || lmData.table.length === 0) return;
        var lm = lmData.table[0];
        var lat = parseFloat(lm.lat);
        var lng = parseFloat(lm.lng);
        if (isNaN(lat) || isNaN(lng)) return;
        latlngs.push([lat, lng]);
        var sid = s.story_id;
        var icon = L.divIcon({
            className: '',
            html: '<div class="index-marker-pin index-marker-sub"><span class="index-marker-label">' + s.title.split('｜')[0] + '</span></div>',
            iconSize: [12, 12], iconAnchor: [6, 6],
        });
        L.marker([lat, lng], { icon: icon })
            .on('click', function() { loadStoryById(sid, collection_id); })
            .addTo(currentLandmarkLayer);
    });
    currentLandmarkLayer.addTo(mymap);
    if (latlngs.length > 1) mymap.fitBounds(latlngs, { padding: [40, 40] });
    else if (latlngs.length === 1) mymap.setView(latlngs[0], 10);

    previousView = 'home';
    showPanelBackBtn(i18nText('home.backHome', '回首頁'), "blogGoBack()");
    if (mapBackControl) $(mapBackControl.getContainer()).hide();

    hideStoryByline();
    $('#blog-welcome').hide();
    $('[data-story-id], [data-collection-id]').hide();
    $('[data-collection-id="' + collection_id + '"]').show();
}

function loadStoryById(story_id, from_collection_id) {
    var pathId = storyIdFromPathname(location.pathname);
    if (pathId && String(pathId) !== String(story_id)) {
        location.href = storyPageUrl(story_id);
        return;
    }

    // Hash deep-links stay on blog.html (old bookmarks). Permalink pages keep a clean path.
    if (!pathId) {
        var newHash = from_collection_id ? story_id + '/' + from_collection_id : story_id;
        if (location.hash !== '#' + newHash) {
            history.replaceState(null, '', '#' + newHash);
        }
    }

    function proceed(fromCollection) {
        var data = ListmapData.getStoriesIndex();
        var story = data.table.find(function(s) { return String(s.story_id) === String(story_id); });
        if (story) {
            loadStory(story, fromCollection);
        } else {
            clearMapLayers();
            hideIndexLayer();
            if (fromCollection) {
                showPanelBackBtn(fromCollection.title, "blogGoBack()");
                previousView = { type: 'collection', id: fromCollection.id, title: fromCollection.title };
            } else {
                showPanelBackBtn(i18nText('home.backHome', '回首頁'), "blogGoBack()");
                previousView = 'home';
            }
            if (mapBackControl) $(mapBackControl.getContainer()).hide();
            $('#blog-welcome').hide();
            $('[data-story-id], [data-collection-id]').hide();
            var section = $('[data-story-id="' + story_id + '"]').show();
            injectStoryHashtags(section, tagsForStoryId(story_id));
            var fullStory = (ListmapData.stories ? ListmapData.stories() : []).find(function (s) {
                return String(s.story_id) === String(story_id);
            });
            showStoryByline(fullStory);
        }
    }

    if (from_collection_id) {
        var colData = ListmapData.getCollections();
        var col = colData.table.find(function(c) { return String(c.collection_id) === String(from_collection_id); });
        proceed(col ? { id: from_collection_id, title: col.title } : null);
    } else {
        proceed(null);
    }
}
