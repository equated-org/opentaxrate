import { eq } from "drizzle-orm";
import { geoAreas } from "./schema/areas.js";

/** The rate engines' outlines among geo_areas (purpose 'rate'), never a
 *  reference outline of the same kind. Every rate read, update or delete
 *  adds it; an insert is a rate outline by default. */
export const rateArea = eq(geoAreas.purpose, "rate");
