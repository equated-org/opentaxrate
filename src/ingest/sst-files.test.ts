/**
 * Reading the Streamlined Sales Tax files: lines exactly as the member states
 * publish them (byte-order marks, CRLF endings, unpadded types, open-ended
 * dates) must come out as the rows the lookup indexes.
 *
 * Setup: none. Includes 2027 Q1 rate rows and the earlier South Dakota
 * edition that first recorded South Shore's July change.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { latestSstFiles, usableEdition } from "./downloads.js";
import { parseBoundaryLine, parseRateLine, parseRateRows } from "./sst-files.js";

describe("rate lines", () => {
  it("reads a rate across a state's padding, marks and open end date", () => {
    expect(
      parseRateLine("﻿50,1,42850,0.01,0.01,0.01,0.01,20230101,29991231\r"),
    ).toEqual({
      type: "01",
      code: "42850",
      rate: 0.01,
      rateInterstate: 0.01,
      foodDrugRate: 0.01,
      foodDrugRateInterstate: 0.01,
      startsOn: "2023-01-01",
      endsOn: "9999-12-31",
    });
  });

  it("keeps a state's lower food and drug rate apart from its general rate", () => {
    expect(
      parseRateLine("47,45,47,0.07,0.07,0.04,0.04,20170701,29991231"),
    ).toMatchObject({ rate: 0.07, rateInterstate: 0.07, foodDrugRate: 0.04, foodDrugRateInterstate: 0.04 });
  });

  it("reads a blank rate column as no rate, not zero", () => {
    expect(
      parseRateLine("29,99,12345-678-000,0.04,,,,20260101,99991231"),
    ).toMatchObject({ rate: 0.04, rateInterstate: null, foodDrugRate: null, foodDrugRateInterstate: null });
  });

  it("drops a rate that ended before the books the service keeps", () => {
    expect(
      parseRateLine("39,00,001,.01000,.01000,.01000,.01000,19910601,20001231"),
    ).toBeNull();
  });
});

describe("dated municipal changes at ingest", () => {
  it("restores South Shore's July 2026 change in all four columns without duplicating a corrected edition", () => {
    const dropped = "46,01,59940,0.01000,0.01000,0.01000,0.01000,20040701,29991231";
    const split = [
      "46,01,59940,0.01000,0.01000,0.01000,0.01000,20040701,20260630",
      "46,01,59940,0.02000,0.02000,0.02000,0.02000,20260701,29991231",
    ];
    expect(parseRateRows("SD", dropped)).toEqual(split.map(parseRateLine));
    expect(split.flatMap((line) => parseRateRows("SD", line))).toEqual(split.map(parseRateLine));
    const unrelated = dropped.replace("46,", "31,");
    expect(parseRateRows("NE", unrelated)).toEqual([parseRateLine(unrelated)]);
  });

  it.each([["14100", "20061001"], ["21730", "20080401"]])(
    "keeps exactly one rate for Nebraska municipality %s on January 1, 2027",
    (code, start) => {
      const rows = [
        `31,01,${code},0.01,0.01,0.01,0.01,${start},20270101`,
        `31,01,${code},0.015,0.015,0.015,0.015,20270101,29991231`,
      ].flatMap((line) => parseRateRows("NE", line));
      const rates = (day: string) => rows.filter((r) => r.startsOn <= day && r.endsOn >= day).map((r) => r.rate);
      expect(rates("2026-12-31")).toEqual([0.01]);
      expect(rates("2027-01-01")).toEqual([0.015]);
      expect(rates("2027-01-02")).toEqual([0.015]);
    },
  );
});

describe("boundary lines", () => {
  it("places a street range in its county, city and districts", () => {
    const [row] = parseBoundaryLine(
      "A,20201001,99991231,11040,11040,B,,SPRINGFIELD,PIKE,,AP,417,417,B,CINCINNATI,45246,4118,,,,,,39,39,061,,,,,ST,31000,63,,,,",
    );
    expect(row).toMatchObject({
      kind: "street",
      streetKey: "SPRINGFIELD",
      suffix: "PIKE",
      houseLow: 11040,
      houseHigh: 11040,
      unitLow: "417",
      zip5: "45246",
      area: { county: "061", place: null, districts: "63:31000", ids: {} },
    });
  });

  it("keeps the composite SER code a state files the area under", () => {
    const [row] = parseBoundaryLine(
      "A,20160701,99991231,320,320,E,E,PINE,ST,,APT,201,224,B,SEATTLE,98122,0017,,,,,01726,53,53,,63000,,,,",
    );
    expect(row.area).toEqual({ county: null, place: "63000", districts: "", ids: { "Composite SER Code": "01726" } });
  });

  it("keeps a lettered range's numbers under its grid line", () => {
    const line = (low: string, high: string) =>
      parseBoundaryLine(
        `A,20201001,99991231,${low},${high},B,,OLD 56,RD,,,,,B,MUKWONAGO,53149,,,,,,,55,55,133,,,,,,,,,,`,
      )[0];
    expect(line("W5300", "W5399")).toMatchObject({ houseText: "W#", houseLow: 5300, houseHigh: 5399 });
    expect(line("N77W7201", "N77W7299")).toMatchObject({ houseText: "N77W#", houseLow: 7201, houseHigh: 7299 });
    // A range whose grid line changes along it keeps its first number.
    expect(line("N77W7201", "N78W7299")).toMatchObject({ houseText: "N77W7201", houseLow: null });
  });

  it("splits a ZIP+4 range that crosses ZIPs into one row per ZIP", () => {
    const rows = parseBoundaryLine(
      "4,20050101,29991231,,,,,,,,,,,,,,,46001,0,46003,4999,,18,18,,,,,,,,",
    );
    expect(rows.map((r) => r.kind === "zip4" && [r.zip5, r.plus4Low, r.plus4High])).toEqual([
      ["46001", 0, 9999],
      ["46002", 0, 9999],
      ["46003", 0, 4999],
    ]);
  });
});

describe("editions", () => {
  it("reads September's Ohio boundaries in place of the December file that dropped its transit districts", () => {
    expect(usableEdition("OHB2026Q4DEC22.zip")).toBe("OHB2026Q4SEP17.zip");
    expect(usableEdition("NEB2027Q1DEC18.zip")).toBe("NEB2027Q1DEC18.zip");
  });

  it("takes a later edition over a faulty one", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sst-"));
    try {
      const names = async () => (await latestSstFiles(dir)).map((f) => [f.name, path.basename(f.location)]);
      fs.writeFileSync(path.join(dir, "OHB2026Q4DEC22.zip"), "");
      expect(await names()).toEqual([["OHB2026Q4SEP17", "OHB2026Q4SEP17.zip"]]);
      fs.writeFileSync(path.join(dir, "OHB2027Q1JAN05.zip"), "");
      expect(await names()).toEqual([["OHB2027Q1JAN05", "OHB2027Q1JAN05.zip"]]);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});
