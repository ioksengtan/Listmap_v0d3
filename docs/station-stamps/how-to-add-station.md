# 新增車站戳章

1. 在倉庫外準備一張定稿 PNG，檔名用小寫英數與連字號，例如 `example.png`。戳章圖稿請避開鐵路公司標誌、路線名稱、吉祥物及私人資料。首批圖稿取自內容庫的 `packages/game-jr-station-stamps/impl/v7-final-three/`。
2. 在本倉庫根目錄用 Python 3 和 Pillow 產圖。可一次傳入多張 PNG。只提交輸出的 WebP。大圖最長邊上限為 800 像素，縮圖上限為 240 像素。

   ```sh
   python3 scripts/build-station-stamp-images.py /path/to/example.png
   ```

3. 在 `data/station-stamps.json` 的 `stations` 陣列加入一筆。陣列順序就是翻頁順序。

   | 欄位 | 填寫方式 |
   | --- | --- |
   | `slug` | 與 PNG 檔名相同的唯一代號，例如 `example` |
   | `name_zh` | 站名，畫面會自動加上「站」 |
| `game_names` | 選用。「背包客車站旅程（實驗）」路網裡對應的站名陣列（`exp/jr-station-stamps-data/network.json` 節點第 2 欄，重名站含括號，例如 `["東京（東海道線）", "東京（京葉線）"]`）。遊戲點開戳章大圖時，站名在這裡（未填時比對 `name_zh`）就顯示 `image.large`，否則顯示遊戲原創 SVG 戳章 |
   | `region` | 所在城市與行政區 |
   | `coord.lat`、`coord.lng` | 查核後的車站緯度、經度，使用十進位數字 |
   | `coord_source` | 車站座標來源網址 |
   | `blurb` | 一句原創介紹 |
   | `alt` | 描述印面圖案的替代文字 |
   | `image.large` | `images/station-stamps/example/example.webp` |
   | `image.thumb` | `images/station-stamps/example/example-thumb.webp` |

4. 執行以下指令，再開啟發佈版的 `station-stamps.html`，確認新站釘點、縮圖、大圖和翻頁定位。發布腳本會依站代號納入兩張 WebP。

   ```sh
   npm test
   npm run build:site
   node scripts/verify-site.js
   python3 -m http.server --directory _site 8000
   ```

## 替換既有車站戳章圖

1. 在內容庫確認新 PNG 的檔名與既有車站的 `slug` 一致。以 `packages/game-jr-station-stamps/impl/v7-final-three/` 為例，三張圖分別是 `ueno.png`、`tokyo.png`、`inari.png`。
2. 在 Listmap 倉庫根目錄重跑產圖腳本，把 `/path/to/listmap-content` 換成內容庫的實際路徑。腳本會覆寫各站原有的大圖與縮圖 WebP。

   ```sh
   v7_dir=/path/to/listmap-content/packages/game-jr-station-stamps/impl/v7-final-three
   python3 scripts/build-station-stamp-images.py "$v7_dir/ueno.png" "$v7_dir/tokyo.png" "$v7_dir/inari.png"
   ```

3. 沿用既有 `slug` 時，`image.large` 和 `image.thumb` 的路徑維持原值。如果印面有變動，視需要在 `data/station-stamps.json` 更新 `alt` 和 `blurb`，讓替代文字和介紹符合新圖。
4. 重跑上節的測試與建置流程，在發佈版逐站確認釘點縮圖、翻頁大圖和放大檢視。提交產出的 WebP 和必要的 JSON 更新即可，無需修改程式。
