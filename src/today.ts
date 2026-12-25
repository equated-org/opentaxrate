/**
 * Today's date where the sale is. A lookup sent without a date means today
 * at the address: at 5 p.m. in Los Angeles it is already tomorrow in UTC, so
 * the UTC date would answer the last evening of a quarter with the next
 * quarter's rate, or refuse it.
 *
 * A state that spans time zones reads the one most of its people live in.
 */
const ZONES: Record<string, string> = {
  "America/New_York": "CT DC DE FL GA IN KY MA MD ME MI NC NH NJ NY OH PA RI SC VA VT WV",
  "America/Chicago": "AL AR IA IL KS LA MN MO MS ND NE OK SD TN TX WI",
  "America/Denver": "CO ID MT NM UT WY",
  "America/Phoenix": "AZ",
  "America/Los_Angeles": "CA NV OR WA",
  "America/Anchorage": "AK",
  "Pacific/Honolulu": "HI",
  "America/Toronto": "ON QC",
  "America/Halifax": "NB NS PE",
  "America/St_Johns": "NL",
  "America/Winnipeg": "MB",
  "America/Regina": "SK",
  "America/Edmonton": "AB NT",
  "America/Vancouver": "BC",
  "America/Whitehorse": "YT",
  "America/Iqaluit": "NU",
};

const DAYS = new Map<string, Intl.DateTimeFormat>();
for (const [timeZone, states] of Object.entries(ZONES)) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const state of states.split(" ")) DAYS.set(state, day);
}

/** YYYY-MM-DD at `at` in the state or province; the UTC day for one we don't cover. */
export const todayIn = (state: string, at = new Date()): string =>
  DAYS.get(state.toUpperCase())?.format(at) ?? at.toISOString().slice(0, 10);

/** "2026Q4" for the calendar quarter holding a day. */
export const quarterOf = (day: string) => `${day.slice(0, 4)}Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
