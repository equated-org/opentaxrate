import { describe, expect, it } from "vitest";
import { censusAttributes } from "./boundaries.js";

describe("a Census outline's stored attributes", () => {
  const boston = { NAME: "Boston", NAMELSAD: "Boston city", LSAD: "25", CLASSFP: "C5", FUNCSTAT: "A" };

  it("keeps the place's own name beside the legal one, for prose such as a tax's name", () => {
    expect(censusAttributes("place", boston)).toEqual({ class: "C5", status: "A", lsad: "25", place: "Boston" });
    expect(censusAttributes("cousub", { ...boston, NAME: "Acton", NAMELSAD: "Acton town", LSAD: "43" }).place).toBe("Acton");
  });

  it("keeps a county's full name: Hood County, not Hood", () => {
    expect(censusAttributes("county", { NAME: "Hood", NAMELSAD: "Hood County", LSAD: "06", CLASSFP: "H1", FUNCSTAT: "A" }).place).toBe("Hood County");
    expect(censusAttributes("county", { NAME: "Acadia", NAMELSAD: "Acadia Parish", LSAD: "15", CLASSFP: "H1", FUNCSTAT: "A" }).place).toBe("Acadia Parish");
  });

  it("falls back to the legal name where the file has no short one", () => {
    expect(censusAttributes("place", { ...boston, NAME: "" }).place).toBe("Boston city");
  });
});
