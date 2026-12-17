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

TWO ESTIMATE TYPES (bar at the top)              兩種估算方式（頂端列）
1 Quick image estimate: upload site photos.       1 快速照片估算：上傳現場照片，
  A local AI scans them and lists the building     本機 AI 自動辨識照片中的建材，
  materials it sees, with kg CO2e per 1 kg of      顯示每 1 kg 建材的碳排（kg CO2e/kg）。
  each. A total only if you add the size           只有輸入建物尺寸（選填）才計算總量。
  (optional). The first scan downloads the AI      第一次辨識需上網下載約 130 MB 模型。
  model once (about 130 MB). Photos stay on        照片不會上傳。
  your PC.
2 Detailed 3D model estimate: the model import     2 詳細 3D 模型估算：下方的模型匯入流程。
  workflow below.

CAMERA: "Take a photo" opens the phone, tablet       相機：「拍照」可直接開啟手機、平板或
  or webcam camera. Capture, then Retake or          電腦的相機。拍攝後可「重拍」或「使用
  Use this photo. The browser asks for camera        這張照片」。瀏覽器會詢問相機權限。
  permission.
LANGUAGE: EN / 繁中 switch at the top right.         語言：右上角 EN / 繁中 切換，
  Inputs and results are kept.                       輸入與結果不會消失。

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
samples\test_model.obj / .3dm / .skp -> 16,128.8 kg CO2e
samples\test_model.dxf               -> 16,614.5 kg CO2e

GOOD TO KNOW                                      注意事項
------------                                      --------
- Name materials/layers with the material (Concrete / 混凝土, Steel / 鋼, Glass / 玻璃,
  Brick / 磚, Timber / 木) - that is how elements are classified.
  材料或圖層名稱請包含材料名稱（例如 Concrete/混凝土、Steel/鋼、Glass/玻璃），程式依此分類。
- Default emission factors: Taiwan MOENV cradle-to-gate values (concrete, rebar, glass,
  aluminium...) and ICE averages where MOENV has none. Not project EPDs: design-stage estimates.
  預設係數：環境部碳足跡排放係數（搖籃到大門），無資料者採 ICE 平均值；非專案 EPD，為設計階段估算。
- Better factors: right panel > Emission factors > "Edit & sources..." shows each factor's
  source, year, unit and A1-A3 boundary. Enter EPD values there, or import the MOENV
  碳足跡排放係數 dataset (CSV/JSON from data.moenv.gov.tw) and "Pick from MOENV data".
  Export the factor set (CSV) to share it with your group.
  改善係數：右側「Emission factors」>「Edit & sources...」可查看每個係數的來源、年份、單位與
  A1–A3 邊界；可輸入 EPD 數值，或匯入環境部「碳足跡排放係數」資料集再選用。可匯出 CSV 分享。
- factors_taiwan_moenv.csv (this folder) is the default factor set with all its sources;
  import it under "Import factors or MOENV data..." to restore it after edits.
  factors_taiwan_moenv.csv 為預設係數組（含來源），修改後可再匯入以還原。
- Building information is read from the model: total GFA, floor area per storey and room,
  air-conditioned / non-air-conditioned area, number of storeys. Click a storey to highlight
  it in 3D. The floor area used for kg CO2e/m2 (and EUI) is chosen under the total:
  Total GFA or air-conditioned area, both from the model; type one only if the model has none.
  建築資訊自動由模型讀取：總樓地板面積、各樓層與各空間面積、空調/非空調面積、樓層數；點選樓層可在
  3D 中標示。碳排放強度（及 EUI）的分母在總量下方選擇。
- "assumed data" marks every value the app had to assume (AC status from a room name,
  concrete grade, rebar, glass thickness, location...). "Colour by > Data" paints elements
  green when their data comes from the model and yellow when something was assumed.
  標示「assumed data」者為推定值；「Colour by > Data」以綠色表示模型資料、黃色表示含推定值。
- Doors and windows are shown and counted over their opening size with an assumed make-up
  (windows: 80% glass + aluminium frame; doors: 40 mm timber, or glass / steel from the type
  name), marked "assumed data". 門窗依開口尺寸計入，材料組成為推定值（assumed data）。
- Project location comes from IfcSite latitude/longitude or the address; it is never assumed.
  Under "Project location" set or correct it yourself: choose a city, type coordinates or an
  address, or click the map (needs internet). A site outside Taiwan is flagged, because the
  default factors are Taiwan MOENV values.
  專案位置取自 IfcSite 經緯度或地址，不做推定；可在「Project location」自行設定（選縣市、輸入
  經緯度或地址，或在地圖上點選）。若不在台灣會提示，因預設係數為台灣環境部資料。
