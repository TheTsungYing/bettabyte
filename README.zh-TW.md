# BettaByte

[English](README.md) | 繁體中文

**BettaByte**（中文名：數位鬥魚）是一款 Windows 動態桌布。它以網頁桌布的形式在 [Lively Wallpaper](https://www.rocksdanister.com/lively/) 中執行，呈現一座 3D 水族箱（Three.js / WebGL），裡面住著一隻能自主行動的鬥魚。這隻魚擁有感官、情緒與習性，並會隨著你對待牠的方式慢慢調整行為。擬真感來自動畫、自然的動作與鬥魚特有的習性，而不是繁重的機器學習：行為建立在可解釋的機制之上（效用評分、需求與情緒、轉向行為），所謂的「學習」只是信任度、習慣化，以及對時段與地點的記憶。

![白天，鬥魚在開闊的水裡游](docs/images/day.jpg)

| 黃昏 | 夜裡 |
| --- | --- |
| ![黃昏時光線轉成暖金色，魚在葉間準備休息](docs/images/dusk.jpg) | ![夜裡魚睡在榕葉間，只剩淡淡的藍色月光](docs/images/night.jpg) |

## 專案狀態

[路線圖](docs/roadmap.md) 的六個階段都已完成（`v0.5.0`）：魚會游、會感知、會做決定，有鬥魚的習性，也會慢慢學會你怎麼對待牠；魚缸裡有焦散、光束、懸浮微粒，以及一株綁在沉木上的榕。

## 功能

- 由 shader 驅動的游泳動作，具備「衝刺與滑行」的節奏，長鰭會拖曳、起伏，急停時甩過頭
- 水面照下來的光：沙、水草和魚身上的焦散，柔和的光束和慢慢飄的微粒；晨昏帶暖金色，夜裡只剩淡藍色的月光
- 感官：帶有後方盲區的視野、側線（滑鼠在魚後方快速移動時會受到驚嚇），以及對游標最後出現位置的記憶
- 需求與情緒：飢餓、精力、恐懼、好奇與信任，並有日夜循環與睡眠
- 鬥魚習性：浮出水面吸氣、停在葉片上休息、對著倒影展開鰭示威、吐泡築巢，以及餵食時間的討食舞
- 互動：魚會跟隨、探查或躲避游標；點擊水面餵食，或輕敲玻璃
- 會隨日子演變的個性：信任度、習慣化，以及學會你的餵食時間與偏愛的位置
- 輕量化：AI 以 10 Hz 運算、自適應畫面更新率（20/30/60 fps），並在有全螢幕程式執行時自動暫停

## 快速開始（開發）

需求：Node.js 22 以上。

```bash
npm install
npm run dev
```

Vite 開發伺服器會在 <http://localhost:5173> 啟動。

## 搭配 Lively Wallpaper 使用

需求：Windows 10/11 與 [Lively Wallpaper](https://www.rocksdanister.com/lively/)。

- **即時開發：** 在 `npm run dev` 執行期間，於 Lively 中以網址 `http://localhost:5173` 新增桌布。修改程式後，桌面上會即時熱重載。
- **安裝建置版本：** 執行 `npm run package`，再將 `release/bettabyte-<version>.zip` 拖曳到 Lively。

Lively 中可調整的設定：餵食按鈕、點擊互動開關、晝夜（定時器與開燈、關燈時刻，或跟著台灣的太陽）、fps 上限（20/30/60）、渲染比例，以及除錯疊加層。

### 讓魚記得你

魚會在幾天之間記住你怎麼對待牠：信任、你通常幾點餵、牠喜歡待的地方，還有牠的泡泡巢。Lively 預設在每次啟動網頁桌布時清空它的儲存空間，所以每次重新啟動，魚都會把你當成陌生人。要讓牠記得：

1. 打開 Lively 的 **設定 > 桌布 > 網頁瀏覽器**，開啟 **磁碟暫存**。
2. 重新套用一次 BettaByte（不需要重啟 Lively）。

沒開的話，魚照樣會學，但只記到桌布下次重新啟動為止。牠天生的個性不受影響。

### 更新時不要弄丟你的魚

Lively 把桌布的資料跟著安裝資料夾走。匯入新的 zip 會建立新的資料夾，等於換一條沒有記憶的新魚。更新時，請把新的建置（`dist/` 加上 `lively/*.json` 和 `lively/thumbnail.jpg`）覆蓋到 `%LOCALAPPDATA%\Lively Wallpaper\Library\wallpapers\` 底下原本的桌布資料夾，再重新套用桌布。如果設定項目有增減（`LivelyProperties.json` 有新項目），先刪掉 `Library\SaveData\wpdata\` 底下這張桌布的副本，Lively 才會讀到新檔。

桌布庫的卡片會顯示附帶的縮圖。不要在卡片上按 **Edit**，它會把縮圖換成當下的截圖。

## 指令

| 指令 | 說明 |
| --- | --- |
| `npm run dev` | 啟動 Vite 開發伺服器（http://localhost:5173） |
| `npm run build` | 先進行型別檢查，再建置到 `dist/` |
| `npm run preview` | 在本機預覽正式建置結果 |
| `npm test` | 執行一次 Vitest 測試 |
| `npm run test:watch` | 以監看模式執行 Vitest |
| `npm run lint` | 以 Biome 檢查程式碼與格式 |
| `npm run lint:fix` | 套用 Biome 的自動修正 |
| `npm run typecheck` | 執行 TypeScript 編譯器檢查型別（不輸出檔案） |
| `npm run package` | 建置後壓縮成 `release/bettabyte-<version>.zip` |

## 專案結構

```
src/sim/       純 TypeScript 模擬（感官、需求、決策、學習）— 不含 Three.js、不碰 DOM
src/render/    Three.js 渲染 — 只讀取模擬狀態
src/platform/  Lively 橋接、輸入、主迴圈、暫停偵測、儲存
src/debug/     除錯疊加層
lively/        Lively 中繼資料（LivelyInfo.json、LivelyProperties.json）
docs/          願景、路線圖、ADR、已知陷阱、計畫（繁體中文）
GLOSSARY.md    文件與程式碼共用的領域名詞（繁體中文）
AGENTS.md      給 AI 程式助理的指引（CLAUDE.md 會引入它）
```

技術堆疊為 TypeScript（strict）、Three.js、Vite、Vitest、Biome 與 simplex-noise，不使用 UI 框架。

## 文件

- [`docs/vision.md`](docs/vision.md)：BettaByte 是什麼、不是什麼
- [`docs/roadmap.md`](docs/roadmap.md)：分階段的開發計畫
- [`docs/adr/`](docs/adr/)：架構決策紀錄
- [`AGENTS.md`](AGENTS.md)：給 AI 程式助理的慣例與規則

`docs/` 底下的文件以繁體中文撰寫。

## 參與貢獻

提交訊息遵循 [Conventional Commits](https://www.conventionalcommits.org/)，例如 `feat(sim): add lateral-line startle`。可用的 scope 有 `sim`、`render`、`platform`、`debug`、`docs` 與 `build`。

## 授權

[MIT](LICENSE) © 2026 TsungYing
