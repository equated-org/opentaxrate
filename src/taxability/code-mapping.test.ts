import { describe, expect, it } from "vitest";
import { CODE_GROUPS } from "../../client/src/lib/codes.js";
import { CATALOG_KEYS, CATALOGS, codeMapping, fromCatalog, MAPPING, mappingFor, normalizeCatalogCode } from "./code-mapping.js";
import { isPublicCode, isTaxCode, PUBLIC_CODES } from "./codes.js";
import { saleFacts } from "./facts.js";
import { sstReference } from "./matrix.js";
import { PRODUCTS } from "./matrix-products.js";

const FITS = ["exact", "broader", "narrower", "none", "unverified"];
const CODE_FORMAT = {
  streamlined: /^\d{5}$/,
  stripe: /^txcd_\d{8}$/,
  taxjar: /^(\d{5}|\d{8}A\d{4})$/,
  avalara: /^[A-Z][A-Z0-9]{6,8}$/,
};

describe("code mapping", () => {
  it("has an entry in every catalog for every public code, and no other code", () => {
    expect(Object.keys(MAPPING).sort()).toEqual([...PUBLIC_CODES].sort());
    for (const code of PUBLIC_CODES)
      for (const catalog of CATALOG_KEYS) expect(MAPPING[code][catalog]?.length, `${code} has no ${catalog} entry (an explicit none or unverified counts)`).toBeGreaterThan(0);
  });

  it("agrees with the client's code list", () => {
    const client = CODE_GROUPS.flatMap((g) => g.codes.map(([c]) => c)).sort();
    expect(Object.keys(MAPPING).sort()).toEqual(client);
  });

  it("writes every entry in shape: a known fit, a code and name unless none, a note where nothing fits", () => {
    for (const [code, catalogs] of Object.entries(MAPPING))
      for (const catalog of CATALOG_KEYS)
        for (const e of catalogs[catalog]) {
          const at = `${code} ${catalog} ${e.code ?? e.fit}`;
          expect(FITS, at).toContain(e.fit);
          if (e.fit === "none") expect(e.code, at).toBeUndefined();
          if (e.fit === "none" || e.fit === "unverified") expect(e.note, at).toBeTruthy();
          else {
            expect(e.code, at).toMatch(CODE_FORMAT[catalog]);
            expect(e.name, at).toBeTruthy();
          }
          if (e.fit === "none") expect(catalogs[catalog], `${at}: none stands alone`).toHaveLength(1);
        }
  });

  it("names only facts the API takes, with values it accepts", () => {
    for (const [code, catalogs] of Object.entries(MAPPING))
      for (const catalog of CATALOG_KEYS)
        for (const e of catalogs[catalog])
          for (const [field, value] of Object.entries(e.facts ?? {})) {
            const at = `${code} ${catalog} ${e.code}: ${field}`;
            expect(Object.keys(saleFacts.shape), at).toContain(field);
            if (value !== null) expect(saleFacts.safeParse({ [field]: value }).success, at).toBe(true);
          }
  });

  it("lists a code's own Streamlined reference as exact", () => {
    for (const code of PUBLIC_CODES) {
      const reference = sstReference(code);
      if (reference) expect(MAPPING[code].streamlined, code).toContainEqual(expect.objectContaining({ code: String(reference), fit: "exact" }));
    }
  });

  it("fills each entry's page and read date from its catalog", () => {
    for (const catalog of CATALOG_KEYS) {
      expect(CATALOGS[catalog].url, catalog).toMatch(/^https:\/\//);
      expect(CATALOGS[catalog].read, catalog).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(mappingFor("food.prepared", "stripe")[0]).toMatchObject({ url: CATALOGS.stripe.url, read: CATALOGS.stripe.read });
  });

  it("marks safe only an exact or narrower entry that is its catalog code's one mapping, with every fact recorded", () => {
    const uses = new Map<string, string[]>();
    for (const [code, catalogs] of Object.entries(MAPPING))
      for (const catalog of CATALOG_KEYS)
        for (const e of catalogs[catalog]) if (e.code) uses.set(`${catalog} ${e.code}`, [...(uses.get(`${catalog} ${e.code}`) ?? []), code]);
    let safe = 0;
    for (const [code, catalogs] of Object.entries(MAPPING))
      for (const catalog of CATALOG_KEYS)
        for (const e of catalogs[catalog]) {
          if (e.safe === undefined) continue;
          const at = `${code} ${catalog} ${e.code}`;
          safe++;
          expect(e.safe, at).toBe(true);
          expect(["exact", "narrower"], at).toContain(e.fit);
          expect(uses.get(`${catalog} ${e.code}`), `${at}: maps to more than one code`).toEqual([code]);
          expect(Object.values(e.facts ?? {}), `${at}: a fact without its value`).not.toContain(null);
        }
    expect(safe).toBeGreaterThan(0);
    expect(fromCatalog("stripe", "txcd_10103001")[0].safe).toBe(true);
    expect(fromCatalog("taxjar", "20010").some((t) => t.safe)).toBe(false);
  });

  it("calls a code that covers vegetable juice broader than food.juice", () => {
    expect(fromCatalog("stripe", "txcd_41040013")).toEqual([expect.objectContaining({ code: "food.juice", fit: "broader" })]);
    expect(fromCatalog("stripe", "txcd_41040013")[0].safe).toBeUndefined();
  });

  it("answers a catalog code with our codes and facts, closest first", () => {
    expect(fromCatalog("stripe", "txcd_10103001")).toEqual([expect.objectContaining({ code: "software.saas", fit: "narrower", facts: { use: "business" } })]);
    expect(fromCatalog("stripe", "10103001")).toEqual(fromCatalog("stripe", "TXCD_10103001"));
    expect(fromCatalog("avalara", "pa0010000")[0]).toMatchObject({ code: "food.prepared", fit: "exact" });
    expect(fromCatalog("streamlined", "20050")[0]).toMatchObject({ code: "clothing.fur", fit: "exact" });
    expect(fromCatalog("taxjar", "20010").map((t) => t.fit)).toEqual(["narrower", "broader", "broader"]);
    expect(fromCatalog("taxjar", "99999")).toEqual([]);
    expect(normalizeCatalogCode("avalara", " p0000000 ")).toBe("P0000000");
    for (const t of CATALOG_KEYS.flatMap((c) => Object.values(MAPPING).flatMap((m) => m[c].flatMap((e) => (e.code ? fromCatalog(c, e.code) : [])))))
      expect(isTaxCode(t.code), t.code).toBe(true);
  });
});

describe("Streamlined matrix rows", () => {
  const rows = codeMapping().flatMap((s) => s.rows);

  it("lists every Streamlined row exactly once, in a section", () => {
    expect(rows.map((r) => r.reference)).toEqual(Object.keys(PRODUCTS));
    expect(new Set(rows.map((r) => r.reference)).size).toBe(rows.length);
  });

  it("names a public code for every row it relates, and keeps the row's own code", () => {
    for (const r of rows) {
      expect(isTaxCode(r.code), r.code).toBe(true);
      if (r.relation === "none") expect(r.named).toBeNull();
      else expect(PUBLIC_CODES as string[], `${r.reference} → ${r.named}`).toContain(r.named);
      if (r.code.startsWith("sst.")) expect(r.code).toBe(`sst.${r.reference}`);
      else expect(r.named).toBe(isPublicCode(r.code) ? r.code : null);
    }
    expect(rows.find((r) => r.reference === "20050")).toMatchObject({ relation: "exact", named: "clothing.fur", code: "sst.20050" });
    expect(rows.find((r) => r.reference === "30050")).toMatchObject({ relation: "broader", named: "software.prewritten", facts: { softwareDelivery: "download_only" } });
  });
});
