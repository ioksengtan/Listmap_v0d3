# 邊界資料說明

本資料夾的檔案不適用本 repository 其他部分的授權，各自依下列原始授權條款提供，轉用時請保留以下出處。

## 台灣直轄市、縣市界線（檔名：taiwan-counties.geojson）
- 原始資料：內政部國土測繪中心109年「直轄市、縣市界線（TWD97經緯度）」COUNTY_MOI_1090820
- 資料頁：https://data.gov.tw/dataset/7442
- 授權：此開放資料依政府資料開放授權條款（Open Government Data License）進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。政府資料開放授權條款：https://data.gov.tw/license
- 下載日期：2026-10-05
- 實際下載：國土測繪圖資服務雲下載專區 https://maps.nlsc.gov.tw/pro/download.jsp （檔案 https://maps.nlsc.gov.tw/download/縣市界線(TWD97經緯度).zip ，座標 EPSG:3824）。壓縮檔內檔名 COUNTY_MOI_1090820，詮釋資料 `TW-01-301000100G-000017.xml` 的日期為 2020-08-20，DBF 最後更新 2020-08-18。政府資料開放平臺資料集 7442 目前另列出 1140318 版，下載網址在 tgos.tw；本次對該網址（含 tgos.tw 首頁）得到 HTTP 403，所以沒有取得 1140318 版，也沒有改用測繪中心以外的來源。

## 日本都道府縣界線（檔名：japan-prefectures.geojson）
- 原始資料：「国土数値情報（行政区域データ）」（国土交通省）2026年（令和8年）版，檔案 N03-20260101_GML.zip（資料基準日 2026年1月1日；伺服器 Last-Modified 為 2026-05-20）
- 資料頁：https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html
- 授權：創用 CC 姓名標示 4.0 國際授權條款 https://creativecommons.org/licenses/by/4.0/
- 原始資料頁的註記：「測量法に基づく国土地理院長承認（複製）R 7JHf 351」。這是国土交通省製作原始資料時取得的承認，不是本站取得的承認。同一句也寫在所下載壓縮檔內 `KS-META-N03-20260101.xml`（Shift_JIS）。下載該頁時，使用許諾條件欄位為「オープンデータ（CC_BY_4.0）」。
- 下載日期：2026-10-05

## 本站做過的加工
- 轉換座標與格式（GeoJSON）。台灣用 GDAL 3.8.4 `ogr2ogr -t_srs EPSG:4326`（來源 EPSG:3824）。日本用 mapshaper 0.6.113 `-proj wgs84`（來源 JGD2011，EPSG:6668）。
- 降低點數簡化（工具與參數：mapshaper 0.6.113）。既有縣市、都道府縣海岸線是先前簡化後的檔案，這次沒有整檔重跑。先前的門檻是 5 km²：台灣 `-filter-islands min-area=5km2 -simplify visvalingam weighted 4% keep-shapes`，輸出座標精度 0.0001 度；日本先 `-filter-fields N03_001 -dissolve N03_001 -filter-islands min-area=5km2 -simplify visvalingam weighted 1% keep-shapes`，再以 EPSG:3857 `-simplify visvalingam interval=1000 keep-shapes` 後轉回 WGS84，輸出座標精度 0.0001 度。
- 2026-10-16 把離島面積門檻從 5 km² 降到 0.46 km²。0.46 剛好低於太平島（mapshaper 面積約 0.46 km²），所以東沙島和太平島會留在圖上。補上的是官方原檔裡面積落在 0.46 km²（含）到 5 km²（不含）、而且質心還沒落在既有多邊形裡的部分：取出後以 `-simplify visvalingam weighted 4% keep-shapes` 簡化，座標四捨五入到 0.0001 度，再併回所屬縣市或都道府縣。兩份資料套用同一門檻，沒有針對個別島嶼另外破例。地圖上沒有畫出的島嶼，不代表其歸屬或行政區劃有任何改變。
- 合併成縣市、都道府縣層級，刪除 COUNTYID、COUNTYCODE、COUNTYENG、N03_002、N03_003、N03_004、N03_005、N03_007，只保留名稱欄位 name。日本 N03_001 沒有名叫「北方領土」「北方四島」或「北方地域」的圖徵，北方四島的多邊形名稱就是北海道，因此仍併在北海道裡計數，不另成第 48 個都道府縣。頁面腳本若遇到上述名稱，也會併回北海道。
- 加工後的檔案由 Listmap 製作，不是內政部或国土交通省發布的版本，僅供網頁示意，不適用於測量或界線認定。
