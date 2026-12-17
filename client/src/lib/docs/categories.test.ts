import { describe, expect, it } from 'vitest';
import { CATEGORIES, codeCategories } from './categories';
import { PUBLIC_CODES } from '../../../../src/taxability/codes';

describe('docs code categories', () => {
	it('lists every public code exactly once, in a category of its own', () => {
		const groups = codeCategories();
		expect(groups.map((g) => g.category)).toEqual([...CATEGORIES]);
		for (const g of groups) expect(g.codes.length, g.category).toBeGreaterThan(0);
		const codes = groups.flatMap((g) => g.codes.map(([c]) => c));
		expect([...codes].sort()).toEqual([...PUBLIC_CODES].sort());
	});
	it('keeps food and clothing together and each subcode after its parent', () => {
		const of = (c: string) => codeCategories().find((g) => g.codes.some(([x]) => x === c))!.category;
		expect(of('food.water')).toBe(of('food.grocery'));
		expect(of('food.prepared.hot')).toBe('Prepared food');
		expect(of('hygiene.child_diaper')).toBe('Health and personal care');
		const order = codeCategories().flatMap((g) => g.codes.map(([c]) => c));
		expect(order.indexOf('food.prepared')).toBeLessThan(order.indexOf('food.prepared.hot'));
	});
});
