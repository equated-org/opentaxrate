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
 */

export * from "./schema/runtime.js";
export * from "./schema/ranges.js";
export * from "./schema/rates.js";
export * from "./schema/geography.js";
export * from "./schema/taxability.js";
export { rateBoundaries } from "./rate-boundaries.js";
