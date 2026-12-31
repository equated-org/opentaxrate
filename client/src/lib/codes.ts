/**
 * The taxability codes the API's code= takes (src/taxability/codes.ts), with
 * a short name for each, grouped as a picker shows them; a subcode follows
 * its parent. The full definitions are on /docs/taxability.
 *
 * Supplemental labels come from the shared product catalog. The state
 * forms stay on the server. CODE_GROUPS, what the picker offers, holds only
 * the public codes (isPublicCode); a Streamlined sst.NNNNN code still has a
 * name here, so a link or an answer that names one reads. `satisfies` below makes a server code
 * without a name here, or a name for a code the server lacks, a type error
 * in `pnpm check`.
 */
import { isPublicCode, MATRIX_GROUPS, PRODUCTS } from '../../../src/taxability/matrix-products';
import type { TaxCode } from '../../../src/taxability/codes';

type Group = { group: string; codes: Array<[code: TaxCode, name: string]> };

const GROUPS = [
	{ group: 'Goods', codes: [['goods.general', 'General goods'], ['goods.bicycle', 'New bicycle']] },
	{
		group: 'Clothing',
		codes: [
			['clothing', 'Clothing and footwear'],
			['clothing.accessories', 'Accessories (jewelry, bags)'],
			['clothing.equipment', 'Protective and sport gear'],
			['clothing.equipment.bicycle_helmet', 'Bicycle helmet'],
			['clothing.equipment.sport_wear', 'Sport shoes, wetsuits, sport gloves'],
			['clothing.equipment.other', 'Other protective and sport gear'],
			['clothing.baby', 'Baby and toddler sizes'],
			['clothing.children', "Children's sizes"],
			['clothing.costume', 'Costume'],
			['clothing.formal_wear', 'Formal wear'],
			['clothing.fur', 'Fur clothing'],
			['clothing.work_safety', 'Work safety clothing and gear'],
			['clothing.work_safety.apparel', 'Work clothes, uniforms, safety shoes'],
			['clothing.work_safety.protective', 'Hard hats, safety glasses, protective gear'],
			['clothing.maternity', 'Maternity clothing'],
			['clothing.other', 'Everyday clothing']
		]
	},
	{
		group: 'Alcohol',
		codes: [
			['alcohol', 'Alcoholic beverages'],
			['alcohol.off_premises', 'To take away'],
			['alcohol.on_premises', 'Served at a bar or restaurant']
		]
	},
	{
		group: 'Food',
		codes: [
			['food.grocery', 'Groceries'],
			['food.snack', 'Packaged snacks'],
			['food.ice_cream', 'Ice cream and frozen novelties'],
			['food.tea', 'Unheated tea from a store'],
			['food.juice', 'Drinks over 50% fruit juice'],
			['food.refrigerated_confection', 'Refrigerated confectionery'],
			['food.uncooked', 'Assembled, to cook at home'],
			['food.uncooked.raw_animal', 'With raw meat, fish or egg'],
			['food.uncooked.other', 'Without raw meat, fish or egg'],
			['food.candy', 'Candy'],
			['food.soft_drink', 'Soft drinks'],
			['food.prepared', 'Prepared food'],
			['food.prepared.hot', 'Hot food'],
			['food.prepared.dine_in', 'Eaten on site'],
			['food.prepared.sandwich', 'Cold sandwich to go'],
			['food.prepared.cold', 'Cold food from a store or deli'],
			['food.prepared.cold_restaurant', 'Cold food from a restaurant'],
			['food.prepared.bakery', 'Bakery items'],
			['food.prepared.bakery.bread', 'Bread, rolls, bagels'],
			['food.prepared.bakery.other', 'Other bakery goods'],
			['food.prepared.salad', 'Prepared salad to go'],
			['food.prepared.platter', 'Platters and trays'],
			['food.catering', 'Catering'],
			['food.catering.service', 'Catering staff, setup, cleanup'],
			['food.catering.customer_food', "Cooking the customer's own food"],
			['food.catering.other', 'Catered food and drink']
		]
	},
	{
		group: 'Rental',
		codes: [
			['rental', 'Renting goods'],
			['rental.recreational', 'Recreational equipment'],
			['rental.household', 'Household furniture, furnishings'],
			['rental.heavy_equipment', 'Heavy equipment, no operator'],
			['rental.other', 'Other goods (tools, equipment)']
		]
	},
	{
		group: 'Software',
		codes: [
			['software.saas', 'SaaS'],
			['software.prewritten', 'Prewritten software (a copy)'],
			['software.custom', 'Custom software'],
			['software.custom.development', 'Built for one customer'],
			['software.custom.modification', 'Customizing prewritten software']
		]
	},
	{
		group: 'Services',
		codes: [
			['service.goods', 'Work on customer goods'],
			['service.goods.repair', 'Repair, alteration'],
			['service.goods.repair.footwear', 'Shoe repair'],
			['service.goods.repair.clothing', 'Tailoring, alterations'],
			['service.goods.repair.other', 'Other repair'],
			['service.goods.cleaning', 'Cleaning, laundry'],
			['service.goods.cleaning.laundry', 'Laundry, dry cleaning'],
			['service.goods.cleaning.self_service_laundry', 'Self-service laundry machines'],
			['service.goods.cleaning.car_wash', 'Car wash by staff'],
			['service.goods.cleaning.self_service_car_wash', 'Self-service car wash'],
			['service.goods.cleaning.automatic_car_wash', 'Automatic car wash'],
			['service.goods.cleaning.rug', 'Rug, carpet, upholstery cleaning'],
			['service.goods.cleaning.other', 'Other cleaning'],
			['service.goods.lapidary', 'Cutting, polishing gemstones'],
			['service.goods.printing', 'Printing on customer goods'],
			['service.goods.embroidery', 'Embroidery, monogramming'],
			['service.goods.other', 'Engraving, embroidery, other'],
			['service.professional', 'Professional services'],
			['service.professional.legal', 'Legal'],
			['service.professional.accounting', 'Accounting'],
			['service.professional.accounting.tax_return', 'Personal tax return'],
			['service.professional.accounting.other', 'Other accounting'],
			['service.professional.consulting', 'Management consulting'],
			['service.professional.it', 'IT services'],
			['service.professional.it.hardware', 'Computer hardware work'],
			['service.professional.it.software', 'Prewritten software setup, upkeep'],
			['service.professional.it.consulting', 'IT advice and planning'],
			['service.professional.it.other', 'Other IT services'],
			['service.professional.engineering', 'Engineering and architecture'],
			['service.professional.design', 'Interior design'],
			['service.professional.advertising', 'Advertising'],
			['service.professional.advertising.placement', 'Media placement'],
			['service.professional.advertising.placement.outdoor', 'Outdoor advertising space'],
			['service.professional.advertising.placement.other', 'Other media space, placement fees'],
			['service.professional.advertising.printed', 'Printed advertising materials'],
			['service.professional.advertising.digital', 'Digital advertising files'],
			['service.professional.advertising.other', 'Other advertising services'],
			['service.professional.lobbying', 'Lobbying'],
			['service.professional.physician', "Physician's services"],
			['service.professional.veterinary', 'Veterinary'],
			['service.professional.surveying', 'Land surveying'],
			['service.professional.real_estate', 'Real estate commission'],
			['service.professional.other', 'Other professional service']
		]
	},
	{
		group: 'Construction',
		codes: [
			['construction.real_property', 'Construction for an owner'],
			['construction.real_property.improvement', 'New work, improvement'],
			['construction.real_property.improvement.flooring', 'Flooring installed'],
			['construction.real_property.improvement.flooring.carpet', 'Carpet'],
			['construction.real_property.improvement.flooring.resilient', 'Vinyl, linoleum'],
			['construction.real_property.improvement.flooring.wood', 'Wood, laminate'],
			['construction.real_property.improvement.flooring.tile', 'Tile, stone'],
			['construction.real_property.improvement.flooring.other', 'Other floor coverings'],
			['construction.real_property.improvement.other', 'Other new work'],
			['construction.real_property.repair', 'Repair, maintenance'],
			['construction.real_property.landscaping', 'Landscaping, lawn care'],
			['construction.real_property.cleaning', 'Building cleaning']
		]
	},
	{
		group: 'Delivery',
		codes: [
			['delivery', 'Delivery charge'],
			['delivery.taxable_goods', 'Delivering taxable goods'],
			['delivery.taxable_goods.mail', 'By mail, at cost'],
			['delivery.taxable_goods.carrier', 'By carrier, F.O.B. origin'],
			['delivery.taxable_goods.other', 'Other delivery of taxable goods'],
			['delivery.exempt_goods', 'Delivering exempt goods']
		]
	},
	...MATRIX_GROUPS,
	{ group: 'Menstrual products', codes: [['hygiene.menstrual.pad_tampon_cup', 'Pads, tampons, menstrual cups'], ['hygiene.menstrual.other', 'Other menstrual products']] },
	{
		group: 'Travel',
		codes: [
			['travel.lodging', 'Short-term hotel stay'],
			['travel.vehicle', 'Car rental'],
			['travel.vehicle.replacement', 'Replacement car during repair'],
			['travel.vehicle.car_sharing', 'Peer-to-peer car sharing'],
			['travel.vehicle.other', 'Other car rental'],
			['travel.parking', 'Parking'],
			['travel.parking.residential', "Residents' parking"],
			['travel.parking.other', 'Commercial parking']
		]
	},
	{
		group: 'Other',
		codes: [
			['fee.card', 'Card fee on a taxable sale'],
			['fee.handling', 'Handling charge'],
			['nontaxable', 'Confirmed non-sale (always zero)']
		]
	}
] satisfies Group[];

type Named = (typeof GROUPS)[number]['codes'][number][0];
// A server code with no name above is a type error here.
({}) as Record<Named, string> satisfies Record<TaxCode, string>;

const pairs = (GROUPS as Group[]).flatMap((g) => g.codes);

export const CODE_GROUPS: Array<{ group: string; codes: Array<[code: string, name: string]> }> = (GROUPS as Group[])
	.map(({ group, codes }) => ({ group, codes: codes.filter(([code]) => isPublicCode(code)) }))
	.filter((g) => g.codes.length);

const NAMES = new Map<string, string>(pairs);
const REFERENCES = new Map<string, string>(Object.entries(PRODUCTS).map(([ref, [code]]) => [code, ref]));
const BY_REFERENCE = new Map<string, string>(Object.entries(PRODUCTS).map(([ref, [code]]) => [ref, code]));
export const matrixReference = (code: string) => REFERENCES.get(code);
/** The code a typed code or Streamlined reference number names, listed or not. */
export const codeFor = (typed: string) => (NAMES.has(typed) ? typed : BY_REFERENCE.get(typed));

/** A code's short name, else the code. */
export const codeName = (code: string) => NAMES.get(code) ?? code;

/** How many codes in the list a code sits under: 0 for a top-level code. */
export function depth(code: string): number {
	let d = 0;
	for (let c = code; c.includes('.'); ) {
		c = c.slice(0, c.lastIndexOf('.'));
		if (NAMES.has(c)) d++;
	}
	return d;
}

export const isCode = (code: string) => NAMES.has(code);
