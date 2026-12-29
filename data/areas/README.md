# 路線與區域資料說明

本資料夾的檔案不適用本儲存庫其他部分的授權。檔案裡的 OpenStreetMap 資料依 Open Database License 1.0 提供，轉用時請保留以下出處。

## 授權

- 資料來源：OpenStreetMap（https://www.openstreetmap.org/）
- © OpenStreetMap contributors
- 授權：Open Data Commons Open Database License 1.0（Open Database License）
  - 授權條款全文：https://opendatacommons.org/licenses/odbl/1-0/
  - OpenStreetMap 著作權與授權說明：https://www.openstreetmap.org/copyright
- 本資料夾內由 OpenStreetMap 資料製成的 GeoJSON 檔（含 Listmap 加上的名稱、長度、說明等欄位）整體以 Open Database License 1.0 釋出。編譯後的 `data/static.json` 與 `data/stories/*.json` 內嵌的同一批路線幾何，也適用相同授權。
- 本儲存庫的程式、文章文字與其他資料不因此改變授權。

## 本站做過的加工

- 擷取日期：2026-11-26（台北時間），透過 OpenStreetMap 公開應用程式介面與 Overpass API 取得。
- 依 OpenStreetMap 的關聯（relation）與道路（way）把路段依共用節點接成單一路線；相鄰路段端點相距 15 公尺以內時直接相連（GeoJSON `source_ids` 裡的 `way/0` 即代表這種銜接，不是 OpenStreetMap 的編號）。
- 以演算法簡化點數，只刪點、不新增點；所有頂點都是 OpenStreetMap 既有節點。
- 沒有使用官方賽道圖、GPX、KML 或其他非 OpenStreetMap 資料作為座標來源。
- 路線為非官方示意，可能與現況或賽事當年路線不同，不代表任何賽事主辦單位或管理機關。

## 檔案與來源

| 檔案 | OpenStreetMap 來源 |
| --- | --- |
| 100262-brooklyn-bridge.geojson | 多條道路與步道，完整編號見檔內 `source_ids` |
| 100262-central-park-outer-loop.geojson | East Drive、West Drive、Center Drive 等道路，完整編號見檔內 `source_ids` |
| 100262-central-park-reservoir.geojson | https://www.openstreetmap.org/way/179679714 |
| 100262-high-line-to-battery.geojson | https://www.openstreetmap.org/relation/14533868 與相接道路，完整編號見檔內 `source_ids` |
| 100262-riverside-to-cloisters.geojson | https://www.openstreetmap.org/relation/14533868 、https://www.openstreetmap.org/relation/20452067 與相接道路 |
| 100262-roosevelt-island.geojson | https://www.openstreetmap.org/relation/3003115 |
| 100265-boston-marathon.geojson | https://www.openstreetmap.org/relation/11680552 （擷取時第 106 版） |
| 100265-london-marathon-red.geojson | https://www.openstreetmap.org/relation/2086183 （擷取時第 646 版），交叉口以 https://www.openstreetmap.org/way/11549339 、https://www.openstreetmap.org/way/1046714325 、https://www.openstreetmap.org/way/210409889 （Salter Street）補接 |

## 非 OpenStreetMap 的示意檔

| 檔案 | 說明 |
| --- | --- |
| 100399-hsinchu-mrt-fantasy.geojson | 故事 100399 的新竹捷運假想路網示意。線與站點座標由 Listmap 依公開假想圖的相對位置自行描繪，不是 OpenStreetMap 路線，也不是官方規劃。授權與本資料夾其他 OpenStreetMap 檔不同，僅供本站地圖示意。 |

## 下載

本資料夾的檔案可免費從 https://ioksengtan.github.io/Listmap_v0d3/data/areas/ 加上檔名直接下載，例如 https://ioksengtan.github.io/Listmap_v0d3/data/areas/100262-central-park-reservoir.geojson 。
