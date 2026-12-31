// Compares two alignment runs of the SAME recordings (as written vs harakat removed before alignment).
// Prints GitHub notices with numbers exactly as computed from the result files. No guessing.
// Usage: node tools/variant-compare.mjs <out-dir>   (expects <n>.json and <n>-base.json for 112, 103, 001)
import fs from 'fs';
import path from 'path';
import { check } from './boundary-check.mjs';

const OUT = process.argv[2];
const enc = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const q95 = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))] : null; };

function metrics(file, pcm) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const w = r.words || [];
  const width = w.filter(x => x.start !== null && x.end !== null).map(x => x.end - x.start);
  const conf = w.map(x => x.conf).filter(x => typeof x === 'number');
  const b = check(pcm, r);
  return {
    variant: r.variant || 'n/a',
    words: w.length,
    uncertain: w.filter(x => x.uncertain).length,
    mean_conf: conf.length ? +(conf.reduce((a, c) => a + c, 0) / conf.length).toFixed(3) : null,
    median_width: med(width) === null ? null : +med(width).toFixed(3),
    p95_width: q95(width) === null ? null : +q95(width).toFixed(3),
    width_over_1_5s: width.filter(x => x > 1.5).length,
    flagged_acoustic: b.flagged_words,
    start_onset_agreement_pct: b.agreement_with_energy_edges.start_within_150ms_of_onset,
    end_offset_agreement_pct: b.agreement_with_energy_edges.end_within_200ms_of_offset,
  };
}

const rows = [];
for (const n of ['112', '103', '001']) {
  const a = path.join(OUT, n + '.json'), b = path.join(OUT, n + '-base.json');
  const audio = path.join(OUT, '..', 'audio', n + '.f32');
  if (!fs.existsSync(a) || !fs.existsSync(b) || !fs.existsSync(audio)) {
    console.log(`::error title=${enc('variant ' + n)}::${enc('missing input')}`);
    continue;
  }
  const buf = fs.readFileSync(audio);
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const ma = metrics(a, pcm), mb = metrics(b, pcm);
  rows.push({ n, ma, mb });
  console.log(`::notice title=${enc('variant ' + n + ' (as written)')}::${enc(JSON.stringify(ma, null, 0))}`);
  console.log(`::notice title=${enc('variant ' + n + ' (base letters)')}::${enc(JSON.stringify(mb, null, 0))}`);
}
fs.writeFileSync(path.join(OUT, 'variant-compare.json'), JSON.stringify(rows, null, 2));
