# 新增車站戳章

1. 在倉庫外準備一張定稿 PNG，檔名用小寫英數與連字號，例如 `example.png`。戳章圖稿請避開鐵路公司標誌、路線名稱、吉祥物及私人資料。首批圖稿取自內容庫的 `packages/game-jr-station-stamps/impl/v6-final-three/`。
2. 在本倉庫根目錄用 Python 3 和 Pillow 產圖。可一次傳入多張 PNG。只提交輸出的 WebP。大圖最長邊上限為 800 像素，縮圖上限為 240 像素。

   ```sh
   python3 scripts/build-station-stamp-images.py /path/to/example.png
   ```

3. 在 `data/station-stamps.json` 的 `stations` 陣列加入一筆。陣列順序就是翻頁順序。

   | 欄位 | 填寫方式 |
   | --- | --- |
   | `slug` | 與 PNG 檔名相同的唯一代號，例如 `example` |
   | `name_zh` | 站名，畫面會自動加上「站」 |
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
