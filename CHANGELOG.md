# Changelog

本專案的所有重要變更都會記錄在此檔案。

格式參考 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號遵循 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

每完成一個路線圖（roadmap）階段，就會打上一個 `0.x` 版本標籤。

## [Unreleased]

## [0.1.1] - 2026-10-21

### Changed

- 轉彎更快、更自然：身體沿著頭剛游過的路線彎曲，可以彎成 C 字或 S 形；頭先轉，尾巴隨後跟上。每次轉彎的力道不同，大轉彎時先保持水平再調整深度，轉動也更平順。
- 魚身改用程式產生的鱗片紋理，每片鱗的光澤不同，不再是整條均勻的塑膠光澤；魚鰭有分岔的鰭條和半透明的膜，鰭緣有細小的波浪，鰭色從藍色經深色轉紅，不再經過紫色。
- 加上眼眶、鰓蓋的隆起，尾鰭根部包覆尾柄；胸鰭變得看得見。

## [0.1.0] - 2026-10-20

### Added

- 佔位方塊換成一條程式產生的鬥魚：寶藍色魚身、深色頭部、半月尾，魚鰭半透明、邊緣轉紅，帶隨角度變色的光澤。
- 魚會自己在缸裡逛：慢慢巡游、停下來懸停並扇動胸鰭、原地轉身張望，偶爾甩尾衝一小段再滑行；會避開缸壁，轉彎時身體彎曲並側傾。
- 魚缸：深色水色漸層、遠處的霧氣、頂光、底砂，以及魚在底砂上的柔和影子。
- 除錯面板顯示魚的游姿、速度、擺尾頻率、推力、目前意圖和目標點；`?debug` 時在缸裡標出目標點。

### Changed

- 這個階段魚不理會游標，到階段 2 加上視野和驚嚇後再做真正的反應。
- 關閉反鋸齒，閒置時的 GPU 用量約 9.5%（Intel UHD 770，1080p，30fps）。

## [0.0.0] - 2026-10-20

### Added

- 建立專案初始骨架：Vite + TypeScript（strict）+ Three.js 工具鏈（含 Vitest 與 Biome）、`sim` 與 `render` 分離並以工具強制檢查模組邊界、Lively Wallpaper 打包流程（`npm run package`）、給 AI 程式助理的文件（`AGENTS.md`），以及 CI。
- 除錯面板加入 draw calls、三角形數、GPU 名稱、WebView2 版本、JS heap、種子來源，以及 Lively 回呼、滑鼠、點擊、可見度與 rAF 中斷的事件紀錄。
- 新增 `scripts/measure-lively.ps1`，量測 Lively 整個處理程序樹的 CPU、記憶體與 GPU 用量。
- 完成 Lively 平台實測（暫停、滑鼠與點擊轉發、開發模式、localStorage、多螢幕、資源用量），結論寫在 `docs/pitfalls/lively.md` 與 `docs/pitfalls/performance.md`。
