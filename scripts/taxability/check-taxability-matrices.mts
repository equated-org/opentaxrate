// Offline replay against the archived, published Library of Definitions forms.
// Compare only Taxable/Exempt sections. Yes/No rows and holiday limits use
// different questions and cannot be read as sales-tax treatments.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";
import { isTaxCode } from "../../src/taxability/codes.js";
import { FORMS } from "../../src/taxability/matrix-2026.js";
import { PRODUCTS } from "../../src/taxability/matrix-products.js";

// The closest existing categories. The definitions can differ, so don't
// attach these checkmarks to a lookup or substitute them for a rule.
const related = {
  20010: "clothing.other", 20020: "clothing.accessories",
  30040: "software.prewritten", 30015: "software.custom.development",
  40030: "food.grocery", 40010: "food.candy",
  40050: "food.soft_drink", 41000: "food.prepared",
};
for (const code of Object.values(related)) assert(isTaxCode(code), code);
const refs = Object.keys({ ...PRODUCTS, ...related }).map(Number).sort((a,b) => a-b);

// The CSV fields can contain literal newlines, commas and escaped quotes.
function* rows(text: string) {
  let row: string[] = [];
  let field = "", quoted = false;
  for (let i = 0; i < text.length; ++i) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i+1] === '"') { field += c; ++i; }
      else quoted = !quoted;
    } else if (!quoted && (c === "," || c === "\n")) {
      row.push(field.trim());
      field = "";
      if (c === "\n") { yield row; row = []; }
    } else field += c;
  }
  assert(!quoted, "Unclosed CSV field");
  if (row.length || field.trim()) yield [...row, field.trim()];
}

const archive = copiesByUrl();
let checked = 0;
for (const [state, form] of Object.entries(FORMS)) {
  const url = "https://sst.streamlinedsalestax.org/api/files/TM/download/" + form.form;
  const copy = archive.get(url)?.at(-1);
  assert(copy, "Missing archived matrix " + url);
  const text = readFileSync(join(sourcesRoot(), copy.file), "utf16le");
  const found = new Set<number>();
  let products = false;
  for (const [number, reference, label, taxable, exempt] of rows(text)) {
    if (number === "2") {
      assert.equal(label, form.version, state + " form version");
      assert(taxable, state + " form lacks a publication date");
    }
    if (reference === "Reference Number") products = taxable === "Taxable" && exempt === "Exempt";
    if (!products || !/^\d+$/.test(reference) || reference === "32000") continue;
    const ref = Number(reference);
    assert(!found.has(ref), state + " repeats " + ref);
    found.add(ref);
    if (Object.hasOwn(related, ref)) continue;
    const pair = [taxable, exempt].join("/").toUpperCase();
    assert.equal(form.taxable.includes(ref), pair === "X/", state + " taxable " + ref);
    assert.equal(form.exempt.includes(ref), pair === "/X", state + " exempt " + ref);
    checked++;
  }
  assert.deepEqual([...found].sort((a,b) => a-b), refs, state + " product references");
  console.log(state, form.version, form.form, found.size, copy.sha256);
}
console.log(Object.keys(FORMS).length, "forms,", refs.length, "shared references,", checked, "mark comparisons");
