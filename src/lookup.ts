/**
 * One rate lookup as the API and the CLI ask it: the address placed on the
 * map by a staged locator only when the engine needs it. Given a trace, the
 * engine records how it placed the address, and the outlines it tested are
 * drawn near the point for display.
 */
import { addressRates, type AddressRate, type Trace } from "./rates/index.js";
import { outlineGeometry } from "./rates/shapes.js";
import { createLocator } from "./geocoding/index.js";
import { addressStandardizer } from "./standardize/index.js";
import { geocoderProviders } from "./geocoding/registry.js";
import { EVERY_PROVIDER, type ProviderPolicy } from "./access.js";
import { JEV_PRICE, toMicros, type AccountBudget } from "./credits.js";
import { jevChoice, type StreetPicker } from "./rates/streets/jev.js";
import { regionsAt, type Regions } from "./regions.js";
import { matchSellerAreas } from "./taxability/geography.js";
import { validPoint, marginOf } from "./geocoding/types.js";
import { compiledOf } from "./taxability/compile.js";
import type { TaxAreas } from "./taxability/compile.js";
import type { LocatedPoint, Locate } from "./geocoding/types.js";
import { type SaleFacts } from "./taxability/facts.js";
import { loadRules, namedCode, taxabilityByCode, type SentCode, type Taxability } from "./taxability/index.js";
import { describedTaxability, type Described } from "./taxability/describe.js";
import { cachedPicker, jevPicker, memoryStore, openRouterPicker, paidPicker as paidDescribe, type Picker } from "./taxability/picker.js";
import { RateError } from "./errors.js";
import type { GeocodeTrace } from "./geocoding/locator.js";
import { PARAMS } from "./params.js";
import { sql } from "drizzle-orm";
import { db } from "./db/client.js";
import { todayIn } from "./today.js";

export type LookupResult = AddressRate & {
  /** Only on a date still to come (ratesAsOf below). */
  ratesAsOf?: string | null; taxability?: Record<string, Taxability | Described>; regions?: Regions };

export interface RateQuery {
  state: string;
  street: string;
  city: string;
  zip?: string;
  /** YYYY-MM-DD; today when absent. */
  date?: string;
  /** What was sold, one or more codes as sent (a raw row code answers as
   *  its named code); adds how each is taxed there (taxability/). */
  codes?: SentCode[];
  site?: "seller";
  facts?: SaleFacts;
  /** What was sold, in plain words, alone or beside one code
   *  (taxability/describe.ts). */
  describe?: string;
}

/** How far around the point a traced outline is drawn: at least 3 km, and
 *  far enough to include the nearest edge of an outline that charges, so the
 *  line that settled the rate is on the map, up to 20 km. */
const TRACE_CLIP_METRES = { min: 3_000, max: 20_000 };

export interface LookupOptions {
  trace?: Trace;
  /** Provider outcomes only, for the keyed request log on refusal. */
  geocoding?: GeocodeTrace[];
  regions?: boolean;
  includeFacts?: boolean;
  /** The outside services this lookup may use (access.ts); every one when
   *  absent, as for the CLI. */
  policy?: ProviderPolicy;
  /** Pays for paid providers and records what they cost: an account's
   *  allowance (credits.ts). The vendors' shared caps alone when absent. */
  budget?: AccountBudget;
}

/** The day the state's rates were last loaded, for a sale date still to come:
 *  what the state publishes after it isn't in the answer. Null where the
 *  rate comes from a table kept in code, which has no load date. */
async function ratesAsOf(state: string): Promise<string | null> {
  const [row] = await db.execute<{ day: string | null }>(state === "CA"
    ? sql`select (max(observed_at) at time zone 'UTC')::date::text as day from source_snapshots where source = 'ca-tax-history'`
    : sql`select (max(loaded_at) at time zone 'UTC')::date::text as day from sales_tax_data_releases where state = ${state} and kind = 'rates'`);
  return row?.day ?? null;
}

export async function lookUpRate(q: RateQuery, options: LookupOptions = {}): Promise<LookupResult> {
  const { trace, policy = EVERY_PROVIDER, budget } = options;
  const state = q.state.toUpperCase();
  const date = q.date ?? todayIn(state);
  const locator = createLocator({ street: q.street, city: q.city, state, zip: q.zip }, { trace, providers: geocoderProviders(policy), budget });
  let lastPoint: LocatedPoint | null = null;
  const locate: Locate = async need => {
    const point = await locator(need);
    lastPoint = point;
    return point;
  };
  const standardizer = addressStandardizer(policy, budget);
  const found = addressRates.at(
    {
      state,
      street: q.street,
      city: q.city,
      zip: q.zip,
      locate,
      standardize: standardizer && (() => standardizer({ street: q.street, city: q.city, state, zip: q.zip })),
      pickStreet: !policy.allows("jev") ? null : budget ? paidPicker(budget) : undefined,
      trace,
    },
    date,
  );
  try {
    const placed = await found;
    const general = date > todayIn(state) ? { ...placed, ratesAsOf: await ratesAsOf(state) } : placed;
    const placement: Locate = () => lastPoint ? Promise.resolve(lastPoint) : locate();
    const rules = q.describe || q.codes?.length ? await loadRules() : undefined;
    let areas: TaxAreas | undefined;
    if (rules?.areaVersion) {
      // The address places each separate tax's area. Without site=seller it
      // is where the buyer receives the sale, not the seller's location: a
      // tax owed where the seller is then asks about it (compile.ts located).
      const sellerUnknown = q.site !== "seller" ? { sellerUnknown: true as const } : {};
      areas = Object.assign(new Map(), sellerUnknown);
      const relevant = q.describe
        ? [...(rules.separate?.keys() ?? [])].some(k => k.startsWith(state + ":additional:"))
        : q.codes?.some(code => compiledOf(rules).additionalFor(state, [], namedCode(code)!, date, areas).length);
      if (relevant) {
        const p = await placement();
        if (p && validPoint(p)) {
          const hits = await matchSellerAreas(date, rules.areaVersion, [{id:"seller",state,lat:p.lat,lon:p.lon,margin:marginOf(p)}]);
          areas = Object.assign(hits.get("seller")!, sellerUnknown);
        }
      }
    }
    const rate: LookupResult = q.describe
      ? { ...general, taxability: await describedEntry(Object.assign({}, general, { taxAreas: areas }), q.describe, q.codes?.[0], date, policy, budget) }
      : q.codes?.length
        ? { ...general, taxability: taxabilityByCode({ ...general, taxAreas: areas }, q.codes, date, rules!, q.facts, options.includeFacts) }
        : general;
    if (!options.regions) return rate;
    const regions = await regionsAt(state, date, placement);
    return { ...rate, regions };
  } catch (error) {
    if (error instanceof RateError && error.status === 422) {
      if (error.reason === "ADDRESS_UNPLACED" && locator.rejection)
        error.reason = locator.rejection;
      options.geocoding?.push(...locator.trace);
    }
    throw error;
  } finally {
    if (trace) await drawOutlines(state, trace, date);
  }
}

/** What descriptions were read as, by question and text: a repeat from
 *  any address costs no call. */
const describeCache = memoryStore();

/** The one taxability entry describe= adds: keyed by the code sent, or by
 *  the text as sent. Jev reads it where the policy allows Jev and, with a
 *  budget, only when the budget pays for each call. */
async function describedEntry(general: AddressRate, text: string, code: SentCode | undefined, date: string, policy: ProviderPolicy, budget?: AccountBudget) {
  const jev = policy.allows("jev") ? jevPicker() : null;
  const paid: Picker | null = jev && budget ? paidDescribe(jev, () => budget.spend("jev", toMicros(JEV_PRICE))) : jev;
  const picker = paid && cachedPicker(paid, describeCache);
  // Second models (describeSecond, off by default), only beside Jev.
  const second = picker ? PARAMS.describeSecond.flatMap((m) => { const o = openRouterPicker(m); return o ? [cachedPicker(o, describeCache)] : []; }) : [];
  return { [code ?? text]: await describedTaxability(general, { code: code && namedCode(code)!, text }, date, await loadRules(), picker, second.length === PARAMS.describeSecond.length ? second : []) };
}

/** Jev, asked only when the budget pays for the pick. */
function paidPicker(budget: AccountBudget): StreetPicker | null {
  if (!process.env.TYPESAFE_API_KEY) return null;
  return async (...args) => ((await budget.spend("jev", toMicros(JEV_PRICE))) ? jevChoice(...args) : null);
}

/** Adds each traced outline's shape near the point. A failure here only
 *  leaves the shapes out; it never changes the answer. */
async function drawOutlines(state: string, trace: Trace, date: string) {
  if (!trace.point || !trace.outlines.length) return;
  try {
    const nearest = Math.min(...trace.outlines.filter((o) => o.levies).map((o) => o.edgeMetres));
    const metres = Math.min(TRACE_CLIP_METRES.max, Math.max(TRACE_CLIP_METRES.min, nearest * 1.25 + 500));
    const shapes = await outlineGeometry(state, trace.outlines, trace.point, metres, date);
    for (const o of trace.outlines) {
      const geometry = shapes.get(`${o.kind}:${o.fips}`);
      if (geometry) o.geometry = geometry;
    }
  } catch (error) {
    console.error(error);
  }
}
