/**
 * The named codes as /docs/taxability lists them: about ten categories a
 * reader scans, merged from the picker's groups ($lib/codes), which split
 * food and clothing by where each code came from. The picker keeps its own
 * groups; this only regroups for the docs page. Order within a category is
 * the picker's, so a subcode still follows its parent.
 */
import { CODE_GROUPS } from '$lib/codes';

export const CATEGORIES = [
	'Goods',
	'Clothing',
	'Food and drink',
	'Prepared food',
	'Alcohol',
	'Health and personal care',
	'Software and digital goods',
	'Services and construction',
	'Rentals and travel',
	'Delivery, fees and other'
] as const;

type Category = (typeof CATEGORIES)[number];

/** A code's category, by its first segments. */
export function categoryOf(code: string): Category {
	const top = code.split('.')[0];
	if (code.startsWith('food.prepared') || code.startsWith('food.catering')) return 'Prepared food';
	switch (top) {
		case 'goods':
			return 'Goods';
		case 'clothing':
			return 'Clothing';
		case 'food':
			return 'Food and drink';
		case 'alcohol':
			return 'Alcohol';
		case 'health':
		case 'hygiene':
			return 'Health and personal care';
		case 'software':
		case 'digital':
			return 'Software and digital goods';
		case 'service':
		case 'construction':
			return 'Services and construction';
		case 'rental':
		case 'travel':
			return 'Rentals and travel';
		case 'delivery':
		case 'fee':
		case 'nontaxable':
			return 'Delivery, fees and other';
	}
	throw new Error(`No docs category for ${code}: add it in client/src/lib/docs/categories.ts`);
}

/** Every public code once, by category, in the picker's order. */
export function codeCategories(): Array<{ category: Category; codes: Array<[code: string, name: string]> }> {
	const codes = CODE_GROUPS.flatMap((g) => g.codes);
	return CATEGORIES.map((category) => ({ category, codes: codes.filter(([code]) => categoryOf(code) === category) }));
}
