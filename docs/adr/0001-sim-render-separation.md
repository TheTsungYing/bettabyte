# 模擬與渲染分離

魚的感知、需求、決策、學習與運動全部放在 `src/sim/`。這一層是純 TypeScript，不接觸 Three.js 與 DOM；時間只來自呼叫端傳入的 dt，亂數只來自種子 RNG。`src/render/` 只讀取 sim 狀態來畫面。

這樣選的原因：行為類的 bug 可以用 Vitest 固定種子、逐 tick 重現，不必靠看桌布回報；可以「快轉」一天或一週來測晝夜與學習；改行為的 AI 代理不會弄壞渲染，反之亦然。

邊界由工具強制，不靠自律：Biome `noRestrictedImports` 擋住 sim 匯入 `three` 與其他層，sim 專用的 tsconfig 不載入 DOM 型別。

## Consequences

- sim 與 render 之間只透過資料溝通。render 要的任何東西（例如鰭的擺動相位）都必須是 sim 狀態的一部分，或由 render 從 sim 狀態推導出來。
- 渲染以 60/30/20fps 執行，sim 以固定 10Hz 執行，render 負責在兩個 tick 之間做插值。
