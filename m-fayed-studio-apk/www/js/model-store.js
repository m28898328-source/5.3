/* On-device model store: resumable chunked download, SHA-256 verification, persistent local storage.
 * - Model files are NOT part of the APK; they are fetched on first run from manifest URLs.
 * - Each file is split into chunks saved as they finish, so an interrupted download resumes from the last saved chunk (HTTP Range).
 * - SHA-256 is computed incrementally over the chunks, so a 350-700 MB file is never assembled in memory.
 * - A file is marked verified only after its full hash matches the manifest. Verified files are never downloaded again.
 * Storage is injected: IndexedDB in the app (createIdbStorage), an in-memory map in tests. */
(function (root) {
  'use strict';

  // ---------- incremental SHA-256 (FIPS 180-4) ----------
  var K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function Sha256() {
    this.h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    this.buf = new Uint8Array(64); this.bl = 0; this.total = 0; this.w = new Uint32Array(64);
  }
  Sha256.prototype._block = function (d, o) {
    var w = this.w, h = this.h, i;
    for (i = 0; i < 16; i++) w[i] = (d[o + 4 * i] << 24) | (d[o + 4 * i + 1] << 16) | (d[o + 4 * i + 2] << 8) | d[o + 4 * i + 3];
    for (i = 16; i < 64; i++) {
      var x = w[i - 15], y = w[i - 2];
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    var a = h[0], b = h[1], c = h[2], dd = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (i = 0; i < 64; i++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var ch = (e & f) ^ (~e & g);
      var t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var mj = (a & b) ^ (a & c) ^ (b & c);
      var t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + dd) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  };
  Sha256.prototype.update = function (u8) {
    this.total += u8.length; var i = 0;
    if (this.bl > 0) {
      while (this.bl < 64 && i < u8.length) this.buf[this.bl++] = u8[i++];
      if (this.bl === 64) { this._block(this.buf, 0); this.bl = 0; }
    }
    while (i + 64 <= u8.length) { this._block(u8, i); i += 64; }
    while (i < u8.length) this.buf[this.bl++] = u8[i++];
    return this;
  };
  Sha256.prototype.hex = function () {
    var bits = this.total * 8, padLen = (this.bl < 56 ? 56 : 120) - this.bl;
    var pad = new Uint8Array(padLen + 8); pad[0] = 0x80;
    var hi = Math.floor(bits / 0x100000000), lo = bits >>> 0;
    pad[padLen] = hi >>> 24; pad[padLen + 1] = hi >>> 16; pad[padLen + 2] = hi >>> 8; pad[padLen + 3] = hi;
    pad[padLen + 4] = lo >>> 24; pad[padLen + 5] = lo >>> 16; pad[padLen + 6] = lo >>> 8; pad[padLen + 7] = lo;
    var t = this.total; this.update(pad); this.total = t;
    var out = ''; for (var i = 0; i < 8; i++) out += ('00000000' + (this.h[i] >>> 0).toString(16)).slice(-8);
    return out;
  };

  // ---------- download manager ----------
  var CHUNK = 4 * 1024 * 1024;

  function metaKey(name) { return 'meta:' + name; }
  function chunkKey(name, i) { return 'c:' + name + ':' + i; }

  async function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Downloads and verifies one file. Resumes from saved chunks. Throws on failure after retries.
  async function ensureFile(f, store, opt) {
    var meta = (await store.get(metaKey(f.name))) || null;
    if (meta && meta.verified && meta.size === f.size && meta.sha256 === f.sha256) return { skipped: true };
    if (!meta || meta.sha256 !== f.sha256 || meta.size !== f.size) {
      // different file/version: discard previous chunks
      await clearChunks(f.name, store, meta ? meta.nChunks : 0);
      meta = { name: f.name, size: f.size, sha256: f.sha256, url: f.url, chunkSize: CHUNK, done: 0, nChunks: Math.ceil(f.size / CHUNK), verified: false };
      await store.put(metaKey(f.name), meta);
    }
    var fetchFn = opt.fetch, onProg = opt.onProgress || function () {};
    var retries = 0;
    while (meta.done < meta.nChunks) {
      var start = meta.done * CHUNK, end = Math.min(f.size, start + CHUNK) - 1;
      try {
        var res = await fetchFn(f.url, { headers: { Range: 'bytes=' + start + '-' + end } });
        if (res.status === 200 && start > 0) {
          // server ignored Range: restart this file from zero rather than corrupt it
          await clearChunks(f.name, store, meta.nChunks);
          meta.done = 0; await store.put(metaKey(f.name), meta); continue;
        }
        if (res.status !== 206 && res.status !== 200) throw new Error('HTTP ' + res.status);
        var buf = new Uint8Array(await res.arrayBuffer());
        var want = end - start + 1;
        if (buf.length !== want) throw new Error('short chunk ' + buf.length + '/' + want);
        await store.put(chunkKey(f.name, meta.done), buf);
        meta.done++; await store.put(metaKey(f.name), meta);
        retries = 0;
        onProg({ file: f.name, doneBytes: Math.min(f.size, meta.done * CHUNK), fileSize: f.size });
      } catch (e) {
        if (e && e.fatal) throw e;
        retries++;
        if (retries > 4) { var err = new Error('تعذّر التنزيل: ' + (e && e.message || e)); err.retryable = true; throw err; }
        await (opt.sleep || sleep)(Math.min(8000, 500 * Math.pow(2, retries)));
      }
    }
    return verifyChunks(f, store, meta);
  }

  async function verifyChunks(f, store, meta) {
    // full-file hash, streamed chunk by chunk
    var h = new Sha256();
    for (var i = 0; i < meta.nChunks; i++) {
      var c = await store.get(chunkKey(f.name, i));
      if (!c) { var m = new Error('جزء ناقص: ' + i); m.retryable = true; meta.done = i; await store.put(metaKey(f.name), meta); throw m; }
      h.update(c);
    }
    var got = h.hex();
    if (got !== f.sha256) {
      await clearChunks(f.name, store, meta.nChunks);
      await store.del(metaKey(f.name));
      var bad = new Error('فشل التحقق من SHA256 لـ ' + f.name); bad.fatal = true; bad.expected = f.sha256; bad.got = got; throw bad;
    }
    meta.verified = true; await store.put(metaKey(f.name), meta);
    return { skipped: false };
  }

  // Imports a file the user already has (Blob/File). Same chunking and SHA-256 check as a download.
  // Nothing is uploaded; the chunks are written to local storage and verified before use.
  async function importBlob(blob, f, store, onProgress) {
    if (blob.size !== f.size) { var e = new Error('حجم الملف المختار ' + blob.size + ' لا يطابق المتوقع ' + f.size); e.fatal = true; throw e; }
    await clearChunks(f.name, store, Math.ceil(f.size / CHUNK) + 1);
    var meta = { name: f.name, size: f.size, sha256: f.sha256, url: 'import', chunkSize: CHUNK, done: 0, nChunks: Math.ceil(f.size / CHUNK), verified: false };
    await store.put(metaKey(f.name), meta);
    for (var i = 0; i < meta.nChunks; i++) {
      var a = i * CHUNK, b = Math.min(f.size, a + CHUNK);
      await store.put(chunkKey(f.name, i), new Uint8Array(await blob.slice(a, b).arrayBuffer()));
      meta.done = i + 1; await store.put(metaKey(f.name), meta);
      if (onProgress) onProgress({ file: f.name, doneBytes: b, fileSize: f.size });
    }
    return verifyChunks(f, store, meta);
  }

  async function clearChunks(name, store, n) {
    for (var i = 0; i < n; i++) await store.del(chunkKey(name, i));
  }

  // manifest: { id, files: [{ name, url, size, sha256 }] }
  // Returns when every file is verified. Calling again after success downloads nothing.
  async function ensureModel(manifest, store, opt) {
    opt = opt || {};
    var total = manifest.files.reduce(function (a, f) { return a + f.size; }, 0);
    var progress = {};
    function report(p) {
      if (p) progress[p.file] = p.doneBytes;
      var done = 0; manifest.files.forEach(function (f) { done += Math.min(f.size, progress[f.name] || 0); });
      if (opt.onProgress) opt.onProgress({ totalBytes: total, doneBytes: done, remainingBytes: total - done, percent: total ? Math.floor(100 * done / total) : 0 });
    }
    for (var k = 0; k < manifest.files.length; k++) {
      var f = manifest.files[k];
      var r = await ensureFile(f, store, { fetch: opt.fetch, onProgress: report, sleep: opt.sleep });
      progress[f.name] = f.size; report();
      if (r && r.skipped) continue;
    }
    return { ok: true, totalBytes: total };
  }

  // Assembles nothing: returns the chunk getter used by the aligner (reads one chunk at a time).
  async function openFile(name, store) {
    var meta = await store.get(metaKey(name));
    if (!meta || !meta.verified) throw new Error('الملف غير مكتمل أو غير موثّق: ' + name);
    return {
      size: meta.size, chunkSize: meta.chunkSize, nChunks: meta.nChunks,
      readChunk: function (i) { return store.get(chunkKey(name, i)); }
    };
  }

  // IndexedDB adapter for the app (tests use a Map-based adapter with the same 4 methods).
  function createIdbStorage(dbName) {
    var dbP = null;
    function db() {
      if (dbP) return dbP;
      dbP = new Promise(function (res, rej) {
        var r = indexedDB.open(dbName || 'mfs-models', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      });
      return dbP;
    }
    function tx(mode, fn) {
      return db().then(function (d) {
        return new Promise(function (res, rej) {
          var t = d.transaction('kv', mode), s = t.objectStore('kv'), out;
          var q = fn(s); if (q) q.onsuccess = function () { out = q.result; };
          t.oncomplete = function () { res(out); }; t.onerror = function () { rej(t.error); };
        });
      });
    }
    return {
      get: function (k) { return tx('readonly', function (s) { return s.get(k); }); },
      put: function (k, v) { return tx('readwrite', function (s) { return s.put(v, k); }); },
      del: function (k) { return tx('readwrite', function (s) { s.delete(k); return null; }); }
    };
  }

  function createMemoryStorage() {
    var m = new Map();
    return {
      get: async function (k) { return m.has(k) ? m.get(k) : undefined; },
      put: async function (k, v) { m.set(k, v); },
      del: async function (k) { m.delete(k); }
    };
  }

  var api = { Sha256: Sha256, ensureModel: ensureModel, importBlob: importBlob, openFile: openFile, createIdbStorage: createIdbStorage, createMemoryStorage: createMemoryStorage, CHUNK: CHUNK };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ModelStore = api;
})(typeof self !== 'undefined' ? self : this);
