# CarbonEnergySuite

Two local, browser-based building-analysis apps and the Claude Code skill that drives the energy workflow. Everything runs on your own Windows computer: models are never uploaded.

| App | What it does | Folder |
|---|---|---|
| **Embodied Carbon Viewer** | LEED v5 BD+C MRp2 embodied carbon (A1–A3) from IFC, DWG, DXF, 3DM, OBJ, glTF, STL, RVT, SKP. Shows a 3D carbon heatmap, building information (GFA, storeys, rooms, AC area), project location and assumed data, and uses Taiwan MOENV emission factors. | `carbon-app\` (ready to run), `carbon-source\` (source) |
| **BIM Energy Studio** | IFC → EnergyPlus model: storey and room thermal zones, annual simulation, EUI, daylight, Taiwan energy code (ENVLOAD/Uaw), EEWH, LEED v5, LEBR embodied carbon, Excel reports. | `energy-studio\` |
| **building-energy-sim skill** | Claude Code skill (`SKILL.md`, reference docs, scripts, Revit 2025 RVT→IFC add-in) that operates BIM Energy Studio. | `skills\building-energy-sim\` |

## Quick Start
1. Extract the ZIP to any folder (e.g., `D:\CarbonEnergySuite`).
2. Double-click **`Setup.cmd`** (`Setup.cmd -InstallSkill` to also install the Claude Code skill).
3. Launch **`Start Carbon App.cmd`**, **`Start Carbon App (RVT, SKP).cmd`**, or **`Start Energy Studio.cmd`** (port 8765; run one at a time, or pass `-Port 8770`).

## Verification (2026-12-17)
- Carbon Viewer headless Edge test: **9/9 passed** (`8 w7.ifc = 1,613,393.3 kg CO₂e`, `3,210 elements`).
- Energy Studio (EnergyPlus 26.2): **0 severe errors** (`78 rooms`, `1,494 surfaces`), **EUI 105 kWh/m²**, cooling `623.5 MWh`, heating `1.57 MWh`, peak `722 kW`.
- LEBR 2025 embodied-carbon self-test: **18/18 checks passed**.
- Known issue: Energy Studio's *Existing carbon tool* panel (2026-12-16 copy) predates the door/window rule (`+1.9%` on CERB across 507 doors/windows); the Carbon Viewer itself is accurate.
