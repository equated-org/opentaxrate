/**
 * A street the file doesn't know by its typed name ("Coffee Rd", "N Hihg
 * St"), read as one of the streets the file has in that ZIP that keeps what
 * was typed besides the name's spelling: a numbered street keeps its number,
 * and a typed direction isn't dropped or turned around (North Fifth St is
 * neither NORTH ST nor S 5TH ST):
 *   1. by spelling: the street whose name shares the most three-letter runs
 *      with the typed one, when it stands clearly above the next;
 *   2. otherwise, when TYPESAFE_API_KEY is set, by Jev choosing among the
 *      ZIP's streets (or none) from the whole typed line, at a confidence of
 *      at least MIN_CONFIDENCE.
 * A pick is only a reading of the name: the caller must still find the
 * house number on that street before any rate comes of it.
 */
import { and, eq, gte, lte } from "drizzle-orm";
import { db } from "../../db/client.js";
import { salesTaxStreetRanges } from "../../db/schema.js";
import { parseStreet, type StreetParts } from "../../address.js";
import { jevChoice, type StreetPicker } from "./jev.js";
import { PARAMS } from "../../params.js";

/** How sure Jev must be of its pick. How alike two names must be for the
 *  spelling alone to pick a street is a setting (params.ts). */
const MIN_CONFIDENCE = 0.5;
/** A ZIP with more streets than this is too long a list to put to Jev. */
const MAX_CHOICES = 1500;

export interface Correction {
  street: string;
  by: "spelling" | "jev";
  confidence: number;
}

export async function correctedStreet(
  state: string,
  line: string,
  typed: StreetParts,
  zip5: string,
  date: string,
  /** Asked when spelling alone can't pick; null to rely on spelling only. */
  pick: StreetPicker | null = jevChoice,
): Promise<Correction | null> {
  const rows = await db
    .selectDistinct({ street: salesTaxStreetRanges.street })
    .from(salesTaxStreetRanges)
    .where(
      and(
        eq(salesTaxStreetRanges.state, state),
        eq(salesTaxStreetRanges.zip5, zip5),
        lte(salesTaxStreetRanges.startsOn, date),
        gte(salesTaxStreetRanges.endsOn, date),
      ),
    );
  const all = rows.map((r) => r.street).filter(Boolean);
  // The typed street is in the file already; its house number isn't, and
  // no other street's name will change that.
  if (all.some((s) => nameOf(parseStreet(`1 ${s}`)) === nameOf(typed))) return null;
  const streets = all.filter((s) => keepsTyped(typed, parseStreet(`1 ${s}`)));
  if (!streets.length) return null;

  const spelled = bySpelling(typed, streets);
  if (spelled) return spelled;

  if (!pick || streets.length > MAX_CHOICES) return null;
  const picked = await pick(
    line,
    `The \`state\` is a typed US street address line in ZIP ${zip5}. Which of these streets, as the state's tax file spells them, is it on? Allow typos, missing or spelled-out types and directions, and nicknames. If it could be on more than one (for example no direction given where both E and W exist), or on none, choose NONE.`,
    streets,
    "Not one of these streets, or more than one could fit.",
  );
  if (!picked || picked.choice === "NONE" || picked.confidence < MIN_CONFIDENCE) return null;
  return { street: picked.choice, by: "jev", confidence: picked.confidence };
}

/** The street spelling alone reads the typed one as, among `streets`. */
export function bySpelling(typed: StreetParts, streets: string[]): Correction | null {
  const scored = streets
    .map((street) => ({ street, score: similarity(nameOf(typed), nameOf(parseStreet(`1 ${street}`))) }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.score < PARAMS.spellingMinSimilarity || best.score - (next?.score ?? 0) < PARAMS.spellingMinLead) return null;
  return { street: best.street, by: "spelling", confidence: best.score };
}

/** Whether a filed street could be the typed one misspelled. A typo changes
 *  letters of a name; it doesn't drop a numbered street's number, turn a
 *  typed direction around, or make the direction the name (N Elm St isn't
 *  NORTH ST). A file may leave out a typed direction. */
export function keepsTyped(typed: StreetParts, filed: StreetParts | null): boolean {
  if (!filed) return false;
  if (/^\d+$/.test(typed.streetKey) && filed.streetKey !== typed.streetKey) return false;
  // A road numbered with letters is that road: 963P isn't 963 (rural
  // Missouri numbers its roads so), US 50A isn't US 50, Highway K18 isn't
  // K19. Its route word is not part of it: 50A Hwy is HIGHWAY 50A, Highway
  // 50A is MO HIGHWAY 50A, Highway K18 is K18 HWY. Ordinals parse as
  // numbers. Letter-only routes (Route K) aren't told from names (Crow,
  // Cruz) by their key.
  const road = roadOf(typed);
  if (road && roadOf(filed) !== road) return false;
  const typedWays = [typed.preDirectional, typed.postDirectional].filter(Boolean);
  const filedWays = [filed.preDirectional, filed.postDirectional].filter(Boolean);
  if (typedWays.length && filedWays.length && !typedWays.some((way) => filedWays.includes(way))) return false;
  return !typedWays.includes(filed.streetKey);
}

/** A numbered road's identity: its number with any letters (50A, K18,
 *  963P), without the route word the parser keys it with (HWY50A, MOHWY50A,
 *  CR963P) or gives as its type (K18 HWY). Null for a named street, an
 *  ordinal or a number without letters (5TH ST, 963 RD, HWY 18). */
const ROAD_ID = /^[A-Z]{0,2}\d+[A-Z]{0,2}$/;
function roadOf(street: StreetParts): string | null {
  const id = roadId(street);
  // Only a lettered number: a plain one (Highway 18) keeps the candidates
  // it always had, as narrowing them moved a dev-measured answer.
  return id && /[A-Z]/.test(id) ? id : null;
}
function roadId(street: StreetParts): string | null {
  const key = street.streetKey.toUpperCase();
  const routed = /^(?:[A-Z]{2}(?=HWY))?(?:HWY|CR|RTE|FM|I(?=\d))(.+)$/.exec(key)?.[1];
  if (routed && ROAD_ID.test(routed)) return routed;
  if (!ROAD_ID.test(key)) return null;
  if (street.suffix?.toUpperCase() === "HWY") return key;
  return /^\d+[A-Z]{1,2}$/.test(key) || /^[A-Z]{1,2}\d+/.test(key) ? key : null;
}

const nameOf = (p: StreetParts | null) =>
  p ? [p.preDirectional, p.streetKey, p.suffix, p.postDirectional].filter(Boolean).join(" ") : "";

/** Shared three-letter runs over all runs in either name (Jaccard). */
function similarity(a: string, b: string) {
  const runs = (s: string) => {
    const padded = `  ${s} `;
    const out = new Set<string>();
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
    return out;
  };
  const x = runs(a);
  const y = runs(b);
  let shared = 0;
  for (const r of x) if (y.has(r)) shared++;
  return shared / (x.size + y.size - shared);
}
