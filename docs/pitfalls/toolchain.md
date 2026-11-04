# 工具鏈

適用時機：升級或新增 TypeScript、Vite、Vitest、Biome 相關套件，或調整 tsconfig、biome.json 時，先讀本檔。

## TypeScript 7 沒有 JS 編譯器 API

- **症狀**：typescript-eslint、某些 Vite 型別檢查外掛等工具裝了之後無法執行。
- **原因**：`typescript@7` 是原生（Go）編譯器，套件不再提供傳統的 JS compiler API。
- **正確做法**：優先選不依賴 compiler API 的工具。真的需要時，另外安裝 `typescript@^6` 給該工具使用，`tsc` 本身維持 7。
- **驗證**：初始化專案時（2026-10），`typescript` 7.0.2。

## typecheck 會跑三次 tsc

- **原因**：app 程式碼（含 DOM）、`vite.config.ts`（含 Node 型別）、`src/sim/`（不含 DOM、不含 Node）各用一份 tsconfig，避免型別互相污染。
- **正確做法**：新增 sim 檔案時不用做任何事，`src/sim/tsconfig.json` 會自動涵蓋。`src/sim/no-dom.guard.ts` 是一個金絲雀檔案：一旦 DOM 型別漏進 sim，typecheck 就會失敗。不要刪除它，也不要把它加到根目錄的 tsconfig。

## 用 PowerShell 5.1 傳中文 commit 訊息會產生亂碼或 BOM

- **症狀**：commit 主旨開頭多了一個看不見的 BOM（`EF BB BF`），或中文變成問號。
- **原因**：Windows PowerShell 5.1 把字串透過管線傳給原生程式時，會依 `$OutputEncoding` 重新編碼。`git commit -F <路徑>` 遇到很長的暫存路徑時，又會出現 "Filename too long"。
- **正確做法**：多行中文 commit 訊息改用 Bash 工具傳入，例如 `git commit -F - <<'EOF' … EOF`，或把訊息檔放在專案內的短路徑。完成後用 `git log -1 --format=%s | od -An -tx1 | head -1` 檢查開頭不是 `ef bb bf`。
- **驗證**：建立初始 commit 時實際遇到（2026-10）。

## 建構子參數屬性不能用

- **症狀**：`constructor(private readonly size: number) {}` 在 typecheck 時報 TS1294。
- **原因**：`tsconfig.base.json` 開了 `erasableSyntaxOnly`，只允許能直接刪掉的型別語法；參數屬性會產生執行期程式碼。
- **正確做法**：宣告欄位，在建構子裡指派。
- **驗證**：實作舊版程式產生的魚幾何時遇到（2026-10）。

## Biome 2.5 的設定寫法

- `linter.rules.preset: "recommended"` 取代了已棄用的 `recommended: true`。
- `noRestrictedImports` 預設只是警告，這裡刻意設成 `error`，sim 的邊界才擋得住。
- `.claude/` 不受 Biome 檢查，避免設定檔的格式問題讓 lint 失敗。

## 在 `.claude/worktrees/` 裡跑 `npm run lint`，Biome 一個檔案都不檢查

- **症狀**：在 worktree 裡執行 `npm run lint`，回報 "No files were processed in the specified paths"，exit code 1。
- **原因**：worktree 的路徑在 `.claude/worktrees/<名稱>` 底下，`biome.json` 排除 `**/.claude` 的規則連整個 worktree 都排除了；加上 `--vcs-use-ignore-file=false` 也一樣。
- **正確做法**：在 worktree 裡先試 `npx biome check src scripts`，明確指定路徑通常就會檢查。還是回報沒有檔案時，改用一份拿掉這條排除規則的設定副本：把 `biome.json` 複製到暫存資料夾，把 `"!**/.claude"` 改成 `"!**/.claude/*.json"`，再執行 `npx biome check --config-path <暫存資料夾> --vcs-use-ignore-file=false src scripts`。合併回主資料夾後，照常用 `npm run lint`。
- **驗證**：`feat/fish-model` worktree，Biome 2.5.15（2026-10-21）；用設定副本檢查了 77 個檔案。`feat/art-polish` worktree，同一版 Biome（2026-11-04）：`npx biome check src scripts` 直接檢查了 116 個檔案，故意弄壞格式時也會報錯。

## 在 worktree 裡，`.claude/launch.json` 的 `vite` 開的是主資料夾

- **症狀**：在 worktree 裡用預覽工具啟動 `vite`，畫面是 main 的舊樣子，看不到 worktree 的改動。
- **原因**：預覽工具依 session 的專案根目錄執行 `launch.json` 的指令，不是依 worktree 的位置。
- **正確做法**：在 worktree 裡用背景指令自己啟動 `npx vite --port <沒被占用的 port> --strictPort`，再用預覽工具的網址模式開那個 port。不要為此改 `launch.json`。
- **驗證**：階段 5（2026-10-29）在 `feat/art-polish` worktree，`vite` 設定開出的畫面沒有焦散；改用 worktree 裡的 `npx vite --port 5176`，畫面有焦散。
