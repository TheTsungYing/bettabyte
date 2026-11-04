# AGENTS.md

BettaByte（數位鬥魚）：在 Lively Wallpaper 中執行的 Three.js 動態桌布，裡面有一條具備感官、需求、情緒與習性的自主鬥魚。本檔是所有 AI 代理的唯一指令來源，`CLAUDE.md` 只匯入本檔。

## 溝通

- 回覆使用者、撰寫文件、寫 commit 描述，一律使用繁體中文（台灣用語）。
- 程式識別字與註解使用英文；註解只寫程式碼本身表達不出來的「為什麼」。
- `README.md` 是英文主版本，修改時同步更新 `README.zh-TW.md`。

## 先讀哪裡

| 情境 | 先讀 |
|---|---|
| 開始任何功能 | `docs/roadmap.md`：找出所屬階段和驗收標準 |
| 想改架構、或想推翻既有做法 | `docs/adr/`：ADR 記錄的決定視為定案；要改，先寫一份新的 ADR 取代舊的 |
| 為新概念命名 | `GLOSSARY.md`：使用表中的詞，避開 _Avoid_ 列出的詞 |
| 產品取捨、資源預算 | `docs/vision.md` |
| 動到 Lively、WebView、效能、Three.js | 下方的「雷區索引」 |

## 架構：模擬與渲染分離

| 目錄 | 職責 |
|---|---|
| `src/sim/` | 純 TypeScript 模擬：感知、需求、情緒、決策、學習、運動 |
| `src/render/` | Three.js 渲染；只讀取 sim 狀態 |
| `src/platform/` | 瀏覽器與 Lively 的接觸面：輸入、迴圈、暫停、儲存、Lively 屬性 |
| `src/debug/` | 除錯面板 |
| `src/main.ts` | 組裝各層 |
| `lively/` | Lively 中繼資料，打包時放進 zip 根目錄 |

邊界由工具強制：Biome `noRestrictedImports` 和 `src/sim/tsconfig.json`（不含 DOM 型別）。lint 或 typecheck 因越界而失敗時，修正方式是把那段邏輯搬到正確的層，而不是放寬規則。原因見 ADR 0001。

除錯用的網址參數：`?debug` 顯示除錯面板和調參滑桿（含時間位移、快轉、信任與天性，以及「忘掉一切」按鈕）；`?seed=N` 固定魚的種子；`?at=HH:MM` 從當天的指定時刻開始。`?debug` 時，`window.bettabyteDebug.run(秒數)` 可以立即快轉模擬，`save()` 立刻存檔，`clean()` 會藏起面板和缸內標記，方便截圖。瀏覽器窗格被隱藏時 rAF 不跑，需要看動態時就用它。沒有指定種子時，種子由頁面的 origin 決定；魚的記憶存在 localStorage，但 Lively 要開「磁碟暫存」才會保留（ADR 0006、`docs/pitfalls/lively.md`）。

## 硬規則

1. sim 經過的時間只來自呼叫端傳入的 dt，一天中的時刻只來自輸入（ADR 0005），亂數只來自種子 RNG。這樣同一個種子加同一段輸入，永遠能重播出同樣的結果。
2. 行為類的改動，要在 sim 寫 Vitest 測試：固定種子、步進 N 個 tick、斷言狀態。渲染類的改動，要用瀏覽器預覽（`.claude/launch.json` 的 `vite`；5173 被其他程式占用時用 `vite-alt`）親眼確認。
3. 渲染迴圈重用暫存物件（`Vector3`、`Matrix4` 等），每幀不配置新物件。
4. 新的視覺效果合併前，要在除錯面板確認幀時間，並符合 `docs/vision.md` 的資源目標。
5. 所有資源打包在本地，執行時不連網；建置使用相對路徑（Vite `base: './'`）。
6. 讀寫 localStorage 一律經過 `src/platform/` 的儲存模組。在 Lively 裡它可能不可用，也可能被清空。
7. 新增**執行時期**的相依套件前，先徵求使用者同意。開發用的相依套件可以直接加。

## 雷區索引

| 主題 | 檔案 | 何時讀 |
|---|---|---|
| Lively | `docs/pitfalls/lively.md` | 動到 Lively 橋接、游標輸入、`lively/*.json`、打包流程，或在 Lively 裡測試時 |
| 效能 | `docs/pitfalls/performance.md` | 量 CPU／RAM／GPU、判斷新效果是否符合資源目標、調整幀率或解析度時 |
| Three.js | `docs/pitfalls/threejs.md` | 寫 shader 注入或自訂 shader、用模型的貼圖自己建材質、調整顏色、霧或半透明物件時 |
| 工具鏈 | `docs/pitfalls/toolchain.md` | 升級或新增 TS／Vite／Vitest／Biome、調整 tsconfig、biome.json，或在 worktree 裡跑 lint、開預覽時 |
| Blender | `docs/pitfalls/blender.md` | 改 `scripts/blender/` 的建模腳本、重新匯出魚或擺設模型，或透過 Blender MCP 操作 Blender 時 |
| 格式說明 | `docs/pitfalls/README.md` | 新增雷區時 |

## 標準改動流程

1. 在 roadmap 找到所屬階段。
   - **開始新階段**：先讀 roadmap、相關 ADR 和 pitfalls，能查的事實自己查清楚。再用 grilling 只問屬於主人的決定（外觀、手感、範圍、取捨）；技術選擇自行決定，寫進計畫。結論寫入 `docs/plans/plan_<slug>.md` 的「決策」段，請使用者核准後再動手。
   - **推翻 ADR**：一定要先 grill，結論寫成新的 ADR 取代舊的。
   - **階段內的小工作**：不 grill。較大的先寫計畫並請使用者核准，小修直接動手。
2. 大功能開分支 `feat/<kebab>` 或 `fix/<kebab>`；小修可以直接在 `main` 上做。
3. 實作，並依硬規則 2 撰寫測試或目視確認。
4. 完工檢查，全部通過才算完成：`npm run typecheck && npm run lint && npm test && npm run build`
5. 同步文件，每一項都要確認過：
   - 踩到的坑 → `docs/pitfalls/`，並更新雷區索引
   - 新的架構決定 → `docs/adr/`
   - 新名詞 → `GLOSSARY.md`
   - 階段進度 → `docs/roadmap.md`
   - 主人感受得到的變更 → `CHANGELOG.md` 的 `[Unreleased]`
   - 完成的計畫 → 檔名加上 `X-` 前綴
6. Commit。

## Git

- 採用 Conventional Commits：`<type>(<scope>): <繁中描述>`，內文用繁中條列。
  - type：`feat`、`fix`、`refactor`、`perf`、`docs`、`test`、`chore`
  - scope：`sim`、`render`、`platform`、`debug`、`docs`、`build`
- commit 訊息只寫變更內容，不加 `Co-Authored-By` 或任何 AI 署名。
- 分支名稱用英文；上 GitHub 之後，PR 以 squash merge 合併。
- 遠端是 GitHub 的 private repo `origin`（`TheTsungYing/bettabyte`）。合併到 main 或打 tag 之後，要把 main 和 tag 推上去，備份才不會落後。
- 完成 roadmap 的第 N 階段時，要打 tag `v0.N.0`，把 `package.json` 的版本號改成同一號（`npm version 0.N.0 --no-git-tag-version`，打包檔名會跟著變），並把 `CHANGELOG.md` 的 `[Unreleased]` 歸到該版本。

## 文件慣例

| 檔案 | 放什麼 |
|---|---|
| `AGENTS.md` | 代理每次都需要的規則和指引。控制在 32KB 以下（Codex 的預設讀取上限） |
| `GLOSSARY.md` | 領域用語，不寫實作細節 |
| `docs/vision.md` | 產品目標、設計原則、資源目標 |
| `docs/roadmap.md` | 階段、驗收標準、待決事項 |
| `docs/adr/NNNN-slug.md` | 難以反悔、會讓人意外、而且有真實取捨的決定 |
| `docs/pitfalls/<主題>.md` | 已驗證的坑 |
| `docs/plans/plan_<slug>.md` | 單一任務的執行計畫 |
| `docs/fish-model-spec.md` | 外部製作魚模型時的交付規格 |
| `docs/decor-model-spec.md` | 擺設模型（榕的葉片、沉木、根莖、吸盤）的交付規格 |
| `CHANGELOG.md` | 主人感受得到的變更 |

每件事只寫在一個地方，其他地方用連結指過去。指令清單以 `package.json` 為準。
