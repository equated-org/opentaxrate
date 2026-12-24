/**
 * The one call this page makes to OpenTaxRate: GET /v1/rate with
 * include=trace,regions, read into one LookupResult whatever the status.
 */
import type { Geometry, MultiPolygon, Polygon } from 'geojson';

export type RateKind = 'state' | 'county' | 'city' | 'district';
export type Match = 'statewide' | 'street' | 'zip4' | 'zip5' | 'map' | 'zip_area' | 'authority';
export type Accuracy = 'rooftop' | 'parcel' | 'point' | 'interpolated';

export interface RatesByType {
	general: number;
	generalInterstate: number | null;
	foodDrug: number | null;
	foodDrugInterstate: number | null;
}

export interface RatePart {
	kind: RateKind;
	/** "Washington", "King County", "Seattle"; null where no source names it. */
	name?: string | null;
	/** The publisher's jurisdiction type and code, e.g. "00:061". */
	code: string;
	/** A decimal: 0.01 is 1%. */
	rate: number;
	byType?: RatesByType;
	/** This part's rate on a class of sale its state rates apart (Arizona's
	 *  city restaurant rate), on the answer's date; absent where none is
	 *  published, never the general rate in its place. */
	classRates?: Partial<Record<string, number>>;
	/** Where a class's rate here turns on a fact the address doesn't settle
	 *  (an Illinois Metro East grocery rate, for a retailer liable for the
	 *  district's tax or not), each case and its rate, in place of classRates. */
	classCases?: Partial<Record<string, Array<{ when: string; rate: number }>>>;
	/** The state's own ids for this jurisdiction, keyed by its data's column
	 *  names ({"Locality Code": "9454"}); {} where it publishes none. Absent
	 *  from an API older than ids. */
	ids?: Record<string, string>;
}

export interface AddressRate {
	state: string;
	rate: number;
	stateRate: number;
	localRate: number;
	/** Rates for other kinds of sale, where the state's files give them. */
	byType?: RatesByType;
	parts: RatePart[];
	match: Match;
	locationCode: string | null;
	/** The state's own ids for the whole location, e.g. Washington's
	 *  {"Composite SER Code": "01726", "Location Code": "1726"}, California's {"Tax Area Code":
	 *  "19034D900000", "Local Tax Area Code": "19034"}; {} where it gives none. */
	locationIds?: Record<string, string>;
	/** Whether the parts name the jurisdictions the tax is paid to; the rate
	 *  is settled either way. Absent from an API older than it. */
	jurisdictions?: 'settled' | 'uncertain';
	/** Other combinations of jurisdictions with the same total. */
	alternatives?: Array<{ locationCode: string | null; parts: RatePart[] }>;
	/** "98109-4607" where the state's address files give it. */
	zip4?: string | null;
	source: string;
	/** Who the return goes to; absent from an API older than reporting. */
	reporting?: Reporting | null;
	/** With code=: how each code asked is taxed here, keyed by the code; with
	 *  describe= and no code, one entry keyed by the text as sent. */
	taxability?: Record<string, Taxability>;
	/** Supplemental regional evidence, requested with include=regions. */
	regions?: Regions;
}

/** A fixed amount a separate tax charges, in dollars per unit; never in a rate. */
export interface FlatAmount {
	amount: number;
	per: 'night' | 'day' | 'rental' | 'item';
}

export type RuleTreatment = 'taxable' | 'special_rate' | 'exempt' | 'zero_rated' | 'conditional' | 'not_a_sale';

/** A dated, cited rule for how one tax treats one code. */
export interface TaxabilityRule {
	/** First day the rule answers for. */
	from: string;
	/** Last day in force; open-ended when absent. */
	to?: string;
	/** earliest_verified: likely older, but earlier dates aren't researched. */
	fromIs: 'effective' | 'earliest_verified';
	treatment: RuleTreatment;
	summary: string;
	/** For a conditional rule, each fact the outcome turns on; for a settled
	 *  one, exceptions worth knowing. */
	/** For special_rate: the rate charged on the code instead. */
	rate?: number;
	/** For special_rate, in place of rate: each part at its own rate for
	 *  this class (its classRates entry). */
	rateClass?: string;
	/** The share of the charge taxed, where the law taxes only part of it
	 *  (Texas's 0.8 on data processing); the answer's rates already apply it. */
	base?: number;
	/** code: in an answer for a broad code, the narrower code this case is;
	 *  base: the share of the charge taxed in this case. */
	conditions: Array<{ when: string; treatment: 'taxable' | 'special_rate' | 'exempt' | 'zero_rated'; rate?: number; rateClass?: string; base?: number; code?: string; amount?: FlatAmount }>;
	/** On a taxable separate tax charged as a fixed amount: that amount. */
	amount?: FlatAmount;
	/** archived: OpenTaxRate's copy that shows the quote, opening at it (sha256 is that copy's hash); url: the page as published. */
	citations: Array<{ title: string; url: string; quote?: string; archived?: string; sha256?: string; page?: number }>;
}

/** A question about the sale the API reads an answer to in facts=. */
export type FactDefinition = { question: string } & (
	| { type: 'boolean' }
	| { type: 'enum'; values: string[] }
	/** An amount the rules compare with their own thresholds; a percent runs 0 to 100. */
	| { type: 'number'; unit: 'percent' | 'dollars' | 'count' | 'days' | 'fluid_ounces'; min: number; max?: number; integer?: true }
);

/** Answers to them, by the same "group.field" keys. */
export type Facts = Record<string, string | boolean | number>;

/** The catalogs /v1/products maps codes to, and how a catalog's code relates to ours. */
export type Catalog = 'streamlined' | 'stripe' | 'taxjar' | 'avalara';
export type Fit = 'exact' | 'broader' | 'narrower' | 'none' | 'unverified';

/** One catalog code for a product: absent code on none; safe only when
 *  reviewed to read as this product alone with the facts given; a null fact
 *  is fixed by the catalog's code but its value is yours to send. */
export interface CatalogEntry {
	code?: string;
	name?: string;
	fit: Fit;
	safe?: true;
	facts?: Record<string, string | boolean | number | null>;
	note?: string;
}

/** GET /v1/products: each code; with from=catalog:code, the ones it maps to with match. */
export interface Product {
	code: string;
	description: string;
	sstReference: number | null;
	match?: CatalogEntry & { catalog: Catalog; code: string };
}

/** GET /v1/products/{code}. */
export interface ProductDetail extends Omit<Product, 'match'> {
	subcodes: string[];
	facts: Record<string, FactDefinition>;
	mappings: Record<Catalog, CatalogEntry[]>;
}

/** What a person changed about the sale. A key that's present replaces;
 *  facts are merged, an undefined one taken back. */
export interface SaleChange {
	code?: string;
	site?: 'seller';
	facts?: Record<string, string | boolean | number | undefined>;
}

/** A published case predicate. The caller sends its actual sale value or
 * omits the field for an explicit absence predicate. */
export type FactPredicate = string | boolean | { in: string[] } | { not: string[] } |
	{ lt?: number; lte?: number; gt?: number; gte?: number } | { absent: true };

/** How one kind of sale is taxed at the address on the date. */
export interface Taxability {
	matrix?: { reference: number; version: string; mark: 'taxable' | 'exempt' | 'unspecified'; url: string };
	treatment: 'taxable' | 'partial' | 'not_taxed' | 'conditional' | 'not_researched';
	/** The combined rate on this sale; null exactly when conditional or not
	 *  researched. Never fall back to the general rate. */
	rate: number | null;
	/** The parts grouped by the rule that decided them. */
	taxes: Array<{
		/** "NY", "CA:GST/HST", "ON/CA:HST", "BC:PST", or "*" for a nontaxable line. */
		tax: string;
		/** What a person would call it: its parts' names, or a separate tax's
		 *  stored name, else the area it is mapped to. Display only. */
		name?: string;
		/** The one level of the parts it decides, where they share one. */
		level?: RatePart['kind'];
		/** general: parts of the address's rate; additional: a separate tax. */
		kind?: 'general' | 'additional';
		/** The codes of the answer's parts this rule decides. */
		parts: string[];
		treatment: RuleTreatment | 'not_researched';
		rate: number | null;
		/** Null only when not researched. */
		rule: TaxabilityRule | null;
		/** A separate tax charged as a fixed amount, where it charges it. */
		amount?: FlatAmount;
		/** Where rate is on a share of the charge: that share and the rate on
		 *  it; the tax is price × share × fullRate exactly. */
		share?: number;
		fullRate?: number;
	}>;
	/** The fixed amounts the settled taxes charge beside rate (Georgia's $5 a
	 *  room-night), each with its tax: never part of rate. */
	amounts?: Array<FlatAmount & { tax: string }>;
	/** Only when conditional: each case with the sale's combined rate, and the
	 *  narrower code that is that case, where one is. On an independent
	 *  answer, one tax's case (tax), at its rate plus the settled taxes'. */
	outcomes?: Array<{ when: string; rate: number; amounts?: Array<FlatAmount & { tax: string }>; code?: string; tax?: string;
		facts?: Record<string, FactPredicate>; anyOf?: Array<Record<string, FactPredicate>> }>;
	/** The undecided taxes turn on their facts independently: combine one
	 *  outcome per tax. */
	independent?: true;
	/** On an independent answer, each total the whole sale can come to. */
	combined?: Array<{ rate: number; amounts?: Array<FlatAmount & { tax: string }>; cases: Array<{ tax: string; when: string[] }> }>;
	/** Only with include=facts, when conditional: the typed facts that would
	 *  settle it, keyed as facts= takes them ("buyer.use"). */
	neededFacts?: Record<string, FactDefinition>;
	/** Only with describe=: how the text was read. A model picked among
	 *  offered options; the rules decided. */
	interpreted?: Interpreted;
	/** Only with describe=, on a conditional answer: the facts it turns on that
	 *  a description can't settle, for the caller to send. */
	needs?: string[];
	/** Only with describe=, on a conditional answer: facts the address already
	 *  settles that the rules haven't researched for this place (locality). */
	unresearched?: string[];
}

/** How describe= was read (src/taxability/describe.ts). */
export interface Interpreted {
	/** text: the code answered came from the description; code: the caller's. */
	from: 'text' | 'code';
	/** The code the text points to; null when no one code fits. */
	code: string | null;
	confidence?: number;
	/** No one code: the codes it could be, likeliest first. */
	candidates?: string[];
	/** The text points to a code other than the one sent. */
	mismatch?: true;
	/** The rules' cases the text settled, one entry per tax: the case, or the
	 *  cases the rules treat alike that the text established one of. */
	conditions?: Array<{ tax: string; when: string[]; confidence: number }>;
	/** The model wasn't asked or failed: answered as without the text. */
	/** The codes the model leaned to whose defining fact the text doesn't
	 *  establish (a tea not said to be sweetened isn't a soft drink). */
	unestablished?: string[];
	/** The description names several different items. */
	items?: true;
	unavailable?: true;
}

/** The rates a conditional sale can come to: each outcome's, or on an
 *  independent answer each combination of one case per tax (the settled
 *  taxes counted once). */
export function saleRates(t: Taxability): number[] {
	if (t.combined) return [...new Set(t.combined.map((c) => c.rate))].sort((a, b) => b - a);
	const outcomes = t.outcomes ?? [];
	let rates = outcomes.map((o) => o.rate);
	if (t.independent) {
		const fixed = t.taxes.reduce((sum, g) => sum + (g.rate ?? 0), 0);
		rates = [fixed];
		for (const tax of new Set(outcomes.map((o) => o.tax)))
			rates = rates.flatMap((r) => outcomes.filter((o) => o.tax === tax).map((o) => r + o.rate - fixed));
	}
	return [...new Set(rates.map((r) => Math.round(r * 1e6) / 1e6))].sort((a, b) => b - a);
}

export interface RegionSource {
	id: string;
	url: string;
	snapshotId: string;
	edition: string | null;
	observedAt: string;
	startsOn: string | null;
	endsOn: string | null;
	dateBasis: 'published_edition' | 'latest_snapshot';
	note: string | null;
}

export interface Regions {
	matches: Array<{
		kind: 'transit' | 'tax_area' | 'special_district' | 'civil' | 'boundary_change' | 'police_jurisdiction' | 'incentive_zone';
		type: string;
		name: string | null;
		ids: Record<string, string>;
		featureId: string;
		attributes: Record<string, unknown>;
		source: RegionSource;
	}>;
	coverage: Array<{
		source: string;
		status: 'evaluated' | 'unavailable' | 'date_uncovered' | 'location_uncertain' | 'incomplete' | 'error';
		details?: RegionSource;
	}>;
}

export interface Reporting {
	agency: { name: string; url: string };
	form: string | null;
	notes: string[];
	/** The locationIds key the return files the location under; absent from
	 *  an API older than it. */
	locationKey?: string | null;
}

export interface LonLat {
	lon: number;
	lat: number;
}

/** What the engine used to decide, sent with include=trace. Optional
 *  throughout: an API from before the trace sends none. */
export interface Trace {
	geocoders: Array<LonLat & { source: 'census' | 'nominatim' | 'mapbox' | string; accuracy: Accuracy }>;
	point?: LonLat & { accuracy: Accuracy; source: string; marginMetres: number; spreadMetres: number };
	outlines: Array<{
		kind: 'county' | 'place' | 'cousub' | 'district' | string;
		fips: string;
		name: string;
		inside: boolean;
		edgeMetres: number;
		foot: LonLat;
		levies: boolean;
		geometry?: Polygon | MultiPolygon | Geometry;
	}>;
	range?: { street: string; low: number; high: number; side: 'odd' | 'even' | 'both'; zip: string | null; file: string };
}

export type Outline = Trace['outlines'][number];

export interface RateQuery {
	state: string;
	street: string;
	city: string;
	zip: string;
	/** What was sold (code=, a taxability code); the answer adds how it's taxed. */
	code?: string;
	/** What was sold in plain words (describe=), alone or beside a code. */
	describe?: string;
	/** Where the address is the seller's own, for taxes that turn on it. */
	site?: 'seller';
	/** Answers about the sale (facts=), only beside a code. */
	facts?: Facts;
}

/** Answers as facts= takes them: {"buyer.use": "business"} → {"buyer":{"use":"business"}}. */
export function factsParam(facts: Facts): string {
	const grouped: Record<string, Facts> = {};
	for (const [key, value] of Object.entries(facts)) {
		const [group, field] = key.split('.');
		(grouped[group] ??= {})[field] = value;
	}
	return JSON.stringify(grouped);
}

/** factsParam's text, from a shared link; {} where it isn't one. */
export function readFacts(text: string | null): Facts {
	const facts: Facts = {};
	try {
		for (const [group, fields] of Object.entries(JSON.parse(text ?? '{}') ?? {}))
			for (const [field, value] of Object.entries(fields ?? {}))
				if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
					facts[`${group}.${field}`] = value;
	} catch {
		return {};
	}
	return facts;
}

interface Common {
	query: RateQuery;
	/** The request as a person would repeat it (include=regions, without trace). */
	url: string;
	/** The response body, for "Raw JSON". */
	raw: unknown;
}

export type LookupResult =
	| (Common & { kind: 'rate'; rate: AddressRate; trace: Trace | null })
	| (Common & { kind: 'refusal'; message: string; code: string; trace: Trace | null })
	| (Common & { kind: 'limited'; message: string; retryAfter: number | null })
	| (Common & { kind: 'failed'; message: string; status: number | null });

export const FIXTURES = ['austin', 'columbus', 'refusal', 'limited'] as const;
export type FixtureName = (typeof FIXTURES)[number];

/** PUBLIC_API_URL; empty means this page's own origin (the dev proxy). */
export function apiBase(): string {
	const configured = import.meta.env.PUBLIC_API_URL;
	return (configured === undefined ? 'http://localhost:8080' : configured).replace(/\/+$/, '');
}

export function rateUrl(q: RateQuery, trace: boolean): string {
	const params = new URLSearchParams({ state: q.state, street: q.street, city: q.city });
	if (q.zip) params.set('zip', q.zip);
	if (q.code) params.set('code', q.code);
	if (q.describe) params.set('describe', q.describe);
	if (q.code && q.site) params.set('site', q.site);
	if (q.code && q.facts && Object.keys(q.facts).length) params.set('facts', factsParam(q.facts));
	params.set('include', [trace && 'trace', 'regions', q.code && 'facts'].filter(Boolean).join(','));
	const path = `${apiBase()}/v1/rate?${params}`;
	return path.startsWith('/') && typeof location !== 'undefined' ? location.origin + path : path;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function traceOf(body: unknown): Trace | null {
	if (!isObject(body) || !isObject(body.trace)) return null;
	const t = body.trace as Partial<Trace>;
	return { geocoders: t.geocoders ?? [], outlines: t.outlines ?? [], point: t.point, range: t.range };
}

/** Seconds to wait, from Retry-After (seconds or an HTTP date). */
function retryAfter(header: string | null): number | null {
	if (!header) return null;
	const seconds = Number(header);
	if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
	const at = Date.parse(header);
	return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** One response, whatever its status, as a LookupResult. */
export function read(query: RateQuery, status: number, headers: Headers, body: unknown): LookupResult {
	const url = rateUrl(query, false);
	const common = { query, url, raw: body };
	const message = isObject(body) && typeof body.error === 'string' ? body.error : null;
	const code = isObject(body) && typeof body.code === 'string' ? body.code : '';

	if (status === 200 && isObject(body) && typeof body.rate === 'number' && Array.isArray(body.parts)) {
		const { trace: _trace, ...rate } = body;
		return { ...common, kind: 'rate', rate: rate as unknown as AddressRate, trace: traceOf(body) };
	}
	if (status === 429 || code === 'RATE_LIMITED')
		return {
			...common,
			kind: 'limited',
			message: message ?? 'Too many lookups from this address.',
			retryAfter: retryAfter(headers.get('retry-after'))
		};
	if (status === 422)
		return {
			...common,
			kind: 'refusal',
			message: message ?? "This address couldn't be given one rate.",
			code: code || 'ADDRESS_NEEDS_CONFIRMATION',
			trace: traceOf(body)
		};
	if (status === 400)
		return { ...common, kind: 'failed', status, message: message ?? 'The API rejected the address fields.' };
	if (status === 502 || status === 504)
		return {
			...common,
			kind: 'failed',
			status,
			message: message ?? 'A data source the API depends on is down. Try again in a minute.'
		};
	return {
		...common,
		kind: 'failed',
		status,
		message: message ? `${message} (HTTP ${status})` : `The API answered HTTP ${status}.`
	};
}

/** Look the address up. Never throws except an AbortError when `signal`
 *  aborts; every other failure is a `failed` result. */
export async function lookUp(query: RateQuery, signal: AbortSignal, fixture?: string | null): Promise<LookupResult> {
	if (import.meta.env.DEV && fixture) {
		// Dev only: canned responses for screenshots and work without an API
		// that sends trace. The branch and the JSON drop out of the build.
		const files = import.meta.glob('./fixtures/*.json', { import: 'default' });
		const load = files[`./fixtures/${fixture}.json`];
		if (load) {
			await new Promise((r) => setTimeout(r, 900));
			signal.throwIfAborted();
			const body = (await load()) as Record<string, unknown>;
			const status = body.code === 'RATE_LIMITED' ? 429 : 'error' in body ? 422 : 200;
			const headers = new Headers(status === 429 ? { 'retry-after': String(body.retryAfter ?? 42) } : {});
			const { retryAfter: _r, ...rest } = body;
			return read(query, status, headers, rest);
		}
	}

	const url = rateUrl(query, true);
	let response: Response;
	try {
		response = await fetch(url, { signal, headers: { accept: 'application/json' } });
	} catch (error) {
		if (signal.aborted) throw error;
		return {
			query,
			url: rateUrl(query, false),
			raw: null,
			kind: 'failed',
			status: null,
			message: `Couldn't reach the API at ${apiBase() || location.origin}. It may be down, or not allow this page's origin (CORS).`
		};
	}
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
	}
	return read(query, response.status, response.headers, body);
}
