/**
 * Static CSV-compiled data for GitHub Pages (no Node /api).
 * Homepage / blog.html load data/static.json.
 * stories/<id>.html loads data/stories/<id>.json (current story only).
 */
(function (root) {
  function pageBase() {
    var doc = typeof document !== 'undefined' ? document : null;
    var marked = doc && doc.documentElement
      ? doc.documentElement.getAttribute('data-asset-base')
      : null;
    if (marked != null && marked !== '') {
      return resolveDirBase(marked);
    }
    var baseEl = doc && doc.querySelector ? doc.querySelector('base[href]') : null;
    if (baseEl) {
      var href = baseEl.getAttribute('href');
      if (href) return resolveDirBase(href);
    }
    var path = location.pathname || '/';
    if (path.endsWith('/')) return path;
    if (/\.html?$/i.test(path)) return path.replace(/\/[^/]+$/, '/');
    return path + '/';
  }

  function storyPageId() {
    var doc = typeof document !== 'undefined' ? document : null;
    var marked = doc && doc.documentElement
      ? doc.documentElement.getAttribute('data-story-page')
      : null;
    if (marked != null && String(marked).trim() !== '') return String(marked).trim();
    var path = (typeof location !== 'undefined' && location.pathname) || '';
    var m = String(path).match(/\/stories\/(\d+)\.html$/i);
    return m ? m[1] : null;
  }

  function catalogUrl() {
    var sid = storyPageId();
    if (sid) return assetUrl('data/stories/' + sid + '.json');
    return assetUrl('data/static.json');
  }

  function resolveDirBase(rel) {
    var resolved;
    try {
      resolved = new URL(rel, location.href);
    } catch (e) {
      return String(rel || '').replace(/\/?$/, '/');
    }
    var p = resolved.pathname || '/';
    if (!p.endsWith('/')) p += '/';
    return p;
  }

  function assetUrl(relPath) {
    var rel = String(relPath || '').replace(/^\//, '');
    return pageBase() + rel;
  }

  function isLocalhost() {
    var h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '';
  }

  function publicOnly(rows) {
    if (isLocalhost()) return rows;
    return (rows || []).filter(function (r) {
      return !r.visibility || r.visibility === 'public';
    });
  }

  var cache = null;
  var loadPromise = null;
  var siteConfig = { author: '' };
  var SITE_AUTHOR_TOKEN = '@site';

  function siteAuthor() {
    return siteConfig && siteConfig.author ? String(siteConfig.author).trim() : '';
  }

  function resolveAuthor(raw) {
    var author = String(raw == null ? '' : raw);
    if (author.trim() === SITE_AUTHOR_TOKEN) return siteAuthor();
    return author;
  }

  function load() {
    if (cache) {
      return $.Deferred().resolve(cache).promise();
    }
    if (loadPromise) return loadPromise;
    loadPromise = $.when(
      $.getJSON(catalogUrl()),
      $.getJSON(assetUrl('data/site-config.json'))
    ).then(function (catalogArgs, configArgs) {
      var data = catalogArgs[0];
      siteConfig = (configArgs && configArgs[0]) || { author: '' };
      cache = data || { stories: [], landmarks: [], collections: [], routes: [] };
      cache.stories = cache.stories || [];
      cache.landmarks = cache.landmarks || [];
      cache.collections = cache.collections || [];
      cache.routes = cache.routes || [];
      return cache;
    });
    return loadPromise;
  }

  function stories() {
    return publicOnly((cache && cache.stories) || []);
  }

  function allLandmarks() {
    return (cache && cache.landmarks) || [];
  }

  function landmarksByStoryId(storyId) {
    var sid = String(storyId);
    return allLandmarks().filter(function (l) {
      return String(l.story_id) === sid;
    });
  }

  function landmarkByIdForStory(landmarkId, storyId) {
    var lid = String(landmarkId);
    var pool = storyId ? landmarksByStoryId(storyId) : allLandmarks();
    return pool.find(function (l) {
      return String(l.landmark_id) === lid;
    }) || null;
  }

  function getRecentStories() {
    return { table: stories() };
  }

  function getLandmarksByStoryId(storyId) {
    return { table: landmarksByStoryId(storyId) };
  }

  function getStoriesIndex() {
    var lms = allLandmarks();
    var result = stories().map(function (s) {
      var firstLm = lms.find(function (l) {
        return String(l.story_id) === String(s.story_id) && l.lat && l.lng;
      });

      return {
        story_id: s.story_id,
        title: s.title,
        author: resolveAuthor(s.author),
        tags: s.tags,
        type: s.type,
        visibility: s.visibility || 'public',
        created_at: s.created_at || '',
        where: s.where || '',
        lat: firstLm ? firstLm.lat : null,
        lng: firstLm ? firstLm.lng : null,
      };
    }).filter(function (s) {
      return s.lat && s.lng;
    });
    return { table: result };
  }

  function getCollections() {
    var cols = publicOnly((cache && cache.collections) || []);
    var sts = stories();
    var result = cols.map(function (c) {
      var copy = {};
      Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
      copy.story_count = sts.filter(function (s) {
        return String(s.collection_id) === String(c.collection_id);
      }).length;
      return copy;
    });
    return { table: result };
  }

  function getStoriesByCollection(collectionId) {
    var cid = String(collectionId);
    return {
      table: stories().filter(function (s) {
        return String(s.collection_id) === cid;
      }),
    };
  }

  function latLngsForStory(storyId) {
    return landmarksByStoryId(storyId)
      .map(function (lm) {
        return [parseFloat(lm.lat), parseFloat(lm.lng)];
      })
      .filter(function (ll) {
        return !isNaN(ll[0]) && !isNaN(ll[1]);
      });
  }

  var ALLOWED_STORY_TAGS = ['去過', '想去', '渡假', '吃', '整理'];

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseAllowedTags(raw) {
    var allowed = {};
    ALLOWED_STORY_TAGS.forEach(function (t) { allowed[t] = true; });
    var seen = {};
    var out = [];
    String(raw || '').split(',').forEach(function (token) {
      var t = String(token || '').trim();
      if (!t || !allowed[t] || seen[t]) return;
      seen[t] = true;
      out.push(t);
    });
    return out;
  }

  function hashtagsHtml(rawTags) {
    var tags = parseAllowedTags(rawTags);
    if (!tags.length) return '';
    var inner = tags.map(function (t) {
      return '<a class="story-hashtag" href="#" data-tag="' + escapeHtml(t) + '">#' + escapeHtml(t) + '</a>';
    }).join(' ');
    return '<div class="story-hashtags">' + inner + '</div>';
  }

  $(document).on('click', 'a.story-hashtag', function (e) {
    e.preventDefault();
    e.stopPropagation();
  });

  root.ListmapData = {
    assetUrl: assetUrl,
    pageBase: pageBase,
    storyPageId: storyPageId,
    catalogUrl: catalogUrl,
    isLocalhost: isLocalhost,
    load: load,
    stories: stories,
    landmarksByStoryId: landmarksByStoryId,
    landmarkByIdForStory: landmarkByIdForStory,
    latLngsForStory: latLngsForStory,
    getRecentStories: getRecentStories,
    getLandmarksByStoryId: getLandmarksByStoryId,
    getStoriesIndex: getStoriesIndex,
    getCollections: getCollections,
    getStoriesByCollection: getStoriesByCollection,
    ALLOWED_STORY_TAGS: ALLOWED_STORY_TAGS,
    parseAllowedTags: parseAllowedTags,
    hashtagsHtml: hashtagsHtml,
    siteAuthor: siteAuthor,
    resolveAuthor: resolveAuthor,
  };
})(window);
