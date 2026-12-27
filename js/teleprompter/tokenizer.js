/**
 * Hebrew-aware script tokenizer preserving exact original text, paragraphs,
 * punctuation, niqqud, and sentence/paragraph boundaries for navigation.
 */

const SENTENCE_END_RE = /[.!?…׃]["'״׳)\]]*$/;

/**
 * Tokenizes a single text string starting at `startTokenIndex`, `startParagraphIndex`, `startSentenceIndex`.
 */
export function tokenizeText(text, offsets = {}) {
  const startToken = offsets.startTokenIndex ?? 0;
  const startPara = offsets.startParagraphIndex ?? 0;
  const startSent = offsets.startSentenceIndex ?? 0;

  const raw = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawParagraphs = raw.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);

  const tokens = [];
  const paragraphs = [];
  const sentences = [];

  let tokenIdx = startToken;
  let sentIdx = startSent;

  for (let p = 0; p < rawParagraphs.length; p++) {
    const pIdx = startPara + p;
    const paraText = rawParagraphs[p];
    const paraStartToken = tokenIdx;
    const paraTokens = [];

    // Preserve intra-paragraph line breaks while splitting words + trailing whitespace
    const regex = /(\S+)(\s*)/g;
    let match;
    let currentSentenceStart = tokenIdx;

    while ((match = regex.exec(paraText)) !== null) {
      const wordText = match[1];
      const trailingSpace = match[2] || "";

      const token = {
        index: tokenIdx,
        text: wordText,
        trailingSpace,
        paragraphIndex: pIdx,
        sentenceIndex: sentIdx
      };
      tokens.push(token);
      paraTokens.push(token);

      const endsSentence = SENTENCE_END_RE.test(wordText);
      tokenIdx += 1;

      if (endsSentence) {
        sentences.push({
          index: sentIdx,
          paragraphIndex: pIdx,
          startTokenIndex: currentSentenceStart,
          endTokenIndex: tokenIdx - 1
        });
        sentIdx += 1;
        currentSentenceStart = tokenIdx;
      }
    }

    // Close trailing sentence in paragraph if it didn't end with terminal punctuation
    if (currentSentenceStart < tokenIdx) {
      sentences.push({
        index: sentIdx,
        paragraphIndex: pIdx,
        startTokenIndex: currentSentenceStart,
        endTokenIndex: tokenIdx - 1
      });
      sentIdx += 1;
    }

    if (paraTokens.length > 0) {
      paragraphs.push({
        index: pIdx,
        startTokenIndex: paraStartToken,
        endTokenIndex: tokenIdx - 1,
        tokens: paraTokens
      });
    }
  }

  return {
    tokens,
    paragraphs,
    sentences,
    nextTokenIndex: tokenIdx,
    nextParagraphIndex: startPara + paragraphs.length,
    nextSentenceIndex: sentIdx
  };
}

/**
 * Counts words and estimates reading duration in minutes (comfortable spoken Hebrew pace ~130 WPM).
 */
export function computeScriptMetrics(text) {
  const { tokens } = tokenizeText(text);
  const wordCount = tokens.length;
  const estimatedSeconds = wordCount === 0 ? 0 : Math.max(10, Math.round((wordCount / 130) * 60));
  return {
    wordCount,
    estimatedSeconds
  };
}

export function formatDurationHebrew(seconds) {
  if (!seconds || seconds <= 0) return "0 דק׳";
  if (seconds < 60) return `כ-${seconds} שנ׳`;
  const mins = Math.round(seconds / 60);
  if (mins === 1) return "כדקה";
  return `כ-${mins} דק׳`;
}
