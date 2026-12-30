// Verifies model files in a folder against www/js/parseh-aligner-ar.manifest.json (size + SHA-256).
// Usage: node tools/verify-model-folder.cjs <folder> [manifest]
const fs = require('fs'), path = require('path'), crypto = require('crypto');
async function main() {
  const folder = process.argv[2];
  const manifestPath = process.argv[3] || path.join(__dirname, '..', 'www', 'js', 'parseh-aligner-ar.manifest.json');
  if (!folder) { console.error('usage: verify-model-folder.cjs <folder> [manifest]'); return 2; }
  const man = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  let bad = 0;
  for (const f of man.files) {
    const p = path.join(folder, f.name);
    if (!fs.existsSync(p)) { console.log('✘ missing  ', f.name); bad++; continue; }
    const st = fs.statSync(p);
    if (st.size !== f.size) { console.log('✘ size     ', f.name, st.size, '!=', f.size); bad++; continue; }
    const hex = await new Promise((res, rej) => {
      const hh = crypto.createHash('sha256'), s = fs.createReadStream(p);
      s.on('data', d => hh.update(d)); s.on('end', () => res(hh.digest('hex'))); s.on('error', rej);
    });
    if (hex !== f.sha256) { console.log('✘ sha256   ', f.name); bad++; continue; }
    console.log('✔ ok       ', f.name, st.size);
  }
  console.log(bad ? `\nFAILED: ${bad} file(s) missing or wrong` : '\nALL FILES VERIFIED');
  return bad ? 1 : 0;
}
main().then(c => process.exit(c));
