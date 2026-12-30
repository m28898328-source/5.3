// Tests for www/js/model-store.js with a real local HTTP server that supports Range.
// Uses a synthetic binary file (random bytes), NOT the aligner model: it proves the download/resume/verify logic only.
const http = require('http');
const crypto = require('crypto');
const MS = require('../www/js/model-store.js');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✔', m); } else { fail++; console.log('✘', m); } };

const SIZE = 10 * 1024 * 1024 + 123; // 10 MB + tail, so there are 3 chunks of 4 MB (last one partial)
const DATA = crypto.randomBytes(SIZE);
const SHA = crypto.createHash('sha256').update(DATA).digest('hex');
let requests = [];
let dropNext = null; // { atByte } -> server closes socket after sending part of the body once

const server = http.createServer((req, res) => {
  const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
  requests.push(req.headers.range || 'none');
  if (req.url === '/no-range') {
    res.writeHead(200, { 'Content-Length': DATA.length }); return res.end(DATA);
  }
  if (!m) { res.writeHead(200, { 'Content-Length': DATA.length }); return res.end(DATA); }
  const a = +m[1], b = Math.min(+m[2], DATA.length - 1), body = DATA.subarray(a, b + 1);
  if (dropNext && a === dropNext.at) {
    dropNext = null;
    res.writeHead(206, { 'Content-Length': body.length });
    res.write(body.subarray(0, Math.floor(body.length / 2)));
    setTimeout(() => res.socket && res.socket.destroy(), 20);
    return;
  }
  res.writeHead(206, { 'Content-Length': body.length, 'Content-Range': `bytes ${a}-${b}/${DATA.length}` });
  res.end(body);
});

const nodeFetch = (url, opts) => fetch(url, opts);
const base = () => `http://127.0.0.1:${server.address().port}`;
const manifest = (path, sha = SHA) => ({ id: 'test', files: [{ name: 'model.bin', url: base() + path, size: SIZE, sha256: sha }] });
const noSleep = async () => {};

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));

  // 1) SHA-256 incremental equals node crypto on many lengths (edge cases around 55/56/64 bytes)
  let shaOk = true;
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 4096 + 7]) {
    const d = crypto.randomBytes(n);
    const h = new MS.Sha256();
    for (let i = 0; i < d.length; i += 37) h.update(d.subarray(i, i + 37));
    if (h.hex() !== crypto.createHash('sha256').update(d).digest('hex')) shaOk = false;
  }
  ok(shaOk, 'incremental SHA-256 matches node crypto for lengths 0..4103 (chunked updates)');

  // 2) Fresh download, verified, nothing kept in memory as one blob
  let store = MS.createMemoryStorage();
  requests = [];
  let lastProg = null;
  await MS.ensureModel(manifest('/model.bin'), store, { fetch: nodeFetch, sleep: noSleep, onProgress: p => lastProg = p });
  const meta = await store.get('meta:model.bin');
  ok(meta && meta.verified === true, 'fresh download verified against SHA-256');
  ok(requests.length === 3, `3 Range requests for 3 chunks (got ${requests.length}: ${requests.join(' | ')})`);
  ok(lastProg && lastProg.percent === 100 && lastProg.remainingBytes === 0, 'progress reports 100% and 0 remaining at the end');

  // 3) Second run: no network at all
  requests = [];
  await MS.ensureModel(manifest('/model.bin'), store, { fetch: nodeFetch, sleep: noSleep });
  ok(requests.length === 0, 'already-verified model is not downloaded again');

  // 4) Interrupted connection in the middle, then resume from the last saved chunk
  store = MS.createMemoryStorage(); requests = [];
  dropNext = { at: 4 * 1024 * 1024 };
  await MS.ensureModel(manifest('/model.bin'), store, { fetch: nodeFetch, sleep: noSleep });
  ok(requests.indexOf('bytes=4194304-8388607') !== -1 && requests.filter(r => r === 'bytes=4194304-8388607').length === 2, 'interrupted chunk is retried (same Range requested twice)');
  ok((await store.get('meta:model.bin')).verified === true, 'file verified after a dropped connection');

  // 5) Crash/close after 2 chunks saved, then restart: resumes at chunk 2, not from zero
  store = MS.createMemoryStorage(); requests = [];
  let calls = 0, down = true;
  const crashingFetch = async (url, o) => {
    calls++;
    if (down && calls > 2) throw new TypeError('network down'); // network stays down after chunk 2
    return nodeFetch(url, o);
  };
  let threw = false;
  try { await MS.ensureModel(manifest('/model.bin'), store, { fetch: crashingFetch, sleep: noSleep }); } catch (e) { threw = true; }
  ok(threw === true, 'after persistent network failure ensureModel throws a retryable error');
  down = false;
  const partial = await store.get('meta:model.bin');
  ok(partial.done === 2 && partial.verified === false, `partial state saved: ${partial.done} of ${partial.nChunks} chunks`);
  requests = [];
  await MS.ensureModel(manifest('/model.bin'), store, { fetch: nodeFetch, sleep: noSleep });
  ok(requests.length === 1 && requests[0] === 'bytes=8388608-' + (SIZE - 1), `resumes from last saved chunk: ${requests[0]}`);
  ok((await store.get('meta:model.bin')).verified === true, 'resumed download verifies');

  // 6) Wrong expected hash: file is rejected as fatal and its chunks are deleted
  store = MS.createMemoryStorage();
  let fatal = null;
  try { await MS.ensureModel(manifest('/model.bin', '00'.repeat(32)), store, { fetch: nodeFetch, sleep: noSleep }); } catch (e) { fatal = e; }
  ok(fatal && fatal.fatal === true && /SHA256/.test(fatal.message), 'hash mismatch is rejected and reported as fatal');
  ok((await store.get('c:model.bin:0')) === undefined, 'rejected file chunks are removed from storage');

  // 7) Server ignores Range (200 with full body): file is restarted, not corrupted
  store = MS.createMemoryStorage();
  // force a second chunk request to be answered with a full 200 response
  let n = 0;
  const noRangeFetch = async (url, o) => { n++; if (n === 2) return nodeFetch(base() + '/no-range', {}); return nodeFetch(url, o); };
  let r7 = null;
  try { r7 = await MS.ensureModel(manifest('/model.bin'), store, { fetch: noRangeFetch, sleep: noSleep }); } catch (e) { r7 = e; }
  ok(r7 && r7.ok === true || (r7 && r7.fatal), `server ignoring Range does not silently corrupt the file (${r7 && (r7.ok ? 'verified' : 'rejected: ' + r7.message)})`);

  // 8) openFile refuses an unverified model (engine cannot run before download completes)
  store = MS.createMemoryStorage();
  let refused = false;
  try { await MS.openFile('model.bin', store); } catch (e) { refused = true; }
  ok(refused, 'engine cannot open a model that is not downloaded and verified');

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
