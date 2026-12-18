export function pageOptions(defaultBudget: number) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const budget = Number(arg("--budget") ?? defaultBudget);
  const limit = Number(arg("--limit") ?? Infinity);
  const dryRun = process.argv.includes("--dry-run");
  const key = process.env.OPENROUTER_API_KEY;
  if (!key && !dryRun) {
    console.error("Needs OPENROUTER_API_KEY in the environment (docs/data.md#evidence).");
    process.exit(1);
  }
  return { budget, limit, dryRun, key };
}
