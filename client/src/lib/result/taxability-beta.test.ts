import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import type { AddressRate } from '$lib/api';
import CodePicker from '$lib/search/CodePicker.svelte';
import RateList from './RateList.svelte';

const base: AddressRate = {
	state: 'IN', rate: 0.07, stateRate: 0.07, localRate: 0, match: 'statewide',
	locationCode: null, source: 'Indiana on 2026-12-19', parts: [{ kind: 'state', code: 'IN', rate: 0.07 }]
};

function result(taxability?: AddressRate['taxability']) {
	return render(RateList, { props: { rate: { ...base, taxability }, trace: null, url: '', raw: {} } }).body;
}

it('labels the product picker before selection and keeps the general rate unmarked', () => {
	expect(render(CodePicker, { props: { value: '', ruleCodes: [] } }).body).toContain('>Beta</span>');
	expect(result()).not.toContain('>Beta</span>');
});

it('keeps the verification reminder without repeating Beta on product answers', () => {
	const open = { treatment: 'not_researched' as const, rate: null, taxes: [] };
	for (const codes of [['food.water'], ['food.water', 'food.prepared.hot']]) {
		const html = result(Object.fromEntries(codes.map((code) => [code, open])));
		expect(html).not.toContain('>Beta</span>');
		expect(html).toContain('before collecting tax');
	}
});
