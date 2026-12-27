/**
 * Deterministic speech simulation scenarios with timestamps.
 * Used both in the ?debug=1 developer panel and in automated tests.
 */

export const DEBUG_SCENARIOS = [
  {
    id: "armstrong-discussion",
    label: "ניל ארמסטרונג + דיון באז אולדרין + חזרה",
    description: "קריאה עם שנה, שיחה צדדית המזכירה שם עתידי (באז אולדרין) בלי לקפוץ, וחזרה חלקה לקריאה",
    steps: [
      { atMs: 100, type: "interim", text: "בשנת אלף תשע מאות שישים ותשע" },
      { atMs: 500, type: "final", text: "בשנת אלף תשע מאות שישים ותשע הפך ניל ארמסטרונג" },
      { atMs: 1200, type: "final", text: "רגע איך קראו לבחור השני שהיה איתו?" },
      { atMs: 1900, type: "final", text: "אני חושב שקראו לו באז משהו" },
      { atMs: 2600, type: "final", text: "כן באז אולדרין" },
      { atMs: 3500, type: "interim", text: "לאדם הראשון שדרך" },
      { atMs: 4100, type: "final", text: "לאדם הראשון שדרך על אדמת הירח" },
      { atMs: 5000, type: "final", text: "לצדו השתתף במשימה גם באז אולדרין" }
    ]
  },
  {
    id: "smooth-apollo",
    label: "קריאה רציפה + תיקון ביניים + ראשי תיבות",
    description: "מדמה עדכוני ביניים מתוקנים, קריאה רציפה ונאס״א / ניקוד",
    steps: [
      { atMs: 150, type: "interim", text: "בשנת 1969 הפך" },
      { atMs: 550, type: "revise", text: "בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון" },
      { atMs: 1050, type: "final", text: "בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון שדרך על אדמת הירח" },
      { atMs: 1850, type: "final", text: "לצדו השתתף במשימה גם באז אולדרין בעוד מייקל קולינס המתין להם" },
      { atMs: 2700, type: "final", text: "רגע לפני הנחיתה המחשב של רכב הנחיתה של נאסא התריע על עומס חישובי" }
    ]
  },
  {
    id: "restart-recovery",
    label: "ניתוק מיקרופון והתאוששות אוטומטית",
    description: "קריאה, ניתוק מפתיע של סשן הזיהוי, אתחול מחדש וחזרה לקריאה",
    steps: [
      { atMs: 150, type: "final", text: "בשנת 1969 התרחש אחד האירועים המשמעותיים ביותר" },
      { atMs: 900, type: "end" },
      { atMs: 1900, type: "final", text: "בתולדות האנושות משימה אחת של נאסא הצליחה לעשות משהו" }
    ]
  },
  {
    id: "trivia-round-1",
    label: "הקראת פתיחת סיבוב טריוויה (עד גבול שאלה)",
    description: "מקריא את פסקת הפתיחה של דוגמת הטריוויה ומאמת נעילה בשאלה",
    steps: [
      { atMs: 150, type: "final", text: "בשנת אלף תשע מאות שישים ותשע התרחש אחד האירועים המשמעותיים ביותר בתולדות האנושות" },
      { atMs: 1100, type: "final", text: "משימה אחת של נאסא הצליחה לעשות משהו שאיש לא עשה לפניה" },
      { atMs: 2000, type: "final", text: "ומיליוני צופים ברחבי העולם עצרו את הנשימה" },
      { atMs: 2900, type: "final", text: "ניל ארמסטרונג היה מפקד משימת אפולו 11" }
    ]
  }
];
