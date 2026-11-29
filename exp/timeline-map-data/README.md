# timeline-map-data

`points.json` is the data for the experiment page `exp/timeline-map.html` (大稻埕沿時間（實驗）). It is not part of `data/landmarks.csv` or `data/stories.csv`, and it does not create new story or landmark ids.

這份資料只給實驗頁用，不寫進主線地標表，也不新取故事或地標編號。

## Model

- The page's `<div class="story-step">` blocks carry the **narrative year** of each section in `data-step-year` (`start`, a number, or `present`). They also keep the story-page attributes `data-step-landmark`, `data-step-zoom` and `data-step-view`.
- `points.json` carries, separately, **when each point exists and in what state**. Each point has `states`, each with `from` (inclusive) and optional `to` (exclusive), a `status`, a label and a `source` key.
- `from: "present"` means the point only appears in the “now” section. `start` (the introduction) shows no points at all, so a point with no known founding year is never drawn as if it had always been there.
- Status values: `present` 存在, `demolished` 已拆除, `rebuilding` 已拆除，改建中, `reopened` 新大樓開業, `unknown` 年代未知.
- Yongle Market has two logical points at the same coordinate, `207700-1908` (original market, demolished 1982) and `207700-1985` (rebuilt complex, opened 1985). These ids exist only here.

## Sources (checked 2026-11-29, Asia/Taipei)

| key | used for | url |
|---|---|---|
| temple | 1821 / 1853 background, 1856 work started, 1859 completed at the present site; not enlarged after completion (paraphrased). The original address returned HTTP 500 on 2026-11-29 (the https version has a self-signed certificate, so the http address is kept); Internet Archive snapshot of 2021-09-24 22:18:10 UTC (HTTP 200 on 2026-11-29): https://web.archive.org/web/20210924221810/http://www.tpecitygod.org/culture-and-history-01.html | http://www.tpecitygod.org/culture-and-history-01.html |
| market | 1908 founded, 1982 original market demolished, 1985 rebuilt complex opened | https://www.tcma.gov.taipei/News_Content.aspx?n=1A4C7120ABFD0F9F&s=C58B40D5621B5A00&sms=26C5BF03E7963F4E |
| district | 1977-10-18 20 m road designated, 1978 conservation dispute, 1995-07-03 width 7.8–8 m, 1999-06-29 approved, 2000-02 published | https://dtdo.gov.taipei/cp.aspx?n=F2ECB03E9CDBE130 |
| pictorial | article by 陳宛妤, 《台北畫刊》 民國 107 年 10 月; restoration of nearly 300 buildings has been carried out gradually over time; which building types are more common in the northern vs. southern and middle sections (paraphrased, not quoted) | https://www.travel.taipei/zh-tw/pictorial/article/18490 |
| plan | effective 2000-02-01 00:00 (stated in the public notice on the first page of the plan document) | https://webgis.udd.gov.taipei/book/P089002.pdf |
| wharf | present-day location: outside Water Gate No. 5 at the end of Minsheng West Road (臺北市政府工務局水利工程處〈河濱公園沿革和29個河濱公園介紹〉延平河濱公園篇) | https://heo.gov.taipei/News_Content.aspx?n=E65DBD99C91AEAC4&s=092AD6C9EF3ABCB0&sms=3A0FD6D3764BFBA7 |

Not used, on purpose:

- No founding year for Dihua Street or Dadaocheng Wharf. None could be verified; the page does not infer one from Qing or Japanese-era place names or port history.
- A later year mentioned in story 100154 about land acquisition on Dihua Street could not be re-verified against the sources above in this round, so it is left out.

Coordinates are the ones already published with story 100154 (OpenStreetMap objects noted there).

## Images

Only the five body images already in `images/stories/100154/` are used, resized only. Credits are printed next to each image on the page; see `images/stories/100154/CREDITS.md`. The photos are not covered by this repository's license.
