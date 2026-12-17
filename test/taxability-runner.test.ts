import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { casesHash } from "../src/taxability/evaluate.js";

it.runIf(existsSync("artifacts/taxability/examples-2026-12"))("scores the local cases from a checkout with no database connection", () => {
  const cases = "artifacts/taxability/examples-2026-12";
  const gate = execFileSync(process.execPath, [
    "--import", "tsx", "src/cli.ts", "taxability", "score", "--files", "--cases", cases, "--gate",
  ], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: "postgres://localhost:1/unavailable" },
    timeout: 30000,
  });
  expect(gate.trim()).toBe("taxability-wrong: " + casesHash(cases));
}, 35000);
