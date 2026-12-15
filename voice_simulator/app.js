/* Front-end: sliders -> simulation -> charts and tables (Chart.js) */
const S = window.SelfVoice;
const LABELS = { natural: 'Natural speaking', air_playback: 'Air playback', filtered: 'Filtered playback',
                 'air+vibro': 'Air + vibration', 'filtered+vibro': 'Filtered + vibration' };
const COLOURS = ['#2f6fb0', '#c8553d', '#4a9d6e', '#d9a400', '#7b5ea7'];

/* ---------- Slider definitions (grouped) --------------------------------- */
const GROUPS = [
  ['Experiment', [
    ['participants', 'Participants', 10, 400, 5], ['trials', 'Trials per condition', 20, 200, 10], ['seed', 'Random seed', 1, 999, 1]]],
  ['Clue noise (smaller = more reliable)', [
    ['noiseA', 'Sound (A)', 0.05, 0.6, 0.01], ['noiseB', 'Body vibration (B)', 0.05, 0.6, 0.01], ['noiseP', 'Prediction (P)', 0.05, 0.6, 0.01]]],
  ['Own voice: match to memory', [
    ['ownSoundNatural', 'Sound, speaking', 0.3, 1, 0.01], ['ownSoundPlayback', 'Sound, plain recording', 0.2, 0.9, 0.01],
    ['exposureGain', 'Gain from hearing recordings', 0, 0.5, 0.01], ['filterBoost', 'Filtering boost', 0, 0.4, 0.01],
    ['ownBodyNatural', 'Body, speaking', 0.3, 1, 0.01], ['ownBodyVibro', 'Body, added vibration', 0.2, 1, 0.01],
    ['ownPrediction', 'Prediction, speaking', 0.3, 1, 0.01]]],
  ['Other person’s voice', [
    ['otherSoundNatural', 'Sound, speaking', 0.2, 1, 0.01], ['otherSoundPlayback', 'Sound, recording', 0.1, 0.9, 0.01],
    ['otherBody', 'Body clue', 0.1, 0.9, 0.01], ['otherPrediction', 'Prediction clue', 0.1, 0.9, 0.01]]],
];
const PRESETS = {
  default: { ...S.DEFAULTS },
  // Smaller, more human-like differences (still ASSUMED, not calibrated to data)
  modest: { ...S.DEFAULTS, trials: 40, noiseA: 0.35, noiseB: 0.40, noiseP: 0.30,
    ownSoundNatural: 0.80, ownSoundPlayback: 0.60, exposureGain: 0.15, ownBodyNatural: 0.80, ownBodyVibro: 0.68,
    ownPrediction: 0.80, otherBody: 0.50, otherPrediction: 0.50 },
};
const state = { ...PRESETS.default };
let last = null, charts = {};

/* ---------- Build the sliders --------------------------------------------- */
function buildSliders() {
  const box = document.getElementById('sliders'); box.innerHTML = '';
  for (const [title, items] of GROUPS) {
    box.insertAdjacentHTML('beforeend', `<div class="group">${title}</div>`);
    for (const [key, label, min, max, step] of items) {
      const div = document.createElement('div'); div.className = 'slider';
      div.innerHTML = `<label>${label}<span id="v_${key}">${state[key]}</span></label><input type="range" id="s_${key}" min="${min}" max="${max}" step="${step}" value="${state[key]}">`;
      div.querySelector('input').addEventListener('input', (e) => {
        state[key] = +e.target.value; document.getElementById('v_' + key).textContent = state[key];
      });
      box.appendChild(div);
    }
  }
}

/* ---------- Helpers ------------------------------------------------------- */
const f2 = (x) => x.toFixed(2);
const pText = (p) => (p < 0.001 ? '< .001' : p.toFixed(3));
function makeChart(id, config) {
  if (typeof Chart === 'undefined') return;           // library failed to load (offline)
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(document.getElementById(id), config);
}
const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;

/* ---------- Render -------------------------------------------------------- */
function render(res) {
  last = res;
  const m = Object.fromEntries(res.means.map((x) => [x.condition, x]));
  const c = res.contrasts, find = (prop, measure, i = 0) => c.filter((x) => x.prop === prop && x.measure === measure)[i];

  document.getElementById('cards').innerHTML = [
    ['d′ speaking', f2(m.natural.dprime)], ['d′ plain recording', f2(m.air_playback.dprime)],
    ['d′ gain from vibration', '+' + f2(find('P2', 'dprime').meanDiff)],
    ['Similarity: speaking vs recording', `${m.natural.similarity.toFixed(0)} vs ${m.air_playback.similarity.toFixed(0)}`],
  ].map(([l, v]) => `<div class="card"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');

  const names = S.CONDITION_NAMES.map((k) => LABELS[k]);
  const bar = (key, semKey, max) => ({ type: 'bar', data: { labels: names, datasets: [{ data: res.means.map((x) => x[key]),
      backgroundColor: COLOURS }] }, options: { plugins: { legend: { display: false }, tooltip: { callbacks: {
      label: (ctx) => `${f2(ctx.parsed.y)} ± ${f2(1.96 * res.means[ctx.dataIndex][semKey])} (95% CI)` } } },
      scales: { y: { beginAtZero: true, max } } } });
  makeChart('chartDprime', bar('dprime', 'dprimeSem'));
  makeChart('chartSim', bar('similarity', 'similaritySem', 100));

  // Stacked bars: clue weights per condition
  const clues = [['A', 'Sound'], ['B', 'Body vibration'], ['P', 'Prediction']];
  makeChart('chartWeights', { type: 'bar', data: { labels: names, datasets: clues.map(([k, n], i) => ({
      label: n, data: S.CONDITION_NAMES.map((cn) => (res.weights[cn][k] || 0) * 100), backgroundColor: COLOURS[i] })) },
    options: { scales: { x: { stacked: true }, y: { stacked: true, max: 100, title: { display: true, text: '% of trust' } } } } });

  makeChart('chartScatter', { type: 'scatter', data: { datasets: [{ data: res.scatter, pointRadius: 3, backgroundColor: COLOURS[0] }] },
    options: { plugins: { legend: { display: false } }, scales: { x: { title: { display: true, text: 'Exposure to recorded voice (0–1)' } },
      y: { title: { display: true, text: 'Familiarity (0–100)' } } } } });

  makeChart('chartPower', { type: 'line', data: { labels: res.power.map((p) => p.n), datasets: [
      { label: 'Power', data: res.power.map((p) => p.power * 100), borderColor: COLOURS[1], tension: 0.2 },
      { label: '80% target', data: res.power.map(() => 80), borderColor: '#999', borderDash: [6, 4], pointRadius: 0 }] },
    options: { scales: { x: { title: { display: true, text: 'Participants' } }, y: { min: 0, max: 100, title: { display: true, text: 'Power (%)' } } } } });

  // Proposition verdicts, computed from this run only
  const verdict = (ok, mid) => (ok ? '<span class="tag ok">supported here</span>' : mid ? '<span class="tag mid">weak</span>' : '<span class="tag no">not supported here</span>');
  const p1 = find('P1', 'dprime'), p2 = find('P2', 'dprime'), p3 = res.contrasts.find((x) => x.prop === 'P3' && x.measure === 'dprime');
  const p3s = res.contrasts.find((x) => x.prop === 'P3' && x.measure === 'similarity');
  const p4a = find('P4', 'similarity', 0), p4b = find('P4', 'similarity', 1);
  const p5 = res.p5;
  document.getElementById('props').innerHTML = [
    ['P1 Pathway', `Speaking vs plain recording: d′ difference ${f2(p1.meanDiff)} (p ${pText(p1.p)}).`, verdict(p1.p < .05 && p1.meanDiff > 0)],
    ['P2 Multisensory cue', `Adding vibration changes d′ by ${f2(p2.meanDiff)} [${f2(p2.ciLow)}, ${f2(p2.ciHigh)}] (p ${pText(p2.p)}).`, verdict(p2.p < .05 && p2.meanDiff > 0)],
    ['P3 Filtering × vibration', `Interaction on d′: ${f2(p3.meanDiff)} (p ${pText(p3.p)}); on similarity: ${f2(p3s.meanDiff)} (p ${pText(p3s.p)}).`, verdict(p3.p < .05 || p3s.p < .05)],
    ['P4 Task specificity', `Filtering moves similarity by ${f2(p4a.meanDiff)}, vibration by ${f2(p4b.meanDiff)}; compare with their d′ effects.`, verdict(Math.abs(p4a.meanDiff) > Math.abs(p4b.meanDiff) * 1.5, true)],
    ['P5 Exposure', `Exposure vs familiarity r = ${f2(p5.familiarity.r)}; vs d′ r = ${f2(p5.dprime.r)} (p ${pText(p5.dprime.p)}).`, verdict(p5.familiarity.p < .05)],
  ].map(([t, d, v]) => `<div class="prop"><b>${t}</b>${v}<br><span class="muted">${d}</span></div>`).join('');

  document.getElementById('meansTable').innerHTML = table(['Condition', 'Similarity', 'd′', 'd′ SD', 'Familiarity'],
    res.means.map((x) => [LABELS[x.condition], f2(x.similarity), f2(x.dprime), f2(x.dprimeSd), f2(x.familiarity)]));
  document.getElementById('contrastTable').innerHTML = table(['Contrast', 'Measure', 'Prop.', 'Mean diff', '95% CI', 'dz', 't', 'p'],
    c.map((x) => [x.contrast, x.measure, x.prop, f2(x.meanDiff), `${f2(x.ciLow)} to ${f2(x.ciHigh)}`, f2(x.dz), f2(x.t), pText(x.p)]));
}

/* ---------- Run (in browser, or on the Node server) ----------------------- */
async function run() {
  const status = document.getElementById('status'); status.textContent = 'Running…';
  await new Promise((r) => setTimeout(r, 20));        // let the label paint
  try {
    const t0 = performance.now(); let res;
    if (document.getElementById('useServer').checked) {
      const r = await fetch('/api/simulate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
      if (!r.ok) throw new Error('Server returned ' + r.status);
      res = await r.json();
    } else {
      res = S.simulate(state);
    }
    render(res);
    status.textContent = `Done in ${Math.round(performance.now() - t0)} ms (${res.rows.length} simulated observations).`;
  } catch (e) { status.textContent = 'Error: ' + e.message; }
}

function downloadCsv() {
  if (!last) return;
  const keys = Object.keys(last.rows[0]);
  const csv = [keys.join(','), ...last.rows.map((r) => keys.map((k) => r[k]).join(','))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'selfvoice_simulation.csv'; a.click();
}

document.getElementById('run').addEventListener('click', run);
document.getElementById('csv').addEventListener('click', downloadCsv);
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  Object.assign(state, PRESETS[b.dataset.preset]); buildSliders(); run();
}));
buildSliders(); run();
