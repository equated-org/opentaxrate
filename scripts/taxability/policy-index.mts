/** Public catalog only. Never include policy conditions or quoted evidence. */
import { writeFileSync } from "node:fs";
import { readRuleFiles } from "../../src/taxability/rules/index.js";
type CitedPage = { url: string; title: string; rules: number };
const { files, rules: all } = readRuleFiles();
const codes = [...new Set(all.map((r) => r.code))].sort();
const sources = files.map(({ file }) => {
  const rules = all.filter((r) => r.file === file);
  const [country, place] = file.slice(0, -5).split("-");
  const pages = new Map<string, CitedPage>();
  for (const rule of rules) {
    for (const url of new Set(rule.citations.map((c) => c.url))) {
      const page = pages.get(url);
      if (page) page.rules++;
      else pages.set(url, { url, title: rule.citations.find((c) => c.url === url)!.title, rules: 1 });
    }
  }
  return {
    country: country.toUpperCase(),
    place,
    rules: rules.length,
    pages: [...pages.values()].sort((a, b) => b.rules - a.rules || a.title.localeCompare(b.title)),
  };
});
writeFileSync("client/src/lib/policy-index.json", JSON.stringify({ codes, sources }) + "\n");
