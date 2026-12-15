/* ==========================================================================
   Self-Voice Model: simulation engine (runs in the browser AND in Node)
   Implements Equation (1) from Section 3.2 & Section 4.7 (Finding 7):
     S = sum(w_i * x_i),  w_i = (1 / sigma_i^2) / sum(1 / sigma_j^2)
   Clues:  A = acoustic input, B = bodily/bone vibration, P = motor prediction
   Conceptual basis:
     - Reliability-weighted cue combination: Ernst & Banks (2002)
     - Air/bone transmission: Reinfeldt et al. (2010); Stenfelt & Goode (2005)
     - Filtering & own-voice similarity: Kimura & Yotsumoto (2018)
     - Vibrotactile self-other discrimination: Orepic et al. (2023)
     - Five-component self-voice framework: Orepic & Pinheiro (2026)
   ALL DEFAULT NUMBERS ARE ASSUMPTIONS, NOT MEASUREMENTS.
   ========================================================================== */
(function (root) {

/* ---------- 1. DEFAULT PARAMETERS ---------------------------------------- */
const DEFAULTS = {
  participants: 120, trials: 80, seed: 42,
  noiseA: 0.25, noiseB: 0.30, noiseP: 0.20,        // clue shakiness (smaller = steadier)

  // Own voice: how well each clue matches your stored voice memory (0-1)
  ownSoundNatural: 0.85,     // sound while speaking
  ownSoundPlayback: 0.50,    // sound from a plain recording ...
  exposureGain: 0.25,        // ... plus this much for a person fully used to recordings
  filterBoost: 0.15,         // extra match from filtering the recording
  ownBodyNatural: 0.90,      // real bone-conducted vibration while speaking
  ownBodyVibro: 0.75,        // artificial vibration added to playback
  ownPrediction: 0.90,       // brain's prediction (only while speaking)

  // Someone else's voice: matches are lower
  otherSoundNatural: 0.70, otherSoundPlayback: 0.40, otherExposureGain: 0.20, otherFilterBoost: 0.10,
  otherBody: 0.45, otherPrediction: 0.45,
};

const CONDITIONS = {                 // which clues exist in each listening situation
  natural:          ['A', 'B', 'P'],
  air_playback:     ['A'],
  filtered:         ['A'],
  'air+vibro':      ['A', 'B'],
  'filtered+vibro': ['A', 'B'],
};
const CONDITION_NAMES = Object.keys(CONDITIONS);

/* ---------- 2. RANDOM NUMBERS (seeded so runs repeat) -------------------- */
function makeRandom(seed) {
  let s = seed >>> 0;
  const uniform = () => {                              // mulberry32
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (m = 0, sd = 1) => m + sd * Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  const beta22 = () => [uniform(), uniform(), uniform()].sort((a, b) => a - b)[1];   // median of 3 ~ Beta(2,2)
  return { uniform, normal, beta22, lognormal: (sd) => Math.exp(normal(0, sd)) };
}

/* ---------- 3. MATHS HELPERS --------------------------------------------- */
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

function normInv(p) {                                  // inverse normal CDF (Acklam)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425; let q, r;
  if (p < lo) { q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > 1 - lo) { q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  q = p - 0.5; r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5]) * q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}
function logGamma(x) {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp); let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += g[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betaCF(a, b, x) {
  const FP = 1e-300; let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FP) d = FP; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FP) d = FP; c = 1 + aa / c; if (Math.abs(c) < FP) c = FP; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FP) d = FP; c = 1 + aa / c; if (Math.abs(c) < FP) c = FP; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}
function incBeta(a, b, x) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betaCF(a, b, x) / a : 1 - bt * betaCF(b, a, 1 - x) / b;
}
const tPValue = (t, df) => incBeta(df / 2, 0.5, df / (df + t * t));      // two-sided

/* ---------- 4. THE MODEL -------------------------------------------------- */
function clueMatches(P, condition, exposure, own) {
  const filtered = condition.startsWith('filtered');
  const natural = condition === 'natural';
  if (own) {
    const sound = natural ? P.ownSoundNatural
      : P.ownSoundPlayback + P.exposureGain * exposure + (filtered ? P.filterBoost : 0);
    return { A: sound, B: natural ? P.ownBodyNatural : P.ownBodyVibro, P: P.ownPrediction };
  }
  const sound = natural ? P.otherSoundNatural
    : P.otherSoundPlayback + P.otherExposureGain * exposure + (filtered ? P.otherFilterBoost : 0);
  return { A: sound, B: P.otherBody, P: P.otherPrediction };
}

function combineClues(P, condition, exposure, own, personalNoise) {
  const noise = { A: P.noiseA, B: P.noiseB, P: P.noiseP };
  const clues = CONDITIONS[condition], match = clueMatches(P, condition, exposure, own);
  const rel = clues.map((c) => 1 / (noise[c] * personalNoise) ** 2);
  const total = rel.reduce((s, r) => s + r, 0);
  return { score: clues.reduce((s, c, i) => s + (rel[i] / total) * match[c], 0), noise: Math.sqrt(1 / total),
           weights: Object.fromEntries(clues.map((c, i) => [c, rel[i] / total])) };
}

/* ---------- 5. ONE VIRTUAL EXPERIMENT ------------------------------------ */
function runExperiment(P, n, rng) {
  const T = P.trials, edge = 1 / (2 * T), rows = [];
  for (let pid = 0; pid < n; pid++) {
    const exposure = rng.beta22(), personalNoise = rng.lognormal(0.2);
    for (const condition of CONDITION_NAMES) {
      const own = combineClues(P, condition, exposure, true, personalNoise);
      const other = combineClues(P, condition, exposure, false, personalNoise);
      const cutoff = (own.score + other.score) / 2;
      let hits = 0, fas = 0;
      for (let t = 0; t < T; t++) {
        if (rng.normal(own.score, own.noise) > cutoff) hits++;
        if (rng.normal(other.score, other.noise) > cutoff) fas++;
      }
      rows.push({
        pid, condition, exposure,
        dprime: normInv(clamp(hits / T, edge, 1 - edge)) - normInv(clamp(fas / T, edge, 1 - edge)),
        similarity: clamp(100 * (own.score + rng.normal(0, 0.05)), 0, 100),
        familiarity: clamp(100 * (0.5 * own.score + 0.5 * exposure + rng.normal(0, 0.08)), 0, 100),
        score: own.score,
      });
    }
  }
  return rows;
}

/* ---------- 6. STATISTICS ------------------------------------------------- */
const col = (rows, cond, m) => rows.filter((r) => r.condition === cond).sort((a, b) => a.pid - b.pid).map((r) => r[m]);
function oneSample(diffs) {
  const n = diffs.length, m = mean(diffs), s = sd(diffs), t = m / (s / Math.sqrt(n)), se = s / Math.sqrt(n);
  return { meanDiff: m, dz: m / s, t, df: n - 1, p: tPValue(t, n - 1), ciLow: m - 1.96 * se, ciHigh: m + 1.96 * se };
}
function paired(rows, a, b, measure, prop) {
  const x = col(rows, a, measure), y = col(rows, b, measure);
  return { contrast: `${a} - ${b}`, measure, prop, ...oneSample(x.map((v, i) => v - y[i])) };
}
function interaction(rows, measure) {
  const g = (c) => col(rows, c, measure), fv = g('filtered+vibro'), f = g('filtered'), av = g('air+vibro'), a = g('air_playback');
  return { contrast: 'filtering x vibration', measure, prop: 'P3', ...oneSample(fv.map((_, i) => (fv[i] - f[i]) - (av[i] - a[i]))) };
}
function correlation(x, y) {
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
  x.forEach((_, i) => { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; });
  const r = sxy / Math.sqrt(sxx * syy), df = x.length - 2;
  return { r, p: tPValue(r * Math.sqrt(df / (1 - r * r)), df) };
}

function analyse(rows) {
  const means = CONDITION_NAMES.map((c) => {
    const s = col(rows, c, 'similarity'), d = col(rows, c, 'dprime'), f = col(rows, c, 'familiarity');
    return { condition: c, similarity: mean(s), dprime: mean(d), familiarity: mean(f),
             similaritySd: sd(s), dprimeSd: sd(d), dprimeSem: sd(d) / Math.sqrt(d.length), similaritySem: sd(s) / Math.sqrt(s.length) };
  });
  const contrasts = [
    paired(rows, 'natural', 'air_playback', 'similarity', 'P1'),
    paired(rows, 'natural', 'air_playback', 'dprime', 'P1'),
    paired(rows, 'air+vibro', 'air_playback', 'dprime', 'P2'),
    paired(rows, 'filtered+vibro', 'filtered', 'dprime', 'P2'),
    interaction(rows, 'similarity'), interaction(rows, 'dprime'),
    paired(rows, 'filtered', 'air_playback', 'similarity', 'P4'),
    paired(rows, 'air+vibro', 'air_playback', 'similarity', 'P4'),
  ];
  const air = rows.filter((r) => r.condition === 'air_playback');
  const ex = air.map((r) => r.exposure);
  return { means, contrasts,
    p5: { familiarity: correlation(ex, air.map((r) => r.familiarity)), dprime: correlation(ex, air.map((r) => r.dprime)) },
    scatter: air.map((r) => ({ x: r.exposure, y: r.familiarity })) };
}

function powerCurve(P, sizes, reps, rng) {            // share of repeated experiments where P2 reaches p < .05
  return sizes.map((n) => {
    let sig = 0;
    for (let i = 0; i < reps; i++) sig += paired(runExperiment(P, n, rng), 'air+vibro', 'air_playback', 'dprime', 'P2').p < 0.05;
    return { n, power: sig / reps };
  });
}

/* ---------- 7. PUBLIC FUNCTION -------------------------------------------- */
function simulate(overrides = {}, { powerReps = 60, powerSizes = [6, 10, 15, 20, 30, 40, 60] } = {}) {
  const P = { ...DEFAULTS, ...overrides };
  const rng = makeRandom(P.seed);
  const rows = runExperiment(P, P.participants, rng);
  // Typical cue weights (for a person with average noise), useful to show "who gets trusted"
  const weights = Object.fromEntries(CONDITION_NAMES.map((c) => [c, combineClues(P, c, 0.5, true, 1).weights]));
  return { params: P, rows, ...analyse(rows), weights, power: powerReps > 0 ? powerCurve(P, powerSizes, powerReps, rng) : [] };
}

const api = { DEFAULTS, CONDITIONS, CONDITION_NAMES, simulate };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SelfVoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
