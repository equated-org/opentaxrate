import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { db } from "../src/db/client.js";

// Exercise the same SQL the maintenance command sends to psql, on isolated
// temporary tables. Only replace psql's day variable and baseline table name.
const comparison = sql.raw(readFileSync(new URL("../scripts/rate-diff.sql", import.meta.url), "utf8")
  .replaceAll("baseline.rates", "baseline_rates").replaceAll(":'day'", "'2026-12-18'"));

it("reports class, case, interstate, fixed-unit and future schedule changes", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table baseline_rates (
      state text, type text, code text, class text, rate numeric,
      rate_interstate numeric, applies_when text, starts_on date, ends_on date
    ) on commit drop`);
    await tx.execute(sql`create temp table tax_rates (like baseline_rates) on commit drop`);
    await tx.execute(sql`insert into baseline_rates values
      ('ZZ','01','123','general',.02,null,'','2026-01-01','9999-12-31'),
      ('ZZ','01','123','grocery',.01,null,'','2026-01-01','9999-12-31'),
      ('ZZ','01','123','restaurant',.02,null,'eat in','2026-01-01','9999-12-31'),
      ('ZZ','additional','room','additional',5,null,'per night','2026-01-01','9999-12-31'),
      ('ZZ','45','00','general',.05,.04,'','2026-01-01','9999-12-31'),
      ('ZZ','01','999','grocery',.01,null,'','2027-01-01','9999-12-31')`);
    await tx.execute(sql`insert into tax_rates select * from baseline_rates`);
    await tx.execute(sql`update tax_rates set rate=.015 where code='123' and class='grocery'`);
    await tx.execute(sql`update tax_rates set applies_when='takeout' where class='restaurant'`);
    await tx.execute(sql`update tax_rates set applies_when='per day' where code='room'`);
    await tx.execute(sql`update tax_rates set rate_interstate=.045 where type='45'`);
    await tx.execute(sql`update tax_rates set rate=.0125 where code='999'`);
    const result = await tx.execute(comparison);
    expect(result.filter((row) => row.kind === "rate")).toEqual(expect.arrayContaining([
      expect.objectContaining({ item: "01:123 [grocery]", change: "changed", before: "0.01", after: "0.015" }),
      expect.objectContaining({ item: "01:123 [restaurant] (eat in)", change: "removed" }),
      expect.objectContaining({ item: "01:123 [restaurant] (takeout)", change: "added" }),
      expect.objectContaining({ item: "additional:room [additional] (per night)", change: "removed" }),
      expect.objectContaining({ item: "additional:room [additional] (per day)", change: "added" }),
      expect.objectContaining({ item: "45:00", change: "changed", after: "0.05 (interstate 0.045)" }),
      expect.objectContaining({ item: "01:999 [grocery]", change: "announced from 2027-01-01" }),
      expect.objectContaining({ item: "01:999 [grocery]", change: "withdrawn from 2027-01-01" }),
    ]));
    expect(result.filter((row) => row.kind === "rate")).toHaveLength(8);
  });
});

it("keeps a legacy general-only comparison and reports its limitation", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table baseline_rates (
      state text, type text, code text, rate numeric, starts_on date, ends_on date
    ) on commit drop`);
    await tx.execute(sql`create temp table tax_rates (like baseline_rates) on commit drop`);
    await tx.execute(sql`alter table tax_rates add class text, add rate_interstate numeric, add applies_when text`);
    await tx.execute(sql`insert into baseline_rates values ('ZZ','01','123',.02,'2026-01-01','9999-12-31')`);
    await tx.execute(sql`insert into tax_rates values
      ('ZZ','01','123',.02,'2026-01-01','9999-12-31','general',.01,''),
      ('ZZ','01','123',.01,'2026-01-01','9999-12-31','grocery',null,'')`);
    const result = await tx.execute(comparison);
    expect(result).toEqual([expect.objectContaining({ kind: "note", item: expect.stringContaining("general rates only") })]);
  });
});
