/**
 * Records additions to the frozen public contract (src/contract.json):
 * `pnpm contract`. Refuses while a recorded key is dropped or changed
 * without a deprecation there; see src/contract.ts.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { currentContract, recorded, type Snapshot } from "../src/contract.js";

const file = new URL("../src/contract.json", import.meta.url);
const { app } = await import("../src/server.js");
const spec = await (await app.request("/v1/openapi.json")).json();
const before: Snapshot = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { contract: {}, deprecated: {} };
const after = recorded(before, currentContract(spec));
const added = Object.keys(after.contract).filter((k) => !(k in before.contract));
writeFileSync(file, JSON.stringify(after, null, 1) + "\n");
console.log(`${added.length} key(s) added to src/contract.json${added.length ? ":\n  " + added.join("\n  ") : ""}`);
process.exit(0);
