import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { Hono } from "hono";
import { db } from "../src/db/client.js";
import type { GeocodeBudget } from "../src/geocoding/budget.js";
import type { GeocoderProvider } from "../src/geocoding/types.js";
import Stripe from "stripe";

const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
if (!name.endsWith("_test")) throw new Error(`Account tests write users; run them on a *_test database, not ${name}.`);

describe("sign-in, keys and spending", () => {
  /**
   * Accounts end to end on the *_test database: sign in by an emailed code,
   * get the trial credit, create a key, and spend it. Connecticut answers from
   * its one statewide rate (no loaded data, no geocoder), so a lookup there is
   * an answered, charged one; "ZZ" is declined and refunded.
   */


  const EMAIL = `dana+${Date.now()}@acme.test`;
  const ORIGIN = "http://localhost:8080";
  const PRICE = 1950;
  let app: Hono;
  let codes: string[] = [];
  let cookie = "";
  let userId = "";

  const json = (body: unknown, extra: Record<string, string> = {}) => ({
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie, ...extra },
    body: JSON.stringify(body),
  });
  const credit = async () =>
    Number((await db.execute<{ c: string }>(sql`select credit_micros as c from "user" where id = ${userId}`))[0].c);
  const rate = (key: string, q = "state=CT&street=1+Main+St&city=Hartford") => app.request(`/v1/rate?${q}`, { headers: { "x-api-key": key } });

  beforeAll(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
    vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
    vi.resetModules();
    const mail = await import("../src/mail.js");
    mail.setMailer(async (m) => {
      codes.push(/\b(\d{6})\b/.exec(m.text)![1]);
    });
    app = (await import("../src/server.js")).app as unknown as Hono;
  });
  afterAll(() => vi.unstubAllEnvs());

  describe("an account", () => {
    it("signs in with an emailed code, verified, with its trial credit", async () => {
      const sent = await app.request("/api/auth/email-otp/send-verification-otp", json({ email: EMAIL, type: "sign-in" }));
      expect(sent.status).toBe(200);
      expect(codes).toHaveLength(1);
      const wrong = await app.request("/api/auth/sign-in/email-otp", json({ email: EMAIL, otp: codes[0] === "000000" ? "111111" : "000000" }));
      expect(wrong.status).toBeGreaterThanOrEqual(400);
      const signedIn = await app.request("/api/auth/sign-in/email-otp", json({ email: EMAIL, otp: codes[0] }));
      expect(signedIn.status).toBe(200);
      cookie = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const body = (await signedIn.json()) as { user: { id: string; emailVerified: boolean } };
      expect(body.user.emailVerified).toBe(true);
      userId = body.user.id;
      expect(await credit()).toBe(100 * PRICE);
      // Three lookups' worth, for the spending tests.
      await db.execute(sql`update "user" set credit_micros = ${3 * PRICE} where id = ${userId}`);
    });

    it("spends one lookup's price per answer, refunds declines, and stops at zero", async () => {
      const created = await app.request("/api/auth/api-key/create", json({ name: "production" }));
      expect(created.status).toBe(200);
      const { key } = (await created.json()) as { key: string };
      expect(key).toMatch(/^otr_live_/);

      const first = await rate(key);
      expect(first.status).toBe(200);
      expect(first.headers.get("x-opentaxrate-tier")).toBe("keyed");
      expect(first.headers.get("x-opentaxrate-cache")).toBe("miss");
      expect(await credit()).toBe(2 * PRICE);

      const again = await rate(key);
      expect(again.headers.get("x-opentaxrate-cache")).toBe("hit");
      expect(await again.json()).toEqual(await (await rate(key, "state=CT&street=1%20MAIN%20ST.&city=hartford")).json());
      // A traced lookup is answered fresh and stored without its trace.
      await db.execute(sql`update "user" set credit_micros = credit_micros + ${PRICE} where id = ${userId}`);
      const traced = await rate(key, "state=CT&street=1+Main+St&city=Hartford&include=trace");
      expect(traced.headers.get("x-opentaxrate-cache")).toBe("miss");
      expect(await traced.json()).toHaveProperty("trace");
      const [stored] = await db.execute<{ r: Record<string, unknown> }>(
        sql`select response as r from api_requests where user_id = ${userId} and answer_key like '%|trace' order by id desc limit 1`);
      expect(stored.r).not.toHaveProperty("trace");
      expect(await credit()).toBe(0);

      const declined = await rate(key, "state=ZZ&street=1+Main+St&city=Nowhere");
      expect(declined.status).toBe(402); // out of credit before it's asked
      await db.execute(sql`update "user" set credit_micros = ${PRICE} where id = ${userId}`);
      expect((await rate(key, "state=ZZ&street=1+Main+St&city=Nowhere")).status).toBe(422);
      expect(await credit()).toBe(PRICE);

      // Keyless still works at $0.
      await db.execute(sql`update "user" set credit_micros = 0 where id = ${userId}`);
      expect((await app.request("/v1/rate?state=CT&street=1+Main+St&city=Hartford")).status).toBe(200);
      expect((await rate(key)).status).toBe(402);
    });

    it("answers exactly as many concurrent lookups as the credit covers", async () => {
      const { key } = (await (await app.request("/api/auth/api-key/create", json({ name: "load" }))).json()) as { key: string };
      await db.execute(sql`update "user" set credit_micros = ${5 * PRICE} where id = ${userId}`);
      const statuses = await Promise.all(
        Array.from({ length: 30 }, (_, i) => rate(key, `state=CT&street=${i + 10}+Elm+St&city=Hartford`).then((r) => r.status)),
      );
      expect(statuses.filter((s) => s === 200)).toHaveLength(5);
      expect(statuses.filter((s) => s === 402)).toHaveLength(25);
      expect(await credit()).toBe(0);
    });

    it("shows its history and this month's totals, by session only", async () => {
      const summary = await app.request("/v1/account/summary", { headers: { cookie } });
      expect(summary.status).toBe(200);
      expect(await summary.json()).toMatchObject({ email: EMAIL, priceMicros: PRICE, month: { declined: 1 } });
      const history = (await (await app.request("/v1/account/requests?result=declined", { headers: { cookie } })).json()) as {
        requests: Array<{ status: number; chargedMicros: number }>;
      };
      expect(history.requests).toHaveLength(1);
      expect(history.requests[0]).toMatchObject({ status: 422, chargedMicros: 0 });
      expect((await app.request("/v1/account/summary")).status).toBe(401);
    });

    it("is refused for a deleted key", async () => {
      const { key, id } = (await (await app.request("/api/auth/api-key/create", json({ name: "gone" }))).json()) as { key: string; id: string };
      expect((await app.request("/api/auth/api-key/delete", json({ keyId: id }))).status).toBe(200);
      expect((await rate(key)).status).toBe(401);
    });
  });

  describe("the geocoder allowance", () => {
    const provider = (id: string, price: number) => ({ id, costPerCall: price, pricePerCall: price }) as GeocoderProvider;
    const base: GeocodeBudget = { reserve: async () => true, success: () => {}, failure: () => {} };

    it("pays a paid provider only while it covers the list price, and free ones always", async () => {
      const { accountBudget, charge } = await import("../src/credits.js");
      await db.execute(sql`update "user" set credit_micros = ${PRICE}, geo_allowance_micros = 0 where id = ${userId}`);
      expect(await charge(userId, PRICE)).toBe(true); // adds 80%: 1,560 µ$
      const budget = accountBudget(userId, base);
      expect(await budget.reserve(provider("google", 0.005))).toBe(false);
      expect(await budget.reserve(provider("census", 0))).toBe(true);
      expect(await budget.reserve(provider("geocodio", 0.001))).toBe(true);
      expect(await budget.reserve(provider("mapbox", 0.00075))).toBe(false); // 560 left
      expect(budget.paid).toEqual(["geocodio"]);
      expect(budget.spentMicros).toBe(1000);
    });
  });
});

describe("checkout", () => {
  /**
   * Checkout creation and polling confirmation, using an offline Stripe client.
   * Needs the *_test database.
   */


  const userId = `usr_billing_${Date.now()}`;
  let app: Hono;

  const credit = async () => Number((await db.execute<{ c: string }>(sql`select credit_micros as c from "user" where id = ${userId}`))[0].c);

  beforeAll(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_offline");
    vi.resetModules();
    app = (await import("../src/server.js")).app as unknown as Hono;
    await db.execute(sql`insert into "user" (id, name, email, email_verified) values (${userId}, '', ${`${userId}@acme.test`}, true)`);
  });
  afterAll(() => vi.unstubAllEnvs());

  describe("account checkout", () => {
    it("refuses to start Checkout signed out", async () => {
      // Signed out: the account routes refuse before any amount is read.
      expect((await app.request("/v1/account/checkout", { method: "POST", body: JSON.stringify({ amount: 1000 }) })).status).toBe(401);
    });
  });

  describe("Checkout", () => {
    it("returns to the page's origin when it's one of ours, else the dashboard's", async () => {
      const { createBilling } = await import("../src/billing.js");
      const sent: Array<{ success_url: string; cancel_url: string }> = [];
      const fake = {
        customers: { create: async () => ({ id: `cus_fake_${userId}` }) },
        checkout: { sessions: { create: async (p: { success_url: string; cancel_url: string }) => (sent.push(p), { url: "https://checkout.stripe.com/x" }) } },
      } as unknown as Stripe;
      const billing = createBilling(fake, ["https://opentaxrate.com", "http://localhost:5174"]);
      await billing.createCheckout(userId, 1000, "http://localhost:5174");
      await billing.createCheckout(userId, 1000, "https://evil.example");
      await billing.createCheckout(userId, 1000);
      expect(sent.map((p) => p.success_url)).toEqual([
        "http://localhost:5174/dashboard?paid={CHECKOUT_SESSION_ID}",
        "https://opentaxrate.com/dashboard?paid={CHECKOUT_SESSION_ID}",
        "https://opentaxrate.com/dashboard?paid={CHECKOUT_SESSION_ID}",
      ]);
      expect(sent[0].cancel_url).toBe("http://localhost:5174/dashboard");
    });

    it("takes whole dollars from $5 to $1,000", async () => {
      const { validTopUp } = await import("../src/billing.js");
      expect([500, 1000, 1700, 100_000].every(validTopUp)).toBe(true);
      expect([0, 400, 550, 100_100, 1000.5, NaN].some(validTopUp)).toBe(false);
    });

    it("credits a session on return once, only for its own buyer and only when paid", async () => {
      const { createBilling } = await import("../src/billing.js");
      const id = `cs_test_return_${Date.now()}`;
      const sessions: Record<string, unknown> = {
        [id]: { id, payment_status: "paid", amount_total: 500, metadata: { opentaxrate_user_id: userId } },
        [`${id}_unpaid`]: { id: `${id}_unpaid`, payment_status: "unpaid", amount_total: 500, metadata: { opentaxrate_user_id: userId } },
      };
      const missing = new Stripe.errors.StripeInvalidRequestError({ message: "No such checkout.session", type: "invalid_request_error" });
      const fake = {
        checkout: { sessions: { retrieve: async (s: string) => sessions[s] ?? Promise.reject(missing) } },
      } as unknown as Stripe;
      const billing = createBilling(fake, ["https://opentaxrate.com"]);
      const before = await credit();
      expect(await billing.confirm("usr_someone_else", id)).toBe(false);
      expect(await billing.confirm(userId, `${id}_unpaid`)).toBe(false);
      expect(await billing.confirm(userId, "cs_test_nope")).toBe(false);
      expect(await credit()).toBe(before);
      expect(await billing.confirm(userId, id)).toBe(true);
      expect(await billing.confirm(userId, id)).toBe(true);
      expect(await credit()).toBe(before + 5_000_000);
    });
  });
});

describe("refunds", () => {
  /**
   * A keyed lookup is charged before it's answered, so a failure after that,
   * even on a repeat answered from history, must give the charge back. Needs
   * the *_test database.
   */


  afterAll(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("../src/requests.js");
  });

  describe("a keyed lookup that fails after its charge", () => {
    it("is refunded when its answer from history can't be logged", async () => {
      vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
      vi.resetModules();
      vi.doMock("../src/requests.js", async (original) => ({
        ...(await original<typeof import("../src/requests.js")>()),
        cachedAnswer: async () => ({ rate: 0.0635 }),
        logRequest: async () => {
          throw new Error("database unavailable");
        },
      }));
      const { createAuth } = await import("../src/auth.js");
      const { app } = (await import("../src/server.js")) as unknown as { app: Hono };
      vi.spyOn(console, "error").mockImplementation(() => {});

      const userId = `usr_refund_${Date.now()}`;
      await db.execute(sql`insert into "user" (id, name, email, email_verified, credit_micros) values (${userId}, '', ${`${userId}@acme.test`}, true, 5000)`);
      const { key } = await createAuth().api.createApiKey({ body: { userId } });

      const response = await app.request("/v1/rate?state=CT&street=1+Main+St&city=Hartford", { headers: { "x-api-key": key } });
      expect(response.status).toBe(500);
      const [row] = await db.execute<{ c: string }>(sql`select credit_micros as c from "user" where id = ${userId}`);
      expect(Number(row.c)).toBe(5000);
    });
  });
});
