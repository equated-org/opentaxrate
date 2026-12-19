/** Complete reference layers, independent of the rate-driven shape filter. */
import { z } from "zod";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { STATE_FIPS } from "../coverage.js";
import { downloadedBytes, sourcesRoot } from "./archive.js";
import { readDbf, readPolygons } from "./tiger.js";

const states = new Map(Object.entries(STATE_FIPS).map(([s, id]) => [id, s]));
export function censusFiles(year: string) {
  if (!/^20\d\d$/.test(year)) throw Error("Expected a four-digit TIGER year");
  return ["state", "county", "place", "cousub"].flatMap((kind) =>
    (kind === "state" || kind === "county" ? ["us"] : [...states.keys()]).map((id) => {
      const name = `tl_${year}_${id}_${kind}`;
      return { name, kind, id, path: `www2.census.gov/geo/tiger/TIGER${year}/${kind.toUpperCase()}/${name}.zip` };
    }),
  );
}

async function acquire(path: string, offline: boolean) {
  const file = join(sourcesRoot(), path);
  if (existsSync(file)) return readFileSync(file);
  if (offline) throw Error("Missing archived " + path);
  const url = "https://" + path;
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error(url + " returned " + response.status);
  return downloadedBytes(url, response);
}

/** A Census outline's stored attributes. `place` is the name prose uses
 *  (a separate tax's "{place}"): the file's NAME ("Boston", not the legal
 *  "Boston city"), but a county keeps its full name ("Hood County"). */
export function censusAttributes(kind: string, r: Record<string, string>) {
  return { class: r.CLASSFP, status: r.FUNCSTAT, lsad: r.LSAD, place: (kind === "county" ? r.NAMELSAD : r.NAME) || r.NAMELSAD };
}

export async function ingestBoundaries(year: string, offline: boolean) {
  const day = year + "-01-01";
  let total = 0;
  for (const { name, kind, path, id } of censusFiles(year)) {
    const bytes = await acquire(path, offline);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const source = "https://" + path;
    const zip = unzipSync(bytes, { filter: (f) => /\.(shp|dbf|prj)$/.test(f.name) });
    if (!new TextDecoder().decode(zip[name + ".prj"]).includes("North_American_1983")) throw Error("Check projection: " + name);
    const records = readDbf(zip[name + ".dbf"]);
    const rows = records.map((r, i) => ({ r, i })).filter(({ r }) => states.has(r.STATEFP));
    if (!rows.length || (id === "us" && new Set(rows.map((x) => x.r.STATEFP)).size !== states.size)) throw Error("Incomplete " + name);
    const [held] = await db.execute<{ n: number }>(sql`select count(*)::int n from geo_areas
      where purpose='reference' and source=${source} and sha256=${digest} and starts_on=${day} and attributes ? 'place'`);
    if (held.n === rows.length) {
      total += held.n;
      continue;
    }
    const polygons = readPolygons(zip[name + ".shp"]);
    if (records.length !== polygons.length) throw Error("Shape count mismatch " + name);
    await db.transaction(async (tx) => {
      // A file is a complete edition of one layer within its footprint.
      const prefix = "census:" + kind + ":%";
      const scope = sql`purpose='reference' and region like ${prefix} and ${id === "us" ? sql`true` : sql`state=${states.get(id)}`}`;
      const future = await tx.execute(sql`select 1 from geo_areas where ${scope} and starts_on>${day} limit 1`);
      if (future.length) throw Error("Load editions in chronological order: " + name);
      await tx.execute(sql`delete from geo_areas where ${scope} and starts_on=${day}`);
      await tx.execute(sql`update geo_areas set ends_on=${day}::date-1
        where ${scope} and starts_on<${day} and ends_on>=${day}`);
      for (let at = 0; at < rows.length; at += 25) {
        const values = rows.slice(at, at + 25).map(({ r, i }) => {
          const rings = polygons[i];
          if (!rings?.length || !r.GEOID?.startsWith(r.STATEFP) || (id !== "us" && r.STATEFP !== id))
            throw Error("Invalid feature " + name + " " + i);
          const lines = JSON.stringify({ type: "MultiLineString", coordinates: rings });
          const attrs = JSON.stringify(censusAttributes(kind, r));
          return sql`('reference',${"census:" + kind + ":" + r.GEOID},${states.get(r.STATEFP)},${kind},${r.NAMELSAD || r.NAME},
            ${day},${source},${digest},${attrs}::jsonb,st_multi(st_buildarea(st_setsrid(st_geomfromgeojson(${lines}),4326))))`;
        });
        await tx.execute(sql`insert into geo_areas(purpose,region,state,kind,name,starts_on,source,sha256,attributes,geom)
          values ${sql.join(values, sql`,`)}`);
      }
      const invalid = await tx.execute(sql`select region from geo_areas where purpose='reference' and source=${source} and not st_isvalid(geom) limit 1`);
      if (invalid.length) throw Error("Invalid boundary " + invalid[0].region);
    });
    total += rows.length;
    console.log(name, rows.length);
  }
  console.log("Reference boundaries", total);
}

/** Dated publisher outlines supplied as WGS84 GeoJSON in the policy package. */
const ring = z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4);
const polygon = z.array(ring).min(1);
export const boundaryFile = z.object({
  type: z.literal("FeatureCollection"),
  crs: z.never().optional(),
  features: z
    .array(
      z.object({
        type: z.literal("Feature"),
        properties: z.object({
          uncertaintyMetres: z.number().finite().nonnegative().optional(),
          id: z.string().regex(/^custom:[A-Za-z0-9:_-]+$/),
          state: z.string().refine((s) => Object.hasOwn(STATE_FIPS, s)),
          name: z.string().min(1),
          startsOn: z.iso.date(),
          endsOn: z.iso.date(),
          source: z.url({ protocol: /^https?$/ }),
        }),
        geometry: z.discriminatedUnion("type", [
          z.object({ type: z.literal("Polygon"), coordinates: polygon }),
          z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1) }),
        ]),
      }),
    )
    .min(1),
});

export async function ingestDistricts(file: string) {
  const bytes = readFileSync(file);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const { features } = boundaryFile.parse(JSON.parse(bytes.toString()));
  const editions = new Set(features.map(({ properties: p }) => p.id + "|" + p.startsOn));
  if (editions.size !== features.length) throw Error("Duplicate district edition in " + file);
  await db.transaction(async (tx) => {
    for (const { properties: p, geometry } of features) {
      const attrs = p.uncertaintyMetres === undefined ? {} : { uncertaintyMetres: p.uncertaintyMetres };
      const rows = await tx.execute(sql`
        insert into geo_areas(purpose,region,state,kind,name,starts_on,ends_on,source,sha256,attributes,geom)
        select 'reference',${p.id},${p.state},'district',${p.name},${p.startsOn}::date,${p.endsOn}::date,${p.source},${sha},${JSON.stringify(attrs)}::jsonb,g
        from (select st_multi(st_setsrid(st_geomfromgeojson(${JSON.stringify(geometry)}),4326)) g) f
        where st_isvalid(g)
        on conflict (region,starts_on) where purpose='reference' do update set sha256=excluded.sha256
        where geo_areas.sha256=excluded.sha256 returning region`);
      if (!rows.length) throw Error("Invalid or conflicting district edition " + p.id);
    }
  });
}
