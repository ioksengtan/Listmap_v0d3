StoriesDict = {};
var homepageStoryLayer = null;

var HOMEPAGE_MAX_SHOWN = 8;
// Only cover files reviewed against the corresponding CREDITS.md are eligible.
var HOMEPAGE_REVIEWED_COVERS = new Set(['100154', '100246', '100248', '100252', '100257', '100274']);

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function publicHomepageStories() {
    var all = (ListmapData.stories ? ListmapData.stories() : []);
    return all.filter(function (s) {
        return s.visibility === 'public' || ListmapData.isLocalhost();
    }).sort(function (a, b) {
        return (b.created_at || '').localeCompare(a.created_at || '');
    });
}

function keepHomepageMapCovered(map) {
    // Web Mercator tiles wrap horizontally, but stop at the north and south edges.
    var world = map.getPixelWorldBounds(0);
    var south = map.unproject(world.getBottomLeft(), 0).lat;
    var north = map.unproject(world.getTopRight(), 0).lat;
    map.setMaxBounds([[south, -Infinity], [north, Infinity]]);
    function updateMinimumZoom() {
        var zoom = Math.ceil(Math.log2(map.getSize().y / world.getSize().y));
        map.setMinZoom(Math.max(0, zoom));
    }
    updateMinimumZoom();
    map.on('resize', updateMinimumZoom);
}

function homepagePointIcon(selected) {
    return L.divIcon({
        className: selected ? 'homepage-map-point homepage-map-point-selected' : 'homepage-map-point',
        iconSize: [32, 32]
    });
}

function homepageClusterIcon(cluster) {
    var count = cluster.getChildCount();
    var size = 32;
    var density = 'small';
    if (count >= 100) {
        size = 48;
        density = 'large';
    } else if (count >= 10) {
        size = 40;
        density = 'medium';
    }
    return L.divIcon({
        className: 'homepage-map-cluster homepage-map-cluster-' + density,
        html: '<span>' + count + '</span>',
        iconSize: [size, size]
    });
}

function zoomHomepageStories(ids) {
    if (typeof mymap === 'undefined' || !mymap) return;
    var latlngs = [];
    if (homepageStoryLayer) {
        mymap.removeLayer(homepageStoryLayer);
        homepageStoryLayer = null;
    }
    homepageStoryLayer = L.layerGroup().addTo(mymap);
    var cluster = L.markerClusterGroup({ iconCreateFunction: homepageClusterIcon });
    (ids || []).forEach(function (storyId) {
        ListmapData.landmarksByStoryId(storyId).forEach(function (lm) {
            var lat = parseFloat(lm.lat);
            var lng = parseFloat(lm.lng);
            if (isNaN(lat) || isNaN(lng)) return;
            latlngs.push([lat, lng]);
            L.marker([lat, lng], { icon: homepagePointIcon(false), title: lm.name })
                .bindPopup('<b>' + escapeHtml(lm.name) + '</b>' + (lm.content ? '<br>' + escapeHtml(lm.content) : ''))
                .on('popupopen', function () { this.setIcon(homepagePointIcon(true)); })
                .on('popupclose', function () { this.setIcon(homepagePointIcon(false)); })
                .addTo(cluster);
        });
    });
    cluster.addTo(homepageStoryLayer);
    if (latlngs.length === 1) {
        mymap.flyTo(latlngs[0], 14, { animate: true, duration: 0.4 });
    } else if (latlngs.length > 1) {
        mymap.fitBounds(latlngs, { padding: [40, 40] });
    }
}

function zoomHomepageStory(storyId) {
    zoomHomepageStories([storyId]);
}

function renderHomepageList() {
    var $ul = $('#maplist ul');
    if (!$ul.length) return;
    $ul.empty();
    var stories = publicHomepageStories();
    stories.forEach(function (s) {
        var name = s.title || s.story_id;
        var $li = $('<li>');
        var $cb = $('<input type="checkbox" aria-label="Toggle story on map" checked>');
        $cb.on('change', function () {
            if (this.checked) zoomHomepageStory(s.story_id);
        });
        var $link = $('<a class="story-list-link">');
        $link.attr('href', 'stories/' + s.story_id + '.html');
        $link.text(name);
        $link.on('click', function () {
            $cb.prop('checked', true);
            zoomHomepageStory(s.story_id);
        });
        $li.append($cb).append($link);
        var tagsHtml = ListmapData.hashtagsHtml(s.tags);
        if (tagsHtml) $li.append(tagsHtml);
        $ul.append($li);
        StoriesDict[s.story_id] = s;
    });
    $('#maplist').addClass('maplist-visible');
}

function homepageThumbnail(story) {
    if (!HOMEPAGE_REVIEWED_COVERS.has(String(story.story_id))) return '';
    var path = story.thumbnail || '';
    var prefix = 'images/stories/' + story.story_id + '/';
    return path.startsWith(prefix) && /^cover-[a-z0-9-]+\.jpg$/.test(path.slice(prefix.length)) ? path : '';
}

function renderVisitorStories() {
    var $container = $('#visitor-story-list');
    if (!$container.length) return;
    var stories = publicHomepageStories();
    var shown = stories.slice(0, HOMEPAGE_MAX_SHOWN);
    $container.empty();
    var translate = window.ListmapI18n ? ListmapI18n.t : function (key) {
        return {
            'visitor.previewMap': '在地圖預覽',
            'visitor.preview': '地圖',
            'visitor.imageCredits': '圖片署名',
            'visitor.homeMoreStories': '查看全部 {count} 篇故事 →'
        }[key];
    };
    shown.forEach(function (s) {
        var $card = $('<div class="visitor-story-card">');
        var $thumbnail = $('<div class="visitor-story-thumbnail visitor-story-thumbnail-missing" aria-hidden="true">');
        var $copy = $('<div class="visitor-story-copy">');
        var $link = $('<a>').attr('href', 'stories/' + s.story_id + '.html').text(s.title || s.story_id);
        $copy.append($link);
        if (s.where) {
            $copy.append($('<span class="visitor-story-where">').attr('title', s.where).text(s.where));
        }
        var thumbnail = homepageThumbnail(s);
        if (thumbnail) {
            var $credits = $('<a class="visitor-story-credits">')
                .attr('href', 'images/stories/' + s.story_id + '/CREDITS.md')
                .text(translate('visitor.imageCredits'));
            var $image = $('<img alt="" loading="lazy" decoding="async">')
                .one('error', function () {
                    $thumbnail.addClass('visitor-story-thumbnail-missing');
                    $image.remove();
                    $credits.remove();
                });
            $thumbnail.removeClass('visitor-story-thumbnail-missing').append($image);
            $copy.append($credits);
            $image.attr('src', thumbnail);
        }
        var $preview = $('<button type="button" class="visitor-story-preview">')
            .attr('aria-label', translate('visitor.previewMap') + '：' + (s.title || s.story_id))
            .text(translate('visitor.preview'));
        $preview.on('click', function () { zoomHomepageStory(s.story_id); });
        $card.append($thumbnail, $copy, $preview);
        $container.append($card);
    });
    var total = stories.length;
    if (total > 0) {
        var $more = $('<a class="visitor-stories-more" href="blog.html">')
            .text(translate('visitor.homeMoreStories').replace('{count}', total));
        $container.append($more);
    }
}

$(document).ready(function () {
    if (window.ListmapI18n) {
        ListmapI18n.init({
            onChange: function () {
                renderVisitorStories();
                if (typeof mymap !== 'undefined' && mymap && typeof mymap.invalidateSize === 'function') {
                    mymap.invalidateSize();
                }
            }
        });
    }

    if (typeof mymap === 'undefined' || !mymap) {
        initMap();
    }
    keepHomepageMapCovered(mymap);

    // 預設關閉的「區域能量」實驗圖層：只加圖層開關，打開後才讀 exp/area_energy.json。
    if (window.ListmapEnergyLayer && typeof mymap !== 'undefined' && mymap) {
        ListmapEnergyLayer.attach(mymap);
    }

    $('#explore-map-btn').on('click', function () {
        var mapEl = document.getElementById('map');
        if (mapEl && window.matchMedia('(max-width: 767.98px)').matches) {
            mapEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        if (mymap && typeof mymap.invalidateSize === 'function') mymap.invalidateSize();
    });

    ListmapData.load().done(function () {
        var stories = publicHomepageStories();
        var allIds = stories.map(function (s) { return s.story_id; });
        renderHomepageList();
        renderVisitorStories();
        zoomHomepageStories(allIds);
    }).fail(function () {
        console.error('Failed to load data/static.json');
    });
});
