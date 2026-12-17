import { afterEach, describe, expect, it, vi } from "vitest";
import { parseStreet, streetVariantsOf } from "../../address.js";
import { PARAMS } from "../../params.js";
import { insideTypedArea } from "../locator.js";
import { matchesAddress } from "./match.js";
import { peliasPoint } from "./pelias.js";
import { fingerprint, geocoderProviders } from "../registry.js";
import { photonPoint } from "./photon.js";
import { createLocator } from "../index.js";

describe("an address typed the way people type it", () => {
  /** Whether a typed line can find the filed street: the same key and
   *  directions, under some reading of it. */
  const finds = (typed: string, filed: string) => {
    const f = parseStreet(filed)!;
    return streetVariantsOf(parseStreet(typed)!).some(
      (v) => v.streetKey === f.streetKey && v.preDirectional === f.preDirectional && v.postDirectional === f.postDirectional,
    );
  };
  const found = (house: string, street: string) => ({ house, street, city: "Town", state: "CO", zip: "80000", country: "US" });
  const typed = (street: string) => ({ street, city: "Town", state: "CO", zip: "80000" });

  it("reads Queens and Hawaii hyphenated house numbers", () => {
    expect(parseStreet("249-20 37 Avenue")).toMatchObject({ houseText: "249-20", house: 249, streetKey: "37", suffix: "AVE" });
    expect(parseStreet("94-1234 Kamehameha Hwy")).toMatchObject({ houseText: "94-1234", suffix: "HWY" });
  });

  it("finds a street whose name ends in a type word, typed without its own type", () => {
    expect(finds("10522 Ridge Park", "10522 Ridge Park Drive")).toBe(true);
    expect(finds("300 N Harbor", "300 N Harbor Drive")).toBe(true);
    expect(finds("5261 Little Tree", "5261 Little Tree Street")).toBe(true);
  });

  it("passes the geocoder match the same way, and still not with another type or direction", () => {
    expect(matchesAddress(typed("10522 Ridge Park"), found("10522", "Ridge Park Drive"))).toBe(true);
    expect(matchesAddress(typed("300 N Harbor"), found("300", "N Harbor Drive"))).toBe(true);
    expect(matchesAddress(typed("10522 Ridge Park Ct"), found("10522", "Ridge Park Drive"))).toBe(false);
    expect(matchesAddress(typed("300 S Harbor"), found("300", "N Harbor Drive"))).toBe(false);
  });

  it("doesn't read a state code or a street name's own word as a unit", () => {
    expect(parseStreet("2386 FL 73")).toMatchObject({ unit: null, alternates: expect.arrayContaining([expect.objectContaining({ streetKey: "HWY73" })]) });
    expect(parseStreet("2162 Sand Lot Court")).toMatchObject({ streetKey: "SANDLOT", suffix: "CT", unit: null });
    expect(parseStreet("33750 Post Office Drive Apt 4")).toMatchObject({ streetKey: "POSTOFFICE", suffix: "DR", unit: "4" });
    expect(parseStreet("123 Main St Fl 2")).toMatchObject({ streetKey: "MAIN", unit: "2" });
  });

  it("matches a highway however it's written, by the address's own state's code only", () => {
    const m = (state: string, typedLine: string, house: string, street: string) =>
      matchesAddress({ street: typedLine, city: "X", state, zip: "00000" }, { house, street, city: "X", state, zip: "00000", country: "US" });
    expect(m("WI", "4107 WI 91", "4107", "State Road 91")).toBe(true);
    expect(m("WY", "780 WY 387", "780", "State Highway 387")).toBe(true);
    expect(m("NE", "80721 NE 281", "80721", "Highway 281")).toBe(true);
    expect(m("VT", "4923 VT 14", "4923", "VT Route 14")).toBe(true);
    expect(m("ID", "613 US 95", "613", "United States Highway 95")).toBe(true);
    expect(m("WI", "4107 IA 91", "4107", "State Road 91")).toBe(false);
    expect(m("WI", "4107 WI 91", "4107", "State Road 92")).toBe(false);
    expect(m("NE", "100 NE 5th St", "100", "5th St")).toBe(false);
  });

  it("matches a street typed without a type word the found one has anywhere, and nothing looser", () => {
    expect(matchesAddress(typed("115 Forest Extension"), found("115", "Forest Avenue Extension"))).toBe(true);
    expect(matchesAddress(typed("955 River 2"), found("955", "River Loop 2"))).toBe(true);
    expect(matchesAddress(typed("218 Shoreline Bear Lake Sands"), found("218", "Shoreline Road Bear Lake Sands"))).toBe(true);
    expect(matchesAddress(typed("115 Forest Ave"), found("115", "Forest Avenue Extension"))).toBe(false);
    expect(matchesAddress(typed("88 Oak"), found("88", "Oak Ridge Road"))).toBe(false);
    expect(matchesAddress(typed("186 Byers Ln"), found("186", "Myers Ln"))).toBe(false);
  });

  it("keeps a fractional house number after a unit typed before it", () => {
    expect(matchesAddress(typed("Apt 4, 3281 1/2 M Street NW"), found("3281 1/2", "M Street NW"))).toBe(true);
    expect(matchesAddress(typed("Apt 4, 3281 M Street NW"), found("3281 1/2", "M Street NW"))).toBe(false);
  });
});

describe("a geocoder's address", () => {
  const parker = { street: "42725 London", city: "Parker", state: "CO", zip: "80138" };
  const found = (street: string) => ({ house: "42725", street, city: "Parker", state: "CO", zip: "80138", country: "US" });

  it("matches a street typed without its type, but not one typed with another type or direction", () => {
    expect(matchesAddress(parker, found("London Dr"))).toBe(true);
    expect(matchesAddress({ ...parker, street: "42725 London Dr" }, found("London Dr"))).toBe(true);
    expect(matchesAddress({ ...parker, street: "42725 London Ct" }, found("London Dr"))).toBe(false);
    expect(matchesAddress(parker, found("N London Dr"))).toBe(false);
  });
});

describe("a lone dataset's point, where the typed town has no outline loaded", () => {
  const hatfield = { street: "2333 Welsh Road", city: "Hatfield", state: "PA", zip: "19440" };
  const point = { lon: -75.31669, lat: 40.26265, accuracy: "point" as const };
  const census = (geographies: object) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ result: { geographies } }))));
  afterEach(() => vi.unstubAllGlobals());

  it("is plausible in the typed ZIP's area, or a Census place or township of the typed name", async () => {
    census({ "2020 Census ZIP Code Tabulation Areas": [{ ZCTA5: "19446" }], "County Subdivisions": [{ NAME: "Hatfield township" }] });
    expect(await insideTypedArea(hatfield, point)).toBe(true);
    census({ "2020 Census ZIP Code Tabulation Areas": [{ ZCTA5: "19440" }], "County Subdivisions": [{ NAME: "Towamencin township" }] });
    expect(await insideTypedArea(hatfield, point)).toBe(true);
    census({ "2020 Census ZIP Code Tabulation Areas": [{ ZCTA5: "19446" }], "County Subdivisions": [{ NAME: "Towamencin township" }] });
    expect(await insideTypedArea(hatfield, point)).toBe(false);
  });
});

/** The ZIP's streets, by key: Main St, Chestnut St and Myers/Byers Ln are real there. */
const zipStreets = new Set(["MAIN", "CHESTNUT", "PEARL", "MYERS", "BYERS", "FRST", "OAK"]);
const typedInZip = (street: string, extra: object = {}) => ({ street, city: "Town", state: "CO", zip: "80000", zipStreets, ...extra });
const foundInZip = (house: string, street: string, zip = "80000") => ({ house, street, city: "Town", state: "CO", zip, country: "US" });

describe("a typed street one letter off the geocoder's", () => {
  it("is a typo when the ZIP has the found street and not the typed one", () => {
    expect(matchesAddress(typedInZip("1200 Chestnot St"), foundInZip("1200", "Chestnut St"))).toBe(true);
    expect(matchesAddress(typedInZip("1200 Mian St"), foundInZip("1200", "Main St"))).toBe(false); // under five letters
    expect(matchesAddress(typedInZip("1200 Chestnutt Street Apt 4"), foundInZip("1200", "Chestnut St"))).toBe(true);
    expect(matchesAddress(typedInZip("88 Forset Ln"), foundInZip("88", "Forest Ln"))).toBe(true);
    expect(matchesAddress(typedInZip("24 Peal St"), foundInZip("24", "Pearl St"))).toBe(true); // a letter dropped from five
  });

  it("is another street when both are real there, whatever the geocoder says", () => {
    expect(matchesAddress(typedInZip("186 Byers Ln"), foundInZip("186", "Myers Ln"))).toBe(false);
  });

  it("isn't taken without the ZIP's list, in another ZIP, or with another house, type or direction", () => {
    expect(matchesAddress(typedInZip("1200 Mian St", { zipStreets: null }), foundInZip("1200", "Main St"))).toBe(false);
    expect(matchesAddress(typedInZip("1200 Mian St"), foundInZip("1200", "Main St", "80001"))).toBe(false);
    expect(matchesAddress(typedInZip("1201 Mian St"), foundInZip("1200", "Main St"))).toBe(false);
    expect(matchesAddress(typedInZip("1200 Mian Ave"), foundInZip("1200", "Main St"))).toBe(false);
    expect(matchesAddress(typedInZip("1200 N Mian St"), foundInZip("1200", "S Main St"))).toBe(false);
  });

  it("isn't a typo two letters off, or of a real name under five letters", () => {
    expect(matchesAddress(typedInZip("1200 Maon Sx"), foundInZip("1200", "Main St"))).toBe(false);
    expect(matchesAddress(typedInZip("12 Oka Ln"), foundInZip("12", "Oak Ln"))).toBe(false);
  });
});

describe("a typed street missing a direction, or with one too many (directionFromZipStreets)", () => {
  // Thacker Ave is only N Thacker in the ZIP; Westmont Ave is both E and W;
  // 29th Street Rd has no direction; Fairmont Pkwy is both plain and W.
  const zipDirections = new Map([
    ["THACKER", new Set(["N|"])],
    ["WESTMONT", new Set(["E|", "W|"])],
    ["29ST", new Set(["|"])],
    ["FAIRMONT", new Set(["|", "W|"])],
  ]);
  const withDirections = (street: string, extra: object = {}) => typedInZip(street, { zipDirections, ...extra });
  const withSetting = <T>(value: boolean, f: () => T) => {
    const given = PARAMS.directionFromZipStreets;
    PARAMS.directionFromZipStreets = value;
    try { return f(); } finally { PARAMS.directionFromZipStreets = given; }
  };
  const on = <T>(f: () => T) => withSetting(true, f);
  const key = (street: string) => parseStreet(`1 ${street}`)!.streetKey;

  it("keys the fixture's streets as the matcher does", () => {
    expect([...zipDirections.keys()]).toEqual([key("Thacker Ave"), key("Westmont Ave"), key("29th Street Rd"), key("Fairmont Pkwy")]);
  });

  it("takes the ZIP's only street by that name", () => {
    on(() => {
      expect(matchesAddress(withDirections("301 Thacker Avenue"), foundInZip("301", "N Thacker Ave"))).toBe(true);
      expect(matchesAddress(withDirections("6700 W 29th Street Road"), foundInZip("6700", "29th Street Rd"))).toBe(true);
    });
  });

  it("refuses where the ZIP has it with more than one direction, or the directions conflict", () => {
    on(() => {
      expect(matchesAddress(withDirections("137 Westmont Avenue"), foundInZip("137", "E Westmont Ave"))).toBe(false);
      expect(matchesAddress(withDirections("10001 E Fairmont Parkway"), foundInZip("10001", "Fairmont Pkwy"))).toBe(false);
      expect(matchesAddress(withDirections("301 S Thacker Avenue"), foundInZip("301", "N Thacker Ave"))).toBe(false);
    });
  });

  it("refuses without the ZIP's directions, in another ZIP, or with the setting off", () => {
    on(() => {
      expect(matchesAddress(withDirections("301 Thacker Avenue", { zipDirections: null }), foundInZip("301", "N Thacker Ave"))).toBe(false);
      expect(matchesAddress(withDirections("301 Thacker Avenue", { city: "Elsewhere" }), foundInZip("301", "N Thacker Ave", "80001"))).toBe(false);
    });
    withSetting(false, () => expect(matchesAddress(withDirections("301 Thacker Avenue"), foundInZip("301", "N Thacker Ave"))).toBe(false));
  });
});

describe("Pelias", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const address = { street: "100 N Main St", city: "Austin", state: "TX", zip: "78701" };
  function feature(source: string, lon = -97.74, provenance?: unknown) {
    return { geometry: { coordinates: [lon, 30.27] }, properties: {
      layer: "address", accuracy: "point", match_type: "exact", source,
      housenumber: "100", street: "N Main St", locality: "Austin", region_a: "TX",
      postalcode: "78701", country_a: "USA", addendum: { provenance },
    } };
  }
  async function locate(features: unknown[]) {
    vi.stubEnv("PELIAS_URL", "http://geocoder.example.test:4000");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ features })));
    return peliasPoint(address, AbortSignal.timeout(1000));
  }
  it("accepts an address duplicated across government aggregators as one dataset", async () => {
    expect(await locate([feature("openaddresses"), feature("nad"), feature("nyc"), feature("overtureaddresses")]))
      .toMatchObject({ source: "openaddresses", lon: -97.74, lat: 30.27 });
  });
  it("widens the placement margin to cover nearby copies", async () => {
    const result = await locate([feature("nad"), feature("overtureaddresses", -97.7399)]);
    expect(result?.metres).toBeGreaterThan(9);
    expect(result?.metres).toBeLessThan(12);
  });
  it("refuses conflicting exact address points", async () => {
    expect(await locate([feature("nad"), feature("openaddresses", -97.73)])).toBeNull();
  });
  it("keeps OSM lineage from Overture even when another aggregator ranks first", async () => {
    expect(await locate([feature("nad"), feature("overtureaddresses", -97.74,
      { sources: [{ dataset: "OpenStreetMap" }] })])).toMatchObject({ source: "osm" });
  });
  it("skips malformed coordinates in matching records", async () => {
    expect(await locate([feature("nad"), feature("openaddresses", NaN)])).toMatchObject({ source: "openaddresses" });
  });
  it("bypasses cached refusals from the old adapter without resetting the quota", () => {
    vi.stubEnv("PELIAS_URL", "http://geocoder.example.test:4000");
    const p = geocoderProviders().find(p => p.id === "pelias")!;
    const oldBudget = `pelias:${fingerprint("http://geocoder.example.test:4000")}`;
    expect(p.budgetId).toBe(oldBudget);
    expect(p.cacheId).not.toBe(`${oldBudget}:true`);
  });
});

describe("Photon", () => {
  const address = { street: "1100 N Congress Ave", city: "Austin", state: "TX", zip: "78701" };
  const feature = (properties = {}, coordinates = [-97.74, 30.27]) => ({
    geometry: { type: "Point", coordinates },
    properties: {
      type: "house", housenumber: "1100", street: "North Congress Avenue",
      city: "Austin", state: "Texas", postcode: "78701", countrycode: "US",
      ...properties,
    },
  });
  function serve(features = [feature()]) {
    vi.stubEnv("PHOTON_URL", "http://geocoder.example.test:2322/");
    const fetch = vi.fn(async () => Response.json({ features }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
  const ask = (a: typeof address) => photonPoint(a, AbortSignal.timeout(1_000));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe("internal Photon address geocoding", () => {
    it("uses the configured endpoint and accepts equivalent street spelling", async () => {
      const fetch = serve();
      expect(await ask(address)).toEqual({ lon: -97.74, lat: 30.27, accuracy: "point", provider: "photon", source: "osm" });
      const url = new URL(String(fetch.mock.calls[0]?.[0]));
      expect(url.origin + url.pathname).toBe("http://geocoder.example.test:2322/api");
      expect(url.searchParams.get("q")).toContain(address.street);
      expect(url.searchParams.get("countrycode")).toBe("US");
    });

    it.each([
      { housenumber: "700" }, { housenumber: "1100A" },
      { street: "South Congress Avenue" }, { street: "North Congress Street" },
      { street: "North Main Avenue" }, { city: "Dallas", postcode: "75201" }, { state: "CA" },
      { countrycode: "CA" },
      { type: "street", housenumber: undefined }, { state: undefined },
    ])("rejects a mismatched or incomplete address: %j", async properties => {
      serve([feature(properties)]);
      expect(await ask(address)).toBeNull();
    });

    it("accepts a different city or a different ZIP, but not both", async () => {
      serve([feature({ city: "Sunset Valley" })]);
      expect(await ask(address)).not.toBeNull();
      serve([feature({ postcode: "78702" })]);
      expect(await ask(address)).not.toBeNull();
    });

    it("accepts state abbreviations and ZIP+4 input", async () => {
      serve([feature({ state: "TX" })]);
      expect(await ask({ ...address, zip: "78701-1234" })).not.toBeNull();
    });

    it("does not equate a fractional house number with a whole number", async () => {
      serve();
      expect(await ask({ ...address, street: "1100 1/2 N Congress Ave" })).toBeNull();
    });

    it("rejects distant duplicate matches", async () => {
      serve([feature(), feature({}, [-97.75, 30.27])]);
      expect(await ask(address)).toBeNull();
    });

    it("accepts nearby duplicate matches and preserves their spread", async () => {
      serve([feature(), feature({}, [-97.74, 30.2704])]);
      expect(await ask(address)).toMatchObject({ metres: 45 });
    });

    it.each([[181, 30], [-97, 91], [NaN, 30]])("leaves invalid coordinates unplaced, as a failure %j", async (lon, lat) => {
      serve([feature({}, [lon, lat])]);
      const locate = createLocator(address, {
        providers: geocoderProviders().filter(p => p.id === "photon"),
        cache: { get: async () => undefined, put: async () => {} },
        budget: { reserve: async () => true, success: () => {}, failure: () => {} },
        checkSingle: async () => true,
      });
      expect(await locate()).toBeNull();
      expect(locate.trace).toEqual([{ provider: "photon", outcome: "failed" }]);
    });

    it.each([false, true])("keeps Census usable when Photon fails (throws=%s)", async throws => {
      vi.stubEnv("PHOTON_URL", "http://geocoder.example.test:2322");
      const fetch = vi.fn(async (input: URL | string) => {
        const url = new URL(input);
        if (url.hostname === "geocoder.example.test") {
          if (throws) throw new Error("unavailable");
          return new Response("unavailable", { status: 503 });
        }
        expect(url.hostname).toBe("geocoding.geo.census.gov");
        return Response.json({ result: { addressMatches: [{
          coordinates: { x: -97.74, y: 30.27 }, addressComponents: { state: "TX" },
        }] } });
      });
      vi.stubGlobal("fetch", fetch);
      const locate = createLocator(address, {
        providers: geocoderProviders().filter(p => ["census", "photon"].includes(p.id)),
        cache: { get: async () => undefined, put: async () => {} },
        budget: { reserve: async () => true, success: () => {}, failure: () => {} },
        checkSingle: async () => true,
      });
      expect(await locate()).toMatchObject({ lon: -97.74, lat: 30.27, accuracy: "interpolated" });
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });
});
