# 發文檢查清單（Publish checklist）

每篇 Listmap 故事在上線（`visibility` 設為 `public` 並合併進 `master`）前，逐項確認：

## 1. 必須有圖（封面或內文至少一張）

- [ ] 故事有至少一張可用的圖：**封面縮圖**（`data/stories.csv` 的 `thumbnail`）或 **內文圖**（`blog.html` 該段的 `<img>`），兩者至少其一；兩者都有最好。
- [ ] 圖的來源只有兩種可接受：
  - **已核對授權的第三方圖**（例如 Wikimedia Commons）：必須實際打開檔案頁，逐張核對作者與授權條款（不要只抄別處轉述），寫進該故事的 `images/stories/<story_id>/CREDITS.md`，正文圖說附作者、來源連結、授權。
  - **作者自己的照片**。
- [ ] **找不到合適授權圖時，先不要上線**：把故事留在分支或把 `visibility` 設為 `internal`，並回報原因（在 PR 或 issue 說明缺圖與找過哪些來源），等補到圖再上線。不要只有文字就直接發佈。

## 2. 既有規則（詳見各自文件，這裡只列入口）

- [ ] story_id／landmark_id 已依 `SPEC.md`「Picking a new story_id / landmark_id」用 GitHub issue 保留。
- [ ] 併發作業使用自己的 git worktree（見 `CLAUDE.md`）。
- [ ] `npm run compile-data` 已執行，產生檔（`data/static.json`、`data/stories/<id>.json`、`stories/<id>.html`、`images/og/<id>.jpg`、`sitemap.xml`）已一併提交，且 diff 沒掃進無關變更。
- [ ] `npm test` 通過。
- [ ] 公開頁與分享圖不出現擁有者本名。
