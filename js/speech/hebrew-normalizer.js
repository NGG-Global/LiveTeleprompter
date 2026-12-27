/**
 * Hebrew text normalizer & script indexer for voice-following alignment.
 * Keeps original visual text untouched while generating normalized matching units
 * with reliable mapping back to rendered tokens.
 */

import {
  STOP_WORDS,
  EXACT_ABBREVIATIONS,
  SINGLE_PREFIXES,
  DOUBLE_PREFIXES,
  getSpellingVariants
} from "./hebrew-dictionary.js";
import { expandNumericToken } from "./hebrew-numbers.js";

// Hebrew cantillation marks (\u0591-\u05AF) and niqqud vowel points (excluding \u05BE maqaf!)
const NIQQUD_RE = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;

// Quotes & dashes normalization
const GERSHAYIM_RE = /[״""„‟]/g;
const GERESH_RE = /[׳''`´]/g;
const DASH_RE = /[־–—―-]/;

// Edge punctuation to trim (preserving internal quotes/dashes for abbreviation & number matching)
const LEADING_PUNCT_RE = /^[\s.,!?;:()\[\]{}<>…«»"“”„‟'‘’`´•·—–־-]+/;
const TRAILING_PUNCT_RE = /[\s.,!?;:()\[\]{}<>…«»•·—–־-]+$/;

/**
 * Strips Hebrew niqqud and cantillation marks.
 */
export function stripNiqqud(text) {
  return String(text || "").replace(NIQQUD_RE, "");
}

/**
 * Normalizes quote characters and Hebrew geresh/gershayim to ASCII ' and ".
 */
export function normalizeQuotes(text) {
  return String(text || "")
    .replace(GERSHAYIM_RE, '"')
    .replace(GERESH_RE, "'");
}

/**
 * Produces a single clean normalized word (Hebrew letters, Latin lowercase, digits only).
 */
export function normalizeSingleWord(word) {
  return stripNiqqud(word)
    .toLowerCase()
    .replace(GERSHAYIM_RE, "")
    .replace(GERESH_RE, "")
    .replace(/[^a-z0-9\u05D0-\u05EA]/g, "");
}

/**
 * Normalizes a full Hebrew/mixed phrase into an array of clean normalized words.
 * Used for incoming ASR transcripts and comparisons.
 */
export function normalizePhraseToWords(text) {
  if (!text || typeof text !== "string") return [];
  const cleaned = normalizeQuotes(stripNiqqud(text)).trim();
  if (!cleaned) return [];

  const rawParts = cleaned.split(/\s+/);
  const words = [];

  for (const rawPart of rawParts) {
    const trimmed = rawPart.replace(LEADING_PUNCT_RE, "").replace(TRAILING_PUNCT_RE, "");
    if (!trimmed) continue;

    // Check exact abbreviations first (e.g. ארה"ב, פרופ')
    const abbrKey = trimmed.replace(/^["']+/, "").replace(/[.,!?;:]+$/, "");
    if (EXACT_ABBREVIATIONS[abbrKey]) {
      // Keep canonical normalized form (first expansion is full spoken, or keep normalized acronym)
      const norm = normalizeSingleWord(abbrKey);
      if (norm) words.push(norm);
      continue;
    }

    // Split hyphenated/maqaf words (e.g. בית־הספר -> בית, הספר; ב־1969 -> ב1969 or split)
    if (DASH_RE.test(trimmed)) {
      const subParts = trimmed.split(DASH_RE).filter(Boolean);
      // Special case: Hebrew prefix + number like ב־1969 -> keep together so matcher handles both
      if (subParts.length === 2 && /^[בלמכהשו]{1,2}$/.test(subParts[0]) && /^\d+$/.test(subParts[1])) {
        words.push(`${subParts[0]}${subParts[1]}`);
      } else {
        for (const sp of subParts) {
          const nw = normalizeSingleWord(sp);
          if (nw) words.push(nw);
        }
      }
      continue;
    }

    const nw = normalizeSingleWord(trimmed);
    if (nw) words.push(nw);
  }

  return words;
}

/**
 * Expands a single rendered script token into weighted normalized variant word-sequences.
 * Always preserves the exact normalized form at highest weight (1.0).
 */
export function expandTokenVariants(rawToken) {
  const original = String(rawToken || "");
  const stripped = normalizeQuotes(stripNiqqud(original));
  const core = stripped
    .replace(/^[\s.,!?;:()\[\]{}<>…«»—–־-]+/, "")
    .replace(/[\s.,!?;:()\[\]{}<>…«»—–־-]+$/, "");

  const variants = [];
  const seen = new Set();

  const addVariant = (words, weight, kind) => {
    const cleaned = words.map(normalizeSingleWord).filter(Boolean);
    if (cleaned.length === 0) return;
    const key = cleaned.join(" ");
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ words: cleaned, weight, kind });
  };

  if (!core) {
    return {
      raw: original,
      canonical: "",
      primaryWords: [],
      variants: [],
      isStopWord: true
    };
  }

  // 1. Check exact abbreviation map (with normalized " and ')
  const abbrCandidate = core.replace(/^["']+/, "");
  const abbrWithoutTrailingQuote = abbrCandidate.replace(/"+$/, "");
  const exactAbbr = EXACT_ABBREVIATIONS[abbrCandidate] || EXACT_ABBREVIATIONS[abbrWithoutTrailingQuote];

  // Check if a Hebrew prefix precedes a known abbreviation (e.g., בארה"ב already in map, or לאו"ם)
  let prefixedAbbr = null;
  if (!exactAbbr && abbrCandidate.length >= 4 && /^[בלמכהשו]/.test(abbrCandidate)) {
    const p = abbrCandidate[0];
    const rest = abbrCandidate.slice(1);
    const restHit = EXACT_ABBREVIATIONS[rest];
    if (restHit) {
      prefixedAbbr = restHit.map((seq) => {
        const copy = [...seq];
        copy[0] = `${p}${copy[0]}`;
        return copy;
      });
    }
  }

  // 2. Check numeric / year / date / percentage expansions
  const numericSeqs = expandNumericToken(core);

  // 3. Primary canonical form
  const hasDash = DASH_RE.test(core);
  if (hasDash) {
    const parts = core.split(DASH_RE).map(normalizeSingleWord).filter(Boolean);
    if (parts.length > 0) {
      addVariant(parts, 1.0, "exact-hyphen");
      if (parts.length === 2) {
        addVariant([parts.join("")], 0.92, "joined-hyphen");
      }
    }
  } else {
    const canonicalSingle = normalizeSingleWord(core);
    if (canonicalSingle) {
      addVariant([canonicalSingle], 1.0, "exact");
    }
  }

  // Add abbreviation expansions
  if (exactAbbr) {
    for (const seq of exactAbbr) {
      addVariant(seq, 0.98, "abbreviation");
    }
  }
  if (prefixedAbbr) {
    for (const seq of prefixedAbbr) {
      addVariant(seq, 0.96, "prefixed-abbreviation");
    }
  }

  // Add numeric spoken expansions
  if (numericSeqs.length > 0) {
    for (const seq of numericSeqs) {
      addVariant(seq, 0.98, "number");
    }
  }

  // Add spelling variations & conservative prefix alternatives on single Hebrew words
  const primaryWords = variants[0] ? variants[0].words : [];
  if (primaryWords.length === 1 && /^[\u05D0-\u05EA]+$/.test(primaryWords[0])) {
    const w = primaryWords[0];

    for (const sv of getSpellingVariants(w)) {
      addVariant([sv], 0.95, "spelling");
    }

    // Conservative single-prefix stripping (only when stem >= 3 chars)
    if (w.length >= 4 && SINGLE_PREFIXES.includes(w[0])) {
      const stem = w.slice(1);
      addVariant([stem], 0.82, "prefix-stripped");
      for (const sv of getSpellingVariants(stem)) {
        addVariant([sv], 0.8, "prefix-spelling");
      }
    }

    // Conservative double-prefix stripping (only when stem >= 3 chars)
    if (w.length >= 5) {
      const p2 = w.slice(0, 2);
      if (DOUBLE_PREFIXES.includes(p2)) {
        addVariant([w.slice(2)], 0.78, "double-prefix-stripped");
      }
    }
  }

  const canonical = primaryWords.join(" ");
  const isStopWord =
    primaryWords.length === 1 &&
    (STOP_WORDS.has(primaryWords[0]) || primaryWords[0].length <= 1);

  return {
    raw: original,
    canonical,
    primaryWords,
    variants,
    isStopWord
  };
}

/**
 * Builds a pre-indexed script model from rendered tokens (array of strings or { text, index }).
 * Maintains exact 1:1 mapping from index back to rendered token index, IDF weights,
 * and an inverted word index for fast recovery on very large scripts (10,000+ words).
 */
export function buildScriptIndex(tokens) {
  const items = [];
  const docFreq = new Map();
  const invertedIndex = new Map();

  for (let i = 0; i < tokens.length; i++) {
    const raw = typeof tokens[i] === "string" ? tokens[i] : tokens[i].text;
    const tokenIndex = typeof tokens[i] === "string" ? i : (tokens[i].index ?? i);
    const expanded = expandTokenVariants(raw);

    const item = {
      tokenIndex,
      ...expanded,
      idfWeight: 1.0
    };
    items.push(item);

    // Count document frequency across primary words
    const seenWordsInToken = new Set();
    for (const v of item.variants) {
      // Index only high-weight variants into inverted index (not aggressively stripped stems)
      const indexable = v.weight >= 0.9;
      for (const w of v.words) {
        if (!seenWordsInToken.has(w)) {
          seenWordsInToken.add(w);
          docFreq.set(w, (docFreq.get(w) || 0) + 1);
        }
        if (indexable && !STOP_WORDS.has(w) && w.length >= 2) {
          let list = invertedIndex.get(w);
          if (!list) {
            list = [];
            invertedIndex.set(w, list);
          }
          if (list[list.length - 1] !== tokenIndex) {
            list.push(tokenIndex);
          }
        }
      }
    }
  }

  // Compute informativeness (IDF) weight for each token
  const total = Math.max(1, items.length);
  for (const item of items) {
    if (item.primaryWords.length === 0) {
      item.idfWeight = 0.1;
      continue;
    }
    if (item.isStopWord) {
      item.idfWeight = 0.28;
      continue;
    }
    const primary = item.primaryWords[0];
    const freq = docFreq.get(primary) || 1;
    // Smooth IDF bounded between 0.55 and 1.45
    const rawIdf = Math.log((total + 1) / (freq + 0.5)) / Math.log(total + 2);
    // Longer distinctive words and numbers carry slightly higher informativeness
    const lengthBonus = primary.length >= 5 || /\d/.test(primary) ? 0.15 : 0;
    item.idfWeight = Math.max(0.55, Math.min(1.45, 0.65 + rawIdf * 0.7 + lengthBonus));
  }

  return {
    items,
    length: items.length,
    invertedIndex,
    docFreq
  };
}

/**
 * Normalizes a transcript while also expanding any numeric tokens that Web Speech API
 * might emit as digits (e.g. "1969" or "21") or acronyms, returning clean word tokens.
 */
export function normalizeSpokenTranscript(transcript) {
  return normalizePhraseToWords(transcript);
}
