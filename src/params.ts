/**
 * The engine's tunable settings: numbers and switches that decide how sure
 * an answer must be, kept in one place so they can be tuned on the dev
 * splits rather than rewritten as rules. Each default is the best value
 * found so far; OTR_PARAMS (JSON) overrides any of them for a run, e.g.
 * OTR_PARAMS='{"agreeFactor":3}'. A setting it doesn't name, or a value of
 * the wrong kind, stops the process at start rather than run on a guess.
 * scripts/tuning runs the trials; keep development logs privately.
 */
import { MAP_STATES } from "./coverage.js";

export interface Params {
  /** Geocoders never asked, whatever keys are set (geocoding/registry.ts).
   *  On the dev splits Mapbox, HERE and Google stood in for one another,
   *  so Mapbox, the cheapest, is kept. */
  disabledGeocoders: string[];
  /** Pelias may return one house from several of its datasets (OpenAddresses,
   *  NAD, Overture): exact matches all within this many metres of its first
   *  are one answer, its margin widened to reach them; farther apart, they
   *  are different places (geocoding/providers/pelias.ts). */
  peliasDuplicateMetres: number;
  /** Two geocodes agree when no farther apart than this many times the
   *  larger of their margins (geocoding/agreement.ts)... */
  agreeFactor: number;
  /** ...and never farther apart than this. */
  agreeCapMetres: number;
  /** The smallest margin each accuracy class gets (geocoding/types.ts). */
  minMarginMetres: { rooftop: number; parcel: number; point: number; interpolated: number };
  /** An interpolated point (a guess along the street's house-number range)
   *  widens a more precise group's margin to reach it, and two of them can
   *  stand as a second place against it (geocoding/agreement.ts). Off, they
   *  only support a placement. Measured off on 2026-10-23 (dev, against a
   *  same-day baseline): one address more right, one more wrong (an
   *  unincorporated King County address the interpolated point kept out of
   *  Renton). Kept on. */
  interpolatedWidens: boolean;
  /** When refining a placement near a line, two points sharper than it
   *  from different datasets (a Geocodio and an Esri rooftop) that agree
   *  with each other replace it, even where they disagree with it; off, a
   *  sharper point is used only inside the placement's margin
   *  (geocoding/locator.ts). On 2026-11-15 (release data-2026-11-12):
   *  dev, history and boundary unchanged, also with point and interpolated
   *  margins widened to 150 and 300 m to force near-line placements; the
   *  dev splits hold almost no address it decides. On 15 live refusals near
   *  a line it answered 7 (IL, CO, TX), each matching the state's own lookup
   *  where one exists. Turned on 2026-11-18, with zipSameTotal: dev
   *  unchanged again (5,300/4/13) on release data-2026-11-17, and 11 of 40
   *  refused live addresses answered. No split near lines measures it yet. */
  rooftopPairOverrides: boolean;
  /** A geocoder's street that differs from the typed one only by a missing
   *  or extra direction is taken when the typed ZIP has only that street by
   *  that name (geocoding/providers/match.ts). Off, directions must agree.
   *  Measured on 2026-11-15 with every recorded no-match asked again (the
   *  replays keep matched points, so a matcher change needs fresh answers):
   *  dev 5,300 → 5,301 right, 4 → 4 wrong, 13 → 12 declined; typos split
   *  and eval unchanged (368/0/5; 1,989/1/9). Needs zip_street_names'
   *  directions (refresh); without them only the range states' streets
   *  count. */
  directionFromZipStreets: boolean;
  /** The widest circle disagreeing geocodes may be placed within
   *  (geocoding/locator.ts). */
  wideMetres: number;
  /** A lone dataset's point outside the typed city's outline is still
   *  trusted when it lies in the typed ZIP's Census area and in no other
   *  rated city: a rural address with a town's mailing name
   *  (geocoding/locator.ts). */
  lonePointOutsideCity: boolean;
  /** How far past its Census area an address with that ZIP may be, for an
   *  address no geocoder places (rates/map.ts). */
  zipMarginMetres: number;
  /** An address no geocoder places, in a ZIP whose widened area rated
   *  outlines cross, is answered when every piece they cut it into has the
   *  same total (rates/map.ts); off, every rated outline must hold all of
   *  it. At most zipSameTotalMaxPieces pieces are read. A piece under
   *  zipSameTotalSliverSquareMetres whose outlines all reach far into the
   *  area (an overlap or gap between neighbours' simplified outlines) is
   *  left out; one in a small outline is kept, and can only refuse. On 2026-11-15 dev and history were
   *  unchanged (no dev address is unplaced in such a ZIP); a live refusal in
   *  Norfolk, VA (23503, 6% in Norfolk and Hampton alike) was answered.
   *  Turned on 2026-11-18 with rooftopPairOverrides (see there). */
  zipSameTotal: boolean;
  zipSameTotalMaxPieces: number;
  zipSameTotalSliverSquareMetres: number;
  /** Square metres of a ZIP's widened area that may fall between the state's
   *  county outlines (slivers left by simplifying neighbours apart) and the
   *  counties still count as holding all of it (rates/map.ts). At 1,000 on
   *  2026-10-23: a Pennsylvania address 42 m² short of covered answered, no
   *  new wrong rate (dev, against a same-day baseline). */
  zipAreaGapSquareMetres: number;
  /** A map point this sure, agreed by two datasets, outweighs a street range
   *  (rates/ranges.ts). 0: the range that holds the house always answers
   *  (streetOverMap); at 40 the map overrode three right ranges on dev. */
  preciseMetres: number;
  /** Where a street range that holds this very house and the map point's
   *  outlines disagree, and the point isn't precise enough to outweigh the
   *  range (preciseMetres), the range answers; off, the address is declined
   *  (rates/ranges.ts). A house between listed ones still declines. On
   *  2026-10-23, with preciseMetres 0 (the range always outweighs the map
   *  point): dev 5,297 → 5,301 right, 7 → 4 wrong, 13 → 12 declined; eval
   *  1,986 → 1,990 right, 2 → 1 wrong, 11 → 8 declined, against same-day
   *  baselines. Five of those answers are the state's address database where
   *  its map says otherwise, counted right as the database is official. */
  streetOverMap: boolean;
  /** Where a state's own lookup is on (STATE_LOOKUPS) and will be asked (a
   *  point within lookupMaxMarginMetres, as located or sharpened by
   *  lookupSharpen), a street range that disagrees with
   *  the map point declines locally instead, so the lookup answers at the
   *  point; if the lookup then fails or gives two rates, the address stays
   *  refused (rates/ranges.ts). streetOverMap still holds elsewhere. On 2026-11-21 (data-2026-11-17, STATE_LOOKUPS=MO):
   *  r5-dev 965 → 966 right, 3 → 2 wrong, 4 declined; dev, history and
   *  boundary unchanged (5,301 / 4 / 12; 1,054 / 0 / 18; 2,582 / 7 / 247). */
  lookupSettlesConflict: boolean;
  /** A point in a range state's tax zone for a town that the ZIP's file
   *  doesn't list and that levies nothing of its own takes the county's
   *  town-less area (rates/range-polygons.ts). */
  zoneBeyondZip: boolean;
  /** When a looked-up ZIP+4 and a state's own tax outlines disagree, the
   *  outlines answer; off, the address is declined locally so a state lookup
   *  can settle it, as outlines may be stale (rates/ranges.ts). */
  outlinesOverZip4: boolean;
  /** Taxes collected only by vendors located in their area, as "STATE:type"
   *  (rates/ranges.ts): left out of the rate on a sale delivered to an
   *  address there, and named in the answer's source. Wyoming's resort
   *  districts (type 69: Teton Village, Grand Targhee, 2%) are collected
   *  only by vendors physically in the district (WY Department of Revenue). */
  vendorOnlyTaxes: string[];
  /** How a state's own lookup (for the states STATE_LOOKUPS names) is used
   *  (rates/index.ts): "tiebreak" asks it only for an address the loaded
   *  data declines; "first" asks it before the loaded data, which answers
   *  only where the lookup can't. Missouri is always a tiebreak. */
  stateLookupAs: "tiebreak" | "first";
  /** When a state's lookup gives two rates across the point's margin, ask
   *  once for a sharper point and try again (rates/index.ts). */
  lookupSharpen: boolean;
  /** A state's lookup is asked only at a point this sure: it is read at the
   *  point and four edges of its margin, which can miss a town inside a
   *  wider one (rates/index.ts). */
  lookupMaxMarginMetres: number;
  /** An address inside an outline that adds nothing on the sale date, but
   *  whose jurisdiction's rate starts later, on the day its source first
   *  lists rates like it, is refused: whether it taxed on the date isn't
   *  known (rates/map.ts). On the boundary benchmark this is every wrong
   *  Texas answer for a past date: districts its loader knows only from the
   *  current quarter's list. */
  refuseBeforeFirstRate: boolean;
  /** A range state whose boundary file lists only the rows in force on its
   *  edition (Missouri's) answers no date before that edition from its
   *  ranges (rates/ranges.ts); its map and state lookup still may. On the
   *  history split, Missouri's ZIP-wide answers for past dates were wrong
   *  3 times in 17; its dated state lookup, 0 in 77. */
  refuseBeforeRangesListed: boolean;
  /** Where the address could be in another combination of jurisdictions
   *  with the same total rate, refuse it rather than answer the rate with
   *  its parts marked uncertain (rates/map.ts, rates/ranges.ts). */
  breakdownMustAgree: boolean;
  /** Metres added to a point's margin at a line, by map state, for how far
   *  a loaded outline may be from the state's own (rates/map.ts). Widens
   *  refusals as well as alternatives. Every map state is named; the
   *  boundary benchmark finds Texas's published outlines up to about 80 m
   *  from the Comptroller's own lookup: at a rooftop's margin, Texas at 0 m
   *  gives 15 wrong rates of 1,194 points near lines, 25 m gives 7 (and 94
   *  more refusals), 80 m gives 2; the address dev splits are unchanged at
   *  25 m. */
  outlineMarginMetres: Record<string, number>;
  /** Within this many metres of a line, a neighbour with the same rate but
   *  other jurisdictions is listed as an alternative, even beyond the
   *  point's margin (rates/map.ts). It only marks the breakdown uncertain;
   *  it never refuses a rate. On the boundary benchmark (TX, AZ, VA, SC,
   *  rooftop margin), 0 leaves 6 wrong breakdowns unmarked; 60 marks all of
   *  them, and marks 99 right ones uncertain as well (21 at 0). */
  breakdownMarginMetres: number;
  /** A misspelled street is read as another when this alike, and this far
   *  ahead of the next (rates/streets/correct.ts). */
  spellingMinSimilarity: number;
  spellingMinLead: number;
  /** describe= (taxability/describe.ts). Measured with
   *  `pnpm bench taxability --describe` on the dev cases (both modes) and
   *  the blind and rule-targeted batches, 0 wrong required; the full
   *  calibration record is kept outside the repository.
   *
   *  The picker's probability a code, with its narrower kinds, needs before
   *  the text's code is used (0.9)... */
  describeCodeAccept: number;
  /** ...and that a tax's cases the rules treat alike need together before
   *  the text settles the tax (0.9). */
  describeConditionAccept: number;
  /** With no code accepted, the codes at or above this are candidates. */
  describeCandidateFloor: number;
  /** Whether a price or a count in the text may settle a case that turns
   *  on an amount or a count of units (off: a line's price isn't the sale's
   *  total; "one tart, two muffins..." was read as fewer than six). */
  describeReadsAmounts: boolean;
  describeReadsCounts: boolean;
  /** A case question the first pick leaves open is asked as one yes-or-no
   *  question per option: one at describeBinaryAccept settles it, unless an
   *  option with another effect reaches describeBinaryVeto (0.95/0.9: 0.9/0.9
   *  made fl-02 wrong). */
  describeBinaryFallback: boolean;
  describeBinaryAccept: number;
  describeBinaryVeto: number;
  /** The fallback's case stands only where the first pick leans no further
   *  to another effect (guards d2-sk-13). */
  describeFallbackAgree: boolean;
  /** With no one code, codes whose answers agree tax by tax are pooled at
   *  describeCodePoolAccept (0.95: 0.9 made d2-nt-04 wrong). */
  describeCodePooling: boolean;
  describeCodePoolAccept: number;
  /** Whether a code whose settled rule lists exceptions may be pooled, once
   *  the text establishes its usual case against them (off cost 4 dev
   *  answers; pooling them unchecked made a packaged-knife bagel 0%). */
  describePoolExceptions: boolean;
  /** A code read from the text whose definition turns on a fact (DEFINING)
   *  is used only where the mean yes of its defining questions reaches this
   *  (0.5; 0.4 made r17 wrong, 0.6 lost a targeted item). */
  describeDefiningAccept: number;
  describeDefiningCheck: boolean;
  /** How the defining fact is asked: "binary", "three" (yes / not stated /
   *  contradicted) or "both", their mean ("three" alone made r17 wrong). */
  describeDefiningAsk: "binary" | "three" | "both";
  /** The open-case question says a fact stated by its absence fits only
   *  where the text says so (off: it lowered plainly stated picks; the
   *  confirmation below keeps r21 open). */
  describeSilenceRule: boolean;
  /** Which accepted cases are confirmed by their own questions: "all",
   *  "negative" (stated by an absence or a limit) or "none" ("none" makes
   *  r21 wrong; "all" cost dev 31 code and 37 text answers). */
  describeConfirm: "all" | "negative" | "none";
  /** A confirmation's yes, of the yes-or-no or the three-way question
   *  (0.5; 0.6 lost 2 dev answers). */
  describeConfirmAccept: number;
  /** The pick's top code, narrower than the code accepted and with a
   *  defining fact, is tried first, its fact at describeNarrowAccept (+13
   *  dev text answers). */
  describeNarrowByDefining: boolean;
  describeNarrowAccept: number;
  /** With no code at the bar, a sole candidate: one code with its kinds at
   *  describeSoleFloor or more, holding describeSoleShare of the codes'
   *  probability, NONE and UNCLEAR together at most describeSoleNone; used
   *  only if the text establishes its definition (looser settings made
   *  d2-nt-04, ny-24 and r42 wrong). */
  describeSoleCandidate: boolean;
  describeSoleShare: number;
  describeSoleFloor: number;
  describeSoleNone: number;
  /** A case the first pick puts under this names no need. */
  describeNeedsFloor: number;
  /** The code question also asks whether the line names several different
   *  items; at describeItemsAccept, a code answers only where every item is
   *  of it, else needs one_item. */
  describeItemsCheck: boolean;
  describeItemsAccept: number;
  /** A broader code accepted only because its kinds reach the bar together
   *  has its definition checked as a sole candidate's (b3-56). */
  describeCheckBroadened: boolean;
  /** Second models (OpenRouter ids; empty: off). Where Jev leans to a code
   *  under the bar, at describeSecondFloor or more, holding
   *  describeSecondShare of the codes' probability, every model must pick
   *  it too; a case may be lifted the same way at describeSecondCaseFloor
   *  (1: never), where Jev finds every part of it stated. Codes only, 0.97:
   *  0 wrong everywhere, +8 answers; one model, or cases lifted, made
   *  answers wrong. */
  describeSecond: string[];
  describeSecondFloor: number;
  describeSecondCodes: boolean;
  describeSecondCaseFloor: number;
  describeSecondShare: number;
}

const DEFAULTS: Params = {
  disabledGeocoders: ["google", "here"],
  peliasDuplicateMetres: 50,
  agreeFactor: 1,
  agreeCapMetres: 250,
  minMarginMetres: { rooftop: 15, parcel: 25, point: 40, interpolated: 75 },
  interpolatedWidens: true,
  wideMetres: 20_000,
  lonePointOutsideCity: true,
  rooftopPairOverrides: true,
  directionFromZipStreets: true,
  zipMarginMetres: 2_000,
  zipSameTotal: true,
  zipSameTotalMaxPieces: 400,
  zipSameTotalSliverSquareMetres: 1_000,
  zipAreaGapSquareMetres: 1_000,
  preciseMetres: 0,
  streetOverMap: true,
  lookupSettlesConflict: true,
  zoneBeyondZip: true,
  outlinesOverZip4: false,
  vendorOnlyTaxes: ["WY:69"],
  stateLookupAs: "tiebreak",
  lookupSharpen: true,
  lookupMaxMarginMetres: 1_000,
  refuseBeforeFirstRate: true,
  breakdownMustAgree: false,
  refuseBeforeRangesListed: true,
  outlineMarginMetres: { ...Object.fromEntries(MAP_STATES.map((s) => [s, 0])), TX: 25 },
  breakdownMarginMetres: 60,
  spellingMinSimilarity: 0.45,
  spellingMinLead: 0.08,
  describeCodeAccept: 0.9,
  describeConditionAccept: 0.9,
  describeCandidateFloor: 0.05,
  describeReadsAmounts: false,
  describeReadsCounts: false,
  describeBinaryFallback: true,
  describeBinaryAccept: 0.95,
  describeBinaryVeto: 0.9,
  describeFallbackAgree: true,
  describeCodePooling: true,
  describeCodePoolAccept: 0.95,
  describePoolExceptions: true,
  describeDefiningAccept: 0.5,
  describeDefiningCheck: true,
  describeDefiningAsk: "both",
  describeSilenceRule: false,
  describeConfirm: "negative",
  describeConfirmAccept: 0.5,
  describeNarrowByDefining: true,
  describeNarrowAccept: 0.9,
  describeSoleCandidate: true,
  describeSoleShare: 0.95,
  describeSoleFloor: 0.8,
  describeSoleNone: 0.05,
  describeNeedsFloor: 0.05,
  describeItemsCheck: true,
  describeItemsAccept: 0.9,
  describeCheckBroadened: true,
  describeSecond: [],
  describeSecondFloor: 0.6,
  describeSecondCodes: true,
  describeSecondCaseFloor: 1,
  describeSecondShare: 0.97,
};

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
  const params = structuredClone(DEFAULTS) as unknown as Record<string, unknown>;
  if (!raw) return params as unknown as Params;
  let given: Record<string, unknown>;
  try {
    given = JSON.parse(raw);
  } catch {
    throw new Error("OTR_PARAMS isn't valid JSON");
  }
  const unknown = Object.keys(given).filter((k) => !(k in DEFAULTS));
  if (unknown.length) throw new Error(`OTR_PARAMS names unknown settings: ${unknown.join(", ")}`);
  for (const [key, value] of Object.entries(given)) params[key] = checked(key, value, params[key]);
  return params as unknown as Params;
}

/** Read once, at start; modules read it where they use it, so a test may
 *  change one for the rest of its file. */
export const PARAMS: Params = read();
