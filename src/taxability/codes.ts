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
import { isPublicCode, MATRIX_CODES, RAW_ALIASES } from "./matrix-products.js";

export const TAX_CODES = {
  ...MATRIX_CODES,
  "food.snack": "Commercially packaged snack items such as chips, pretzels and popcorn. Excludes prepared food, candy and frozen desserts.",
  "food.ice_cream": "Packaged ice cream, frozen yogurt and similar frozen novelties sold at retail, not scoops served by a restaurant.",
  "food.tea": "Unheated tea sold by a retail store, sweetened or unsweetened. Excludes drinks prepared and served by the seller.",
  "food.juice": "Packaged drinks with more than 50% fruit juice, carbonated or still.",
  "food.refrigerated_confection": "Confectionery requiring refrigeration, packaged for retail and not prepared at the store.",
  "fee.card": "A retailer's separately stated credit card processing charge to a customer on a taxable retail purchase.",
  "travel.lodging": "Short-term overnight accommodation at a hotel or motel.",
  "travel.vehicle": "A short-term rental of a passenger car without a driver (the subcodes): from a rental company, a replacement car while the customer's own is repaired, or through a car-sharing platform.",
  "travel.vehicle.replacement": "A rental car provided while the customer's own vehicle is repaired, paid for by the repairer, dealer, insurer or a warranty.",
  "travel.vehicle.car_sharing": "A privately owned car rented through a peer-to-peer car-sharing platform.",
  "travel.vehicle.other": "A short-term passenger car rental paid for by the renter, from a rental company or other lessor: none of the kinds listed under travel.vehicle, neither a replacement car paid for by a repairer, insurer or warranty nor peer-to-peer car sharing.",
  "travel.parking": "A charge to park a passenger vehicle in a lot or garage (the subcodes): commercial parking, or residents' parking under their lease.",
  "travel.parking.residential": "Parking in a building's lot or garage for its residents, provided under or with their lease.",
  "travel.parking.other": "Parking in a commercial lot or garage, by the hour, day, week or month: none of the kinds listed under travel.parking, not residents' parking provided under or with their lease.",
  "fee.handling": "A separately stated handling or packing charge on a sale of goods, without transportation. A charge that includes transportation is delivery.",
  "hygiene.oral": "Oral hygiene products for personal use, without a prescription: toothpaste, tooth powder, toothbrushes, dental floss and picks, mouthwash (Streamlined definition 51300).",
  "hygiene.menstrual.pad_tampon_cup": "Menstrual pads and liners, tampons and menstrual cups. Not menstrual discs, sponges or other collection devices, which are the rest of hygiene.menstrual.",
  "hygiene.menstrual.other": "Menstrual collection products other than pads, liners, tampons and cups, including menstrual discs and sponges.",
  "goods.general": "Tangible goods sold at retail that no narrower code here describes: furniture, tools, electronics, household goods. Not food, clothing or alcohol (each has its own codes), not a rental (rental), and not medicine or other goods a jurisdiction treats on their own.",
  "goods.bicycle": "A new bicycle sold at retail. Not a used bicycle, not parts, accessories or a helmet sold with or for one, and not renting one (rental.recreational) or repairing one (service.goods.repair.other).",

  clothing: "Clothing and footwear for people to wear, and the accessories and gear worn with them (the subcodes): shirts, trousers, dresses, coats, underwear, hats, gloves, shoes, uniforms, costumes, formal wear. Not diapers, fabric or sewing supplies, or a costume mask sold alone.",
  "clothing.accessories": "Things worn or carried with clothing for adornment or convenience: jewelry, watches, handbags and purses, wallets, briefcases, non-prescription sunglasses, umbrellas, hair ornaments. Belts and scarves are clothing, not accessories.",
  "clothing.equipment": "Gear worn for protection or for a sport, not suited to everyday wear: helmets, pads and guards, ski boots, skates, cleats, wetsuits, sport gloves. Not safety clothing and gear made for work (clothing.work_safety), and not rainwear or athletic uniforms, which are everyday clothing.",
  "clothing.equipment.bicycle_helmet": "A helmet made for cycling.",
  "clothing.equipment.sport_wear": "Sport gear worn like clothing, in any size: cleated, ski, golf and bowling shoes, ski boots, waders, wetsuits and dry suits, sport gloves.",
  "clothing.equipment.other": "Other protective or sport gear: a helmet not made for cycling, pads and guards, a life jacket, skates; none of the kinds listed under clothing.equipment.",
  "clothing.baby": "Clothing and footwear in baby and toddler sizes: up to 5T, and shoes up to toddler size 13. A costume of any size is clothing.costume.",
  "clothing.children": "Clothing and footwear in children's sizes above toddler: girls' to 16, boys' to 20, or XS to L where the maker uses no such sizes. A costume is clothing.costume, and sport footwear clothing.equipment.sport_wear, whatever the size.",
  "clothing.costume": "A costume, for any age or size. Not a costume mask sold alone.",
  "clothing.formal_wear": "Formal day or evening wear sold to the wearer: a tuxedo, an evening gown, a bridal gown. Renting it is rental.",
  "clothing.fur": "Clothing made of fur: required to be labelled as a fur product, the fur worth more than three times its next most valuable component. Not imitation fur.",
  "clothing.work_safety": "Clothing and gear made to protect the wearer at work: steel-toed boots, hard hats, safety glasses, high-visibility vests, protective work gloves.",
  "clothing.work_safety.apparel": "Work apparel and footwear: safety shoes, work clothes, uniforms and high-visibility vests. Excludes separate protective equipment.",
  "clothing.work_safety.protective": "Protective work equipment and devices: hard hats, safety glasses, respirators, welding masks and specialized protective gloves.",
  "clothing.maternity": "Everyday maternity clothing designed to accommodate body changes during pregnancy and the postpartum period. Ordinary loose-fitting clothing is clothing.other.",
  "clothing.other": "Everyday clothing and footwear in adult sizes: a kind of clothing that is none of the kinds listed under clothing; not an accessory, protective, sport or work-safety gear, a baby's or child's size, a costume, formal wear or fur.",

  alcohol: "Alcoholic beverages: beer, wine, spirits, hard cider and drinks mixed with them, sold in a container or served. Not alcohol-free beer or wine.",
  "alcohol.off_premises": "Alcoholic beverages sold in their containers to take away or have delivered: from a liquor, grocery or convenience store, a winery's or brewery's shop, or online.",
  "alcohol.on_premises": "Alcoholic beverages served for drinking at the seller's premises: a beer, glass of wine or mixed drink at a bar, restaurant or club.",

  "food.grocery": "Food and food ingredients sold unprepared, for eating at home: produce, meat, dairy, bread, packaged staples. Not candy, soft drinks, alcoholic beverages (alcohol), dietary supplements or tobacco. Excludes packaged snacks, frozen desserts, tea, juice drinks, bottled water, vending sales, refrigerated confectionery and food the seller prepared.",
  "food.uncooked": "Food the seller assembled or combined for the buyer to cook before eating: a take-and-bake pizza, kebabs, stuffed or marinated raw meat, a meal kit. Not groceries sold as they came, and not food sold ready to eat.",
  "food.uncooked.raw_animal": "Uncooked food the seller assembled that contains raw eggs, fish, meat or poultry the buyer must cook: seasoned, marinated or stuffed raw meat or fish, raw kebabs or patties, a take-and-bake pizza topped with raw meat or made with raw egg.",
  "food.uncooked.other": "Uncooked food the seller assembled with no raw eggs, fish, meat or poultry needing cooking: a take-and-bake pizza of dough, sauce, cheese, vegetables or cured meats, a meal kit of such ingredients combined as one item; none of the kinds listed under food.uncooked.",
  "food.candy": "Candy and confectionery: sweets, chocolate, gum, candy bars; not refrigerated confectionery, sweetened dried fruit, baked goods or anything with flour.",
  "food.soft_drink": "Non-alcoholic beverages with natural or artificial sweeteners: soda and energy drinks. Excludes unheated retail tea, milk, juice of more than half fruit or vegetable, or plain water.",

  "food.prepared": "Food the seller sells ready to eat: sold heated, mixed or combined by the seller (sandwiches, salads, meals), or sold with eating utensils the seller provides; delivered meals included. Not catering at the customer's event.",
  "food.prepared.hot": "Prepared food sold heated, above the room's temperature, to go or to stay: a hot meal, a rotisserie chicken from the warmer, a hot sandwich, coffee.",
  "food.prepared.dine_in": "Prepared food, hot or cold, served to be eaten at the seller's tables, counters or premises, or on its plates and tableware. An alcoholic drink served there is alcohol.on_premises.",
  "food.prepared.sandwich": "A cold sandwich, wrap, sub or similar, sold to go.",
  "food.prepared.cold": "Other cold food the seller prepared, sold to go by a grocery, deli or other food store: cut fruit, a cooked chicken sold cold, food sold by weight from the deli counter. A salad is food.prepared.salad.",
  "food.prepared.cold_restaurant": "Cold food the seller prepared, sold to go by a restaurant, café or other food-service business: a cold meal, a cold drink from the counter. A salad is food.prepared.salad.",
  "food.prepared.bakery": "Bakery items the seller baked, sold without eating utensils: bread, pastries, muffins, cookies, cakes and pies, even if warmed.",
  "food.prepared.bakery.bread": "Bread, rolls, bagels, buns and other bread products the seller baked, without a sweet filling or coating.",
  "food.prepared.bakery.other": "Bakery goods the seller baked other than the breads, rolls, bagels, buns and other bread products in food.prepared.bakery.bread.",
  "food.prepared.salad": "A salad the seller prepared, sold cold to go: a deli salad, a salad from a salad bar, a fruit salad. A salad served at the seller's tables is food.prepared.dine_in; one on a party tray is food.prepared.platter.",
  "food.prepared.platter": "Prepared food arranged on a platter or tray to go: party trays of sandwiches, cheese, cold cuts, fruit or vegetables.",

  "food.catering": "Food and drink the seller prepares and serves at the customer's event, with the service on the same bill: staff, setup, rentals and service charges.",
  "food.catering.service": "A caterer's or food seller's separately stated charge for serving staff, setup or cleanup at the event. Not a gratuity.",
  "food.catering.customer_food": "A cook's or personal chef's charge for preparing food the customer bought and supplied, where the cook sells no food. Not a meal made with any food the cook supplies, and not a caterer's separately stated charge for staff, setup or cleanup (food.catering.service).",
  "food.catering.other": "Catered food and drink served at the customer's event, with the service, setup and rentals billed in one price with it: none of the kinds listed under food.catering, not a separately stated charge for staff, setup or cleanup.",

  "software.saas": "Prewritten software the customer uses remotely, by subscription or access, without receiving a copy.",
  "software.prewritten": "Prewritten (off-the-shelf) software the customer receives a copy of, downloaded or on media, with its license.",
  "software.custom": "Software written for one customer to its specifications, or prewritten software customized for it; the development work, not a prewritten copy.",
  "software.custom.development": "Software written from scratch for one customer to its specifications.",
  "software.custom.modification": "Changes made to prewritten software for one customer, charged separately from the prewritten copy.",

  rental: "Renting or leasing tangible goods to the customer for a charge, short term or long: equipment and tools, a tent, a generator, party glassware, linens and furniture. Not a motor vehicle, which most places tax apart; not lodging, storage space or other real property; and not goods sold on installment.",
  "rental.recreational": "Renting recreational equipment: skis, bicycles, golf clubs, boats, all-terrain vehicles.",
  "rental.household": "Renting household furniture, fixtures and furnishings.",
  "rental.heavy_equipment": "Short-term rental, without an operator, of heavy construction, earthmoving or industrial equipment: excavators, bulldozers, cranes, forklifts, aerial lifts. Not hand or power tools, and not equipment that comes with an operator.",
  "rental.other": "Renting other goods: tools and equipment, a tent, a generator, party glassware and linens; none of the kinds listed under rental, neither recreational equipment nor household furniture, fixtures and furnishings.",

  "service.goods": "Work done for a charge on tangible goods the customer owns and keeps: repairing, cleaning or customizing them (the subcodes). The charge for the work; parts or materials separately stated are goods.general. Not work on a building or land (construction.real_property).",
  "service.goods.repair": "Repairing, maintaining, servicing or altering the customer's goods: an appliance or computer repair, auto repair labor, a watch or shoe repair, tailoring and clothing alterations.",
  "service.goods.repair.footwear": "Repairing shoes and boots: resoling, reheeling, stitching, replacing parts.",
  "service.goods.repair.clothing": "Tailoring, altering and mending clothing and other textiles.",
  "service.goods.repair.other": "Repairing, maintaining or servicing the customer's other goods: an appliance, computer, vehicle, watch or jewelry; none of the kinds listed under service.goods.repair, neither footwear nor clothing and textiles.",
  "service.goods.cleaning": "Cleaning the customer's goods: laundry, dry cleaning, rug and upholstery cleaning, a car wash.",
  "service.goods.cleaning.laundry": "Laundering, dry cleaning or pressing clothing and household textiles (bedding, linens, towels, drapes) by the cleaner, wash-and-fold included. Not machines the customer runs, and not rugs or upholstery.",
  "service.goods.cleaning.self_service_laundry": "The use of coin-, card- or token-operated washers, dryers or dry-cleaning machines that the customer runs.",
  "service.goods.cleaning.car_wash": "Washing, waxing, vacuuming or detailing a vehicle by the seller's staff.",
  "service.goods.cleaning.self_service_car_wash": "A car wash bay, vacuum or other vehicle-cleaning equipment the customer operates.",
  "service.goods.cleaning.automatic_car_wash": "An automatic or tunnel car wash run by machine, with no staff washing the vehicle.",
  "service.goods.cleaning.rug": "Cleaning rugs, carpets or upholstery, at the cleaner's plant or on the customer's premises.",
  "service.goods.cleaning.other": "Cleaning the customer's other goods: jewelry, a computer or other equipment; none of the kinds listed under service.goods.cleaning, neither laundry, rugs or upholstery nor a vehicle.",
  "service.goods.lapidary": "Cutting, polishing or engraving precious and semi-precious stones that belong to the customer. Not stones the seller supplies, not engraving metal or other goods, and not repairing jewelry (service.goods.repair.other).",
  "service.goods.printing": "Job printing for a customer: printing, overprinting, embossing or copying on paper or other goods the customer supplies, or engraving printing plates. Not engraving a watch, trophy or other article (service.goods.other), not printed matter the seller makes from its own stock (goods), and not embroidery (service.goods.embroidery).",
  "service.goods.embroidery": "Embroidering or monogramming clothing or other goods the customer supplies. Not embroidered goods the seller supplies.",
  "service.goods.other": "Other work on the customer's goods: engraving, embroidery, monogramming, printing or painting on them, framing them; none of the kinds listed under service.goods.",

  "service.professional": "Professional advice or work sold to the customer: legal, accounting, consulting, engineering and similar, where the product is the professional's work rather than goods or software.",
  "service.professional.legal": "Legal services: advice, representation, drafting by a lawyer or notary.",
  "service.professional.accounting": "Accounting, auditing, bookkeeping and tax return preparation.",
  "service.professional.accounting.tax_return": "Preparing and filing a person's own income tax return, alone.",
  "service.professional.accounting.other": "Accounting, auditing or bookkeeping other than preparing a person's own income tax return alone.",
  "service.professional.consulting": "Management and business consulting: strategy, operations, finance or human-resources advice, not IT and not advertising.",
  "service.professional.it": "Information technology services: IT consulting, systems integration, network and help-desk support, IT training; not writing software.",
  "service.professional.it.hardware": "Installing, configuring or maintaining computer systems and networks as an IT service. Physical repair of a computer or its components belongs to service.goods.repair.other.",
  "service.professional.it.software": "Installing, configuring, updating or maintaining prewritten software for the customer; not writing it.",
  "service.professional.it.consulting": "Advice on computer systems: assessing needs, recommending or planning hardware, software or networks. Not training, help-desk support, or work on the system itself.",
  "service.professional.it.other": "IT consulting, training and help-desk advice with no hardware or software work: none of the kinds listed under service.professional.it.",
  "service.professional.engineering": "Engineering and architectural design services.",
  "service.professional.design": "Interior design and decorating services.",
  "service.professional.advertising": "Advertising agency services: advice on, design of and placement of advertising.",
  "service.professional.advertising.placement": "Buying media space or time for the client: in newspapers, on broadcast, on billboards or online.",
  "service.professional.advertising.placement.outdoor": "The charge for outdoor advertising space itself: a billboard, poster panel, transit or other outdoor display space. Not an agency's fee or commission for buying it, and not producing the sign or poster.",
  "service.professional.advertising.placement.other": "Other media space or time bought for the client: newspaper, magazine, broadcast or online, and an agency's separately billed fee or commission for placing any advertising, outdoor included; none of the kinds listed under service.professional.advertising.placement, not the charge for outdoor advertising space itself.",
  "service.professional.advertising.printed": "Producing printed or other physical advertising materials delivered to the client: brochures, signs, catalogs, promotional items.",
  "service.professional.advertising.digital": "Finished advertising delivered to the client electronically: artwork, audio or video files.",
  "service.professional.advertising.other": "Advertising services with nothing delivered: advice, concepts, copywriting, public relations; none of the kinds listed under service.professional.advertising.",
  "service.professional.lobbying": "Lobbying a government on the customer's behalf.",
  "service.professional.physician": "Professional medical services rendered by a licensed physician (a doctor of medicine or osteopathy): examining, diagnosing and treating a patient. Not drugs, devices or other goods sold with them.",
  "service.professional.veterinary": "A veterinarian's professional services for animals: examination, treatment, surgery. Not medicine or other goods sold with them, and not grooming or boarding.",
  "service.professional.surveying": "Land surveying: measuring and mapping land, its boundaries and features. Not engineering or architectural design (service.professional.engineering).",
  "service.professional.real_estate": "A real estate broker's or agent's commission or fee for arranging a sale or lease of real property. Not the price or rent of the property, and not managing, appraising or inspecting it.",
  "service.professional.other": "A professional service that is none of the kinds listed under service.professional: not legal, accounting, consulting, IT, engineering, design, advertising or lobbying.",

  "construction.real_property": "Building, repairing, painting, improving, cleaning or landscaping the customer's building or land, labour and materials billed together, sold to the owner (not to another contractor).",
  "construction.real_property.improvement": "New construction, or a capital improvement or remodel that becomes part of the building or land and adds to its value or life: an addition, a new roof, a kitchen remodel.",
  "construction.real_property.improvement.flooring": "Supplying and installing floor covering in a building: wall-to-wall carpet, vinyl, tile, hardwood or laminate.",
  "construction.real_property.improvement.flooring.carpet": "Wall-to-wall or other installed carpet.",
  "construction.real_property.improvement.flooring.resilient": "Vinyl, linoleum and other resilient floor covering.",
  "construction.real_property.improvement.flooring.wood": "Hardwood, engineered wood or laminate flooring.",
  "construction.real_property.improvement.flooring.tile": "Ceramic tile, stone, marble, terrazzo, finished concrete and other hard-set flooring.",
  "construction.real_property.improvement.flooring.other": "Installation of floor coverings other than carpet, resilient flooring, wood or laminate, tile, stone and other hard-set flooring.",
  "construction.real_property.improvement.other": "New construction or a capital improvement other than installing floor covering.",
  "construction.real_property.repair": "Repair, maintenance or repainting of an existing building or its fixtures: fixing a leak, replacing a broken step, repainting.",
  "construction.real_property.landscaping": "Lawn care, tree work, planting and landscape installation on the customer's land.",
  "construction.real_property.cleaning": "Janitorial and other cleaning of the customer's building on its premises, including the goods inside it.",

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

/** A code as a caller may send it: a code, or a Streamlined row's raw code
 *  whose row has a named code (RAW_ALIASES). */
export type SentCode = TaxCode | `sst.${string}`;

/** The code a sent code answers as: itself, or a raw row code's named code;
 *  null for neither. */
export const namedCode = (code: string): TaxCode | null => (isTaxCode(code) ? code : (RAW_ALIASES.get(code) ?? null));

/** A kind cut out of sibling codes that covered it before it had a code of
 *  its own: a salad to go was cold prepared food from a store or from a
 *  restaurant; a costume was everyday clothing. Where no rule names the kind
 *  (or a narrower code), it answers as those siblings do, alike or
 *  conditional on which of them it was, and a broad code answered from its
 *  kinds reads it through them. A rule filed for the kind replaces that.
 *
 *  An empty list marks a kind added to its parent's scope that no earlier
 *  code covered (landscaping and building cleaning beside improvement and
 *  repair). It inherits a rule on its parent like any subcode; where the
 *  parent has none, it isn't researched until a rule names it, and a broad
 *  code answered from its kinds answers for the kinds that were researched.
 *
 *  A kind that only narrows its parent (a car wash under cleaning) inherits
 *  the parent's rule and needs no entry.
 *
 *  A kind cut out of an ".other" code after the codes froze (a physician's
 *  services from service.professional.other) leaves that code's meaning as
 *  it was: the ".other" code still covers the kind, so a place whose rule
 *  treats the kind apart keeps its question on the ".other" code, and only
 *  the new code settles it. A cook's charge on the customer's own food is
 *  split from food.catering.other, not listed empty: as an added kind it
 *  would miss the local and separate taxes filed for food.catering.other,
 *  and answer without them.
 *
 *  Codes with no parent are siblings too: a new bicycle is split from
 *  goods.general, which stays a code with no subcodes. */
export const SPLIT_FROM: Partial<Record<TaxCode, readonly TaxCode[]>> = {
  "food.prepared.salad": ["food.prepared.cold", "food.prepared.cold_restaurant"],
  "clothing.baby": ["clothing.other"],
  "clothing.children": ["clothing.other"],
  "clothing.costume": ["clothing.other"],
  "clothing.formal_wear": ["clothing.other"],
  "clothing.fur": ["clothing.other"],
  "clothing.maternity": ["clothing.other"],
  "clothing.work_safety": ["clothing.other", "clothing.equipment"],
  "service.professional.physician": ["service.professional.other"],
  "service.professional.veterinary": ["service.professional.other"],
  "service.professional.surveying": ["service.professional.other"],
  "service.professional.real_estate": ["service.professional.other"],
  "service.goods.lapidary": ["service.goods.other"],
  "rental.heavy_equipment": ["rental.other"],
  "service.goods.printing": ["service.goods.other"],
  "service.goods.embroidery": ["service.goods.other"],
  "service.professional.it.consulting": ["service.professional.it.other"],
  "goods.bicycle": ["goods.general"],
  "food.catering.customer_food": ["food.catering.other"],
  "construction.real_property.landscaping": [],
  "construction.real_property.cleaning": [],
};

/** Codes for a charge stated separately on the bill for their parent's
 *  sale, not a kind of what it sells: the parent is answered without them
 *  (food.catering is the catering bill as one sale, its meaning since the
 *  codes were first published, answered as food.catering.other), so a
 *  charge treated apart doesn't turn the parent's answer into a question.
 *  The charge is answered by its own rule, else by its parent's. *
 *  food.catering.customer_food is here too: a cook's charge for preparing
 *  food the customer supplied is labour alone, not a kind of the catering
 *  bill its parent means, so a place that treats it apart leaves
 *  food.catering answered as before. */
export const CHARGES: ReadonlySet<TaxCode> = new Set<TaxCode>(["food.catering.service", "food.catering.customer_food"]);

// A kind is split from its own siblings only.
for (const [code, sources] of Object.entries(SPLIT_FROM) as Array<[TaxCode, readonly TaxCode[]]>)
  for (const source of sources)
    if (parentOf(source) !== parentOf(code) || source === code) throw new Error(`${code} is split from ${source}, not a sibling`);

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
