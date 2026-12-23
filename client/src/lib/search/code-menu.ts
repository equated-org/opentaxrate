import { CODE_GROUPS, codeFor, codeName, depth, matrixReference } from '../codes';

const TOPICS: Record<string, string[]> = {
	'Food & drink': ['Food', 'Food and supplements', 'Alcohol'],
	'Goods & clothing': ['Goods', 'Computers', 'Clothing', 'Apparel', 'Safety and storage'],
	'Software & digital': ['Software', 'Digital downloads', 'Software contracts'],
	'Health & personal care': ['Medicine and hygiene', 'Menstrual products', 'Medical equipment', 'Breast pumps', 'Medical devices'],
	'Services & repairs': ['Services', 'Construction'],
	'Travel & rentals': ['Travel', 'Rental'],
	'Delivery & fees': ['Delivery', 'Other'],
	'Phone & internet': ['Telecommunications']
};
// A topic whose groups have no listed code (Streamlined rows only) isn't offered.
const listed = new Set(CODE_GROUPS.map(g => g.group));
export const topics = Object.fromEntries(Object.entries(TOPICS).filter(([, groups]) => groups.some(g => listed.has(g))));

/** Everyday words a buyer may type that the short name and code lack. */
const WORDS: Record<string, string> = {
	'health.insulin': 'diabetes',
	'health.insulin_rx': 'diabetes prescription',
	'food.water': 'drinking water bottle',
	'hygiene.child_diaper': 'baby infant nappies',
	'hygiene.adult_diaper': 'incontinence',
	'hygiene.menstrual': 'tampons sanitary pads period cup',
	'hygiene.menstrual.other': 'menstrual disc sponge',
	'clothing.maternity': 'pregnancy pregnant postpartum',
	'clothing.work_safety.apparel': 'steel toe boots work uniform safety vest',
	'clothing.work_safety.protective': 'hard hat respirator welding mask goggles',
	'food.prepared.bakery.other': 'pastry muffin doughnut cookie cake pie',
	'digital.audio': 'song music mp3 audiobook',
	'digital.video': 'movie film',
	'goods.computer': 'laptop desktop pc notebook mac',
	'food.grocery': 'grocery supermarket',
	'food.uncooked': 'meal kit take bake pizza',
	'food.candy': 'sweets chocolate confectionery',
	'food.soft_drink': 'soda pop cola beverage',
	'food.prepared': 'restaurant takeout meal pizza',
	'food.catering': 'event',
	'software.saas': 'cloud subscription software as a service',
	'software.custom.development': 'custom software download',
	'software.prewritten': 'canned off the shelf download license',
	'service.professional.legal': 'lawyer attorney',
	'service.professional.accounting': 'bookkeeping cpa',
	'service.professional.it': 'computer tech support',
	'service.professional.engineering': 'architect',
	'service.professional.advertising': 'marketing',
	'service.professional.lobbying': 'lobbyist',
	'service.professional.physician': 'doctor medical md do',
	'service.professional.advertising.placement.outdoor': 'billboard poster',
	'food.uncooked.raw_animal': 'marinated kebab',
	'construction.real_property': 'contractor building',
	'construction.real_property.repair': 'maintenance plumbing',
	'delivery': 'shipping freight',
	'food.snack': 'chips popcorn pretzels',
	'food.tea': 'iced tea sweet tea',
	'food.refrigerated_confection': 'candy chocolate',
	'fee.card': 'credit card processing surcharge',
	'travel.lodging': 'motel hotel accommodation',
	'travel.vehicle': 'vehicle rental',
	'digital.book': 'ebooks e-books digital book',
	'health.rx': 'medicine medication prescription drugs',
	'health.otc': 'medicine medication aspirin over the counter',
	'food.supplement': 'vitamins dietary supplements'
};

export type Item = { code: string; name: string; indent: number; reference?: boolean; next?: string };
type Group = { group: string; items: Item[] };
const norm = (s: string) => s.toLowerCase().replace(/[._\-/(),]+/g, ' ').replace(/\s+/g, ' ').trim();
const link = (name: string, next: string): Item => ({ code: '@' + next, name, next, indent: 0 });
export const general = { code: '', name: 'General rate only', indent: 0 };

// Navigation options have their own keys and are never sent to the API.
export function menu(query: string, topic: string, references: string, rules: Set<string>): Group[] {
	const raw = query.trim().toLowerCase();
	if (!raw && !topic) return [
		{ group: '', items: [general] },
		{ group: 'Browse', items: Object.keys(topics).map(name => link(name, name)) }
	];
	const words = norm(raw).split(' ').filter(Boolean);
	if (raw && !words.length) return [];
	const groups: Group[] = [];
	const extra: Group[] = [];
	for (const { group, codes } of CODE_GROUPS) {
		if (!raw && !topics[topic].includes(group)) continue;
		const items: Item[] = [];
		const refs: Item[] = [];
		const matched = new Set<string>();
		for (const [code, name] of codes) {
			const ref = matrixReference(code);
			const hay = norm([name, code, ref, WORDS[code]].join(' '));
			const parents = [...matched].filter(m => code.startsWith(m + '.')).length;
			if (!parents && !words.every(w => hay.includes(w))) continue;
			matched.add(code);
			const reference = !!ref && !rules.has(code);
			const item = { code, name, indent: raw ? parents : depth(code), reference };
			if (ref && (!raw || reference)) refs.push(item);
			else items.push(item);
		}
		if (items.length) groups.push({ group, items });
		if (refs.length) extra.push({ group, items: refs });
	}
	// An exact code or row number should always be directly selectable.
	if (raw) {
		const code = codeFor(raw);
		// A code or row number that isn't listed (sst.NNNNN) is still taken when typed exactly.
		const exact = [...groups, ...extra].flatMap(g => g.items).find(i => i.code === code)
			?? (code ? { code, name: codeName(code), indent: 0, reference: !rules.has(code) } : undefined);
		if (exact) groups.unshift({ group: 'Exact match', items: [{ ...exact, indent: 0 }] });
		if (exact) for (const g of [...groups.slice(1), ...extra]) g.items = g.items.filter(i => i !== exact);
	}
	const sections = extra.filter(g => g.items.length);
	if (references) return sections.filter(g => g.group === references);
	if (sections.length) groups.push({
		group: 'More products by state definition',
		items: sections.map(g => link(g.group + ' (' + g.items.length + ')', g.group))
	});
	return groups.filter(g => g.items.length);
}
