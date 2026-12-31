// Runs the REAL parseh/aligner-ar model (ONNX Runtime Web) on one recording and writes measured results.
// It refuses to run unless the model folder passes the size + SHA-256 check against the manifest.
//
// Usage (on a machine with Node 18+ and the 3 model files in the model folder):
//   npm install onnxruntime-web@1.31.1 --no-save          (run once, inside m-fayed-studio-apk/)
//   node tools/fa-run.mjs --audio 112.f32 --surah 112 --name 112 [--model-dir model-import/parseh-aligner-ar] [--out results]
//
// --audio : raw float32 little-endian, 16 kHz, mono. Make it with ffmpeg:
//           ffmpeg -i 112.mp3 -ac 1 -ar 16000 -f f32le 112.f32
//
// Outputs (in --out folder):  <name>.json  (measurements)  and  <name>-review.csv  (words for a human to check by ear)
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const need = k => { if (!args[k]) { console.error('missing --' + k); process.exit(2); } return args[k]; };

const MODEL_DIR = path.resolve(args['model-dir'] || path.join(ROOT, 'model-import', 'parseh-aligner-ar'));
const MANIFEST = args.manifest ? path.resolve(args.manifest) : path.join(ROOT, 'www', 'js', 'parseh-aligner-ar.manifest.json');
const OUT = path.resolve(args.out || path.join(ROOT, 'fa-results'));
const AUDIO = path.resolve(need('audio'));
const SURAH = String(need('surah'));
const NAME = need('name');

function sha256(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

async function main() {
  // 1) model files: size + SHA-256 must match the manifest, otherwise nothing runs
  const man = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  for (const f of man.files) {
    const p = path.join(MODEL_DIR, f.name);
    if (!fs.existsSync(p)) throw new Error('missing model file: ' + f.name);
    if (fs.statSync(p).size !== f.size) throw new Error('size mismatch: ' + f.name);
    if (sha256(p) !== f.sha256) throw new Error('SHA-256 mismatch: ' + f.name);
  }
  console.log('model files verified');

  const R = require(path.join(ROOT, 'www', 'js', 'ctc-runner.js'));
  const quran = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'quran', 'quran-uthmani.json'), 'utf8'));
  const vocab = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, 'vocab.json'), 'utf8'));
  const ort = await import(path.join(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist', 'ort.all.mjs')).catch(async () =>
    import('onnxruntime-web'));
  ort.env.wasm.numThreads = 1;

  const t0 = Date.now();
  const sess = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(path.join(MODEL_DIR, 'model.int8.onnx'))), { executionProviders: ['wasm'] });
  const loadMs = Date.now() - t0;
  const rssAfterLoad = process.memoryUsage().rss;

  // 2) audio
  const b = fs.readFileSync(AUDIO);
  const pcm = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  const durSec = pcm.length / 16000;

  // 3) known text: the internal Mushaf, ayah by ayah, so every word knows its ayah
  const ayat = quran[SURAH].ayat;
  const ayahWordCounts = ayat.map(a => a.split(/\s+/).filter(Boolean).length);
  const text = ayat.join(' ');

  const t1 = Date.now();
  const STRIP = !!args['strip-marks'];
  const res = await R.alignSegment({ session: sess, ort, samples: pcm, vocab, text, offsetSec: 0, stripMarks: STRIP });
  const alignMs = Date.now() - t1;
  const peakRss = process.memoryUsage().rss;

  if (!res.ok) throw new Error('alignment failed: ' + res.reason);
  const enc = R.encodeText(text, vocab, { stripMarks: STRIP });
  const emitted = new Set(res.words.map(w => w.idx));
  const missing = enc.words.map((w, i) => ({ i, text: w.text })).filter(w => !emitted.has(w.i));

  // ayah + word-in-ayah for each global word index
  const map = []; ayahWordCounts.forEach((n, ai) => { for (let k = 0; k < n; k++) map.push({ ayah: ai + 1, k: k + 1 }); });
  const rows = res.words.map(w => ({ ayah: map[w.idx].ayah, wordInAyah: map[w.idx].k, text: w.text, start: w.start, end: w.end, conf: w.conf, uncertain: w.uncertain }));

  const timed = rows.filter(r => r.start !== null);
  let mono = true, overlaps = 0, zero = 0, widthSum = 0;
  for (let i = 0; i < timed.length; i++) {
    if (timed[i].end - timed[i].start < 0.08) zero++;
    widthSum += timed[i].end - timed[i].start;
    if (i) { if (timed[i].start < timed[i - 1].start) mono = false; if (timed[i].start < timed[i - 1].end - 1e-6) overlaps++; }
  }
  const uncertain = rows.filter(r => r.uncertain).length;

  const result = {
    engine: 'parseh/aligner-ar (ONNX int8, onnxruntime-web ' + (ort.env && ort.env.versions ? ort.env.versions.web : '1.31.1') + ', wasm, 1 thread)',
    model: { version: man.version, files: man.files.map(f => ({ name: f.name, size: f.size, sha256: f.sha256 })) },
    audio: { file: path.basename(AUDIO), seconds: +durSec.toFixed(2), samples: pcm.length },
    surah: +SURAH, variant: STRIP ? 'base letters (harakat removed before alignment)' : 'as written (with harakat)', text_words: enc.words.length, emitted_words: rows.length,
    missing_words: missing,
    frames: res.frames,
    frame_time_check: { expected_seconds_from_frames: +(res.frames * 0.02).toFixed(2), audio_seconds: +durSec.toFixed(2) },
    checks: { monotonic_starts: mono, overlaps, zero_or_compressed_under_80ms: zero, uncertain_flagged: uncertain },
    mean_word_width_sec: +(widthSum / Math.max(1, timed.length)).toFixed(3),
    timing_ms: { model_load: loadMs, alignment: alignMs, realtime_factor: +(alignMs / 1000 / durSec).toFixed(2) },
    memory_bytes: { rss_after_load: rssAfterLoad, rss_peak_after_align: peakRss },
    note: 'These numbers are measurements. Word accuracy is NOT measured here: check the review CSV by ear.',
    words: rows,
  };

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, NAME + '.json'), JSON.stringify(result, null, 2), 'utf8');
  const csv = ['ayah,word_in_ayah,word,start_sec,end_sec,uncertain,human_start_sec,human_end_sec,human_ok']
    .concat(rows.map(r => [r.ayah, r.wordInAyah, r.text, r.start, r.end, r.uncertain ? 1 : 0, '', '', ''].join(',')));
  fs.writeFileSync(path.join(OUT, NAME + '-review.csv'), '\ufeff' + csv.join('\n'), 'utf8');
  console.log(JSON.stringify({ words: rows.length, missing: missing.length, uncertain, load_ms: loadMs, align_ms: alignMs, peak_rss_mb: Math.round(peakRss / 1048576) }, null, 2));
  console.log('written:', path.join(OUT, NAME + '.json'), 'and', path.join(OUT, NAME + '-review.csv'));
}

main().catch(e => { console.error('FAILED:', e.message || e); process.exit(1); });
