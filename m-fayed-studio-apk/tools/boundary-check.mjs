// Independent acoustic check of word boundaries (stage B).
// It does NOT use the aligner model. It only looks at the audio energy envelope and the word times that the
// aligner produced, and reports boundaries that look implausible or inconsistent with the sound.
// These are AUXILIARY INDICATORS, not proof of error: a pause, a madd (long vowel) or breath can look like silence,
// and a correct boundary can fall a few frames away from an energy edge. Thresholds are reported, not tuned to a result.
//
// Usage: node tools/boundary-check.mjs --audio 112.f32 --json results/112.json --name 112 --out results
// Input audio: raw float32 LE, 16 kHz, mono (same as fa-run.mjs).
// Outputs: <name>-boundary.json (per word flags + summary). Prints one line per recording on stdout.
import fs from 'fs';
import path from 'path';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const need = k => { if (!args[k]) { console.error('missing --' + k); process.exit(2); } return args[k]; };

const SR = 16000;
const HOP = 0.01;          // 10 ms energy frames
const WIN_EDGE = 0.04;     // 40 ms window at a boundary
const MIN_WIDTH = 0.08;    // shorter than this is not a spoken Arabic letter
const MAX_SEC_PER_LETTER = 0.8;  // slower than this per letter is implausible for recitation (including madd)
const MAX_GAP_INSIDE_AYAH = 1.5; // long silence inside an ayah: needs a look (pauses at ayah ends are normal)
const TOL_START = 0.15;    // a word start within this of an energy onset counts as agreeing
const TOL_END = 0.20;      // a word end within this of an energy offset counts as agreeing

// Arabic letters only (no harakat, no tatweel): the count of spoken letters in a word.
function letters(s) { return (String(s).match(/[\u0621-\u064A]/g) || []).length || 1; }

function frameDb(pcm) {
  const n = Math.floor(pcm.length / (SR * HOP));
  const db = new Float64Array(n);
  const step = Math.round(SR * HOP);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * step, e = i + step; i < e; i++) s += pcm[i] * pcm[i];
    db[f] = 10 * Math.log10(s / step + 1e-12);
  }
  return db;
}

function quantile(arr, q) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))];
}

// Speech/silence split from the recording itself (no fixed dB value): silent = below 30% of the way from noise floor to speech level.
function silenceMask(db) {
  const noise = quantile(db, 0.10), speech = quantile(db, 0.90);
  const cut = noise + 0.3 * (speech - noise);
  const sil = new Uint8Array(db.length);
  for (let i = 0; i < db.length; i++) sil[i] = db[i] < cut ? 1 : 0;
  return { sil, noise, speech, cut };
}

// Onsets: silence -> speech edges; offsets: speech -> silence edges (in seconds).
function edges(sil) {
  const on = [], off = [];
  for (let i = 1; i < sil.length; i++) {
    if (sil[i - 1] && !sil[i]) on.push(i * HOP);
    if (!sil[i - 1] && sil[i]) off.push(i * HOP);
  }
  return { on, off };
}

function nearest(list, t) {
  let best = Infinity;
  for (const x of list) { const d = Math.abs(x - t); if (d < best) best = d; if (x > t + 1) break; }
  return best;
}

function fracSilent(sil, a, b) {
  const i0 = Math.max(0, Math.floor(a / HOP)), i1 = Math.min(sil.length, Math.ceil(b / HOP));
  if (i1 <= i0) return 1;
  let s = 0; for (let i = i0; i < i1; i++) s += sil[i];
  return s / (i1 - i0);
}

function check(pcm, result) {
  const db = frameDb(pcm);
  const { sil, noise, speech, cut } = silenceMask(db);
  const { on, off } = edges(sil);
  const words = (result.words || []).filter(w => w.start !== null && w.end !== null);
  const flagged = [];
  let agreeStart = 0, agreeEnd = 0, nStart = 0, nEnd = 0;
  const counts = { too_short: 0, too_long_per_letter: 0, start_in_silence: 0, end_in_silence: 0, mostly_silent_inside: 0, overlap: 0, long_gap_inside_ayah: 0 };
  const rows = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], width = w.end - w.start, why = [];
    if (width < MIN_WIDTH) why.push('too_short');
    if (width / letters(w.text) > MAX_SEC_PER_LETTER) why.push('too_long_per_letter');
    const fs0 = fracSilent(sil, w.start, w.start + WIN_EDGE);
    const fe0 = fracSilent(sil, w.end - WIN_EDGE, w.end);
    if (fs0 > 0.8) why.push('start_in_silence');
    if (fe0 > 0.8) why.push('end_in_silence');
    const fi = fracSilent(sil, w.start, w.end);
    if (fi > 0.6) why.push('mostly_silent_inside');
    if (i > 0) {
      const p = words[i - 1];
      if (w.start < p.end - 1e-6) why.push('overlap');
      if (p.ayah === w.ayah && w.start - p.end > MAX_GAP_INSIDE_AYAH) why.push('long_gap_inside_ayah');
    }
    const ds = nearest(on, w.start), de = nearest(off, w.end);
    nStart++; nEnd++;
    if (ds <= TOL_START) agreeStart++;
    if (de <= TOL_END) agreeEnd++;
    for (const k of why) counts[k]++;
    rows.push({ ayah: w.ayah, wordInAyah: w.wordInAyah, text: w.text, start: w.start, end: w.end, conf: w.conf, uncertain: !!w.uncertain,
      silent_frac_inside: +fi.toFixed(2), start_to_energy_onset_sec: +ds.toFixed(3), end_to_energy_offset_sec: +de.toFixed(3), flags: why });
    if (why.length) flagged.push(`${w.ayah}:${w.wordInAyah} ${w.text} [${why.join(',')}]`);
  }
  return {
    audio_seconds: +(pcm.length / SR).toFixed(2),
    energy: { noise_floor_db: +noise.toFixed(1), speech_level_db: +speech.toFixed(1), silence_cut_db: +cut.toFixed(1) },
    words_checked: words.length,
    counts,
    agreement_with_energy_edges: {
      start_within_150ms_of_onset: nStart ? +(agreeStart / nStart * 100).toFixed(1) : null,
      end_within_200ms_of_offset: nEnd ? +(agreeEnd / nEnd * 100).toFixed(1) : null,
      note: 'proxy only: energy edges are not word boundaries; pauses and madd make this lower without an error',
    },
    flagged_words: flagged.length,
    flagged,
    rows,
  };
}

function main() {
  const audioPath = path.resolve(need('audio'));
  const jsonPath = path.resolve(need('json'));
  const name = need('name');
  const out = path.resolve(args.out || '.');
  const b = fs.readFileSync(audioPath);
  const pcm = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  const result = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const r = check(pcm, result);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, name + '-boundary.json'), JSON.stringify(r, null, 2), 'utf8');
  const a = r.agreement_with_energy_edges;
  console.log(`${name}: ${r.words_checked} words; flagged ${r.flagged_words}; counts ${JSON.stringify(r.counts)}; ` +
    `start-onset agreement ${a.start_within_150ms_of_onset}%; end-offset agreement ${a.end_within_200ms_of_offset}%`);
}

if (process.argv[1] && process.argv[1].endsWith('boundary-check.mjs')) main();
export { check, frameDb, silenceMask, edges, letters };
