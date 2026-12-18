import { describe, expect, it } from 'vitest';
import { factsParam, rateUrl, readFacts, type Taxability } from '$lib/api';
import { broader, caseText, factName, pickedRate, stepFor, taxName, valueName } from './refine';

type Group = Taxability['taxes'][number];
const group = (tax: string, rate: number | null, treatment: Group['treatment'], conditions: NonNullable<Group['rule']>['conditions'] = []): Group => ({
	tax,
	parts: tax.includes(':additional:') ? [] : [tax],
	treatment,
	rate,
	rule: treatment === 'not_researched' ? null : { from: '2026-01-01', fromIs: 'effective', treatment, summary: '', conditions, citations: [] }
});
const RESTAURANT = 'IL:additional:x:0160001:restaurant';
const MPEA = 'IL:additional:x:0160001:mpea';

describe('the steps of a Chicago prepared-food sale', () => {
	it('asks which kind first, once per code, though the answer is not researched', () => {
		const kinds = ['food.prepared.hot', 'food.prepared.cold', 'food.prepared.cold'].map((code) => ({ when: `${code}: x`, treatment: 'taxable' as const, code }));
		const t: Taxability = { treatment: 'not_researched', rate: null, taxes: [group('IL', null, 'conditional', kinds), group(MPEA, null, 'not_researched')] };
		expect(stepFor(t, 'food.prepared')).toEqual({ kind: 'code', codes: ['food.prepared.hot', 'food.prepared.cold'], other: false });
	});

	it('then asks for the seller, and stops where the seller does not settle it', () => {
		const t: Taxability = { treatment: 'not_researched', rate: null, taxes: [group('IL', 0.105, 'taxable'), group(MPEA, null, 'not_researched')] };
		expect(stepFor(t, 'food.prepared.hot')).toEqual({ kind: 'site' });
		expect(stepFor(t, 'food.prepared.hot', 'seller')).toBeNull();
	});

	it('then takes one case per tax, the settled taxes counted once', () => {
		const t: Taxability = {
			treatment: 'conditional',
			rate: null,
			independent: true,
			taxes: [group('IL', 0.105, 'taxable'), group(RESTAURANT, null, 'conditional'), group(MPEA, null, 'conditional')],
			outcomes: [
				{ when: `${RESTAURANT}: yes`, rate: 0.11, tax: RESTAURANT },
				{ when: `${RESTAURANT}: no`, rate: 0.105, tax: RESTAURANT },
				{ when: `${MPEA}: inside`, rate: 0.115, tax: MPEA },
				{ when: `${MPEA}: outside`, rate: 0.105, tax: MPEA }
			]
		};
		const step = stepFor(t, 'food.prepared.hot', 'seller');
		expect(step?.kind === 'cases' && step.taxes.map((x) => x.cases[0].when)).toEqual(['yes', 'inside']);
		expect(pickedRate(t, step, { [RESTAURANT]: 0 })).toBeNull();
		expect(pickedRate(t, step, { [RESTAURANT]: 0, [MPEA]: 2 })).toBe(0.12);
		expect(pickedRate(t, step, { [RESTAURANT]: 1, [MPEA]: 3 })).toBe(0.105);
	});
});

it('offers the cases no listed kind covers', () => {
	const conditions = [
		{ when: 'software.custom.development: x', treatment: 'taxable' as const, code: 'software.custom.development' },
		{ when: 'Any other kind of software.custom: Modified for the purchaser', treatment: 'exempt' as const },
		{ when: 'Any other kind of software.custom', treatment: 'taxable' as const }
	];
	const t: Taxability = {
		treatment: 'conditional',
		rate: null,
		taxes: [group('NY', null, 'conditional', conditions)],
		outcomes: conditions.map(({ when, code }, i) => ({ when, code, rate: i / 100 }))
	};
	expect(stepFor(t, 'software.custom')).toEqual({ kind: 'code', codes: ['software.custom.development'], other: true });
	const step = stepFor(t, 'software.custom', undefined, true);
	expect(step?.kind === 'cases' && step.taxes[0].cases.map((c) => c.when)).toEqual(['Modified for the purchaser', 'Any other kind']);
	expect(pickedRate(t, step, { '': 2 })).toBe(0.02);
});

it('asks nothing it could not price whole', () => {
	const shared: Taxability = {
		treatment: 'conditional',
		rate: null,
		independent: true,
		taxes: [group('IL:local', null, 'conditional'), group('IL:local', null, 'conditional')],
		outcomes: ['a', 'b', 'c', 'd'].map((when) => ({ when: `IL:local: ${when}`, rate: 0.01, tax: 'IL:local' }))
	};
	expect(stepFor(shared, 'food.grocery')).toBeNull();
	const ordinary: Taxability = { treatment: 'not_researched', rate: null, taxes: [group('IL', null, 'not_researched'), group(MPEA, null, 'not_researched')] };
	expect(stepFor(ordinary, 'food.prepared.hot')).toBeNull();
});

it('prefers the facts the API names over reading cases, and asks nothing once settled', () => {
	const t: Taxability = {
		treatment: 'conditional',
		rate: null,
		taxes: [group('MD', null, 'conditional')],
		outcomes: [{ when: 'a', rate: 0.06 }, { when: 'b', rate: 0.03 }],
		neededFacts: { 'buyer.use': { type: 'enum', values: ['personal', 'business'], question: 'How is it used?' } }
	};
	expect(stepFor(t, 'software.saas')?.kind).toBe('facts');
	const { neededFacts: _, ...cases } = t;
	const step = stepFor(cases, 'software.saas');
	expect(pickedRate(cases, step, { '': 1 })).toBe(0.03);
	expect(stepFor({ ...t, treatment: 'taxable', rate: 0.03 }, 'software.saas')).toBeNull();
});

it('sends the answers beside a code, and reads them back from a shared link', () => {
	const facts = { 'buyer.use': 'business', 'item.enterpriseSystem': true, 'buyer.businessBuyer': false };
	expect(readFacts(factsParam(facts))).toEqual(facts);
	expect(readFacts('not json')).toEqual({});
	expect(readFacts('null')).toEqual({});
	// A number is the amount itself, zero included; it is shown as typed.
	const amounts = { 'sale.sellerPreparedFoodShare': 80, 'item.abv': 0, 'sale.sellerType': 'restaurant' };
	expect(factsParam(amounts)).toBe('{"sale":{"sellerPreparedFoodShare":80,"sellerType":"restaurant"},"item":{"abv":0}}');
	expect(readFacts(factsParam(amounts))).toEqual(amounts);
	expect(valueName(80)).toBe('80');
	const q = { state: 'MD', street: '1 A St', city: 'B', zip: '', site: 'seller' as const, facts };
	const sent = new URL(rateUrl({ ...q, code: 'software.saas' }, true), 'http://x').searchParams;
	expect(JSON.parse(sent.get('facts')!)).toEqual({ buyer: { use: 'business', businessBuyer: false }, item: { enterpriseSystem: true } });
	expect(sent.get('site')).toBe('seller');
	expect(sent.get('include')).toBe('trace,regions,facts');
	const general = new URL(rateUrl(q, true), 'http://x').searchParams;
	expect([general.get('site'), general.get('facts'), general.get('include')]).toEqual([null, null, 'trace,regions']);
});

it('names taxes, cases and facts in words', () => {
	expect(taxName({ tax: RESTAURANT, parts: [] }, [])).toBe('Separate restaurant tax');
	expect(taxName({ tax: 'IL', parts: ['45:17'] }, [{ code: '45:17', name: 'Illinois' }])).toBe('Illinois');
	expect(caseText({ when: 'food.prepared.hot: Sold heated', code: 'food.prepared.hot' })).toBe('Hot food: Sold heated');
	expect(factName('sale.sellerProvidesUtensils')).toBe('Seller provides utensils');
	expect(broader('food.prepared.hot')).toBe('food.prepared');
	expect(broader('clothing')).toBeNull();
});
