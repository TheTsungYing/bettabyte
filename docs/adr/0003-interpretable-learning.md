# 用可解釋的學習機制取代 Q-Learning 與 ε-greedy

個性與適應不用強化學習。我們改用幾個可解釋的數值機制：信任（指數移動平均）、習慣化、時段記憶、地點記憶、新奇偏好、天性種子。完整清單見 [roadmap 階段 4](../roadmap.md#4-個性與學習)。行為的隨機性來自 Simplex noise 和 softmax 溫度。

## Considered Options

- **Q-Learning（Q-table）**：被否決。
  - 主人不會告訴魚「你剛才做得對」，獎勵訊號定義不出來，學出來的結果會像噪音。
  - Q-Learning 的目標是收斂到固定策略，學完反而更像 NPC。
  - 它的效果要好幾天才看得出來，但死板感是幾秒內就會被察覺的。
- **ε-greedy 探索**：被否決。它是為了讓 RL 探索而設計的，偶爾做一個毫無理由的動作，看起來像 bug，不像猶豫。

## Consequences

- 每個學習結果都是一個看得到的數值，可以在除錯面板檢視，也能用快轉測試重現。
- 學習狀態要存進 localStorage。這需要防禦式讀寫，並準備一個能遷移資料格式的版本號。Lively 預設會清空 localStorage，保存方式改由 [ADR 0006](0006-long-term-memory.md) 決定。
