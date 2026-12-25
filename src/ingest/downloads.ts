/**
 * Finds and reads the public files address rates are built from:
 *   - each Streamlined state's newest rate and boundary file, as text lines,
 *     unzipped on the way in so a 400 MB boundary file is never held whole;
 *   - the Census Bureau's newest TIGER county, city and town outlines, and
 *     its ZIP areas.
 * A local folder of the same files can stand in for either site.
 */
import fs from "node:fs";
import path from "node:path";
import { archiveResponse, downloadedBytes, downloadedChunks, keepLocalCopy, savedBytes, savedDownload } from "./archive.js";
import { Unzip, UnzipInflate } from "fflate";
import type { Shape } from "./tiger.js";

const SITE = "https://www.streamlinedsalestax.org/ratesandboundry";
const TIGER = "https://www2.census.gov/geo/tiger";

export interface SstFile {
  state: string;
  kind: "rates" | "boundaries";
  /** File name without its extension, e.g. "OHB2026Q4SEP17". */
  name: string;
  location: string;
  /** Where the file is published, for keeping a local copy under it. */
  url?: string;
}

/** "OHB2026Q4SEP17.zip": state, R or B, year and quarter, publication day. */
const FILE_NAME = /^([A-Z]{2})([RB])(\d{4})Q(\d)([A-Z]{3})?(\d{1,2})?\.(csv|zip)$/i;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Editions a state published with a fault that would give wrong rates, and the
 *  one read instead. The site lists only the newest, so the older one comes
 *  from the archive's copy. A later edition replaces both without a change here;
 *  `maintain check` compares ZIP rows with street rows for the same fault.
 *  - OHB2026Q4DEC22: none of its 205,131 ZIP+4 rows names a transit district
 *    (58,020 did in September; its street rows still do), so an address read
 *    by ZIP+4 would lose the county's transit tax. */
const FAULTY_EDITIONS: Record<string, string> = { OHB2026Q4DEC22: "OHB2026Q4SEP17" };

/** The file to read for a listed one: itself, or its stand-in. */
export const usableEdition = (name: string) => {
  const [, edition, extension] = /^(.*?)(\.\w+)$/.exec(name) ?? [, name, ""];
  return (FAULTY_EDITIONS[edition!] ?? edition) + extension!;
};

/** Each state's newest rate and boundary file, from the site or `dir`. */
export async function latestSstFiles(dir?: string): Promise<SstFile[]> {
  const names = dir
    ? listDir(dir)
    : [
        ...(await listSite("Rates")),
        ...(await listSite("Boundary")),
      ];
  const newest = new Map<string, { file: SstFile; version: string }>();
  for (const listed of names) {
    const name = usableEdition(listed.name);
    const location = name === listed.name ? listed.location
      : dir ? path.join(path.dirname(listed.location), name) : new URL(name, listed.location).toString();
    const m = FILE_NAME.exec(name);
    if (!m) continue;
    const state = m[1].toUpperCase();
    const kind = m[2].toUpperCase() === "R" ? "rates" : "boundaries";
    // A file reissued within its quarter carries a later day.
    const month = m[5] ? MONTHS.indexOf(m[5].toUpperCase()) + 1 : 0;
    const version = `${m[3]}${m[4]}${String(month).padStart(2, "0")}${(m[6] ?? "").padStart(2, "0")}`;
    const key = `${state}:${kind}`;
    const current = newest.get(key);
    if (!current || version > current.version)
      newest.set(key, {
        version,
        file: { state, kind, name: name.replace(/\.\w+$/, ""), location, url: `${SITE}/${kind === "rates" ? "Rates" : "Boundary"}/${name}` },
      });
  }
  return [...newest.values()].map((v) => v.file);
}

/** The file's lines, unzipping a .zip as it streams. */
export async function* sstFileLines(file: SstFile): AsyncGenerator<string> {
  const bytes = await open(file.location, file.url);
  const zipped = /\.zip$/i.test(file.location);
  const decoder = new TextDecoder();
  let rest = "";
  const chunks: Uint8Array[] = [];
  const unzip = new Unzip((entry) => {
    if (!/\.csv$/i.test(entry.name)) return;
    entry.ondata = (error, chunk) => {
      if (error) throw error;
      chunks.push(chunk);
    };
    entry.start();
  });
  unzip.register(UnzipInflate);

  function* drain() {
    while (chunks.length) {
      rest += decoder.decode(chunks.shift(), { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop()!;
      yield* lines;
    }
  }
  for await (const chunk of bytes) {
    if (zipped) unzip.push(chunk);
    else chunks.push(chunk);
    yield* drain();
  }
  if (zipped) unzip.push(new Uint8Array(0), true);
  yield* drain();
  rest += decoder.decode();
  if (rest) yield rest;
}

/** The newest TIGER county file and each state's city and town files, as
 *  zip bytes, from `dir` when it holds them. A vintage is used once its
 *  county file is out. */
export async function latestTigerFiles(
  stateFips: string[],
  dir?: string,
): Promise<
  Array<{ kind: Shape["kind"]; name: string; bytes: () => Promise<Uint8Array> }>
> {
  const local = dir ? listDir(dir) : [];
  const year = await tigerYear(local);
  const files = [
    { kind: "county" as const, name: `tl_${year}_us_county` },
    ...stateFips.flatMap((f) => [
      { kind: "place" as const, name: `tl_${year}_${f}_place` },
      { kind: "cousub" as const, name: `tl_${year}_${f}_cousub` },
    ]),
  ];
  return files.map((f) => ({
    ...f,
    bytes: async () => {
      const folder = f.kind.toUpperCase();
      const url = `${TIGER}/TIGER${year}/${folder}/${f.name}.zip`;
      const found = local.find((l) => l.name === `${f.name}.zip`);
      if (found) {
        await keepLocalCopy(url, found.location);
        return new Uint8Array(fs.readFileSync(found.location));
      }
      const saved = savedBytes(url);
      if (saved) return saved;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`TIGER ${f.name} answered ${response.status}`);
      return downloadedBytes(url, response);
    },
  }));
}

/** Each county's TIGER address features for a state (street names with the
 *  ZIP on each side), from the newest TIGER year, read from `dir` first. */
export async function latestTigerAddressFiles(
  stateFips: string,
  dir?: string,
): Promise<{ year: string; files: Array<{ name: string; bytes: () => Promise<Uint8Array> }> }> {
  const local = dir ? listDir(dir) : [];
  const year = await tigerYear(local);
  const folder = `${TIGER}/TIGER${year}/ADDRFEAT/`;
  const index = await fetch(folder);
  if (!index.ok) throw new Error(`TIGER ADDRFEAT listing answered ${index.status}`);
  const listing = await index.text();
  await archiveResponse({ url: folder }, listing, `TIGER${year}-ADDRFEAT-index.html`);
  const names = [...new Set(listing.match(new RegExp(`tl_${year}_${stateFips}\\d{3}_addrfeat\\.zip`, "g")) ?? [])];
  return {
    year,
    files: names.map((name) => ({
      name,
      bytes: async () => {
        const found = local.find((l) => l.name === name);
        if (found) {
          await keepLocalCopy(folder + name, found.location);
          return new Uint8Array(fs.readFileSync(found.location));
        }
        // The Census site answers some files with a short "Request Rejected"
        // page and a 200 (in 2026, one county each in VA, AL, LA, AK and MS,
        // every time): only a zip counts, and after a retry the county's file
        // from the year before stands in, its streets near enough the same.
        const zipFrom = async (url: string) => {
          const saved = savedBytes(url);
          if (saved) return saved;
          const response = await fetch(url);
          if (!response.ok) return null;
          const bytes = await downloadedBytes(url, response);
          return bytes[0] === 0x50 && bytes[1] === 0x4b ? bytes : null;
        };
        const before = `${TIGER}/TIGER${Number(year) - 1}/ADDRFEAT/${name.replace(`tl_${year}_`, `tl_${Number(year) - 1}_`)}`;
        const bytes = (await zipFrom(folder + name))
          ?? (await new Promise((resolve) => setTimeout(resolve, 3_000)), await zipFrom(folder + name))
          ?? (await zipFrom(before));
        if (!bytes) throw new Error(`TIGER ${name} answered with something other than a zip, as did its ${Number(year) - 1} file`);
        return bytes;
      },
    })),
  };
}

/** The Census Bureau's ZIP areas (ZIP Code Tabulation Areas), as zip bytes,
 *  from `dir` when it holds them. They are drawn once a decade; the
 *  cartographic file is used because the full TIGER one (530 MB) is too
 *  large to read whole, and its simplification is well inside the margin
 *  they are read with (rates/map.ts). */
export const ZIP_AREA_FILE = "cb_2020_us_zcta520_500k";

export async function zipAreaFile(dir?: string): Promise<Uint8Array> {
  const url = `${TIGER}/GENZ2020/shp/${ZIP_AREA_FILE}.zip`;
  const found = (dir ? listDir(dir) : []).find((l) => l.name === `${ZIP_AREA_FILE}.zip`);
  if (found) {
    await keepLocalCopy(url, found.location);
    return new Uint8Array(fs.readFileSync(found.location));
  }
  const saved = savedBytes(url);
  if (saved) return saved;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${ZIP_AREA_FILE} answered ${response.status}`);
  const bytes = await downloadedBytes(url, response);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(`${ZIP_AREA_FILE} answered with something other than a zip`);
  return bytes;
}

async function tigerYear(local: Array<{ name: string }>) {
  const years = local
    .map((l) => /^tl_(\d{4})_us_county\.zip$/.exec(l.name)?.[1])
    .filter(Boolean) as string[];
  if (years.length) return years.sort().at(-1)!;
  for (let year = new Date().getFullYear(); year > 2020; year--) {
    const head = await fetch(`${TIGER}/TIGER${year}/COUNTY/tl_${year}_us_county.zip`, { method: "HEAD" });
    if (head.ok) return String(year);
  }
  throw new Error("No TIGER county file found");
}

async function open(location: string, url?: string): Promise<AsyncIterable<Uint8Array>> {
  if (!/^https?:/.test(location)) {
    if (url) await keepLocalCopy(url, location);
    return fs.createReadStream(location);
  }
  const saved = savedDownload(location);
  if (saved) return fs.createReadStream(saved);
  const response = await fetch(location);
  if (!response.ok || !response.body)
    throw new Error(`${location} answered ${response.status}`);
  return downloadedChunks(location, response);
}

async function listSite(folder: "Rates" | "Boundary") {
  const response = await fetch(`${SITE}/${folder}/`);
  if (!response.ok)
    throw new Error(`The Streamlined ${folder} folder answered ${response.status}`);
  const html = await response.text();
  // Which editions the site listed that day.
  await archiveResponse({ url: `${SITE}/${folder}/` }, html, `sst-${folder}-index.html`);
  return [...html.matchAll(/HREF="([^"]+\.(?:csv|zip))"/gi)].map((m) => ({
    name: decodeURIComponent(m[1].split("/").pop()!),
    location: new URL(m[1], SITE).toString(),
  }));
}

function listDir(dir: string) {
  const found: Array<{ name: string; location: string }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const location = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listDir(location));
    else found.push({ name: entry.name, location });
  }
  return found;
}
