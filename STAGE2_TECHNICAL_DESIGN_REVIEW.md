# Stage 2 — Technical Design Review: CarboRevit

**Project Title:** CarboRevit: Automated LEED v5 Embodied Carbon & Green Energy Simulator  
**Live Prototype / MVP URL:** https://marc60809-creator.github.io/CarboRevit  
**Team Members:** Chu-Shian Tsau (M11513039), Khaing Thinzar (D11513802), Chin-Yi Yang (R14544029)

---

## 1. The Finalized Task

> Given **an early-stage (LOD 200) Autodesk Revit BIM model or exported Revit category quantity schedule (CSV) together with user-selected decarbonization parameters (SCM concrete %, EAF recycled rebar %, CLT mass timber swap %, and rooftop solar PV coverage %)**, the system **validates the schema and units, imputes missing LOD 200 structural reinforcement weight (`kg/m³`), calculates upfront embodied carbon (LEED v5 MRp2/MRc2 A1–A3) and operational solar PV carbon offset (EAp1/EAc1) against a decoupled CLF/ABRI baseline database**, and produces **a live LEED v5 credit scorecard (0–4 points), a 3D category carbon hotspot heatmap (Red/Amber/Emerald), and an exportable compliance report CSV**.

---

## 2. The Proposed Workflow (Diagram A)

The workflow diagram below illustrates the end-to-end activities, user inputs, schema/quantity validation decisions, alternative error paths, and outputs:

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

---

## 3. System Architecture & 4. Data Flow (Diagram B)

The system architecture and data-flow diagram below specifies all components and the exact payload transferred across every arrow:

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

---

## 5. One Important Runtime Sequence (Diagram C)

The sequence diagram below traces the runtime execution when a user uploads or selects a Revit schedule CSV, including the alternative error condition path when invalid data is encountered:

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

## 6. Interface & Interaction Design

Our interface is implemented as a responsive dark-mode engineering dashboard (`index.html`) designed around clarity, visual hierarchy, immediate user feedback, and explicit error states:

1. **Top Navigation & Preset Bar:** Lets users switch between the Interactive Carbon Simulator (Page 1), English Research Proposal PDF (Page 2), 15-Slide Presentation Deck (Page 3), and Stage 2 Technical Design Review Diagrams (Page 4), or apply 1-click LEED v5 credit presets (`Baseline 0 pt`, `Tier 1 1 pt`, `Tier 2 2 pts`, `Max Decarbonization 4 pts`).
2. **BIM Schedule CSV Import & Validation Alert Banner:**
   - **Success State (Emerald Banner):** Confirms the number of validated Revit category records loaded and updates GFA and roof area automatically.
   - **Error State (Red Banner):** Triggered when uploading a malformed CSV or clicking `⚠️ Test Invalid CSV (Error State)`. Lists exact row numbers and missing column names while preserving the current working dataset.
3. **KPI Scorecard & LEED v5 Tier Gauge:** Displays Upfront Embodied Carbon (`tCO₂e`), `% Reduction`, earned LEED v5 MRc2 Points (`0–4`), and Solar PV offset (`kWh/yr`), paired with a progress bar marked at the 10%, 20%, 30%, and 40% thresholds.
4. **2-Column Interactive Workspace:**
   - **Left Column:** 6 What-If Decarbonization Sliders with live unit/percentage readouts.
   - **Right Column:** Interactive 3D Isometric Carbon Heatmap (`Red` Hotspot / `Amber` Medium / `Emerald` Low-Carbon) and a `FilteredElementCollector` Category Breakdown Table.

---

## 7. Selected Technology Stack

| Layer | Technology | Justification |
| :--- | :--- | :--- |
| **Interactive Web UI & Visualizations** | HTML5, Tailwind CSS, Vanilla ES6 JS, Dynamic SVG, Mermaid.js | Zero-install browser execution on GitHub Pages with instant `<10ms` slider recalculation and 3D SVG color updates. |
| **BIM / CLI Script** | Python 3 / pyRevit (`revit_plugin/carborevit_leed_v5_cli.py`) | Supports both inside-Revit execution and standalone CLI CSV verification without requiring a Revit license on the grading machine. |
| **Decoupled Data Storage** | CSV (`data/leed_v5_carbon_factors.csv` & `data/sample_revit_schedule_*.csv`) | Enforces Content-Presentation Decoupling so regional GWP factors (CLF / Taiwan ABRI) can be updated without modifying application code. |

### Multi-Platform Delivery Matrix ("Who Needs What" — `carbon-app.zip` Embodied Carbon Viewer)

> **⭐ Recommended Calculation Format: `.ifc` (OpenBIM)** — Runs 100% locally in the browser with **zero `.cmd` setup**, preserves BIM element classes (`IfcColumn 200`, `IfcBeam 160`, `IfcSlab 90`, `IfcWall 80 kg/m³` rebar ratios), automatically excludes non-MRp2 elements (furniture/MEP/spaces), and works universally across Revit, SketchUp, Archicad, and Rhino. Only raw `.rvt` / `.skp` direct import requires the Windows `.cmd` Desktop Kit.

| User | What they have | What to give them |
| :--- | :--- | :--- |
| **Most people (teacher, classmates, clients)** | A browser (Chrome / Edge / Firefox) | **A web link / `index.html`.** Nothing to install — runs 100% locally (no file uploads). Direct support for `.ifc`, `.dwg`, `.dxf`, `.3dm`, `.obj`, `.glb/.gltf`, `.stl`. |
| **Revit or SketchUp users importing `.rvt` / `.skp` directly** | Windows + Revit 2024 or SketchUp 2024 | **`carbon-app.zip` Desktop Kit:** Unzip → run `Install Revit add-in.cmd` once (*Always Load*) → double-click `Start Carbon App (RVT, SKP).cmd` (1–3 min local conversion; *ACTION NEEDED* prompts handled cleanly). Or export `.ifc`. |
| **Designers in Rhino / Grasshopper (or Archicad `.pln`)** | Rhino 8 (or Archicad IFC Export) | **Grasshopper components** (already built, later as a Rhino package); Archicad `.pln` exports `.ifc` with *IFC Base Quantities* & *Building Material Properties/Classifications* enabled. |

- **Verified Cross-Format Samples:** `samples\test_model.obj` / `.3dm` / `.skp` → **`19,090.4 kg CO₂e`**; `samples\test_model.dxf` → **`19,576.1 kg CO₂e`**.
- **Bilingual Classification & Estimate Scope:** Classifies elements by bilingual material/layer naming (`Concrete / 混凝土`, `Steel / 鋼`, `Glass / 玻璃`, `Brick / 磚`, `Timber / 木`) using generic design-stage emission factors (LEED v5 MRp2, A1–A3, non-EPD estimates).

---

## 8. Working Proof-of-Concept (PoC)

Both the web application and the Python CLI verification script are fully functional:
- **Web PoC (`index.html`):** Supports uploading custom Revit CSV schedules, switching between the 8-Story RC Office (`4,800 m²`) and 12-Story Commercial Tower (`10,200 m²`) datasets, testing invalid CSV input handling, adjusting 6 live decarbonization sliders, viewing the 3D Carbon Heatmap, and exporting `CarboRevit_LEEDv5_Compliance_Report.csv`.
- **Python CLI PoC (`revit_plugin/carborevit_leed_v5_cli.py`):** Validates CSV input schemas from the command line and outputs LEED v5 baseline vs. proposed carbon totals and credit points.

---

## 9. Proposed Minimum Viable Product (MVP) vs. Extended Goals

### Required MVP Features (Completed)
- Upload and validate a Revit schedule CSV file (`BuiltInCategory,Unit,Quantity,MaterialGWP,RebarRatio_kg_m3`) with clear error feedback for invalid or missing data.
- Automatically impute LOD 200 reinforcing steel carbon (`kg/m³`) for structural concrete elements.
- Provide interactive What-If sliders for low-carbon concrete (SCM %), recycled EAF rebar %, mass timber (CLT) replacement %, rebar density, facade carbon reduction, and rooftop solar PV coverage.
- Display real-time LEED v5 MRc2 points (`0–4 pts`), EAp1/EAc1 solar PV offset, a 3D Carbon Heatmap (`Red/Amber/Emerald`), and export the processed compliance report to CSV.

### Extended Goals (Future Work)
- Live OAuth API integration with the cloud BuildingTransparency EC3 database.
- Compiled C# .NET WPF DockablePane installer (`.dll` / `.addin`) for Autodesk Revit 2025/2026.
- Whole-life carbon assessment covering Stages B1–B5 (maintenance/replacement) and Stages C1–C4 (deconstruction/end-of-life).

---

## 10. Major Technical Risks, Limitations & LEED v5 MRp2 Technical Review

*(Incorporating Khaing Thinzar's Technical Review, 2 Dec 2026 — References: USGBC LEED v5 BD+C Rating System, Feb 2026, pp. 127–128 & 132–136; and USGBC LEED v5 BD+C Reference Guide, July 2026, MRp2 p. 378 & MRc2 p. 397 — embedded on Page 2 as `LEED_v5_MR_Documentation_Guide_Jul2026.pdf`)*

- **Official USGBC Submittal Alignment (July 2026 Reference Guide):**
  - **MRp2 (p. 378):** Data hierarchy justification (EPDs → regional/software defaults), 3 primary contributors & strategy evaluation, Bill of Materials (A1–A3) or WBLCA software output (aligned with CarboRevit's Page 1 Top-3 Hotspots, 9-category checklist & CSV export), plus Core & Shell IPp4 Tenant Guidelines.
  - **MRc2 (p. 397):** Confirm as-constructed quantities (or ≤ 10% variance from as-designed) across **Option 1 WBLCA** (Baseline/Proposed raw CSV + assumptions/scope/process), **Option 2 EPD Analysis** (Path 1 Project-Average / Path 2 Type III EPDs), or **Option 3 Construction Activity Carbon Tracking** (monthly & shipment logs).

1. **LOD 200 Missing 3D Reinforcement & Override Control:** Schematic BIM models lack modeled 3D rebar (~35% of structural carbon; verified on a `150 mm` RC wall of `5.664 m³`: `1,807.95 kg` concrete + `901.71 kg` rebar = **`2,709.66 kg CO₂e`**). *Mitigation:* Impute empirical rebar density (`80–200 kg/m³`) as explicit engineering assumptions (not LEED rules), allow manual overrides, and disable automatic rebar estimates when actual reinforcement is modeled.
2. **Partial Inventory Coverage & 9-Category MRp2 Gap:** In our IFC prototype audit, **7 of 15 elements (46.7%)** yielded **`30,694 kg CO₂e`** (`65%` concrete, `35%` rebar), with `-23.5%` sensitivity savings (`23,482.1 kg CO₂e`) under `-20%` concrete / `-30%` steel EF cuts. *Mitigation:* Label partial outputs strictly as **preliminary quantified carbon** (not total building carbon), display all **9 required MRp2 categories** (*Asphalt, Concrete, Masonry, Structural steel, Insulation, Aluminum extrusions, Structural wood & composites, Cladding, Glass*) distinguishing confirmed absence from missing data, and separate window glass & frame quantities.
3. **Material Mapping Hierarchy & Strict A1–A3 Boundary:** Enforce a deterministic material mapping order (assigned engineering materials/layers → type names → manual confirmation → flagged defaults; `IfcWall` class alone does not imply RC), document factor source/region/year/grade, and avoid mixing A4 transport into A1–A3.
4. **Prioritized Development Roadmap:**
   - **High Priority:** Editable A1–A3 factors with source/EPD metadata, all 9 MRp2 categories + missing-data checklist, top-3 carbon hotspots with project-specific reduction strategies, and exportable reports with assumptions/exclusions.
   - **Medium Priority:** Carbon intensity per `m²` by storey and element type.
   - **Future Priority:** Full baseline vs. proposed MRc2 pathway-specific evaluation (up to 6 points NC / 8 points Core & Shell).
