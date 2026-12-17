import { expect, it } from 'vitest';
import { CODE_GROUPS } from '../codes';
import { menu, topics } from './code-menu';
import { load } from '../../routes/+page.server';

const rules = new Set(load().ruleCodes);
const rows = (query = '', topic = '', references = '') =>
	menu(query, topic, references, rules).flatMap(g => g.items);

it('keeps every listed code reachable exactly once from the topics', () => {
	expect(Object.keys(topics)).toHaveLength(7);
	expect(rows()).toHaveLength(8);
	const codes = Object.keys(topics).flatMap(topic =>
		rows('', topic).flatMap(i => i.next ? rows('', topic, i.next) : [i])
	).map(i => i.code);
	expect(codes.sort()).toEqual(CODE_GROUPS.flatMap(g => g.codes.map(([code]) => code)).sort());
});

it('keeps exact codes searchable and labels reference results', () => {
	for (const group of CODE_GROUPS)
		for (const [code] of group.codes) expect(rows(code)[0].code).toBe(code);
	// Streamlined rows aren't listed, but an exact sst code or row number is still taken.
	expect(rows('software').some(i => i.code.startsWith('sst.'))).toBe(false);
	expect(rows('30050')[0]).toMatchObject({ code: 'sst.30050', reference: false });
	expect(rows('sst.30050')).toEqual([expect.objectContaining({ code: 'sst.30050' })]);
	expect(rows('61000')[0]).toMatchObject({ code: 'sst.61000', reference: true });
	expect(rows('20011')[0]).toMatchObject({ code: 'hygiene.child_diaper' });
	expect(rows('', 'Health & personal care').length).toBeLessThan(24);
	expect(rows('laptop')[0]).toMatchObject({ code: 'goods.computer', reference: false });
	expect(rows('software download')[0].code).toBe('software.prewritten');
	expect(rows('chips')[0].code).toBe('food.snack');
	expect(rows('soda')[0].code).toBe('food.soft_drink');
	expect(rows('exempt').some(i => i.code === 'nontaxable')).toBe(false);
	expect(rows('---')).toEqual([]);
});
