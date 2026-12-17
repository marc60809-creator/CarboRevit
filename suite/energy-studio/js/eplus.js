// Start an EnergyPlus run on the local server and wait for it without blocking the server:
// POST /api/run {async:true} returns at once; /api/run/status is polled until the run is done.
// onProgress({seconds, progress}) receives EnergyPlus' latest console line (e.g. "Continuing Simulation at 05/01").
export async function runEnergyPlus(body, onProgress) {
  const res = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, async: true }) });
  const start = await res.json();
  if (start.status !== 'running') return start; // finished synchronously (older server) or failed to start
  let fails = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let st;
    try { st = await (await fetch(`/api/run/status?id=${encodeURIComponent(start.runId)}`)).json(); fails = 0; }
    catch (e) { if (++fails > 20) throw new Error(`Lost contact with the server while EnergyPlus was running (${e.message})`); continue; }
    if (st.status === 'running') { onProgress?.(st); continue; }
    return st;
  }
}
// "Continuing Simulation at 05/01/2017 for ANNUAL" -> "05/01"
export const progressDate = (line = '') => (/(\d{2}\/\d{2})\/\d{4}/.exec(line) || [])[1] || '';
