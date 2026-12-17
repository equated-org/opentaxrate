import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { casesHash } from "../src/taxability/evaluate.js";

it.runIf(existsSync("artifacts/taxability-research/examples-2026-12"))("scores the local cases from a checkout with no database connection", () => {
  const cases = "artifacts/taxability-research/examples-2026-12";
  const gate = execFileSync(process.execPath, [
    "--import", "tsx", "src/cli.ts", "taxability", "score", "--files", "--cases", cases, "--gate",
  ], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: "postgres://localhost:1/unavailable" },
    timeout: 30000,
  });
  expect(gate.trim()).toBe("taxability-wrong: " + casesHash(cases));
}, 35000);

it("grades explicit address parts by kind and checks every local layer", async () => {
  const { scoreCase } = await import("../src/taxability/evaluate.js");
  const { ruleSet } = await import("../src/taxability/index.js");
  const rule = { tax: "ZZ", code: "goods.general", treatment: "taxable", from: "2020-01-01", fromIs: "effective", summary: "Retail sale", conditions: [], citations: [] } as const;
  const c = {
    id: "explicit", place: "ZZ", date: "2026-12-17", code: "goods.general", facts: "Retail sale",
    parts: [{kind: "state" as const, code: "45:99", rate: .06}, {kind: "county" as const, code: "00:1", rate: .01}, {kind: "city" as const, code: "01:2", rate: .02}],
    expected: { state: "taxed" as const, local: "taxed" as const },
  };
  const base = {...rule, conditions: [], citations: []};
  expect(scoreCase(c,ruleSet([base])).outcome).toBe("right");
  expect(scoreCase(c,ruleSet([base,{...base,tax:"ZZ:local:01:2",treatment:"exempt"}])).outcome).toBe("wrong");
});
