// 法規與綠建築 panel: Taiwan energy-code check, EEWH and LEED v5 assessment, Excel export.
import { codeCheck, DEFAULT_CODE, CITIES, ZONE_ZH, EZONES, CATEGORIES, DIR_ZH } from './codecheck.js';
import { EEWH, EEWH_ENERGY, EEWH_LEVELS, LEED, LEED_LEVELS, defaultEewh, defaultLeed, scoreEewh, scoreLeed, eac2FromSim, eac3FromBaseline } from './greenrating.js';
import { buildWorkbook } from './xlsxExport.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const bi = (zh, en, long = false) => `<span class="i18n${long ? ' long' : ''}"><span class="zh">${zh}</span><span class="en">${en}</span></span>`;
const ot = (zh, en) => { const l = document.documentElement.dataset.lang; return l === 'zh' ? zh : l === 'en' ? en : `${zh} ${en}`; };
const badge = (pass) => (pass == null ? `<span class="badge">${bi('不適用', 'N/A')}</span>` : pass ? `<span class="badge ok">${bi('合格', 'Pass')}</span>` : `<span class="badge err">${bi('不合格', 'Fail')}</span>`);
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ? deep(d, v) : d; } catch { return d; } };
const deep = (a, b) => { for (const k of Object.keys(b)) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deep(a[k], b[k]); else a[k] = b[k]; } return a; };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export function initCompliance(ctx) {
  // ctx: { state, hint, saveToWorkspaceBinary(name, base64), openMaterials() }
  const st = ctx.state;
  st.code = load('bes.code', structuredClone(DEFAULT_CODE));
  st.green = load('bes.green', { eewh: defaultEewh(), leed: defaultLeed() });
  const panel = $('#pCompliance');
  let tab = 'code', last = null;

  panel.querySelectorAll('#cmpTabs button').forEach((b) => (b.onclick = () => { tab = b.dataset.t; panel.querySelectorAll('#cmpTabs button').forEach((x) => x.classList.toggle('on', x === b)); render(); }));

  function compute() {
    if (!st.model) return null;
    const code = codeCheck(st.model, st.lib, st.settings, st.code);
    const idx = CATEGORIES[st.code.category].index;
    const EEV = idx === 'ENVLOAD' ? code.env.EEV : idx === 'Req' ? code.req.EEV : idx === 'AWSG' ? code.awsg.EEV : null;
    const eewh = scoreEewh(st.green.eewh, { EEV, Uaw: code.Uaw, Uaf: code.Uaf });
    const auto = { eac2: eac2FromSim(st.results), eac3: st.results?.mode === 'annual' ? eac3FromBaseline(st.results, st.baseline) : null };
    const leed = scoreLeed(st.green.leed, auto);
    last = { code, eewh, leed, auto, EEV };
    return last;
  }

  function render() {
    const box = $('#cmpBody');
    if (!st.model) { box.innerHTML = `<p class="muted">${bi('請先產生熱區。', 'Generate thermal zones first.')}</p>`; return; }
    const r = compute();
    box.innerHTML = tab === 'code' ? renderCode(r) : tab === 'eewh' ? renderEewh(r) : renderLeed(r);
    bind(box);
  }

  // ---------------------------------------------------------------- code
  function renderCode({ code }) {
    const c = st.code;
    const cityOpts = `<option value="auto" ${c.city === 'auto' ? 'selected' : ''}>${ot(`自動（${CITIES[code.cityAuto.city].zh}）`, `Auto (${CITIES[code.cityAuto.city].en})`)}</option>` +
      Object.entries(CITIES).map(([k, x]) => `<option value="${k}" ${c.city === k ? 'selected' : ''}>${ot(`${x.zh}（${ZONE_ZH[x.zone]}）`, `${x.en} (${x.zone})`)}</option>`).join('');
    const catOpts = Object.entries(CATEGORIES).map(([k, x]) => `<option value="${k}" ${c.category === k ? 'selected' : ''}>${ot(x.zh, x.en)}</option>`).join('');
    const ezOpts = Object.entries(EZONES).map(([k, x]) => `<option value="${k}" ${c.ezone === k ? 'selected' : ''}>${ot(x.zh, x.en)}</option>`).join('');
    const groups = { basic: bi('基本 §6', 'Basic §6'), item: bi('分項 §8', 'Itemized §8'), total: bi('總量 §9', 'Total §9'), altitude: bi('高海拔 §7', '≥800 m §7') };
    const rows = code.checks.map((k) => `<tr><td>${groups[k.group]}</td><td><b>${k.key.replace('Uaw35', 'Uaw')}</b> ${bi(k.zh, k.en)}${k.note ? `<div class="muted small">${esc(k.note)}</div>` : ''}</td>
      <td class="n">${fmt(k.value, k.key === 'WR' || k.key === 'SF' || k.key === 'Req' ? 3 : 2)}</td><td class="n">${k.limit == null ? '–' : `${k.op === '<' ? '<' : '≤'} ${fmt(k.limit, k.key === 'Req' ? 3 : 2)}`}</td>
      <td class="n">${k.evmin == null ? '–' : fmt(k.evmin, k.key === 'Req' ? 3 : 2)}</td><td>${badge(k.pass)}</td></tr>`).join('');
    const v = code.verdict;
    const tiles = 'item' in v ? `
      <div class="tile"><div class="k">${bi('分項規範', 'Itemized path')}</div><div class="v">${badge(v.item)}</div></div>
      <div class="tile"><div class="k">${bi('總量規範', 'Total path')} ${CATEGORIES[c.category].index || ''}</div><div class="v">${badge(v.total)}</div></div>`
      : `<div class="tile"><div class="k">${bi('海拔 800 m 以上規範', 'High-altitude rules')}</div><div class="v">${badge(v.altitude)}</div></div>`;
    const dirRows = code.byDir.map((b) => `<tr><td>${b.dir} ${DIR_ZH[b.dir]}</td><td class="n">${fmt(b.wall)}</td><td class="n">${fmt(b.win)}</td><td class="n">${b.wall + b.win ? fmt((b.win / (b.wall + b.win)) * 100) + '%' : '–'}</td>
      <td class="n">${fmt(b.AFp)}</td><td class="n">${fmt(b.IH, 1)}</td><td class="n">${fmt(b.Mk, 4)}</td><td class="n">${fmt(b.MkIH, 2)}</td></tr>`).join('');
    const e = code.env;
    const envBlock = CATEGORIES[c.category].index === 'ENVLOAD' ? `
      <div class="sub">${bi('ENVLOAD 計算', 'ENVLOAD calculation')} — ${bi(EZONES[c.ezone].zh, EZONES[c.ezone].en)}</div>
      <div class="formula">ENVLOAD = a1 + [a2 × Lm × DH + a3 × Σ(Mk × IHk)] × Vac<br>
        = ${e.a1} + [${e.a2} × ${fmt(e.Lm, 3)} × ${code.DH} + ${e.a3} × ${fmt(e.sumMIH, 2)}] × ${code.Vac}
        = <b>${fmt(e.ENVLOAD, 1)}</b> kWh/m²·yr &nbsp; (${bi('基準', 'limit')} ${e.ENVLOADs}, EVmin ${fmt(e.EVmin, 0)}, EEV ${fmt(e.EEV, 3)})</div>
      <div class="muted small">Lm = Σ(U·A) / AFmp = ${fmt(e.sumUA)} / ${fmt(code.areas.AFmp)} W/m²K · Mk = [Σ(η·A·K) + 0.03·Σ(U·A)不透光] / AFmp</div>` : '';
    return `
      <div class="grid3">
        <label>${bi('代表城市', 'Climate city')}<select data-c="city">${cityOpts}</select></label>
        <label>${bi('基地海拔 (m)', 'Site altitude (m)')}<input type="number" step="1" data-c="altitude" value="${c.altitude ?? ''}" placeholder="${fmt(st.settings.location.elev ?? 0)}"></label>
        <label>${bi('建築類別', 'Building category')}<select data-c="category">${catOpts}</select></label>
        ${c.category === 'ac' ? `<label class="span2">${bi('耗能特性分區', 'Energy zone (表5.a)')}<select data-c="ezone">${ezOpts}</select></label>` : ''}
        ${c.category === 'residential' ? `<label class="span2"><span><input type="checkbox" data-c="rowhouse" ${c.rowhouse ? 'checked' : ''}> ${bi('透天或連棟住宅', 'Detached / row house')}</span></label>` : ''}
        <label>Vac<input type="number" step="0.01" min="0.5" max="1" data-c="Vac" value="${c.Vac}"></label>
      </div>
      <div class="grid4"><label>Ki ${bi('北', 'N')}<input type="number" step="0.05" min="0" max="1" data-ki="N" value="${c.Ki.N}"></label><label>Ki ${bi('東', 'E')}<input type="number" step="0.05" min="0" max="1" data-ki="E" value="${c.Ki.E}"></label>
        <label>Ki ${bi('南', 'S')}<input type="number" step="0.05" min="0" max="1" data-ki="S" value="${c.Ki.S}"></label><label>Ki ${bi('西', 'W')}<input type="number" step="0.05" min="0" max="1" data-ki="W" value="${c.Ki.W}"></label></div>
      <p class="muted small">${bi(`${ZONE_ZH[code.zone]} · ${CITIES[code.city].zh} · 海拔 ${fmt(code.alt)} m → DH ${code.DH}（1000 Kh/yr）`, `${code.zone} zone · ${CITIES[code.city].en} · altitude ${fmt(code.alt)} m → DH ${code.DH} (1000 Kh/yr)`)}</p>
      <div class="tiles">
        <div class="tile"><div class="k">${bi('基本門檻', 'Basic thresholds')}</div><div class="v">${badge(code.basicPass)}</div></div>${tiles}
        <div class="tile"><div class="k">${bi('立面開窗率 WR', 'Window-to-wall WR')}</div><div class="v">${fmt(code.WR * 100, 1)}<span class="u">%</span></div></div>
      </div>
      <table class="mat"><thead><tr><th>${bi('規範', 'Path')}</th><th>${bi('指標', 'Index')}</th><th class="n">${bi('計算值', 'Value')}</th><th class="n">${bi('基準', 'Limit')}</th><th class="n">EVmin</th><th>${bi('判定', 'Result')}</th></tr></thead><tbody>${rows}</tbody></table>
      ${envBlock}
      <div class="sub">${bi('各方位外殼與外周區', 'Envelope and perimeter zone by orientation')}</div>
      <div class="scrollx"><table class="mat"><thead><tr><th>${bi('方位', 'Dir')}</th><th class="n">${bi('牆', 'Wall')} m²</th><th class="n">${bi('窗', 'Win')} m²</th><th class="n">WR</th><th class="n">AFp m²</th><th class="n">IHk</th><th class="n">Mk</th><th class="n">Mk·IHk</th></tr></thead><tbody>${dirRows}</tbody></table></div>
      <p class="muted small">${bi('依《建築物節約能源設計技術規範》第 6–9 節與表 1–9 計算。附錄（U 值、η、Ki、Vac 計算法）未含於來源 PDF：採規範允許之簡化 Ki = 1.0、Vac = 1.0（可於上方修改），η 以玻璃 SHGC 代入，U 值依「材料與構造」分層構造計算；外周區取外牆 5 m 內、屋頂層全區計入，非空調區（梯間、廁所）未扣除；無屋頂天窗。正式送審請依規範附錄與計算書格式核算。',
        'Calculated per §6–9 and Tables 1–9 of the regulation. The appendices (U-value, η, Ki, Vac methods) are not in the source PDF: the permitted simplifications Ki = 1.0 and Vac = 1.0 are used (editable above), η = glazing SHGC, U from the layered constructions; the perimeter zone is the 5 m strip plus whole roof floors, non-AC spaces (stairs, toilets) are not deducted, no skylights. Verify against the appendices for a formal submission.', true)}</p>`;
  }

  // ---------------------------------------------------------------- EEWH
  function renderEewh({ eewh, EEV }) {
    const g = st.green.eewh;
    const rows = eewh.rows.map((x) => {
      if (x.composite) {
        const subs = Object.entries(x.sub).map(([k, v]) => `<tr class="subrow"><td></td><td>${k} ${bi(EEWH_ENERGY[k].zh, EEWH_ENERGY[k].en)}</td><td colspan="3"></td><td class="n">${fmt(v, 2)}</td><td class="n">${EEWH_ENERGY[k].cap}</td></tr>`).join('');
        return `<tr class="grp"><td>${x.no}</td><td><b>${bi(x.zh, x.en)}</b> <span class="badge warn">${bi('必要', 'Mandatory')}</span><div class="muted small">EEV = ${fmt(EEV, 3)} ${bi('（取自法規計算）', '(from the code check)')} ${x.energyPass ? '' : '— ' + bi('EEV、EAC、EL 須 ≤ 基準', 'EEV, EAC, EL must meet their bases')}</div></td>
          <td colspan="3"></td><td class="n"><b>${fmt(x.RS, 2)}</b></td><td class="n">32</td></tr>${subs}`;
      }
      if (x.exempt) return `<tr><td>${x.no}</td><td>${bi(x.zh, x.en)}</td><td colspan="3" class="muted small">${bi('免評估', 'Exempt')}</td><td class="n">0</td><td class="n">${x.cap}</td></tr>`;
      return `<tr><td>${x.no}</td><td>${bi(x.zh, x.en)}${x.mandatory ? ` <span class="badge warn">${bi('必要', 'Mandatory')}</span>` : ''}<div class="muted small">RS = ${x.k}×R + ${x.c}, R = ${x.higher ? '(D−B)/B' : '(B−D)/B'}</div></td>
        <td><input type="number" step="any" data-ed="${x.id}" value="${x.design}"></td><td><input type="number" step="any" data-eb="${x.id}" value="${x.baseVal}"></td>
        <td class="n">${fmt(x.R, 3)}</td><td class="n"><b>${fmt(x.RS, 2)}</b></td><td class="n">${x.cap}</td></tr>`;
    }).join('');
    const key = eewh.key;
    const ladder = EEWH_LEVELS.slice().reverse().map((l) => `<div class="step ${eewh.RS >= l[key] ? 'on' : ''}"><b>${l[key]}</b>${bi(l.zh, l.en)}</div>`).join('');
    return `
      <div class="tiles">
        <div class="tile"><div class="k">${bi('總分 RS', 'Total RS')}</div><div class="v">${fmt(eewh.RS, 2)}<span class="u">/ ${bi('滿分約 100', '≈100 max')}</span></div></div>
        <div class="tile"><div class="k">${bi('預估等級', 'Estimated level')}</div><div class="v">${eewh.level ? bi(eewh.level.zh, eewh.level.en) : `<span class="small">${eewh.rawLevel && !eewh.mandatoryPass ? bi('必要指標未合格', 'Mandatory indicator not met') : bi('未達合格級', 'Below certified')}</span>`}</div></div>
      </div>
      <div class="ladder">${ladder}</div>
      ${eewh.next ? `<p class="small">${bi(`距離${eewh.next.zh}還差 ${fmt(eewh.toNext, 2)} 分`, `${fmt(eewh.toNext, 2)} points to ${eewh.next.en}`)}</p>` : ''}
      <div class="row"><label class="small"><input type="checkbox" data-g="bdExempt" ${g.bdExempt ? 'checked' : ''}> ${bi('免評估生物多樣性（基地 < 1 ha 等）— 改用免評估門檻', 'Biodiversity exempt (e.g. site < 1 ha) — use the exempt thresholds')}</label></div>
      <table class="mat eewh"><thead><tr><th>#</th><th>${bi('指標', 'Indicator')}</th><th>${bi('設計值', 'Design')}</th><th>${bi('基準值', 'Base')}</th><th class="n">R</th><th class="n">RS</th><th class="n">${bi('上限', 'Cap')}</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="sub">${bi('日常節能輸入', 'Daily-energy inputs')}</div>
      <div class="grid4">
        <label>e ${bi('係數', 'factor')}<input type="number" step="0.5" data-g="e" value="${g.e}"></label>
        <label>EAC<input type="number" step="0.01" data-g="EAC" value="${g.EAC}"></label>
        <label>EL<input type="number" step="0.01" data-g="EL" value="${g.EL}"></label>
        <label>ΣEq·U<input type="number" step="0.5" data-g="Eq" value="${g.Eq}"></label>
      </div>
      <label class="small row"><input type="checkbox" data-g="countUawUaf" ${g.countUawUaf ? 'checked' : ''}> ${bi('計入外牆／玻璃隔熱得分 RS42、RS43（依手冊適用條件）', 'Count wall / glazing insulation scores RS42, RS43 (where the manual allows)')}</label>
      <label class="small row"><input type="checkbox" data-g="waterOk" ${g.waterOk ? 'checked' : ''}> ${bi('水資源：雨水貯集等規定合格', 'Water: rainwater storage requirements met')}</label>
      <label class="small row"><input type="checkbox" data-g="sewageOk" ${g.sewageOk ? 'checked' : ''}> ${bi('污水指標（配管）合格', 'Sewage piping check passed')}</label>
      <p class="muted small">${bi('公式與上限依 EEWH 分級評估表（綠建築解說與評估手冊格式，臺北市送審範例）；e 係數依建築類別（住宿類連棟 10、其他住宿類 15；其他類請依手冊），EEV 自動取自法規計算之 ENVLOAD/Req/AWSG 比值。生態、減廢、健康各指標需依現場與設計資料輸入；預設設計值 = 基準值（RS = 1.5）。等級門檻：合格 20、銅 37、銀 45、黃金 53、鑽石 64（免評估生物多樣性：18／34／41／48／58）。正式評估請以內政部建築研究所最新版手冊為準。',
        'Formulas and caps follow the EEWH grading table (manual format, Taipei submission sample). The e factor depends on the building type (row houses 10, other residential 15; others per the manual). EEV comes from the code check (ENVLOAD/Req/AWSG ratio). Ecology, waste and health indicators need site/design data; by default design = base (RS 1.5). Levels: Certified 20, Bronze 37, Silver 45, Gold 53, Diamond 64 (biodiversity exempt: 18/34/41/48/58). Use the latest ABRI manual for formal assessment.', true)}</p>`;
  }

  // ---------------------------------------------------------------- LEED
  function renderLeed({ leed, auto }) {
    const g = st.green.leed;
    const cats = leed.cats.map((c) => {
      const items = c.items.map((i) => {
        if (i.pre) return `<tr><td>${i.id}</td><td>${esc(i.name)}</td><td class="n">${bi('必要', 'Req.')}</td><td><input type="checkbox" data-pre="${i.id}" ${i.done ? 'checked' : ''}></td></tr>`;
        let extra = '';
        if (i.id === 'EAc2') extra = `<div class="muted small">${auto.eac2 ? bi(`模擬尖峰冷暖負荷強度 ${fmt(auto.eac2.pli, 1)} W/m² → Option 4 Path 1：${auto.eac2.pts} 分`, `Simulated peak heating+cooling ${fmt(auto.eac2.pli, 1)} W/m² → Option 4 Path 1: ${auto.eac2.pts} pts`) : bi('請先執行模擬', 'Run a simulation first')} · <label><input type="checkbox" data-auto="EAC2" ${g.auto.EAc2 ? 'checked' : ''}> ${bi('自動', 'auto')}</label> · ${bi('Option 1–3 加分', 'Options 1–3')} <input type="number" min="0" max="3" class="w40" data-eac2opts value="${g.eac2Opts}"></div>`;
        if (i.id === 'EAc3') extra = `<div class="muted small">${auto.eac3 ? bi(`相對基準方案節能 ${fmt(auto.eac3.red * 100, 1)}% → ${auto.eac3.pts} 分（以釘選基準代替 Appendix G 基準）`, `${fmt(auto.eac3.red * 100, 1)} % below the pinned baseline → ${auto.eac3.pts} pts (baseline used as an Appendix G stand-in)`) : bi('需全年模擬並於結果面板釘選基準', 'Needs an annual run and a pinned baseline (Results panel)')} · <label><input type="checkbox" data-auto="EAC3" ${g.auto.EAc3 ? 'checked' : ''}> ${bi('自動', 'auto')}</label></div>`;
        const opts = Array.from({ length: i.max + 1 }, (_, k) => `<option ${k === i.pts ? 'selected' : ''}>${k}</option>`).join('');
        return `<tr><td>${i.id}</td><td>${esc(i.name)}${extra}</td><td class="n">${i.max}</td><td><select data-pt="${i.id}" ${i.src === 'auto' ? 'disabled' : ''}>${opts}</select></td></tr>`;
      }).join('');
      return `<details class="leedcat" ${c.cat === 'EA' ? 'open' : ''}><summary><b>${c.cat}</b> ${bi(c.zh, c.en)} <span class="num">${c.pts} / ${c.max}</span><span class="cbar"><i style="width:${(c.pts / c.max) * 100}%"></i></span></summary>
        <table class="mat"><tbody>${items}</tbody></table></details>`;
    }).join('');
    const ladder = LEED_LEVELS.slice().reverse().map((l) => `<div class="step ${leed.total >= l.min ? 'on' : ''}"><b>${l.min}</b>${bi(l.zh, l.en)}</div>`).join('');
    const plat = leed.platinumReqs.map((p) => `<li>${p.ok ? '✓' : '✗'} ${esc(p.text)}</li>`).join('');
    return `
      <div class="tiles">
        <div class="tile"><div class="k">${bi('預估得分', 'Estimated points')}</div><div class="v">${leed.total}<span class="u">/ 110</span></div></div>
        <div class="tile"><div class="k">${bi('預估等級', 'Estimated level')}</div><div class="v">${leed.level ? bi(leed.level.zh, leed.level.en) : `<span class="small">${!leed.prereqOk ? bi('先決條件未完成', 'Prerequisites missing') : bi('未達認證', 'Not certified')}</span>`}</div></div>
      </div>
      <div class="ladder">${ladder}</div>
      ${leed.next ? `<p class="small">${bi(`距離${leed.next.zh}還差 ${leed.toNext} 分`, `${leed.toNext} points to ${leed.next.en}`)}</p>` : ''}
      <p class="small">${bi(`先決條件：${leed.prereqs.filter((p) => p.done).length} / ${leed.prereqs.length} 完成`, `Prerequisites: ${leed.prereqs.filter((p) => p.done).length} / ${leed.prereqs.length} met`)} <button class="btn small" data-allpre>${bi('全部勾選', 'Mark all met')}</button></p>
      ${cats}
      <div class="sub">${bi('白金級額外要求（Appendix I）', 'Platinum requirements (Appendix I)')}</div>
      <ul class="small plat">${plat}</ul>
      <label class="small row"><input type="checkbox" data-g2="platRenewable100" ${g.platRenewable100 ? 'checked' : ''}> ${bi('100% 基地用能來自再生能源', '100 % of site energy from renewables')}</label>
      <label class="small row"><input type="checkbox" data-g2="platEC20" ${g.platEC20 ? 'checked' : ''}> ${bi('隱含碳減量 20%', '20 % embodied-carbon reduction')}</label>
      <p class="muted small">${bi('得分項目與上限取自 USGBC《LEED v5 BD+C Rating System》（2025 年 11 月／2026 年 2 月版）New Construction 計分卡，總分 110；等級 Certified 40、Silver 50、Gold 60、Platinum 80（白金級另需 Appendix I 條件）。EAc2、EAc3 可由模擬自動估算，其餘依專案資料自評；結果為初步預估，非 USGBC 正式審查。',
        'Credits and maxima from the USGBC “LEED v5 BD+C Rating System” (Nov 2025 / Feb 2026) New Construction scorecard, 110 points; levels Certified 40, Silver 50, Gold 60, Platinum 80 (plus Appendix I for Platinum). EAc2 and EAc3 can be estimated from the simulation; other credits are self-assessed. This is a preliminary estimate, not a USGBC review.', true)}</p>`;
  }

  // ---------------------------------------------------------------- events
  function bind(box) {
    const persist = () => { save('bes.code', st.code); save('bes.green', st.green); render(); };
    box.querySelectorAll('input, select').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
    box.querySelectorAll('[data-c]').forEach((el) => (el.onchange = () => {
      const k = el.dataset.c;
      st.code[k] = el.type === 'checkbox' ? el.checked : k === 'altitude' ? (el.value === '' ? null : +el.value) : k === 'Vac' ? +el.value : el.value;
      persist();
    }));
    box.querySelectorAll('[data-ki]').forEach((el) => (el.onchange = () => { st.code.Ki[el.dataset.ki] = +el.value; persist(); }));
    const E = st.green.eewh;
    box.querySelectorAll('[data-ed]').forEach((el) => (el.onchange = () => { E.design[el.dataset.ed] = +el.value; persist(); }));
    box.querySelectorAll('[data-eb]').forEach((el) => (el.onchange = () => { E.base[el.dataset.eb] = +el.value; persist(); }));
    box.querySelectorAll('[data-g]').forEach((el) => (el.onchange = () => { E[el.dataset.g] = el.type === 'checkbox' ? el.checked : +el.value; persist(); }));
    const Lr = st.green.leed;
    box.querySelectorAll('[data-pre]').forEach((el) => (el.onchange = () => { Lr.prereq[el.dataset.pre] = el.checked; persist(); }));
    box.querySelectorAll('[data-pt]').forEach((el) => (el.onchange = () => { Lr.pts[el.dataset.pt] = +el.value; persist(); }));
    box.querySelectorAll('[data-auto]').forEach((el) => (el.onchange = () => { Lr.auto[el.dataset.auto === 'EAC2' ? 'EAc2' : 'EAc3'] = el.checked; persist(); }));
    box.querySelectorAll('[data-g2]').forEach((el) => (el.onchange = () => { Lr[el.dataset.g2] = el.checked; persist(); }));
    const eo = box.querySelector('[data-eac2opts]'); if (eo) eo.onchange = () => { Lr.eac2Opts = Math.max(0, Math.min(3, +eo.value)); persist(); };
    const ap = box.querySelector('[data-allpre]'); if (ap) ap.onclick = () => { for (const c of LEED) for (const [id, , max] of c.items) if (!max) Lr.prereq[id] = true; persist(); };
  }

  // ---------------------------------------------------------------- Excel export
  async function exportXlsx() {
    const r = last || compute();
    if (!r) return alert('Generate thermal zones first.');
    const wb = buildWorkbook({ ...r, lib: st.lib, settings: st.settings, results: st.results, projectName: st.ifc?.projectName, ifcName: st.ifcName });
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = `EnergyCode_EEWH_LEED_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.xlsx`;
    const b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    try { const path = await ctx.saveBinary(name, b64); ctx.hint(`Saved to ${path}`); }
    catch (e) { XLSX.writeFile(wb, name); ctx.hint(`Downloaded ${name}`); }
  }
  $('#btnXlsx').onclick = exportXlsx;
  panel.querySelector('h3').addEventListener('click', () => { if (panel.classList.contains('open')) render(); });
  return { render, isOpen: () => panel.classList.contains('open'), open(t) { if (t) { tab = t; panel.querySelectorAll('#cmpTabs button').forEach((x) => x.classList.toggle('on', x.dataset.t === t)); } panel.classList.add('open'); render(); panel.scrollIntoView({ behavior: 'smooth' }); }, exportXlsx };
}
