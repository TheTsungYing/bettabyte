# Lively Wallpaper

適用時機：動到 `src/platform/lively.ts`、`lively/*.json`、打包流程，或在 Lively 裡測試行為時，先讀本檔。

## 暫停回呼預設不會觸發

- **症狀**：全螢幕時 Lively 暫停了桌布，但 `livelyWallpaperPlaybackChanged` 從來沒被呼叫。
- **原因**：這個回呼只有在 `LivelyInfo.json` 的 `Arguments` 含 `--pause-event true` 時才會啟用（Lively 內部轉成 `--wallpaper-pause-event`）。另外，Lively 暫停的只是渲染，JavaScript 會繼續執行。
- **正確做法**：保留 `"Arguments": "--pause-event true"`。收到 `{"IsPaused": true}` 時，自己停掉 sim 與 rAF 迴圈。回呼的 `data` 是 JSON **字串**，不是物件。
- **驗證**：讀 Lively 原始碼（`Lively.Player.WebView2/Form1.cs`）與 wiki Web Guide IV。尚未在安裝版的 Lively 中實測，留待階段 0。

## 屬性值的型別依控制項而不同

- **症狀**：dropdown 拿到數字而不是選項文字；slider 拿到小數。
- **原因**：`livelyPropertyListener(name, val)` 收到的 `val`：
  - slider：double（wiki 寫 Integer，但原始碼是 double）
  - dropdown：選項索引（從 0 開始）
  - checkbox：boolean
- **正確做法**：在 `lively.ts` 依控制項型別轉換。頁面載入完成後，Lively 會對每個屬性各呼叫一次，之後每次變更再呼叫。
- **驗證**：讀 `schemas/livelyPropertiesSchema.json` 與 `LivelyControls/*.cs`。

## 本機桌布由虛擬主機提供，不是 file://

- **症狀**：直接用瀏覽器開 `dist/index.html` 是一片空白。
- **原因**：Lively 透過 WebView2 虛擬主機（`https://<hash>.localhost/index.html`）載入本機桌布，所以 ES module 可以正常運作；一般瀏覽器用 file:// 開則會被擋下。
- **正確做法**：要在本機檢查建置結果，用 `npm run preview`。
- **驗證**：讀 `CoreWebView2Extensions.cs`、`WebWebView2.cs`。

## zip 匯入需要 LivelyInfo.json 在根目錄

- **原因**：Lively 的 `ZipExtract` 只認根目錄的 `LivelyInfo.json`。
- **正確做法**：`scripts/package-lively.mjs` 會把 `dist/*` 和 `lively/*.json` 一起放到 zip 根目錄，請維持這個結構。

## 待階段 0 實測

- Lively 指向 `http://localhost:5173`（開發模式）時，很可能**不會**讀我們的 `LivelyInfo.json` 和 `LivelyProperties.json`。如果是這樣，開發模式下就沒有暫停回呼，也沒有自訂面板，只剩 `visibilitychange` 這條暫停路徑。
- Lively 轉發的滑鼠輸入，是否會以 `pointermove` 事件送達頁面。
- `AppVersion` 是否有實際作用。目前設為 `2.2.1.0`，讀過的載入程式碼沒有檢查它。
