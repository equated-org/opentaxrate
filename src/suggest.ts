function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

/**
 * Address suggestions as the visitor types, relayed to a geocoder over a
 * private network, so the geocoder itself never has to be public. The answer
 * is the geocoder's own GeoJSON FeatureCollection, unchanged.
 *
 *   GET /v1/suggest?q=&limit=&lang=&bbox=&layer=&layer=&country=
 *
 * Without country (or country=us) it goes to a Photon (OPENTAXRATE_PHOTON_URL,
 * e.g. http://geocoder.example.test:2322), whose index is the US. With
 * country=ca (case-insensitive) it goes to the Pelias the geocoding providers
 * already use (PELIAS_URL), at /v1/autocomplete with boundary.country=CA,
 * size=limit, lang (left off for "default"), bbox as boundary.rect.*, and
 * layers=address. Of Photon's layer names only house (Pelias's address) and
 * street carry over; any others are dropped, and none left means address.
 * Pelias's body is relayed as it is except geocoding.attribution, which is
 * dropped: it is a link to the Pelias itself, so it would name the private
 * host to the public.
 *
 * Off unless one of the two URLs is set. A request for the one that isn't
 * set is a 404, as the whole route is when both are unset.
 */
import type { Context, Handler } from "hono";
import { z } from "zod";

const LAYERS = ["house", "street", "locality", "district", "city", "county", "state"] as const;
const PELIAS_LAYERS: Partial<Record<(typeof LAYERS)[number], string>> = { house: "address", street: "street" };
const TIMEOUT_MS = 5_000;

const query = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(10).default(5),
  lang: z.enum(["en", "de", "fr", "default"]).default("en"),
  bbox: z.string().regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/).optional(),
  country: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v), z.enum(["ca", "us"]).optional()),
});

const baseUrl = (url: string | undefined) => trimTrailingSlashes(url?.trim() ?? "") || undefined;

async function relay(c: Context, url: string, clean: (body: any) => unknown = (body) => body) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return c.json({ error: "The suggestion service failed.", code: "UPSTREAM_UNAVAILABLE" }, 502);
    c.header("Cache-Control", "public, max-age=300");
    return c.json(clean(await response.json()) as any);
  } catch {
    return c.json({ error: "The suggestion service didn't answer.", code: "UPSTREAM_TIMEOUT" }, 504);
  }
}

export function suggestFromEnv(env: NodeJS.ProcessEnv = process.env): Handler | undefined {
  const photon = baseUrl(env.OPENTAXRATE_PHOTON_URL);
  const pelias = baseUrl(env.PELIAS_URL);
  if (!photon && !pelias) return undefined;
  return async (c) => {
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "Give q, the text typed so far (and country ca or us, if any).", code: "BAD_REQUEST" }, 400);
    const { q, limit, lang, bbox, country } = parsed.data;
    const layers = (c.req.queries("layer") ?? []).filter((l): l is (typeof LAYERS)[number] => (LAYERS as readonly string[]).includes(l));

    if (country === "ca") {
      if (!pelias) return c.notFound();
      const peliasLayers = [...new Set(layers.flatMap((l) => PELIAS_LAYERS[l] ?? []))];
      const params = new URLSearchParams({ text: q, size: String(limit), "boundary.country": "CA",
        layers: peliasLayers.length ? peliasLayers.join(",") : "address" });
      if (lang !== "default") params.set("lang", lang);
      if (bbox) {
        const [minLon, minLat, maxLon, maxLat] = bbox.split(",");
        params.set("boundary.rect.min_lon", minLon);
        params.set("boundary.rect.min_lat", minLat);
        params.set("boundary.rect.max_lon", maxLon);
        params.set("boundary.rect.max_lat", maxLat);
      }
      return relay(c, `${pelias}/v1/autocomplete?${params}`, (body) => {
        if (body?.geocoding && typeof body.geocoding === "object") delete body.geocoding.attribution;
        return body;
      });
    }

    if (!photon) return c.notFound();
    const params = new URLSearchParams({ q, limit: String(limit), lang });
    if (bbox) params.set("bbox", bbox);
    for (const l of layers) params.append("layer", l);
    return relay(c, `${photon}/api?${params}`);
  };
}
