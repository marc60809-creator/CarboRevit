// Regression test of the LEBR engine against the manual's own worked example
// (附錄三 高雄 Z 社會住宅, printed p. 66–92 / PDF 78–104; transcription: reference/lebr/partB-rating-example.md §4–5).
// Non-structural totals are entered as the example's printed sums (the example's tables do not name B-LCC row ids).
// Sp, C and LCCR are left unrounded as in the example's own arithmetic (Sp 1.4610 → printed 1.46; LCCR 0.91475).
import { computeLebr } from './lebr.js';

export const EXAMPLE_INPUT = {
  S: 14, Sb: 3, AFu: 56259.80, AFb: 23120.49, BH: 4.2, I: 1.0, SaD: 0.298, Fu: 3.0, Rs: 1.0, L: 205, D0: 300,
  structure: 'RC', wasteCategory: 'residential',
  design: { Sp: 1.4610, F: 1.08, W: 1.0, CSER: 1.705, EBF: 0 },
  components: [{ cls: 'ow', area: 1, design: { F: 7204541, Fs: 1476954 }, baseline: { F: 8342492, Fs: 1444166 } }],
  LL: { durability: 'none', quality: 'gold-top' }, credits: {},
};
// printed values (kgCO2e unless noted) and where they are printed
export const EXPECTED = [
  ['C design', (r) => r.design.C, 251.33, 'p. 78–79'], ['C baseline', (r) => r.baseline.C, 294.42, 'p. 78–79'],
  ['CFs', (r) => r.design.CFs, 12934262.81, 'p. 78–79'], ['CFsc', (r) => r.baseline.CFsc, 16563985.00, 'p. 78–79'],
  ["CFs'", (r) => r.basement.CFs, 11241565, 'p. 78–79'],
  ['CFum design', (r) => r.design.CFum, 20138804, 'p. 84'], ['CFum baseline', (r) => r.baseline.CFum, 24906477, 'p. 84'],
  ['CFc', (r) => r.stages.CFc, 811585.46, 'p. 86'], ["CFc'", (r) => r.basement.CFc, 520735.46, 'p. 86'],
  ['CFdw', (r) => r.stages.CFdw, 1467375.49, 'p. 87'], ["CFdw'", (r) => r.basement.CFdw, 1274170.20, 'p. 87'],
  ['EECc', (r) => r.EECc, 28629604, 'p. 88'], ['EEC', (r) => r.EEC, 22756875.18, 'p. 88'],
  ['TEC', (r) => r.TEC, 35793344.98, 'p. 66'], ['ECI', (r) => r.ECI, 404.50, 'p. 92–93'], ['ECIs', (r) => r.ECIs, 508.88, 'p. 93'],
  ['CFR %', (r) => r.CFR * 100, 20.51, 'p. 90–92'],
];
export function runLebrSelfTest(tol = 0.0001) {
  const r = computeLebr(EXAMPLE_INPUT);
  const checks = EXPECTED.map(([name, get, expected, ref]) => {
    const got = get(r), rel = (got - expected) / expected;
    // pass when within tol, or when equal at the precision the manual prints (half a unit of the last printed digit)
    const dec = (String(expected).split('.')[1] || '').length, half = 0.5 * 10 ** -dec;
    return { name, got, expected, rel, ref, ok: Math.abs(rel) <= tol || Math.abs(got - expected) <= half };
  });
  checks.push({ name: 'grade', got: r.grade, expected: '1+', rel: 0, ref: 'p. 93', ok: r.grade === '1+' });
  return { ok: checks.every((c) => c.ok), maxRel: Math.max(...checks.map((c) => Math.abs(c.rel))), checks };
}
