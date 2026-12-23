import { afterEach, describe, expect, it, vi } from "vitest";
import { parseStreet } from "../../address.js";
import { uniformNeighbours } from "./between.js";
import type { StreetRow } from "./exact.js";
import { bySpelling, keepsTyped } from "./correct.js";
import { jevChoice } from "./jev.js";

const typed = (line: string) => parseStreet(`1 ${line}`)!;
const filed = (street: string) => parseStreet(`1 ${street}`);

describe("a gap on a street filed in one tax area", () => {
  const row = (house: number, changes: Partial<StreetRow> = {}): StreetRow => ({
    state: "GA", city: "EXAMPLE", zip5: "30339", streetKey: "MAIN", street: "MAIN ST SE",
    preDirectional: "", postDirectional: "SE", suffix: "ST", parity: "O",
    houseLow: house, houseHigh: house, houseText: null, unitLow: null, unitHigh: null,
    plus4: null, startsOn: "2026-01-01", endsOn: "9999-12-31", areaId: 7, ...changes,
  });
  const rows = [row(101), row(603)];
  const gap = (line: string, ranges = rows) => uniformNeighbours(ranges, parseStreet(line)!, "EXAMPLE");

  it("bounds a plain house number with both same-side neighbours", () => {
    expect(gap("351 Main St")).toEqual({ below: 101, above: 603, areaIds: [7] });
    expect(gap("351 Main St SE")).toEqual(gap("351 Main St"));
    for (const line of ["101 Main St", "701 Main St", "352 Main St", "351 Main St NW", "351 Main Dr", "351A Main St", "351 Main St Apt 2"])
      expect(gap(line)).toBeNull();
  });

  it("requires agreement even for rows on the other side or restricted to a unit", () => {
    for (const conflict of [{ areaId: 8, parity: "E" }, { areaId: 8, unitLow: "1" }, { city: "OTHER" }, { postDirectional: "NW" }])
      expect(gap("351 Main St", [...rows, row(810, conflict)])).toBeNull();
    expect(gap("351 Main St", [row(101), row(603, { unitLow: "1" })])).toBeNull();
  });
});

describe("reading a typed street as one the ZIP's file has", () => {
  it("keeps a numbered street's number and a typed direction", () => {
    // Branson, MO 65616: the file has NORTH ST and S 5TH ST, but no N 5th.
    const fifth = typed("North Fifth Street");
    expect(keepsTyped(fifth, filed("NORTH ST"))).toBe(false);
    expect(keepsTyped(fifth, filed("S 5TH ST"))).toBe(false);
    expect(keepsTyped(fifth, filed("N 5TH ST"))).toBe(true);
    expect(keepsTyped(fifth, filed("5TH ST N"))).toBe(true);
  });

  it("keeps a road number's letter", () => {
    // Clinton, MO 64735: SE 963P Rd isn't SE 963 Rd, which is in another district.
    const lettered = typed("Southeast 963p Road");
    expect(keepsTyped(lettered, filed("SE 963 RD"))).toBe(false);
    expect(keepsTyped(lettered, filed("SE 963P RD"))).toBe(true);
    expect(keepsTyped(typed("5th St"), filed("5TH ST"))).toBe(true);
    // The route word may come before or after the number; the letter may not go.
    expect(keepsTyped(typed("50A Hwy"), filed("HIGHWAY 50A"))).toBe(true);
    expect(keepsTyped(typed("US 50A"), filed("US 50"))).toBe(false);
    expect(keepsTyped(typed("CR 963P"), filed("COUNTY ROAD 963"))).toBe(false);
    expect(keepsTyped(typed("SE 963PP Rd"), filed("SE 963 RD"))).toBe(false);
    // A state before the highway is its route word too; letter routes keep their letters.
    expect(keepsTyped(typed("Highway 50A"), filed("MO HIGHWAY 50A"))).toBe(true);
    expect(keepsTyped(typed("MO Highway 50A"), filed("MO HIGHWAY 50"))).toBe(false);
    expect(keepsTyped(typed("Highway K18"), filed("HIGHWAY K19"))).toBe(false);
    expect(keepsTyped(typed("Highway K18"), filed("K18 HWY"))).toBe(true);
    expect(keepsTyped(typed("Highway 50"), filed("50 HWY"))).toBe(true);
    // A named street isn't a road number, whatever its first letters.
    for (const [name, other] of [["Crestveiw Dr", "CRESTVIEW DR"], ["Ivey Ln", "IVY LN"], ["Crow Dr", "CROWE DR"], ["Crew Ln", "CREWS LN"], ["Cruz Ave", "CRUZE AVE"], ["FMC Dr", "FMCC DR"], ["Rteal Dr", "REAL DR"]])
      expect(keepsTyped(typed(name), filed(other))).toBe(true);
  });

  it("lets the file add or leave out a direction, but not turn it or make it the name", () => {
    expect(keepsTyped(typed("Hihg St"), filed("N HIGH ST"))).toBe(true);
    expect(keepsTyped(typed("N Hihg St"), filed("HIGH ST"))).toBe(true);
    expect(keepsTyped(typed("N Hihg St"), filed("S HIGH ST"))).toBe(false);
    expect(keepsTyped(typed("N Elm St"), filed("NORTH ST"))).toBe(false);
  });

  it("still reads a misspelled name", () => {
    expect(bySpelling(typed("Coffe Rd"), ["COFFEY RD", "MAIN ST"])?.street).toBe("COFFEY RD");
  });
});

/**
 * Asking Jev to pick a street: any failure is no answer, so a lookup never
 * fails because Jev did, and Jev can only pick a street it was offered.
 *
 * Setup: no network; fetch is stubbed.
 */


const reply = (pick: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ answers: { pick } }), { status }));
const ask = () => jevChoice("200 N Hihg St", "Which street?", ["N HIGH ST", "S HIGH ST"], "None.");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a street picked by Jev", () => {
  it("is the offered street it chose, with its confidence", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    const fetch = reply({ type: "choice", choice: "N HIGH ST", confidence: 0.76 });
    vi.stubGlobal("fetch", fetch);
    expect(await ask()).toEqual({ choice: "N HIGH ST", confidence: 0.76 });
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(Object.keys(body.questions.pick.criteria)).toEqual(["N HIGH ST", "S HIGH ST", "NONE"]);
  });

  it("is never asked without a key", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "");
    const fetch = reply({ choice: "N HIGH ST", confidence: 1 });
    vi.stubGlobal("fetch", fetch);
    expect(await ask()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a street it wasn't offered", reply({ choice: "E HIGH ST", confidence: 0.9 })],
    ["an error", reply({}, 500)],
    ["a malformed answer", reply({ choice: 3 })],
    ["a network failure", vi.fn(async () => { throw new Error("down"); })],
  ])("is no answer after %s", async (_, fetch) => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    vi.stubGlobal("fetch", fetch);
    expect(await ask()).toBeNull();
  });
});
