// Contract tests: Quran text encoding + ONNX Runtime Web session + alignSegment plumbing.
// Uses a RANDOM-WEIGHT model with the same input/output contract. It proves shapes, ids, ordering and
// time bookkeeping. It does NOT prove alignment accuracy (that needs the real model and human-checked audio).
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ORT_DIR = process.env.ORT_DIR || '/tmp/ortt/node_modules/onnxruntime-web/dist';
const TOY = process.env.TOY_ONNX || '/tmp/ortt/toy_aligner.onnx';
const R = require(path.join(ROOT, 'www/js/ctc-runner.js'));
const quran = JSON.parse(fs.readFileSync(path.join(ROOT, 'www/quran/quran-uthmani.json'), 'utf8'));
const vocab = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/parseh-vocab.json'), 'utf8'));
const ort = await import(path.join(ORT_DIR, 'ort.all.mjs'));
ort.env.wasm.wasmPaths = ORT_DIR + '/'; ort.env.wasm.numThreads = 1;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✔', m); } else { fail++; console.log('✘', m); } };

// ---- A. Quran text encoding from the internal mushaf ----
const ayah1 = quran['112'].ayat[0];            // قُلْ هُوَ ٱللَّهُ أَحَدٌ
const enc = R.encodeText(ayah1, vocab);
ok(enc.words.length === 4, `ayah 112:1 has 4 words (got ${enc.words.length})`);
ok(enc.labels.every(id => Number.isInteger(id) && id > 0 && id < 51), 'all labels are valid non-blank vocabulary ids');
ok(enc.wordIds.filter(w => w === -1).length === 3, 'three word delimiters "|" between four words');
ok(enc.labels[enc.wordIds.indexOf(0)] === vocab['ق'], 'first letter of 112:1 is ق');
const enc2 = R.encodeText('ٱللَّهُ', vocab);
ok(enc2.labels[0] === vocab['ا'], 'alef wasla ٱ is mapped to ا (in vocabulary)');
console.log('   skipped (not in vocabulary) for 112:1 =', JSON.stringify(enc.skipped));
let allSk = [];
for (const s of Object.keys(quran)) for (const a of quran[s].ayat) allSk.push(...R.encodeText(a, vocab).skipped);
const uniq = [...new Set(allSk)];
console.log(`   whole Quran: ${allSk.length} characters not in vocabulary; distinct = ${JSON.stringify(uniq)}`);
ok(uniq.length <= 6, `only a small set of Mushaf marks is outside the vocabulary (${uniq.length} distinct)`);

// ---- B. ONNX Runtime session contract ----
const sess = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(TOY)), { executionProviders: ['wasm'] });
ok(sess.inputNames[0] === 'input_values' && sess.outputNames[0] === 'logits', 'session input_values / output logits');
const N = 16000 * 6;
const sig = new Float32Array(N); for (let i = 0; i < N; i++) sig[i] = 0.1 * Math.sin(i * 0.05) + 0.01 * ((i * 7919) % 13 - 6) / 6;
const runOut = await sess.run({ input_values: new ort.Tensor('float32', R.normalizeAudio(sig), [1, N]) });
const T = Math.floor((N - 400) / 320) + 1;
ok(runOut.logits.dims[0] === 1 && runOut.logits.dims[1] === T && runOut.logits.dims[2] === 51, `logits dims [1,${T},51] for ${N} samples (got ${JSON.stringify(runOut.logits.dims)})`);

// ---- C. alignSegment plumbing: order, bounds, offsets, no overlaps ----
const seg = await R.alignSegment({ session: sess, ort, samples: sig, vocab, text: quran['112'].ayat.join(' '), offsetSec: 100.0 });
ok(seg.ok === true || /إطارات/.test(seg.reason || ''), `alignSegment returns a result (ok=${seg.ok}, frames=${seg.frames})`);
if (seg.ok) {
  const timed = seg.words.filter(w => w.start !== null);
  ok(seg.words.length === R.encodeText(quran['112'].ayat.join(' '), vocab).words.length, `one output entry per word (${seg.words.length})`);
  ok(timed.every(w => w.start >= 100 && w.end <= 100 + N / 16000 + 1e-6), 'all times lie inside the segment, offset by 100 s');
  let mono = true, overl = 0;
  for (let i = 1; i < timed.length; i++) { if (timed[i].start < timed[i - 1].start) mono = false; if (timed[i].start < timed[i - 1].end - 1e-6) overl++; }
  ok(mono, 'word starts are non-decreasing (order of the recording is kept)');
  ok(overl === 0, `no overlapping words (overlaps=${overl})`);
  ok(timed.every(w => w.end >= w.start), 'every word has end >= start');
}

// ---- D. too-short input is refused ----
let refused = false;
try { await R.alignSegment({ session: sess, ort, samples: new Float32Array(100), vocab, text: 'قل', offsetSec: 0 }); } catch (e) { refused = true; }
ok(refused, 'segment shorter than 400 samples is refused');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
