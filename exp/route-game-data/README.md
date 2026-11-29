# 機場港口旅行遊戲實驗頁｜端點資料說明

本目錄的 `nodes.json` 是給 Listmap 實驗頁 `exp/route-game.html` 使用的精簡端點資料，只供遊戲與地圖瀏覽，不作航空或航海導航。

擷取日期：2026-11-29（台北時間）  
這一版共 495 個端點：309 個機場、186 個港口。沒有納入已關閉的機場。選點時保留了距離既有公開地標約 30 公里內的端點，並加入主要港口與分布在各地的大型機場。

## 機場

來源：OurAirports  
官方資料頁：https://ourairports.com/data/  
每晚轉存：https://davidmegginson.github.io/ourairports-data/airports.csv  
授權檔：https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/LICENSE  

官方資料頁（2026-11-29 查閱；當天該站 TLS 憑證已過期，並以 Wayback Machine https://web.archive.org/web/20260217165309/https://ourairports.com/data/ 核對）寫道：

> All data is released to the Public Domain, and comes with no guarantee of accuracy or fitness for use.

> We'd love you to give us credit, like we give credit to our sources, but you're not required to.

GitHub 授權檔 The Unlicense 寫道：

> This is free and unencumbered software released into the public domain.

> Anyone is free to copy, modify, publish, use, compile, sell, or distribute this software, either in source code form or as a compiled binary, for any purpose, commercial or non-commercial, and by any means.

本檔為子集，已改成精簡 JSON。法律上不要求署名；此處仍註明來源與擷取日。

## 港口

來源：Natural Earth 1:10m 港口  
條款：https://www.naturalearthdata.com/about/terms-of-use/  
下載自官方維護的 GitHub 儲存庫：https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_ports.geojson （2026-11-29）

條款原文：

> All versions of Natural Earth raster + vector map data found on this website are in the public domain.

> No permission is needed to use Natural Earth. Crediting the authors is unnecessary.

若要署名，官方建議短句為：Made with Natural Earth.

## 未採用的來源

這一版沒有使用 OpenFlights、OpenStreetMap 的港口或機場資料庫、聯合國貿易和運輸位置代碼（United Nations Code for Trade and Transport Locations），也沒有使用世界港口索引（World Port Index），也沒有從維基百科抄錄譯名或其他欄位。原因見套件內《研究筆記.md》。

若頁面地圖圖磚使用 OpenStreetMap，那是圖磚署名義務，與本 JSON 無關；頁腳需依圖磚來源另行標示，並註明界線不代表 Listmap 立場。

## 欄位說明

每個端點都有：`id`、`kind`（airport 或 port）、`name`、`lat`、`lng`、`src`。  
機場另外有：`iata`（國際航空運輸協會機場代碼）、`cc`（僅供內部篩選，頁面不顯示國家或地區、不放國旗）、`typ`。  
港口另外有：`sr`（Natural Earth scalerank）。  
部分台灣與日本端點另有獨立欄位 `name_zh`（繁體中文顯示名）。

## 人工翻譯（name_zh）

`name_zh` 是我們三人投票後決定補上的顯示用繁體中文名（票數 3 比 0，採折衷辦法）：只為台灣與日本端點人工撰寫，地名視為事實。

**人工翻譯，非來自其他資料庫。** 不是從維基百科、OpenFlights、OpenStreetMap、聯合國貿易和運輸位置代碼或世界港口索引抄錄。頁面若有 `name_zh`，以中文名為主標、來源英文／原文名稱為副標；沒有此欄位的端點只顯示來源名稱。仍不顯示國家或地區欄位，也不放國旗。

## 人工改名、合併與座標修正

下列變更由人工完成，不是從來源檔原樣轉出，也不是從其他資料庫補欄位。

### 移除的 OurAirports 壞資料

- 已刪 CA-1291「(Duplicate)YEG」。
- 已刪 CA-1292「YEG」（座標離艾德蒙頓約 576 公里，不是真正的機場）。
- 另從 OurAirports 原文補入 Edmonton International Airport（國際航空運輸協會機場代碼 YEG；座標 53.3097, -113.58）。

### 合併或刪除的重複端點

- Baltimore：`p1730087761` 與 `p1730089661` 名稱與座標完全相同；刪 `p1730087761`，保留較重要（scalerank 較小）的 `p1730089661`。
- Port Elizabeth：`p1730089513` 與 `p1730089515` 名稱與座標完全相同；刪 `p1730089515`，保留 `p1730089513`，並人工改名為 Gqeberha（舊稱 Port Elizabeth）。
- Nyborg：`p1730087369` 與 `p1730087375` 同名，兩點相距約 1.49 公里，視為同一港區；刪 `p1730087375`，保留 `p1730087369`。
- Odense：`p1730087373` 與 `p1730088647` 同名，兩點相距約 10.27 公里，視為同一城市港區；刪 scalerank 較大的 `p1730087373`，保留 `p1730088647`。

合併後，同一手牌不會再並排出現完全相同的端點名稱。

### 同名但保留兩點（以相對位置區分）

- Bangkok：`p1730087727`（13.69583, 100.58492）與 `p1730089487`（13.60694, 100.56914）相距約 10.03 公里。依本檔座標，較北者標為 Bangkok (north)，較南者標為 Bangkok (south)。區分用詞來自本檔緯度，不是從其他資料庫抄來的地區名。

### 城市或地區說明（不是國家欄位）

為避免誤讀，以下名稱加上城市或地區詞，頁面不另設國家或地區欄、不放國旗：

- Liverpool（加拿大那一筆）改為 Liverpool (Nova Scotia)
- Alexandria（維吉尼亞州那一筆）改為 Alexandria (Virginia)
- San Jose（瓜地馬拉太平洋岸那一筆）改為 San Jose (Guatemala)，用以區別其他同名城市；這是加在名稱裡的說明，不是國家欄位

### 其他人工改名

- AWZ：來源名稱「Qasem Soleimani International Airport」由人工改為 Ahvaz International Airport。
- 原 Natural Earth 名稱「Taipei」的港口，實際位於新北八里，由人工改為 Taipei Port (Bali, New Taipei)；`name_zh` 為「臺北港（八里）」。
- 去掉自衛隊基地字樣：KMQ 由「Komatsu Airport / JASDF Komatsu Air Base」改為 Komatsu Airport；NKM 由「Nagoya Airport / JASDF Komaki Air Base」改為 Nagoya Airport。
- 去掉空軍基地字樣：RMQ 由「Taichung International Airport / Ching Chuang Kang Air Base」改為 Taichung International Airport；TNN 由「Tainan International Airport / Tainan Air Base」改為 Tainan International Airport。
- MYJ 的 `name_zh` 由「松山機場」改為「松山機場（日本愛媛）」，以免與臺北松山國際機場混淆。
- 和歌山縣海南市港口（`p1730087561`）的 `name_zh` 由「海南港」改為「海南港（日本和歌山）」，以免被讀成中國海南。
- HUN 的 `name_zh` 由「花蓮佳山機場」改為「花蓮機場」，避免把花蓮機場與佳山基地混為一談。

### 基隆港座標（人工修正）

Natural Earth 的基隆港座標原本是 25.22076, 121.72584，落在港區北方約 10 公里的海上。對照 Listmap 既有地標「基隆市」（地標編號 214550；25.1318686, 121.744407）約差 10.06 公里，可確認來源點明顯偏離。已人工改為 25.13187, 121.74441，移到基隆港區附近。此為人工修正，不是改用其他外部資料庫的港口座標。

## 顯示限制

頁面只顯示端點名稱（及有的話 `name_zh`）與機場代碼。ECN、EUN、HGA 同樣只寫端點名與機場代碼。`cc` 僅供內部使用，任何畫面、牌面、戳章、結算都不得顯示國家或地區，也不得放國旗。
