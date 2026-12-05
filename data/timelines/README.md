# data/timelines

Timeline data for stories that can be read in timeline mode (時間軸模式). `npm run compile-data` checks each `<story_id>.json` and merges it into `data/stories/<story_id>.json` under the key `timeline`; the story page `stories/<story_id>.html` then gets the timeline switch. Stories without a file here are not changed.

這個資料夾放可切換「時間軸模式」的故事年代資料；沒有檔案的故事完全不受影響。

## 100329 大稻埕沿時間

Moved from the experiment page `exp/timeline-map.html` (data `exp/timeline-map-data/points.json`). Landmark ids 207700–207703 (story 100154) became 216450–216453 (story 100329); years, statuses, labels, sources and the range geometry are unchanged.

- Points: each has `states` with `from` (inclusive), optional `to` (exclusive), `status`, `label` and a `source` key. `start` (the introduction) shows no points; `from: "present"` means the point only appears in the “now” section.
- Yongle Market has two logical points at the same landmark 216450: `216450-1908` (original market, demolished 1982) and `216450-1985` (rebuilt complex, opened 1985).
- Status values: `present` 存在, `demolished` 已拆除, `rebuilding` 已拆除，改建中, `reopened` 新大樓開業, `unknown` 年代未知, and for ranges `planned` 拓寬計畫中, `preserved` 保存後.

### Range: 迪化街一段 (Dihua Street Section 1)

- **What is drawn**: the road centerline of the whole of Dihua Street Section 1, from Nanjing West Road (south end) to Minquan West Road (north end). It is a centerline only: not the road width, not a 20 m widening corridor, and not the boundary of the 大稻埕歷史風貌特定專用區.
- **Years**: shown from 1977 to the present. 1977–1999 label 「拓寬計畫中的路段（1977 年劃設；不是街道創建年）」; from 2000 「保存後的路段」. The street is not hidden after 2000 and is never dashed, because it was not demolished. The event years come from the `district` and `plan` sources below, not from the street-grade table. 1977 is a planning event, not the year the street was built.
- **Official start and end (道路起迄)**: 臺北市政府《臺北市房屋街路等級調整率表》附表 7 lists Section 1 as 南京西路—民生西路, 民生西路—涼州街, 涼州街—民權西路, and Section 2 from 民權西路. Full address: https://www-ws.gov.taipei/Download.ashx?icon=..pdf&n=6ZmE6KGoNy3kv67oqILoh7rljJfluILmiL%2FlsYvooZfot6%2FnrYnntJroqr%2FmlbTnjofooagucGRm&u=LzAwMS9VcGxvYWQvMzM2L3JlbGZpbGUvMTYwMTYvMTAzMzU0L2NlNmY3ZjNlLWU5NGYtNDg0NC05MTA2LTAwN2UyY2I1MjJhNC5wZGY%3D
- **Not the pedestrian zone**: the Urban Development Department notice on the Dihua Street pedestrian zone (https://udd.gov.taipei/QA/announcement/a0b4c27) covers 迪化街一段（南京西路至民生西路）. That is a traffic-management zone, not the extent of Section 1, so Minsheng West Road is **not** used as the north end.
- **Geometry**: OpenStreetMap, © OpenStreetMap contributors, licensed under the Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/ (see also https://www.openstreetmap.org/copyright). Ways, south to north, all tagged `name=迪化街一段`, `highway=residential`: 1274537823 (v2), 1274537831 (v3), 1274538025 (v3), 60730645 (v29), 201280865 (v14). Retrieved 2026-11-29 18:14 Asia/Taipei from `https://api.openstreetmap.org/api/0.6/way/{id}/full`.
- **Processing**: the five ways were ordered south to north and joined at their shared end nodes into one `LineString` (each shared node kept once, 34 vertices). No vertices were added, removed or moved, nothing was clipped or simplified, and the line was not widened. Coordinates are rounded from the API's 7 decimal places to 6. This range (in `data/timelines/100329.json`, first published in `exp/timeline-map-data/points.json`) is a derived database under ODbL 1.0; the same licence and attribution apply if you reuse it.
- **Map tiles are a separate credit**: the base map tiles come from `tile.openstreetmap.org` and are credited on the map itself (© OpenStreetMap contributors, tile usage policy https://operations.osmfoundation.org/policies/tiles/). The road geometry is credited separately in the page footer and here, so the credit does not depend on the tile layer.
- **Special district not drawn**: P089002 gives the special district's extent in words (Minquan West Road, Huanhe North Road Section 1, 30 m deep on the east side of Yanping North Road, 30 m deep on the south side of Nanjing West Road). Because of the “30 m depth” edges and because no official map feature was matched in this round, no polygon is drawn and none is inferred from the text. No national or political boundaries are drawn either.

### Sources (checked 2026-11-29, Asia/Taipei)

| key | used for | url |
|---|---|---|
| temple | 1821 / 1853 background, 1856 work started, 1859 completed at the present site; not enlarged after completion (paraphrased). The original address returned HTTP 500 on 2026-11-29 (the https version has a self-signed certificate, so the http address is kept); Internet Archive snapshot of 2021-09-24 22:18:10 UTC (HTTP 200 on 2026-11-29): https://web.archive.org/web/20210924221810/http://www.tpecitygod.org/culture-and-history-01.html | http://www.tpecitygod.org/culture-and-history-01.html |
| market | 1908 founded, 1982 original market demolished, 1985 rebuilt complex opened | https://www.tcma.gov.taipei/News_Content.aspx?n=1A4C7120ABFD0F9F&s=C58B40D5621B5A00&sms=26C5BF03E7963F4E |
| district | 1977-10-18 20 m road designated, 1978 conservation dispute, 1995-07-03 width 7.8–8 m, 1999-06-29 approved, 2000-02 published | https://dtdo.gov.taipei/cp.aspx?n=F2ECB03E9CDBE130 |
| pictorial | article by 陳宛妤, 《台北畫刊》 2018 年 10 月（民國 107 年 10 月）; according to that article, nearly 300 shophouses have been restored since the 2000 plan took effect (a figure as of October 2018); which building types are more common in the northern vs. southern and middle sections (paraphrased, not quoted) | https://www.travel.taipei/zh-tw/pictorial/article/18490 |
| plan | 1988-08 land acquisition and widening pause (“計畫緣起”); effective 2000-02-01 00:00 (public notice on the first page of the plan document). 1988 年（民國 77 年）8 月徵收開闢與暫停拓寬見「計畫緣起」，故事頁地標 216452 有寫。 | https://webgis.udd.gov.taipei/book/P089002.pdf |
| street_grade | official start and end of 迪化街一段 (南京西路 to 民權西路) | https://www-ws.gov.taipei/Download.ashx?icon=..pdf&n=6ZmE6KGoNy3kv67oqILoh7rljJfluILmiL%2FlsYvooZfot6%2FnrYnntJroqr%2FmlbTnjofooagucGRm&u=LzAwMS9VcGxvYWQvMzM2L3JlbGZpbGUvMTYwMTYvMTAzMzU0L2NlNmY3ZjNlLWU5NGYtNDg0NC05MTA2LTAwN2UyY2I1MjJhNC5wZGY%3D |
| osm | road centerline geometry of 迪化街一段 (ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/) | https://www.openstreetmap.org/copyright |
| wharf | present-day location: outside Water Gate No. 5 at the end of Minsheng West Road (臺北市政府工務局水利工程處〈河濱公園沿革和29個河濱公園介紹〉延平河濱公園篇) | https://heo.gov.taipei/News_Content.aspx?n=E65DBD99C91AEAC4&s=092AD6C9EF3ABCB0&sms=3A0FD6D3764BFBA7 |

1988 年（民國 77 年）8 月徵收開闢與暫停拓寬，已對上都市計畫說明書「計畫緣起」；故事頁地標 216452 有寫。The August 1988 (Republic of China year 77) land-acquisition and widening-pause events have been checked against the “計畫緣起” section of the urban-plan document; landmark 216452 on story 100329 records them.

Not used, on purpose:

- No founding year for Dihua Street or Dadaocheng Wharf. None could be verified; the page does not infer one from Qing or Japanese-era place names or port history.

Coordinates are the ones already published with story 100154 (OpenStreetMap objects noted there); story 100329 uses them as landmarks 216450–216453.

### Images

Only the five body images from `images/stories/100154/` are used (copied unchanged to `images/stories/100329/`), resized only. Credits are printed next to each image on the page; see `images/stories/100329/CREDITS.md`. The photos are not covered by this repository's license.
