# Blender

適用時機：改 `scripts/blender/` 的建模腳本、重新匯出魚模型，或透過 Blender MCP 操作開著的 Blender 時，先讀本檔。

除非另外註明，以下結論的環境是 Blender 5.2.2 LTS 內建的 glTF 匯出器，日期 2026-10-21。

## 顏色屬性會匯出成 COLOR_0，把魚鰭染黑

- **症狀**：照舊規格把鰭的權重做成顏色屬性 `fin`，載入後魚鰭變黑；物件有多個顏色屬性時，權重資料還會被蓋成全白。
- **原因**：匯出器把顏色屬性寫成 `COLOR_0`，`GLTFLoader` 看到它就自動打開頂點色，拿權重當顏色乘上去。
- **正確做法**：權重用 POINT 層級的 Float 屬性，名稱以底線開頭（`_fin`、`_flare`），匯出時開啟 `export_attributes`。glTF 裡是 `_FIN`，`GLTFLoader` 讀成小寫的 `geometry.attributes._fin`。
- **驗證**：匯出後解析 `.glb` 的 JSON，魚鰭的 primitive 帶 `_FIN`、沒有 `COLOR_0`；`model.test.ts` 用同樣形狀的資料測試讀取。

## 從 MCP 的計時器裡匯出，覆寫 scene 和 view layer 會讓 Blender 當掉

- **症狀**：透過 Blender MCP 執行 `bpy.ops.export_scene.gltf`，Blender 直接關閉。crash log 是 `EXCEPTION_ACCESS_VIOLATION`，堆疊停在 `BKE_base_eval_flags`，由 `evaluated_depsgraph_get` 觸發。
- **原因**：MCP 的程式碼在計時器裡執行，`bpy.context.window` 是 None。用 `temp_override(scene=…, view_layer=…)` 只換掉 scene 和 view layer，depsgraph 求值時讀到不一致的資料。
- **正確做法**：
  - 需要視窗情境的運算子，改用 `temp_override(window=<顯示該 scene 的視窗>)`，scene 和 view layer 都跟著視窗走（`build_betta.py` 的 `export()`）。
  - 要正式匯出時，直接用背景模式從頭跑一次腳本（指令見[魚模型規格](../fish-model-spec.md#交付)）。背景模式沒有視窗，腳本就在預設的 scene 裡建模。
  - 當掉時主人開著的 Blender 也一起關掉，未存檔的東西會遺失；建模腳本可以從頭重建，所以影響不大。
- **驗證**：當掉一次；改成背景模式匯出後，兩次都正常完成。

## 清空材質槽會把每個面的材質索引歸零

- **症狀**：先設好尾端蓋片的面用第 2 個材質，指定材質之後，第 2 個材質的面數變成 0。
- **原因**：`mesh.materials.clear()` 會把所有面的 `material_index` 重設成 0。
- **正確做法**：清空前把索引存起來，加回材質後用 `polygons.foreach_set("material_index", …)` 還原（`build_betta.py` 的 `assign()`）。
- **驗證**：還原後，魚身用 `betta.fin.root` 的面有 396 個，匯出後 `body` 是兩個 primitive。

## 先設色彩空間，再寫入圖片像素

- **症狀**：用 `bpy.data.images.new` 建立貼圖、寫入像素後，再設 `colorspace_settings.name`，貼圖變成全黑。
- **原因**：產生的圖片在改色彩空間時會重新產生，剛寫入的像素被清掉。
- **正確做法**：依序做：建立圖片、設色彩空間、`pixels.foreach_set`、`update()`、`file_format = 'PNG'`、`pack()`（`build_betta.py` 的 `image()`）。
- **驗證**：照這個順序建立的 4 張貼圖，匯出後用 Blender 讀回來，各通道都有正確的範圍。

## 管子的封口和管身共用最後一圈頂點，接點出現一圈亮環

- **症狀**：葉柄短樁末端（程式接上葉柄的地方）近看有一圈發亮的套環，吊床葉最明顯。
- **原因**：封口的扇形面直接用管身最後一圈頂點。平滑著色時，這圈頂點的法線是管身側面和封口平面的平均，往封口方向歪，打光後亮成一圈。
- **正確做法**：封口用自己的一圈頂點，位置和管身最後一圈相同、不共用索引，管身最後一圈的法線維持側向（`build_decor.py` 的 `stub_rings()` 和 `build_leaf()`）。要讓一個面保持平面著色（例如根莖的斜切剪口）也是同樣做法：那個面的頂點分開。
- **驗證**：Blender 5.2.2，擺設模型的審查算圖（2026-10-28）。修改前後在同一個鏡頭近看吊床葉的接點，修改後套環消失，其他葉柄接點也一樣。
