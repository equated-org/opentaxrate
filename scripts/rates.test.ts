import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let home: string;
function executable(dir: string, name: string, body: string) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "maintenance cron-"));
  fs.mkdirSync(path.join(home, "scripts"));
  fs.copyFileSync("scripts/rates", path.join(home, "scripts/rates"));
  // Make the final fallback independent of the test machine's installed tools.
  executable(path.join(home, ".local/bin"), "pnpm", "exit 1");
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function check(flag = "--check") {
  return spawnSync("sh", ["scripts/rates", "maintain", "cron", flag], {
    cwd: home, env: { HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8",
  });
}

function install(version: string) {
  const dir = path.join(home, ".nvm/versions/node", version, "bin");
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(dir, "node"));
  executable(dir, "npx", "exit 0");
  return dir;
}

it("skips an nvm installation without working pnpm and picks the newest usable version", () => {
  install("v24.0.0");
  executable(install("v22.9.0"), "pnpm", "echo older");
  const chosen = install("v22.10.0");
  executable(chosen, "pnpm", 'test "$1" = --version && echo 10.12.4');
  const result = check();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`${chosen}/pnpm 10.12.4`);
  expect(fs.existsSync(path.join(home, "artifacts"))).toBe(false);
});

it("fails before starting the run if no pnpm works", () => {
  install("v24.0.0");
  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("working pnpm");
  expect(fs.existsSync(path.join(home, "artifacts"))).toBe(false);
});

it("rejects unknown flags instead of running unattended", () => {
  expect(check("--typo").stderr).toContain("Usage:");
  expect(fs.existsSync(path.join(home, "artifacts"))).toBe(false);
});
