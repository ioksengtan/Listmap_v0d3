# 端點航線實驗頁｜端點資料說明

本目錄的 `nodes.json` 是給 Listmap 實驗頁 `exp/route-game.html` 使用的精簡端點資料，只供遊戲與地圖瀏覽，不作航空或航海導航。

擷取日期：2026-11-29（台北時間）  
這一版共 500 個端點：310 個機場、190 個港口。選點時保留了距離既有公開地標約 30 公里內的端點，並加入主要港口與分布在各地的大型機場。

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

這一版沒有使用 OpenFlights、OpenStreetMap 的港口或機場資料庫、聯合國貿易和運輸位置代碼（United Nations Code for Trade and Transport Locations），也沒有使用世界港口索引（World Port Index）。原因見套件內《研究筆記.md》。

若頁面地圖圖磚使用 OpenStreetMap，那是圖磚署名義務，與本 JSON 無關；頁腳需依圖磚來源另行標示。
