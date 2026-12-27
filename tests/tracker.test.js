import test from "node:test";
import assert from "node:assert/strict";
import { ReadingTracker, TRACKER_STATES } from "../js/speech/reading-tracker.js";
import { tokenizeText } from "../js/teleprompter/tokenizer.js";

function createTrackerForScript(script, options = {}) {
  const { tokens } = tokenizeText(script);
  const tracker = new ReadingTracker(options);
  tracker.loadTokens(tokens);
  tracker.setState(TRACKER_STATES.LISTENING);
  return { tracker, tokens };
}

test("CRITICAL ACCEPTANCE: Neil Armstrong reading -> Buzz Aldrin discussion -> resume reading without false jump", () => {
  const script =
    "בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון שדרך על אדמת הירח. לצדו השתתף במשימה גם באז אולדרין.";
  const { tracker, tokens } = createTrackerForScript(script);

  const armstrongIdx = tokens.findIndex((t) => t.text.includes("ארמסטרונג"));
  const moonIdx = tokens.findIndex((t) => t.text.includes("הירח"));
  const aldrinIdx = tokens.findIndex((t) => t.text.includes("אולדרין"));

  let t = 1000;
  // 1. Read up to Neil Armstrong with spoken year
  tracker.processSpeech({
    transcript: "בשנת אלף תשע מאות שישים ותשע הפך ניל ארמסטרונג",
    isFinal: true,
    timestamp: t
  });
  assert.equal(tracker.confirmedCursor, armstrongIdx);
  assert.equal(tracker.state, TRACKER_STATES.READING);

  // 2. Unrelated discussion mentioning the future name "באז אולדרין"
  t += 1000;
  tracker.processSpeech({
    transcript: "רגע איך קראו לבחור השני שהיה איתו?",
    isFinal: true,
    timestamp: t
  });
  assert.equal(tracker.confirmedCursor, armstrongIdx);

  t += 1000;
  tracker.processSpeech({
    transcript: "אני חושב שקראו לו באז משהו",
    isFinal: true,
    timestamp: t
  });
  assert.equal(tracker.confirmedCursor, armstrongIdx);
  assert.equal(tracker.state, TRACKER_STATES.DISCUSSION);

  t += 1000;
  tracker.processSpeech({
    transcript: "כן באז אולדרין",
    isFinal: true,
    timestamp: t
  });
  // MUST NOT jump forward to "באז אולדרין"!
  assert.equal(tracker.confirmedCursor, armstrongIdx);
  assert.notEqual(tracker.confirmedCursor, aldrinIdx);

  // 3. Resume reading naturally right after Armstrong
  t += 1200;
  tracker.processSpeech({
    transcript: "לאדם הראשון שדרך על אדמת הירח",
    isFinal: true,
    timestamp: t
  });
  assert.equal(tracker.confirmedCursor, moonIdx);
  assert.equal(tracker.state, TRACKER_STATES.READING);
});

test("handles perfect reading, missing words, extra filler words, and misrecognized words", () => {
  const script =
    "רגע לפני הנחיתה המחשב של רכב הנחיתה התריע על עומס חישובי ונשארו פחות משלושים שניות של דלק.";
  const { tracker, tokens } = createTrackerForScript(script);

  // Missing a word ("של") and extra filler ("כאילו")
  tracker.processSpeech({
    transcript: "רגע לפני הנחיתה כאילו המחשב רכב הנחיתה התריע על עומס חישובי",
    isFinal: true,
    timestamp: 1000
  });
  const chishuviIdx = tokens.findIndex((t) => t.text.includes("חישובי"));
  assert.equal(tracker.confirmedCursor, chishuviIdx);

  // Phonetic misrecognition ("דלק" -> "דלק", "משלושים" -> "שלושים", "שניות" -> "שניוט")
  tracker.processSpeech({
    transcript: "ונשארו פחות משלושים שניוט של דלק",
    isFinal: true,
    timestamp: 2000
  });
  assert.equal(tracker.confirmedCursor, tokens.length - 1);
});

test("never advances on common stop words alone during discussion", () => {
  const script = "הוא גם אמר את זה על כל האנשים שגרו בעיר העתיקה.";
  const { tracker } = createTrackerForScript(script);

  tracker.processSpeech({ transcript: "אני חושב שזה גם על את של הוא", isFinal: true, timestamp: 1000 });
  assert.equal(tracker.confirmedCursor, -1);
});

test("does not move confirmedCursor backward when speaker repeats words or sentences", () => {
  const script = "החללית נחתה בבטחה בים השלווה והצוות חגג בהתרגשות רבה.";
  const { tracker, tokens } = createTrackerForScript(script);

  tracker.processSpeech({ transcript: "החללית נחתה בבטחה בים השלווה", isFinal: true, timestamp: 1000 });
  const shalvaIdx = tokens.findIndex((t) => t.text.includes("השלווה"));
  assert.equal(tracker.confirmedCursor, shalvaIdx);

  // Repeat earlier sentence
  tracker.processSpeech({ transcript: "החללית נחתה בבטחה", isFinal: true, timestamp: 2000 });
  assert.equal(tracker.confirmedCursor, shalvaIdx);
  assert.equal(tracker.state, TRACKER_STATES.READING);
});

test("handles short and large intentional skips with sufficient distinctive evidence", () => {
  const script =
    "פתיחה קצרה על ההיסטוריה של התעופה בעולם המודרני. " +
    "אחר כך האחים רייט בנו מטוס ממונע בצפון קרוליינה. " +
    "כעבור שישים ושש שנים בלבד אסטרונאוטים כבר צעדו על פני הירח בהצלחה.";
  const { tracker, tokens } = createTrackerForScript(script);

  tracker.processSpeech({ transcript: "פתיחה קצרה על ההיסטוריה", isFinal: true, timestamp: 1000 });
  const firstPos = tracker.confirmedCursor;
  assert.ok(firstPos >= 3);

  // Intentional large skip directly to sentence 3 (6 distinctive words!)
  tracker.processSpeech({
    transcript: "כעבור שישים ושש שנים בלבד אסטרונאוטים כבר צעדו על פני הירח",
    isFinal: true,
    timestamp: 2500
  });
  const moonIdx = tokens.findIndex((t) => t.text.includes("הירח"));
  assert.equal(tracker.confirmedCursor, moonIdx);
});

test("handles long silence transition and seamless recovery after recognition restart", () => {
  const script = "כמעט שש מאות מיליון בני אדם צפו בשידור הישיר בטלוויזיה.";
  const { tracker, tokens } = createTrackerForScript(script);

  tracker.processSpeech({ transcript: "כמעט שש מאות מיליון בני אדם", isFinal: true, timestamp: 1000 });
  assert.equal(tracker.state, TRACKER_STATES.READING);

  // Long pause -> SILENCE
  tracker.tick(10000);
  assert.equal(tracker.state, TRACKER_STATES.SILENCE);

  // Unexpected recognition restart -> RECOVERING
  tracker.onRecognitionRestarted();
  assert.equal(tracker.state, TRACKER_STATES.RECOVERING);

  // Continue reading -> resumes READING immediately
  tracker.processSpeech({ transcript: "צפו בשידור הישיר בטלוויזיה", isFinal: true, timestamp: 12000 });
  assert.equal(tracker.state, TRACKER_STATES.READING);
  assert.equal(tracker.confirmedCursor, tokens.length - 1);
});

test("enforces hard maxAllowedTokenIndex boundary (cannot cross locked game question)", () => {
  const script = "פתיחת סיבוב מעניינת מאוד. תשובה סודית ניל ארמסטרונג.";
  const { tokens } = tokenizeText(script);
  const tracker = new ReadingTracker();
  // Lock boundary right after "מאוד." (index 3)
  tracker.loadTokens(tokens, { maxAllowedTokenIndex: 3 });
  tracker.setState(TRACKER_STATES.LISTENING);

  tracker.processSpeech({
    transcript: "פתיחת סיבוב מעניינת מאוד תשובה סודית ניל ארמסטרונג",
    isFinal: true,
    timestamp: 1000
  });
  assert.ok(tracker.confirmedCursor <= 3);
});

test("supports explicit manual repositioning forward and backward and freezes when PAUSED", () => {
  const script = "מילה ראשונה שניה שלישית רביעית חמישית ששית.";
  const { tracker } = createTrackerForScript(script);

  tracker.setManualCursor(4);
  assert.equal(tracker.confirmedCursor, 4);

  // Manual backward jump IS allowed
  tracker.setManualCursor(1);
  assert.equal(tracker.confirmedCursor, 1);

  // When paused, speech MUST NOT move cursor
  tracker.setState(TRACKER_STATES.PAUSED);
  tracker.processSpeech({ transcript: "שניה שלישית רביעית חמישית ששית", isFinal: true, timestamp: 2000 });
  assert.equal(tracker.confirmedCursor, 1);
});

test("handles slow reading, fast reading, consecutive readers, and starting halfway through a sentence", () => {
  const script =
    "בסוף המאה התשע־עשרה סידני ומלבורן רבו ביניהן מי תהיה הבירה, ולכן בשנת 1908 החליטו להקים עיר חדשה לגמרי באמצע הדרך.";
  const { tracker, tokens } = createTrackerForScript(script);

  // Start halfway through first clause ("סידני ומלבורן רבו ביניהן")
  tracker.processSpeech({ transcript: "סידני ומלבורן רבו ביניהן", isFinal: true, timestamp: 1000 });
  const beinehenIdx = tokens.findIndex((t) => t.text.includes("ביניהן"));
  assert.equal(tracker.confirmedCursor, beinehenIdx);

  // Slow word-by-word reading by Reader 1
  tracker.processSpeech({ transcript: "מי תהיה", isFinal: true, timestamp: 2200 });
  tracker.processSpeech({ transcript: "הבירה", isFinal: true, timestamp: 3200 });
  const biraIdx = tokens.findIndex((t) => t.text.includes("הבירה"));
  assert.equal(tracker.confirmedCursor, biraIdx);

  // Reader 2 seamlessly takes over reading fast across the rest of the sentence
  tracker.processSpeech({
    transcript: "ולכן בשנת אלף תשע מאות ושמונה החליטו להקים עיר חדשה לגמרי באמצע הדרך",
    isFinal: true,
    timestamp: 4500
  });
  assert.equal(tracker.confirmedCursor, tokens.length - 1);
});

