/**
 * The frozen public contract (contract.ts): nothing a caller can send or
 * read is dropped, renamed or redefined unless contract.json deprecates it.
 * Additions pass; `pnpm contract` records them.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { breaks, currentContract, recorded, type Snapshot } from "./contract.js";

vi.mock("./taxability/rules/index.js", async (original) => ({ ...(await original<object>()), loadRules: async () => new Map() }));
const { app } = await import("./server.js");

describe("the frozen public contract", () => {
  it("keeps every recorded code, definition, sale fact, parameter, field and enum value", async () => {
    const snapshot: Snapshot = JSON.parse(readFileSync(new URL("./contract.json", import.meta.url), "utf8"));
    const current = currentContract(await (await app.request("/v1/openapi.json")).json());
    expect(breaks(snapshot, current), "deprecate a key in src/contract.json (with the release) before dropping or changing it").toEqual([]);
    for (const key of Object.keys(snapshot.deprecated)) expect(snapshot.deprecated[key], key).toMatch(/^\S+: \S/);
  });

  it("lets additions and deprecated keys through, and nothing else", () => {
    const snapshot: Snapshot = { contract: { "code:a": "1", "code:b": "2", "fact:x=y": "" }, deprecated: { "code:b": "2027-01: answers as code a" } };
    expect(breaks(snapshot, { "code:a": "1", "fact:x=y": "", "code:c": "3" })).toEqual([]);
    expect(breaks(snapshot, { "code:a": "9", "code:b": "2" })).toEqual(["code:a changed (1 → 9)", "fact:x=y removed"]);
    expect(recorded(snapshot, { "code:a": "1", "fact:x=y": "", "code:c": "3" }).contract).toEqual({ "code:a": "1", "code:b": "2", "code:c": "3", "fact:x=y": "" });
    expect(() => recorded(snapshot, { "code:a": "1" })).toThrow(/fact:x=y removed/);
  });
});
