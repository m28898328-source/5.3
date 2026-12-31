/* Runs parseh/aligner-ar (wav2vec2 CTC, ONNX int8) on a known Quran segment and returns word spans.
 * Contract taken from the model's own meta.json (verified against the publisher's files):
 *   input  "input_values" float32 [1, N]  16 kHz mono, zero-mean unit-variance per utterance, N >= 400
 *   output "logits"       float32 [1, T, 51], T = floor((N - 400) / 320) + 1  (one frame = 20 ms)
 *   blank = <pad> = id 0; "|" = word delimiter (id 4); vocab.json maps characters to ids.
 * The text is the Quran text from the app's own mushaf (no second Quran database).
 * Nothing here is enabled in the app yet: it is only reachable through this module. */
(function (root) {
  'use strict';
  var CA = (typeof module === 'object' && module.exports) ? require('./ctc-align.js') : root.CTCAlign;
  var FRAME = 320, WIN = 400, DELIM = '|';

  // Quran-specific marks that the model's vocabulary does not contain, mapped to the closest letter.
  var MAP = { '\u0671': 'ا', '\u0670': 'ا', '\u06E5': 'و', '\u06E6': 'ي', '\u0640': '' };

  // Characters that are written in the Mushaf but are not spoken as a separate unit (stop signs, pause marks, small marks).
  function isSkippable(c) {
    var cp = c.codePointAt(0);
    return (cp >= 0x06D6 && cp <= 0x06ED && cp !== 0x06E5 && cp !== 0x06E6) || (cp >= 0x0653 && cp <= 0x0656) || cp === 0x0615 || cp === 0xFEFF;
  }

  // Encodes one ayah (or any Arabic text) to CTC labels with word ids.
  // Returns { labels:[ids], wordIds:[word index or -1], words:[word strings], skipped:[chars not in vocab] }
  function encodeText(text, vocab, opts) {
    var stripMarks = !!(opts && opts.stripMarks);
    var words = String(text).normalize('NFC').split(/\s+/).filter(Boolean);
    var labels = [], wordIds = [], skipped = [], outWords = [];
    words.forEach(function (w, wi) {
      if (wi > 0 && labels.length) { labels.push(vocab[DELIM]); wordIds.push(-1); }
      var kept = '';
      for (var ch of w) {
        if (isSkippable(ch)) continue;
        if (stripMarks && /\p{Mn}/u.test(ch)) continue; // experiment: align base letters only (no harakat)
        var c = Object.prototype.hasOwnProperty.call(MAP, ch) ? MAP[ch] : ch;
        if (!c) continue;
        for (var cc of c) {
          if (vocab[cc] !== undefined) { labels.push(vocab[cc]); wordIds.push(outWords.length); kept += cc; }
          else skipped.push(cc);
        }
      }
      outWords.push({ text: w, kept: kept });
    });
    return { labels: labels, wordIds: wordIds, words: outWords, skipped: skipped };
  }

  function normalizeAudio(x) {
    var n = x.length, mean = 0, i;
    for (i = 0; i < n; i++) mean += x[i];
    mean /= n || 1;
    var v = 0;
    for (i = 0; i < n; i++) { var d = x[i] - mean; v += d * d; }
    v /= n || 1;
    var sd = Math.sqrt(v + 1e-7), out = new Float32Array(n);
    for (i = 0; i < n; i++) out[i] = (x[i] - mean) / sd;
    return out;
  }

  function logSoftmaxFrames(flat, T, V) {
    var rows = new Array(T);
    for (var t = 0; t < T; t++) {
      var o = t * V, m = -Infinity, i;
      for (i = 0; i < V; i++) if (flat[o + i] > m) m = flat[o + i];
      var s = 0;
      for (i = 0; i < V; i++) s += Math.exp(flat[o + i] - m);
      var lse = m + Math.log(s), r = new Float32Array(V);
      for (i = 0; i < V; i++) r[i] = flat[o + i] - lse;
      rows[t] = r;
    }
    return rows;
  }

  // session: onnxruntime InferenceSession (already loaded); ort: the onnxruntime module (for Tensor)
  // samples: Float32Array 16 kHz mono of the segment; text: Quran text of the segment; vocab: parsed vocab.json
  // offsetSec: absolute time of samples[0] in the recording (keeps the original timeline)
  async function alignSegment(opts) {
    var s = opts.samples, vocab = opts.vocab, offset = opts.offsetSec || 0;
    if (!s || s.length < WIN) throw new Error('المقطع أقصر من الحد الأدنى للنموذج (400 عينة)');
    var enc = encodeText(opts.text, vocab, { stripMarks: !!opts.stripMarks });
    if (!enc.labels.length) throw new Error('لا توجد حروف قابلة للمحاذاة في النص');
    var x = normalizeAudio(s);
    var feeds = { input_values: new opts.ort.Tensor('float32', x, [1, x.length]) };
    var out = await opts.session.run(feeds);
    var lg = out.logits, dims = lg.dims, T = dims[1], V = dims[2];
    var expectT = Math.floor((x.length - WIN) / FRAME) + 1;
    if (V !== 51) throw new Error('عدد مخرجات النموذج غير متوقع: ' + V);
    if (T !== expectT) throw new Error('عدد الإطارات غير متوقع: ' + T + ' بدل ' + expectT);
    var logp = logSoftmaxFrames(lg.data, T, V);
    var res = CA.align(logp, enc.labels);
    if (!res) return { ok: false, reason: 'النص أطول من عدد الإطارات الممكنة في هذا المقطع', words: [], frames: T };
    var ws = CA.wordSpans(res, enc.wordIds, opts.confMin == null ? 0.3 : opts.confMin);
    var words = ws.map(function (w) {
      var src = enc.words[w.word] || { text: '' };
      return { idx: w.word, text: src.text, start: w.start == null ? null : +(w.start + offset).toFixed(3), end: w.end == null ? null : +(w.end + offset).toFixed(3), conf: w.conf, uncertain: !!w.uncertain };
    });
    return { ok: true, words: words, frames: T, skipped: enc.skipped, score: res.score };
  }

  var api = { encodeText: encodeText, normalizeAudio: normalizeAudio, logSoftmaxFrames: logSoftmaxFrames, alignSegment: alignSegment, FRAME: FRAME, WIN: WIN };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CTCRunner = api;
})(typeof self !== 'undefined' ? self : this);
