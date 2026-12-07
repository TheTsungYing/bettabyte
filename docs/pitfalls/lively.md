# Lively Wallpaper

適用時機：動到 `src/platform/lively.ts`、`lively/*.json`、打包流程，或在 Lively 裡測試行為時，先讀本檔。

除非另外註明，以下結論的實測環境都是：Lively 2.2.1.0（winget 安裝版）、WebView2 155.0.4283.62、Windows 11 26200、兩個 1920×1080 螢幕（主螢幕 100Hz）、i5-12500、Intel UHD 770 加 GTX 1660 SUPER，日期 2026-10-20。

## localStorage 預設在每次重啟 Lively 時清空

- **症狀**：每次重啟 Lively，localStorage 裡的東西都不見了（階段 0 時是 `bettabyte.seed`，魚的種子每次重新產生）。
- **原因**：WebView2 的 user data 資料夾由 Lively 的 `Settings.json` 中的 `CefDiskCache` 決定：
  - 預設 `false`：每次啟動 player 都用一個新的 `%TEMP%\Lively Wallpaper\CEF\<隨機名稱>`。舊資料夾不是在結束時刪掉，而是下次 Lively 啟動時清空。重開機、重啟 Lively、重新套用桌布或換桌布再換回來、螢幕重新接上，都會重新啟動 player；一般的鎖定和解鎖不會（只有桌布當掉或 WorkerW 失效時才會重新套用）。
  - `true`：改用 `%LOCALAPPDATA%\Lively Wallpaper\WebView2\Lively.Player.WebView2\PerScreen\Monitor_<N>`。「延伸」和「複製」配置各有自己的資料夾。`<N>` 是螢幕的列舉順序，可能會變。

  開關在介面上的位置：設定 → 桌布 → 插件 → 網頁瀏覽器 →「磁碟暫存」（英文介面是 Wallpaper → Plugins → Web browser → Disk cache）。切換只會存設定，不會重新啟動任何東西，要重新套用桌布才生效，不必重啟 Lively。從 2.2.0.0 以前的版本升級時，這個值會被重設成 `false`。

  此外，頁面的 origin 是 `https://<16 個十六進位字元>.localhost`，取的是桌布 HTML 所在資料夾完整路徑的 SHA-1 前 8 bytes，所有螢幕相同。路徑一變（重新匯入 zip 會建立新的隨機資料夾、搬動 Library），origin 就變，資料也跟著換。
- **正確做法**：
  - 不要假設 localStorage 會保留。所有讀寫經過 `src/platform/storage.ts`，讀不到時要能正常運作。
  - 長期保存靠主人開啟磁碟暫存（[ADR 0006](../adr/0006-long-term-memory.md)）；自訂面板最上面的說明和 README 會提醒主人。天性不存，由 origin 推導。
  - 更新已安裝的桌布時，覆蓋同一個資料夾，不要重新匯入 zip，否則就是一條新的魚。
  - 重啟 Lively 時 player 直接結束，收不到 `pagehide`，所以收到暫停（`livelyWallpaperPlaybackChanged`）和頁面隱藏時就立刻存檔（`main.ts`、`memory-store.ts`），不等下一個整分鐘。
- **驗證**：預設設定下重啟 Lively 兩次，種子都重新產生，user data 資料夾名稱每次不同。`CefDiskCache=true` 時，重啟 Lively、切到別的桌布再切回來，種子都相同。把桌布資料夾複製成新名稱再套用，origin 從 `231cb5c2a9538068` 變成 `2ee7267694e27843`，種子也重新產生。階段 4（2026-10-21）讀 v2.2.1.0 原始碼確認暫存資料夾的生命週期、介面位置和 origin 的算法：`WebView2UserDataFactory.cs`、`WallpaperPluginFactory.GetWebView2UserDataDir`、`AppInitializer.CleanTempFiles`、`SettingsWallpaperView.xaml`、`LinkUtil.GetStableHostName`。同一天在 Lively 實測 `bettabyte.memory`：磁碟暫存關閉時，按餵食按鈕讓信任到 0.09、等它存檔，再用 `setwp` 重新套用，記憶回到「從頭開始」，天性和種子不變；Lively 關閉時直接改 `Settings.json` 的 `CefDiskCache` 為 `true` 再啟動，Lively 照用這個值，user data 改用 `PerScreen\Monitor_1`。同樣餵食、存檔後重啟 Lively，信任、飢餓、泡泡巢都讀回。重啟 Lively 時 player 直接結束，沒有存到 `pagehide`，最後不到一分鐘的變化會遺失。

## 桌布沒辦法自己讓資料保留，也寫不回 Lively

- **症狀**：想在 `LivelyInfo.json` 加參數，或從頁面把資料交給 Lively，讓記憶不必靠磁碟暫存。
- **原因**：
  - Lively 會把 `Arguments` 裡每個以 `--` 開頭的字改寫成 `--wallpaper-<其餘>`，再接到 player 的命令列後面（`WebWebView2.cs`）。player 的選項沒有快取或保存相關的項目；Lively 本身已經用 `--wallpaper-user-data` 傳資料夾。
  - player 用 CommandLineParser 2.9.1 的預設設定：選項重複或不認得時，player 以代碼 87 結束，Lively 回報「Unknown options are passed」，桌布載入失敗。布林選項是開關，寫 `--x false` 一樣會打開。
  - 溝通只有一個方向：Lively 呼叫頁面的全域函式（`livelyPropertyListener`、`livelyWallpaperPlaybackChanged` 等）。原始碼裡沒有 `WebMessageReceived`、`AddHostObjectToScript` 或 `PostWebMessage`，頁面的下載也會被取消。localStorage、IndexedDB 都在同一個 user data 資料夾。
- **正確做法**：
  - `Arguments` 只放已知安全的選項：`--pause-event`、`--system-information`、`--system-nowplaying`、`--verbose-log`。不要放 `--user-data`、`--audio-id`、`--debug`、`--scale`：Lively 在某些情況下自己會傳，重複就會失敗。
  - 需要保留的東西交給 localStorage 和磁碟暫存（見上一節）。
- **驗證**：階段 4（2026-10-21）讀 v2.2.1.0 原始碼（commit 6860a40），並和預設分支 `core-separation` 比對，相關部分沒有變。沒有在 Lively 裡實際試過加錯參數。

## 自訂面板的 label 與 textbox

- **原因**：Lively 2.2 的屬性型別有 slider、textbox、dropdown、folderDropdown、scalerDropdown、button、color、checkbox、label，大小寫不分；不認得的型別會讓自訂面板顯示錯誤。
  - `label` 是唯讀文字，面板顯示的是它的 `value`（不是 `text`），不會送給頁面。
  - `textbox` 每打一個字就呼叫一次 `livelyPropertyListener`；面板關閉時把值寫進 SaveData 的屬性副本，之後每次載入都會送給頁面。頁面沒辦法改它。
- **正確做法**：給主人看的說明用 `label`（`lively/LivelyProperties.json` 最上面的 `memoryNote`）。新增屬性後要處理屬性副本，見下面「新增屬性後」一節。
- **驗證**：階段 4 讀原始碼確認。實測：刪掉屬性副本後套用，Lively 依新檔重建的副本裡有 `memoryNote`（`type: label`）；載入時頁面收到其他七個屬性，沒有收到 `memoryNote`。面板上的實際樣子，留給主人驗收時看。

## 暫停時 rAF 會停，但 visibilitychange 不會觸發

- **症狀**：桌布被暫停時，`document.visibilityState` 一直是 `visible`，`visibilitychange` 從未觸發。
- **原因**：Lively 暫停時，會用 `DebugActiveProcess` 凍結 WebView2 的 GPU 子處理程序，同時呼叫 `livelyWallpaperPlaybackChanged`。頁面本身沒有被隱藏：rAF 完全停止，但計時器和 JS 照常執行。
- **正確做法**：
  - 以 `livelyWallpaperPlaybackChanged` 作為主要的暫停訊號。
  - 迴圈由 rAF 驅動，所以即使沒有收到回呼也會自然停下，恢復時靠 `MAX_FRAME_GAP_MS` 避免補跑。
  - 暫停期間不要依賴 `setInterval` 會停：它照常執行，會持續耗 CPU。
- **驗證**：

  | 情境 | `IsPaused:true` | 恢復（`false`） | rAF | `visibilitychange` |
  |---|---|---|---|---|
  | 主螢幕最大化視窗 | 0.9 秒內 | 視窗關閉後約 0.5 秒 | 停止約 7.5 秒 | 無 |
  | 主螢幕無邊框全螢幕 | 0.7 秒內 | 約 0.5 秒 | 停止約 8 秒 | 無 |
  | Lively「暫停」（`app --play false`） | 0.6 秒內 | 立即 | 停止約 8 秒 | 無 |
  | 鎖定畫面（Win+L） | 0.5 秒內 | 解鎖時 | 停止約 27 秒 | 無 |
  | 一般視窗取得焦點、第二螢幕全螢幕、切換虛擬桌面 | 不暫停 | — | 照常 | 無 |

  每一種 rAF 停止的情境，計時器的次數都和經過時間相符。以上都是 Lively 的預設暫停規則：其他程式取得焦點時不暫停，全螢幕或最大化時暫停，以單一螢幕判斷。原始碼：`Lively.Player.WebView2/Form1.cs`。

## 暫停回呼需要 `--pause-event true`

- **症狀**：沒有設定時，`livelyWallpaperPlaybackChanged` 從未被呼叫。
- **原因**：Lively 把 `LivelyInfo.json` 的 `Arguments` 原樣附加到 player 的命令列。只有含 `--pause-event true` 時，才會變成 `--wallpaper-pause-event true`。
- **正確做法**：保留 `"Arguments": "--pause-event true"`。回呼的 `data` 是 JSON **字串** `{"IsPaused":true}`，不是物件。
- **驗證**：在 player 的命令列看到 `--wallpaper-pause-event true`，頁面收到的值是字串型別。

## 屬性值的型別依控制項而不同

- **症狀**：dropdown 拿到數字而不是選項文字；slider 拿到小數。
- **原因**：`livelyPropertyListener(name, val)` 收到的 `val`：
  - slider：number（小數，例如 0.75、0.55；wiki 寫 Integer，實際上不是）
  - dropdown：選項索引（從 0 開始的 number）
  - checkbox：boolean
- **正確做法**：在 `lively.ts` 依控制項型別轉換。頁面載入後約 1 秒內，Lively 會依 `LivelyProperties.json` 的順序，對每個屬性各呼叫一次。「重設」會把所有預設值各重送一次，頁面不會重新載入。
- **驗證**：用除錯面板的事件紀錄實測，屬性值用 `Lively.exe setprop` 修改。

## 開發模式沒有屬性，預設也沒有暫停回呼

- **症狀**：Lively 指向 `http://localhost:5173` 時，`livelyPropertyListener` 從未被呼叫，最大化時也收不到暫停回呼。
- **原因**：網址型桌布（`LivelyInfo.json` 的 `Type: 3`）的 player 以 `--wallpaper-type online` 啟動，`--wallpaper-property` 是空的。由介面新增的網址桌布不帶 `Arguments`。
- **正確做法**：
  - 開發模式下要調屬性，用網址參數或除錯面板，或改用打包版（`npm run package`）測試。
  - 要在開發模式拿到暫停回呼，在 Lively Library 裡手動建一個桌布資料夾，`LivelyInfo.json` 填 `"Type": 3`、`"FileName": "http://localhost:5173/?debug"`、`"IsAbsolutePath": true`、`"Arguments": "--pause-event true"`，然後重啟 Lively。資料夾裡放 `LivelyProperties.json` 也沒有用。
  - 開發模式的 origin 是 `http://localhost:5173`，localStorage 和打包版分開。
  - 熱更新可用：Vite 會整頁重新載入，桌布上立即看到變更。
  - 即使沒有回呼，暫停時 rAF 一樣會停（見上一節）。
- **驗證**：讀 player 命令列；改 `renderer.ts` 的背景色並存檔後，桌布在 4 秒內整頁重新載入，換成新顏色。

## 滑鼠移動在視窗上也會轉發，而且是 pointermove

- **症狀**：游標在一般視窗、工作列上移動時，魚也收得到游標。
- **原因**：Lively 依 raw input 轉發滑鼠，並把座標換算成桌布視窗的座標，頁面收到的是 `pointermove`（`pointerType: "mouse"`）加上 `mousemove`。是否轉發由 Lively 設定決定：
  - `InputForward`：預設 `1`（滑鼠）。設為 `0` 時完全不轉發。
  - `MouseInputMovAlways`：預設 `true`。游標在套用桌布的螢幕上就轉發，包括在視窗和工作列上。設為 `false` 時，只有桌面取得焦點時才轉發。
- **正確做法**：
  - `platform/input.ts` 監聽 `pointermove` 即可。
  - 不要把「收到游標」當成「主人正在看桌面」：視窗上的游標也會送進來，而且 `clientY` 可能超出工作區（工作列上的值可達 1067）。
  - 其他螢幕上的游標收不到；最大化或全螢幕時桌布暫停，也收不到。
  - 用 `SetCursorPos` 移動游標不會被轉發，自動化測試要用 `SendInput`／`mouse_event`。
- **驗證**：預設設定下，在空白桌面、PecoFence 面板、一般視窗、工作列上移動都收到 `pointermove`；在第二個螢幕上收不到。`MouseInputMovAlways=false` 時，點過桌面後才收得到，在視窗上收不到。`InputForward=0` 時都收不到。1.5 秒注入 90 次移動，頁面收到約 55 到 59 次。

## 左鍵點擊會轉發，會和桌面工具搶同一個點擊

- **症狀**：點桌面時，桌布收到點擊，桌面本身（圖示選取、Fences 這類工具）也同時反應。
- **原因**：左鍵按下、放開都會轉發，頁面收到 `pointerdown → pointerup → click`；雙擊也會收到 `dblclick`；拖曳框選會收到按下和放開。右鍵完全不轉發：Windows 會開啟桌面選單，頁面只收到 `blur`。
- **正確做法**：
  - 點擊互動（例如敲玻璃、餵食）設計成單擊就能完成，不依賴右鍵。不要用雙擊當操作：很多桌面工具把「雙擊空白桌面」當成快捷鍵（PecoFence 會隱藏所有分組）。
  - 主人自己在桌面上的操作也會轉發：雙擊開圖示、拖曳框選。`platform/clicks.ts` 只讓單擊通過，雙擊和拖曳都丟掉；單擊要等 0.4 秒，確定不是雙擊的前半。
  - 只有桌面是**前景視窗**時才轉發點擊，在一般視窗裡點擊不會轉發（游標移動則不論在哪都轉發）。判斷看的是前景視窗，不是游標底下的視窗，所以從其他程式切回桌面的那一下，按下和放開可能只收到一個。沒有配對的按下或放開要丟掉。
- **驗證**：在空白桌面單擊、雙擊、右鍵、拖曳，以及點 PecoFence 圖示，各記錄一次。「只在前景是桌面時轉發」讀自原始碼（v2.2.1.0 的 `WinDesktopCore.cs`：按下、放開要求 `IsDesktop()`，也就是前景視窗是 `Progman` 或桌面的 `WorkerW`；`MouseInputMovAlways` 只影響移動），切回桌面那一下的實際行為還沒實測。

## 新增屬性後，Lively 可能還在用舊的屬性副本

- **症狀**：`LivelyProperties.json` 加了新屬性，但不確定 Lively 的「自訂」面板和載入時的呼叫會不會出現它們。
- **原因**：桌布套用過之後，Lively 會在 `%LOCALAPPDATA%\Lively Wallpaper\Library\SaveData\wpdata\<桌布資料夾>\<螢幕編號>\LivelyProperties.json` 存一份副本，之後讀的是這份副本，不是桌布資料夾裡的原檔。
- **正確做法**：更新已安裝的桌布、而且屬性有增減時，先記下副本裡的值，刪掉副本，再套用桌布，讓 Lively 依新的原檔重建；需要的話再用 `setprop` 把值設回去。用 zip 重新匯入會建新的資料夾，不受影響，但 origin 和 localStorage 會跟著換（見上面 localStorage 一節）。
- **驗證**：階段 3（2026-10-21）刪掉副本後重新套用，載入時依新檔的順序收到 `clickInteraction`、`dayNight`、`lightsOn`、`lightsOff`、`fpsCap`、`renderScale`、`showDebug`，副本也依新檔重建。沒有試「不刪副本」會怎樣。

## 按鈕與時刻下拉選單

- **原因**：按鈕屬性在載入時不會被呼叫，按下時呼叫 `livelyPropertyListener(name, true)`。下拉選單一樣送索引，所以列出 `00:00`～`23:00` 二十四項的選單，索引就是小時。
- **正確做法**：按鈕的每一次呼叫都當成一次真的按下（`platform/lively.ts` 的 `FEED_BUTTON`）。時刻選單的項目順序不要改，否則索引就不是小時。
- **驗證**：階段 3 實測，載入時沒有收到 `feed`；`Lively.exe setprop --property "feed=true"` 送到的是 boolean `true`；`dayNight=1`、`lightsOff=11` 送到的是 number。

## 多螢幕配置的成本

- **原因**：Lively 有三種配置：
  - 每螢幕各自：每個螢幕一個獨立的 player。
  - 延伸：一個 player，畫布橫跨所有螢幕（兩個 1080p 是 3840×1080）。
  - 複製：每個螢幕一個 player。
- **正確做法**：
  - 每個 player 各自一份種子和儲存，所以「每螢幕各自」和「複製」都會出現兩條不同的魚，資源也加倍。
  - 「延伸」只有一條魚，但畫素加倍，魚缸會跨過螢幕接縫。
  - 支援範圍見 roadmap 的已決事項。
- **驗證**：兩個 1080p 螢幕、閒置 30fps、量測 20 秒：

  | 配置 | player 數 | 畫布 | CPU | RAM（含 Lively 本體） | GPU |
  |---|---|---|---|---|---|
  | 單螢幕 | 1 | 1920×1080 | 0.86% | 341 MB | 7.2% |
  | 每螢幕各自 | 2 | 1920×1080 ×2 | 1.55% | 568 MB | 15.5% |
  | 延伸 | 1 | 3840×1080 | 0.39% | 450 MB | 17.0% |
  | 複製 | 2 | 1920×1080 ×2 | 1.88% | 563 MB | 15.3% |

## `AppVersion` 沒有作用

- **原因**：讀取 Library、解壓 zip 的程式碼都沒有讀這個欄位。
- **正確做法**：維持 `2.2.1.0` 即可，不必隨 Lively 版本更新。
- **驗證**：把 `AppVersion` 改成 `99.0.0.0` 放進 Library 後套用，照常載入。原始碼中的 `WallpaperLibraryFactory.cs`、`ZipExtract.cs`、`LivelyInfoUtil.cs` 都沒有使用這個欄位。

## 本機桌布由虛擬主機提供，不是 file://

- **症狀**：直接用瀏覽器開 `dist/index.html` 是一片空白。
- **原因**：Lively 透過 WebView2 虛擬主機（`https://<雜湊>.localhost/index.html`）載入本機桌布，所以 ES module 可以正常運作；一般瀏覽器用 file:// 開則會被擋下。
- **正確做法**：要在本機檢查建置結果，用 `npm run preview`。
- **驗證**：用 DevTools Protocol 讀到 origin 為 `https://231cb5c2a9538068.localhost`。

## zip 匯入需要 LivelyInfo.json 在根目錄

- **原因**：Lively 的 `ZipExtract` 只認根目錄的 `LivelyInfo.json`。
- **正確做法**：`scripts/package-lively.mjs` 會把 `dist/*`、`lively/*.json` 和 `lively/thumbnail.jpg` 一起放到 zip 根目錄，請維持這個結構。

## 桌布庫的縮圖要自己附上

- **症狀**：桌布庫的卡片沒有預覽圖，或在卡片上按「Edit」之後，縮圖被換成一張當下的截圖。
- **原因**：`LivelyInfo.json` 的 `Thumbnail` 是相對於桌布資料夾的路徑。zip 匯入和套用桌布都不會自己截圖，只有卡片的「Edit」會刪掉原本的縮圖、換成截圖。Lively 沒有縮圖快取。
- **正確做法**：`lively/thumbnail.jpg` 是 16:9 的 768×432 JPEG，`LivelyInfo.json` 填 `"Thumbnail": "thumbnail.jpg"`。更新已安裝的桌布時，連同縮圖和 `LivelyInfo.json` 一起覆蓋，再關掉、重新打開 Lively 主視窗。不要在卡片上按「Edit」。縮圖檔不存在時，桌布照常載入。
- **驗證**：階段 5 讀 v2.2.1.0 原始碼：`LivelyInfoModel.cs:13-14`、`WallpaperLibraryFactory.cs:67-75`、`LibraryViewModel.cs:556-570`。2026-11-04 覆蓋已安裝的資料夾，桌布庫卡片上的樣子由主人確認。

## 在 Lively 裡自動測試與除錯

- **症狀**：設定裡的 `WebDebugPort` 只會開一個 DevTools 視窗，沒有可以連線的 port；Lively 主視窗不接受模擬的點擊。
- **正確做法**：
  - 啟動 Lively 前，在**同一個處理程序**設定環境變數 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`，之後就能用 `http://127.0.0.1:9223/json` 和 DevTools Protocol 讀寫桌布頁面。不要設成系統環境變數，其他 WebView2 程式也會受影響。同時有兩個 player 時，只有一個能取得這個 port。
  - 用 `Lively.exe` 的命令列操作，不要點 GUI：`setwp --file <Library 裡的資料夾> [--monitor N]`、`closewp --monitor -1`、`setprop [--monitor N] --property "名稱=值"`、`app --play false|true`、`app --layout per|span|duplicate`、`app --showApp false`、`app --shutdown true`。
  - Library 是在 Lively 啟動時讀取的。直接放進 `%LOCALAPPDATA%\Lively Wallpaper\Library\wallpapers\<資料夾>` 的桌布，要重啟 Lively 才能用 `setwp` 套用。
  - 量資源用量：`scripts/measure-lively.ps1`。量的時候要關掉除錯面板，也不要開遠端除錯。
- **驗證**：本專案階段 0 的實測全部用這個方法完成。

## 游標的移動量要依實際經過的時間平均

- **症狀**：游標只是慢慢移動，魚卻被嚇到。
- **原因**：`platform/input.ts` 會累加兩個 sim tick 之間游標走過的路徑長度，sim 再用這個長度算游標速度。頁面的 rAF 變慢或停住時（瀏覽器分頁在背景被節流，或 Lively 暫停後恢復，見上面「暫停時 rAF 會停」），`pointermove` 照常累積，下一個 tick 就收到好幾秒份的移動量，看起來像突然甩了一下。
- **正確做法**：`takeTravel(nowMs, dtSec)` 先把累積的路徑長度除以實際經過的時間，再換算成一個 tick 的移動量。一幀裡跑好幾個 tick 時，只有第一個 tick 拿到移動量，其他是 0；這只會讓速度看起來稍微低一點，不會造成誤判。
- **驗證**：在 Claude 桌面版的內建瀏覽器實測，日期 2026-10-21。瀏覽器窗格隱藏時，rAF 每秒只跑約 1 次。修正前，慢慢移動游標，魚觸發了驚嚇；修正後，同一段移動只讓魚注視，游標停住 3 秒後去查看。單元測試見 `src/platform/input.test.ts`。這個坑是在瀏覽器驗證的，Lively 暫停期間是否還會收到 `pointermove`，沒有另外量。
