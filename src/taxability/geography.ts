/** Dated membership of a point (the request's address: the seller's with
 *  site=seller, else where the buyer receives the sale) in each separate
 *  tax's area, apart from the general rates. */
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { taxAreas } from "../db/schema.js";
import { db } from "../db/client.js";
import { STATES } from "../coverage.js";
import type { TaxAreas } from "./compile.js";

export const bindings = z
  .array(
    z
      .object({
        state: z.string().regex(/^[A-Z]{2}$/),
        area: z.string().min(1),
        kind: z.enum(["place", "county", "district", "cousub"]),
        excluded: z.literal(true).optional(),
        ids: z.array(z.string().min(1)).min(1),
        taxes: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  )
  .min(1)
  .refine((rows) => {
    const included = new Set(rows.filter((r) => !r.excluded).flatMap((r) => r.taxes));
    return rows.every((r) => r.taxes.every((tax) => included.has(tax)));
  }, "Each exclusion needs a corresponding inclusion");

export interface Site {
  id: string;
  state: string;
  lon: number;
  lat: number;
  margin: number;
}

/** Import a whole immutable mapping batch. No deletion or live pointer switch. */
export async function installAreaLinks(areas: z.infer<typeof bindings>, tx: Pick<typeof db, "insert" | "select">) {
  const version = createHash("sha256").update(JSON.stringify(areas)).digest("hex");
  const links = areas.flatMap(({ state, area, kind, ids, taxes, excluded = false }) =>
    taxes.flatMap((tax) => {
      if (!tax.startsWith(state + ":additional:")) throw new Error("Wrong tax scope: " + tax);
      return ids.map((region) => ({ version, state, area, tax, kind, region, excluded }));
    }),
  );
  for (let i = 0; i < links.length; i += 500)
    await tx.insert(taxAreas).values(links.slice(i, i + 500)).onConflictDoNothing();
  const saved = await tx.select().from(taxAreas).where(eq(taxAreas.version, version));
  const keys = (rows: (typeof taxAreas.$inferSelect)[]) =>
    rows
      .map((r) => JSON.stringify([r.state, r.area, r.kind, r.tax, r.region, r.excluded]))
      .sort()
      .join("\n");
  if (keys(saved) !== keys(links)) throw new Error("Incomplete or duplicate geography mapping");
  return version;
}

/** The state's name where a tax's area is the whole state ("Oregon
 *  (statewide)", "north-dakota"), mapped to every county: a seller in any of
 *  them owes it, so prose names the state and not the county matched. */
const wholeState = (state: string, area: string) => {
  const name: string | undefined = (STATES as Record<string, string>)[state];
  const plain = area.toLowerCase().replace(/\(?statewide\)?/, "").replace(/-/g, " ").trim();
  return name && plain === name.toLowerCase() ? name : undefined;
};

export async function matchSellerAreas(
  date: string,
  version: string,
  sites: Site[],
  connection: Pick<typeof db, "execute"> = db,
): Promise<Map<string, TaxAreas>> {
  for (const p of sites) {
    if (![p.lat, p.lon, p.margin].every(Number.isFinite) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180 || p.margin < 0)
      throw new Error("Invalid placement: " + p.id);
  }
  const rows = await connection.execute<{ id: string; tax: string; status: "inside" | "outside" | "unknown"; place: string | null; area: string | null }>(sql`
      with geo_tax_link as (select state,area,tax,kind,region,excluded from tax_areas where version=${version}),
      geo_tax_point as (
        select id,state,margin,st_setsrid(st_point(lon,lat),4326) as geom
        from jsonb_to_recordset(${JSON.stringify(sites)}::jsonb)
        as s(id text,state text,margin float8,lon float8,lat float8)
      ), geo_tax_shape as (
        -- The name prose uses where the outline stores one (censusAttributes).
        select state,kind,region,coalesce(attributes->>'place',name) as name,geom,
          coalesce((attributes->>'uncertaintyMetres')::float8,0) as uncertainty
        from geo_areas where ${date}::date between starts_on and ends_on and region not like 'held:%'
      ), hits as (
        select p.id, l.tax, l.excluded, l.area, s.name, s.geom is null as missing, st_covers(s.geom,p.geom) as inside,
          case when s.geom && st_expand(p.geom, (p.margin+s.uncertainty+1)/(100000 * greatest(0.000001,cos(radians(st_y(p.geom))))))
            -- Covers tests straight lon/lat segments. Shorten them before the
            -- geography cast so long edges do not bow away from the tested line.
            then st_dwithin(st_segmentize(st_boundary(s.geom),0.005)::geography,p.geom::geography,p.margin+s.uncertainty)
            else false end as near
        from geo_tax_point p join geo_tax_link l using(state)
        left join geo_tax_shape s on (s.state,s.kind,s.region)=(l.state,l.kind,l.region)
      )
      select id,tax,case
        when bool_or(excluded and inside and not near) then 'outside'
        when bool_or(not excluded and inside and not near) then
          case when bool_or(excluded and (missing or near)) then 'unknown' else 'inside' end
        when bool_or(not excluded and (missing or near)) then 'unknown'
        else 'outside' end as status,
        min(name) filter (where not excluded and inside and not near) as place,
        min(area) filter (where not excluded and inside and not near) as area
      from hits group by id,tax`);
  const result = new Map(sites.map((p) => [p.id, Object.assign(new Map<string, "inside" | "outside" | "unknown">(), { places: new Map<string, string>() })]));
  for (const row of rows) {
    const site = result.get(row.id)!;
    site.set(row.tax, row.status);
    const place = (row.area && wholeState(row.tax.slice(0, 2), row.area)) ?? row.place;
    if (row.status === "inside" && place) site.places.set(row.tax, place);
  }
  return result;
}
