# 計畫：專案基礎架構

- **基準**：空 repo
- **目標**：建立 AI 協作檔案、文件骨架與能跑的工具鏈，不包含任何功能開發
- **狀態**：已完成（`X-` 前綴）

## Context

在開始開發之前，先建一套基礎架構，讓之後和 AI 代理（Claude Code、Codex）能持續、順利地協作。這套架構參考 `ai-knowledgebase` 專案的 AI 協作做法，但去掉 Odoo 專屬和為了嚴謹而加的限制，改成 side project 的寬鬆版本。

## Grill 結論

| 決策 | 結論 | 理由 |
|---|---|---|
| 名稱與位置 | `bettabyte`，顯示名稱「BettaByte 數位鬥魚」，放在 `D:\Code\project\bettabyte` | 活潑，又看得出是什麼 |
| 遠端 | 先在本機 git，之後再建 private GitHub repo | 本機沒有安裝 `gh` |
| 代理指令檔 | `AGENTS.md` 為唯一來源，`CLAUDE.md` 只匯入它；不建 `GEMINI.md`、`.codex/` | 多種工具通用；控制在 32KB 以下，Codex 不需額外設定 |
| 語言 | 文件與回覆用繁中，程式碼用英文；README 以英文為主，另附繁中版 | 方便閱讀；符合生態系慣例；GitHub 曝光 |
| 範圍 | 只做基礎架構，加上一個會動的方塊；技術驗證是下一個任務 | 讓每個任務都乾淨 |
| 技術棧 | Vite + TS（strict）+ Three.js + simplex-noise + Vitest + Biome，用 npm | 執行時期相依越少越好 |
| 架構 | sim／render／platform／debug 分層，由工具強制邊界 | 見 ADR 0001 |
| git | Conventional Commits（描述用繁中），GitHub Flow，不加 AI 署名 | 一般專案慣例 |
| AI 權限 | 寬鬆：常用指令（含 push）直接允許，只有破壞性指令要先問；不建 githooks | side project，不需要參考專案那種嚴謹度 |
| 文件 | `docs/` 放 vision、roadmap、adr、pitfalls、plans（納入版控）；`GLOSSARY.md` 放根目錄 | plans 留下歷史給 AI 看；名詞表位置配合 domain-modeling skill |
| 版本 | semver `0.x`，每個階段一個 tag；只用單一 `CHANGELOG.md` | 個人專案用不到 changelog 片段 |
| skill／並行 | 一開始不建專案 skill；並行開發用桌面 App 內建的 worktree | 等流程重複三次再抽成 skill |
| Lively 開發 | 開發時指向 `localhost:5173`；發佈時用 `npm run package` 產出 zip | 熱更新可以直接在桌面上看到效果 |

## 驗證

`npm run typecheck`、`lint`、`test`、`build`、`package` 全部通過。另外確認邊界保護有效：在 sim 中故意寫入違規的 import 或 DOM 使用，lint 或 typecheck 必須失敗。
