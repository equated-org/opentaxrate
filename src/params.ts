/** Engine defaults. OTR_PARAMS overrides individual settings for a run,
 * e.g. OTR_PARAMS='{"agreeFactor":3}'. Measure changes with pnpm bench. */
import { MAP_STATES } from "./coverage.js";

const DEFAULTS = {
  // Geocoding
  /** Skip these providers even with keys. Mapbox covered the same dev cases at lower cost. */
  disabledGeocoders: ["google", "here"],
  /** Merge exact Pelias matches within this distance of the first, widening the margin to include them. */
  peliasDuplicateMetres: 50,
  /** Two geocodes can differ by this multiple of the larger margin, up to agreeCapMetres. */
  agreeFactor: 1,
  agreeCapMetres: 250,
  /** Minimum uncertainty radius by accuracy class. */
  minMarginMetres: { rooftop: 15, parcel: 25, point: 40, interpolated: 75 },
  /** Let interpolated points widen a group or form a competing pair. Off added one right and one wrong on dev (2026-10-23). */
  interpolatedWidens: true,
  /** Maximum radius for placing disagreeing geocodes. */
  wideMetres: 20_000,
  /** Trust a lone point outside the mailing city if inside its ZIP and no other rated city. */
  lonePointOutsideCity: true,
  /** Two sharper points from independent datasets can replace a conflicting placement.
   * On 2026-11-15 this settled 7 of 15 live refusals near boundaries. Dev, history and boundary scores held steady. */
  rooftopPairOverrides: true,
  /** Allow a missing or extra direction when the ZIP has just one street by that name.
   * Replaying unmatched addresses on 2026-11-15 added one right on dev with no new wrong answers. */
  directionFromZipStreets: true,

  // ZIP coverage when no geocoder places an address
  /** Widen the Census ZIP area by this distance. */
  zipMarginMetres: 2_000,
  /** Accept a split ZIP if every significant piece has the same total.
   * Settled Norfolk 23503 at 6% with no dev or history changes (2026-11-15). */
  zipSameTotal: true,
  /** Stop subdividing a ZIP at this limit. */
  zipSameTotalMaxPieces: 400,
  /** Ignore smaller gaps or overlaps only when all surrounding outlines extend well into the ZIP. */
  zipSameTotalSliverSquareMetres: 1_000,
  /** Allow this much uncovered area between county outlines. Covered a 42 m² gap in PA with no new dev errors (2026-10-23). */
  zipAreaGapSquareMetres: 1_000,

  // Street ranges, map conflicts and state lookups
  /** A map point agreed by two datasets can override a house range at this margin. Zero disables it. At 40 m it overrode three correct dev ranges. */
  preciseMetres: 0,
  /** Experimental last resort for a split ZIP. Maximum span in house numbers
   * on a street filed entirely in one area. Zero keeps the normal refusal. */
  uniformStreetGap: 0,
  /** Prefer a range containing the house over a conflicting map unless preciseMetres applies.
   * With preciseMetres zero on 2026-10-23, dev wrong fell from 7 to 4 and eval wrong from 2 to 1. */
  streetOverMap: true,
  /** Defer a range conflict to an enabled state lookup if the point qualifies. Refuse if that lookup fails.
   * On 2026-11-21 Missouri r5-dev wrong fell from 3 to 2. Dev, history and boundary scores held steady. */
  lookupSettlesConflict: true,
  /** Use the county area for an unlisted town in a tax zone when the town charges nothing. */
  zoneBeyondZip: true,
  /** Prefer state outlines over a conflicting ZIP+4. Otherwise leave the conflict to the state lookup. */
  outlinesOverZip4: false,
  /** Exclude vendor-only districts from delivery rates and note them in the source.
   * Wyoming type 69 covers resort districts including Teton Village and Grand Targhee. */
  vendorOnlyTaxes: ["WY:69"],
  /** Ask an enabled state lookup first or only after local refusal. Missouri always breaks ties. */
  stateLookupAs: "tiebreak" as "tiebreak" | "first",
  /** Retry with a sharper point when the state lookup finds two rates inside the margin. */
  lookupSharpen: true,
  /** Largest margin at which to ask a state lookup. */
  lookupMaxMarginMetres: 1_000,
  /** Refuse dates before a component first appears if its start coincides with the first available source edition. */
  refuseBeforeFirstRate: true,
  /** Refuse equal totals with different components instead of listing alternatives. */
  breakdownMustAgree: false,
  /** Skip current-only ranges before their edition. Missouri history had 3 errors in 17 ZIP answers and 0 in 77 dated lookups. */
  refuseBeforeRangesListed: true,

  // Boundaries and street spelling
  /** Add uncertainty by map state. In Texas, 25 m cut boundary errors from 15 to 7 in 1,194 cases at a cost of 94 more refusals. */
  outlineMarginMetres: { ...Object.fromEntries(MAP_STATES.map((s) => [s, 0])), TX: 25 } as Record<string, number>,
  /** Flag nearby alternative breakdowns without refusing the total.
   * At 60 m all six missed breakdowns were flagged, along with 99 correct ones (boundary set). */
  breakdownMarginMetres: 60,
  /** Require both a minimum spelling match and a lead over the next street. */
  spellingMinSimilarity: 0.45,
  spellingMinLead: 0.08,

  // Product descriptions (taxability/describe.ts)
  /** Minimum probability for a code including its narrower kinds. */
  describeCodeAccept: 0.9,
  /** Minimum combined probability for cases with the same tax treatment. */
  describeConditionAccept: 0.9,
  /** Show candidates above this floor when no code is accepted. */
  describeCandidateFloor: 0.05,
  /** Allow text to settle amount or count conditions. A line price can differ from the sale total. */
  describeReadsAmounts: false,
  /** Mixed items such as one tart and two muffins can give a misleading unit count. */
  describeReadsCounts: false,
  /** Ask one yes/no question per unresolved option. A competing effect at the veto threshold blocks acceptance.
   * Lowering acceptance to 0.9 made fl-02 wrong. */
  describeBinaryFallback: true,
  describeBinaryAccept: 0.95,
  describeBinaryVeto: 0.9,
  /** Require the first pick to support the fallback at least as strongly as any other effect (d2-sk-13). */
  describeFallbackAgree: true,
  /** Combine probabilities for codes that agree on every tax. A 0.9 threshold made d2-nt-04 wrong. */
  describeCodePooling: true,
  describeCodePoolAccept: 0.95,
  /** Pool codes with exceptions only after confirming the usual case. Disabling this lost four dev answers. */
  describePoolExceptions: true,
  /** Minimum mean support for facts required by a code. At 0.4 r17 failed, at 0.6 a targeted case was lost. */
  describeDefiningAccept: 0.5,
  describeDefiningCheck: true,
  /** Ask yes/no, ask yes/unstated/contradicted, or average both. Three-way alone failed r17. */
  describeDefiningAsk: "both" as "binary" | "three" | "both",
  /** Require explicit support for facts defined by absence. Enabling this lowered scores for plainly stated facts. */
  describeSilenceRule: false,
  /** Confirm all cases, only absences and limits, or none. No confirmation failed r21. Confirming all lost 31 code and 37 text answers. */
  describeConfirm: "negative" as "all" | "negative" | "none",
  /** Minimum support for confirmation. At 0.6 two dev answers were lost. */
  describeConfirmAccept: 0.5,
  /** Try the top narrower code when its defining fact is supported. Added 13 dev text answers. */
  describeNarrowByDefining: true,
  describeNarrowAccept: 0.9,
  /** Accept a sole candidate only with a confirmed definition, enough probability and share,
   * and low combined NONE and UNCLEAR probability. Looser settings failed d2-nt-04, ny-24 and r42. */
  describeSoleCandidate: true,
  describeSoleShare: 0.95,
  describeSoleFloor: 0.8,
  describeSoleNone: 0.05,
  /** Ignore possible missing facts below this probability. */
  describeNeedsFloor: 0.05,
  /** When several items are named, require one code covering them all or ask for one item. */
  describeItemsCheck: true,
  describeItemsAccept: 0.9,
  /** Check a broader code's definition when only its narrower kinds together reach the threshold (b3-56). */
  describeCheckBroadened: true,
  /** Optional OpenRouter model IDs. An empty list disables second opinions.
   * All models must agree. Codes alone at 0.97 added eight answers without errors. Including cases introduced errors. */
  describeSecond: [] as string[],
  describeSecondFloor: 0.6,
  describeSecondCodes: true,
  describeSecondCaseFloor: 1,
  describeSecondShare: 0.97,
};

export type Params = typeof DEFAULTS;

/** The value OTR_PARAMS gives `key`, or an error saying why it can't be. */
function checked(key: string, value: unknown, fallback: unknown): unknown {
  const fail = (why: string): never => { throw new Error(`OTR_PARAMS: ${key} ${why}`); };
  if (Array.isArray(fallback)) {
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) fail("must be a list of names");
    return value;
  }
  if (typeof fallback === "object" && fallback) {
    if (typeof value !== "object" || !value || Array.isArray(value)) fail("must be an object");
    const given = value as Record<string, unknown>;
    for (const k of Object.keys(given)) {
      if (!(k in fallback)) fail(`has no ${k}`);
      checked(`${key}.${k}`, given[k], (fallback as Record<string, unknown>)[k]);
    }
    return { ...fallback, ...given };
  }
  if (typeof value !== typeof fallback) fail(`must be a ${typeof fallback}`);
  if (typeof value === "number" && !(Number.isFinite(value) && value >= 0)) fail("must be a number of 0 or more");
  return value;
}

function read(): Params {
  const raw = process.env.OTR_PARAMS;
  const params = structuredClone(DEFAULTS) as Record<string, unknown>;
  if (!raw) return params as Params;
  let given: Record<string, unknown>;
  try {
    given = JSON.parse(raw);
  } catch {
    throw new Error("OTR_PARAMS isn't valid JSON");
  }
  const unknown = Object.keys(given).filter((k) => !(k in DEFAULTS));
  if (unknown.length) throw new Error(`OTR_PARAMS names unknown settings: ${unknown.join(", ")}`);
  for (const [key, value] of Object.entries(given)) params[key] = checked(key, value, params[key]);
  return params as Params;
}

/** Read once, at start; modules read it where they use it, so a test may
 *  change one for the rest of its file. */
export const PARAMS: Params = read();
