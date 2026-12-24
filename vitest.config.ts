import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// client/ is its own app with its own tests and dependencies. Tests never
// write into the real evidence archive: downloads go to a temporary folder.
// The reviewed rules and the cases are read from this checkout's data
// folder unless the caller names another (src/paths.ts).
const data = process.env.OPENTAXRATE_TEST_DATA_DIR || path.resolve("artifacts");
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "evidence/**/*.test.ts", "scripts/**/*.test.ts", ".agent-skills/**/*.test.ts"],
    env: {
      OPENTAXRATE_DOWNLOAD_DIR: path.join(tmpdir(), "opentaxrate-test-artifacts"),
      OPENTAXRATE_TEST_DATA_DIR: data,
      OPENTAXRATE_POLICY_DIR: process.env.OPENTAXRATE_POLICY_DIR || path.join(data, "taxability", "rules"),
      OPENTAXRATE_RESEARCH_DIR: process.env.OPENTAXRATE_RESEARCH_DIR || path.join(data, "taxability", "research"),
    },
  },
});
