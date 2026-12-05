# 每日全球五大事（daily-five.html）

`docs/` 不會發布到網站；這份文件給維護者與每日排程 agent 使用。

## (a) 產品說明

「每日全球五大事」是 Listmap 的一個獨立頁面：每天選五件全世界最重要的事，每件釘在事件發生的地點。

- 頁面：`daily-five.html`，樣式 `css/daily-five.css`，程式 `js/daily-five.js`。
- 資料：`data/daily-five/YYYY-MM-DD.json`（每天一檔）與 `data/daily-five/index.json`（日期清單）。
- 網址：`daily-five.html?date=YYYY-MM-DD`；不帶參數時顯示最新一天；日期不存在或格式錯誤時，頁面顯示提示並退回最新一天。
- 地圖用 Leaflet 1.7.1 與 OpenStreetMap 圖磚，五個編號釘點依類別上色；點釘點或清單項目，地圖會飛到該地點並開啟標題提示框。
- 每件顯示：編號、類別、標題、摘要、地點（含緯度經度）、事件日期、來源連結與來源種類（官方公告／通訊社／媒體）。

## (b) 日期規則

- **檔名日期是台北時間（Asia/Taipei）當天的「每日五件」。** 例如 `2026-12-05.json` 是台北時間 2026 年 12 月 5 日這一天的五件。
- 收錄的事件，首次報導要落在台北時間該日的收錄區間，大約是**前一日傍晚到當日中午**（台北時間）。
- `eventDate` 填**事件在當地發生的日期**，不是台北日期。例如美國當地時間 12 月 4 日舉行的典禮，台北時間 12 月 5 日清晨才有報導，收在 `2026-12-05.json`，`eventDate` 寫 `2026-12-04`。
- 當地日期和台北日期不同、或數字有截止日時，用 `eventDateNote` 說明（例如「美國當地時間」「病例數字截至 2026-12-02」）。
- `eventDate` 不能晚於檔名日期。資料驗證可辨識網站既有的姓名比對規則與電子郵件，其他人名由人工校對。

## (c) 選題標準

優先收錄：

- 有**全球影響**或**跨國**的事件；
- **科技產業**的重大進展（例如半導體、人工智慧產業的大型投資或政策）；
- **天災**（地震、颱風、洪水等造成重大傷亡或影響）；
- **重大政策**（各國或國際組織影響廣泛的決定）；
- **公共衛生**（疫情、世界衛生組織等的重要通報）；
- **金融與貿易**（央行利率、國際經濟預測、貿易措施）；
- **重大安全事件**（戰爭、攻擊、重大事故）。

避開：

- 純八卦、名人私生活；
- 體育賽果（除非有重大跨國政策或安全意義）；
- 尚未證實的傳聞。

其他規則：

- 一件事要有**至少一個官方或通訊社來源**（`type` 為 `official` 或 `wire`）。
- 同一天的五件，**類別盡量分散**。
- **政治敏感事件只寫事實**：用「據…說法」標明資訊來源、不下評論；有對立各方的事件，每一項說法都標明是誰說的，**不替任何一方背書**；只有單方說法時，摘要要寫明「據…說法」，並在審查時請內容校對確認是否需要補另一方回應。

頁面頁尾的「選題標準」是這一節的摘要，修改這一節時要同步修改 `daily-five.html` 頁尾（`scripts/test-daily-five.js` 會檢查幾個關鍵句）。

## (d) 著作權

- 摘要一律**自己用中文重寫**，不貼新聞原文句子（包括翻譯後逐句對應的寫法）。
- **不使用新聞照片**，頁面也不放任何新聞媒體的圖片。
- 每件只放**標題、自己寫的摘要、來源連結**；讀者點來源連結看原文。
- 標題也自己寫，不照抄新聞標題。

## (e) 每日更新步驟（給排程 agent 用）

1. 產生範本：`node scripts/daily-five.js new YYYY-MM-DD`（YYYY-MM-DD 為台北時間當天）。範本的欄位是空的，不填完不會通過驗證。
2. 查找候選：至少看通訊社（例如路透社、美聯社、法新社、中央社）與官方公告（政府、國際組織、公司新聞稿）。每件**至少兩個獨立來源**，並**實際打開來源頁**確認事件已經發生、日期與數字正確。
3. 自己寫標題與兩三句摘要（40～220 字）。座標用事件發生地；查不到精準位置時改用城市或區域的座標，並把 `place.precision` 設成 `city` 或 `region`，`place.name` 說明釘在哪裡。
4. 先驗證新檔：`node scripts/daily-five.js validate data/daily-five/YYYY-MM-DD.json`。
5. 執行 `node scripts/daily-five.js index` 重建日期清單，再執行 `node scripts/daily-five.js validate` 檢查所有日期與清單。
6. 建站與檢查：`npm run build:site && node scripts/verify-site.js`（排程不需要跑完整 `npm test`，但檔案格式一定要通過 `validate`）。
7. 開拉取請求（不用 GitHub Actions），標題「每日全球五大事 YYYY-MM-DD」，內文附五件清單與每件的來源連結；**等人工審查（著作權與內容校對）後才合併**。

## (f) 欄位說明

`data/daily-five/YYYY-MM-DD.json`：

| 欄位 | 必填 | 說明 |
|------|------|------|
| `date` | 是 | 台北時間當天，`YYYY-MM-DD`，必須和檔名一致 |
| `timezone` | 是 | 固定 `Asia/Taipei` |
| `items` | 是 | 恰好五件 |
| `items[].rank` | 是 | 1～5，不重複，1 為最重要 |
| `items[].id` | 是 | `<date>-<rank>`，例如 `2026-12-05-1` |
| `items[].category` | 是 | `technology` 科技、`economy` 經濟、`health` 公共衛生、`disaster` 天災、`policy` 政策、`security` 安全、`diplomacy` 外交、`science` 科學、`environment` 環境、`other` 其他 |
| `items[].title` | 是 | 自己寫的中文標題；同一天不重複 |
| `items[].summary` | 是 | 自己寫的中文摘要，40～220 字 |
| `items[].place.name` | 是 | 中文地點名稱；約略位置要寫明（例如「釘在首都」「約略位置」） |
| `items[].place.lat` | 是 | 緯度，數字，-90～90 |
| `items[].place.lng` | 是 | 經度，數字，-180～180 |
| `items[].place.precision` | 是 | `site` 精確地點、`building` 建築、`district` 行政區、`city` 城市、`region` 區域 |
| `items[].eventDate` | 是 | 事件在當地發生的日期，`YYYY-MM-DD`，不晚於 `date` |
| `items[].eventDateNote` | 否 | 日期補充說明（當地時間、數字截止日等） |
| `items[].sources` | 是 | 至少一筆；同一件內網址不重複；至少一筆是 `official` 或 `wire` |
| `items[].sources[].name` | 是 | 來源中文名稱（轉載要寫明，例如「路透社（轉載於雅虎英國）」） |
| `items[].sources[].url` | 是 | `https://` 開頭，不可是 localhost 或內網網址 |
| `items[].sources[].type` | 是 | `official` 官方公告、`wire` 通訊社、`media` 媒體 |

`data/daily-five/index.json`：`{"latest": "YYYY-MM-DD", "dates": [由新到舊]}`，用 `node scripts/daily-five.js index` 產生，不要手改。

## (g) 注意事項

- 地點名稱用中文（例如「美國亞利桑那州鳳凰城」），座標用十進位度數。
- 頁面字型沿用網站的黑體（Noto Sans TC），不要用楷體。
- 不放任何個人真名或電子郵件。資料驗證可辨識網站既有的姓名比對規則與電子郵件，其他人名由人工校對。
- 外國機構名用台灣常見的中文譯名，不自創縮寫。

## 瀏覽器測試

先執行 `npm run build:site`，再以 `CHROMIUM_PATH` 指定 Chromium 執行檔並執行 `node scripts/test-daily-five.js`。測試會以單一像素圖片替代地圖圖磚。首次會從 unpkg 下載並核對 Leaflet 1.7.1 的 JS 與 CSS，之後可離線使用快取。也可用 `DAILY_FIVE_LEAFLET_DIR` 指向已有這兩個原始檔的目錄。
