# 學習狀態的長期保存

[ADR 0003](0003-interpretable-learning.md) 規定學習狀態存進 localStorage。階段 0 的實測發現，Lively 預設每次啟動網頁桌布都會換一個新的暫存資料夾，localStorage 跟著清空（見 [pitfalls/lively.md](../pitfalls/lively.md#localstorage-預設在每次重啟-lively-時清空)）。階段 4 讀過 Lively v2.2.1.0 的原始碼，確認桌布本身沒辦法改變這件事。

因此決定：

- **照樣存進 localStorage**，經過 `platform/storage.ts`。
- **長期保存要主人開啟 Lively 的「磁碟暫存」**（`CefDiskCache`，位置在設定 → 桌布 → 網頁瀏覽器）。開了之後，localStorage 會保留在磁碟上。Lively「自訂」面板最上面有一行說明，README 也有寫。
- **沒開時，這一輪照常學**：魚從剛認識開始，記到桌布下次重新啟動為止。頁面分不出「第一次啟動」和「沒開磁碟暫存」，所以只在除錯面板寫明記憶的來源。
- **天性不存**：種子改成桌布 origin 的雜湊。origin 由桌布資料夾的路徑決定，所以不管有沒有開磁碟暫存，每次啟動都是同一條魚。`?seed=N` 仍然優先。
- **存檔格式**：一個 JSON（`bettabyte.memory`），有版本號 `v`。內容包括信任、習慣化、時段記憶、地點記憶、熟悉度、泡泡巢、飢餓，以及上次吃東西、上次被嚇的時刻。sim 負責轉換和驗證（`sim/memory-codec.ts`），platform 負責讀寫，每 60 秒存一次，`pagehide`、頁面隱藏和 Lively 暫停時再存一次。讀不回來的存檔先另存到 `<key>.unreadable`（只留最新一份），再從頭開始。
- **讀回後補算**：依現在時刻和存檔時刻的差，套用 [ADR 0005](0005-time-of-day-is-an-input.md) 的補算。關機的時間也算進去：信任淡掉、習慣化恢復、記憶衰減、泡泡巢縮小、飢餓增加。

這份 ADR 取代 ADR 0003 Consequences 中「學習狀態要存進 localStorage」那一條；ADR 0003 的其他內容不變。

## Considered Options

- **自訂面板的文字框存檔碼**：Lively 會保存主人在文字框輸入的值，每次載入時送給頁面，但頁面寫不回去。主人得自己把一串碼抄進去，而碼每天都會過期。被否決。
- **在 `LivelyInfo.json` 的 `Arguments` 加參數**：Lively 會把每個 `--x` 改寫成 `--wallpaper-x`，而 player 沒有快取或保存的選項。重複或不認得的選項會讓 player 以代碼 87 結束，桌布直接載入失敗。行不通。
- **File System Access API**：要跳出選檔視窗，點擊也會同時點到桌面；在 Lively 裡能不能用沒有驗證。被否決。
- **本機的小幫手程式**：違反「執行時不連網、全部打包在本地」的原則，主人也要多裝一個東西。被否決。
- **CefSharp player 的快取選項**：只有主人把瀏覽器引擎換成 CefSharp 時才有作用，沒有驗證。被否決。

## Consequences

- 更新桌布時要覆蓋同一個資料夾。用 zip 重新匯入、刪掉後重裝，或搬動 Library 資料夾，路徑就會變，等於換一條沒有記憶的新魚。
- 「每個螢幕各自」配置下，兩個螢幕的魚天性相同（origin 相同），記憶各自獨立（每個螢幕有自己的資料夾）。
- 開發模式（`localhost:5173`、`5174`）各自是一條固定的魚，記憶和打包版分開。
- 學習狀態的格式改變時，要提高 `v` 並在 `memory-codec.ts` 寫遷移；讀到不認得的版本就從頭開始，不會當機。
