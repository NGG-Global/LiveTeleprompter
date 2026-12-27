import test from "node:test";
import assert from "node:assert/strict";
import { numberToHebrewVariants, expandNumericToken } from "../js/speech/hebrew-numbers.js";

test("generates feminine and masculine alternatives for numbers like 21", () => {
  const variants = numberToHebrewVariants(21);
  assert.ok(variants.includes("עשרים ואחת"));
  assert.ok(variants.includes("עשרים ואחד"));
});

test("generates natural spoken Hebrew forms for historical years 1948 and 1969", () => {
  const y1948 = numberToHebrewVariants(1948);
  assert.ok(y1948.includes("אלף תשע מאות ארבעים ושמונה"));

  const y1969 = numberToHebrewVariants(1969);
  assert.ok(y1969.includes("אלף תשע מאות שישים ותשע"));
});

test("handles prefixed years like ב־1969 with attached and detached forms", () => {
  const seqs = expandNumericToken("ב־1969").map((s) => s.join(" "));
  assert.ok(seqs.includes("באלף תשע מאות שישים ותשע"));
  assert.ok(seqs.includes("אלף תשע מאות שישים ותשע"));
  assert.ok(seqs.includes("ב1969"));
});

test("handles dates and percentages", () => {
  const dateSeqs = expandNumericToken("14.5.1948").map((s) => s.join(" "));
  assert.ok(dateSeqs.some((s) => s.includes("במאי") && s.includes("אלף תשע מאות ארבעים ושמונה")));

  const pctSeqs = expandNumericToken("50%").map((s) => s.join(" "));
  assert.ok(pctSeqs.includes("חמישים אחוז"));
});
