import test from "node:test";
import assert from "node:assert/strict";
import { parseGameScript, isSafeImageUrl } from "../js/game/parser.js";
import { GameEngine, GAME_PHASES } from "../js/game/game-engine.js";
import { ScoreManager } from "../js/game/scoring.js";
import { GameTimer, formatSeconds } from "../js/game/timer.js";

const SAMPLE_GAME = `
# סיבוב ראשון | היסטוריה

פתיחה קצרה על נחיתת אפולו 11.

[QUESTION]
מי היה האדם הראשון שדרך על הירח?

[POINTS:2]
[TIMER:30]

[HINT]
שם המשפחה שלו מתחיל באות א׳.

[ANSWER]
ניל ארמסטרונג.

[CONTINUE]
לצדו השתתף במשימה גם באז אולדרין.

[NEXT]

# סיבוב שני | מדע

[QUESTION]
על שם איזה מדען נקרא תהליך הפסטור?

[ANSWER]
לואי פסטר.

[NEXT]
`;

test("parses valid game script with rounds, hints, points, timer, answer, and continuation", () => {
  const parsed = parseGameScript(SAMPLE_GAME);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rounds.length, 2);
  assert.equal(parsed.questionCount, 2);

  const q1 = parsed.rounds[0].blocks.find((b) => b.type === "question");
  assert.equal(q1.points, 2);
  assert.equal(q1.timerSeconds, 30);
  assert.equal(q1.hints.length, 1);
  assert.equal(q1.answerText, "ניל ארמסטרונג.");
  assert.ok(q1.continueText.includes("באז אולדרין"));
});

test("reports line-referenced Hebrew errors for malformed game scripts and unsafe image URLs", () => {
  const badScript = `
# סיבוב שגוי
[ANSWER]
תשובה בלי שאלה

[QUESTION]
שאלה בלי תשובה
[TIMER:abc]
[IMAGE:javascript:alert(1)]
[UNKNOWN_CMD]
`;
  const parsed = parseGameScript(badScript);
  assert.equal(parsed.valid, false);
  assert.ok(parsed.errors.length >= 4);
  assert.ok(parsed.errors.every((e) => Number.isInteger(e.line) && e.line > 0 && e.message.length > 0));

  assert.equal(isSafeImageUrl("assets/images/apollo-moon.svg"), true);
  assert.equal(isSafeImageUrl("https://example.com/photo.png"), true);
  assert.equal(isSafeImageUrl("javascript:alert(1)"), false);
  assert.equal(isSafeImageUrl("data:image/svg+xml,<svg/>"), false);
  assert.equal(isSafeImageUrl("../secret.png"), false);
});

test("GameEngine strictly conceals unrevealed hints, answers, and continuations from viewState", () => {
  const parsed = parseGameScript(SAMPLE_GAME);
  const engine = new GameEngine(parsed);

  // Initial state: at question 1 gate, answer & hints MUST NOT exist anywhere in viewState!
  let view = engine.getViewState();
  assert.equal(view.phase, GAME_PHASES.QUESTION_LOCKED);
  assert.equal(view.isVoiceBoundaryLocked, true);
  const serializedBefore = JSON.stringify(view);
  assert.equal(serializedBefore.includes("ניל ארמסטרונג"), false);
  assert.equal(serializedBefore.includes("מתחיל באות א"), false);
  assert.equal(serializedBefore.includes("באז אולדרין"), false);

  // Cannot continue before revealing answer
  assert.equal(engine.continueAfterAnswer(), false);

  // Reveal hint -> hint visible, answer STILL concealed
  assert.equal(engine.revealHint(), true);
  view = engine.getViewState();
  assert.equal(JSON.stringify(view).includes("מתחיל באות א"), true);
  assert.equal(JSON.stringify(view).includes("ניל ארמסטרונג"), false);

  // Reveal answer -> answer visible, continuation STILL concealed until explicit continue
  assert.equal(engine.revealAnswer(), true);
  view = engine.getViewState();
  assert.equal(view.phase, GAME_PHASES.ANSWER_REVEALED);
  assert.equal(JSON.stringify(view).includes("ניל ארמסטרונג"), true);
  assert.equal(JSON.stringify(view).includes("באז אולדרין"), false);

  // Explicit continue -> unlocks continuation narration
  assert.equal(engine.continueAfterAnswer(), true);
  view = engine.getViewState();
  assert.equal(view.phase, GAME_PHASES.CONTINUATION);
  assert.equal(JSON.stringify(view).includes("באז אולדרין"), true);

  // Advance to round 2 -> complete game
  engine.nextRound();
  assert.equal(engine.getViewState().roundIndex, 1);
  engine.revealAnswer();
  engine.continueAfterAnswer();
  engine.nextRound();
  assert.equal(engine.getViewState().phase, GAME_PHASES.GAME_COMPLETE);
});

test("ScoreManager supports multiple winners, undo, ties, and replay reset", () => {
  const scoring = new ScoreManager([
    { id: "a", name: "צוות אלפא", color: "#FFD84D" },
    { id: "b", name: "צוות בטא", color: "#65D6A3" },
    { id: "c", name: "צוות גמא", color: "#FF8A65" }
  ]);
  scoring.setEnabled(true);

  scoring.addPoints("a", 2, "q1");
  scoring.addPoints("b", 2, "q1"); // Multiple correct participants
  let standings = scoring.getStandings();
  assert.equal(standings.isTie, true);
  assert.equal(standings.winners.length, 2);

  // Add points to C then undo
  scoring.addPoints("c", 5, "q2");
  assert.equal(scoring.getStandings().winners[0].id, "c");
  scoring.undo();
  assert.equal(scoring.getStandings().isTie, true);

  // Reset for replay
  scoring.resetScores();
  assert.equal(scoring.getStandings().allZero, true);
  assert.equal(scoring.canUndo(), false);
});

test("GameTimer counts down, pauses, resets, and fires onFinish", () => {
  let finished = false;
  const timer = new GameTimer(5, { soundEnabled: false, onFinish: () => { finished = true; } });
  assert.equal(timer.getState().formatted, "00:05");
  assert.equal(formatSeconds(65), "01:05");

  timer.running = true; // Drive deterministically via step()
  timer.step(3);
  assert.equal(timer.getState().remainingSeconds, 2);
  assert.equal(timer.getState().urgent, true);

  timer.step(2);
  assert.equal(timer.getState().finished, true);
  assert.equal(finished, true);

  timer.reset();
  assert.equal(timer.getState().remainingSeconds, 5);
  assert.equal(timer.getState().finished, false);
  timer.destroy();
});
