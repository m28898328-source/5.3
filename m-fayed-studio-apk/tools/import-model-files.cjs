// Copies the 3 real model files into model-import/parseh-aligner-ar/ ONLY after size and SHA-256 match the manifest.
// Nothing is copied from a file that fails the check; the destination is written via a temp file + rename.
// Usage: node tools/import-model-files.cjs <folder-with-the-3-files> [destFolder] [manifest]
const fs = require('fs'), path = require('path'), crypto = require('crypto');
function sha256File(p) {
  return new Promise((res, rej) => { const h = crypto.createHash('sha256'), s = fs.createReadStream(p); s.on('data', d => h.update(d)); s.on('end', () => res(h.digest('hex'))); s.on('error', rej); });
}
async function main() {
  const src = process.argv[2];
  const dest = process.argv[3] || path.join(__dirname, '..', 'model-import', 'parseh-aligner-ar');
  const manifestPath = process.argv[4] || path.join(__dirname, '..', 'www', 'js', 'parseh-aligner-ar.manifest.json');
  if (!src) { console.error('usage: import-model-files.cjs <src> [dest] [manifest]'); return 2; }
  const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  // 1) check everything first; copy nothing unless all files pass
  const plan = [];
  for (const f of man.files) {
    const p = path.join(src, f.name);
    if (!fs.existsSync(p)) { console.log('✘ missing', f.name); return 1; }
    const st = fs.statSync(p);
    if (st.size !== f.size) { console.log('✘ size', f.name, st.size, '!=', f.size); return 1; }
    const h = await sha256File(p);
    if (h !== f.sha256) { console.log('✘ sha256', f.name); return 1; }
    plan.push({ from: p, name: f.name });
  }
  // 2) copy atomically
  fs.mkdirSync(dest, { recursive: true });
  for (const x of plan) {
    const tmp = path.join(dest, x.name + '.part');
    fs.copyFileSync(x.from, tmp);
    fs.renameSync(tmp, path.join(dest, x.name));
    console.log('✔ imported', x.name);
  }
  console.log('ALL FILES IMPORTED AND VERIFIED ->', dest);
  return 0;
}
main().then(c => process.exit(c));
