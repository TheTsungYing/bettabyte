# 效能與資源量測

適用時機：量 CPU、RAM、GPU，判斷新的視覺效果是否符合 [資源目標](../vision.md#資源目標)，或調整幀率與解析度時，先讀本檔。

## RAM 要分開算 Lively 本體和桌布

- **症狀**：工作管理員的 Lively 群組顯示 340 MB，看起來超過 250 MB 的目標。
- **原因**：沒有套用任何桌布時，Lively 本體（`Lively.exe` 加 Watchdog）就占了約 121 MB。屬於桌布的是 `Lively.Player.WebView2.exe` 和它底下的 `msedgewebview2.exe`，約 220 MB，其中 GPU 處理程序約 148 MB。
- **正確做法**：檢查資源目標時，只算 player 那一支處理程序樹。`scripts/measure-lively.ps1` 會列出每個處理程序，加總時扣掉 `Lively` 和 `Lively.Watchdog`。
- **驗證**：見下一節的基準數字。

## 骨架的資源基準

- **原因**：之後每個階段都要和這組數字比較，才看得出新功能的成本。
- **正確做法**：每個階段結束前，用 `scripts/measure-lively.ps1` 重量閒置、互動中、暫停中三組，有明顯變化就更新這張表。
- **驗證**：階段 0 骨架（一個方塊加魚缸邊框，2 draw calls、12 個三角形），Lively 預設設定，除錯面板關閉，各量 30 秒。CPU 是所有邏輯核心（12 個）的平均，和工作管理員的刻度相同。RAM 是 private working set，含 Lively 本體約 121 MB。GPU 是 Intel UHD 770 引擎使用率。

  | 情境 | CPU | RAM | GPU |
  |---|---|---|---|
  | 閒置，fpsCap 30 | 0.86% | 341 MB | 7.2% |
  | 游標在桌面上持續移動 | 1.35% | 341 MB | 7.4% |
  | 暫停（主螢幕最大化） | 0.07% | 343 MB | 0% |
  | 閒置，fpsCap 60 | 0.64% | 346 MB | 15.4% |
  | 閒置，renderScale 0.5 | 0.77% | 270 MB | 4.6% |
  | 閒置，除錯面板開啟 | 0.76% | 356 MB | 7.9% |
  | 沒有套用桌布 | 0.01% | 121 MB | 0% |

  多螢幕配置的數字見 [lively.md](lively.md#多螢幕配置的成本)。

## GPU 用量主要看幀率和像素數，不看場景

- **症狀**：只有 12 個三角形，內顯 GPU 仍有 7%。
- **原因**：1080p 每幀都要清除並填滿整個畫面，還有 MSAA（`antialias: true`）。成本和幀率、像素數成正比：fpsCap 從 30 調到 60，GPU 從 7.2% 變成 15.4%；renderScale 0.5（像素剩 1/4），GPU 降到 4.6%，RAM 也少了約 70 MB。
- **正確做法**：省 GPU 時優先調幀率和 renderScale，再考慮簡化場景。WebGL 預設會選內顯（`powerPreference: 'low-power'`，面板的 `gpu` 列顯示 Intel UHD 770），所以 GPU 數字要以內顯為準。
- **驗證**：見上一節的基準表。

## 量測時要關掉除錯面板

- **原因**：面板開啟時，有一個獨立的 rAF 探針和 0.5 秒的計時器在跑，會多耗 GPU 和記憶體（GPU 從 7.2% 變成 7.9%，RAM 多約 15 MB）。遠端除錯（DevTools Protocol）也會增加負擔。
- **正確做法**：量資源前，先在 Lively 的設定裡關掉「Show debug overlay」，並用沒有遠端除錯參數的方式啟動 Lively。
- **驗證**：見基準表的「除錯面板開啟」那一列。
