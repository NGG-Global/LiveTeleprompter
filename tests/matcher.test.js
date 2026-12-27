import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { buildScriptIndex, normalizeSpokenTranscript } from "../js/speech/hebrew-normalizer.js";
import { hebrewWordSimilarity, alignWindow, findRecoveryWindows } from "../js/speech/text-matcher.js";
import { tokenizeText } from "../js/teleprompter/tokenizer.js";

test("Hebrew phonetic similarity rates close ASR confusions high and unrelated words low", () => {
  assert.ok(hebrewWordSimilarity("ארמסטרונג", "ארמסטראנג") >= 0.85);
  assert.ok(hebrewWordSimilarity("טלוויזיה", "תלוויזיה") >= 0.9);
  assert.ok(hebrewWordSimilarity("ירח", "שולחן") < 0.3);
});

test("aligns multi-word spoken year to single numeric script token", () => {
  const script = "בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון שדרך על אדמת הירח.";
  const { tokens } = tokenizeText(script);
  const idx = buildScriptIndex(tokens);

  const spoken = normalizeSpokenTranscript("בשנת אלף תשע מאות שישים ותשע הפך ניל ארמסטרונג");
  const res = alignWindow(idx, spoken, { windowStart: 0, windowEnd: 15, anchorCursor: -1 });

  assert.ok(res.best);
  assert.equal(res.best.startTokenIndex, 0);
  assert.equal(res.best.endTokenIndex, 4); // "ארמסטרונג"
  assert.equal(res.best.matchedCount, 5);
});

test("aligns spoken acronym expansion to Hebrew acronym token", () => {
  const script = "נשיא ארה״ב נשא נאום חשוב בנושא החלל.";
  const { tokens } = tokenizeText(script);
  const idx = buildScriptIndex(tokens);

  const spoken = normalizeSpokenTranscript("נשיא ארצות הברית נשא נאום חשוב");
  const res = alignWindow(idx, spoken, { windowStart: 0, windowEnd: 6, anchorCursor: -1 });

  assert.ok(res.best);
  assert.equal(res.best.endTokenIndex, 4); // "חשוב"
  assert.equal(res.best.matchedCount, 5);
});

test("prefers nearby occurrence when identical phrase appears later in the script", () => {
  const script = "השמש זרחה מעל הים הכחול בבוקר שקט. כולם הביטו אל האופק הרחוק בסקרנות רבה. השמש זרחה מעל הים הכחול שוב למחרת.";
  const { tokens } = tokenizeText(script);
  const idx = buildScriptIndex(tokens);

  const spoken = normalizeSpokenTranscript("השמש זרחה מעל הים הכחול");
  const res = alignWindow(idx, spoken, { windowStart: 0, windowEnd: tokens.length - 1, anchorCursor: -1 });

  assert.ok(res.best);
  assert.equal(res.best.endTokenIndex, 4); // First occurrence, not second
  assert.ok(res.alternative);
  assert.ok(res.best.adjustedScore > res.alternative.adjustedScore);
});

test("STRESS TEST: 10,000 Hebrew words index + 50 windowed alignments complete rapidly without full-document DP", () => {
  const vocab = [
    "היסטוריה", "מדע", "טכנולוגיה", "גיאוגרפיה", "תרבות", "אסטרונומיה",
    "מוזיקה", "ספרות", "אדריכלות", "פילוסופיה", "חקלאות", "אוקיינוס",
    "יבשת", "מדינה", "ירושלים", "גליל", "נגב", "ים", "מדבר", "הרים"
  ];
  const words = [];
  for (let i = 0; i < 10000; i++) {
    words.push(`${vocab[i % vocab.length]}${i % 97 === 0 ? i : ""}`);
  }
  const bigScript = words.join(" ");
  const { tokens } = tokenizeText(bigScript);
  assert.equal(tokens.length, 10000);

  const t0 = performance.now();
  const index = buildScriptIndex(tokens);
  const indexMs = performance.now() - t0;

  // Simulate 50 speech events moving through a 10,000-word script
  const t1 = performance.now();
  let cursor = 5000;
  for (let step = 0; step < 50; step++) {
    const phrase = words.slice(cursor + 1, cursor + 6).join(" ");
    const spoken = normalizeSpokenTranscript(phrase);
    const res = alignWindow(index, spoken, {
      windowStart: Math.max(0, cursor - 7),
      windowEnd: Math.min(index.length - 1, cursor + 28),
      anchorCursor: cursor
    });
    assert.ok(res.best);
    cursor = res.best.endTokenIndex;
  }
  const align50Ms = performance.now() - t1;

  // Test inverted-index recovery lookup across 10,000 words
  const t2 = performance.now();
  const targetIdx = 8730;
  const recoveryPhrase = normalizeSpokenTranscript(words.slice(targetIdx, targetIdx + 5).join(" "));
  const recWindows = findRecoveryWindows(index, recoveryPhrase, { minTokenIndex: 5500, maxTokenIndex: 9999 });
  const recoveryMs = performance.now() - t2;

  assert.ok(indexMs < 1500, `Indexing 10k words took too long: ${indexMs.toFixed(1)}ms`);
  assert.ok(align50Ms < 250, `50 windowed alignments on 10k script took too long: ${align50Ms.toFixed(1)}ms`);
  assert.ok(recoveryMs < 50, `Inverted index recovery took too long: ${recoveryMs.toFixed(1)}ms`);
  assert.ok(Array.isArray(recWindows));
});
