// Parses the WebView harness logcat (tag MHR) into result JSON files and prints GitHub annotations.
// Numbers are printed exactly as the device logged them. Nothing is estimated.
// Usage: node tools/webview-test/parse-results.mjs <mhr-logcat.txt> <out-dir>
import fs from 'fs';
import path from 'path';

const [logPath, outDir] = process.argv.slice(2);
const enc = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const notice = (title, msg) => console.log(`::notice title=${enc(title)}::${enc(msg)}`);
const error = (title, msg) => console.log(`::error title=${enc(title)}::${enc(msg)}`);

const lines = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n') : [];
const parts = {};            // name -> { total, chunks: [] }
const mem = [];              // MEM lines
const other = [];            // MHR_* text lines (not RES)
for (const raw of lines) {
  const i = raw.indexOf('MHR_RES ');
  if (i >= 0) {
    const [, name, frac, b64] = raw.slice(i).trim().split(/\s+/);
    const [idx, total] = frac.split('/').map(Number);
    parts[name] = parts[name] || { total, chunks: [] };
    parts[name].chunks[idx - 1] = b64;
    continue;
  }
  const m = raw.indexOf('MEM ');
  if (m >= 0) { mem.push(raw.slice(m)); continue; }
  const k = raw.search(/MHR_|MISSING |ERR serve|SERVED /);
  if (k >= 0) other.push(raw.slice(k).trim());
}

const results = {};
for (const [name, p] of Object.entries(parts)) {
  const complete = p.chunks.length === p.total && p.chunks.every(Boolean);
  if (!complete) { error(`WebView result ${name}`, `incomplete: ${p.chunks.filter(Boolean).length} of ${p.total} parts`); continue; }
  const json = Buffer.from(p.chunks.join(''), 'base64').toString('utf8');
  const r = JSON.parse(json);
  results[name] = r;
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, name + '.json'), JSON.stringify(r, null, 2), 'utf8');
}

// Summary lines exactly as logged
const device = other.find(l => l.startsWith('MHR_START')) || 'MHR_START: not logged';
const load = other.find(l => l.startsWith('MHR_LOAD')) || 'MHR_LOAD: not logged';
const modelBytes = other.find(l => l.startsWith('MHR_MODEL_BYTES')) || '';
const errs = other.filter(l => l.startsWith('MHR_ERROR') || l.startsWith('MHR_FAIL') || l.startsWith('MISSING') || l.startsWith('ERR serve'));
const alignLines = other.filter(l => l.startsWith('MHR_ALIGN'));

const pss = mem.map(l => ({ total: +((l.match(/total_pss_kb=(\d+)/) || [])[1] || 0), native: +((l.match(/native_pss_kb=(\d+)/) || [])[1] || 0) }));
const peakTotal = pss.length ? Math.max(...pss.map(x => x.total)) : null;
const peakNative = pss.length ? Math.max(...pss.map(x => x.native)) : null;

notice('WebView device', device.replace(/^MHR_START\s*/, ''));
notice('WebView model load', [load, modelBytes].filter(Boolean).join(' | '));
notice('WebView alignment', alignLines.length ? alignLines.join('\n') : 'no alignment lines logged');
notice('WebView memory', `samples: ${pss.length}; peak total PSS: ${peakTotal === null ? 'n/a' : Math.round(peakTotal / 1024) + ' MB'} (${peakTotal} kB); peak native PSS: ${peakNative === null ? 'n/a' : Math.round(peakNative / 1024) + ' MB'} (${peakNative} kB)`);
for (const name of Object.keys(results)) {
  const r = results[name];
  notice(`WebView timing ${name}`, `audio ${r.audio_seconds} s; words ${r.emitted_words} of ${r.text_words}; align ${r.align_ms} ms; realtime factor ${r.realtime_factor}; heap MB after align ${r.heap_mb_after_align}`);
  const rows = r.words || [];
  for (let i = 0; i < rows.length; i += 8) {
    const chunk = rows.slice(i, i + 8).map(w => `${w.ayah}:${w.wordInAyah} ${w.text} | ${w.start === null ? 'none' : w.start.toFixed(3)} - ${w.end === null ? 'none' : w.end.toFixed(3)} s | conf ${w.conf === undefined ? 'none' : Number(w.conf).toFixed(3)}${w.uncertain ? ' | UNCERTAIN' : ''}`).join('\n');
    notice(`WebView words ${name} ${i + 1}-${Math.min(i + 8, rows.length)}`, chunk);
  }
}
for (const name of ['112', '103', '001']) {
  if (!results[name]) error(`WebView result ${name}`, 'no complete result was received');
}
if (errs.length) error('WebView errors', errs.slice(0, 20).join('\n'));
else notice('WebView errors', 'none logged');
