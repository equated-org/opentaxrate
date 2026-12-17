/** The docs sidebar. The reference is one page, each endpoint's sections
 *  indented under it; each guide is its own page. An endpoint's entry is
 *  titled `METHOD /path` exactly as the OpenAPI document names it:
 *  src/api-schema.test.ts fails when a public route has no entry here. */
export type DocsLink = { href: string; title: string; links?: DocsLink[] };

export const DOCS_NAV: Array<{ title: string; links: DocsLink[] }> = [
	{
		title: 'API reference',
		links: [
			{ href: '/docs', title: 'Overview' },
			{
				href: '/docs#rate',
				title: 'GET /v1/rate',
				links: [
					{ href: '/docs#parameters', title: 'Parameters' },
					{ href: '/docs#response', title: 'Response' },
					{ href: '/docs#taxability', title: 'Taxability' },
					{ href: '/docs#facts', title: 'Sale facts' },
					{ href: '/docs#errors', title: 'Errors' }
				]
			},
			{ href: '/docs#products', title: 'GET /v1/products' },
			{ href: '/docs#product', title: 'GET /v1/products/{code}' },
			{ href: '/docs#coverage', title: 'GET /v1/coverage' },
			{ href: '/docs#openapi', title: 'GET /v1/openapi.json' }
		]
	},
	{
		title: 'Guides',
		links: [
			{ href: '/docs/codes', title: 'State codes and filing' },
			{ href: '/docs/taxability', title: 'Taxability codes' },
			{ href: '/docs/code-mapping', title: 'Code mapping' },
			{ href: '/docs/regions', title: 'Regional data' },
			{ href: '/docs/releases', title: 'Data releases' }
		]
	}
];
