/**
 * Local fuzzy sequence alignment matcher for Hebrew voice tracking.
 * Pure, DOM-independent, bounded dynamic programming (Smith-Waterman inspired)
 * operating only on an active search window or targeted inverted-index recovery windows.
 */

import { arePhoneticallyClose, SINGLE_PREFIXES, STOP_WORDS } from "./hebrew-dictionary.js";
import { expandNumericToken } from "./hebrew-numbers.js";

const _simPrev = new Float32Array(128);
const _simCurr = new Float32Array(128);

/**
 * Computes Hebrew-aware fuzzy similarity in [0, 1] between two normalized words.
 * Uses phonetic-weighted Levenshtein distance (lower cost for ט/ת, כ/ק, א/ע/ה, ס/ש, final letters).
 */
export function hebrewWordSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const la = a.length;
  const lb = b.length;
  const maxLen = Math.max(la, lb);
  if (maxLen === 0) return 1;

  // Quick reject when length ratio makes >= 0.65 similarity impossible
  if (Math.abs(la - lb) > Math.ceil(maxLen * 0.4)) return 0;

  const prev = lb < 128 ? _simPrev : new Float32Array(lb + 1);
  const curr = lb < 128 ? _simCurr : new Float32Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      const cb = b[j - 1];
      let subCost = 1.0;
      if (ca === cb) {
        subCost = 0;
      } else if (arePhoneticallyClose(ca, cb)) {
        subCost = 0.35;
      }
      const del = prev[j] + 1.0;
      const ins = curr[j - 1] + 1.0;
      const sub = prev[j - 1] + subCost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }

  const dist = prev[lb];
  return Math.max(0, 1 - dist / maxLen);
}

/**
 * Matches a single spoken word against a single normalized variant word.
 */
function matchSingleWord(spokenWord, variantWord) {
  if (!spokenWord || !variantWord) return 0;
  if (spokenWord === variantWord) return 1.0;

  // Prefix tolerance on spoken word (e.g., speaker said "והירח", script has "ירח")
  if (spokenWord.length >= 4 && SINGLE_PREFIXES.includes(spokenWord[0])) {
    if (spokenWord.slice(1) === variantWord) return 0.84;
  }
  if (variantWord.length >= 4 && SINGLE_PREFIXES.includes(variantWord[0])) {
    if (spokenWord === variantWord.slice(1)) return 0.84;
  }

  // Require length >= 3 for fuzzy character matching (avoid 2-letter false matches like של/על)
  const minLen = spokenWord.length < variantWord.length ? spokenWord.length : variantWord.length;
  if (minLen < 3) return 0;

  // Don't fuzzy-match pure digits against unrelated digits
  if (/^\d+$/.test(spokenWord) && /^\d+$/.test(variantWord)) {
    return 0;
  }

  const sim = hebrewWordSimilarity(spokenWord, variantWord);
  const threshold = minLen >= 6 ? 0.68 : 0.74;
  if (sim >= threshold) {
    return sim * 0.94;
  }
  return 0;
}

/**
 * Evaluates how well script token `item` matches a contiguous slice of `spokenWords`
 * ENDING at `spokenEndIdx` (1-based exclusive end, i.e., `spokenWords[end - k .. end - 1]`).
 * Supports 1-to-1 and 1-to-many (e.g., script "1969" vs spoken "אלף תשע מאות שישים ותשע").
 * Returns { score, consumed } or null if no match.
 */
export function matchScriptItemEndingAt(item, spokenWords, spokenEndIdx) {
  if (!item || !item.variants || item.variants.length === 0 || spokenEndIdx <= 0) {
    return null;
  }

  // Fast path: exact match on primary single word
  const lastSpoken = spokenWords[spokenEndIdx - 1];
  if (item.primaryWords.length === 1 && item.primaryWords[0] === lastSpoken) {
    return { score: 1.0, consumed: 1, matchedSpoken: lastSpoken };
  }

  let best = null;

  for (const variant of item.variants) {
    const k = variant.words.length;
    if (k === 0 || k > spokenEndIdx) continue;

    if (k === 1) {
      let sim = matchSingleWord(lastSpoken, variant.words[0]);

      // Reverse numeric direction: spoken has digits ("30") and script has Hebrew ("שלושים")
      if (sim === 0 && /^\d+$/.test(lastSpoken)) {
        const spokenNumSeqs = expandNumericToken(lastSpoken);
        for (const seq of spokenNumSeqs) {
          if (seq.length === 1) {
            const rSim = matchSingleWord(seq[0], variant.words[0]);
            if (rSim > sim) sim = rSim * 0.96;
          }
        }
      }

      if (sim > 0) {
        const weighted = sim * variant.weight;
        if (!best || weighted > best.score) {
          best = { score: weighted, consumed: 1, matchedSpoken: lastSpoken };
          if (weighted >= 0.99) return best;
        }
      }
    } else {
      // Multi-word variant (e.g. year "1969" -> ["אלף", "תשע", "מאות", "שישים", "ותשע"] or "בית־הספר" -> ["בית", "הספר"])
      let sumSim = 0;
      let allMatched = true;
      for (let m = 0; m < k; m++) {
        const sWord = spokenWords[spokenEndIdx - k + m];
        const vWord = variant.words[m];
        const wSim = matchSingleWord(sWord, vWord);
        if (wSim < 0.72) {
          allMatched = false;
          break;
        }
        sumSim += wSim;
      }
      if (allMatched) {
        const avgSim = (sumSim / k) * variant.weight;
        if (!best || avgSim > best.score || (avgSim === best.score && k > best.consumed)) {
          best = {
            score: avgSim,
            consumed: k,
            matchedSpoken: spokenWords.slice(spokenEndIdx - k, spokenEndIdx).join(" ")
          };
        }
      }
    }
  }

  return best;
}

/**
 * Runs bounded local fuzzy sequence alignment between `spokenWords` and
 * `scriptIndex.items[windowStart .. windowEnd]`.
 *
 * Returns ranked candidates with full diagnostics for the tracker and debug panel.
 */
export function alignWindow(scriptIndex, spokenWords, options = {}) {
  const {
    windowStart = 0,
    windowEnd = Math.min(scriptIndex.length - 1, 30),
    anchorCursor = -1,
    maxEndTailSkip = 2
  } = options;

  const M = spokenWords.length;
  if (M === 0 || scriptIndex.length === 0 || windowStart > windowEnd) {
    return { best: null, alternative: null, windowStart, windowEnd };
  }

  const start = Math.max(0, windowStart);
  const end = Math.min(scriptIndex.length - 1, windowEnd);
  const W = end - start + 1;
  if (W <= 0) {
    return { best: null, alternative: null, windowStart: start, windowEnd: end };
  }

  const cols = M + 1;
  const dp = new Float32Array((W + 1) * cols);
  // Backpointer encoding: 0=stop, 1=match, 2=delete(skip script), 3=insert(extra spoken)
  const op = new Uint8Array((W + 1) * cols);
  const consumedArr = new Uint8Array((W + 1) * cols);
  const simArr = new Float32Array((W + 1) * cols);

  const SKIP_SCRIPT_BASE = 0.56;
  const EXTRA_SPOKEN_PENALTY = 0.48;
  const CONSECUTIVE_BONUS = 0.16;

  for (let i = 1; i <= W; i++) {
    const item = scriptIndex.items[start + i - 1];
    const delPenalty = SKIP_SCRIPT_BASE * (0.45 + 0.55 * item.idfWeight);

    for (let j = 1; j <= M; j++) {
      const idx = i * cols + j;
      let bestVal = 0;
      let bestOp = 0;
      let bestConsumed = 0;
      let bestSim = 0;

      // Option A: Match script item against spokenWords ending at j
      const mRes = matchScriptItemEndingAt(item, spokenWords, j);
      if (mRes) {
        const prevIdx = (i - 1) * cols + (j - mRes.consumed);
        const prevScore = dp[prevIdx];
        const prevWasMatch = op[prevIdx] === 1;
        const multiBonus = mRes.consumed > 1 ? 1 + 0.35 * (mRes.consumed - 1) : 1;
        const gain =
          mRes.score * (0.4 + 0.6 * item.idfWeight) * multiBonus +
          (prevWasMatch ? CONSECUTIVE_BONUS : 0);
        const val = prevScore + gain;
        if (val > bestVal) {
          bestVal = val;
          bestOp = 1;
          bestConsumed = mRes.consumed;
          bestSim = mRes.score;
        }
      }

      // Option B: Delete (skip script token)
      const delVal = dp[(i - 1) * cols + j] - delPenalty;
      if (delVal > bestVal) {
        bestVal = delVal;
        bestOp = 2;
      }

      // Option C: Insert (extra spoken word)
      const insVal = dp[i * cols + (j - 1)] - EXTRA_SPOKEN_PENALTY;
      if (insVal > bestVal) {
        bestVal = insVal;
        bestOp = 3;
      }

      dp[idx] = bestVal;
      op[idx] = bestOp;
      consumedArr[idx] = bestConsumed;
      simArr[idx] = bestSim;
    }
  }

  // Extract best candidate per script end position (restricting to matches ending near recent spoken tail)
  const minEndJ = Math.max(1, M - maxEndTailSkip);
  const expectedNext = anchorCursor + 1;
  const rawCandidates = [];

  for (let i = 1; i <= W; i++) {
    let bestJ = -1;
    let bestCellScore = 0;

    for (let j = minEndJ; j <= M; j++) {
      const idx = i * cols + j;
      if (op[idx] !== 1) continue; // Candidate must end on an actual matched token
      const tailPenalty = (M - j) * 0.14;
      const cellScore = dp[idx] - tailPenalty;
      if (cellScore > bestCellScore) {
        bestCellScore = cellScore;
        bestJ = j;
      }
    }

    if (bestJ === -1 || bestCellScore <= 0.2) continue;

    // Backtrack this candidate
    const matchedTokens = [];
    const ignoredSpokenIndices = new Set();
    const matchedSpokenIndices = new Set();
    let ci = i;
    let cj = bestJ;
    let skippedScriptWords = 0;
    let extraSpokenWords = 0;
    let firstTokenIndex = start + i - 1;
    let firstSpokenIdx = bestJ - 1;

    while (ci > 0 && cj > 0) {
      const cIdx = ci * cols + cj;
      const action = op[cIdx];
      if (action === 0) break;

      if (action === 1) {
        const cons = consumedArr[cIdx] || 1;
        const tIdx = start + ci - 1;
        const item = scriptIndex.items[tIdx];
        const sim = simArr[cIdx];
        firstTokenIndex = tIdx;
        firstSpokenIdx = cj - cons;
        for (let s = cj - cons; s < cj; s++) matchedSpokenIndices.add(s);
        matchedTokens.push({
          tokenIndex: tIdx,
          raw: item.raw,
          spoken: spokenWords.slice(cj - cons, cj).join(" "),
          similarity: Number(sim.toFixed(3)),
          idfWeight: Number(item.idfWeight.toFixed(3)),
          informative: !item.isStopWord && item.idfWeight >= 0.55
        });
        ci -= 1;
        cj -= cons;
      } else if (action === 2) {
        skippedScriptWords += 1;
        ci -= 1;
      } else if (action === 3) {
        extraSpokenWords += 1;
        ignoredSpokenIndices.add(cj - 1);
        cj -= 1;
      }
    }

    matchedTokens.reverse();
    if (matchedTokens.length === 0) continue;

    const endTokenIndex = matchedTokens[matchedTokens.length - 1].tokenIndex;
    const startTokenIndex = firstTokenIndex;
    const matchedCount = matchedTokens.length;
    const informativeCount = matchedTokens.filter((t) => t.informative).length;
    const distinctiveScore = matchedTokens.reduce((acc, t) => acc + t.similarity * t.idfWeight, 0);
    const avgSimilarity = matchedTokens.reduce((acc, t) => acc + t.similarity, 0) / matchedCount;
    const spokenSpan = Math.max(1, bestJ - firstSpokenIdx);
    const spokenCoverage = matchedSpokenIndices.size / spokenSpan;
    const distanceFromExpected = startTokenIndex - expectedNext;
    const jumpDistance = endTokenIndex - anchorCursor;

    // Proximity bias: prefer matches starting right after confirmedCursor over distant jumps
    let proximityPenalty = 0;
    if (distanceFromExpected > 0) {
      proximityPenalty = Math.min(1.6, Math.log1p(distanceFromExpected) * 0.34);
    } else if (distanceFromExpected < 0) {
      // Slight penalty for backward repeats so forward continuation wins when tied
      proximityPenalty = Math.min(0.45, Math.abs(distanceFromExpected) * 0.05);
    }

    const adjustedScore = bestCellScore - proximityPenalty;
    const ignoredTokens = [];
    for (let s = 0; s < M; s++) {
      if (!matchedSpokenIndices.has(s)) ignoredTokens.push(spokenWords[s]);
    }

    rawCandidates.push({
      startTokenIndex,
      endTokenIndex,
      matchedTokens,
      ignoredTokens,
      matchedCount,
      informativeCount,
      distinctiveScore: Number(distinctiveScore.toFixed(3)),
      avgSimilarity: Number(avgSimilarity.toFixed(3)),
      skippedScriptWords,
      extraSpokenWords,
      spokenCoverage: Number(spokenCoverage.toFixed(3)),
      distanceFromExpected,
      jumpDistance,
      rawScore: Number(bestCellScore.toFixed(3)),
      adjustedScore: Number(adjustedScore.toFixed(3)),
      endedAtSpokenIndex: bestJ
    });
  }

  if (rawCandidates.length === 0) {
    return { best: null, alternative: null, windowStart: start, windowEnd: end };
  }

  rawCandidates.sort((a, b) => b.adjustedScore - a.adjustedScore);
  const best = rawCandidates[0];
  const alternative =
    rawCandidates.find((c) => Math.abs(c.endTokenIndex - best.endTokenIndex) >= 3) || null;

  return {
    best,
    alternative,
    windowStart: start,
    windowEnd: end
  };
}

/**
 * Fast O(K) inverted-index probe for large-skip recovery without scanning the entire script.
 * Finds narrow candidate windows where >= 3 distinctive words from `spokenWords` co-occur.
 */
export function findRecoveryWindows(scriptIndex, spokenWords, options = {}) {
  const {
    minTokenIndex = 0,
    maxTokenIndex = scriptIndex.length - 1,
    clusterRadius = 12,
    minDistinctHits = 3,
    maxWindows = 3
  } = options;

  const distinctiveSpoken = [...new Set(spokenWords.filter((w) => w.length >= 2 && !STOP_WORDS.has(w)))];
  if (distinctiveSpoken.length < minDistinctHits) return [];

  // Bucket positions into coarse bins of size `clusterRadius`
  const binHits = new Map();
  for (const w of distinctiveSpoken) {
    const positions = scriptIndex.invertedIndex.get(w);
    if (!positions || positions.length === 0 || positions.length > 80) continue;
    const touchedBins = new Set();
    for (const pos of positions) {
      if (pos < minTokenIndex || pos > maxTokenIndex) continue;
      const bin = Math.floor(pos / clusterRadius);
      // Touch bin and adjacent bin to avoid boundary splitting
      for (const b of [bin, bin + 1]) {
        if (touchedBins.has(b)) continue;
        touchedBins.add(b);
        let entry = binHits.get(b);
        if (!entry) {
          entry = { count: 0, minPos: pos, maxPos: pos };
          binHits.set(b, entry);
        }
        entry.count += 1;
        if (pos < entry.minPos) entry.minPos = pos;
        if (pos > entry.maxPos) entry.maxPos = pos;
      }
    }
  }

  const ranked = [...binHits.values()]
    .filter((b) => b.count >= minDistinctHits)
    .sort((a, b) => b.count - a.count || a.minPos - b.minPos);

  const windows = [];
  for (const entry of ranked) {
    const ws = Math.max(minTokenIndex, entry.minPos - 4);
    const we = Math.min(maxTokenIndex, entry.maxPos + 6);
    const overlaps = windows.some((w) => ws <= w.windowEnd && we >= w.windowStart);
    if (!overlaps) {
      windows.push({ windowStart: ws, windowEnd: we, hits: entry.count });
      if (windows.length >= maxWindows) break;
    }
  }

  return windows;
}
