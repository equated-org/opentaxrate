import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { missouriFiles } from "./missouri.js";

const FILE = ["State Fips", "District Code 1", "Jurisdiction Code", "Sales"];
const TABLE = ["Jurisdiction Name", "Jurisdiction Code", "Sales\r\nTax\r\nRate \r\n(0000) "];

/** A one-sheet workbook of inline text cells. */
function workbook(rows: string[][]) {
  const cell = (v: string, r: number, c: number) =>
    `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const sheet = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("");
  return zipSync({
    "xl/workbook.xml": strToU8('<sheets><sheet name="Rates" sheetId="1" r:id="rId1"/></sheets>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'),
    "xl/worksheets/sheet1.xml": strToU8(`<sheetData>${sheet}</sheetData>`),
  });
}

describe("Missouri's next quarter", () => {
  let dir: string;
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2031-12-27T00:00:00Z"), toFake: ["Date"] });
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mo-"));
    fs.writeFileSync(path.join(dir, "dor-jurisdiction-total-rate-q4-2031.xlsx"),
      workbook([FILE, ["29", "AMB00021", "15670-019-000", "0.07975"], ["29", "", "00000-109-000", "0.06725"]]));
    fs.writeFileSync(path.join(dir, "dor-boundary-database-q4-2031.csv"), "");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("comes from the rate table until the workbook is out", async () => {
    fs.writeFileSync(path.join(dir, "jan2032.xlsx"), workbook([
      ["The code under each column is the suffix of the Jurisdiction Code"], TABLE,
      ["COLUMBIA", "15670-019-000", "8.9750%"],
    ]));
    const mo = await missouriFiles(dir);
    expect(mo.rates.lines).toEqual([
      "29,99,15670-019-000,0.0475,,,,20320101,99991231",
      "29,99,15670-019-000,0.0375,,,,20311001,20311231",
      "29,99,00000-109-000,0.025,,,,20311001,20311231",
      "29,45,29,0.04225,,,,20311001,99991231",
    ]);
    // Boundaries and district codes stay those of the last workbook.
    expect(mo.boundaries.name).toBe("dor-boundary-database-q4-2031");
    expect(mo.jurisdictions!().find((j) => j.code === "15670-019-000")?.ids).toMatchObject({ "District Code 1": "AMB00021" });
  });

  it("stays as it was when neither is out", async () => {
    const mo = await missouriFiles(dir);
    expect(mo.rates.name).toBe("MO total rates q4-2031 to q4-2031");
    expect(mo.rates.lines).toContain("29,99,15670-019-000,0.0375,,,,20311001,99991231");
  });
});
