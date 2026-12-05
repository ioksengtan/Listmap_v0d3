# Listmap — Application Specification

## Project Description

Listmap is a single-user geo-story platform that serves two purposes: a **personal knowledge base** and a **public sharing tool**. The owner curates stories — YouTube videos, blog articles, books, podcasts, and images — each linked to one or more GPS landmarks on an interactive map. Stories can be grouped into **Collections** (ordered storybooks with a theme or narrative). Visitors can browse the owner's stories, filter by keyword, tag, or author, and explore content geographically — discovering what stories are attached to places near them.

The core idea: most content platforms organize by topic or author, but ignore *where* content is set. Listmap fills that gap by making place a first-class dimension for organizing and discovering knowledge.

---

## Scope Decision

**Single-user for now.** There is one owner who creates and edits content. The public can browse and explore but cannot add or edit stories. No authentication is required for visitors. This keeps the architecture simple and avoids the complexity of multi-user accounts, permissions, and moderation.

---

## Data Model

### Collections
A named, ordered group of stories — like a playlist on a map. Used to build thematic or narrative storybooks (e.g. "My Kyushu Trip", "Books set in Taiwan").

| Field | Description |
|-------|-------------|
| collection_id | Unique identifier |
| title | Name of the collection |
| description | Short description or narrative intro |
| cover_image | Cover image path |
| visibility | `public`（對外公開）、`internal`（僅 localhost）、`private`（僅 localhost，同 internal） |
| created_at | Creation date |

### Stories
A single piece of content tied to one or more locations.

| Field | Description |
|-------|-------------|
| story_id | Unique identifier |
| collection_id | References the parent collection (optional) |
| title | Title of the story |
| type | Content type: `youtube`, `blog`, `book`, `podcast`, `image` |
| link | URL to the content |
| author | Author / creator name |
| what | Short label for the content type (e.g. "Video", "Article") |
| where | Human-readable location name (e.g. "Taipei", "Kyushu") |
| avatar | Author avatar image path |
| tags | Comma-separated tags |
| thumbnail | Thumbnail image path |
| visibility | `public`（對外公開，預設）、`internal`（僅 localhost 可見） |
| contributor | Optional: which tool/agent authored this row (e.g. `cursor`, `claude-sonnet-5`). Blank means unspecified / predates this field. Not used for uniqueness — see "Picking a new story_id / landmark_id" below for how collisions are actually avoided. |

### Landmarks
GPS points that belong to a story.

| Field | Description |
|-------|-------------|
| landmark_id | Unique identifier |
| story_id | References the parent story |
| name | Name of the location |
| lat | Latitude |
| lng | Longitude |
| content | Description of the landmark |
| link | Optional URL for more info |
| contributor | Optional, same meaning as the Stories field above |

### Hierarchy
```
Collection (storybook)
  └── Stories (ordered, themed)
        └── Landmarks (GPS points on the map)
```

---

## User Stories

### Browsing (public)
- As a visitor, I want to see a list of recent stories on the map so I can browse what content is available
- As a visitor, I want to click a story and see its landmarks appear on the map so I know where it takes place
- As a visitor, I want to click a landmark on the map and see its name and description
- As a visitor, I want to explore stories near a location on the map so I can discover content relevant to where I am or plan to go

### Collections / Storybooks (public)
- As a visitor, I want to browse collections so I can read stories grouped by theme or narrative
- As a visitor, I want to follow a collection's stories in sequence on the map so I can experience a geographic narrative

### Searching & Filtering (public)
- As a visitor, I want to search stories by keyword so I can find content about a topic
- As a visitor, I want to filter stories by tag so I can find stories in the same category
- As a visitor, I want to filter stories by author so I can find content from a specific creator

### Content Types (public)
- As a visitor, I want to watch a YouTube story alongside its map so I can follow along geographically
- As a visitor, I want to read a blog or webpage story while seeing its locations on the map
- As a visitor, I want to see where a book or podcast is set on the map

### Authoring (owner only)
- As the owner, I want to quickly add a new story by pasting a URL and have the title and thumbnail auto-filled
- As the owner, I want to add landmarks to a story by clicking on the map or entering coordinates
- As the owner, I want to edit an existing story's title, type, link, tags, and landmarks
- As the owner, I want to drag landmarks on the map to adjust their position
- As the owner, I want to create a collection and add stories to it in a chosen order
- As the owner, I want to mark a collection as private so it is only visible to me

### Fullscreen Map View (public)
- As a visitor, I want to view all stories in a fullscreen map so I can explore geographically without distractions

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Node.js + Express |
| Templating | EJS |
| Database | CSV files (`data/stories.csv`, `data/landmarks.csv`) → migrate to SQLite when ready |
| Map | Leaflet.js + Mapbox tiles |
| Frontend | jQuery, Bootstrap 5, Vue 2 |
| Marker clustering | Leaflet.markercluster |

---

## API Endpoints

| Command | Method | Description |
|---------|--------|-------------|
| `getRecentStories` | GET `/api` | Returns all stories |
| `get_landmarks_by_story_id` | GET `/api` | Returns landmarks for a given `story_id` |
| `sql_get_stories_by_keyword` | GET `/api` | Filters stories by keyword (title, what, where) |
| `sql_get_stories_by_author` | GET `/api` | Filters stories by author name |
| `sql_get_stories_by_tag` | GET `/api` | Filters stories by tag |

---

## Pages

| Page | File | Description |
|------|------|-------------|
| Home | `index.html` | Landing page with map and story list |
| Stories | `stories.html` | Full list of all stories |
| Find Stories | `find_stories.html` | Search and filter stories |
| Find Stories (fullscreen) | `find_stories_fullscreen_map.html` | Fullscreen map view with story list |
| Story view | `story.html` | Individual story with map |
| Story edit | `story_edit.html` | Edit an existing story and its landmarks |
| New YouTube story | `story_youtube_new.html` | Add a new YouTube story |
| Edit YouTube story | `story_youtube_edit.html` | Edit a YouTube story |
| Edit webpage story | `story_webpage_edit.html` | Edit a blog/webpage story |
| Edit image story | `story_image_edit.html` | Edit an image story |
| Landmarks | `landmarks.html` | Browse landmarks |
| Blog | `blog.html` | Blog view |
| About | `about.html` | About page |

---

## Article HTML Authoring Syntax

Blog articles are written as `<section data-story-id="XXXX">` blocks inside `blog.html`. The following HTML patterns have special meaning and affect the interactive map.

### IDs

| Type | Format | Example |
|------|--------|---------|
| Story | `S` + story_id | `S1003` |
| Collection | `C` + collection_id | `C101` |
| Landmark | landmark_id (integer) | `211` |

All IDs are defined in `data/stories.csv`, `data/collections.csv`, and `data/landmarks.csv`.

**Picking a new story_id / landmark_id:** content is authored by more than one AI tool working in separate git branches (e.g. Cursor, Claude Code, and potentially other content providers in the future), each computing "current max id + 1" from its own checkout. Two branches that each append a new row with the same id merge cleanly as far as git is concerned — a CSV append is just two new lines, not a conflict — so the collision produces a **silently duplicated id**, not a merge error. `npm test` (and CI, `.github/workflows/check-ids.yml`) now runs `scripts/check-unique-ids.js`, which fails loudly on any duplicate `story_id`/`landmark_id` in `data/stories.csv` / `data/landmarks.csv` — but that only catches it once someone opens a PR, and doesn't stop two agents from independently drafting the same id in the meantime.

**Primary method — reserve via a GitHub Issue before drafting.** GitHub's own issue/PR numbering is already a centrally-serialized, collision-free counter for this repo (two issues created at the same instant never get the same number, even across different tools with no coordination between them) — no new service to build or host, no shared counter file to maintain.

1. Before starting a new story, open an issue: `gh issue create --title "Reserve: <working title>"` (or the equivalent GitHub API call for tools without `gh`).
2. Use the returned issue number `N` to compute `story_id = 100000 + N`.
3. Draft the story under that id. In the PR description, write `Closes #N` so the reservation issue closes automatically on merge.
4. **Landmarks belonging to that story derive their ids from the same issue number `N` — never from "current max in `data/landmarks.csv` + 1".** Compute `landmark_block_start = 200000 + N * 50`; that story's landmarks get ids `landmark_block_start` through `landmark_block_start + 49` (50 slots — use as many or as few as the story needs, low-to-high, and leave the rest unused). Because `N` is already unique (same atomic counter as `story_id`), every story's 50-slot block is automatically disjoint from every other story's block, with zero coordination and without ever reading what any other session has already written. Do this even for a solo, uncontested-feeling session — the whole point is that no one has to check.

   *(This replaces an earlier version of this rule that told landmarks to keep incrementing within the shared 100000+ lane, on the theory that a plain counter was "already disjoint." It wasn't: multiple concurrent sessions each computed their own "current max + 1" from the same stale CSV snapshot, repeatedly picked the same next id, and had to renumber and re-merge after the fact — it happened three times in one session on 2026-09-24 alone. The per-story block above removes the shared counter entirely, so there's nothing left to race on. Landmark ids already assigned under the old scheme — anything below 200000 — are left as-is; only new reservations use the 200000+ block scheme.)*

This has a useful side effect: the repo's open-issues list becomes a live view of "what's currently being drafted, by whom" — a lightweight content-tracking board that costs nothing extra to maintain, and scales to any number of future content providers without anyone needing to hand out a new numeric range or letter code each time one joins.

**Fallback — disjoint numeric lanes**, for when opening an issue isn't practical (offline edits, a tool without repo write access), or as the historical basis for ids assigned before this convention existed:

| Range | Reserved for |
|-------|--------------|
| below 5000 | existing convention (Cursor / manually authored) — continue incrementing from the current max as before, for both `story_id` and `landmark_id` |
| 100000+ | `story_id` under the issue-reservation scheme (`100000 + N`). Also the legacy home for `landmark_id`s assigned before the per-story block scheme existed (see below) — those are left as-is, not migrated. |
| 200000+ | `landmark_id` under the issue-reservation scheme — per-story blocks of 50, `200000 + N * 50` through `+ 49` (step 4 above). If no issue can be reserved (offline, no repo write access), fall back to flat-incrementing from the current max **within 200000+** rather than 100000+, and accept the same collision risk the old flat scheme had — this fallback is a last resort, not the default. |

The gap between the lanes is deliberately wide and left unused: at the growth rate observed in the first weeks of this convention (~7 stories / 4 days, ~4–6 landmarks per story), a flat-incrementing lane could plausibly climb ~8–10/day — a number with no headroom margin isn't a safe boundary. Each floor (5000, 100000, 200000) gives decades of runway at that pace with zero ongoing cost, since these are plain integers with no format constraint. If any lane ever does approach its ceiling, raising it further is a one-line edit here — it doesn't require renumbering anything already assigned, only shifts where the *next* id starts.

`scripts/check-unique-ids.js` remains the backstop for the rare case any of this still produces a collision.

**Why not encode the authoring tool into the id itself** (e.g. a letter prefix/suffix like `SC1052`, or reusing the display convention as a literal id): `js/blog.js` hardcodes two `/^\d+$/`-style checks — one gates whether `blog.html#XXXX` auto-loads a story from the URL hash (`loadStoryById`), the other gates the visibility/internal-badge logic for the `#blog-welcome` story-card grid. Both assume `story_id` is pure digits; a non-numeric id silently fails to route or silently skips that visibility check, with no error. Making ids alphanumeric would require patching both first and re-testing every existing link. Since attribution and uniqueness are different concerns, they're solved separately instead: uniqueness stays numeric-lane-based (above), and attribution goes in the plain `contributor` column on `data/stories.csv` / `data/landmarks.csv` (e.g. `cursor`, `claude-sonnet-5`) — human-readable, filterable, and it costs nothing to add a value for a new tool later (no letter to reserve, no code to touch). Note also: the `S`/`C` you see in prose ("S1024", "C101") is a display label written by hand in article text — it is never the literal `story_id`/`collection_id` value used by `data-story-id`, the URL hash, or the CSV column, which is precisely why those `/^\d+$/` checks have held up so far.

(S5000/landmark 5001–5014, the first content assigned under this convention, predates the 100000 floor and is left as-is — moving already-assigned ids would be pure churn for no benefit. Only new ids need to follow the 100000+ floor.)

**Working directory isolation for concurrent sessions.** The id-reservation scheme above solves *id* collisions across branches, but it doesn't solve a different problem: two AI sessions editing the *same local checkout* at the same time. This actually happened (2026-09-12) — two Claude Code sessions were both authoring stories directly in this checkout, and one session's `git commit` (without staging specific files) swept up the other session's still-in-progress, uncommitted edits into its own commit. The content happened to be correct, but it was luck, not design: a `git add -A`/`git commit -a` at the wrong moment can also commit a half-written article, or a `git checkout`/`reset` run by one session can discard the other's uncommitted work outright.

**Rule: each concurrent authoring session must work in its own git worktree, not the shared primary checkout.** A worktree gives a session its own working-directory files while still sharing the same `.git` history, so `git commit -a` in one worktree cannot touch another worktree's uncommitted changes. Practically:
- In Claude Code, use the `EnterWorktree` tool at the start of a session that will author content here (creates an isolated worktree under `.claude/worktrees/`, branched from `origin/master`).
- Draft, run `npm test` / `npm run compile-data`, and commit inside that worktree as normal.
- Merge back by pushing the worktree's branch and merging/fast-forwarding into `master` (or opening a PR), same as any other branch — this doesn't change the id-reservation workflow above, which already assumes separate branches.
- The primary checkout (this directory) should be treated as a human-facing working copy, not a second concurrent authoring session.

---

### Landmark zoom link

Clicking zooms the map to that landmark's coordinates.

```html
<a href="javascript:zoomto({'lat': LAT, 'lng': LNG}, ZOOM_LEVEL)">地名</a>
```

**Example:**
```html
<a href="javascript:zoomto({'lat':35.2519,'lng':139.0217},16)">強羅公園</a>
```

---

### Map edge link (`map-vector-link`)

Draws a line or arrow between two landmarks on the map. The edge is **rendered automatically when the story loads**. Clicking the link zooms the map to that edge.

```html
<a class="map-vector-link"
   data-from="LANDMARK_ID"
   data-to="LANDMARK_ID"
   data-type="vector|line"
   data-color="#rrggbb"
   data-label="顯示文字"
   href="#">連結文字</a>
```

| Attribute | Required | Default | Description |
|-----------|----------|---------|-------------|
| `data-from` | ✓ | — | Starting landmark ID |
| `data-to` | ✓ | — | Ending landmark ID |
| `data-type` | | `vector` | `vector` = arrow at end; `line` = no arrow |
| `data-color` | | vector=`#e74c3c`, line=`#3498db` | Line color (hex) |
| `data-label` | | _(none)_ | Text shown at midpoint of line |

**Vector example** (with arrow, default red):
```html
<a class="map-vector-link" data-from="211" data-to="212" data-label="約5公里" href="#">強羅公園移動到箱根神社</a>
```

**Line example** (no arrow, custom color — e.g. metro line):
```html
<a class="map-vector-link" data-from="271" data-to="270" data-type="line" data-color="#e30012" data-label="京急線 約35分" href="#">京急線至新宿</a>
```

**When Claude adds an edge:** always add the `map-vector-link` as hypertext on a natural phrase in the article body (not as a standalone button). The landmark IDs in `data-from` and `data-to` must exist in `data/landmarks.csv` for the current story.

---

### Map region link (`map-region-link`)

Renders a shaded GeoJSON polygon on the map when the story loads. Clicking zooms to the region bounds.

```html
<a class="map-region-link"
   data-region="REGION_ID"
   data-color="#rrggbb"
   data-opacity="0.25"
   data-label="顯示文字"
   href="#">地區名稱</a>
```

| Attribute | Required | Default | Description |
|-----------|----------|---------|-------------|
| `data-region` | ✓ | — | GeoJSON filename (without `.geojson`) in `data/regions/` |
| `data-color` | | `#3498db` | Fill and border color |
| `data-opacity` | | `0.25` | Fill opacity (0–1) |
| `data-label` | | _(none)_ | Text label at region centroid |

**GeoJSON files** are stored in `data/regions/REGION_ID.geojson`. Use [geojson.io](https://geojson.io) to draw custom shapes and export.

**Example:**
```html
<a class="map-region-link" data-region="tokyo_metro" data-color="#e74c3c" data-opacity="0.15" data-label="東京都" href="#">東京都</a>
```

**When Claude adds a region:** place the link on the natural geographic name in the article text. The `data-region` file must exist in `data/regions/`. If the GeoJSON doesn't exist yet, note it needs to be created.

---

### Scrollytelling step (`story-step`)

Enables scroll-driven camera transitions on the map. As the visitor scrolls through the story in `blog.html`, crossing into a `.story-step` block smoothly triggers `mymap.flyTo()` to the landmark (or flies out to overview) and activates that section.

```html
<!-- Fly to a landmark -->
<div class="story-step" data-step-landmark="LANDMARK_ID" data-step-zoom="ZOOM">
  <h4>章節標題</h4>
  <p>章節內文...</p>
</div>

<!-- Fly to story overview -->
<div class="story-step" data-step-view="all">
  <h4>行程總覽</h4>
  <p>總覽內文...</p>
</div>
```

| Attribute | Required | Default | Description |
|-----------|----------|---------|-------------|
| `data-step-landmark` | Optional | — | Landmark ID to fly to and display popup |
| `data-step-zoom` | Optional | `15` | Map zoom level when flying to landmark |
| `data-step-view` | Optional | — | Set to `"all"` to fly back to full story bounds overview |

**Guidelines:**
- **Opt-in**: Use this on narrative-driven long stories (e.g. S100032). Short stories without `.story-step` keep standard click-to-zoom behavior.
- Wrap natural narrative chapters or major stops with `.story-step`.
- Does not interrupt manual user panning within the same step.

---

### Timeline field（時間軸欄位）and timeline mode（時間軸模式）

Any story can optionally be read along time, like 《大稻埕沿時間》 (S100329): the map shows only the places and ranges that exist in the year of the section being read. It is opt-in per story; **a story without timeline data is not changed at all** (see "Guarantee" below).

**Where the data lives**

| What | Where |
|------|-------|
| Section texts and their narrative year | `blog.html`, inside the story's `<section data-story-id>`: `<div class="story-step" data-step-year="…">` |
| Existence and status of each place / range by year, sources | `data/timelines/<story_id>.json` |
| Compiled copy the page reads | `data/stories/<story_id>.json`, key `timeline` (written by `npm run compile-data`; never edit by hand) |

**Sections** keep the usual `story-step` attributes (`data-step-landmark` + `data-step-zoom`, or `data-step-view="all"`) and add `data-step-year`:

```html
<div class="story-step" data-step-year="start" data-step-view="all">…</div>
<div class="story-step" data-step-year="1859" data-step-landmark="216451" data-step-zoom="17">…</div>
<div class="story-step" data-step-year="present" data-step-view="all">…</div>
```

`data-step-year` is `start` (introduction, shows no points), a year, or `present`. Every `data-step-year` section of a story needs its `data/timelines/<story_id>.json`, and the file's `ticks` must list the same values in the same order (compile and `scripts/test-story-timeline.js` fail otherwise).

**`data/timelines/<story_id>.json`**

| Key | Required | Description |
|-----|----------|-------------|
| `story_id` | ✓ | Same as the file name |
| `default_mode` | | `"timeline"` = the story page opens in timeline mode; leave out = opens in the usual mode (the switch is still there) |
| `ticks` | ✓ | Timeline order, e.g. `["start", 1859, 1908, 1977, 1982, 1985, 2000, "present"]`; strictly increasing (`start` < years < `present`); equal to the sections' `data-step-year`. Spacing on the slider is by section, not proportional to years |
| `statuses` | ✓ | `{status: 中文標籤}` shown in the "這一年地圖上的地點與路段" list. Point statuses: `present` 存在, `demolished` 已拆除, `rebuilding` 已拆除，改建中, `reopened` 新大樓開業, `unknown` 年代未知; range statuses may add their own (S100329: `planned` 拓寬計畫中, `preserved` 保存後). `rebuilding` / `demolished` draw dashed, everything else solid |
| `sources` | ✓ | `{key: {title, used_for, url, checked_at: "YYYY-MM-DD", …}}`. Every `source`, `founded_source`, `geometry_source` and `extent_source` key used elsewhere must be here. Cite the sources on the page too (footer) |
| `points` | ✓ | `[{id, landmark, name, states, founded?, founded_source?, founded_note?}]`. `landmark` is a `landmark_id` of this story. `id` is unique in the file; one landmark may have several logical points (S100329: `216450-1908` original market and `216450-1985` rebuilt complex, same coordinate) |
| `ranges` | | `[{id, name, geometry, states, geometry_source, license, license_url?, retrieved_at, processing?, …}]`. `geometry` is GeoJSON `LineString`, `MultiLineString`, `Polygon` or `MultiPolygon` (`[lng, lat]`). Only verifiable sources (e.g. OpenStreetMap ways, credited under ODbL); **never national or political boundaries**, and never shapes guessed from a text description |

`states` (points and ranges): `[{from, to?, status, label, source}]`. `from` is inclusive, `to` exclusive and optional (open-ended); `from` may be a year, `start` or `present` (`present` = only in the "now" section). States are in time order and must not overlap. A place whose founding year cannot be verified starts at the first year a source supports (or `present`), so it never appears in earlier sections as if it had always been there.

Example (abridged from `data/timelines/100329.json`):

```json
{
  "story_id": "100329",
  "default_mode": "timeline",
  "ticks": ["start", 1859, 1908, 1977, 1982, 1985, 2000, "present"],
  "statuses": { "present": "存在", "rebuilding": "已拆除，改建中", "reopened": "新大樓開業", "planned": "拓寬計畫中", "preserved": "保存後" },
  "sources": {
    "market": { "title": "臺北市市場處：臺北市公有永樂市場", "used_for": "1908、1982、1985 年", "url": "https://www.tcma.gov.taipei/…", "checked_at": "2026-11-29" }
  },
  "points": [
    { "id": "216450-1908", "landmark": "216450", "name": "永樂市場（原市場）", "states": [
      { "from": 1908, "to": 1982, "status": "present", "label": "原市場（1908 年成立）", "source": "market" },
      { "from": 1982, "to": 1985, "status": "rebuilding", "label": "原市場 1982 年拆除，改建中", "source": "market" } ] },
    { "id": "216450-1985", "landmark": "216450", "name": "永樂市場（改建綜合大樓）", "states": [
      { "from": 1985, "status": "reopened", "label": "改建綜合大樓（1985 年開業）", "source": "market" } ] }
  ],
  "ranges": [
    { "id": "dihua-section-1", "name": "迪化街一段路段", "geometry": { "type": "LineString", "coordinates": [[121.510257, 25.053766], "…"] },
      "geometry_source": "osm", "license": "Open Database License (ODbL) 1.0", "retrieved_at": "2026-11-29T18:14:00+08:00",
      "states": [ { "from": 1977, "to": 2000, "status": "planned", "label": "…", "source": "district" },
                  { "from": 2000, "status": "preserved", "label": "保存後的路段", "source": "district" } ] }
  ]
}
```

**On the story page** (`stories/<story_id>.html` only):

- A 「時間軸模式」 bar right under the map: the map and the bar share the map column (wide screens: the left column, map on top and bar below, together filling the column's height; phones: map, then bar, then the text). The text column starts with the story itself. On: the bar holds the switch, the year, a slider, one tick button per section, "這一年地圖上的地點與路段", and 「固定視角」, and the map gets shorter to make room. The usual markers, edges and scrollytelling are put aside; the map shows only what exists in the active section's year. Scrolling the text moves the timeline; the slider and ticks scroll to the section. 固定視角 (off by default, stored in `localStorage` under `listmap-story-timeline-fixed-view`) frames every point and range once and stops the map from moving. Off: the bar shrinks back to the switch (still under the map, which grows back) and the usual story behaviour (markers, scrollytelling) returns. The layout lives in `css/story-timeline.css` (wrapper `#story-timeline-map-col`); the shared `#map` / `.map-split` rules in `css/blog.css` and `css/map-split.css` are not changed for it.
- URL: `?timeline=1` opens in timeline mode, `?timeline=0` in the usual mode; without the parameter `default_mode` decides.
- Map / text proportions are the story-page ones (`css/blog.css`, same as `css/map-split.css`); buttons, slider and ticks are at least 44px tall; nothing scrolls sideways at 390px.
- On the hub (`blog.html`), opening a timeline story (card, index pin or `blog.html#<id>`) goes to its story page, since timeline mode lives there (`js/story-timeline-hub.js`).
- Code: `js/story-timeline-core.js` (shared with `exp/timeline-map.html`), `js/story-timeline.js`, `css/story-timeline.css`; validation in `scripts/story-timeline-data.js`.

**Adding a timeline to a story**

1. Write the sections in `blog.html` with `data-step-year` (plus `data-step-landmark`/`data-step-zoom` or `data-step-view="all"`), using only years a source supports.
2. Create `data/timelines/<story_id>.json` as above: `ticks` equal to the sections, every `source` key in `sources`, landmarks of this story only, ranges only from verifiable geometry with licence and retrieval date. Cite the same sources in the story's footer.
3. `npm run compile-data` (fails loudly on any format problem), then `npm run build:site` and `npm test` (`scripts/test-story-timeline.js` checks the format for every file in `data/timelines/`).

**Guarantee for stories without timeline data.** `blog.html` loads `js/story-timeline-hub.js` between `<!-- story-timeline:hub-start … -->` and `<!-- story-timeline:hub-end -->`; `scripts/compile-story-pages.js` removes that block from every story page, and only for stories with `data/timelines/<id>.json` puts the three timeline assets in its place and adds `timeline` to `data/stories/<id>.json`. So a story without a timeline file compiles to exactly the same `stories/<id>.html` and `data/stories/<id>.json` as before: no switch, no extra DOM, no extra script. `scripts/test-story-timeline.js` checks this byte for byte against `origin/master`, and in Chromium on stories without timeline data. Generated pages are a pure function of `blog.html` and the CSVs: after merging other branches that touch every page (e.g. site-wide analytics), re-run `npm run compile-data` rather than hand-merging `stories/*.html`.


---

## Future Considerations
- Migrate CSV storage to SQLite for better querying and write support
- Auto-fill story metadata (title, thumbnail, author) from a pasted URL
- "Nearby" discovery — show stories within X km of a map position
- Mobile-friendly layout for on-the-go exploration
- Export a collection as a shareable map link

### Region overlay (`map-region-link`) — planned

Allow articles to reference and highlight geographic regions (modern administrative boundaries or historical territories) on the interactive map. Similar to `map-vector-link`, clicking or loading the story renders the region as a shaded polygon.

**Intended syntax:**
```html
<a class="map-region-link" data-region="REGION_ID" data-color="#rrggbb" data-opacity="0.3" data-label="唐朝版圖" href="#">唐朝版圖</a>
```

**Implementation plan:**
- Region shapes stored as GeoJSON in `data/regions/REGION_ID.geojson`
- Rendered via `L.geoJSON()` with configurable fill color and opacity
- Same load-on-story-open behavior as `map-vector-link`
- Click zooms to region bounds

**Data sources:**
- Modern admin boundaries: Natural Earth, OpenStreetMap (via geoBoundaries)
- Historical territories: World Historical Gazetteer, custom-drawn GeoJSON
- Custom areas: draw with geojson.io, export as `.geojson` and place in `data/regions/`
