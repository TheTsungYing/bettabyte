# Three.js

適用時機：寫 shader 注入（`onBeforeCompile`）、自訂 `ShaderMaterial`、讓光效隨時間變化、調整顏色、霧或半透明物件時，先讀本檔。

除非另外註明，以下結論的環境是 three 0.186.1，日期 2026-10-20。

## 注入 shader 時找不到 chunk 不會報錯

- **症狀**：升級 three 之後，魚停止擺動，但沒有任何錯誤。
- **原因**：`onBeforeCompile` 裡用 `string.replace('#include <begin_vertex>', …)` 注入程式碼；chunk 改名時 `replace` 什麼都不做，shader 照常編譯。
- **正確做法**：一律透過 `src/render/shader.ts` 的 `replaceOnce`，找不到就丟例外。`src/render/fish/deform.test.ts` 用 three 內建的 `ShaderLib` 原始碼檢查注入點還在，升級 three 時跑測試就會發現。所有魚的材質注入同一段程式碼，`customProgramCacheKey` 回傳固定字串即可。
- **驗證**：`deform.test.ts` 對沒有 chunk 的 shader 斷言會丟例外。

## 霧在色彩空間轉換之後才混色

- **症狀**：自訂背景的顏色和被霧蓋住的物件對不上，遠處看得到接縫。
- **原因**：內建材質的片段 shader 順序是 `tonemapping_fragment`、`colorspace_fragment`，最後才是 `fog_fragment`。`fogColor` 以輸出色彩空間（sRGB）傳入，所以完全被霧蓋住的像素，螢幕上就是 `Fog` 設定的 hex 顏色，不受色調映射影響。
- **正確做法**：自訂 `ShaderMaterial` 直接輸出 sRGB 值時，用 `new Color().setHex(hex, LinearSRGBColorSpace)` 把 hex 原樣傳進 shader；背景在地平線處用和 `Fog` 相同的 hex，底砂再用自訂的霧係數在遠端淡出，就沒有接縫。
- **驗證**：讀 `ShaderLib/meshphysical.glsl.js` 的 chunk 順序和 `WebGLMaterials.js` 的 `refreshFogUniforms`；瀏覽器預覽中底砂遠端和背景無接縫。

## 頂點顏色要給線性值

- **症狀**：用 hex 換算的頂點顏色看起來比預期亮、偏灰。
- **原因**：`BufferAttribute` 裡的顏色被當成線性值；`new Color(hex)` 會先把 sRGB 轉成線性值。
- **正確做法**：頂點顏色一律從 `new Color(hex)` 取 `r/g/b` 再寫進 attribute，不要自己除以 255。顏色 attribute 的 `itemSize` 是 4 時，three 會自動啟用頂點 alpha（`vertexColors` 要開、材質要 `transparent`）。
- **驗證**：`WebGLPrograms.js` 中 `vertexAlphas` 的條件；魚鰭的邊緣透明度照預期出現。

## 雙面半透明物件會畫兩次

- **症狀**：魚鰭彎曲處出現明暗交界的直線；draw calls 比 mesh 數多。
- **原因**：`transparent` 加 `side: DoubleSide` 時，three 先畫背面再畫正面。曲面上朝向相機的部分和背向的部分分在兩次繪製，光照法線也相反。
- **正確做法**：魚鰭用一個 mesh，`depthWrite: false`，固定的繪製順序：尾鰭、臀鰭、背鰭、腹鰭、胸鰭（`model.ts` 的 `FIN_ORDER`）。背鰭和臀鰭的後葉蓋在尾鰭上，要後畫；紅色鰭緣幾乎不透明，順序不固定的話重疊處會閃。
- **驗證**：瀏覽器預覽目視確認。

## GLTFLoader 會拿掉物件名稱裡的點

- **症狀**：用 `getObjectByName('fin.caudal')` 找不到物件。
- **原因**：`GLTFLoader` 用 `PropertyBinding.sanitizeNodeName` 處理名稱，會刪掉 `.`、`:`、`/`、`[`、`]`，`fin.caudal` 變成 `fincaudal`。原本的名稱放在節點的 `userData.name`。有多個 primitive 的節點（例如帶第二個材質的 `body`）會載成 `Group`，底下的 `Mesh` 自己沒有 `userData.name`，要往上找。
- **正確做法**：一律讀 `userData.name`，沿著父節點往上找（`model.ts` 的 `partName`）。
- **驗證**：讀 three 0.186.1 的 `GLTFLoader.js`（`createUniqueName`、`loadNode` 設定 `userData.name` 的地方）；`model.test.ts` 用同樣形狀的場景測試。

## 頂點 shader 的 uniform 陣列吃掉 uniform 預算

- **症狀**：在開發機上正常的魚，換到內顯的機器可能 shader 編譯失敗、整條魚不見。開發機的 `MAX_VERTEX_UNIFORM_VECTORS` 是 4096，內顯常見只有 256。
- **原因**：注入的 `uniform vec4 uFinRays[ FISH_RAY_NODES ]`（控制鰭條數 × 3）、`uSpine`、`uSpineFin`（各 13 個）都算進頂點 uniform 向量。three 的 `MeshPhysicalMaterial` 自己還有矩陣和多張貼圖的 uv 轉換，大約 40 個向量。
- **正確做法**：控制鰭條數由 `model.ts` 的 `FIN_RAYS` 決定，目前 21 條、63 個向量，全部加起來約 140 個向量。加鰭條、加節點或加新的 uniform 陣列之前，先算總數，留在 256 以內。陣列長度用 `#define` 從實際的鰭條數產生，不要寫死。
- **驗證**：three 0.186.1，瀏覽器窗格的 `renderer.capabilities.maxVertexUniforms` 回報 4096，2026-10-27。內顯的實際上限還沒在目標機器上量過。

## 只看 CPU 端的物理節點，會看不到畫面上真正的動作

- **症狀**：鰭尖軌跡圖看起來靜止或很平滑，畫面上的鰭緣卻在動、在抖；或者反過來，30 fps 的軌跡圖出現鋸齒，看起來像抖動。
- **原因**：
  - 畫面上的頂點位置是在頂點 shader 裡組出來的：收合、鰭面起伏與擺動、物理節點的偏移、脊椎彎曲（包括鰭用的延遲脊椎）。CPU 上的物理節點只是其中一項。
  - 尾巴在爆發時以 5 Hz 拍動，用 30 fps 取樣每個週期只有 6 點，平滑的正弦會被畫成鋸齒和三角形尖峰。
- **正確做法**：
  - 追蹤鰭緣時，在 CPU 上照抄同一段 deform 計算，代入同一份 uniforms，算出幾個代表頂點的實際位置。
  - 取樣率至少是影片的四倍（30 fps 影片用 120 Hz 軌跡）。
  - 要看「鰭自己的動作」，就在同一刻、同一條脊椎下，比較有和沒有物理偏移與起伏的差，不要拿另一次「關」的執行來相減。
- **驗證**：鰭動態第 3 到第 7 版的審查，2026-10。v5 的爆發段改用 120 Hz 追蹤後，「關」和「開」都是圓滑的 5 Hz 正弦。

## 自己建的材質用 glTF 的法線貼圖，凹凸會反過來

- **症狀**：擺設的葉脈在 Blender 預覽是凹下去的，到了桌布變成凸起，高光裡側脈的明暗方向也跟著相反。
- **原因**：glTF 的貼圖 `flipY` 是 false，UV 的 v 軸和 three 預設的方向相反。模型沒有切線屬性時，`GLTFLoader` 會在它自己建立的材質上把 `normalScale.y` 乘以 −1，把方向補回來。如果只拿模型裡的貼圖，自己 `new MeshStandardMaterial`，就少了這一步。
- **正確做法**：自己建材質時設 `normalScale: new THREE.Vector2(1, -1)`，見 `src/render/decor.ts` 的 `createDecorView`。魚身的材質（`src/render/fish/fish-view.ts`）也是自己建的，2026-11-11 補上同樣的設定；鱗片在桌布上太小，沒有拿 Blender 算圖比對過凹凸方向。
- **驗證**：three r186，2026-10-29。擺設的材質審查拿 Blender 算圖和桌布截圖比對凹凸方向，加上這個設定之後，桌布裡的葉脈也是凹的。

## shader 時間取餘數後，畫面每隔一段時間跳一下

- **症狀**：焦散、水面光紋、光束或浮游微粒在桌布跑了幾個小時後，某一幀整片跳到另一個樣子，之後又正常。原本的 `% 10_000` 大約每 2 小時 47 分跳一次，微粒的 `% 100_000` 約 28 小時一次。
- **原因**：
  - 時間 uniform 取餘數是為了不讓 float32 的精度隨時間變差，但 shader 裡每個頻率（`sin( t * 0.61 )`）和貼圖平移速度（`vec2( 0.011, 0.006 ) * t`）在一個週期內都不是整數圈，餘數一歸零，相位就斷開。
  - 別的材質借用同一個時間 uniform、卻有自己的頻率時最容易漏掉：水面（`tank.ts` 的 `SURFACE_FRAGMENT`）用焦散的 `uCausticTime`，第一次修正時只改了焦散本身，水面在 3600 秒時照樣跳。
- **正確做法**：
  - 所有隨渲染時間變化的光效共用 `src/render/loop-time.ts`：時間包在 `LOOP_SEC`（3600 秒）以內，每個頻率寫成 `glslWave(…)`、每個平移速度寫成 `glslDrift(…)`，自動取到一小時整數圈。微粒的下沉速度取成一小時整數趟（`sinkLaps`）。
  - 有滑桿調速度的（焦散），用每幀的時間差乘速度累加相位，不要用 `timeSec * speed`，拖滑桿才不會跳。
  - 新增用到這些時間 uniform 的 shader 時，把 GLSL 字串 export 出來，加進 `loop-time.test.ts` 的掃描清單；測試會檢查每個 `t * 數字` 是不是整數圈，並核對總數。
- **驗證**：2026-12-07，`?debug&seed=1&at=12:00`。窗格被隱藏時 rAF 幾乎不跑，所以改寫 `window.requestAnimationFrame`，自己用固定的 1/60 秒呼叫回呼，每幀把 canvas 縮成 192×108 讀像素，算相鄰兩幀的平均差。舊版在 10 000 秒那一幀差 2.42，中位數 0.10；只改焦散時，3600 秒那一幀差 1.19，全落在畫面上方三分之一（水面）；水面也改好之後，3600、7200、10 800 秒前後都沒有超過其他幀的 p99。
