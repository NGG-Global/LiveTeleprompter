import test from "node:test";
import assert from "node:assert/strict";
import {
  stripNiqqud,
  normalizePhraseToWords,
  expandTokenVariants,
  buildScriptIndex
} from "../js/speech/hebrew-normalizer.js";
import { tokenizeText } from "../js/teleprompter/tokenizer.js";

test("removes Hebrew niqqud and cantillation marks while preserving letters", () => {
  assert.equal(stripNiqqud("יְרוּשָׁלַיִם"), "ירושלים");
  assert.equal(stripNiqqud("בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים"), "בראשית ברא אלהים");
});

test("normalizes maqaf, hyphens, geresh, gershayim, and smart quotes", () => {
  const hyphen = expandTokenVariants("בית־הספר");
  assert.ok(hyphen.variants.some((v) => v.words.join(" ") === "בית הספר"));

  const acro = expandTokenVariants("ארה״ב");
  assert.ok(acro.variants.some((v) => v.words.join(" ") === "ארצות הברית"));
  assert.ok(acro.variants.some((v) => v.words.join(" ") === "ארהב"));

  const prof = expandTokenVariants("פרופ׳");
  assert.ok(prof.variants.some((v) => v.words.join(" ") === "פרופסור"));

  const nasa = expandTokenVariants("נאס״א");
  assert.ok(nasa.variants.some((v) => v.words.join(" ") === "נאסא"));
});

test("preserves exact match at higher weight than prefix-stripped alternative", () => {
  const exp = expandTokenVariants("והירח");
  const exact = exp.variants.find((v) => v.words[0] === "והירח");
  const stripped = exp.variants.find((v) => v.words[0] === "ירח");
  assert.ok(exact);
  assert.ok(stripped);
  assert.ok(exact.weight > stripped.weight);
});

test("handles mixed Hebrew, English, numbers, and punctuation", () => {
  const words = normalizePhraseToWords("משימת Apollo 11 של נאס״א (1969)!");
  assert.deepEqual(words, ["משימת", "apollo", "11", "של", "נאסא", "1969"]);
});

test("maps normalized script items 1:1 back to original rendered tokens and computes IDF", () => {
  const original = "ביְרוּשָׁלַיִם ובבית־הספר של ארה״ב בשנת 1969.";
  const { tokens } = tokenizeText(original);
  const index = buildScriptIndex(tokens);

  assert.equal(index.length, tokens.length);
  assert.equal(index.items[0].raw, "ביְרוּשָׁלַיִם");
  assert.equal(index.items[0].tokenIndex, 0);
  assert.equal(index.items[0].canonical, "בירושלים");

  // Common stop word "של" must have much lower IDF weight than distinctive "בירושלים"
  const shelItem = index.items.find((it) => it.canonical === "של");
  const jeruItem = index.items[0];
  assert.ok(shelItem.isStopWord);
  assert.ok(shelItem.idfWeight < jeruItem.idfWeight);
});
