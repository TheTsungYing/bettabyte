# 階段 0 實測清單

> 已於 2026-10-20 執行完畢，結論見 [pitfalls/lively.md](../pitfalls/lively.md)。本清單保留下來，供 Lively 改版後重測使用。

搭配 [X-plan_phase0.md](X-plan_phase0.md)。依序操作，把觀察填進每項的「結果」。數字直接貼量測腳本的輸出即可。不確定怎麼判讀時，照原樣描述看到的東西。

## 除錯面板速查

`?debug` 或 Lively 的 Customise →「Show debug overlay」開啟。每 0.5 秒更新。

| 列 | 意思 |
|---|---|
| `fps`、`interval` | 實際渲染幀率、平均幀間隔 |
| `work` | 每幀 sim + 渲染花的 CPU 時間（平均、0.5 秒內最大） |
| `loop` | `running`，或 `paused (lively, hidden)` 這類暫停原因 |
| `draw` | draw calls、三角形數、geometry 和 texture 數 |
| `view` | 視窗尺寸、devicePixelRatio、實際渲染 pixelRatio |
| `gpu`、`web` | WebGL 用的 GPU、WebView2 版本 |
| `heap` | JS heap 已用／總量 |
| `seed` | 魚的種子和來源：`url`、`stored`（從 localStorage 讀回）、`new`（新產生，後面標示有沒有存成功） |
| 事件紀錄 | 最近 12 筆事件，格式 `時間 事件 [xN 次數] 內容 [座標]` |

事件紀錄裡的事件：

| 事件 | 意思 |
|---|---|
| `lively-prop` | Lively 呼叫 `livelyPropertyListener`；顯示 `名稱 = 原始值 (JS 型別)` |
| `lively-playback` | Lively 呼叫 `livelyWallpaperPlaybackChanged`；顯示原始字串 |
| `pointermove`、`mousemove` | 滑鼠移動；連續移動合併成一筆，`x37` 是次數 |
| `pointerdown`、`click` | 按下與點擊；`btn0` 是左鍵、`detail2` 是雙擊 |
| `visibility` | `visibilitychange`，值是 `visible` 或 `hidden` |
| `resize` | 視窗大小改變 |
| `loop` | 我們的迴圈暫停或恢復 |
| `raf-gap` | rAF 停了超過 1 秒。`timer ticks 24/24`：期間計時器跑了 24 次、正常應該 24 次。接近正常代表 JS 還在跑、只有 rAF 被停；0 代表整個頁面被凍結 |

面板開著時，有一個獨立的 rAF 探針在跑，會影響耗電。**量 CPU／GPU 時一定要關掉面板**。

## 0. 準備

1. `npm run package`，產出 `release/bettabyte-0.0.0.zip`（我已經產好了一份）。
2. Lively → 新增桌布 → 選這個 zip，套用到**主螢幕**。
3. Lively 設定 →「效能」：記下目前的暫停規則（其他程式取得焦點／最大化／全螢幕時的動作）。測試 5 之前不要改。

**結果**
- Lively 版本（關於頁面）：
- 面板 `web` 列（WebView2 版本）：
- 面板 `gpu` 列：
- 效能設定的預設值：

## 1. 資源用量

每個情境用量測腳本量 30 秒。腳本會先倒數 5 秒，讓你切到要量的狀態：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/measure-lively.ps1 -Label idle
```

量之前確認面板是關的。每次切換情境後，先等 10 秒讓數字穩定再量。

| 情境 | 操作 | `-Label` |
|---|---|---|
| 1a 閒置 | 按 Win+D 顯示桌面，滑鼠不動 | `idle` |
| 1b 互動中 | Win+D，量測期間滑鼠在桌面上持續畫圈 | `interact` |
| 1c 全螢幕暫停 | 開一個視窗按最大化（或影片全螢幕），讓 Lively 暫停桌布 | `paused` |
| 1d 60fps | Customise 把 FPS cap 改成 60，重做 1a | `idle-60` |
| 1e 半解析度 | FPS cap 改回 30，Render scale 拉到 0.5，重做 1a | `idle-scale05` |
| 1f 面板開啟 | Render scale 改回 1，開啟面板，重做 1a | `idle-debug` |

另外在 1a 時開工作管理員「處理程序」頁，展開 Lively Wallpaper，看 CPU、記憶體、GPU 欄位，和腳本的數字大致對得上就好。

**結果**（貼腳本輸出的三行摘要；每處理程序的表格有異常再貼）
- 1a：
- 1b：
- 1c：
- 1d：
- 1e：
- 1f：
- 工作管理員和腳本的差異：

## 2. 滑鼠轉發的條件

開啟面板。每個情況操作後，看事件紀錄有沒有新增 `pointermove` 或 `mousemove`，以及 `pointerType` 是否是 `mouse`。

| 情況 | 有 `pointermove`？ | 有 `mousemove`？ |
|---|---|---|
| 2a 游標在空白桌面上移動 | | |
| 2b 游標在桌面圖示上移動 | | |
| 2c 游標在一般視窗上移動（視窗後面是桌布） | | |
| 2d 游標在工作列上移動 | | |
| 2e 游標在第二個螢幕上移動（桌布只套在主螢幕） | | |
| 2f 桌面右鍵 →「檢視」→ 取消「顯示桌面圖示」，再做 2a | | |
| 2g Lively 設定把滑鼠輸入（wallpaper input／interaction）關掉，再做 2a，之後改回 | | |

**結果**
- 補充觀察（例如延遲、座標是否正確對應游標位置）：

## 3. 點擊是否轉發

| 情況 | 有 `pointerdown`／`click`？ | 桌面圖示選取受影響嗎？ |
|---|---|---|
| 3a 空白桌面左鍵單擊 | | |
| 3b 空白桌面左鍵雙擊 | | |
| 3c 空白桌面右鍵 | | |
| 3d 在桌面圖示上單擊 | | |
| 3e 在空白桌面拖曳框選 | | |

**結果**
- 補充觀察：

## 4. 屬性型別

在 Customise 面板依序操作，看 `lively-prop` 紀錄的值和型別。

| 操作 | 紀錄的值與型別 |
|---|---|
| 4a 剛套用桌布時（載入時的整批呼叫） | |
| 4b Render scale 拉到 0.75 | |
| 4c FPS cap 選 60 | |
| 4d 勾選再取消 Show debug overlay | |
| 4e 按 Customise 的「重設」（如果有） | |

## 5. 暫停與 rAF

面板開啟，fps cap 30。每個情況維持約 10 秒再回到桌面，馬上看事件紀錄。最多只保留 12 筆，回來後游標不要亂動太久。

| 情況 | `lively-playback`？ | `visibility`？ | `raf-gap`（秒、ticks） | 回來後畫面正常？ |
|---|---|---|---|---|
| 5a 同螢幕最大化一個視窗 | | | | |
| 5b 瀏覽器 F11 全螢幕 | | | | |
| 5c 全螢幕影片或遊戲 | | | | |
| 5d 只點一個沒有最大化的視窗（焦點換走） | | | | |
| 5e Win+M 最小化全部視窗再還原 | | | | |
| 5f 切換到另一個虛擬桌面（Win+Ctrl+→）再切回 | | | | |
| 5g 第二個螢幕上全螢幕（桌布在主螢幕） | | | | |
| 5h 鎖定畫面（Win+L）再登入 | | | | |
| 5i Lively 系統匣圖示 →「暫停」再恢復（如果有） | | | | |

**結果**
- 補充觀察：

## 6. 開發模式

1. 在專案執行 `npm run dev`。
2. Lively → 新增桌布 → 輸入網址 `http://localhost:5173/?debug`，套用。

| 檢查 | 結果 |
|---|---|
| 6a 載入時有沒有 `lively-prop` 紀錄？ | |
| 6b Lively 的 Customise 面板有沒有我們的三個屬性？ | |
| 6c 做一次 5a，有沒有 `lively-playback`？有沒有 `visibility` 或 `raf-gap`？ | |
| 6d 把 `src/render/renderer.ts` 的 `BACKGROUND` 改成 `0x200000` 存檔，桌布有沒有自動變紅？（測完改回） | |
| 6e 6d 之後 `seed` 是否不變？ | |
| 6f 滑鼠和點擊行為和正式版（第 2、3 節）一樣嗎？ | |

## 7. localStorage 保留

先記下正式版桌布面板上的 `seed` 值：＿＿＿＿＿＿

| 操作 | 之後的 `seed` 值和來源 |
|---|---|
| 7a 從系統匣結束 Lively，再重新開啟 | |
| 7b 重新開機 | |
| 7c 在 Lively 裡換成別的桌布，再換回 BettaByte | |
| 7d 刪除 BettaByte 桌布，重新匯入同一個 zip | |
| 7e 開發模式（第 6 節）的 seed 和正式版一樣嗎？ | |

## 8. AppVersion

匯入 `release/bettabyte-appversion99.zip`（`AppVersion` 改成 `99.0.0.0`，標題多了「(AppVersion 99)」）。

**結果**
- Lively 是否拒絕匯入、跳警告，或照常套用：

測完刪除這個桌布。

## 9. 多螢幕

在 Lively 的螢幕配置（Wallpaper arrangement／layout）分別選三種模式，各套用一次 BettaByte。

| 模式 | 面板的 `view` | 每個螢幕看到什麼 | 量測腳本 `-Label` 和摘要 |
|---|---|---|---|
| 9a 每個螢幕各自（Per screen），兩個螢幕都套用 BettaByte | | | `multi-each` |
| 9b 延伸（Span） | | | `multi-span` |
| 9c 複製（Duplicate） | | | `multi-dup` |

量完改回只套用在主螢幕。

**結果**
- 9a 是否產生兩組 WebView 處理程序、兩條不同的魚（`seed` 是否相同）：
- 你偏好哪種用法：

## 10. 長時間（選做）

面板開著放 1 小時以上，記錄開始和結束時的 `heap`，以及工作管理員的記憶體。

**結果**
- 開始：
- 結束：
