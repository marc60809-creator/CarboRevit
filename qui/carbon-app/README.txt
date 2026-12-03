EMBODIED CARBON VIEWER  ·  建築隱含碳計算工具 (LEED v5 MRp2, A1–A3)
==========================================================================

QUICK START (any computer)                       快速開始（任何電腦）
--------------------------                       ------------------
1. Unzip carbon-app.zip.                          1. 解壓縮 carbon-app.zip。
2. Double-click  index.html                       2. 雙擊 index.html
   (opens in Chrome, Edge or Firefox).               （以 Chrome、Edge 或 Firefox 開啟）。
3. Click "Import Test Model" (CAD/BIM files)       3. 按「Import Test Model」（CAD/BIM 檔）
   or "Import IFC Model" (.ifc only)                  或「Import IFC Model」（只限 .ifc），
   and choose a model on your computer.               選擇電腦裡的模型。
4. The model appears in 3D, coloured by            4. 模型以 3D 顯示並依碳排放上色，
   kg CO2e. The right panel shows the total           右側顯示總碳排放（kg CO2e）
   and any missing data.                              與缺少的資料。

Needs an internet connection (the 3D and file libraries load from cdn.jsdelivr.net).
Your model files are NOT uploaded - everything runs on your computer.
需要網路連線（3D 與檔案函式庫從 cdn.jsdelivr.net 載入）。模型檔案不會上傳。

WHICH FILES WORK                                  支援的檔案
----------------                                  ----------
Opens directly (just index.html):                 直接開啟（只需 index.html）：
  .ifc  .dwg  .dxf  .3dm (Rhino)  .obj  .glb/.gltf  .stl

Revit .rvt / SketchUp .skp:                       Revit .rvt / SketchUp .skp：
  Easiest: export IFC from Revit (File > Export   最簡單：在 Revit 匯出 IFC（檔案 > 匯出 > IFC），
  > IFC) or SketchUp, then use Import IFC Model.  或從 SketchUp 匯出，再用 Import IFC Model。
  Or, on Windows with Revit 2024 / SketchUp 2024: 或在裝有 Revit 2024 / SketchUp 2024 的 Windows：
   - Revit only, once: double-click                - 只限 Revit，第一次：雙擊
     "Install Revit add-in.cmd"                      「Install Revit add-in.cmd」
   - double-click "Start Carbon App (RVT, SKP).cmd" - 雙擊「Start Carbon App (RVT, SKP).cmd」
     (keep the server window open), then import       （保持伺服器視窗開著），再匯入 .rvt/.skp
     the .rvt/.skp. Revit asks once about the         Revit 第一次會詢問未簽署的增益集：
     unsigned add-in: choose "Always Load".           請選「總是載入 / Always Load」。
     Each conversion takes 1-3 minutes.               每次轉換約 1–3 分鐘。
     If the app says "ACTION NEEDED", a Revit/        若出現「ACTION NEEDED」，Revit/SketchUp 正在
     SketchUp window is waiting for a click (e.g.     等待點擊（例如 OpenStudio 外掛的訊息），
     an OpenStudio message): click OK there.          請在該視窗按 OK。

Archicad .pln: cannot be read directly. In Archicad, export IFC, then use Import IFC Model.
Archicad .pln：無法直接讀取。請在 Archicad 匯出 IFC，再用 Import IFC Model：
  1. 檔案 > 互通性 > IFC > IFC 轉換器...  → 用於導出的轉換器: 「轉換器用於一般導出」
  2. 數據轉換: 勾選「IFC基本量」與「建築材料的性質和分類」
  3. 檔案 > 另存為... → 檔案類型「IFC檔案」(*.ifc) → 轉換器「轉換器用於一般導出」→ 儲存
  (The app shows these steps too: "How to export from Archicad" under the import buttons.)

TRY THE SAMPLES                                   試用範例
---------------                                   --------
samples\test_model.obj / .3dm / .skp -> 19,090.4 kg CO2e
samples\test_model.dxf               -> 19,576.1 kg CO2e

GOOD TO KNOW                                      注意事項
------------                                      --------
- Name materials/layers with the material (Concrete / 混凝土, Steel / 鋼, Glass / 玻璃,
  Brick / 磚, Timber / 木) - that is how elements are classified.
  材料或圖層名稱請包含材料名稱（例如 Concrete/混凝土、Steel/鋼、Glass/玻璃），程式依此分類。
- Emission factors are generic defaults (not EPDs): results are design-stage estimates.
  碳排放係數為一般預設值（非 EPD），結果為設計階段估算。
