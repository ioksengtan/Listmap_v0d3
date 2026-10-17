# Publish manifest

GitHub Pages for this repo is assembled by `scripts/build-site.js` into `_site/` and deployed by `.github/workflows/deploy-pages.yml`. The artifact is an allowlist. Anything not named below stays in the git repository and is not uploaded.

`_site/` is gitignored. This file is repository-only and is not part of the artifact.

Counts below are from the allowlist assembly of the current tree (493 files).

## What is published

| Path | Files | Why it is public |
| --- | ---: | --- |
| Root HTML | 7 | `index.html`, `about.html`, `blog.html`, `game.html`, `gomoku.html`, `landmark-guesser.html`, `route-challenge.html`. These are the pages linked from the public nav. |
| `sitemap.xml`, `robots.txt` | 2 | Crawler files written by `npm run compile-data`. |
| `stories/*.html` | 106 | One share page per public story that has a `blog.html` section. Numeric filenames only. |
| `css/` | 3 | `index.css`, `about.css`, `blog.css` — the stylesheets those pages link. |
| `js/` | 14 | Scripts those pages load: `about.js`, `blog.js`, `index.js`, `language.js`, `leaflet-arrowheads.js`, `leaflet.geometryutil.js`, `map-core.js`, `map.js`, `markdown.js`, `mdpp.js`, `mdppParser.js`, `static-data.js`, `ui_engine.js`, `variable_engine.js`. |
| `exp/` | 9 | Public experiment pages and the JSON they fetch: `index.html`, `footprint-map.html`, `flower-energy.html`, `map-flower.html`, `quiz-listmap.html`, `area_energy.json`, `areas.json`, `story_areas.json`, `quiz-listmap-places.json`. |
| `images/` | 236 | Story photos (107), generated Open Graph JPEGs (64), `CREDITS.md` (63), and image READMEs (`images/og/README.md`, `images/stories/100131/README.md`). Credit notices travel with the photos. |
| `img/og-default.png` | 1 | Fallback Open Graph image used by a share page that has no crop. |
| `data/static.json` | 1 | Catalog fetched by the home page, blog, games, and experiment maps. Already limited to public rows by `npm run compile-data`. |
| `data/site-config.json` | 1 | Site author display name. `js/static-data.js` fetches it with the catalog and resolves `@site`. |
| `data/stories/*.json` | 106 | Per-story payload fetched by `stories/<id>.html`. |
| `data/story-i18n.json` | 1 | English copy fetched by `js/language.js`. Keys for internal/private stories are dropped when present. |
| `data/stories.csv` | 1 | Filtered public copy. Source has 117 rows; the artifact has 115. Rows with `visibility` `internal` or `private` (stories 1001 and 1011) and soft-deleted rows are omitted. |
| `data/landmarks.csv` | 1 | Filtered public copy. Source has 494 rows; the artifact has 485. Landmarks whose `story_id` is internal/private are omitted (9 rows on stories 1001 and 1011). |
| `data/regions/tokyo_metro.geojson` | 1 | Fetched by `js/blog.js` for `data-region="tokyo_metro"` on a public story section. |
| `data/boundaries/` | 3 | `taiwan-counties.geojson` and `japan-prefectures.geojson`, fetched by `exp/footprint-map.html`, plus `README.md`, the license notice that has to stay with those files. |

`blog.html` in the artifact is not a raw copy. Sections with `data-story-id` 1001 and 1011, sections for a private collection, and HTML comments that name those story ids are removed so the internal articles are not in the page source. The copy in git is unchanged, so localhost authoring still sees them.

Directories in the artifact: 76. Top-level file counts: root 9, `css` 3, `data` 115, `exp` 9, `images` 236, `img` 1, `js` 14, `stories` 106.

## What is excluded, and why

| Excluded | Why |
| --- | --- |
| `README.md`, `SPEC.md`, `PROJECT_CONTEXT.md`, `AGENTS.md`, `CLAUDE.md`, other `docs/*.md` | Maintainer notes. Not fetched by any public page. |
| `scripts/`, `package.json`, `package-lock.json`, `package.json.bak`, `node_modules/`, `.github/` | Build tooling. The site is static in the browser. |
| `app.js`, `views/`, editor pages (`story_edit.html`, `story_*_edit.html`, `story_youtube_new.html`) | Local authoring server and forms. GitHub Pages does not run Node. |
| Legacy app pages (`stories.html`, `find_stories*.html`, `landmarks.html`, `articles.html`, `collection.html`, `collections.html`, `story.html`, `image.html`, and the `*_m.html` / vue variants) | They call `/api` or `appUrl`. Nothing in the public nav links to them. |
| Test pages (`test.html`, `test2.html`, `test_div_adj.html`, `topojson.html`, `topojson_test.html`, `sql.html`, `img/test.html`) and `test.js` / `test.css` | Fixtures, not the public site. |
| Root `listmap - stories.csv` and `listmap - landmarks.csv` | Full source exports. Public rows are already compiled into `data/static.json`. The raw files are not a runtime fetch. |
| `data/views.csv` | Visitor log, including IP addresses. Written only by the local server. |
| `data/collections.csv`, `data/routes.csv` | Not fetched by the static pages. Public collections and routes are inside `data/static.json`. `collections.csv` contains private collection 3 (台灣好書地圖), which is left out of the artifact. |
| `data/regions/us_states.geojson` | Referenced only by internal story 1011, whose section is removed from published HTML. |
| `stories/heidelberg/` | Image for internal story 1001, not a share page. |
| `img/` except `img/og-default.png` | Icons, PSD sources, and `img/heidelberg.PNG` are not referenced by the published pages. The Heidelberg image was only inside the internal story section. |
| `countries.json`, `gemeenten2017.topojson`, root icons, `App.vue`, Python/geo helper scripts, `json_list_coord*` | Used by old demos or local tools, not by the pages in the allowlist. |

Runtime fetches were taken from `src`, `href`, `fetch`, `$.getJSON`, and `assetUrl(...)` in `index.html`, `blog.html`, `about.html`, the games, `stories/*.html`, `exp/*.html`, and the scripts those pages load. The home page and blog load `data/static.json` and `data/site-config.json` (the `@site` display name). A story page loads `data/stories/<id>.json` and the same config. `js/language.js` loads `data/story-i18n.json`. `js/blog.js` loads `data/regions/<id>.geojson` for each `data-region` in the published HTML. `exp/footprint-map.html` loads the two boundary GeoJSON files and `data/static.json`. The flower pages load `exp/area_energy.json`. The quiz loads `exp/quiz-listmap-places.json`.

## Check

`node scripts/verify-site.js` runs in the Pages workflow after `_site/` is assembled. It fails the build when any of the following is true:

- `_site` contains root `README.md`, `SPEC.md`, `PROJECT_CONTEXT.md`, `AGENTS.md`, `scripts/`, `package.json`, `package-lock.json`, `node_modules/`, `.github/`, `docs/`, a root CSV, or a `listmap - *.csv` file. `README.md` is also rejected anywhere except the image credit notes under `images/` and the boundary license note `data/boundaries/README.md`.
- Published `data/stories.csv`, `data/landmarks.csv`, `data/static.json`, or `blog.html` still contains an `internal` or `private` story (or a landmark that belongs to one).
- A local `href`, `src`, `fetch`, `$.getJSON`, or `assetUrl` path in published `index.html`, `about.html`, `blog.html`, the game pages, `stories/*.html`, `exp/*.html`, or their JS resolves to a file that is not in `_site`. Same-site `og:image` URLs and `data-region` GeoJSON files are included. Each `stories/<id>.html` must have `data/stories/<id>.json`. `data/site-config.json` is required because `js/static-data.js` fetches it.
- Any published text file (HTML, JS, JSON, CSV, XML, CSS, SVG, Markdown, YAML, GeoJSON) contains `Yu-Sheng`, case-insensitive.
- Headless Chrome cannot load the home page (story cards, Leaflet map, `data/static.json`) or story pages 100174, 100158, and 100156 (section, map, that story's JSON, and every local image in the section).

## After merge

The workflow deploys only when GitHub Pages is set to build from Actions. In the repository settings, open **Settings > Pages > Build and deployment > Source** and choose **GitHub Actions**. This change does not switch that setting by itself.
