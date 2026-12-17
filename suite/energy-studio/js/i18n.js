// Bilingual UI (Traditional Chinese + English).
// Every English UI string is rendered as <span class="i18n"><span class="zh">中文</span><span class="en">English</span></span>.
// A MutationObserver translates text produced later by the app (status bar, results, panels).
// Display modes: 'both' (default), 'zh', 'en'  — switched with setLang().

// ------------------------------------------------------------------ dictionary (English -> 繁體中文)
const D = {
  // menus
  'File': '檔案', 'Edit': '編輯', 'View': '檢視', 'Camera': '相機', 'Tools': '工具', 'Energy': '能源', 'Help': '說明',
  'Open IFC…': '開啟 IFC…', 'Reload project model': '重新載入專案模型', 'Export EnergyPlus IDF…': '匯出 EnergyPlus IDF…',
  'Save energy model (.json)…': '儲存能源模型 (.json)…', 'Open energy model (.json)…': '開啟能源模型 (.json)…',
  'Undo': '復原', 'Redo': '重做', 'Unhide all elements': '取消隱藏所有構件', 'Select none': '取消選取',
  'Shaded with edges': '著色加邊線', 'Shaded': '著色', 'X-ray': 'X 光透視', 'Wireframe': '線框', 'Monochrome': '單色',
  'Axes': '座標軸', 'Ground': '地面', 'Shadows': '陰影',
  'Iso': '等角', 'Top': '上視', 'Front': '前視', 'Right': '右視', 'Back': '後視', 'Left': '左視',
  'Parallel projection': '平行投影', 'Zoom extents': '充滿視窗', 'Select': '選取', 'Orbit': '環繞觀察', 'Pan': '平移',
  'Tape measure': '捲尺', 'Push/Pull': '推/拉', 'Hide (eraser)': '隱藏（橡皮擦）', 'Section cut': '剖面',
  'Generate thermal zones from IFC': '由 IFC 產生熱區', 'Weather data (worldwide)…': '氣象資料（全球）…',
  'Weather API settings…': '氣象 API 設定…', 'Run EnergyPlus simulation': '執行 EnergyPlus 模擬', 'Export IDF…': '匯出 IDF…',
  'Shortcuts & workflow': '快捷鍵與操作流程',
  // toolbar
  'BIM model': 'BIM 模型', 'Energy model': '能源模型', 'Generate zones': '產生熱區', 'Run EnergyPlus': '執行 EnergyPlus',
  'Select (Space)': '選取（空白鍵）', 'Orbit (O)': '環繞觀察 (O)', 'Pan (H)': '平移 (H)', 'Zoom Extents (Shift+Z)': '充滿視窗 (Shift+Z)',
  'Tape Measure (T)': '捲尺 (T)', 'Push/Pull energy zones (P) — Shift: apply to all floors': '推/拉能源熱區 (P) — Shift：套用到所有樓層',
  'Hide element (E)': '隱藏構件 (E)', 'Section cut (S)': '剖面 (S)', 'Iso view': '等角視圖', 'Top view': '上視圖', 'Front view': '前視圖',
  'Right view': '右視圖', 'Back view': '後視圖', 'Left view': '左視圖', 'Derive thermal zones from the IFC model': '由 IFC 模型推導熱區',
  'Run EnergyPlus (F5)': '執行 EnergyPlus (F5)', 'North': '北', 'Drop an .ifc file to open it': '拖放 .ifc 檔案即可開啟',
  // loading
  'Generating thermal zones…': '正在產生熱區…', 'Parsing IFC…': '正在解析 IFC…', 'Loading…': '載入中…',
  // panels
  'Entity Info': '圖元資訊', 'Nothing selected. Use the Select tool (Space) and click on an element or energy surface.': '未選取任何物件。請使用選取工具（空白鍵）點選構件或能源模型表面。',
  'Tags': '標記', 'IFC categories': 'IFC 類別', 'Storeys': '樓層', 'Enabled': '啟用',
  'Shadows & Sun': '陰影與日照', 'Show shadows': '顯示陰影', 'Time': '時間', 'Date': '日期',
  'Energy Model': '能源模型', 'Thermal zones are derived per storey from horizontal section cuts through walls, curtain walls, windows and columns. Glazing is projected from IFC windows / glazed panels onto each facade.':
    '熱區依各樓層以水平剖切牆、帷幕牆、窗與柱推導而得；玻璃面由 IFC 窗戶／玻璃嵌板投影至各立面。',
  'Level': '樓層', 'Elev (m)': '高程 (m)', 'Height (m)': '樓高 (m)', 'Detection options': '偵測選項', 'Gap closing (m)': '縫隙閉合 (m)',
  'Simplify tol. (m)': '簡化容差 (m)', 'Orthogonalise': '正交化', 'Align stacked floors': '對齊上下樓層', 'Align tolerance (m)': '對齊容差 (m)',
  'Sun shading devices': '遮陽裝置', 'Generate thermal zones': '產生熱區', 'Zone': '熱區', 'Area m²': '面積 m²', 'H m': '高 m', 'WWR': '窗牆比',
  'Total conditioned': '空調總面積', 'Include in simulation': '納入模擬',
  // weather panel
  'Weather Data': '氣象資料', 'Station library': '測站資料庫', 'Any location (API)': '任意地點 (API)', 'My files': '我的檔案', 'Import': '匯入',
  'Search': '搜尋', 'Project': '專案位置', 'City, airport or place — e.g. Taipei, Tokyo, London': '城市、機場或地點 — 例：台北、東京、倫敦',
  'Use the project location from Simulation Settings': '使用模擬設定中的專案位置', 'Re-download this catalog': '重新下載此目錄',
  'Filter stations by name or WMO number': '依名稱或 WMO 編號篩選測站',
  'OneBuilding TMYx — Asia (WMO 2)': 'OneBuilding TMYx — 亞洲 (WMO 2)', 'OneBuilding TMYx — Europe (WMO 6)': 'OneBuilding TMYx — 歐洲 (WMO 6)',
  'OneBuilding TMYx — USA (WMO 4)': 'OneBuilding TMYx — 美國 (WMO 4)', 'OneBuilding TMYx — Canada (WMO 4)': 'OneBuilding TMYx — 加拿大 (WMO 4)',
  'OneBuilding TMYx — Mexico, C. America & Caribbean': 'OneBuilding TMYx — 墨西哥、中美洲與加勒比海', 'OneBuilding TMYx — South America (WMO 3)': 'OneBuilding TMYx — 南美洲 (WMO 3)',
  'OneBuilding TMYx — SW Pacific (WMO 5)': 'OneBuilding TMYx — 西南太平洋 (WMO 5)', 'OneBuilding TMYx — Africa (WMO 1)': 'OneBuilding TMYx — 非洲 (WMO 1)',
  'OneBuilding TMYx — Russia': 'OneBuilding TMYx — 俄羅斯', 'OneBuilding TMYx — Antarctica (WMO 7)': 'OneBuilding TMYx — 南極洲 (WMO 7)',
  'EnergyPlus.net — global (TMY3, IWEC, CSWD…)': 'EnergyPlus.net — 全球（TMY3、IWEC、CSWD…）',
  'Station (distance)': '測站（距離）', 'Dataset': '資料集', 'Get': '下載', 'Period of record': '紀錄期間',
  'Download EPW/DDY/STAT into the project weather folder and use it': '下載 EPW/DDY/STAT 至專案 weather 資料夾並使用',
  'Latitude': '緯度', 'Longitude': '經度', 'Std. time zone': '標準時區', 'Year': '年份', 'Model': '模式', 'Site name': '基地名稱', 'Country': '國家',
  'Best match (default)': '最佳匹配（預設）', 'ERA5 seamless': 'ERA5 無縫', 'Generate EPW': '產生 EPW', 'Upload .epw from this computer…': '從本機上傳 .epw…',
  'When a file is chosen, also set the project location (lat/lon/time zone) and, for TMYx stations, the 99% / 1% design temperatures':
    '選擇檔案時，同時設定專案位置（經緯度／時區），若為 TMYx 測站亦套用 99% / 1% 設計溫度',
  'File': '檔案', 'Location': '位置', 'Use': '使用', 'In use': '使用中', 'Stats': '統計', 'Climate summary': '氣候摘要',
  'Delete from project weather folder': '從專案 weather 資料夾刪除', 'Reading…': '讀取中…', 'Searching…': '搜尋中…',
  'No places found.': '找不到地點。', 'Geocoding failed': '地理編碼失敗', 'Catalog error': '目錄錯誤', 'Created': '已建立', 'Failed': '失敗', 'Imported': '已匯入',
  'Map point': '地圖點位',
  // API settings
  'Weather API Settings': '氣象 API 設定', 'Station catalogs': '測站目錄', 'OneBuilding.org sources folder (TMYx KML catalogs)': 'OneBuilding.org 來源資料夾（TMYx KML 目錄）',
  'EnergyPlus.net weather catalog (GeoJSON)': 'EnergyPlus.net 氣象目錄 (GeoJSON)', 'Geocoding endpoint': '地理編碼端點', 'Historical weather endpoint': '歷史氣象端點',
  'API key (optional)': 'API 金鑰（選填）', 'Default model': '預設模式', 'Remove saved key': '移除已儲存的金鑰', 'Connection': '連線',
  'Timeout (s)': '逾時 (秒)', 'Catalog cache (days)': '目錄快取 (天)', 'Save': '儲存', 'Test connections': '測試連線', 'Clear cache': '清除快取', 'Defaults': '恢復預設',
  'Settings file:': '設定檔：', 'Catalog cache:': '目錄快取：', 'not set — free non-commercial use': '未設定 — 免費非商業使用',
  'Saved': '已儲存', 'Not saved': '未儲存', 'Cache cleared': '快取已清除', 'OK': '正常', 'Fail': '失敗',
  'OneBuilding.org': 'OneBuilding.org', 'EnergyPlus catalog': 'EnergyPlus 目錄', 'Geocoding': '地理編碼', 'Open-Meteo archive': 'Open-Meteo 歷史資料',
  // simulation settings
  'Simulation Settings': '模擬設定', 'Weather & run': '氣象與執行', 'Mode': '模式', 'Annual (weather file)': '全年（氣象檔）', 'Design days (no EPW)': '設計日（免 EPW）',
  'Weather file': '氣象檔', '(none)': '（無）', 'Find weather data worldwide…': '搜尋全球氣象資料…', 'Upload .epw…': '上傳 .epw…',
  'Begin month': '起始月', 'End month': '結束月', 'End day': '結束日', 'Timesteps/h': '每小時時間步', 'North axis (°)': '北向軸 (°)', 'Terrain': '地形',
  'City': '城市', 'Suburbs': '郊區', 'Country (rural)': '鄉村', 'Ocean': '海洋', 'Urban': '都市',
  'Location (design days & sun)': '位置（設計日與日照）', 'Name': '名稱', 'Time zone': '時區', 'Cool DB (°C)': '冷房乾球 (°C)', 'Cool WB (°C)': '冷房濕球 (°C)',
  'Heat DB (°C)': '暖房乾球 (°C)', 'Daily range (K)': '日溫差 (K)', 'Envelope': '建築外殼', 'Wall U': '外牆 U 值', 'Roof U': '屋頂 U 值', 'Ground floor U': '地坪 U 值',
  'Window U': '窗 U 值', 'SHGC': '日射取得率', 'VT': '可見光穿透率',
  'U-values in W/m²·K (incl. surface films). Opaque layers: 150 mm concrete + a resistive layer sized to hit the U-value.': 'U 值單位 W/m²·K（含表面熱阻）。不透光構造：150 mm 混凝土＋依目標 U 值調整的熱阻層。',
  'Glazing': '玻璃開口', 'Source': '來源', 'From IFC windows': '取自 IFC 窗戶', 'Fixed window-to-wall ratio': '固定窗牆比', 'N %': '北 %', 'E %': '東 %', 'S %': '南 %', 'W %': '西 %',
  'Internal loads': '內部負載', 'm²/person': 'm²/人', 'Lights W/m²': '照明 W/m²', 'Equip W/m²': '設備 W/m²', 'Infil. ACH': '滲風換氣次數',
  'HVAC (ideal loads) & schedule': '空調（理想負載）與時程', 'Heat SP °C': '暖房設定 °C', 'Cool SP °C': '冷房設定 °C', 'Heat setback': '暖房回退', 'Cool setback': '冷房回退',
  'Cooling COP': '冷房 COP', 'Heating COP': '暖房 COP', 'Occupied from': '使用開始', 'Occupied to': '使用結束', 'Occupied on Saturdays': '週六亦使用', 'Export IDF': '匯出 IDF',
  // results
  'Results': '模擬結果', 'Run a simulation to see results.': '執行模擬後即可查看結果。', 'Completed': '完成', 'Simulation failed': '模擬失敗', 'Error': '錯誤',
  'Energy use intensity': '能源使用強度 EUI', 'Site electricity (est.)': '用電量（估算）', 'Cooling load': '冷房負荷', 'Heating load': '暖房負荷', 'Peak cooling': '尖峰冷房',
  'Conditioned area': '空調面積', 'Peak cooling (design day)': '尖峰冷房（設計日）', 'Peak heating (design day)': '尖峰暖房（設計日）', 'Cooling intensity': '冷房強度',
  'Monthly': '逐月', 'Electricity by end use': '各用途用電', 'Thermal loads': '熱負荷', 'Hourly building load on design days (kW)': '設計日逐時建築負荷 (kW)',
  'Cooling': '冷房', 'Heating': '暖房', 'Equipment': '設備', 'Lighting': '照明', 'Total': '合計', 'Colour zones by': '熱區著色依據',
  'cooling kWh/m²': '冷房 kWh/m²', 'heating kWh/m²': '暖房 kWh/m²', 'heating + cooling': '冷房 + 暖房', 'Heating + cooling load': '冷暖房負荷',
  'Zones': '熱區', 'Cool kWh/m²': '冷房 kWh/m²', 'Heat kWh/m²': '暖房 kWh/m²', 'Peak W/m²': '尖峰 W/m²', 'Max °C': '最高 °C',
  'Full HTML report ↗': '完整 HTML 報告 ↗', 'IDF ↗': 'IDF ↗', 'CSV ↗': 'CSV ↗',
  'Jan': '1月', 'Feb': '2月', 'Mar': '3月', 'Apr': '4月', 'May': '5月', 'Jun': '6月', 'Jul': '7月', 'Aug': '8月', 'Sep': '9月', 'Oct': '10月', 'Nov': '11月', 'Dec': '12月',
  // entity info
  'IFC class': 'IFC 類別', 'Type': '類型', 'Storey': '樓層', 'GlobalId': '全域 ID', 'Express ID': 'Express ID', 'Energy role': '能源角色', 'Size (m)': '尺寸 (m)',
  'Envelope (used for zone detection)': '外殼（用於熱區偵測）', 'Glazing (projected to facades)': '玻璃（投影至立面）', 'Sun shading (exported as shading)': '遮陽（匯出為遮陽面）',
  'Not used in energy model': '未用於能源模型', 'Hide element': '隱藏構件', 'Hidden elements are ignored when generating zones.': '隱藏的構件在產生熱區時會被忽略。',
  'Thermal zone': '熱區', 'Floor (m)': '地板 (m)', 'Ceiling (m)': '天花板 (m)', 'Simulate': '模擬', 'include': '納入', 'Floor area': '樓地板面積', 'Volume': '體積',
  'Wall / window': '牆 / 窗', 'Floor BC': '地板邊界條件', 'Ceiling BC': '天花板邊界條件', 'Vertices': '頂點數', 'Facing': '朝向', 'Length': '長度', 'Gross area': '總面積',
  'Windows': '窗戶', 'Construction': '構造', 'Remove windows on this wall': '移除此牆的窗戶', 'Re-detect windows': '重新偵測窗戶', 'Copy footprint to all zones above': '複製平面輪廓至上方所有熱區',
  'Floor': '地板', 'Ceiling / roof': '天花板 / 屋頂', 'Push/Pull (P) this face to change the floor-to-floor height; zones above move with it.': '以推/拉 (P) 此面可調整樓高，上方熱區會一併移動。',
  'Adiabatic': '絕熱', 'Outdoors': '室外', 'Outdoors (exposed floor)': '室外（外露樓板）',
  // IFC classes (tags)
  'Beam': '梁', 'WallStandardCase': '標準牆', 'Wall': '牆', 'Member': '構件桿件', 'Window': '窗', 'Column': '柱', 'Plate': '嵌板', 'Slab': '樓板', 'Door': '門',
  'BuildingElementProxy': '建築元件代理', 'Railing': '欄杆', 'FurnishingElement': '家具', 'FlowTerminal': '末端設備', 'Stair': '樓梯', 'StairFlight': '梯段',
  'RampFlight': '坡道段', 'Ramp': '坡道', 'CurtainWall': '帷幕牆', 'Covering': '覆面', 'Roof': '屋頂', 'Footing': '基腳', 'Pile': '樁', 'Product': '其他產品',
  'DistributionElement': '配送元件', 'FlowSegment': '管段', 'FlowFitting': '管件', 'TransportElement': '運輸設備',
  // status bar / VCB
  'Ready.': '就緒。', 'Measurements': '測量', 'Distance': '距離', 'Endpoint': '端點', 'On Face': '在面上',
  'Select: click an IFC element or an energy-model surface. Esc clears the selection.': '選取：點選 IFC 構件或能源模型表面，Esc 取消選取。',
  'Orbit: drag to orbit. Shift+drag to pan.': '環繞觀察：拖曳以環繞，Shift+拖曳可平移。', 'Pan: drag to pan the view.': '平移：拖曳以平移視圖。',
  'Tape Measure: click a start point, then an end point. Snaps to vertices (green). Esc to reset.': '捲尺：點選起點再點選終點，會鎖點至頂點（綠色），Esc 重設。',
  'Push/Pull: drag an energy-model wall, roof or floor. Hold Shift when starting on a wall to move that facade on all floors. Type a distance + Enter to adjust.':
    '推/拉：拖曳能源模型的牆、屋頂或地板；在牆上開始拖曳時按住 Shift 可移動所有樓層的同一立面；輸入距離後按 Enter 可精確調整。',
  'Hide: click IFC elements to hide them (they are ignored by zone detection). Edit > Unhide all to restore.': '隱藏：點選 IFC 構件即可隱藏（熱區偵測會忽略）；編輯 > 取消隱藏所有構件可還原。',
  'All elements visible.': '所有構件皆已顯示。', 'Nothing to undo.': '沒有可復原的動作。', 'Nothing to redo.': '沒有可重做的動作。', 'Undo.': '已復原。', 'Redo.': '已重做。',
  'EnergyPlus is running…': 'EnergyPlus 執行中…', 'Parallel projection.': '平行投影。', 'Perspective.': '透視投影。',
  'Open an IFC file (File > Open IFC… or drag & drop).': '請開啟 IFC 檔案（檔案 > 開啟 IFC… 或直接拖放）。',
  // dialogs
  'Generate thermal zones first.': '請先產生熱區。', 'Enter a valid latitude/longitude.': '請輸入有效的經緯度。',
  'Enter an http(s) URL to an .epw or .zip file.': '請輸入 .epw 或 .zip 檔案的 http(s) 網址。',
  'The EnergyPlus server is not available. Start server.ps1 (see README).': '無法連線至 EnergyPlus 伺服器，請啟動 server.ps1（見 README）。',
  'Annual simulation needs a weather file (.epw). Run a design-day simulation instead?': '全年模擬需要氣象檔 (.epw)。是否改為執行設計日模擬？',
  'Reset all weather API settings to defaults (also clears the API key)?': '將所有氣象 API 設定恢復為預設值（同時清除 API 金鑰）？',
  'Close': '關閉', 'BIM Energy Studio — quick guide': 'BIM Energy Studio — 快速指南',
  'Tape measure (T): click two points; snaps to vertices. Section cut (S) slices the model horizontally. Ctrl+Z / Ctrl+Y undo energy-model edits.':
    '捲尺 (T)：點選兩點，可鎖點至頂點。剖面 (S) 水平剖切模型。Ctrl+Z / Ctrl+Y 可復原／重做能源模型編輯。',
  // workspace
  'Workspace': '工作資料夾', 'Connected folder': '已連結的資料夾', 'Change folder…': '變更資料夾…', 'Open in Explorer': '在檔案總管中開啟',
  'Use project folder': '改用專案資料夾', 'Parent folder': '上層資料夾', 'Go': '前往', 'Create the folder if it does not exist': '若資料夾不存在則自動建立',
  'Type or paste a folder path, e.g. D:\\Projects\\CERB': '輸入或貼上資料夾路徑，例如 D:\\Projects\\CERB',
  'Use this folder': '使用此資料夾', 'Cancel': '取消', 'IFC models in this folder': '此資料夾中的 IFC 模型', 'Saved simulation results': '已儲存的模擬結果',
  'Open': '開啟', 'Reload': '重新載入', 'Report': '報告', 'Folder': '資料夾', 'Connected': '已連結', 'Not connected': '未連結',
  'No IFC files found in this folder. Copy .ifc files into it, or use File > Open IFC…': '此資料夾中找不到 IFC 檔。請將 .ifc 檔複製進來，或使用「檔案 > 開啟 IFC…」。',
  'No saved results yet — every simulation run is copied here automatically.': '尚無已儲存的結果 — 每次模擬都會自動複製到這裡。',
  'No subfolders.': '沒有子資料夾。', 'Choose a drive or place': '請選擇磁碟或常用位置',
  'No IFC files directly in this folder (subfolders are scanned too)': '此資料夾本身沒有 IFC 檔（子資料夾也會一併搜尋）',
  'Project folder': '專案資料夾', 'Desktop': '桌面', 'Documents': '文件', 'Downloads': '下載',
  'Workspace folder…': '工作資料夾…', 'Open workspace in Explorer': '在檔案總管中開啟工作資料夾',
  'Export EnergyPlus IDF to workspace': '匯出 EnergyPlus IDF 至工作資料夾', 'Save energy model (.json) to workspace': '儲存能源模型 (.json) 至工作資料夾',
  'Saved to workspace:': '已儲存至工作資料夾：', 'Open folder': '開啟資料夾', 'Not saved to workspace': '未儲存至工作資料夾',
  'Delete from workspace weather folder': '從工作資料夾的 weather 刪除', 'results ·': '個結果 ·', 'exports': '個匯出檔',
  'No places found. The geocoding service only understands Latin names — try the English name (e.g. Taipei, Taichung).': '找不到地點。地理編碼服務僅支援拉丁字母地名 — 請改用英文名稱（例如 Taipei、Taichung）。',
  // interior partitions
  'Include interior partition walls as internal thermal mass': '將室內隔間牆納入為內部蓄熱體（Internal Mass）',
  'Light partition (gypsum)': '輕隔間（石膏板）', 'Brick': '磚牆', 'RC / concrete': 'RC／混凝土牆',
  'Interior partition': '室內隔間牆', 'IFC element': 'IFC 構件', 'Materials': '材料', 'Class': '類別', 'Length × height': '長 × 高', 'Thickness': '厚度',
  'Face area': '牆面面積', 'Internal mass': '內部蓄熱體', 'Exclude this wall': '排除此牆', 'Re-detect partitions': '重新偵測隔間牆',
  'Interior partitions (internal mass)': '室內隔間牆（內部蓄熱體）', 'Walls': '牆數', 'Length m': '長度 m', 't mm': '厚 mm',
  'No interior partition walls detected in this zone.': '此熱區未偵測到室內隔間牆。', 'Part. m²': '隔間 m²',
  'Interior partition face area (one side) used as internal mass': '作為內部蓄熱體的隔間牆單面面積',
  'Not exported — “Interior partitions” is switched off in Detection options.': '未匯出 — 已關閉「室內隔間牆」選項。',
  // materials & constructions
  'Materials & Constructions': '材料與構造', 'Materials & constructions…': '材料與構造…', 'Assign': '指派', 'Constructions': '構造', 'Library': '材料庫', 'Evaluate loads': '負荷評估',
  'Envelope model': '外殼模型', 'Layered constructions (this panel)': '分層構造（本面板）', 'Simple U-values (Simulation Settings)': '簡易 U 值（模擬設定）',
  'Surface': '表面', 'Areal heat capacity': '單位面積熱容量', 'Exterior walls': '外牆', 'Roofs': '屋頂', 'Ground floors': '地坪', 'Exposed floors': '外露樓板',
  'Interior floors / ceilings': '室內樓板／天花', 'Partitions — light': '隔間牆 — 輕隔間', 'Partitions — brick': '隔間牆 — 磚', 'Partitions — RC': '隔間牆 — RC',
  'For windows the κ column shows SHGC. Select a wall, roof or floor in the 3D view to override its construction (Entity Info).': '窗戶列的 κ 欄位顯示 SHGC。在 3D 視圖中選取牆、屋頂或樓板，即可於「圖元資訊」個別覆寫其構造。',
  'No surface overrides.': '目前沒有個別覆寫。', 'surface override(s) active.': '個表面已個別覆寫。', 'Clear all overrides': '清除所有覆寫',
  'Taiwan building code: roof average U (Uar) ≤ 0.8 W/m²·K': '建築技術規則：屋頂平均熱傳透率 Uar ≤ 0.8 W/m²·K',
  'Duplicate': '複製', 'Delete': '刪除', 'Category': '類別', 'Outside': '室外側', 'Inside': '室內側', 'Material (outside → inside)': '材料（室外 → 室內）',
  '+ Add layer': '＋ 新增層', 'U-value': 'U 值', 'Total R (with surface films)': '總熱阻（含表面熱阻）', 'Areal heat capacity κ': '單位面積熱容量 κ',
  'Mass · thickness': '質量 · 厚度', 'No-mass layer: thermal resistance only': '無質量層：僅計熱阻',
  'Opaque materials': '不透光材料', 'Solar absorptance of an exposed face': '外露面日射吸收率', '+ Material': '＋ 材料', '+ Air gap / no-mass layer': '＋ 空氣層／無質量層',
  'Glazing types': '玻璃種類', '+ Glazing': '＋ 玻璃', 'Reset library to defaults': '材料庫恢復預設', 'Used in a construction': '已用於構造', 'No-mass layer · R': '無質量層 · R',
  'Envelope UA (incl. infiltration)': '外殼 UA（含滲風）', 'Mean envelope U': '外殼平均 U 值', 'Peak cooling (envelope)': '外殼尖峰冷房', 'Design heat loss': '設計熱損失',
  'Component': '構件', 'Share of UA': 'UA 占比', 'Cool kW': '冷房 kW', 'Heat kW': '暖房 kW', 'Infiltration': '滲風', 'WWR by facing': '各朝向窗牆比',
  'Apply to all walls of this zone': '套用至此熱區所有外牆', 'Apply to all walls facing the same way': '套用至所有同朝向外牆',
  'Heat removed from zones (loss)': '自熱區移除的熱量（失熱）', 'Heat added to zones (gain)': '加入熱區的熱量（得熱）', 'loss': '失熱', 'gain': '得熱',
  'Ground / exposed floors': '地坪／外露樓板', 'Windows (solar + conduction)': '窗戶（日射＋傳導）', 'People': '人員',
  'Walls, roofs and floors: conduction at the inside face, which also carries the solar and internal radiation they absorb. Windows: transmitted solar + conduction. People include latent heat.':
    '牆、屋頂與樓板：室內側表面的傳導熱流，亦包含其吸收的日射與室內輻射熱。窗戶：穿透日射＋傳導。人員含潛熱。',
  'Compare designs': '方案比較', 'Pin this run as baseline': '將此次模擬設為基準', 'Replace baseline with this run': '以此次模擬取代基準', 'Clear baseline': '清除基準',
  'Pin this run as the baseline, change materials or settings, and run again to see the difference.': '將此次模擬設為基準，變更材料或設定後再次模擬即可比較差異。',
  'Compare with baseline': '與基準比較', 'Baseline': '基準', 'This run': '本次', 'Site electricity': '用電量', 'Peak heating': '尖峰暖房',
  'Baseline pinned — change materials and run again to compare.': '已設定基準 — 變更材料後再次模擬即可比較。',
  'Reset all materials, constructions, glazing and assignments to the defaults? Your edits will be lost.': '將所有材料、構造、玻璃與指派恢復為預設值？您的修改將會遺失。',
  // code & green building
  'Code & Green Building': '法規與綠建築', 'Energy code': '節能法規', 'Export the calculation to Excel (.xlsx)': '將計算結果匯出為 Excel (.xlsx)',
  'Energy code, EEWH & LEED…': '節能法規、EEWH 與 LEED…', 'Export code & rating to Excel…': '匯出法規與綠建築評估至 Excel…',
  'Server offline': '伺服器離線', 'EnergyPlus not found': '找不到 EnergyPlus', 'No .epw weather file': '尚無 .epw 氣象檔',
  'Upload one (e.g. Taipei) or switch to design-day mode.': '請上傳一個（例如台北）或切換為設計日模式。',
  'Start': '請啟動', 'to run simulations.': '以執行模擬。', 'Set ENERGYPLUS_DIR and restart the server.': '請設定 ENERGYPLUS_DIR 並重新啟動伺服器。',
  // site context: Line / Rectangle / Move tools, neighbouring buildings, solar
  'Line / Pen (neighbour footprint)': '線條／畫筆（鄰棟平面）', 'Rectangle (neighbour footprint)': '矩形（鄰棟平面）', 'Move neighbour': '移動鄰棟',
  'Line / Pen — draw a neighbouring building footprint (L)': '線條／畫筆 — 繪製鄰棟建築平面 (L)', 'Rectangle footprint (R)': '矩形平面 (R)', 'Move neighbouring building (M)': '移動鄰棟建築 (M)',
  'Line: click corners of a neighbouring building footprint on the ground; click the first point (or double-click / Enter) to close. Type a length + Enter for exact segments. Esc cancels, Backspace removes the last point.':
    '線條：在地面依序點選鄰棟建築平面的角點；點回第一點（或雙擊／Enter）即封閉。輸入長度後按 Enter 可畫精確線段；Esc 取消，Backspace 刪除上一點。',
  'Rectangle: click one corner, then the opposite corner, or type width,depth + Enter.': '矩形：點選一角，再點選對角；或輸入「寬,深」後按 Enter。',
  'Move: drag a neighbouring building across the ground. Distances update live in Entity Info.': '移動：在地面拖曳鄰棟建築，距離會即時更新於圖元資訊。',
  'Line: click the next corner (or type a length + Enter).': '線條：點選下一個角點（或輸入長度後按 Enter）。',
  'Line: click the first point, double-click or press Enter to close the footprint.': '線條：點回第一點、雙擊或按 Enter 以封閉平面。',
  'Rectangle: click the opposite corner, or type width,depth + Enter.': '矩形：點選對角，或輸入「寬,深」後按 Enter。',
  'Drawing cancelled.': '已取消繪製。', 'Footprint too small.': '平面過小。',
  'Neighbouring buildings (site context)': '鄰棟建築（基地環境）', 'Include neighbours as shading': '將鄰棟納入遮蔽計算', 'Solar reflections from neighbours': '計算鄰棟日射反射',
  'Neighbour impact study': '鄰棟影響分析', 'Runs EnergyPlus twice (without and with the enabled neighbours) and compares solar gains, loads and energy in Results.':
    '執行兩次 EnergyPlus（不含／含已啟用的鄰棟），並於模擬結果中比較日射得熱、負荷與耗能。',
  'Length': '長度', 'Distance': '距離', 'Dimensions': '尺寸', 'Height': '高度',
  'facade incident solar kWh/m²': '立面入射日射 kWh/m²', 'Facade': '立面', 'North': '北', 'East': '東', 'South': '南', 'West': '西', 'Roof': '屋頂',
  'Solar transmitted by windows': '窗戶穿透日射', 'Incident solar, facades + roof': '入射日射（立面＋屋頂）',
  'No neighbouring buildings in this run.': '本次模擬無鄰棟建築。',
  'Incident = radiation reaching the outside face (after shading by neighbours and shading devices).': '入射量＝到達外表面的日射量（已扣除鄰棟與遮陽裝置的遮蔽）。',
  'Draw at least one neighbouring building (Line L / Rectangle R) and keep it enabled first.': '請先繪製至少一棟鄰棟建築（線條 L／矩形 R）並保持啟用。',
  'Impact study 1/2: running without neighbours…': '影響分析 1/2：執行不含鄰棟的模擬…',
  'Incident solar (kWh/m²·yr)': '入射日射 (kWh/m²·年)',
  // thermal zone analysis (room level)
  'Thermal Zone Analysis': '熱區分析（房間級）', 'Air Conditioning (AC) Settings': '空調（AC）設定', 'Thermal zone analysis (rooms)…': '熱區分析（房間級）…', 'Reading results…': '正在讀取結果…',
  'Generate thermal zones first (Energy Model panel).': '請先於能源模型面板產生熱區。',
  // dialogs, columns
  'Notice': '提示', 'Please confirm': '請確認', 'Continue': '繼續',
  'Annual simulation needs a weather file (.epw) and the weather library is empty. Run a design-day simulation instead?': '全年模擬需要氣象檔 (.epw)，但氣象資料庫是空的。是否改為執行設計日模擬？',
  'Concrete columns': '混凝土柱', 'Interior (thermal mass)': '室內（蓄熱體）', 'In the facade (thermal bridge)': '位於外牆（熱橋）', 'Outside the zone (shading)': '熱區外（遮蔽物）',
  'No columns in this zone.': '此熱區沒有柱。', 'Col.': '柱',
  'Include concrete columns (thermal mass, facade thermal bridges, outdoor shading)': '納入混凝土柱（蓄熱、外牆熱橋、室外遮蔽）',
  'Exported to EnergyPlus as reinforced concrete: InternalMass for interior columns, full-depth RC wall pieces where columns sit in the facade, shading for outdoor columns.':
    '以鋼筋混凝土匯出至 EnergyPlus：室內柱為內部蓄熱體 (InternalMass)，位於外牆的柱以全深度 RC 牆段模擬熱橋，室外柱作為遮蔽物。',
  'Not exported: “Concrete columns” is switched off in Detection options.': '未匯出：已關閉「混凝土柱」選項。',
};



const MONTH = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const DIR = { N: '北', E: '東', S: '南', W: '西' };
const BC = (s) => ({ Ground: '地面', Adiabatic: '絕熱', Outdoors: '室外' }[s] || s);

// ------------------------------------------------------------------ patterns for generated sentences
const P = [
  [/^(\d+) zones generated, (\d+) shading surfaces$/, (m) => `已產生 ${m[1]} 個熱區、${m[2]} 個遮陽面`],
  [/^(.+): enclosed area (\d+) m² < 10% of largest floor — skipped \(tick the level again to force it\)$/, (m) => `${m[1]}：圍閉面積 ${m[2]} m² 小於最大樓層的 10%，已略過（再次勾選該樓層可強制納入）`],
  [/^(.+): no enclosure found, skipped$/, (m) => `${m[1]}：未偵測到外殼，已略過`],
  [/^(.+): footprint too small, skipped$/, (m) => `${m[1]}：平面輪廓過小，已略過`],
  [/^(?:Repositioned (\d+) elements with a broken host placement \(Revit export bug\)\. )?Loaded (.+?)\. Middle-drag to orbit, right-drag to pan, wheel to zoom\. Select \(Space\) to inspect elements\.$/,
    (m) => `${m[1] ? `已修正 ${m[1]} 個宿主定位錯誤的構件（Revit 匯出錯誤）。` : ''}已載入 ${m[2]}。按住滑鼠中鍵拖曳環繞觀察、右鍵拖曳平移、滾輪縮放；按空白鍵以選取工具檢視構件。`],
  [/^(.+) · (\d+) elements · (\d+) storeys$/, (m) => `${m[1]} · ${m[2]} 個構件 · ${m[3]} 個樓層`],
  [/^(\S+) s · (\d+) warnings · (\d+) severe$/, (m) => `${m[1]} 秒 · ${m[2]} 個警告 · ${m[3]} 個嚴重錯誤`],
  [/^Errors\/warnings \((\d+) W, (\d+) S\) ↗$/, (m) => `錯誤／警告（${m[1]} 警告、${m[2]} 嚴重）↗`],
  [/^Running EnergyPlus \((\d+) zones, (annual|design days)\)…$/, (m) => `EnergyPlus 執行中（${m[1]} 個熱區，${m[2] === 'annual' ? '全年' : '設計日'}）…`],
  [/^Simulation finished in (\S+) s \(round trip (\S+) s\)\.$/, (m) => `模擬完成，耗時 ${m[1]} 秒（往返 ${m[2]} 秒）。`],
  [/^EnergyPlus failed \(exit (-?\d+)\)\.$/, (m) => `EnergyPlus 執行失敗（結束代碼 ${m[1]}）。`],
  [/^exit code (-?\d+)$/, (m) => `結束代碼 ${m[1]}`],
  [/^Push\/Pull (\S+) m\. Type an exact distance in Measurements and press Enter to adjust\.$/, (m) => `推/拉 ${m[1]} m。可在「測量」框輸入精確距離後按 Enter 調整。`],
  [/^Push\/Pull set to (\S+) m\.$/, (m) => `推/拉距離設為 ${m[1]} m。`],
  [/^Solar exposure of the envelope \((annual|design days)\)$/, (m) => `外殼日射量（${m[1] === 'annual' ? '全年' : '設計日'}）`],
  [/^(\d+) neighbouring buildings? included as shading\.$/, (m) => `已納入 ${m[1]} 棟鄰棟建築作為遮蔽物。`],
  [/^Total incident on facades \+ roof (.+) MWh · solar transmitted through windows (.+) MWh$/, (m) => `立面＋屋頂總入射 ${m[1]} MWh · 窗戶穿透日射 ${m[2]} MWh`],
  [/^Incident solar, (North|East|South|West|Roof)$/, (m) => `入射日射，${{ North: '北', East: '東', South: '南', West: '西', Roof: '屋頂' }[m[1]]}`],
  [/^Created (.+?): (.+) m², height (\S+) m(?:, (.+) m from the building)?\. Type a height \+ Enter, or Push\/Pull its roof\.$/,
    (m) => `已建立 ${m[1]}：${m[2]} m²，高度 ${m[3]} m${m[4] ? `，距目標建築 ${m[4]} m` : ''}。輸入高度後按 Enter，或以推/拉調整屋頂。`],
  [/^Height set to (\S+) m\.$/, (m) => `高度設為 ${m[1]} m。`],
  [/^EnergyPlus is running… (?:simulating (\S+), )?(\d+) s$/, (m) => `EnergyPlus 執行中…${m[1] ? `模擬至 ${m[1]}，` : ''}${m[2]} 秒`],
  [/^Running EnergyPlus for (\d+) zones… (?:simulating (\S+), )?(\d+) s$/, (m) => `EnergyPlus 執行中（${m[1]} 個熱區）…${m[2] ? `模擬至 ${m[2]}，` : ''}${m[3]} 秒`],
  [/^No weather file was selected: using (.+)\. Change it in the Simulation panel\.$/, (m) => `未選擇氣象檔：已自動使用 ${m[1]}，可於模擬面板變更。`],
  [/^(\S+): no slab at (\S+) m; walls of (\S+) continue to (\S+) m, so \S+ now spans (\S+)–(\S+) m$/, (m) => `${m[1]}：${m[2]} m 處沒有樓板，${m[3]} 的牆延伸至 ${m[4]} m，故 ${m[3]} 改為 ${m[5]}–${m[6]} m`],
  [/^(\d+) · (.+) m² exposed$/, (m) => `${m[1]} · 外露面積 ${m[2]} m²`],
  [/^(\d+) · (.+) m² of exterior wall$/, (m) => `${m[1]} · 外牆 ${m[2]} m²`],
  [/^Detected (\d+) thermal zones on (\d+) storeys in (\d+) ms\.$/, (m) => `已於 ${m[2]} 個樓層偵測到 ${m[1]} 個熱區（${m[3]} ms）。`],
  [/^Running EnergyPlus for (\d+) zones…$/, (m) => `EnergyPlus 執行中（${m[1]} 個熱區）…`],
  [/^Room-level simulation finished: (\d+) zones in (\S+) s\.$/, (m) => `房間級模擬完成：${m[1]} 個熱區，耗時 ${m[2]} 秒。`],
  [/^Room-level simulation failed: (.+)$/, (m) => `房間級模擬失敗：${m[1]}`],
  [/^Moved (\S+) m — now (\S+) m from the building\.$/, (m) => `已移動 ${m[1]} m — 目前距目標建築 ${m[2]} m。`],
  [/^Impact study 2\/2: running with (\d+) neighbours?…$/, (m) => `影響分析 2/2：執行含 ${m[1]} 棟鄰棟的模擬…`],
  [/^Impact study done: neighbours change cooling load by (\S+) MWh and EUI by (\S+)%\. See Results > Compare\.$/,
    (m) => `影響分析完成：鄰棟使冷房負荷改變 ${m[1]} MWh、EUI 改變 ${m[2]}%。詳見模擬結果 > 比較。`],
  [/^(.+) · (\d+) neighbours?$/, (m) => `${m[1]} · ${m[2]} 棟鄰棟`],
  [/^Hidden (\S+) "(.*)"\. Edit > Unhide all to restore\.$/, (m) => `已隱藏 ${m[1]}「${m[2]}」。編輯 > 取消隱藏所有構件可還原。`],
  [/^Downloading (.+)…$/, (m) => `正在下載 ${m[1]}…`], [/^Downloaded (.+)$/, (m) => `已下載 ${m[1]}`],
  [/^Uploading (.+)…$/, (m) => `正在上傳 ${m[1]}…`], [/^Loading (.+)…$/, (m) => `正在載入 ${m[1]}…`],
  [/^Weather file (.+) uploaded and selected\.$/, (m) => `氣象檔 ${m[1]} 已上傳並選用。`],
  [/^Energy model loaded from (.+)\.$/, (m) => `已從 ${m[1]} 載入能源模型。`],
  [/^Tessellating geometry…(?: (\d+) elements)?$/, (m) => `正在建立幾何網格…${m[1] ? ` ${m[1]} 個構件` : ''}`],
  [/^Project location set to (.+?) \((.+)\)(?:; design temps 99% (\S+) °C \/ 1% (\S+) °C)?\.$/, (m) => `專案位置已設為 ${m[1]}（${m[2]}）${m[3] ? `；設計溫度 99% ${m[3]} °C / 1% ${m[4]} °C` : ''}。`],
  [/^(\d+) stations · (\d+) files(?: · cached (.+))?$/, (m) => `${m[1]} 個測站 · ${m[2]} 個檔案${m[3] ? ` · 快取於 ${m[3]}` : ''}`],
  [/^Loading catalog… \(first load downloads and caches it\)$/, () => '正在載入目錄…（首次載入會下載並快取）'],
  [/^Electricity = ideal-load cooling ÷ COP (\S+) \+ heating ÷ COP (\S+) \+ lighting \+ equipment\. Ideal loads represent the thermal demand, not a specific HVAC system\.$/,
    (m) => `用電量 = 理想冷房負荷 ÷ COP ${m[1]} + 暖房負荷 ÷ COP ${m[2]} + 照明 + 設備。理想負載代表熱需求，而非特定空調系統。`],
  [/^(Wall|Window) — (.+)$/, (m) => `${m[1] === 'Wall' ? '牆' : '窗'} — ${m[2]}`],
  [/^([NESW]) \(azimuth (\d+)°\)$/, (m) => `${DIR[m[1]]}（方位角 ${m[2]}°）`],
  [/^Interzone ↔ (.+)$/, (m) => `熱區間 ↔ ${m[1]}`],
  [/^(Ground|Adiabatic|Outdoors)$/, (m) => BC(m[1])],
  [/^alt (-?\d+)°, az (\d+)°$/, (m) => `高度角 ${m[1]}°、方位角 ${m[2]}°`],
  [/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d+)$/, (m) => `${MONTH[m[1]]}月${m[2]}日`],
  [/^Dry-bulb mean (.+) °C \(min (.+), max (.+)\) · GHI (.+) kWh\/m²·yr · HDD18 (.+) · CDD18 (.+)$/, (m) => `乾球平均 ${m[1]} °C（最低 ${m[2]}，最高 ${m[3]}）· 全天空日射 ${m[4]} kWh/m²·年 · HDD18 ${m[5]} · CDD18 ${m[6]}`],
  [/^(\d+) h · mean (.+) °C \(min (.+), max (.+)\) · GHI (.+) kWh\/m²·yr · HDD18 (.+) · CDD18 (.+)$/, (m) => `${m[1]} 小時 · 平均 ${m[2]} °C（最低 ${m[3]}，最高 ${m[4]}）· 全天空日射 ${m[5]} kWh/m²·年 · HDD18 ${m[6]} · CDD18 ${m[7]}`],
  [/^(workspace\/weather|project\/weather|EnergyPlus WeatherData) · (.+)$/, (m) => `${{ 'workspace/weather': '工作資料夾 weather', 'project/weather': '專案 weather 資料夾' }[m[1]] || 'EnergyPlus 氣象資料夾'} · ${m[2]}`],
  [/^(\d+) IFC file\(s\) directly in this folder$/, (m) => `此資料夾本身有 ${m[1]} 個 IFC 檔`],
  [/^Opened (.+)$/, (m) => `已開啟 ${m[1]}`], [/^Workspace folder: (.+)$/, (m) => `工作資料夾：${m[1]}`],
  [/^Saved to (.+)$/, (m) => `已儲存至 ${m[1]}`],
  [/^Could not save to the workspace \((.+)\) — downloading instead\.$/, (m) => `無法儲存至工作資料夾（${m[1]}），改為直接下載。`],
  [/^Folder not found: (.+)$/, (m) => `找不到資料夾：${m[1]}`], [/^The app cannot write to this folder: (.+)$/, (m) => `程式無法寫入此資料夾：${m[1]}`],
  [/^Requesting hourly data from Open-Meteo…$/, () => '正在向 Open-Meteo 取得逐時資料…'], [/^Converting to EPW…$/, () => '正在轉換為 EPW…'],
  [/^Download failed:\n([\s\S]+)$/, (m) => `下載失敗：\n${m[1]}`], [/^Download failed: (.+)$/, (m) => `下載失敗：${m[1]}`],
  [/^Failed to load IFC: (.+)$/, (m) => `IFC 載入失敗：${m[1]}`], [/^Could not fetch (.+)$/, (m) => `無法取得 ${m[1]}`],
  [/^Delete (.+) \(and its \.ddy\/\.stat\) from the project weather folder\? This cannot be undone\.$/, (m) => `確定要從專案 weather 資料夾刪除 ${m[1]}（及其 .ddy/.stat）？此動作無法復原。`],
  [/^(\d+) hours missing in the response — the selected model may not cover (\d+) at this location\.$/, (m) => `回應中缺少 ${m[1]} 小時資料 — 所選模式可能未涵蓋此地點的 ${m[2]} 年。`],
  [/^saved \((.+)\)$/, (m) => `已儲存（${m[1]}）`],
  [/^Default: (.+)$/, (m) => `預設：${m[1]}`], [/^Assigned (.+)$/, (m) => `已指派 ${m[1]}`],
  [/^Applied to all ([NESW])-facing walls\.$/, (m) => `已套用至所有朝${DIR[m[1]]}的外牆。`],
  [/^Delete construction "(.+)"\?$/, (m) => `刪除構造「${m[1]}」？`],
  [/^Surface films: inside (.+), outside (.+) m²·K\/W\. Changes apply to every surface using this construction\.$/, (m) => `表面熱阻：室內側 ${m[1]}、室外側 ${m[2]} m²·K/W。變更會套用到所有使用此構造的表面。`],
  [/^Heat gains and losses by component \((annual|design days), MWh\)$/, (m) => `各構件得熱與失熱（${m[1] === 'annual' ? '全年' : '設計日'}，MWh）`],
  [/^(Exterior walls|Roofs|Ground \/ exposed floors|Windows \(solar \+ conduction\)|Infiltration) \(net\)$/, (m) => `${D[m[1]]}（淨值）`],
  [/^Baseline: (.+)$/, (m) => `基準：${m[1]}`], [/^This run: (.+)$/, (m) => `本次：${m[1]}`],
  [/^Baseline is a (\w+) run — run the same mode to compare\.$/, (m) => `基準為${m[1] === 'annual' ? '全年' : '設計日'}模擬 — 請以相同模式模擬後再比較。`],
  [/^Steady-state screening at design conditions: cooling ΔT (.+) K \((.+) → (.+) °C\) plus sol-air on walls\/roofs and SHGC × peak irradiance on windows \(≈25°N clear sky: N 140, E\/W 620, S 250, roof 950 W\/m²\); heating ΔT (.+) K\. Component peaks are non-coincident\. For hour-by-hour loads, run EnergyPlus — the Results panel then shows the annual heat-gain breakdown and a comparison with your baseline\.$/,
    (m) => `設計條件下的穩態評估：冷房溫差 ${m[1]} K（${m[2]} → ${m[3]} °C），外牆／屋頂加計日射等效溫度，窗戶以 SHGC × 尖峰日射量計（約北緯 25° 晴天：北 140、東／西 620、南 250、屋頂 950 W/m²）；暖房溫差 ${m[4]} K。各構件尖峰並非同時發生。逐時負荷請執行 EnergyPlus，結果面板會顯示全年得熱分項與基準比較。`],
  [/^(\d+) interior partition walls detected$/, (m) => `偵測到 ${m[1]} 道室內隔間牆`],
  [/^Exported to EnergyPlus as InternalMass: (.+) m² exposed \(both faces\), (.+) m² per m² floor\.$/, (m) => `以 InternalMass 匯出至 EnergyPlus：暴露面積 ${m[1]} m²（雙面），每 m² 樓地板 ${m[2]} m²。`],
  [/^(.+) m² per side \(openings excluded\)$/, (m) => `單面 ${m[1]} m²（已扣除開口）`],
  [/^(.+) m² · (.+) mm half-thickness$/, (m) => `${m[1]} m² · 半厚 ${m[2]} mm`],
  [/^(WMO \d+ · )?(\d[ABC]?) - ([A-Za-z -]+?)( · 99% .+)?$/, (m) => `${m[1] || ''}${m[2]} ${climate(m[3])}${m[4] || ''}`],
];
const CZ = { 'Extremely Hot': '酷熱', 'Very Hot': '極熱', Hot: '炎熱', Warm: '溫暖', Mixed: '溫和', Cool: '涼爽', Cold: '寒冷', 'Very Cold': '極寒', Subarctic: '亞寒帶', Arctic: '寒帶', Humid: '潮濕', Dry: '乾燥', Marine: '海洋性' };
function climate(s) { return s.split(' - ').map((w) => CZ[w.trim()] || w).join('、'); }

export function translate(en) {
  const key = en.replace(/\s+/g, ' ').trim();
  if (!key || !/[A-Za-z]/.test(key)) return null;
  let zh = null;
  if (Object.prototype.hasOwnProperty.call(D, key)) zh = D[key];
  else for (const [re, fn] of P) { const m = key.match(re); if (m) { zh = fn(m); break; } }
  return zh && zh !== key ? zh : null; // identical text (e.g. "IDF ↗") is shown once
}

// ------------------------------------------------------------------ DOM processing
let lang = 'both';
const SKIP = 'svg, script, style, code, kbd, pre, textarea, .leaflet-container, [data-noi18n], .i18n';
const ATTRS = ['title', 'placeholder', 'aria-label'];
const compose = (zh, en) => (lang === 'zh' ? zh : lang === 'en' ? en : `${zh} ${en}`);

function wrapText(node) {
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const raw = node.nodeValue;
  if (parent.tagName === 'OPTION') {
    // our own output (in 'en' mode it equals the English text) must not be re-translated:
    // writing even an identical value fires another characterData mutation.
    if (parent.__i18n && raw === parent.__i18n.out) return;
    const en = raw.trim();
    const zh = translate(en);
    if (!zh) return;
    if (!parent.hasAttribute('value')) parent.setAttribute('value', en);
    const out = compose(zh, en);
    parent.__i18n = { zh, en, out };
    if (out !== raw) node.nodeValue = out;
    return;
  }
  const zh = translate(raw);
  if (!zh) return;
  if (parent.tagName === 'TITLE') return;
  const en = raw.trim();
  const span = document.createElement('span');
  span.className = 'i18n' + (en.length > 48 ? ' long' : '');
  span.innerHTML = '<span class="zh"></span><span class="en"></span>';
  span.firstChild.textContent = zh; span.lastChild.textContent = en;
  const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
  const frag = document.createDocumentFragment();
  if (lead) frag.appendChild(document.createTextNode(lead));
  frag.appendChild(span);
  if (trail && raw.trim()) frag.appendChild(document.createTextNode(trail));
  parent.replaceChild(frag, node);
}
function doAttrs(el) {
  if (el.closest(SKIP)) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    el.__i18nAttr = el.__i18nAttr || {};
    const cur = el.getAttribute(a);
    const known = el.__i18nAttr[a];
    if (known && cur === known.out) continue; // already ours
    const zh = translate(cur);
    if (!zh) continue;
    const out = compose(zh, cur);
    el.__i18nAttr[a] = { zh, en: cur, out };
    if (out !== cur) el.setAttribute(a, out);
  }
}
function processTree(root) {
  if (root.nodeType === 3) { wrapText(root); return; }
  if (root.nodeType !== 1 || root.closest?.(SKIP)) return;
  doAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const texts = [];
  let n = walker.nextNode();
  while (n) { if (n.nodeType === 3) texts.push(n); else doAttrs(n); n = walker.nextNode(); }
  texts.forEach(wrapText);
}

// Re-render composed strings (options/attributes) after a language switch
function recompose() {
  document.querySelectorAll('option').forEach((o) => {
    if (!o.__i18n) return;
    o.__i18n.out = compose(o.__i18n.zh, o.__i18n.en);
    if (o.textContent !== o.__i18n.out) o.textContent = o.__i18n.out;
  });
  document.querySelectorAll('*').forEach((el) => {
    if (!el.__i18nAttr) return;
    for (const [a, v] of Object.entries(el.__i18nAttr)) { v.out = compose(v.zh, v.en); if (el.getAttribute(a) !== v.out) el.setAttribute(a, v.out); }
  });
}

export function setLang(l) {
  lang = ['both', 'zh', 'en'].includes(l) ? l : 'both';
  document.documentElement.dataset.lang = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
  try { localStorage.setItem('bes.lang', lang); } catch {}
  recompose();
  document.querySelectorAll('.langsw button').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
}

export function initI18n() {
  if (new URLSearchParams(location.search).get('i18n') === '0') { console.warn('i18n disabled by ?i18n=0'); return; }
  let saved = null;
  try { saved = localStorage.getItem('bes.lang'); } catch {}
  lang = saved || 'both';
  document.documentElement.dataset.lang = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
  processTree(document.body);
  // circuit breaker: if the page ever starts feeding the observer continuously, stop translating
  let burst = 0, burstStart = performance.now();
  new MutationObserver((muts, obs) => {
    const now = performance.now();
    if (now - burstStart > 1000) { burst = 0; burstStart = now; }
    if (++burst > 400) { obs.disconnect(); console.error('i18n: mutation feedback loop detected — live translation stopped'); return; }
    for (const m of muts) {
      if (m.type === 'characterData') { if (m.target.isConnected) wrapText(m.target); continue; }
      if (m.type === 'attributes') { doAttrs(m.target); continue; }
      m.addedNodes.forEach((n) => { if (n.isConnected) processTree(n); });
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  // native dialogs
  const tr = (msg) => { const s = String(msg); const zh = translate(s); return zh ? (lang === 'zh' ? zh : lang === 'en' ? s : `${zh}\n\n${s}`) : s; };
  const oa = window.alert.bind(window), oc = window.confirm.bind(window);
  window.alert = (m) => oa(tr(m));
  window.confirm = (m) => oc(tr(m));
  document.querySelectorAll('.langsw button').forEach((b) => (b.onclick = () => setLang(b.dataset.lang)));
  setLang(lang);
}
