# Changelog

本專案的所有重要變更都會記錄在此檔案。

格式參考 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號遵循 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

每完成一個路線圖（roadmap）階段，就會打上一個 `0.x` 版本標籤。

## [Unreleased]

## [0.0.0] - 2026-10-20

### Added

- 建立專案初始骨架：Vite + TypeScript（strict）+ Three.js 工具鏈（含 Vitest 與 Biome）、`sim` 與 `render` 分離並以工具強制檢查模組邊界、Lively Wallpaper 打包流程（`npm run package`）、給 AI 程式助理的文件（`AGENTS.md`），以及 CI。
- 除錯面板加入 draw calls、三角形數、GPU 名稱、WebView2 版本、JS heap、種子來源，以及 Lively 回呼、滑鼠、點擊、可見度與 rAF 中斷的事件紀錄。
- 新增 `scripts/measure-lively.ps1`，量測 Lively 整個處理程序樹的 CPU、記憶體與 GPU 用量。
- 完成 Lively 平台實測（暫停、滑鼠與點擊轉發、開發模式、localStorage、多螢幕、資源用量），結論寫在 `docs/pitfalls/lively.md` 與 `docs/pitfalls/performance.md`。
