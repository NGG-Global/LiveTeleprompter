import test from "node:test";
import assert from "node:assert/strict";
import { SimulatedSpeechEngine } from "../js/speech/simulated-speech-engine.js";
import { WebSpeechEngine } from "../js/speech/web-speech-engine.js";
import { RecognitionController, RECOGNITION_STATUS } from "../js/speech/recognition-controller.js";
import { ReadingTracker } from "../js/speech/reading-tracker.js";
import { tokenizeText } from "../js/teleprompter/tokenizer.js";

test("WebSpeechEngine uses event.resultIndex cleanly and ignores stale callbacks from previous sessions", () => {
  const instances = [];
  class MockSpeechRecognition {
    constructor() {
      this.lang = "";
      this.continuous = false;
      this.interimResults = false;
      this.maxAlternatives = 1;
      instances.push(this);
    }
    start() {
      this.onstart?.();
    }
    stop() {}
    abort() {}
  }

  const engine = new WebSpeechEngine({ SpeechRecognitionCtor: MockSpeechRecognition });
  const received = [];
  engine.on("result", (ev) => received.push(ev));

  engine.start();
  const firstSession = instances[0];
  assert.equal(firstSession.lang, "he-IL");
  assert.equal(firstSession.continuous, true);
  assert.equal(firstSession.interimResults, true);
  assert.equal(firstSession.maxAlternatives, 3);

  // Emit resultIndex=0 interim, then resultIndex=0 final + resultIndex=1 interim
  const mkRes = (text, isFinal) => {
    const arr = [{ transcript: text, confidence: 0.9 }];
    arr.isFinal = isFinal;
    return arr;
  };

  firstSession.onresult({ resultIndex: 0, results: [mkRes("שלום", false)] });
  firstSession.onresult({ resultIndex: 0, results: [mkRes("שלום עולם", true), mkRes("מה", false)] });

  assert.equal(received.length, 3);
  assert.equal(received[0].isFinal, false);
  assert.equal(received[1].isFinal, true);
  assert.equal(received[1].transcript, "שלום עולם");
  assert.equal(received[2].isFinal, false);
  assert.equal(received[2].transcript, "מה");

  // Rapid restart -> stale callback on firstSession MUST be ignored!
  const staleCallback = firstSession.onresult;
  engine.start();
  const countBeforeStale = received.length;
  if (staleCallback) {
    staleCallback({ resultIndex: 0, results: [mkRes("תמלול ישן ממפגש קודם", true)] });
  }
  assert.equal(received.length, countBeforeStale);
  engine.stop();
});

test("handles interim revisions, final transcripts, and suppresses duplicate finals", () => {
  const script = "בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון שדרך על אדמת הירח.";
  const { tokens } = tokenizeText(script);
  const tracker = new ReadingTracker();
  tracker.loadTokens(tokens);

  const engine = new SimulatedSpeechEngine();
  const controller = new RecognitionController({ engine, tracker, baseBackoffMs: 20 });
  controller.start();

  // Interim hypothesis -> revised interim -> final (must not duplicate words or jump past end)
  engine.emitInterim("בשנת 1969 הפך", { timestamp: 1000 });
  engine.reviseInterim("בשנת 1969 הפך ניל ארמסטרונג", { timestamp: 1200 });
  engine.emitFinal("בשנת 1969 הפך ניל ארמסטרונג", { timestamp: 1400 });

  const armstrongIdx = tokens.findIndex((t) => t.text.includes("ארמסטרונג"));
  assert.equal(tracker.confirmedCursor, armstrongIdx);

  // Duplicate final within 1.8s should be suppressed cleanly
  engine.emitFinal("בשנת 1969 הפך ניל ארמסטרונג", { timestamp: 1600 });
  assert.equal(tracker.confirmedCursor, armstrongIdx);

  controller.destroy();
});

test("restarts automatically with bounded retries after unexpected session end, and stops after permission denial", async () => {
  const tracker = new ReadingTracker();
  tracker.loadTokens(tokenizeText("שלום עולם בדיקת מיקרופון.").tokens);

  const engine = new SimulatedSpeechEngine();
  const errors = [];
  const controller = new RecognitionController({
    engine,
    tracker,
    autoRestart: true,
    maxRetries: 3,
    baseBackoffMs: 15,
    onError: (e) => errors.push(e)
  });

  controller.start();
  assert.equal(controller.status, RECOGNITION_STATUS.LISTENING);

  // Simulate unexpected end -> should enter RECONNECTING and restart automatically
  engine.simulateUnexpectedEnd();
  assert.equal(controller.status, RECOGNITION_STATUS.RECONNECTING);
  assert.equal(controller.restartCount, 1);

  await new Promise((r) => setTimeout(r, 45));
  assert.equal(controller.status, RECOGNITION_STATUS.LISTENING);

  // Simulate permission denial -> MUST NOT auto-retry!
  const restartsBeforeDenial = controller.restartCount;
  engine.simulatePermissionDenied();
  assert.equal(controller.permissionDenied, true);
  assert.equal(controller.status, RECOGNITION_STATUS.ERROR);
  assert.ok(errors.some((e) => e.code === "not-allowed" && e.fatal === true));

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(controller.restartCount, restartsBeforeDenial);

  controller.destroy();
});

test("ignores speech events when paused or explicitly stopped", () => {
  const script = "ניל ארמסטרונג נחת על אדמת הירח.";
  const tracker = new ReadingTracker();
  tracker.loadTokens(tokenizeText(script).tokens);

  const engine = new SimulatedSpeechEngine();
  const controller = new RecognitionController({ engine, tracker });
  controller.start();
  controller.pause();

  assert.equal(controller.status, RECOGNITION_STATUS.PAUSED);
  engine.emitFinal("ניל ארמסטרונג נחת על אדמת הירח", { timestamp: 2000 });
  assert.equal(tracker.confirmedCursor, -1);

  controller.destroy();
});
