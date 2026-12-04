# 行旅闖關規格第 1 版（2026-12-04，台北時間）

手機網頁小遊戲：在 Listmap 已上線故事的真實地點之間走大地圖，每到一站過一關小遊戲，過關拿下一站交通卡。靈感來自 Jet Lag: The Game（規則自寫，不照抄原文）。本文件只做規格，尚未寫程式、尚未叫用執行員。合併前要給 Yu-Sheng 看過。

## 已定

- 遊戲放在倉庫 `ioksengtan/Listmap_v0d3` 的 `master`（GitHub Pages 靜態站），不放 `little-game`，也不放 `tacticsrpg`。Yu-Sheng 2026-12-04 08:15 台北時間原話「Listmap repo」。
- 第一張地圖用東京，範圍是故事 **100223**《東京沒那麼觀光的15個地方》的 7 個點（略過較遠的青梅老街、奧多摩溪谷）。Yu-Sheng 2026-12-04 08:15 台北時間在卡片 t386s1692 決定。
- 可用 Listmap 文章文字出題；圖片只用授權允許轉載的，並保留署名；有疑義的不用。Yu-Sheng 2026-12-04 08:16 台北時間在卡片 t386s1695 決定。
- 第一版就加抽卡挑戰與懲罰。Yu-Sheng 2026-12-04 08:17 台北時間在卡片 t386s1699 決定。
- 複用金庸群俠傳大地圖的遊戲邏輯程式，美術全部重畫（2026-12-03 19:02 台北時間）。原作資料與圖不可進 Listmap。

**建議路徑：** `exp/xinglu/`（公開網址 https://ioksengtan.github.io/Listmap_v0d3/exp/xinglu/ ）。理由：與「背包客車站旅程」（`exp/jr-station-stamps.html`）、「機場港口旅行遊戲」（`exp/route-game.html`）同屬實驗頁，不進首頁主選單「遊戲」（根目錄的 `game.html` 已是燕雲十六州圍棋）。實驗頁目錄 https://ioksengtan.github.io/Listmap_v0d3/exp/index.html 寫明「不會自動發布」，是指不從首頁主按鈕連入；實際發布由 `scripts/build-site.js` 的允許清單決定（`master` 推送後編成 `_site` 再部署，工作流程 `.github/workflows/deploy-pages.yml`）。開工時要把 `exp/xinglu/` 的檔案加進該清單的 `EXP_FILES`，否則不會上線。本規格放在 `docs/xinglu-chuangguan/`，此資料夾不在允許清單內，不會被當成網站頁面。

**複用 Leaflet 與靜態資料（遵守公開站既有做法）：**
- 底圖用同一套開放街圖，不要另接 Mapbox。共用 `js/map-core.js` 的 `createTileLayer`（`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`，署名 OpenStreetMap contributors）。Leaflet 1.7.1 與樣式與其他頁相同（例：地標猜謎 `landmark-guesser.html` 從 unpkg 載入，再引用 `js/map-core.js`）。
- 資料用瀏覽器讀靜態檔，**不用** `/api`。遊戲頁載入 `data/static.json`（內含公開故事與地標）；需要單篇細節時可再讀 `data/stories/100223.json`。`js/static-data.js` 註明公開站「沒有 Node `/api`」。也可用編成後的 `data/stories.csv`、`data/landmarks.csv`，但現有遊戲頁以 `static.json` 為主。
- 網址可分享：固定路徑 `exp/xinglu/`，必要時用網址參數記住關卡（與故事頁 `stories/100223.html` 一樣是可直接開啟的靜態網址）。

**第一張地圖 7 個點（皆故事 100223）：** 根津神社（後山步道）211150、谷中銀座 211151、巢鴨（地藏通商店街）211152、神樂坂 211159、戶越銀座 211158、清澄白河 211161、月島 211164。公開篇：https://ioksengtan.github.io/Listmap_v0d3/stories/100223.html

**這 7 個點目前的圖：** 正文與地標欄位都沒有照片；`images/stories/100223/` 不存在；故事縮圖欄位空白。全篇分享預覽用全站預設 `img/og-default.png`（不是這 7 個地點的照片，授權條款不明）。第一版出題只用文字，不放這些點的照片，也不用這張預設預覽圖。

**各站小遊戲（先列三種）：** 1. 用該篇正文與地標猜店或地點在哪條街／哪一站。2. 用文章裡的走法排路線或步道順序。3. 可接既有地標猜題 https://ioksengtan.github.io/Listmap_v0d3/landmark-guesser.html ，或 little-game 地圖跳點競速（拉取請求第 82 號，仍是草稿）。

**抽卡（第一版，規則自寫）：**
- 牌庫：挑戰卡 8 張、懲罰卡 6 張，打亂成一疊。每到一站、開始小遊戲前抽 1 張；同一局抽過的牌不放回。
- 挑戰（成功才帶獎勵到下一站，例如下一站可看一次提示，或答錯可重來一次）。例：依正文猜出本站在哪一區；依文章把兩個地名排出先後；不看提示答對猜街。挑戰失敗仍可完成本站小遊戲拿交通卡，但不帶獎勵。
- 懲罰（抽到即套用）。例：本站不可看提示；先加答一道題才開本站小遊戲；下一站地圖先不顯示站名。
- 結算：完成本站小遊戲才發下一站交通卡；挑戰獎勵或懲罰限制寫進本機狀態，到指定的下一站後消除。不另設過關時限。

**大地圖邏輯（要複用的檔，目前只在桌機）：** 私人倉庫 `ioksengtan/tacticsrpg` 的 `kys/`。遠端 `main` 與各分支、拉取請求都還沒有這些檔。本機提交 `946c0048c5a609eeb4c2402512bcb63ee653e740`（2026-10-18 18:17 台北時間）。技術是 Canvas 2D 等距格子，不是 Leaflet。要複用：`kys/js/kgame.js`（移動、尋路、鏡頭跟隨、抵達觸發、點擊或觸控走格）、`kys/js/kmenu.js`（地圖總覽與點地點後自動走）、`kys/js/kdata.js` 的等距換算（改接緯度經度後這層要換）、`kys/index.html`、`js/engine.js`（觸控）。不必複用戰鬥、升級、標題、音效、事件腳本。`kys/data/` 被忽略，內含原作圖與資料，不可複製、不可提交到 Listmap。接 Leaflet 時：格子改為地標緯度經度，`drawWorld` 改用上述開放街圖，入口表改接地標編號，抵達後開該站小遊戲並抽卡。

**美術重畫（原作與解出的復刻圖都不用）：** 1. 若用開放街圖，底圖圖塊不必重畫，只重畫覆蓋圖示。2. 地點圖示（未到／已過關），需新畫。3. 玩家角色與行走（現用 `MMAP.GRP` 圖號，勿沿用），需新畫。4. 交通卡，需新畫。5. 過關與挑戰介面框，需新畫。6. **卡面**：挑戰卡與懲罰卡兩種背面與各張正面，需新畫。

**授權（不是法律結論）：** 文字出題已定可用本篇正文。這 7 個點目前沒有可用的授權照片，第一版就不出圖。金庸原作資料與圖不可進公開站。`tacticsrpg` 在 GitHub 未宣告授權條款（`license` 為空）；即使同一人所有，也只改寫邏輯進 Listmap 並註明出處，不把 `kys` 原檔或 `kys/data/` 放進本倉庫。

## 分工（依 2026-11-14 全站規定）

畫圖交 **OpenAI Codex 執行員**（識別碼 `2afa896d-4b0b-4b24-8242-e76ddf1bda6f`）。寫程式交 **Claude Code 執行員**（識別碼 `90eb8419-08aa-49b4-bbca-914efd9b205f`）。研究、查證兩邊各半。行旅闖關 PM 只派工、收結論、驗收，不寫程式、不畫圖。本規格經 Yu-Sheng 看過並合併後，才派程式與畫圖。

| 工作 | 交給 |
|---|---|
| 改寫大地圖邏輯，接到 Listmap 座標與 Leaflet；實作各站小遊戲與抽卡 | Claude Code 執行員 |
| 美術重畫（含交通卡與抽卡卡面） | OpenAI Codex 執行員 |

協調對口（不負責實作）：Listmap PM、小遊戲製作pm。

## 待 Yu-Sheng 決定

**1. kys 程式要怎麼讓 Claude Code 執行員讀到？**（程式目前只在桌機，遠端讀不到；Listmap 公開站不能出現原作資料與圖。）
- 甲（建議）：先把 `kys` 程式（不含被忽略的 `kys/data/`）用**新分支**推到私人的 `tacticsrpg`，不要直接覆蓋遠端 `main`；執行員從該分支唯讀，再改寫進 Listmap 並註明出處。
- 乙：不推遠端，執行員在桌機（`C:\Users\yushengc\Documents\GitHub\tacticsrpg\kys\`）唯讀參考後，直接在 Listmap 寫改寫版。風險是執行員若無法使用該桌機，就讀不到。
- 丙：由 Yu-Sheng 在桌機把需要的程式片段（仍不含 `kys/data/`）另行提供給執行員，不推 `tacticsrpg`。風險是版本對不到提交 `946c0048`，之後難追蹤。
