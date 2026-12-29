/**
 * Loads the taxability rules: the reviewed files (artifacts/taxability/rules/*.json, checked by
 * readRuleFiles) into `tax_rules`, and the separate taxes beside
 * them (areas.json, taxes.json) into `tax_definitions` (kind "additional"), their
 * areas into `tax_areas` and their rates into `tax_rates` (class
 * "additional"), with every page they cite filed in the raw-source archive
 * (artifacts/evidence/raw), so the evidence is backed up and versioned with
 * the rest.
 *
 * The rules and separate taxes are replaced whole, in one transaction, so a
 * load is all or nothing and loading the same files twice leaves the same
 * rows. A refresh of the general rates never touches them. A cited
 * page is fetched once, politely, only when the archive holds no copy of
 * it. Missing evidence stops replacement before any database writes.
 */
import { installAreaLinks } from "./geography.js";
import { db } from "../db/client.js";
import { taxRates, taxRules, taxDefinitions } from "../db/schema.js";
import { and, eq, sql } from "drizzle-orm";
import { copiesByUrl, downloadedBytes } from "../ingest/archive.js";
import { challenged, fileName, pageText, politeFetch, trustListedIntermediates } from "./fetch.js";
import { fileRate, lostRates, parseTaxKey, perOf, rateCitation, readRuleFiles, type Citation } from "./rules/index.js";
import { SELF_COLLECTED } from "./self-collected.js";
import { pinCitation, updateEvidenceTexts } from "../evidence-text.js";
import { buildCatalog } from "../evidence.js";

/** Files every cited page in the archive, fetching one only when the
 *  archive has none. Returns the URLs that couldn't be filed. */
export async function archiveEvidence(urls: string[], options: { fetch?: boolean } = {}): Promise<Array<{ url: string; reason: string }>> {
  const archived = copiesByUrl();
  trustListedIntermediates();
  const missing: Array<{ url: string; reason: string }> = [];
  const lastAsked = new Map<string, number>();
  const refused = new Set<string>();
  for (const url of [...new Set(urls)].sort()) {
    if (archived.has(url)) continue;
    const host = new URL(url).host;
    if (options.fetch === false || refused.has(host)) {
      missing.push({ url, reason: options.fetch === false ? "not archived" : "host refused an earlier page" });
      continue;
    }
    const wait = (lastAsked.get(host) ?? 0) + 1_000 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAsked.set(host, Date.now());
    try {
      const response = await politeFetch(url);
      if (response.status === 403 || response.status === 429) refused.add(host);
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      // A page whose text can't be read can't be checked for its quotes, and
      // a bot challenge answered 200 isn't the page: neither is filed, and a
      // host that challenged isn't asked again this run.
      const text = pageText(bytes);
      if (text === null) throw new Error("its text couldn't be read");
      if (challenged(text)) {
        refused.add(host);
        throw new Error("answered with a challenge page");
      }
      await downloadedBytes(url, new Response(Buffer.from(bytes)), fileName(url, bytes));
    } catch (error) {
      missing.push({ url, reason: (error as Error).message });
    }
  }
  return missing;
}

/** Replaces `tax_rules` and the separate taxes with the files in `dir`. */
export async function loadTaxabilityRules(options: { dir?: string; fetch?: boolean } = {}) {
  const policy = readRuleFiles(options.dir);
  const { rules, files, separate, areas, entries } = policy;
  if (!rules.length) throw Error("Empty policy package");
  const rates = entries.flatMap((e) => e.rates.map((r) => ({ tax: e.tax, ...r })));
  const missing = await archiveEvidence([...rules.flatMap((r) => r.citations.map((c) => c.url)), ...rates.map((r) => r.source.url)], { fetch: options.fetch });
  // Build links from the same marks used by the viewer and archive audit.
  const { catalog, files: paths } = await buildCatalog(policy);
  const { texts } = updateEvidenceTexts(catalog, paths);
  const unresolved = new Set<string>();
  // Thousands of local rules share a citation: each is looked up once.
  const pinned = new Map<string, Citation>();
  const pin = (c: Citation) => {
    const key = JSON.stringify(c);
    const ref = pinned.get(key) ?? pinCitation(c, catalog, texts);
    pinned.set(key, ref);
    if (!ref.archived) unresolved.add(`${c.url} — ${c.quote?.slice(0, 100) ?? "missing copy"}`);
    return ref;
  };
  const priced = rates.map(r => ({ ...r, evidence: `taxes.json ${JSON.stringify(pin(rateCitation(r.tax, r)))}` }));
  const cited = rules.map(r => ({ ...r, citations: r.citations.map(pin) }));
  if (unresolved.size) {
    const errors = [...missing.map(m => `${m.url} (${m.reason})`), ...unresolved];
    throw Error(`Cannot link ${unresolved.size} citations to the evidence archive. No rules changed.\n${errors.join("\n")}`);
  }
  await db.transaction(async (tx) => {
    const previous = await tx.selectDistinct({ file: taxRules.file }).from(taxRules);
    for (const row of previous) if (!files.some((f) => f.file === row.file)) throw Error("Missing policy file " + row.file);
    // A tax still mapped keeps a rate it has now: a package whose taxes.json
    // lost a tax's rates is partial, not a change to apply.
    const before = await tx.selectDistinct({ state: taxRates.state, code: taxRates.code }).from(taxRates)
      .where(and(eq(taxRates.class, "additional"), eq(taxRates.type, "additional")));
    const dropped = lostRates(before.map((r) => `${r.state}:additional:${r.code}`), separate);
    if (dropped.length) throw Error(`taxes.json has no rate for ${dropped.length} mapped taxes that have rates now (${dropped.slice(0, 5).join(", ")}${dropped.length > 5 ? ", ..." : ""}): remove the tax from areas.json, or restore its rates`);
    const version = areas.length ? await installAreaLinks(areas, tx) : null;
    await tx.delete(taxDefinitions).where(eq(taxDefinitions.type, "additional"));
    const registry = Array.from(separate, ([tax, t]) => ({
      // The whole rest of the key is the code, colons and all.
      state: tax.slice(0, 2), type: "additional", code: tax.slice("XX:additional:".length),
      kind: "additional" as const, scopes: t.scopes, file: "areas.json", name: t.name ?? null, sourcing: t.sourcing ?? "seller",
    }));
    for (let i = 0; i < registry.length; i += 500)
      await tx.insert(taxDefinitions).values(registry.slice(i, i + 500));
    await tx.delete(taxRates).where(eq(taxRates.class, "additional"));
    for (let i = 0; i < rates.length; i += 500)
      await tx.insert(taxRates).values(
        priced.slice(i, i + 500).map((r) => ({
          state: r.tax.slice(0, 2), type: "additional", code: r.tax.slice("XX:additional:".length), class: "additional",
          // A fixed amount is its dollars, marked "per <unit>" (storedRate).
          rate: String(r.amount ?? r.rate), appliesWhen: perOf(fileRate(r)), startsOn: r.from, endsOn: r.to ?? "9999-12-31", source: r.evidence,
        })),
      );
    await tx.delete(taxRules);
    for (let i = 0; i < rules.length; i += 500)
      await tx.insert(taxRules).values(
        cited.slice(i, i + 500).map((r) => ({
          tax: r.tax,
          areaVersion: parseTaxKey(r.tax)?.scope === "additional" ? version : null,
          code: r.code,
          startsOn: r.from,
          endsOn: r.to ?? "9999-12-31",
          fromIs: r.fromIs,
          treatment: r.treatment,
          rate: r.rate ?? null,
          rateClass: r.rateClass ?? null,
          base: r.base ?? null,
          follows: r.follows ?? null,
          summary: r.summary,
          conditions: r.conditions,
          citations: r.citations,
          notes: r.notes ?? null,
          file: r.file,
        })),
      );
  });
  for (const f of files) console.log(`${f.file.padEnd(18)} ${String(f.rules).padStart(4)} rules  sha256 ${f.sha256.slice(0, 12)}`);
  console.log(`Loaded ${rules.length} taxability rules from ${files.length} files; ${separate.size} separate taxes, ${rates.length} of their rates.`);
  for (const unknown of await unknownParts(rules.map((r) => r.tax))) console.warn(`A rule is keyed to part ${unknown}, which this database's rates don't have: check the part's code.`);
  const listed = Object.entries(SELF_COLLECTED).flatMap(([state, list]) => Object.keys(list.parts).map((code) => `${state}:local:${code}`));
  for (const unknown of await unknownParts(listed)) console.warn(`The self-collected list (self-collected.ts) names part ${unknown}, which this database's rates don't have.`);
  return { rules: rules.length, files, missing };
}

/** The one-part keys ("CO:local:01:ttr17"), or listed parts, naming a part code no rate row
 *  of their state has, where the state has rate rows at all (a test
 *  database may have none). */
async function unknownParts(taxes: string[]): Promise<string[]> {
  const unknown: string[] = [];
  for (const tax of new Set(taxes)) {
    const key = parseTaxKey(tax);
    if (key?.scope !== "part" && key?.scope !== "additional") continue;
    const { state } = key;
    if (!key.part) continue;
    const at = key.part.indexOf(":");
    const [type, code] = [key.part.slice(0, at), key.part.slice(at + 1)];
    const [row] = await db
      .select({ any: sql<number>`count(*)::int`, part: sql<number>`count(*) filter (where ${taxRates.type} = ${type} and ${taxRates.code} = ${code})::int` })
      .from(taxRates)
      .where(and(eq(taxRates.state, state), eq(taxRates.class, "general")));
    if (row.any > 0 && row.part === 0) unknown.push(tax);
  }
  return unknown;
}
