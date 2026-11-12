# CLAUDE.md

Read `SPEC.md` before authoring or editing blog content in this repo — it documents the data model and the authoring syntax (landmark links, vector/region overlays, etc.).

## Before you start editing

**If you are one of possibly several concurrent Claude Code sessions authoring content here, use the `EnterWorktree` tool first** (or `git worktree add` if that tool isn't available), instead of editing directly in whatever checkout you were opened in. See SPEC.md, "Working directory isolation for concurrent sessions", for why: two sessions editing the same checkout at once have already caused one session's commit to accidentally sweep up another session's uncommitted work.

You do NOT need a worktree for a single solo session doing a quick read-only look or a small unrelated fix (docs, config, a typo). It's specifically for sessions that will be drafting/committing new story content, since that's the workflow most likely to overlap with another concurrent session.

## Picking a new story_id / landmark_id

See SPEC.md, "Picking a new story_id / landmark_id" — reserve via `gh issue create` first; do not compute "current max + 1" from the CSVs.

## Before a story goes live: it must have an image

每篇故事上線（`visibility: public` 併進 `master`）前，封面縮圖或內文至少要有一張可用的圖——已實際打開來源頁核對授權的第三方圖（寫進 `images/stories/<story_id>/CREDITS.md`，圖說附作者、來源連結、授權），或作者自己的照片。**找不到合適授權圖時，先不要上線**：留在分支或設 `internal`，回報缺圖原因，等補到圖再發佈，避免整篇只有文字。逐項檢查見 [PUBLISH_CHECKLIST.md](PUBLISH_CHECKLIST.md)。
