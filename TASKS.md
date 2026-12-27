# רשימת משימות ומעקב ביצוע — חורים (TASKS)

## שלב 1 — תשתית, עיצוב ועורך (Foundation)
- [x] אתחול מבנה תיקיות ו-`.nojekyll`
- [x] הטמעת גופן עברי מקומי (`Heebo-Variable.ttf` + `OFL.txt`)
- [x] יצירת מסמכי תיעוד (`README.md`, `IMPLEMENTATION_PLAN.md`, `ARCHITECTURE.md`, `TESTING.md`, `TASKS.md`)
- [x] יצירת מערכת עיצוב CSS כהה-ראשונה + RTL + רספונסיביות (`css/*.css`)
- [x] יצירת לוגו/וורדמארק SVG מקורי של "חורים" וסט אייקונים נקי
- [x] בניית `index.html`, ניווט, מסך בית ועורך עברי (`editor.js`, `importer.js`, `exporter.js`)
- [x] יצירת תסריטי דוגמה (`examples/teleprompter-demo.txt`, `trivia-demo.md`, `advanced-demo.md`)
- [x] בניית ניהול הגדרות (`settings.js`) ושמירה אוטומטית של טיוטות

## שלב 2 — טלפרומפטר ידני (Manual Teleprompter)
- [x] מימוש טוקניזציה השומרת על פסקאות, פיסוק וניקוד (`tokenizer.js`)
- [x] מימוש רינדור טוקנים, מצבי הדגשה ולחיצה למיקום ידני (`renderer.js`)
- [x] מימוש גלילה חלקה עם `requestAnimationFrame` ושורת קריאה ב-35% (`scroller.js`)
- [x] מימוש פס שליטה צף, קיצורי מקלדת, מסך מלא, Wake Lock ומצב גלילה קבועה (`controls.js`)

## שלב 3 — תשתית זיהוי דיבור ודיבאג (Speech Infrastructure)
- [x] מימוש ממשק `SpeechEngine` אבסטרקטי (`speech-engine.js`)
- [x] מימוש `WebSpeechEngine` עם `he-IL` וניהול `resultIndex` (`web-speech-engine.js`)
- [x] מימוש `RecognitionController` עם retries/backoff, פרטיות ו-`visibilitychange` (`recognition-controller.js`)
- [x] מימוש `SimulatedSpeechEngine` ופאנל מפתחים `?debug=1` (`simulated-speech-engine.js`, `debug-panel.js`, `scenarios.js`)

## שלב 4 — נרמול עברית ויישור טקסט (Hebrew Alignment)
- [x] מימוש מילון ראשי תיבות, מילות שכיחות נמוכה ווריאציות (`hebrew-dictionary.js`)
- [x] מימוש ממיר מספרים, שנים, תאריכים וקידומות בעברית (`hebrew-numbers.js`)
- [x] מימוש מודול נרמול ומיפוי לטוקנים (`hebrew-normalizer.js`)
- [x] מימוש אלגוריתם יישור מטושטש מקומי בחלון דינמי (`text-matcher.js`)
- [x] מימוש מעקב קריאה עם סמן מאושר מול זמני (`reading-tracker.js`)

## שלב 5 — עמידות לשיחה והתאוששות (Conversation Resilience)
- [x] מימוש מכונת מצבים מלאה (`IDLE..ERROR`), זיהוי דיון ושתיקה, והתאוששות
- [x] מניעת קפיצות שווא על מילים שכיחות ושמות עתידיים (תרחיש ניל ארמסטרונג / באז אולדרין)
- [x] מניעת קפיצה אחורה בחזרות ושחזור לאחר אתחול מחדש של זיהוי הדיבור

## שלב 6 — מצב משחק אינטראקטיבי (Interactive Game)
- [x] מימוש מפרסר תסריטי משחק עם אימות שורות וכתובות תמונה בטוחות (`parser.js`)
- [x] מימוש מנוע משחק עם נעילת שאלות והסתרת תשובות מה-DOM (`game-engine.js`)
- [x] מימוש כרטיס שאלה, רמזים, חשיפת תשובה, ניווט סיבובים וטיימר (`timer.js`)
- [x] הוספת מדריך תחביר משחק מובנה באפליקציה

## שלב 7 — ניקוד וספרייה מקומית (Scoring & Library)
- [x] מימוש ניקוד אופציונלי ל-2–8 שחקנים, undo, לוח קומפקטי ותוצאות סיום (`scoring.js`)
- [x] מימוש ספרייה מקומית ב-IndexedDB עם CRUD, חיפוש, ייבוא וייצוא (`storage.js`, `library.js`)

## שלב 8 — בדיקות, אימות דפדפן וליטוש סופי (QA & Polish)
- [x] כתיבת והרצת חבילת בדיקות אוטומטית מלאה כולל מבחן עומס 10,000 מילים (32/32 עברו)
- [x] בדיקה בדפדפן אמיתי ברזולוציות `1440×900`, `1280×720`, `1024×768`, `800×1280`, `390×844`
- [x] אימות תהליך מקצה לקצה + סקירת צילומי מסך ותיקון ליקויי מובייל/טוסטים/ריווח
- [x] עדכון סופי של `TESTING.md` ו-`TASKS.md` ואימות מוכנות GitHub Pages
