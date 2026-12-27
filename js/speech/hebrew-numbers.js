/**
 * Hebrew spoken number, year, date, percentage, and prefixed-number generator.
 * Produces multiple plausible spoken forms (feminine/masculine, with/without vav, year forms).
 */

const ONES_FEM = ["אפס", "אחת", "שתיים", "שלוש", "ארבע", "חמש", "שש", "שבע", "שמונה", "תשע"];
const ONES_MASC = ["אפס", "אחד", "שניים", "שלושה", "ארבעה", "חמישה", "שישה", "שבעה", "שמונה", "תשעה"];

const TEENS_FEM = [
  "עשר", "אחת עשרה", "שתים עשרה", "שלוש עשרה", "ארבע עשרה",
  "חמש עשרה", "שש עשרה", "שבע עשרה", "שמונה עשרה", "תשע עשרה"
];

const TEENS_MASC = [
  "עשרה", "אחד עשר", "שנים עשר", "שלושה עשר", "ארבעה עשר",
  "חמישה עשר", "שישה עשר", "שבעה עשר", "שמונה עשר", "תשעה עשר"
];

const TENS = [
  "", "עשר", "עשרים", "שלושים", "ארבעים", "חמישים", "שישים", "שבעים", "שמונים", "תשעים"
];

const HUNDREDS = [
  "", "מאה", "מאתיים", "שלוש מאות", "ארבע מאות", "חמש מאות",
  "שש מאות", "שבע מאות", "שמונה מאות", "תשע מאות"
];

const MONTHS_HE = [
  "", "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"
];

function dedupeStrings(arr) {
  return [...new Set(arr.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];
}

function twoDigitsToHebrew(n, gender = "fem") {
  const ones = gender === "masc" ? ONES_MASC : ONES_FEM;
  const teens = gender === "masc" ? TEENS_MASC : TEENS_FEM;
  if (n < 10) return [ones[n]];
  if (n < 20) return [teens[n - 10]];
  const t = Math.floor(n / 10);
  const o = n % 10;
  if (o === 0) return [TENS[t]];
  return [`${TENS[t]} ו${ones[o]}`];
}

function underThousandToHebrew(n, gender = "fem") {
  if (n < 100) return twoDigitsToHebrew(n, gender);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (rem === 0) return [HUNDREDS[h]];
  const remForms = twoDigitsToHebrew(rem, gender);
  const results = [];
  for (const rf of remForms) {
    if (rem < 10) {
      results.push(`${HUNDREDS[h]} ו${rf}`);
      results.push(`${HUNDREDS[h]} ${rf}`);
    } else {
      results.push(`${HUNDREDS[h]} ${rf}`);
      results.push(`${HUNDREDS[h]} ו${rf}`);
    }
  }
  return results;
}

/**
 * Converts a non-negative integer (0..999,999) into multiple natural Hebrew spoken strings.
 */
export function numberToHebrewVariants(n) {
  if (!Number.isInteger(n) || n < 0 || n > 999999) return [];
  if (n === 0) return ["אפס"];

  const results = [];

  if (n < 1000) {
    results.push(...underThousandToHebrew(n, "fem"));
    results.push(...underThousandToHebrew(n, "masc"));
    if (n === 2) results.push("שתי", "שני");
    return dedupeStrings(results);
  }

  const thousands = Math.floor(n / 1000);
  const rem = n % 1000;

  let thousandPrefixes = [];
  if (thousands === 1) {
    thousandPrefixes = ["אלף"];
  } else if (thousands === 2) {
    thousandPrefixes = ["אלפיים"];
  } else if (thousands <= 10) {
    const tWords = {
      3: "שלושת אלפים",
      4: "ארבעת אלפים",
      5: "חמשת אלפים",
      6: "ששת אלפים",
      7: "שבעת אלפים",
      8: "שמונת אלפים",
      9: "תשעת אלפים",
      10: "עשרת אלפים"
    };
    thousandPrefixes = [tWords[thousands]];
  } else {
    for (const tf of underThousandToHebrew(thousands, "fem")) {
      thousandPrefixes.push(`${tf} אלף`);
    }
  }

  if (rem === 0) {
    results.push(...thousandPrefixes);
  } else {
    const remFem = underThousandToHebrew(rem, "fem");
    const remMasc = underThousandToHebrew(rem, "masc");
    const allRem = dedupeStrings([...remFem, ...remMasc]).slice(0, 4);

    for (const tp of thousandPrefixes) {
      for (const rf of allRem) {
        results.push(`${tp} ${rf}`);
        if (rem < 100) {
          results.push(`${tp} ו${rf}`);
        }
      }
    }
  }

  // Common 4-digit year colloquial forms (e.g., 1969 -> "אלף תשע מאות שישים ותשע" and "תשע עשרה שישים ותשע")
  if (n >= 1100 && n <= 2099) {
    const century = Math.floor(n / 100);
    const yearRem = n % 100;
    if (century >= 11 && century <= 19 && yearRem >= 10) {
      const cWord = TEENS_FEM[century - 10];
      const yForms = twoDigitsToHebrew(yearRem, "fem");
      for (const yf of yForms) {
        results.push(`${cWord} ${yf}`);
      }
    }
  }

  return dedupeStrings(results);
}

/**
 * Expands numeric tokens including years, prefixed numbers (ב־1969, מ1948),
 * percentages (50%), and dates (14.5.1948 or 14/5/1948).
 * Returns an array of word-arrays: string[][]
 */
export function expandNumericToken(rawToken) {
  if (!rawToken || typeof rawToken !== "string") return [];
  const clean = rawToken.trim().replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, "");

  // Date pattern: DD.MM.YYYY or DD/MM/YYYY
  const dateMatch = clean.match(/^([בלמכהשו])?[-־]?(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (dateMatch) {
    const [, prefix = "", dStr, mStr, yStr] = dateMatch;
    const day = Number(dStr);
    const month = Number(mStr);
    const year = Number(yStr);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const dayForms = numberToHebrewVariants(day).slice(0, 2);
      const monthName = MONTHS_HE[month];
      const yearForms = numberToHebrewVariants(year).slice(0, 2);
      const out = [];
      for (const df of dayForms) {
        for (const yf of yearForms) {
          const base = `${df} ב${monthName} ${yf}`.split(/\s+/);
          out.push(base);
          if (prefix) {
            const withPref = [...base];
            withPref[0] = `${prefix}${withPref[0]}`;
            out.push(withPref);
          }
        }
      }
      return out;
    }
  }

  // Percentage pattern: 50% or ב-50%
  const pctMatch = clean.match(/^([בלמכהשו])?[-־]?(\d{1,6})%$/);
  if (pctMatch) {
    const [, prefix = "", numStr] = pctMatch;
    const n = Number(numStr);
    const numForms = numberToHebrewVariants(n).slice(0, 3);
    const out = [[numStr, "אחוז"], [numStr, "אחוזים"]];
    for (const nf of numForms) {
      const words = nf.split(/\s+/);
      out.push([...words, "אחוז"]);
      out.push([...words, "אחוזים"]);
      if (prefix) {
        const pw = [...words];
        pw[0] = `${prefix}${pw[0]}`;
        out.push([...pw, "אחוז"]);
      }
    }
    return out;
  }

  // Plain or prefixed integer (with optional commas like 10,000 or hyphen like ב־1969)
  const numMatch = clean.match(/^([בלמכהשו]{1,2})?[-־]?(\d{1,3}(?:,\d{3})+|\d{1,6})$/);
  if (numMatch) {
    const [, prefix = "", rawDigits] = numMatch;
    const digits = rawDigits.replace(/,/g, "");
    const n = Number(digits);
    if (!Number.isInteger(n) || n > 999999) return [];

    const spokenForms = numberToHebrewVariants(n).slice(0, 6);
    const out = [];
    if (prefix) {
      out.push([`${prefix}${digits}`]);
      out.push([prefix, digits]);
      out.push([digits]);
    } else {
      out.push([digits]);
    }

    for (const sf of spokenForms) {
      const words = sf.split(/\s+/);
      if (prefix) {
        const attached = [...words];
        attached[0] = `${prefix}${attached[0]}`;
        out.push(attached);
        out.push([prefix, ...words]);
      }
      out.push(words);
    }

    // Deduplicate word sequences
    const seen = new Set();
    return out.filter((seq) => {
      const key = seq.join(" ");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  return [];
}
