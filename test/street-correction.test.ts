import { describe, expect, it } from "vitest";
import { parseStreet } from "../src/address.js";
import { bySpelling, keepsTyped } from "../src/rates/streets/correct.js";

const typed = (line: string) => parseStreet(`1 ${line}`)!;
const filed = (street: string) => parseStreet(`1 ${street}`);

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
