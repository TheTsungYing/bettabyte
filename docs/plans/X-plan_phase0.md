# 計畫：階段 0 技術驗證

- **基準**：`e59d395`（基礎架構）
- **目標**：把現有骨架放進 Lively 實測平台行為和資源用量，把結論寫進文件。驗收標準見 [roadmap 階段 0](../roadmap.md#0-技術驗證)。
- **狀態**：已完成（`X-` 前綴）

## 分工

| 誰 | 做什麼 |
|---|---|
| 代理 | 擴充除錯面板、寫量測腳本與測試清單、把結果寫進文件、commit |
| 主人 | 在 Lively 裡照清單逐項操作，把觀察和數字填回清單 |

## 1. 除錯面板擴充

面板維持每 500ms 更新一次，只在 `?debug` 或 Lively 的 `showDebug` 開啟時顯示。

| 區塊 | 內容 | 來源 |
|---|---|---|
| 幀 | fps、平均幀間隔、CPU 工作時間（平均／視窗內最大）、sim tick | 既有 `onFrame` |
| 渲染 | draw calls、三角形數、geometries、textures | `renderer.info`，由 `src/render` 以唯讀 stats 物件提供，不讓 debug 依賴 three |
| 環境 | GPU 名稱、視窗尺寸 × devicePixelRatio、實際 pixelRatio | WebGL context、`window` |
| 記憶體 | JS heap 已用／總量（`performance.memory` 不存在時顯示 n/a） | `performance.memory` |
| 儲存 | 種子值和來源（網址／已存／新產生）、localStorage 是否可寫 | `main.ts` 的 `resolveSeed` 改為回傳來源 |
| 事件紀錄 | 最近 12 筆，每筆有時間（`HH:MM:SS.mmm`）、事件、值 | 見下表 |

事件紀錄涵蓋的事件：

| 事件 | 記錄的值 | 用途 |
|---|---|---|
| `livelyPropertyListener` | 屬性名、原始值與 `typeof` | 驗證開發模式是否呼叫、各控制項的實際型別 |
| `livelyWallpaperPlaybackChanged` | 原始字串 | 驗證暫停回呼 |
| `pointermove`、`mousemove` | 連續觸發合併成一筆，顯示次數、最後座標、`pointerType` | 判斷 Lively 轉發的滑鼠是否以 pointer 事件送達 |
| `pointerdown`、`click` | 按鍵、座標 | 判斷點擊是否轉發 |
| `visibilitychange` | `visibilityState` | 驗證最小化、全螢幕時的行為 |
| `resize` | 新尺寸 | 驗證多螢幕「延伸」模式的畫布大小 |
| 迴圈暫停 | 暫停原因集合（`lively`、`hidden`） | 確認我們自己有停下來 |
| rAF 中斷 | 中斷秒數、期間 `setInterval` 心跳次數 | 判斷平台是否停掉 rAF、JS 是否仍在跑 |

**rAF 探針**：面板開啟時，另跑一個獨立的 rAF 計數器和 1 秒的 `setInterval` 心跳，不受我們的迴圈暫停影響。rAF 間隔超過 1 秒就記一筆「rAF 中斷 N 秒，心跳 M 次」。M 接近 N 代表 JS 仍在跑、只有 rAF 被停；M 為 0 代表整個頁面被凍結。探針本身會耗電，所以量 CPU 時要關掉面板。

**實作要點**
- 新增 `src/debug/event-log.ts`：固定長度的環狀紀錄，連續同類事件就地合併，不在高頻事件中配置新物件或字串；格式化只在面板更新時做。
- `src/platform/lively.ts` 的 `LivelyBridgeHandlers` 加上選用的 `onRaw`，在解析前把原始呼叫交給呼叫端，忽略的屬性和格式錯誤的 payload 也會記到。
- `src/render/renderer.ts` 加上 `stats` 唯讀屬性，每幀覆寫同一個物件。
- DOM 事件監聽放在 `src/debug/`（純除錯用途），由 `main.ts` 組裝。
- Vitest：`event-log`（合併、環狀覆寫、格式化）、`lively` 的 `onRaw`、面板文字的純格式化函式。
- 用瀏覽器預覽目視確認面板，並在除錯面板確認擴充後幀時間沒有明顯增加。

## 2. 量測腳本（選用，建議做）

`scripts/measure-lively.ps1`：找出 Lively 和它底下所有子行程（含 `msedgewebview2.exe`），取樣 30 秒，輸出 CPU 平均％、記憶體（私有工作集）總和、GPU 引擎使用率。工作管理員是規格要求的主要方法；腳本用來取得可重現、可貼回清單的數字，之後的階段也能沿用來檢查資源目標。

## 3. 測試清單

寫在 [X-phase0-checklist.md](X-phase0-checklist.md)，每項有「操作」「看什麼」「結果」欄，主人直接填結果。涵蓋：

1. **準備**：`npm run package` 匯入 zip；開啟 `showDebug`。
2. **資源用量**（面板關閉時量）：閒置、滑鼠在桌面上持續移動、全螢幕暫停中，各量 30 秒的 CPU、RAM、GPU。另外量一次 fpsCap 60 和 renderScale 0.5 的差異。
3. **滑鼠轉發條件**：游標在空白桌面、桌面圖示上、視窗上、工作列上、另一個螢幕；Lively 的滑鼠輸入設定開與關；隱藏桌面圖示時。看事件紀錄出現的是 `pointermove` 還是只有 `mousemove`。
4. **點擊**：在空白桌面與圖示上單擊、雙擊，看是否出現 `pointerdown`／`click`，以及桌面圖示選取是否受影響。
5. **暫停**：同螢幕最大化視窗、F11 全螢幕、全螢幕影片或遊戲、只切換焦點、最小化全部視窗、切換虛擬桌面、另一個螢幕全螢幕。看暫停回呼、`visibilitychange`、rAF 中斷、恢復後畫面是否正常。
6. **開發模式**：Lively 新增網址 `http://localhost:5173/?debug`。看熱更新（改 `renderer.ts` 的顏色）、是否有 `livelyPropertyListener` 呼叫、是否有暫停回呼。
7. **localStorage**：記下種子，重啟 Lively、重開機、重新套用桌布、更新 zip 後再看種子是否相同、來源是否為「已存」。
8. **屬性型別**：在 Customise 面板拉 slider、切 dropdown、勾 checkbox，對照紀錄中的型別。
9. **AppVersion**：匯入 `AppVersion` 改成 `99.0.0.0` 的 zip，看 Lively 是否拒絕。
10. **多螢幕**：Lively 的「每螢幕」「延伸」「複製」三種配置，看畫布尺寸和資源用量（「複製」是否產生兩個 WebView）。

## 4. 回填文件

主人回報後：
- `docs/pitfalls/lively.md`：「待階段 0 實測」每一項改寫成已驗證的坑（附 Lively 版本、實測數字），既有各節的「驗證」欄補上實測。
- `docs/roadmap.md`：階段 0 改為完成；決定「多螢幕」並移出待決事項。
- 若實測結果推翻 ADR 0004 的暫停策略，另寫新的 ADR。
- `CHANGELOG.md` 的 `[Unreleased]` 加一行（除錯面板的新監測資訊）。
- 本計畫和清單加上 `X-` 前綴，打 tag `v0.0.0`。

## 已確認

- 量測腳本要做。
- 階段 0 完成後打 tag `v0.0.0`。

## 執行結果

- 主人同意後，由代理用 winget 安裝 Lively 2.2.1.0，以命令列、注入的滑鼠輸入、截圖和 DevTools Protocol 自動跑完清單。主人只做了「鎖定畫面後重新登入」。
- 沒做的項目：在 Lively 介面上拖曳 slider（Lively 主視窗不接受模擬點擊；屬性改用 `setprop` 測）、真正的全螢幕遊戲或影片（以無邊框全螢幕視窗代替）、重新開機（`CefDiskCache` 開啟時資料在 `%LOCALAPPDATA%`，結論同重啟 Lively）。
- 結論寫在 [pitfalls/lively.md](../pitfalls/lively.md) 和 [pitfalls/performance.md](../pitfalls/performance.md)。roadmap 新增待決事項「長期保存」，「多螢幕」改列為已決事項。
- 測試結束後，Lively 已還原成安裝時的設定，沒有套用任何桌布，也沒有在執行。

