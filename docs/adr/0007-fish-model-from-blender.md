# 魚模型改由 Blender 腳本產生

取代 roadmap 已決事項「模型來源：程式產生，外觀參數集中管理」。

魚的外觀改由 `scripts/blender/build_betta.py`（幾何、UV、材質、匯出）和 `betta_textures.py`（用 numpy 畫的貼圖）在 Blender 裡產生，匯出成 `assets/fish/betta.glb`。桌布啟動時先用 three 內附的 `GLTFLoader` 載入模型，再建立魚（`src/render/fish/model.ts`）。動作仍然全部由程式驅動，沿用原本的變形 shader。模型和貼圖的規格見 [魚模型規格](../fish-model-spec.md)。

這樣選的原因：

- 程式產生的魚在剪影、材質、魚鰭、頭部四方面都不像真魚，主人要照參考照片重做（[計畫](../plans/X-plan_fish-model.md)）。照片等級的鰭條、鱗片和鰓蓋，在 Blender 裡做、用算圖檢查，比在 TypeScript 裡用頂點和 DataTexture 拼湊有效得多。
- 模型由腳本產生，不是手工捏的 `.blend`：可以 diff、可以重新產生，不依賴外部素材，授權單純（MIT，見 `assets/fish/CREDITS.md`）。
- 動作留在程式裡，魚的感知、情緒和游姿完全不受影響；模型只要照規格的座標、命名和 `_fin` 權重交付即可。

## Considered Options

- **維持程式產生**：被否決。四個方面都要重做，而外觀參數化的好處（每條魚長得不同、改參數換風格）目前用不到。
- **手工製作的 `.blend` 放進 repo**：被否決。二進位檔無法 review，改一處就要重新手工匯出，也很難說清楚哪裡改了什麼。
- **委託他人製作**：被否決。要找到願意用 CC0／CC BY 授權的人，而且每次修改都要來回溝通。

## Consequences

- 桌布啟動多一步非同步載入（`src/main.ts`）。模型和桌布一起打包，Lively 從本機虛擬主機提供，不連網。
- `betta.glb`（約 3 MB）是產生出來的檔案，但會 commit：建置時不需要 Blender。改了腳本就要用 Blender 5.2 以背景模式重新匯出（指令見規格），並把新的 `.glb` 一起 commit。
- 外觀參數（`appearance.ts`）連同程式產生的幾何和貼圖一起移除。每條魚不同顏色、或情緒變色，日後要用貼圖遮罩或 shader 改色另外做；模型目前只做到規格要求的「陰影不畫死顏色」。
- 魚身多一個材質：尾端蓋住尾鰭根部的那一小段用魚鰭貼圖，多一個 draw call。
- 魚鰭的紅色鰭緣幾乎不透明，重疊處看起來取決於誰後畫，所以魚鰭合併成一個 mesh 時順序固定：尾鰭、臀鰭、背鰭、腹鰭、胸鰭。
- 鰓蓋和鰓膜已是獨立零件，帶 `_flare` 權重和鰓蓋的轉軸，留給將來的展鰭；目前跟著魚身一起動。
