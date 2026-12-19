/**
 * The public contract, frozen: everything a caller can send or read, as
 * flat keys (contract.json). A code with its definition's hash, a sale fact
 * with its type, unit and bounds, each value of a fact's or the spec's enums,
 * each route parameter and each response field. A release may add keys; it
 * may not drop one or change its value unless contract.json's `deprecated`
 * names the key with the release that deprecated it and what it does now.
 * contract.test.ts holds the line; `pnpm contract` records additions.
 */
import { createHash } from "node:crypto";
import { PUBLIC_CODES, publicDescription } from "./taxability/codes.js";
import { definitionsFor, saleFacts, type FactField } from "./taxability/facts.js";

export type Contract = Record<string, string>;
export interface Snapshot {
  /** Key → value, as last recorded. */
  contract: Contract;
  /** Key → "<release>: what a caller gets now", for a key dropped or changed on purpose. */
  deprecated: Record<string, string>;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The spec's path to a node, by property names only: "Taxability.outcomes.facts.use". */
const STRUCTURAL = new Set(["properties", "items", "anyOf", "allOf", "oneOf", "additionalProperties", "content", "application/json", "schema"]);

function walkSpec(node: unknown, path: string[], out: Contract) {
  if (Array.isArray(node)) return node.forEach((n) => walkSpec(n, path, out));
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const at = path.join(".");
  if (Array.isArray(o.enum)) for (const v of o.enum) out[`enum:${at}=${String(v)}`] = "";
  if (o.const !== undefined) out[`enum:${at}=${String(o.const)}`] = "";
  if (o.properties && typeof o.properties === "object")
    for (const name of Object.keys(o.properties)) out[`field:${[...path, name].join(".")}`] = "";
  for (const [k, v] of Object.entries(o)) {
    if (k === "enum" || k === "description" || k === "example" || k === "examples") continue;
    walkSpec(v, STRUCTURAL.has(k) || /^\d+$/.test(k) ? path : [...path, k], out);
  }
}

/** The contract as the code stands, from the codes, the fact registry and
 *  the generated OpenAPI spec (/v1/openapi.json). */
export function currentContract(spec: { paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string; schema?: { type?: string } }> }>>; components: { schemas: Record<string, unknown> } }): Contract {
  const out: Contract = {};
  for (const code of PUBLIC_CODES) out[`code:${code}`] = hash(publicDescription(code));
  const facts = definitionsFor(new Set(Object.keys(saleFacts.shape) as FactField[]));
  for (const [field, d] of Object.entries(facts)) {
    out[`fact:${field}`] = d.type === "number" ? `number ${d.unit} min=${d.min}${"max" in d ? ` max=${d.max}` : ""}${"integer" in d ? " integer" : ""}` : d.type;
    if (d.type === "enum") for (const v of d.values) out[`fact:${field}=${v}`] = "";
  }
  for (const [route, ops] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(ops))
      for (const p of op.parameters ?? []) out[`param:${method.toUpperCase()} ${route} ${p.in}.${p.name}`] = p.schema?.type ?? "";
  for (const [name, schema] of Object.entries(spec.components.schemas)) walkSpec(schema, [name], out);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** The recorded keys `current` drops or changes without a deprecation. */
export function breaks(snapshot: Snapshot, current: Contract): string[] {
  return Object.entries(snapshot.contract)
    .filter(([key, value]) => current[key] !== value && !Object.hasOwn(snapshot.deprecated, key))
    .map(([key, value]) => (key in current ? `${key} changed (${value} → ${current[key]})` : `${key} removed`));
}

/** The snapshot with `current`'s additions recorded; deprecated keys keep their last value. */
export function recorded(snapshot: Snapshot, current: Contract): Snapshot {
  const problems = breaks(snapshot, current);
  if (problems.length) throw new Error(`Breaks the frozen contract; deprecate in contract.json first:\n  ${problems.join("\n  ")}`);
  const contract = { ...current, ...Object.fromEntries(Object.keys(snapshot.deprecated).filter((k) => k in snapshot.contract).map((k) => [k, snapshot.contract[k]])) };
  return { contract: Object.fromEntries(Object.entries(contract).sort(([a], [b]) => a.localeCompare(b))), deprecated: snapshot.deprecated };
}
