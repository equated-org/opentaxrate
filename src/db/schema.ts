/**
 * Equated's own copy of the states' sales tax rate and boundary data, which
 * turns a street address into the taxing areas around it and their rates on a
 * date. No org owns these rows; a state's rows are replaced whole each time a
 * newer release of its files is loaded.
 *
 *   street range or ZIP+4 → area (county, city, districts) → each one's dated rate
 *
 * An area is one combination of taxing jurisdictions; many address ranges
 * share it, which keeps the range tables narrow. County and city outlines
 * from the Census Bureau settle a ZIP the files split, by where the address
 * falls.
 *
 * This entry gathers the table families and owns rateArea, the one filter
 * that keeps reference outlines out of every rate read. Migrations discover
 * the families in schema/*.ts directly, not through this file.
 */

import { eq } from "drizzle-orm";
import { geoAreas } from "./schema/areas.js";

export * from "./schema/areas.js";
export * from "./schema/taxes.js";
export * from "./schema/ranges.js";
export * from "./schema/sources.js";
export * from "./schema/runtime.js";

/** The rate engines' outlines among geo_areas (purpose 'rate'), never a
 *  reference outline of the same kind. Every rate read, update or delete
 *  adds it; an insert is a rate outline by default. */
export const rateArea = eq(geoAreas.purpose, "rate");
