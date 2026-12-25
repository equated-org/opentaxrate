/**
 * The HTTP API:
 *   GET /v1/rate?street=&city=&state=&zip=&date=  the rate at an address
 *       or ?address=1410 E Pine St, Seattle, WA   ...given as one line
 *       &code=food.catering                       ...and how that sale is taxed
 *       &describe=hot rotisserie chicken          ...or the sale in plain words (taxability/describe.ts)
 *       &include=trace                            ...and how it was placed
 *   GET /v1/coverage                              each state's method and files
 *   GET /v1/products and /v1/products/{code}      product codes, SST references, typed sale facts and catalog mappings
 *   GET /v1/openapi.json                          lookup and discovery as OpenAPI 3.1 (api-schema.ts)
 *   GET /v1/suggest?q=                            address suggestions (suggest.ts)
 *   GET /health                                   database reachable
 * With accounts on (BETTER_AUTH_SECRET, auth.ts):
 *   GET|POST /api/auth/*                          sign-in by code, sessions, API keys
 *   GET /v1/account/summary                       credit and this month's lookups
 *   GET /v1/account/requests                      history (requests.ts)
 *   POST /v1/account/checkout {"amount": 1000}    a Stripe Checkout URL to buy credit
 * A refusal is a 422 whose message names the candidate rates; missing data
 * is a 502. Runtime writes are limited to the geocoding cache and budgets;
 * loading tax data is the CLI's.
 *
 * Who is asking decides which outside services a lookup may use (access.ts):
 * no key is the public tier (OPENTAXRATE_PUBLIC_PROVIDERS), a master key
 * from OPENTAXRATE_MASTER_KEYS or an account's key is the keyed tier, any
 * other key is a 401. Every answer says which in X-OpenTaxRate-Tier. A keyed
 * lookup is charged to the account's credit (refunded unless it answers),
 * answered from the caller's own recent answers when it can (X-OpenTaxRate-
 * Cache), and logged in api_requests.
 *
 * For a public deployment, each off unless set: CORS for the origins in
 * OPENTAXRATE_CORS_ORIGINS, a per-IP limit on /v1/rate
 * (OPENTAXRATE_PUBLIC_LIMIT, limits.ts) for the public tier, a cache of
 * public answers (OPENTAXRATE_CACHE_HOURS, cache.ts), and suggestions
 * relayed to a Photon (OPENTAXRATE_PHOTON_URL) or, for country=ca, to Pelias
 * (PELIAS_URL), with OPENTAXRATE_SUGGEST_LIMIT.
 */
import type { Context } from "hono";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "./db/client.js";
import { salesTaxDataReleases } from "./db/schema.js";
import { ADDRESS_RATE_STATES, addressRates, emptyTrace, type Trace } from "./rates/index.js";
import { todayIn } from "./today.js";
import { RateError } from "./errors.js";
import { lookUpRate, type LookupResult } from "./lookup.js";
import { limitFromEnv } from "./limits.js";
import { answerKey, cacheFromEnv } from "./cache.js";
import type { GeocodeTrace } from "./geocoding/locator.js";
import { geocoderCoverage } from "./geocoding/registry.js";
import { suggestFromEnv } from "./suggest.js";
import { policyFor, resolveAccess, type Access, type AccessVariables } from "./access.js";
import { authFromEnv } from "./auth.js";
import { billingFromEnv, MAX_CENTS, MIN_CENTS, validTopUp } from "./billing.js";
import { accountBudget, charge, meteredBudget, PRICE_MICROS, refund } from "./credits.js";
import { cachedAnswer, historyFor, logRequest, monthTotals, pruneRequests, type Caller } from "./requests.js";
import { user } from "./db/auth-schema.js";
import { eq } from "drizzle-orm";
import { regionSourcesFor } from "./regions.js";
import { PARSE_HINT, parseAddress } from "./address-text.js";
import { AddressRateSchema, CoverageSchema, ErrorSchema, ProductDetailSchema, ProductMatchSchema, RateQuerySchema, RateSummarySchema } from "./api-schema.js";
import { definitionsFor, parseFacts, productFacts, type FactField, type SaleFacts } from "./taxability/facts.js";
import { sstReference } from "./taxability/matrix.js";
import { CATALOG_KEYS, fromCatalog, MAPPING, normalizeCatalogCode, type Catalog, type Entry, type MappedFacts } from "./taxability/code-mapping.js";
import { isPublicCode, loadRules, namedCode, parseCodes, publicDescription, PUBLIC_CODES, researchedCodes, subcodesOf, type SentCode, type TaxCode } from "./taxability/index.js";
import { isProvince, provinceParts } from "./rates/canada.js";

const query = RateQuerySchema;
const usage = "Give state (two letters), street, city, or the whole address as address=, and optionally zip, date (YYYY-MM-DD) and code.";

export const app = new OpenAPIHono<{ Variables: AccessVariables }>();

const origins = (process.env.OPENTAXRATE_CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
if (origins.length)
  app.use("*", cors({ origin: origins, allowMethods: ["GET", "HEAD", "OPTIONS"], exposeHeaders: ["Retry-After", "X-OpenTaxRate-Tier"], maxAge: 600 }));

const auth = authFromEnv();
const billing = auth ? billingFromEnv() : undefined;
if (auth) app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

// Before the limits: a keyed caller isn't counted by IP.
const access = resolveAccess(process.env, auth);
app.use("/v1/rate", access);
app.use("/v1/coverage", access);
app.use("/v1/products", access);
app.use("/v1/products/:code", access);

const limit = limitFromEnv();
if (limit) app.use("/v1/rate", (c, next) => (c.var.access.tier === "public" ? limit(c, next) : next()));

const suggest = suggestFromEnv();
if (suggest) {
  const suggestLimit = limitFromEnv(process.env, "OPENTAXRATE_SUGGEST_LIMIT");
  if (suggestLimit) app.use("/v1/suggest", suggestLimit);
  app.get("/v1/suggest", suggest);
}

const responseSchema = z.union([AddressRateSchema, RateSummarySchema]);
type RateResponse = z.input<typeof responseSchema>;
const answers = cacheFromEnv<RateResponse>();

function formatRate(rate: LookupResult, detail: Query["detail"]): RateResponse {
  // The summary schema selects only the compact fields, including requested expansions.
  if (detail === "summary") return RateSummarySchema.parse(rate);
  if (detail !== "rules" || !rate.taxability) return rate;
  const taxability = Object.fromEntries(Object.entries(rate.taxability).map(([code, item]) => {
    const taxes = item.taxes.map(group => {
      if (!group.rule) return group;
      const { citations, ...rule } = group.rule;
      return { ...group, rule };
    });
    return [code, { ...item, taxes }];
  }));
  return { ...rate, taxability };
}

app.get("/health", async (c) => {
  await db.execute(sql`select 1`);
  return c.json({ ok: true });
});

const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { "application/json": { schema } }, description });
const refusal = (description: string) => json(ErrorSchema, description);

const rateRoute = createRoute({
  method: "get",
  path: "/v1/rate",
  operationId: "getRate",
  summary: "The sales tax rate at an address",
  description: "Give the address as one line (address) or as fields (state, street, city, zip). Rates are decimals: 0.1055 is 10.55%.",
  request: { query },
  responses: {
    200: json(responseSchema, "The rate, split into the taxes that make it up."),
    400: refusal("A parameter failed validation, or address couldn't be read; the message says what's missing (BAD_REQUEST)."),
    401: refusal("The key isn't one we issued (INVALID_API_KEY)."),
    402: refusal("The key's credit doesn't cover the lookup (NO_CREDITS)."),
    403: refusal("describe= was sent without an API key (KEY_REQUIRED)."),
    422: refusal("The data can't place the address in one rate (ADDRESS_NEEDS_CONFIRMATION), or the state isn't covered (UNSUPPORTED_STATE)."),
    429: refusal("Too many lookups; wait the Retry-After seconds (RATE_LIMITED, KEY_LIMITED)."),
    502: refusal("A state's data isn't loaded, or its service is down (UPSTREAM_UNAVAILABLE)."),
    504: refusal("A state's service timed out (UPSTREAM_TIMEOUT)."),
  },
});

// Registered for the spec; the handler validates with the same schema, and
// formatRate selects the requested response shape.
app.openAPIRegistry.registerPath(rateRoute);
app.get(rateRoute.path, async (c) => {
  const badRequest = (error: string) => c.json({ error, code: "BAD_REQUEST" }, 400);
  const parsed = query.safeParse(c.req.query());
  if (!parsed.success) return badRequest(parsed.error.issues.some(i => i.path[0] === "detail") ? "detail must be summary, rules or full." : usage);
  const { include: includeParam, address, code, describe, facts: rawFacts, ...fields } = parsed.data;
  const codes = code ? parseCodes(code) : { codes: [] };
  if ("unknown" in codes) return badRequest(`code "${codes.unknown}" isn't one of: ${PUBLIC_CODES.join(", ")} (or a Streamlined sst.NNNNN code).`);
  let facts: SaleFacts | undefined;
  if (rawFacts !== undefined) {
    if (codes.codes.length !== 1 || describe) return badRequest("Send facts with exactly one code and without describe.");
    try {
      facts = parseFacts(JSON.parse(rawFacts));
    } catch {
      return badRequest("facts must be a JSON object of recognized sale facts with valid values.");
    }
  }
  if (describe && codes.codes.length > 1) return badRequest("describe= names one item: send it alone, or beside one code.");
  // Reading text costs a model call: keyed callers only.
  if (describe && c.var.access.tier !== "keyed")
    return c.json({ error: "describe= needs an API key. Without one, send code= (the codes are listed in the docs).", code: "KEY_REQUIRED" }, 403);
  const line = address ? parseAddress(address) : undefined;
  if (line && !line.ok) return badRequest(PARSE_HINT[line.reason]);
  const from = line?.ok ? line.address : undefined;
  const state = fields.state ?? from?.state;
  if (!state) return badRequest(usage);
  const q = {
    ...fields,
    ...(codes.codes.length ? { codes: codes.codes } : {}),
    ...(describe ? { describe } : {}),
    ...(facts ? { facts } : {}),
    state,
    street: fields.street || from?.street || "",
    city: fields.city || from?.city || "",
    zip: fields.zip ?? (from?.zip || undefined),
  };
  const include = [...new Set((includeParam ?? "").split(",").map((s) => s.trim()).filter((s) => s === "trace" || s === "regions" || s === "facts"))];
  const trace = include.includes("trace") ? emptyTrace() : undefined;
  const date = q.date ?? todayIn(state);
  c.header("X-OpenTaxRate-Tier", c.var.access.tier);
  if (c.var.access.tier === "keyed") return keyedLookup(c, c.var.access, { ...q, date }, include, trace);
  // The in-memory cache holds public answers only, so a free caller never
  // gets one that paid providers placed.
  const key = answers && c.var.access.tier === "public" ? answerKey({ ...q, date }, include) : undefined;
  const cached = key ? answers!.get(key) : undefined;
  if (cached) return c.json(cached);
  try {
    const rate = await lookUpRate({ ...q, date }, { trace, regions: include.includes("regions"), includeFacts: include.includes("facts"), policy: policyFor(c.var.access) });
    const formatted = formatRate(rate, q.detail);
    const answer = trace ? { ...formatted, trace } : formatted;
    if (key) answers!.set(key, answer);
    return c.json(answer);
  } catch (error) {
    if (!(error instanceof RateError)) throw error;
    if (trace && error.status === 422) return c.json({ ...error.body(), trace }, 422);
    return c.json(error.body(), error.status);
  }
});

type Query = Omit<z.infer<typeof query>, "address" | "state" | "code" | "describe" | "facts"> & { facts?: SaleFacts; state: string; date: string; codes?: SentCode[]; describe?: string };

/** A lookup with a key: charged, answered from the caller's own recent
 *  answers when it can, and logged. */
async function keyedLookup(
  c: Context<{ Variables: AccessVariables }>,
  a: Access,
  q: Omit<Query, "include">,
  include: string[],
  trace?: Trace,
) {
  const started = Date.now();
  const caller: Caller = a.userId ? { userId: a.userId, keyId: a.keyId! } : { userId: null, keyId: `master:${a.master}` };
  const price = a.userId ? PRICE_MICROS : 0;
  if (a.userId && !(await charge(a.userId, price)))
    return c.json(
      { error: "This account is out of credit. Add credit in the dashboard, or leave the key off to use the free tier.", code: "NO_CREDITS" },
      402,
    );
  const key = answerKey(q, include);
  const { codes, facts, ...rest } = q;
  const logged = {
    answerKey: key,
    query: Object.fromEntries(Object.entries({ ...rest, facts: JSON.stringify(facts), code: codes?.join(","), include: include.join(",") }).filter(([, v]) => v)) as Record<string, string>,
  };
  // Only the tax answer is kept: a traced lookup (geocoders' points,
  // outlines) is never stored, so it's never answered from history either.
  let hit: unknown;
  try {
    hit = trace ? undefined : await cachedAnswer(caller, key);
    if (hit !== undefined)
      await logRequest(caller, { ...logged, status: 200, response: hit, cached: true, providers: [], chargedMicros: price, geoCostMicros: 0, ms: Date.now() - started });
  } catch (error) {
    // Charged above; a lookup that can't be answered or logged isn't.
    if (a.userId) await refund(a.userId, price);
    throw error;
  }
  if (hit !== undefined) {
    c.header("X-OpenTaxRate-Cache", "hit");
    return c.json(hit as object);
  }
  c.header("X-OpenTaxRate-Cache", "miss");
  const geocoding: GeocodeTrace[] = [];
  const budget = a.userId ? accountBudget(a.userId) : meteredBudget();
  const done = (status: number, response: unknown, charged: number) =>
    logRequest(caller, { ...logged, status, response, cached: false, providers: budget.paid, chargedMicros: charged, geoCostMicros: budget.spentMicros, ms: Date.now() - started });
  try {
    const rate = await lookUpRate(q, { trace, regions: include.includes("regions"), includeFacts: include.includes("facts"), policy: policyFor(a), budget, geocoding });
    const formatted = formatRate(rate, q.detail);
    const answer = trace ? { ...formatted, trace } : formatted;
    // An answer the model couldn't read the text for is logged, but never
    // replayed from history: the next ask tries the model again.
    const degraded = Object.values(rate.taxability ?? {}).some((t) => "interpreted" in t && t.interpreted?.unavailable);
    if (degraded) logged.answerKey = `${key}|unavailable`;
    await done(200, formatted, price);
    return c.json(answer);
  } catch (error) {
    if (a.userId) await refund(a.userId, price);
    if (!(error instanceof RateError)) {
      await done(500, { code: "INTERNAL" }, 0).catch(() => {});
      throw error;
    }
    const body = error.body();
    await done(error.status, geocoding.length ? { ...body, geocoding } : body, 0);
    if (trace && error.status === 422) return c.json({ ...body, trace }, 422);
    return c.json(body, error.status);
  }
}

if (auth) {
  // The dashboard's reads, by session cookie.
  app.use("/v1/account/*", async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Sign in first.", code: "SIGNED_OUT" }, 401);
    c.set("access", { tier: "keyed", userId: session.user.id });
    return next();
  });

  app.get("/v1/account/summary", async (c) => {
    const userId = c.var.access.userId!;
    const [account] = await db.select({ email: user.email, creditMicros: user.creditMicros }).from(user).where(eq(user.id, userId));
    const price = PRICE_MICROS;
    const month = await monthTotals(userId);
    return c.json({
      email: account.email,
      creditMicros: account.creditMicros,
      priceMicros: price,
      lookupsLeft: Math.max(0, Math.floor(account.creditMicros / price)),
      month: month.total,
      lookupsByKey: month.byKey,
      /** Whether credit can be bought (Stripe is configured), and how much. */
      canBuy: !!billing,
      topUpCents: { min: MIN_CENTS, max: MAX_CENTS },
    });
  });

  const history = z.object({
    before: z.coerce.number().int().positive().optional(),
    key: z.string().max(100).optional(),
    result: z.enum(["rate", "declined", "error"]).optional(),
    q: z.string().max(100).optional(),
  });
  app.get("/v1/account/requests", async (c) => {
    const f = history.safeParse(c.req.query());
    if (!f.success) return c.json({ error: "Bad filter.", code: "BAD_REQUEST" }, 400);
    const rows = await historyFor(c.var.access.userId!, { before: f.data.before, keyId: f.data.key, result: f.data.result, search: f.data.q });
    return c.json({ requests: rows, next: rows.length === 50 ? rows.at(-1)!.id : null });
  });
}

if (auth && billing) {
  app.post("/v1/account/checkout", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const amount = Number((body as { amount?: unknown }).amount);
    if (!validTopUp(amount))
      return c.json({ error: `Choose whole dollars from $${MIN_CENTS / 100} to $${(MAX_CENTS / 100).toLocaleString("en-US")}.`, code: "BAD_REQUEST" }, 400);
    return c.json({ url: await billing.createCheckout(c.var.access.userId!, amount, c.req.header("origin")) });
  });

  // Back from Checkout with ?paid=<session id>: poll until paid and credit it once.
  app.post("/v1/account/checkout/confirm", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const session = String((body as { session?: unknown }).session ?? "");
    if (!/^cs_(test|live)_[A-Za-z0-9]{1,200}$/.test(session)) return c.json({ error: "Bad session id.", code: "BAD_REQUEST" }, 400);
    return c.json({ paid: await billing.confirm(c.var.access.userId!, session) });
  });
}

// Requests past retention, daily; never keeps the process alive.
const prune = () => pruneRequests().catch((error) => console.error(error));
setTimeout(prune, 60_000).unref();
setInterval(prune, 86_400_000).unref();

const product = (code: TaxCode) => ({ code, description: publicDescription(code), sstReference: sstReference(code) });
// The fields present, so an absent safe or facts stays absent in the JSON.
const pick = <T extends object, K extends keyof T>(o: T, keys: K[]) =>
  Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as Pick<T, K>;
// A mapping's facts under the group.field names the API uses ("buyer.use").
const grouped = <T extends { facts?: MappedFacts }>(e: T): T =>
  e.facts ? { ...e, facts: Object.fromEntries(Object.entries(e.facts).map(([k, v]) => [Object.keys(definitionsFor(new Set([k as FactField])))[0], v])) } : e;
const mappingsOf = (code: TaxCode) =>
  Object.fromEntries(CATALOG_KEYS.map((c) => [c, (MAPPING[code]?.[c] ?? []).map((e) => grouped(pick(e, ["code", "name", "fit", "safe", "facts", "note"])))])) as Record<Catalog, Entry[]>;
// Named codes only; /v1/products/{code} still answers for an sst.NNNNN code.
const products = PUBLIC_CODES.map(product);

const FROM = /^(streamlined|stripe|taxjar|avalara):(\S{1,40})$/i;

app.openapi(createRoute({
  method: "get",
  path: "/v1/products",
  operationId: "listProducts",
  summary: "Supported product codes and their exact SST references",
  request: {
    query: z.object({
      from: z.string().optional().openapi({
        description: `A catalog's code as catalog:code (${CATALOG_KEYS.join(", ")}), e.g. stripe:txcd_10103001: lists only our codes it maps to, closest first, each with its match.`,
        example: "stripe:txcd_10103001",
      }),
    }),
  },
  responses: {
    200: json(z.array(ProductMatchSchema), "Every listed product code; with from=, the listed codes the catalog's code maps to (none: an empty list). Streamlined sst.NNNNN and codes held for research are accepted too."),
    400: refusal("from= isn't catalog:code with a known catalog."),
    401: refusal("Invalid key."),
  },
}), c => {
  const from = c.req.query("from");
  if (from === undefined) return c.json(products, 200);
  const [, name, typed] = FROM.exec(from.trim()) ?? [];
  if (!name) return c.json({ code: "BAD_REQUEST" as const, error: `from takes catalog:code, the catalog one of ${CATALOG_KEYS.join(", ")}.` }, 400);
  const catalog = name.toLowerCase() as Catalog;
  return c.json(fromCatalog(catalog, typed).map((t) => ({
    ...product(t.code),
    match: { catalog, code: normalizeCatalogCode(catalog, typed), ...grouped(pick(t, ["name", "fit", "safe", "facts", "note"])) },
  })), 200);
});

app.openapi(createRoute({
  method: "get",
  path: "/v1/products/{code}",
  operationId: "getProduct",
  summary: "Typed sale facts used by loaded rules for this product across jurisdictions and dates",
  request: { params: z.object({ code: z.string() }) },
  responses: {
    200: json(ProductDetailSchema, "Optional facts keyed by group.field. Use include=facts on a rate lookup for a specific sale."),
    400: refusal("Unknown product code."),
    401: refusal("Invalid key."),
  },
}), async c => {
  const { code } = c.req.valid("param");
  // A raw row code with a named code (sst.51300) answers as that code, under the code sent.
  const named = namedCode(code);
  if (!named) return c.json({ code: "BAD_REQUEST" as const, error: "Unknown product code." }, 400);
  return c.json({ ...product(named), code, subcodes: subcodesOf(named).filter(isPublicCode), facts: productFacts(named, await loadRules()), mappings: mappingsOf(named) }, 200);
});

const coverageRoute = createRoute({
  method: "get",
  path: "/v1/coverage",
  operationId: "getCoverage",
  summary: "Each state, how its addresses are placed, and the data loaded for it",
  responses: {
    200: json(CoverageSchema, "Every covered state."),
    401: refusal("The key isn't one we issued (INVALID_API_KEY)."),
  },
});

app.openapi(coverageRoute, async (c) => {
  const releases = await db.select().from(salesTaxDataReleases);
  // Coverage still answers when the rules can't be read (a database
  // before migration 0015): no code is listed as researched.
  const rules = await loadRules().catch((error) => {
    console.warn(`coverage: taxability rules unavailable: ${(error as Error).message}`);
    return null;
  });
  const now = new Date();
  // A nominal state and local part: a state's rules cover both unless it
  // has a local rule of its own, so this says whether both are researched.
  const partsOf = (state: string) =>
    isProvince(state) ? provinceParts(state, todayIn(state, now)) : [{ kind: "state" as const, code: state, rate: 0 }, { kind: "city" as const, code: `${state}:local`, rate: 0 }];
  return c.json(
    ADDRESS_RATE_STATES.map((state) => ({
      state,
      taxabilityCodes: rules ? researchedCodes(state, partsOf(state), todayIn(state, now), rules).filter(isPublicCode) : [],
      method: addressRates.method(state),
      geocoders: geocoderCoverage(policyFor(c.var.access)),
      regionSources: regionSourcesFor(state),
      files: releases.filter((r) => r.state === state).map((r) => ({ kind: r.kind, file: r.file, rows: r.rows, loadedAt: r.loadedAt.toISOString() })),
    })),
    200,
  );
});

app.openAPIRegistry.registerComponent("securitySchemes", "bearer", { type: "http", scheme: "bearer", description: "An API key from the dashboard." });
app.openAPIRegistry.registerComponent("securitySchemes", "apiKey", { type: "apiKey", in: "header", name: "x-api-key", description: "The same key, as a header." });

// The spec, generated from api-schema.ts. Under /v1 so the site's origin
// forwards it too.
app.doc31("/v1/openapi.json", {
  openapi: "3.1.0",
  info: {
    title: "OpenTaxRate API",
    version: "1",
    license: { name: "MIT License", url: "https://github.com/equated-org/opentaxrate/blob/main/LICENSE" },
    description: "The sales tax rate at a US street address, from the states' own published data. Without a key, lookups are limited per IP address.",
  },
  servers: [{ url: "https://api.opentaxrate.com" }],
  // A key is optional: without one, lookups are free and limited per IP.
  security: [{}, { bearer: [] }, { apiKey: [] }],
});

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "Internal error", code: "INTERNAL" }, 500);
});
