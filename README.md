# CarboRevit: Automated LEED v5 Embodied Carbon (MRp2/MRc2) & Green Energy (EAp1/EAc1) Simulator

**Live Deployment URLs:**
- **Unified Studio App (Page 1 + Page 5 Combined with Live 3D Sync):** https://marc60809-creator.github.io/CarboRevit/studio.html
- **Full Research Portal (Pages 1–5):** https://marc60809-creator.github.io/CarboRevit  
**Repository:** https://github.com/marc60809-creator/CarboRevit  
**Project Team:** Chu-Shian Tsau (M11513039), Khaing Thinzar (D11513802), Chin-Yi Yang (R14544029)

---

## 1. Project Title
**CarboRevit: An Automated Early-Stage BIM Computational Tool & Interactive Simulator for LEED v5 Embodied Carbon (MRp2/MRc2) and On-Site Renewable Energy (EAp1/EAc1) Assessment**

---

## 2. Project Overview
> Given **an early-stage (LOD 200) Autodesk Revit BIM model or exported Revit category quantity schedule (CSV) together with user-selected decarbonization parameters (SCM concrete %, EAF recycled rebar %, CLT mass timber swap %, and rooftop solar PV coverage %)**, the system **validates the schema and units, imputes missing LOD 200 structural reinforcement weight (`kg/m³`), calculates upfront embodied carbon (LEED v5 MRp2/MRc2 A1–A3) and operational solar PV carbon offset (EAp1/EAc1) against a decoupled CLF/ABRI baseline database**, and produces **a live LEED v5 credit scorecard (0–4 points), a 3D category carbon hotspot heatmap (Red/Amber/Emerald), and an exportable compliance report CSV**.

CarboRevit bridges the gap between schematic BIM modeling (LOD 200) and LEED v5 decarbonization compliance by combining a standalone/pyRevit CLI parser (`revit_plugin/carborevit_leed_v5_cli.py`), a decoupled carbon factor database (`data/leed_v5_carbon_factors.csv`), and an interactive web-based What-If simulator (`index.html`).

---

## 3. Problem / Context
1. **LEED v5 Mandatory Decarbonization Shift:** Under LEED v5 BD+C, quantifying upfront embodied carbon (Stages A1–A3) is mandatory (**MRp2**), and projects earn 1 to 4 credit points (**MRc2**) for achieving 10%, 20%, 30%, or 40% embodied carbon reductions alongside operational carbon and renewable energy tracking (**EAp1/EAc1**).
2. **80% Early-Stage Lock-In vs. Fragmented Excel Workflows:** Roughly 80% of a building's embodied carbon reduction potential is locked in during Schematic Design (LOD 200). Yet current AEC workflows rely on manual schedule exports to Excel and manual EPD lookups that take ~16 hours per iteration, suffer from a ~30% unit/material mismatch rate (`ft³` vs. `m³`), and deliver feedback weeks too late.
3. **Missing 3D Rebar at LOD 200:** Schematic BIM models contain concrete volumes (`m³`) but omit 3D reinforcing steel, which accounts for ~35% of structural RC embodied carbon.

---

## 4. Target User
- **Architects & Architectural Designers** exploring structural and envelope massing schemes during Schematic Design (LOD 200).
- **BIM Coordinators / Structural Engineers** running early quantity takeoffs and low-carbon material swap analyses.
- **LEED AP / Sustainability Consultants** evaluating LEED v5 MRp2/MRc2 and EAp1/EAc1 credit thresholds.

---

## 5. Input
1. **BIM Schedule CSV Input (`data/sample_revit_schedule_*.csv` or User-Uploaded `.csv`):**
   - Required Schema Columns: `BuiltInCategory`, `Unit`, `Quantity`, `MaterialGWP`, `RebarRatio_kg_m3` (plus metadata `ElementId`, `CategoryName`, `FamilyAndType`, `Level`).
   - Supported Revit `BuiltInCategory` values: `OST_Floors`, `OST_StructuralFraming`, `OST_StructuralColumns`, `OST_CurtainWall`, `OST_Walls`, `OST_Roofs`.
2. **Decoupled Baseline Carbon Database (`data/leed_v5_carbon_factors.csv`):**
   - Stores baseline material GWP (`kgCO₂e/m³` or `kgCO₂e/m²`), mass timber alternative GWP, default LOD 200 rebar ratios (`85–150 kg/m³`), and virgin BF (`1.99 kgCO₂e/kg`) vs. recycled EAF (`0.95 kgCO₂e/kg`) rebar factors.
3. **User Interactive What-If Sliders (6 Parameters):**
   - Low-Carbon Concrete SCM (Slag / Fly Ash replacement: `0%–50%`)
   - Recycled Electric-Arc-Furnace (EAF) Rebar share (`0%–100%`)
   - Mass Timber (CLT Slab / Glulam Beam) structural replacement (`0%–70%`)
   - LOD 200 Parametric Rebar Density Factor (`75%–120%`)
   - Recycled Aluminum & Low-E Facade Carbon Cut (`0%–45%`)
   - Rooftop Solar PV Coverage (`0%–85%` of roof area)

---

## 6. Processing / Core Function
1. **Input Schema & Boundary Validation:**
   - Verifies presence of all required CSV columns (`BuiltInCategory`, `Unit`, `Quantity`, `MaterialGWP`, `RebarRatio_kg_m3`).
   - Rejects empty files, unrecognized `BuiltInCategory` identifiers, non-numeric strings, zero/negative quantities (`Quantity <= 0`), and negative GWP or rebar ratios while preserving the last valid application state.
2. **LOD 200 Parametric Rebar Imputation & Upfront Embodied Carbon (A1–A3):**
   - For structural concrete categories ($i \in \{\text{Floors, Beams, Columns, Walls}\}$):
     $$EC_{\text{base}, i} = Q_i \times \left( GWP_{\text{mat}, i} + R_{\text{rebar}, i} \times GWP_{\text{BF}} \right)$$
     $$EC_{\text{prop}, i} = Q_i (1 - \alpha_{\text{CLT}}) \left[ GWP_{\text{mat}, i}(1 - 0.85 \cdot \alpha_{\text{SCM}}) + R_{\text{rebar}, i} \cdot \beta_{\text{dens}} \cdot GWP_{\text{rebar}}(\alpha_{\text{EAF}}) \right] + Q_i \alpha_{\text{CLT}} GWP_{\text{CLT}, i}$$
3. **LEED v5 MRc2 Tier Evaluation:**
   - Computes total percentage reduction $\Delta EC\% = \frac{EC_{\text{base}} - EC_{\text{prop}}}{EC_{\text{base}}} \times 100\%$ and maps to **0 pts** ($<10\%$), **1 pt** ($\ge 10\%$), **2 pts** ($\ge 20\%$), **3 pts** ($\ge 30\%$), or **4 pts** ($\ge 40\%$).
4. **Operational Carbon & Rooftop Solar PV Yield (LEED v5 EAp1/EAc1):**
   - Calculates annual solar generation ($E_{\text{PV}} = A_{\text{roof}} \times \alpha_{\text{PV}} \times 185\text{ kWh/m}^2\text{/yr}$) and net operational carbon using the Taipower grid emission factor ($0.494\text{ kgCO}_2\text{e/kWh}$).
5. **3D Carbon Heatmap Classification (Röck et al., 2018):**
   - Classifies each BIM category by its proposed-to-baseline carbon ratio into **Red Hotspot** ($>0.82$), **Amber Medium** ($0.62–0.82$), or **Emerald Low-Carbon** ($\le 0.62$).

---

## 7. Output
- **Live KPI Scorecard:** Total Upfront Embodied Carbon (`tCO₂e`), Carbon Intensity (`kgCO₂e/m²`), Embodied Carbon Reduction (`%` and `tCO₂e` saved), LEED v5 MRc2 Credit Score (`0–4 Points`), and Operational Carbon + Solar PV Yield (`kWh/yr` & `% offset`).
- **Interactive 3D Carbon Heatmap Preview & Category Breakdown Table:** Real-time Red/Amber/Emerald color-coding of Roof, Walls, Curtain Wall Glazing, Floor Slabs, Beams, and Columns.
- **Exportable LEED v5 Compliance Report (`CarboRevit_LEEDv5_Compliance_Report.csv`):** 1-click CSV download containing category-by-category baseline carbon, proposed carbon, percentage reduction, and heatmap hotspot status.

---

## 8. System Architecture & Diagrams

### A. Workflow Diagram
```mermaid
flowchart TD
    A("Architect / User Launches CarboRevit") --> B["Load BIM Data: Upload Revit CSV or Select Built-in Model"]
    B --> C{"Validate CSV Schema & Quantities"}
    C -- "Invalid (Missing Columns / Qty <= 0)" --> D["Display Red Validation Error Banner & Keep Safe State"]
    D --> B
    C -- "Valid BIM Dataset" --> E["Match BuiltInCategory to leed_v5_carbon_factors.csv"]
    E --> F{"Is Structural Concrete Category?"}
    F -- "Yes (Floors / Beams / Columns / Walls)" --> G["Impute LOD 200 Rebar Mass (Volume m3 x RebarRatio kg/m3)"]
    F -- "No (Glazing / Roofs)" --> H["Compute Envelope Area Carbon (Area m2 x Baseline GWP)"]
    G --> I["Apply User What-If Sliders (SCM %, EAF Rebar %, CLT Timber %, Solar PV %)"]
    H --> I
    I --> J["Calculate Total % Reduction vs. LEED v5 Baseline & Assign 0-4 Points"]
    J --> K["Color 3D Heatmap Elements (Red >82%, Amber 62-82%, Emerald <=62%)"]
    K --> L("Update Live KPI Scorecard & Export Compliance Report CSV")
```

### B. System Architecture & Data-Flow Diagram
```mermaid
flowchart LR
    subgraph Entry_Layer["Who Needs What: 3-Tier Delivery Channels"]
      W["1. Browser Users (Teacher / Clients) — Web Link"]
      D["2. Windows + Revit 2024 / SketchUp 2024 — Desktop Kit (.rvt / .skp)"]
      G["3. Rhino 8 Designers — Grasshopper Components (Later Rhino Package)"]
    end

    subgraph Data_Layer["Decoupled Carbon Data Layer"]
      DB[("leed_v5_carbon_factors.csv")]
      CSV["Normalized Metric Schedule CSV {m3, m2, RebarRatio}"]
    end

    subgraph Web_Engine["Unified CarboRevit LEED v5 Engine (index.html)"]
      VAL["CSV Parser & Schema Validator"]
      CALC["LEED v5 A1-A3 & Solar PV Engine"]
      UI["3D SVG Heatmap & KPI Scorecard UI"]
    end

    D -- "Unzip & Double-Click Extractor {.rvt / .skp Geometry}" --> CSV
    G -- "Grasshopper Component Export {Brep Volume / Area}" --> CSV
    W -- "Zero-Install Web Upload / Built-in Samples" --> VAL
    CSV -- "Normalized Schedule {CSV Text Rows}" --> VAL
    DB -- "Baseline GWP & Rebar Factors {kgCO2e/unit}" --> CALC
    VAL -- "Validated Category Array {qty, baseMatGwp, rebarRatio}" --> CALC
    CALC -- "Computed Metrics {propTons, redPct, mrc2Pts, heatColorHex}" --> UI
    UI -- "Blob Download {CarboRevit_LEEDv5_Compliance_Report.csv}" --> U("Architect / Client / Reviewer")
```

### C. Runtime Sequence Diagram
```mermaid
sequenceDiagram
    actor User as Architect / User
    participant UI as Web UI / Sliders
    participant Val as CSV Schema Validator
    participant Engine as LEED v5 Carbon Engine
    participant Heatmap as 3D Heatmap & Table

    User->>UI: Upload Revit Schedule CSV (or click Sample Dataset)
    UI->>Val: parseAndValidateRevitCsv(csvText)
    alt Invalid CSV Schema or Negative Quantity
        Val-->>UI: Return {valid: false, errors: ["Missing column...", "Row 2: Qty <= 0"]}
        UI-->>User: Render Red Error Alert Banner (Keep previous safe state)
    else Valid BIM Schedule
        Val-->>Engine: Update CATEGORIES array with validated quantities & GWP
        User->>UI: Drag What-If Sliders (SCM %, EAF Rebar %, CLT %, Solar PV %)
        UI->>Engine: updateSimulation(sliderValues)
        Engine->>Engine: Impute LOD 200 rebar carbon + apply material reductions
        Engine->>Engine: Evaluate LEED v5 MRc2 Tier (10%/20%/30%/40% -> 0-4 pts)
        Engine->>Heatmap: Apply Red/Amber/Emerald fill/stroke to 3D SVG & table rows
        Heatmap-->>User: Display updated KPIs, 3D colors, and Export CSV button
    end
```

---

## 9. Technology Stack
- **Frontend & Interactive Web Simulator:** HTML5, Tailwind CSS, Vanilla ES6 JavaScript, Dynamic SVG 3D Isometric Heatmap, Mermaid.js v10 (live diagram rendering), HTML5 `FileReader` & `Blob` CSV I/O.
- **BIM & Command-Line Verification Script:** Python 3 / pyRevit (`revit_plugin/carborevit_leed_v5_cli.py`) compatible with Autodesk Revit API (`FilteredElementCollector`, `BuiltInCategory`, `OverrideGraphicSettings`).
- **Decoupled Data Layer:** Local CSV carbon factor database (`data/leed_v5_carbon_factors.csv`) based on Carbon Leadership Forum (CLF v2026), Taiwan ABRI, and Taipower grid emission factors.
- **Hosting & Version Control:** Git & GitHub Pages (`https://marc60809-creator.github.io/CarboRevit`).

---

## 10. Installation / Setup Instructions & Multi-Platform Delivery

### ⭐ Recommended Format for Embodied Carbon Calculation: `.ifc` (OpenBIM)
We **strongly recommend exporting `.ifc`** (`File > Export > IFC` from Revit, SketchUp, Archicad, or Rhino) and opening it via **Page 5 (`Import IFC Model`)**:
- **Zero `.cmd` / Zero Server Needed:** Runs 100% locally in Chrome, Edge, or Firefox with zero cloud file uploads.
- **Higher Calculation Accuracy:** Unlike generic mesh files (`.obj`/`.dxf`), `.ifc` preserves true BIM element classes for element-specific rebar imputation (`IfcColumn = 200`, `IfcBeam = 160`, `IfcSlab/Stair = 90`, `IfcWall = 80 kg/m³`) and automatically excludes non-MRp2 elements (`IfcFurnishingElement`, `IfcFlowTerminal`, `IfcSpace`).
- **Optional `.cmd` Only for Raw `.rvt` / `.skp`:** You only need Windows `.cmd` scripts (`Start Carbon App (RVT, SKP).cmd`) if importing raw `.rvt` or `.skp` directly without exporting `.ifc` first.

### Who Needs What (3-Tier User Delivery Matrix)
| User | What they have | What to give them |
| :--- | :--- | :--- |
| **Most people (teacher, classmates, clients)** | A browser (Chrome, Edge, or Firefox) | **A web link / `index.html`.** Nothing to install — runs 100% locally in browser with zero model uploads (`cdn.jsdelivr.net` for 3D/file libraries). Opens `.ifc`, `.dwg`, `.dxf`, `.3dm`, `.obj`, `.glb/.gltf`, `.stl` directly. |
| **Revit or SketchUp users importing `.rvt` / `.skp` directly** | Windows + Revit 2024 or SketchUp 2024 | **`carbon-app.zip` Desktop Kit:** Unzip → run `Install Revit add-in.cmd` once (choose *Always Load* in Revit) → double-click `Start Carbon App (RVT, SKP).cmd` (1–3 min local conversion; click *OK* if `ACTION NEEDED` prompt appears). Or export `.ifc` and use *Import IFC Model*. |
| **Designers in Rhino / Grasshopper (or Archicad `.pln`)** | Rhino 8 (or Archicad) | **Grasshopper components** (already built, later distributed as a Rhino package). Archicad `.pln` users export `.ifc` via *General Export Translator* with *IFC Base Quantities* & *Building Material Properties/Classifications* checked. |

### Cross-Format Verification Benchmarks (`carbon-app.zip` Samples)
- `samples\test_model.obj` / `.3dm` / `.skp` → **`19,090.4 kg CO₂e`** (exact cross-format consistency)
- `samples\test_model.dxf` → **`19,576.1 kg CO₂e`**
- **Material Classification & Scope Note:** Elements are classified automatically by bilingual material/layer names (`Concrete / 混凝土`, `Steel / 鋼`, `Glass / 玻璃`, `Brick / 磚`, `Timber / 木`). Emission factors are generic design-stage defaults (not product-specific EPDs) for LEED v5 MRp2 (A1–A3).

### Option A: Live Web Application (Zero Installation)
Open the deployed GitHub Pages portal directly in any browser:  
👉 **https://marc60809-creator.github.io/CarboRevit**

### Option B: Run Locally
```bash
git clone https://github.com/marc60809-creator/CarboRevit.git
cd CarboRevit
# Open index.html in any modern browser, or start a local HTTP server:
python -m http.server 8080
```

### Option C: Run the Python CLI / pyRevit Verification Script
```bash
# Verify with the valid 8-story RC office schedule:
python revit_plugin/carborevit_leed_v5_cli.py data/sample_revit_schedule_8story_rc.csv

# Verify with the 12-story commercial tower schedule:
python revit_plugin/carborevit_leed_v5_cli.py data/sample_revit_schedule_12story_tower.csv

# Test input validation error handling with the corrupted schedule:
python revit_plugin/carborevit_leed_v5_cli.py data/sample_invalid_schedule_for_testing.csv
```

---

## 11. How to Use the Application
1. **Page 1 (`🎛️ Interactive Carbon Simulator`):**
   - Click **🏢 Load 8-Story RC Sample** or **🏙️ Load 12-Story Tower CSV**, or click **📤 Upload Revit CSV** to upload any custom CSV schedule from the `data/` folder.
   - Click **⚠️ Test Invalid CSV (Error State)** to verify how the application catches missing schema columns and negative quantities without crashing.
   - Drag the **6 Early-Stage What-If Decarbonization Sliders** (or click the **Baseline / Tier 1 / Tier 2 / Max Decarbonization** preset buttons) to see real-time updates to the LEED v5 points, 3D Carbon Heatmap, and category table.
   - Click **⬇️ Export LEED v5 Report (.CSV)** to download the compliance report.
2. **Page 2 (`📄 English Research Proposal PDF`):** View or download the full Master's Research Proposal (`.PDF` and `.DOCX`).
3. **Page 3 (`📽️ Simple 15-Slide Presentation`):** Present the project in-class using keyboard arrow keys (`←` / `→`) with bilingual speaker notes.
4. **Page 4 (`🛠️ Stage 2 & Final Tech Design Review`):** Inspect the live Mermaid Workflow, Architecture/Data-Flow, and Sequence diagrams, MVP scope, Technical Risks, and AI Development Record.
5. **Page 5 (`🧊 3D Carbon Viewer (Chin-Yi)`):** Launch Chin-Yi Yang's embedded client-side 3D Embodied Carbon Viewer (`qui/carbon-app/index.html`) directly in the browser, download sample models (`.obj`, `.3dm`, `.dxf`, `.skp`), or open fullscreen to inspect element-level `kg CO₂e` color-coding and missing-data diagnostics.

---

## 12. AI / Agent Development Record

### AI Tools Used
- **Google Antigravity Coding Agent** & LLM-assisted coding workflows.

### Task Division (Delegated vs. Student-Directed)
- **Tasks Delegated to AI:** Generating responsive Tailwind CSS dashboard layouts, scaffolding client-side CSV `FileReader` parsing and `Blob` export functions, and formatting Mermaid.js system diagrams.
- **Student-Directed Tasks:** Defining the LEED v5 BD+C (MRp2, MRc2 10%–40% tiers, and EAp1/EAc1) domain logic, compiling Taiwan ABRI and CLF baseline carbon factors (`leed_v5_carbon_factors.csv`), formulating the LOD 200 parametric rebar imputation ratios (`85–150 kg/m³`), and validating calculations against our 8-story RC office building benchmark.

### Significant AI Error Discovered, Verified, and Corrected
1. **What the AI Initially Proposed:** In an early prototype of the BIM volume-to-carbon calculation engine, the AI calculated structural concrete carbon using only `Volume × Concrete_GWP` and directly multiplied raw Revit internal volume units without converting cubic feet (`ft³`) to cubic meters (`m³`).
2. **How the Problem Was Discovered:** When testing the 8-story RC office building case study (`4,800 m²` GFA), the initial formula produced unrealistic carbon totals that differed drastically from our manual Excel takeoff benchmark (`1,248.4 tCO₂e`).
3. **How the Student Verified the Issue:** We inspected the Revit API `HOST_VOLUME_COMPUTED` documentation (confirming Revit stores internal volumes in `ft³` where `1 ft³ = 0.0283168 m³`) and calculated the missing reinforcement contribution, verifying that unmodeled rebar at LOD 200 represents ~35% of structural RC embodied carbon.
4. **How the Issue Was Corrected:** We explicitly added unit conversion constants (`FT3_TO_M3 = 0.0283168466`) in `revit_plugin/carborevit_leed_v5_cli.py` and added the parametric LOD 200 rebar imputation term (`qty * rebarRatio * Rebar_GWP`) to both the Python script and the JavaScript simulation engine in `index.html`.

---

## 13. Known Limitations & LEED v5 MRp2 / MRc2 Technical Review (Khaing Thinzar & USGBC 2026)
**Authoritative References:**
- *USGBC, LEED v5 BD+C Rating System, February 2026 edition*, printed pp. 127–128 (MRp2) and pp. 132–136 (MRc2: up to 6 points for New Construction and 8 points for Core & Shell).
- *USGBC, LEED v5 BD+C Reference Guide, July 2026 edition* (`LEED_v5_MR_Documentation_Guide_Jul2026.pdf`, embedded on Page 2):
  - **MRp2 (p. 378):** Requires data source hierarchy justification (manufacturer EPDs → regional/software defaults), project drawings/specs, **3 primary contributors** & reduction strategy evaluation, A1–A3 WBLCA output or **Bill of Materials (BOM) worksheet**, and Core & Shell IPp4 Tenant Guidelines.
  - **MRc2 (p. 397):** Requires confirming **as-constructed quantities** (or as-designed quantities within **≤ 10%** change) across **Option 1 WBLCA** (Baseline & Proposed reports + raw **CSV** output + LCA assumptions/scope/process), **Option 2 EPD Analysis** (Path 1 Project-Average or Path 2 Materials-Type Type III EPDs), or **Option 3 Construction Activity Carbon Tracking** (monthly tracking logs, photos, and inbound/outbound shipment logs).
  - *Other MR credits in guide:* MRp1 Zero Waste (p. 372), MRc1 Building & Materials Reuse (p. 387), MRc3 Low-Emitting Materials (p. 413), MRc4 Building Product Selection & Procurement (p. 423), MRc5 C&D Waste Diversion (p. 433).

1. **Preliminary Inventory Coverage vs. Total Building Carbon:** In our IFC prototype audit, **7 of 15 elements (46.7% by element count)** were quantified (`30,694 kg CO₂e` = `19,963 kg` concrete [65%] + `10,731 kg` estimated rebar [35%]; element-level check verified a `150 mm` RC wall of `5.664 m³` = `1,807.95 kg` concrete + `901.71 kg` rebar = **`2,709.66 kg CO₂e`**). Partial inventories must be explicitly labeled **preliminary quantified carbon**, not total building carbon, and sensitivity runs (e.g., `-20%` concrete EF & `-30%` steel EF → `23,482.1 kg CO₂e`, saving `7,211.9 kg` / `-23.5%`) are design sensitivity analyses rather than full MRc2 proof.
2. **All 9 Required MRp2 Material Categories:** LEED v5 MRp2 requires A1–A3 GWP for structure, enclosure, hardscape, and ancillary structures across 9 material categories (*Asphalt, Concrete, Masonry, Structural steel, Insulation, Aluminum extrusions, Structural wood & composites, Cladding, Glass*). Future UI updates must display all 9 categories—distinguishing **confirmed absence** from **missing data**—and separate unquantified window glass and aluminum frame quantities.
3. **Technical Guardrails for Emission Factors, Rebar & Material Mapping:**
   - **Emission Factors:** Document source, region, year, declared unit, material grade, and strict A1–A3 boundary (do not mix A4 transport into A1–A3); prioritize Taiwan data or verified EPDs and make factors editable.
   - **Reinforcement Ratios:** Default ratios (`columns 200`, `beams 160`, `slabs/stairs 90`, `walls 80 kg/m³` in the IFC viewer; `85–150 kg/m³` in the 8-story simulator) are engineering assumptions, not LEED rules—support manual overrides and disable estimates when actual rebar is modeled.
   - **Material Mapping Hierarchy:** Prioritize assigned engineering materials & constituent layers → type names → manual confirmation → flagged defaults (`IfcWall` class alone cannot establish reinforced concrete).

---

## 14. Future Development (Prioritized Roadmap)
**Recommended 5-Step Workflow:** `BIM import → Material database & mapping → Quantity & GWP calculation → Carbon hotspots & design scenarios → LEED checklist & report export`

- **High Priority (Immediate Next Sprint):**
  - Editable A1–A3 emission factors with source/region/year/EPD references plus manual material mapping and quantity entry.
  - Display all **9 LEED v5 MRp2 material categories** with project boundary and missing-data vs. confirmed-absence checklist.
  - Automated **top 3 carbon hotspots** identification with project-specific reduction strategies and exportable assessment reports detailing assumptions and exclusions.
- **Medium Priority:**
  - Carbon intensity per `m²`, broken down by storey and element type.
  - Packaged Rhino 8 Package distribution alongside the Web Link and `carbon-app.zip` Desktop Kit.
- **Future Priority:**
  - Full baseline vs. proposed design comparison and official **LEED v5 MRc2 pathway-specific credit evaluation** (up to 6 pts NC / 8 pts Core & Shell), plus cloud EC3 EPD API integration and whole-life carbon (Stages B–C).
