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
- **驗證**：實作 `src/render/fish/geometry.ts` 時遇到（2026-10）。

## Biome 2.5 的設定寫法

- `linter.rules.preset: "recommended"` 取代了已棄用的 `recommended: true`。
- `noRestrictedImports` 預設只是警告，這裡刻意設成 `error`，sim 的邊界才擋得住。
- `.claude/` 不受 Biome 檢查，避免設定檔的格式問題讓 lint 失敗。
