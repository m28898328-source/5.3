// Algorithm test for www/js/ctc-align.js: Viterbi must equal exhaustive search on small random inputs.
// NOTE: this proves the decoder is correct. It does NOT prove timing accuracy on real recitation.
const A = require('../www/js/ctc-align.js');
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function brute(logp, labels) {
  const T = logp.length, ext = A.extend(labels), S = ext.length;
  let best = -Infinity;
  const rec = (t, s, acc) => {
    if (t === T) { if (s === S - 1 || s === S - 2) best = Math.max(best, acc); return; }
    for (const ns of [s, s + 1, s + 2]) {
      if (ns >= S) continue;
      if (ns === s + 2 && (ext[ns] === A.BLANK || ext[ns] === ext[s])) continue;
      rec(t + 1, ns, acc + logp[t][ext[ns]]);
    }
  };
  // start at state 0 or 1 at t=0
  for (const s0 of [0, 1]) if (s0 < S) rec(1, s0, logp[0][ext[s0]]);
  return best;
}

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✔', m); } else { fail++; console.log('✘', m); } };

// 1) Viterbi score equals brute-force optimum on 300 random cases
let mism = 0, cases = 0;
for (let k = 0; k < 300; k++) {
  const T = 3 + Math.floor(rnd() * 6), C = 4, L = 1 + Math.floor(rnd() * 3);
  const labels = Array.from({ length: L }, () => 1 + Math.floor(rnd() * (C - 1)));
  const logp = Array.from({ length: T }, () => {
    const r = Array.from({ length: C }, () => rnd() + 1e-3);
    const z = r.reduce((a, b) => a + b, 0);
    return r.map(v => Math.log(v / z));
  });
  const res = A.align(logp, labels);
  const bf = brute(logp, labels);
  if (res === null) { if (bf !== -Infinity) mism++; continue; }
  cases++;
  if (Math.abs(res.score - bf) > 1e-9) mism++;
}
ok(mism === 0, `Viterbi == brute force on ${cases} random cases (mismatches=${mism})`);

// 2) Known path: frames constructed so the true alignment is unambiguous
// labels = [1,2,1]; frames: blank, 1,1, blank, 2, 2, blank, 1, blank  -> token spans at frames (1-2),(4-5),(7)
const C = 3, lab = [1, 2, 1];
const frameOf = (c) => { const p = Array(C).fill(Math.log(0.01)); p[c] = Math.log(0.98); return p; };
const seq = [0, 1, 1, 0, 2, 2, 0, 1, 0];
const lp2 = seq.map(frameOf);
const r2 = A.align(lp2, lab);
ok(r2 && r2.tokens[0].start === 0.02 && r2.tokens[0].end === 0.06, `token 1 span = frames 1-2 (got ${r2 && JSON.stringify(r2.tokens[0])})`);
ok(r2 && r2.tokens[1].start === 0.08 && r2.tokens[1].end === 0.12, `token 2 span = frames 4-5 (got ${r2 && JSON.stringify(r2.tokens[1])})`);
ok(r2 && r2.tokens[2].start === 0.14 && r2.tokens[2].end === 0.16, `token 3 span = frame 7 (got ${r2 && JSON.stringify(r2.tokens[2])})`);

// 3) Repeated letters need a blank between them: labels [1,1] over 2 frames must be impossible
ok(A.align([frameOf(1), frameOf(1)], [1, 1]) === null, 'repeated identical labels in 2 frames -> impossible (null)');

// 4) Word grouping: tokens of word 0 and word 1; a word with a missing token is flagged uncertain
const fake = { tokens: [
  { start: 0.1, end: 0.3, conf: 0.9 }, { start: 0.3, end: 0.5, conf: 0.9 },
  { start: 0.6, end: 0.7, conf: 0.9, missing: false }, { start: null, end: null, conf: 0, missing: true }] };
const ws = A.wordSpans(fake, [0, 0, 1, 1]);
ok(ws[0].start === 0.1 && ws[0].end === 0.5 && !ws[0].uncertain, 'word 0 spans its own tokens only');
ok(ws[1].start === 0.6 && ws[1].end === 0.7 && ws[1].uncertain, 'word with a missing token is flagged uncertain');

// 5) Low-confidence word flagged, never silently accepted
const lowConf = { tokens: [{ start: 0.1, end: 0.2, conf: 0.05 }] };
ok(A.wordSpans(lowConf, [0], 0.3)[0].uncertain === true, 'low-confidence word flagged uncertain');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
