import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

// Both the source folders and the organized state view can contain held-out cases.
export function requireDevPath(file: string) {
  for (const name of [path.resolve(file), ...(existsSync(file) ? [realpathSync(file)] : [])]) {
    if (name.split(path.sep).some(p => p.startsWith("evals") || p === "test" || p === "heldout"))
      throw new Error(`${file} is a held-out path; pass the dev cases`);
  }
}

// The same address can have different rates, label dates and district memberships.
export function cityLookupKey(c: {
  state: string; date: string; labelDate?: string | null;
  address: { id: string; street: string; city: string; zip: string; lon: number; lat: number };
}) {
  const a = c.address;
  return JSON.stringify([a.id, c.state, a.street, a.city, a.zip, a.lon, a.lat, c.date, c.labelDate ?? null]);
}

// A dated independent total must be compared even if our location lookup disagrees.
export function requireFinalRate(c: {
  id: string; date: string; labelDate?: string | null;
  expected: { rate?: number; leviesComplete?: boolean };
}) {
  const { rate, leviesComplete } = c.expected;
  if (c.date !== c.labelDate || !leviesComplete || typeof rate !== "number" ||
      !Number.isFinite(rate) || rate < 0 || rate >= 1)
    throw new Error(`${c.id}: final-rate scoring requires a complete same-day percentage`);
}
