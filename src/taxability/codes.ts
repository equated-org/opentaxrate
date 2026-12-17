/**
 * What was sold, as a closed list of codes in a hierarchy: a code with
 * dots below another ("food.prepared.hot" under "food.prepared") is a
 * narrower kind of it. A rule says how one jurisdiction's tax treats a
 * code on a date (rules/); the code itself says only what the thing is,
 * the same everywhere. Who bought it (a reseller, an exempt organization)
 * and where the sale is sourced are the caller's.
 *
 * Send the narrowest code that's true: it carries the fact a state's rule
 * turns on (hot or cold, legal or IT), so fewer answers come back
 * conditional. A parent code still answers: by its own rule where a place
 * treats every kind alike, else as conditional on its subcodes.
 *
 * Where the subcodes list exceptions rather than split the whole (a few
 * professional services a state taxes), "<code>.other" is the rest: none
 * of the listed kinds. It answers by the broad code's own rule, so a
 * caller who knows the sale is none of them gets a settled rate.
 */
import { isPublicCode, MATRIX_CODES } from "./matrix-products.js";

export const TAX_CODES = {
  ...MATRIX_CODES,
  "food.snack": "Commercially packaged snack items such as chips, pretzels and popcorn. Excludes prepared food, candy and frozen desserts.",
  "food.ice_cream": "Packaged ice cream, frozen yogurt and similar frozen novelties sold at retail, not scoops served by a restaurant.",
  "food.tea": "Unheated tea sold by a retail store, sweetened or unsweetened. Excludes drinks prepared and served by the seller.",
  "food.juice": "Packaged drinks with more than 50% fruit juice, carbonated or still.",
  "food.refrigerated_confection": "Confectionery requiring refrigeration, packaged for retail and not prepared at the store.",
  "fee.card": "A retailer's separately stated credit card processing charge to a customer on a taxable retail purchase.",
  "travel.lodging": "Short-term overnight accommodation at a hotel or motel.",
  "travel.vehicle": "A short-term rental of a passenger car without a driver.",
  "travel.parking": "A charge to park a passenger vehicle in a commercial lot or garage.",
  "goods.general": "Tangible goods sold at retail that no narrower code here describes: furniture, tools, electronics, household goods. Not food, clothing or alcohol (each has its own codes), not a rental (rental), and not medicine or other goods a jurisdiction treats on their own.",

  clothing: "Clothing and footwear for people to wear, and the accessories and gear worn with them (the subcodes): shirts, trousers, dresses, coats, underwear, hats, gloves, shoes, uniforms, costumes, formal wear. Not diapers, fabric or sewing supplies, or a costume mask sold alone.",
  "clothing.accessories": "Things worn or carried with clothing for adornment or convenience: jewelry, watches, handbags and purses, wallets, briefcases, non-prescription sunglasses, umbrellas, hair ornaments. Belts and scarves are clothing, not accessories.",
  "clothing.equipment": "Gear worn for protection or for a sport, not suited to everyday wear: helmets and hard hats, safety glasses, protective gloves, pads and guards, ski boots, skates, cleats, wetsuits, sport gloves. Not steel-toed work shoes, rainwear or athletic uniforms, which are everyday clothing.",
  "clothing.other": "Everyday clothing and footwear: a kind of clothing that is none of the kinds listed under clothing, neither an accessory nor protective or sport gear.",

  alcohol: "Alcoholic beverages: beer, wine, spirits, hard cider and drinks mixed with them, sold in a container or served. Not alcohol-free beer or wine.",
  "alcohol.off_premises": "Alcoholic beverages sold in their containers to take away or have delivered: from a liquor, grocery or convenience store, a winery's or brewery's shop, or online.",
  "alcohol.on_premises": "Alcoholic beverages served for drinking at the seller's premises: a beer, glass of wine or mixed drink at a bar, restaurant or club.",

  "food.grocery": "Food and food ingredients sold unprepared, for eating at home: produce, meat, dairy, bread, packaged staples. Not candy, soft drinks, alcoholic beverages (alcohol), dietary supplements or tobacco. Excludes packaged snacks, frozen desserts, tea, juice drinks, bottled water, vending sales, refrigerated confectionery and food the seller prepared.",
  "food.uncooked": "Food the seller assembled or combined for the buyer to cook before eating: a take-and-bake pizza, kebabs, stuffed or marinated raw meat, a meal kit. Not groceries sold as they came, and not food sold ready to eat.",
  "food.candy": "Candy and confectionery: sweets, chocolate, gum, candy bars; not refrigerated confectionery, sweetened dried fruit, baked goods or anything with flour.",
  "food.soft_drink": "Non-alcoholic beverages with natural or artificial sweeteners: soda and energy drinks. Excludes unheated retail tea, milk, juice of more than half fruit or vegetable, or plain water.",

  "food.prepared": "Food the seller sells ready to eat: sold heated, mixed or combined by the seller (sandwiches, salads, meals), or sold with eating utensils the seller provides; delivered meals included. Not catering at the customer's event.",
  "food.prepared.hot": "Prepared food sold heated, above the room's temperature, to go or to stay: a hot meal, a rotisserie chicken from the warmer, a hot sandwich, coffee.",
  "food.prepared.dine_in": "Prepared food, hot or cold, served to be eaten at the seller's tables, counters or premises, or on its plates and tableware. An alcoholic drink served there is alcohol.on_premises.",
  "food.prepared.sandwich": "A cold sandwich, wrap, sub or similar, sold to go.",
  "food.prepared.cold": "Other cold food the seller prepared, sold to go by a grocery, deli or other food store: salads, cut fruit, a cooked chicken sold cold, food sold by weight from the deli counter.",
  "food.prepared.cold_restaurant": "Cold food the seller prepared, sold to go by a restaurant, café or other food-service business: a salad, a cold meal, a cold drink from the counter.",
  "food.prepared.bakery": "Bakery items the seller baked, sold without eating utensils: bread, pastries, muffins, cookies, cakes and pies, even if warmed.",
  "food.prepared.platter": "Prepared food arranged on a platter or tray to go: party trays of sandwiches, cheese, cold cuts, fruit or vegetables.",

  "food.catering": "Food and drink the seller prepares and serves at the customer's event, with the service on the same bill: staff, setup, rentals and service charges.",

  "software.saas": "Prewritten software the customer uses remotely, by subscription or access, without receiving a copy.",
  "software.prewritten": "Prewritten (off-the-shelf) software the customer receives a copy of, downloaded or on media, with its license.",
  "software.custom": "Software written for one customer to its specifications, or prewritten software customized for it; the development work, not a prewritten copy.",
  "software.custom.development": "Software written from scratch for one customer to its specifications.",
  "software.custom.modification": "Changes made to prewritten software for one customer, charged separately from the prewritten copy.",

  rental: "Renting or leasing tangible goods to the customer for a charge, short term or long: equipment and tools, a tent, a generator, party glassware, linens and furniture. Not a motor vehicle, which most places tax apart; not lodging, storage space or other real property; and not goods sold on installment.",

  "service.goods": "Work done for a charge on tangible goods the customer owns and keeps: repairing, cleaning or customizing them (the subcodes). The charge for the work; parts or materials separately stated are goods.general. Not work on a building or land (construction.real_property).",
  "service.goods.repair": "Repairing, maintaining, servicing or altering the customer's goods: an appliance or computer repair, auto repair labor, a watch or shoe repair, tailoring and clothing alterations.",
  "service.goods.cleaning": "Cleaning the customer's goods: laundry, dry cleaning, rug and upholstery cleaning, a car wash.",
  "service.goods.other": "Other work on the customer's goods: engraving, embroidery, monogramming, printing or painting on them, framing them; none of the kinds listed under service.goods.",

  "service.professional": "Professional advice or work sold to the customer: legal, accounting, consulting, engineering and similar, where the product is the professional's work rather than goods or software.",
  "service.professional.legal": "Legal services: advice, representation, drafting by a lawyer or notary.",
  "service.professional.accounting": "Accounting, auditing, bookkeeping and tax return preparation.",
  "service.professional.accounting.tax_return": "Preparing and filing a person's own income tax return, alone.",
  "service.professional.accounting.other": "Accounting, auditing or bookkeeping other than preparing a person's own income tax return alone.",
  "service.professional.consulting": "Management and business consulting: strategy, operations, finance or human-resources advice, not IT and not advertising.",
  "service.professional.it": "Information technology services: IT consulting, systems integration, network and help-desk support, IT training; not writing software.",
  "service.professional.engineering": "Engineering and architectural design services.",
  "service.professional.design": "Interior design and decorating services.",
  "service.professional.advertising": "Advertising agency services: advice on, design of and placement of advertising.",
  "service.professional.lobbying": "Lobbying a government on the customer's behalf.",
  "service.professional.other": "A professional service that is none of the kinds listed under service.professional: not legal, accounting, consulting, IT, engineering, design, advertising or lobbying.",

  "construction.real_property": "Building, repairing, painting or improving the customer's building or land, labour and materials billed together, sold to the owner (not to another contractor).",
  "construction.real_property.improvement": "New construction, or a capital improvement or remodel that becomes part of the building or land and adds to its value or life: an addition, a new roof, a kitchen remodel.",
  "construction.real_property.improvement.flooring": "Supplying and installing floor covering in a building: wall-to-wall carpet, vinyl, tile, hardwood or laminate.",
  "construction.real_property.improvement.other": "New construction or a capital improvement other than installing floor covering.",
  "construction.real_property.repair": "Repair, maintenance or repainting of an existing building or its fixtures: fixing a leak, replacing a broken step, repainting.",

  delivery: "A separately stated charge for delivering goods to the buyer.",
  "delivery.taxable_goods": "A separately stated charge for delivering goods that are taxable at that sale.",
  "delivery.taxable_goods.mail": "Postage for taxable goods sent by the postal service, separately stated at its cost.",
  "delivery.taxable_goods.carrier": "Shipping of taxable goods by a common or contract carrier (not the seller's own vehicle), separately stated, the buyer owning the goods once shipped (F.O.B. origin).",
  "delivery.taxable_goods.other": "Delivery of taxable goods other than postage at cost or F.O.B.-origin carrier shipping: the seller's own vehicle, a courier, or shipping marked up or F.O.B. destination.",
  "delivery.exempt_goods": "A separately stated charge for delivering goods that are exempt at that sale, such as groceries.",

  nontaxable: "Only a confirmed non-sale, never a way to claim an exemption or classify a fee. This bypasses all tax rules and returns zero.",
} as const;

export type TaxCode = keyof typeof TAX_CODES;

export const isTaxCode = (code: string): code is TaxCode => Object.hasOwn(TAX_CODES, code);

export { isPublicCode };
/** The codes the public listings show (isPublicCode): every named code. */
export const PUBLIC_CODES = (Object.keys(TAX_CODES) as TaxCode[]).filter(isPublicCode);

/** A code's definition as published: without the "(Streamlined definition
 * NNNNN)" the rules' wording carries; the reference is a field of its own. */
export const publicDescription = (code: TaxCode) => TAX_CODES[code].replace(/ \(Streamlined definition \d+\)\.$/, ".");

/** The code a code narrows ("food.prepared" for "food.prepared.hot"), or null. */
export function parentOf(code: TaxCode): TaxCode | null {
  const parent = code.slice(0, code.lastIndexOf("."));
  return code.includes(".") && isTaxCode(parent) ? parent : null;
}

/** The codes directly under a code. */
export const subcodesOf = (code: TaxCode): TaxCode[] => SUBCODES.get(code) ?? [];

// Built once: compiling the rules asks this for every chain and code.
const SUBCODES = new Map<TaxCode, TaxCode[]>();
for (const c of Object.keys(TAX_CODES) as TaxCode[]) {
  const parent = parentOf(c);
  if (parent) SUBCODES.set(parent, [...(SUBCODES.get(parent) ?? []), c]);
}
