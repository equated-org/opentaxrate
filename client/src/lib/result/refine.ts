/** What to ask about a sale its code leaves open, read from the API's
 *  answer: first the kind of item, then whether the address is the
 *  seller's, then the facts the rules name, then each tax's own cases. Only
 *  the first open step is asked, as each answer can settle the next. */
import type { FactDefinition, Taxability } from '$lib/api';
import { codeName, isCode } from '$lib/codes';

type TaxGroup = Taxability['taxes'][number];
type Part = { code: string; name?: string | null };

/** Cases picked on the page, by tax ('' where one set covers every tax). */
export type Picks = Record<string, number>;

export interface Case {
	index: number;
	when: string;
	rate: number;
}

export type Step =
	/** other: cases no listed code covers ("Any other kind of …") are open too. */
	| { kind: 'code'; codes: string[]; other: boolean }
	| { kind: 'site' }
	| { kind: 'facts'; facts: Array<[key: string, definition: FactDefinition]> }
	| { kind: 'cases'; taxes: Array<{ tax: string; cases: Case[] }> };

const separate = (tax: string) => tax.includes(':additional:');

/** Only separate taxes are unresearched, so the seller's location can settle
 *  the sale. With an ordinary tax unresearched too, it can't. */
function needsSeller(t: Taxability): boolean {
	const open = t.taxes.filter((g) => g.treatment === 'not_researched');
	return open.length > 0 && open.every((g) => separate(g.tax));
}

/** Each open tax's priced cases, without the ones that are a listed code's.
 *  Null unless every open tax is there under its own key: two can share one
 *  (a rule and a district's own rate cases), and a rate that leaves one out
 *  would be too low. */
function casesOf(t: Taxability): Step | null {
	const groups = new Map<string, Case[]>();
	(t.outcomes ?? []).forEach((o, index) => {
		if (o.code) return;
		const tax = t.independent ? (o.tax ?? '') : '';
		const when = tax && o.when.startsWith(`${tax}: `) ? o.when.slice(tax.length + 2) : o.when;
		groups.set(tax, [...(groups.get(tax) ?? []), { index, when: caseText({ when }), rate: o.rate }]);
	});
	const open = t.taxes.filter((g) => g.treatment === 'conditional');
	if (!groups.size || (t.independent && (groups.size !== open.length || open.some((g) => !groups.has(g.tax))))) return null;
	return { kind: 'cases', taxes: [...groups].map(([tax, cases]) => ({ tax, cases })) };
}

/** `other`: the person said it's none of the listed kinds. */
export function stepFor(t: Taxability, code: string, site?: 'seller', other = false): Step | null {
	if (t.treatment !== 'conditional' && t.treatment !== 'not_researched') return null;
	const named = [
		...(t.outcomes ?? []).map((o) => o.code),
		...t.taxes.flatMap((g) => (g.treatment === 'conditional' ? (g.rule?.conditions ?? []) : []).map((c) => c.code))
	];
	const codes = [...new Set(named)].filter((c): c is string => !!c && c !== code && isCode(c));
	if (codes.length) {
		const rest = t.treatment === 'conditional' ? casesOf(t) : null;
		return other && rest ? rest : { kind: 'code', codes, other: !!rest };
	}
	if (!site && needsSeller(t)) return { kind: 'site' };
	if (t.treatment !== 'conditional') return null;
	const facts = Object.entries(t.neededFacts ?? {});
	if (facts.length) return { kind: 'facts', facts };
	return casesOf(t);
}

/** The sale's rate once a case is picked for every open tax, else null. An
 *  independent outcome already includes the settled taxes: count them once. */
export function pickedRate(t: Taxability, step: Step | null, picks: Picks): number | null {
	if (step?.kind !== 'cases') return null;
	const fixed = t.independent ? t.taxes.reduce((sum, g) => sum + (g.rate ?? 0), 0) : 0;
	let rate = fixed;
	for (const { tax, cases } of step.taxes) {
		const picked = cases.find((c) => c.index === picks[tax]);
		if (!picked) return null;
		rate += picked.rate - fixed;
	}
	return Math.round(rate * 1e6) / 1e6;
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** A tax in words: the parts it decides, or a separate tax by its key's last
 *  word ("IL:additional:x:0160001:restaurant" → "Separate restaurant tax"). */
export function taxName(g: Pick<TaxGroup, 'tax' | 'parts'>, parts: Part[]): string {
	if (g.parts.length) return g.parts.map((p) => parts.find((q) => q.code === p)?.name ?? p).join(', ');
	if (!separate(g.tax)) return g.tax;
	const key = g.tax.split(':').pop()!;
	return key === 'mpea' ? 'McCormick Place (MPEA) tax' : `Separate ${key.replaceAll('-', ' ')} tax`;
}

/** A case without the code the API puts before it. */
export function caseText(c: { when: string; code?: string }): string {
	const rest = /^any other kind of [a-z_.]+(?:: |$)(.*)$/is.exec(c.when);
	if (rest) return rest[1] || 'Any other kind';
	return c.code && c.when.startsWith(`${c.code}: `) ? `${codeName(c.code)}: ${c.when.slice(c.code.length + 2)}` : c.when;
}

/** "on_premises" → "On premises". */
export const valueName = (value: string | boolean | number) =>
	typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'number' ? String(value) : sentence(value.replaceAll('_', ' '));

/** "sale.sellerProvidesUtensils" → "Seller provides utensils". */
export const factName = (key: string) =>
	sentence(key.split('.').pop()!.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`));

/** The listed code a code sits directly under, to go back to. */
export function broader(code: string): string | null {
	for (let c = code; c.includes('.'); ) {
		c = c.slice(0, c.lastIndexOf('.'));
		if (isCode(c)) return c;
	}
	return null;
}
