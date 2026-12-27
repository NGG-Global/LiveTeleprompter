/**
 * Predictable, line-based Hebrew game script parser.
 * Parses scripts into structured rounds and blocks with line-referenced Hebrew errors.
 * Never executes HTML or JavaScript; validates image URLs strictly.
 */

export function isSafeImageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const url = rawUrl.trim();
  if (!url || /\s/.test(url)) return false;

  // Reject dangerous schemes explicitly
  const lower = url.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:") ||
    lower.startsWith("http:") ||
    lower.startsWith("//")
  ) {
    return false;
  }

  // Allow https:// URLs
  if (lower.startsWith("https://")) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  // Allow safe relative paths (no parent traversal .. and only safe path characters)
  if (url.includes("..") || url.startsWith("/")) {
    return false;
  }
  return /^[a-zA-Z0-9._\-/]+\.(png|jpg|jpeg|webp|gif|svg)$/i.test(url);
}

/**
 * Parses a game script string into structured rounds.
 * Supported line commands:
 *   # Round title
 *   [QUESTION]
 *   [HINT]
 *   [ANSWER]
 *   [CONTINUE]
 *   [PAUSE]
 *   [NEXT]
 *   [TIMER:30]
 *   [PLAYER:1]
 *   [POINTS:2]
 *   [IMAGE:relative-or-https-url]
 */
export function parseGameScript(source, options = {}) {
  const defaultTimer = options.defaultTimerDuration ?? 30;
  const raw = String(source || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = raw.split("\n");

  const errors = [];
  const warnings = [];
  const rounds = [];

  let currentRound = null;
  let currentQuestion = null;
  let currentSection = "narration"; // narration | question | hint | answer | continue
  let narrationBuffer = [];
  let textBuffer = [];

  const ensureRound = (title = null) => {
    if (!currentRound) {
      currentRound = {
        index: rounds.length,
        title: title || `סיבוב ${rounds.length + 1}`,
        blocks: []
      };
      rounds.push(currentRound);
    }
    return currentRound;
  };

  const flushNarration = () => {
    const joined = narrationBuffer.join("\n").trim();
    narrationBuffer = [];
    if (!joined) return;
    const round = ensureRound();
    round.blocks.push({
      type: "narration",
      text: joined
    });
  };

  const flushSectionText = () => {
    const joined = textBuffer.join("\n").trim();
    textBuffer = [];
    if (!currentQuestion) return;

    if (currentSection === "question") {
      if (joined) {
        currentQuestion.questionText = currentQuestion.questionText
          ? `${currentQuestion.questionText}\n${joined}`
          : joined;
      }
    } else if (currentSection === "hint") {
      if (joined) {
        currentQuestion.hints.push(joined);
      }
    } else if (currentSection === "answer") {
      if (joined) {
        currentQuestion.answerText = currentQuestion.answerText
          ? `${currentQuestion.answerText}\n${joined}`
          : joined;
      }
    } else if (currentSection === "continue") {
      if (joined) {
        currentQuestion.continueText = currentQuestion.continueText
          ? `${currentQuestion.continueText}\n${joined}`
          : joined;
      }
    }
  };

  const finalizeQuestion = () => {
    if (!currentQuestion) return;
    flushSectionText();

    if (!currentQuestion.questionText) {
      errors.push({
        line: currentQuestion.line,
        message: "פקודת [QUESTION] אינה מכילה נוסח שאלה."
      });
    }
    if (!currentQuestion.answerText) {
      errors.push({
        line: currentQuestion.line,
        message: "לשאלה חסרה פקודת [ANSWER] עם תשובה."
      });
    }

    currentRound.blocks.push({
      type: "question",
      id: `q_${currentRound.index}_${currentRound.blocks.length}`,
      line: currentQuestion.line,
      questionText: currentQuestion.questionText,
      hints: currentQuestion.hints,
      answerText: currentQuestion.answerText,
      continueText: currentQuestion.continueText,
      points: currentQuestion.points,
      timerSeconds: currentQuestion.timerSeconds,
      targetPlayer: currentQuestion.targetPlayer
    });

    currentQuestion = null;
    currentSection = "narration";
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];
    const trimmed = line.trim();

    // Round heading: # Title
    if (/^#\s+/.test(trimmed)) {
      finalizeQuestion();
      flushNarration();
      const title = trimmed.replace(/^#\s+/, "").trim();
      if (!title) {
        errors.push({ line: lineNum, message: "כותרת סיבוב (#) לא יכולה להיות ריקה." });
      }
      currentRound = {
        index: rounds.length,
        title: title || `סיבוב ${rounds.length + 1}`,
        blocks: []
      };
      rounds.push(currentRound);
      currentSection = "narration";
      continue;
    }

    // Command line: [COMMAND] or [COMMAND:VALUE]
    if (/^\[.+\]$/.test(trimmed)) {
      const inner = trimmed.slice(1, -1).trim();
      const colonIdx = inner.indexOf(":");
      const cmd = (colonIdx === -1 ? inner : inner.slice(0, colonIdx)).trim().toUpperCase();
      const arg = colonIdx === -1 ? "" : inner.slice(colonIdx + 1).trim();

      switch (cmd) {
        case "QUESTION": {
          if (arg) {
            errors.push({ line: lineNum, message: "פקודת [QUESTION] צריכה להופיע לבדה בשורה, והשאלה בשורה שאחריה." });
          }
          finalizeQuestion();
          flushNarration();
          ensureRound();
          currentQuestion = {
            line: lineNum,
            questionText: "",
            hints: [],
            answerText: "",
            continueText: "",
            points: 1,
            timerSeconds: null,
            targetPlayer: null
          };
          currentSection = "question";
          break;
        }

        case "HINT": {
          if (!currentQuestion) {
            errors.push({ line: lineNum, message: "פקודת [HINT] חייבת להופיע אחרי [QUESTION]." });
          } else {
            flushSectionText();
            currentSection = "hint";
          }
          break;
        }

        case "ANSWER": {
          if (!currentQuestion) {
            errors.push({ line: lineNum, message: "פקודת [ANSWER] חייבת להופיע אחרי [QUESTION]." });
          } else {
            flushSectionText();
            currentSection = "answer";
          }
          break;
        }

        case "CONTINUE": {
          if (!currentQuestion) {
            errors.push({ line: lineNum, message: "פקודת [CONTINUE] חייבת להופיע אחרי [ANSWER] של שאלה." });
          } else {
            flushSectionText();
            currentSection = "continue";
          }
          break;
        }

        case "PAUSE": {
          if (currentQuestion) {
            finalizeQuestion();
          }
          flushNarration();
          ensureRound().blocks.push({ type: "pause", line: lineNum });
          currentSection = "narration";
          break;
        }

        case "NEXT": {
          finalizeQuestion();
          flushNarration();
          // Marks end of current round; next content starts a new round if no # heading follows
          currentRound = null;
          currentSection = "narration";
          break;
        }

        case "TIMER": {
          const secs = Number(arg);
          if (!Number.isInteger(secs) || secs < 5 || secs > 600) {
            errors.push({
              line: lineNum,
              message: `ערך טיימר לא תקין בפקודה [${inner}]. יש לציין מספר שניות שלם בין 5 ל-600.`
            });
          } else if (!currentQuestion) {
            warnings.push({
              line: lineNum,
              message: "פקודת [TIMER] הופיעה לפני [QUESTION] — מומלץ למקם אותה בתוך בלוק השאלה."
            });
          } else {
            currentQuestion.timerSeconds = secs;
          }
          break;
        }

        case "POINTS": {
          const pts = Number(arg);
          if (!Number.isInteger(pts) || pts < 1 || pts > 100) {
            errors.push({
              line: lineNum,
              message: `ערך ניקוד לא תקין בפקודה [${inner}]. יש לציין מספר שלם בין 1 ל-100.`
            });
          } else if (!currentQuestion) {
            warnings.push({
              line: lineNum,
              message: "פקודת [POINTS] הופיעה מחוץ לשאלה."
            });
          } else {
            currentQuestion.points = pts;
          }
          break;
        }

        case "PLAYER": {
          const pNum = Number(arg);
          if (!Number.isInteger(pNum) || pNum < 1 || pNum > 8) {
            errors.push({
              line: lineNum,
              message: `מספר משתתף לא תקין בפקודה [${inner}]. יש לציין מספר בין 1 ל-8.`
            });
          } else if (!currentQuestion) {
            warnings.push({
              line: lineNum,
              message: "פקודת [PLAYER] הופיעה מחוץ לשאלה."
            });
          } else {
            currentQuestion.targetPlayer = pNum;
          }
          break;
        }

        case "IMAGE": {
          if (!isSafeImageUrl(arg)) {
            errors.push({
              line: lineNum,
              message: `כתובת תמונה לא תקינה או לא מאובטחת בפקודה [${inner}]. מותרים רק נתיבים יחסיים בטוחים או כתובות https://.`
            });
          } else {
            if (currentQuestion) {
              finalizeQuestion();
            }
            flushNarration();
            ensureRound().blocks.push({
              type: "image",
              url: arg,
              line: lineNum
            });
          }
          break;
        }

        default: {
          errors.push({
            line: lineNum,
            message: `פקודה לא מוכרת: [${inner}]. בדקו את מדריך פורמט המשחק.`
          });
        }
      }
      continue;
    }

    // Regular text line
    if (currentQuestion) {
      textBuffer.push(line);
    } else {
      if (trimmed || narrationBuffer.length > 0) {
        narrationBuffer.push(line);
      }
    }
  }

  // Finalize trailing blocks
  finalizeQuestion();
  flushNarration();

  // Remove completely empty rounds
  const nonEmptyRounds = rounds
    .filter((r) => r.blocks.length > 0)
    .map((r, idx) => ({ ...r, index: idx }));

  const questionCount = nonEmptyRounds.reduce(
    (sum, r) => sum + r.blocks.filter((b) => b.type === "question").length,
    0
  );

  // Fill default timer fallback metadata
  for (const round of nonEmptyRounds) {
    for (const block of round.blocks) {
      if (block.type === "question" && block.timerSeconds === null) {
        block.defaultTimerSeconds = defaultTimer;
      }
    }
  }

  if (nonEmptyRounds.length === 0 && raw.trim().length > 0 && errors.length === 0) {
    errors.push({ line: 1, message: "התסריט אינו מכיל תוכן תקין להצגה." });
  }

  if (questionCount === 0 && raw.trim().length > 0 && errors.length === 0) {
    warnings.push({
      line: 1,
      message: "לא זוהו פקודות [QUESTION] בתסריט. ניתן להוסיף שאלות או לעבור למצב טלפרומפטר."
    });
  }

  return {
    valid: errors.length === 0 && nonEmptyRounds.length > 0,
    errors,
    warnings,
    rounds: nonEmptyRounds,
    questionCount
  };
}
