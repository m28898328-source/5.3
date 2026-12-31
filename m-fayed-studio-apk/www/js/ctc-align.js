/* Forced alignment over CTC posteriors (wav2vec2-style, blank = 0, one frame per 20 ms).
 * Input : logp  = array of T frames, each a Float32Array/Array of C log-probabilities
 *         labels = token ids of the KNOWN text (no blanks), e.g. characters of a Quran ayah
 * Output: frame path via Viterbi over the blank-extended label sequence, then per-token spans.
 * Nothing here distributes time evenly: boundaries come only from the acoustic posteriors. */
(function (root) {
  'use strict';
  var BLANK = 0;
  var FRAME_SEC = 0.02;

  function extend(labels) {
    var S = 2 * labels.length + 1, ext = new Int32Array(S);
    for (var s = 0; s < S; s++) ext[s] = (s & 1) ? labels[(s - 1) >> 1] : BLANK;
    return ext;
  }

  // Returns { path: Int32Array(T) of extended-state index, score, tokens:[{start,end,conf}] } or null if impossible.
  function align(logp, labels, opts) {
    opts = opts || {};
    var T = logp.length, L = labels.length;
    if (!T || !L) return null;
    var ext = extend(labels), S = ext.length;
    var NEG = -Infinity;
    var dp = new Float64Array(S), nd = new Float64Array(S);
    var bp = new Int32Array(T * S);
    // minimum frames needed: L plus one blank between each pair of identical neighbours
    var need = L; for (var j = 1; j < L; j++) if (labels[j] === labels[j - 1]) need++;
    if (T < need) return null;
    for (var s0 = 0; s0 < S; s0++) dp[s0] = NEG;
    dp[0] = logp[0][BLANK];
    if (S > 1) dp[1] = logp[0][ext[1]];
    for (var t = 1; t < T; t++) {
      var row = logp[t];
      for (var s = 0; s < S; s++) {
        var best = dp[s], from = s;
        if (s >= 1 && dp[s - 1] > best) { best = dp[s - 1]; from = s - 1; }
        if (s >= 2 && ext[s] !== BLANK && ext[s] !== ext[s - 2] && dp[s - 2] > best) { best = dp[s - 2]; from = s - 2; }
        nd[s] = best === NEG ? NEG : best + row[ext[s]];
        bp[t * S + s] = from;
      }
      var tmp = dp; dp = nd; nd = tmp;
    }
    var endS = dp[S - 1] >= (S > 1 ? dp[S - 2] : NEG) ? S - 1 : S - 2;
    var score = dp[endS];
    if (score === NEG || endS < 0) return null;
    var path = new Int32Array(T), cur = endS;
    for (var tt = T - 1; tt >= 0; tt--) { path[tt] = cur; cur = bp[tt * S + cur]; }
    // per-token spans: frames whose state is the token's label state (odd index)
    var tokens = [];
    for (var k = 0; k < L; k++) {
      var st = 2 * k + 1, a = -1, b = -1, psum = 0, pn = 0;
      for (var f = 0; f < T; f++) {
        if (path[f] === st) {
          if (a < 0) a = f;
          b = f;
          psum += Math.exp(logp[f][labels[k]]); pn++;
        }
      }
      if (a < 0) { tokens.push({ start: null, end: null, conf: 0, missing: true }); continue; }
      tokens.push({ start: +(a * FRAME_SEC).toFixed(3), end: +((b + 1) * FRAME_SEC).toFixed(3), conf: +(psum / pn).toFixed(3) });
    }
    return { path: path, score: score, tokens: tokens, frameSec: FRAME_SEC, T: T };
  }

  // Groups token spans into word spans. wordIds[i] = word index of token i (non-decreasing, from the Quran text).
  // A word is never given a time that does not come from its own tokens; a word missing a token is flagged.
  function wordSpans(res, wordIds, confMin) {
    confMin = confMin == null ? 0.3 : confMin;
    var out = [];
    var i = 0;
    while (i < wordIds.length) {
      var w = wordIds[i], j = i, st = null, en = null, minC = 1, miss = false;
      if (w < 0) { i++; continue; } // word-delimiter / unknown-only tokens belong to no word
      while (j < wordIds.length && wordIds[j] === w) {
        var tk = res.tokens[j];
        if (tk.missing) miss = true;
        else {
          if (st === null || tk.start < st) st = tk.start;
          if (en === null || tk.end > en) en = tk.end;
          if (tk.conf < minC) minC = tk.conf;
        }
        j++;
      }
      out.push({ word: w, start: st, end: en, conf: miss ? 0 : minC, uncertain: miss || minC < confMin || st === null || en === null || en <= st });
      i = j;
    }
    return out;
  }

  var api = { align: align, wordSpans: wordSpans, extend: extend, FRAME_SEC: FRAME_SEC, BLANK: BLANK };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CTCAlign = api;
})(typeof self !== 'undefined' ? self : this);
