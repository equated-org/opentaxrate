import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import { STATES } from "../src/coverage.js";

const day = z.iso.date();
const feed = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(1), places: z.array(z.string()).min(1),
  check: z.url({ protocol: /^https?$/ }), everyDays: z.number().int().positive(),
  edition: z.string().min(1).nullable(), checked: day.nullable(), loaded: z.string().min(1).nullable(),
  code: z.string().nullable(), note: z.string().optional(),
});

it("feeds.json names real publications, places and loaders", () => {
  const feeds = z.array(feed).min(1).parse(JSON.parse(readFileSync("docs/maintenance/feeds.json", "utf8")));
  expect(new Set(feeds.map(f => f.id)).size).toBe(feeds.length);
  for (const f of feeds) {
    if (f.code) expect(existsSync(f.code), `${f.id}: ${f.code}`).toBe(true);
    for (const p of f.places) expect(p in STATES || ["US", "CA-ALL"].includes(p) || /^CA-[A-Z]{2}$/.test(p), `${f.id}: ${p}`).toBe(true);
    // An edition is only known from having looked.
    if (f.edition) expect(f.checked, f.id).not.toBeNull();
  }
});
