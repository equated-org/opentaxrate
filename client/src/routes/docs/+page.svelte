<script lang="ts">
	import TaxabilityBeta from '$lib/TaxabilityBeta.svelte';
	import { GITHUB } from '$lib/examples';
	import RateTryIt from '$lib/docs/RateTryIt.svelte';
	import ProductTryIt from '$lib/docs/ProductTryIt.svelte';
	import TryIt from '$lib/docs/TryIt.svelte';

	const RESPONSE = `{
  "state": "WA",
  "rate": 0.1055,
  "stateRate": 0.065,
  "localRate": 0.0405,
  "byType": {
    "general": 0.1055,
    "generalInterstate": 0.1055,
    "foodDrug": 0.1055,
    "foodDrugInterstate": 0.1055
  },
  "parts": [
    { "kind": "state", "name": "Washington", "code": "45:53", "rate": 0.065, "byType": { "general": 0.065, ... }, "ids": {} },
    { "kind": "city", "name": "Seattle", "code": "01:63000", "rate": 0.0405, "byType": { "general": 0.0405, ... }, "ids": {} }
  ],
  "match": "street",
  "locationCode": "53-000-63000",
  "source": "Streamlined Sales Tax files WAB2027Q1DEC1 + WAR2027Q1DEC1, street match on 2026-12-18",
  "jurisdictions": "settled",
  "alternatives": [],
  "locationIds": { "Composite SER Code": "01726", "Location Code": "1726" },
  "zip4": "98122-4087",
  "reporting": {
    "agency": { "name": "Washington Department of Revenue", "url": "https://dor.wa.gov/taxes-rates/sales-use-tax-rates" },
    "form": "Combined Excise Tax Return",
    "notes": [],
    "locationKey": "Location Code"
  }
}`;

	const LINE = `GET /v1/rate?address=1410+E+Pine+St,+Seattle,+WA+98122`;
	const FIELDS = `GET /v1/rate?state=WA&street=1410+E+Pine+St&city=Seattle&zip=98122`;

	const TAX_LINE = `GET /v1/rate?address=488+14th+St,+Brooklyn,+NY+11215&date=2026-10-08&code=food.catering,food.grocery`;

	const TAX_RESPONSE = `{
  "state": "NY",
  "rate": 0.08875,
  "parts": [
    { "kind": "state", "name": "New York", "code": "45:36", "rate": 0.04, "ids": {} },
    { "kind": "county", "name": "Kings", "code": "00:047", "rate": 0.04875, "ids": {} }
  ],
  ...
  "taxability": {
    "food.catering": {
      "treatment": "taxable",
      "rate": 0.08875,
      "taxes": [
        {
          "tax": "NY",
          "name": "New York, Kings",
          "kind": "general",
          "parts": ["45:36", "00:047"],
          "treatment": "taxable",
          "rate": 0.08875,
          "rule": {
            "summary": "A caterer's entire charge for a customer's event is taxable, including food, beverages, staff, rentals, room charges and service charges, even when separately stated.",
            "from": "2019-04-08",
            "fromIs": "earliest_verified",
            "treatment": "taxable",
            "conditions": [],
            "citations": [
              { "title": "NY Tax Law §1105(d)", "url": "https://www.nysenate.gov/legislation/laws/TAX/1105", ... },
              {
                "title": "TB-ST-110 (issued April 8, 2019)",
                "url": "https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/caterers_and_catering_services.htm",
                ...
              },
              ...
            ]
          }
        }
      ]
    },
    "food.grocery": {
      "treatment": "not_taxed",
      "rate": 0,
      "taxes": [
        {
          "tax": "NY",
          "name": "New York, Kings",
          "kind": "general",
          "parts": ["45:36", "00:047"],
          "treatment": "exempt",
          "rate": 0,
          "rule": { "summary": "Unprepared food for home consumption sold by food stores is exempt from state and local sales tax under Tax Law §1115(a)(1).", ... }
        }
      ]
    }
  }
}`;

	const READ = `const t = answer.taxability[code];
if (t.rate !== null) charge(amount * t.rate);          // taxable, partial, not_taxed: unless a rule's conditions list an exception that fits
else if (t.treatment === 'conditional') ask(t.outcomes); // each case with its rate (one per tax when t.independent); send o.code where there is one
else sendElsewhere();                                   // not_researched: never use the general rate`;

	const ERROR = `{ "error": "This address is within 12 m of a city line ...", "code": "ADDRESS_NEEDS_CONFIRMATION" }`;

	// Sale facts, end to end: real answers (2026-12-18), trimmed.
	const FACTS_PRODUCT = `GET /v1/products/software.saas`;

	const FACTS_ASK = `curl -G "https://api.opentaxrate.com/v1/rate" \\
  --data-urlencode "address=100 N Holliday St, Baltimore, MD 21202" \\
  --data-urlencode "code=software.saas" \\
  --data-urlencode "include=facts"`;

	const FACTS_OPEN = `"taxability": {
  "software.saas": {
    "treatment": "conditional",
    "rate": null,
    "taxes": [
      { "tax": "MD", "name": "Maryland", "level": "state", "kind": "general", "parts": ["MD"], "treatment": "conditional", "rate": null, "rule": { ... } }
    ],
    "question": "How is the software used, and is it part of an integrated business-wide software system?",
    "outcomes": [
      {
        "when": "Bought for individual or other use outside an enterprise computer system",
        "rate": 0.06,
        "facts": { "enterpriseSystem": false },
        ...
      },
      {
        "when": "Bought solely for commercial use in an enterprise computer system",
        "rate": 0.03,
        "facts": { "use": "business", "enterpriseSystem": true },
        ...
      }
    ],
    "neededFacts": {
      "buyer.use": {
        "type": "enum",
        "values": ["personal", "business", "mixed"],
        "question": "Will the purchase be used only for personal purposes, only for business, or both?"
      },
      "item.enterpriseSystem": {
        "type": "boolean",
        "question": "Is the software part of an integrated business-wide software system?"
      }
    }
  }
}`;

	const FACTS_SEND = `curl -G "https://api.opentaxrate.com/v1/rate" \\
  --data-urlencode "address=100 N Holliday St, Baltimore, MD 21202" \\
  --data-urlencode "code=software.saas" \\
  --data-urlencode 'facts={"buyer":{"use":"business"},"item":{"enterpriseSystem":true}}'`;

	const FACTS_SETTLED = `"taxability": {
  "software.saas": {
    "treatment": "partial",
    "rate": 0.03,
    "taxes": [
      {
        "tax": "MD",
        "name": "Maryland",
        "level": "state",
        "kind": "general",
        "parts": ["MD"],
        "treatment": "special_rate",
        "rate": 0.03,
        "rule": { "summary": "SaaS is taxed at 6% as a digital product for individual use, and at 3% as a software publishing service when bought for use in an enterprise computer system.", ... }
      }
    ]
  }
}`;

	// Local answers, 2026-12-18, trimmed.
	const NOT_RESEARCHED_LINE = `GET /v1/rate?address=210+Capitol+Ave,+Hartford,+CT+06106&code=food.uncooked`;

	const NOT_RESEARCHED = `"taxability": {
  "food.uncooked": {
    "treatment": "not_researched",
    "rate": null,
    "taxes": [
      { "tax": "CT", "name": "Connecticut", "level": "state", "kind": "general", "parts": ["CT"], "treatment": "not_researched", "rate": null, "rule": null }
    ]
  }
}`;

	const NARROW_ASK = `GET /v1/rate?address=488+14th+St,+Brooklyn,+NY+11215&code=clothing`;

	const NARROW_OPEN = `"clothing": {
  "treatment": "conditional",
  "rate": null,
  "taxes": [
    { "tax": "NY", "name": "New York", "level": "state", "kind": "general", "parts": ["45:36"], "treatment": "conditional", "rate": null, "rule": { ... } },
    { "tax": "NY:local:00:047", "name": "Kings", "level": "county", "kind": "general", "parts": ["00:047"], "treatment": "conditional", "rate": null, "rule": { ... } }
  ],
  "outcomes": [
    { "when": "clothing.accessories: Things worn or carried with clothing ...", "rate": 0.08875, "code": "clothing.accessories", ... },
    ...
    { "when": "clothing.costume: A costume, for any age or size. Not a costume mask sold alone", "rate": 0.08875, "code": "clothing.costume", ... },
    { "when": "clothing.other: Everyday clothing ...: An item of clothing or footwear sold for less than $110 per item or pair", "rate": 0, "code": "clothing.other", ... },
    { "when": "clothing.other: Everyday clothing ...: An item of clothing or footwear sold for $110 or more per item or pair", "rate": 0.08875, "code": "clothing.other", ... }
  ]
}`;

	const NARROW_SEND = `GET /v1/rate?address=488+14th+St,+Brooklyn,+NY+11215&code=clothing.costume`;

	const NARROW_SETTLED = `"clothing.costume": {
  "treatment": "taxable",
  "rate": 0.08875,
  "taxes": [
    {
      "tax": "NY",
      "name": "New York",
      "level": "state",
      "kind": "general",
      "parts": ["45:36"],
      "treatment": "taxable",
      "rate": 0.04,
      "rule": { "summary": "Costumes are taxable in New York at any price: they are not exempt clothing.", ... }
    },
    {
      "tax": "NY:local:00:047",
      "name": "Kings",
      "level": "county",
      "kind": "general",
      "parts": ["00:047"],
      "treatment": "taxable",
      "rate": 0.04875,
      "rule": { "summary": "Costumes are taxable here at any price: the local clothing exemption covers only eligible clothing and footwear.", ... }
    }
  ]
}`;

	const PRICE_OPEN = `GET /v1/rate?address=1+City+Hall+Sq,+Boston,+MA+02201&code=clothing.other

"clothing.other": {
  "treatment": "conditional",
  "rate": null,
  "taxes": [
    {
      "tax": "MA",
      "name": "Massachusetts",
      "level": "state",
      "kind": "general",
      "parts": ["MA"],
      "treatment": "conditional",
      "rate": null,
      "rule": {
        "summary": "Massachusetts exempts the first $175 of the price of each item of clothing or footwear; only the part of an item's price above $175 is taxed. ...",
        "conditions": [
          { "when": "An item of clothing or footwear: the first $175 of its price is exempt and the part above $175 taxed (an item at $175 or less is wholly exempt)", "treatment": "taxable", "bands": [{ "above": 175 }], ... },
          ...
        ],
        ...
      }
    }
  ]
}`;

	const PRICE_SEND = `curl -G "https://api.opentaxrate.com/v1/rate" \\
  --data-urlencode "address=1 City Hall Sq, Boston, MA 02201" \\
  --data-urlencode "code=clothing.other" \\
  --data-urlencode 'facts={"item":{"unitPrice":200}}'`;

	const PRICE_SETTLED = `"clothing.other": {
  "treatment": "partial",
  "rate": 0.007813,
  "taxes": [
    {
      "tax": "MA",
      "name": "Massachusetts",
      "level": "state",
      "kind": "general",
      "parts": ["MA"],
      "treatment": "taxable",
      "rate": 0.007813,
      "share": 0.125,
      "fullRate": 0.0625,
      "rule": { ... }
    }
  ]
}`;

	const SELLER_SEND = `curl -G "https://api.opentaxrate.com/v1/rate" \\
  --data-urlencode "address=1 City Hall Sq, Boston, MA 02201" \\
  --data-urlencode "code=food.catering.other" \\
  --data-urlencode "site=seller"`;

	const SELLER_ASK = `"food.catering.other": {
  "treatment": "conditional",
  "rate": null,
  "taxes": [
    { "tax": "MA", "name": "Massachusetts", "level": "state", "kind": "general", "parts": ["MA"], "treatment": "taxable", "rate": 0.0625, "rule": { ... } },
    { "tax": "MA:additional:meals-2009-10-01", "name": "Boston local option meals excise", "kind": "additional", "parts": [], "treatment": "conditional", "rate": null, "rule": { ... } }
  ],
  "outcomes": [
    { "when": "The sale is made at a seller location inside Boston", "rate": 0.07, ... },
    { "when": "The sale is not made at a seller location inside Boston", "rate": 0.0625, ... }
  ]
}`;

	const SELLER_SETTLED = `"food.catering.other": {
  "treatment": "partial",
  "rate": 0.07,
  "taxes": [
    {
      "tax": "MA",
      "name": "Massachusetts",
      "level": "state",
      "kind": "general",
      "parts": ["MA"],
      "treatment": "taxable",
      "rate": 0.0625,
      "rule": { "summary": "Catering is a taxable sale of meals in Massachusetts (a caterer is a restaurant).", ... }
    },
    {
      "tax": "MA:additional:meals-2009-10-01",
      "name": "Boston local option meals excise",
      "kind": "additional",
      "parts": [],
      "treatment": "special_rate",
      "rate": 0.0075,
      "rule": { "summary": "The 0.75% local option meals excise in the cities and towns whose excise took effect 2009-10-01 ...", "rate": 0.0075, ... }
    }
  ]
}`;

	const PRODUCTS = `[
  { "code": "hygiene.child_diaper", "description": "Children's diapers.", "sstReference": 20011 },
  { "code": "hygiene.adult_diaper", "description": "Adult diapers.", "sstReference": 20012 },
  { "code": "goods.computer", "description": "Computer for personal use.", "sstReference": 30100 },
  ...
  {
    "code": "software.saas",
    "description": "Prewritten software the customer uses remotely, by subscription or access, without receiving a copy.",
    "sstReference": null
  },
  ...
  {
    "code": "nontaxable",
    "description": "Only a confirmed non-sale, never a way to claim an exemption or classify a fee. This bypasses all tax rules and returns zero.",
    "sstReference": null
  }
]`;

	const PRODUCT = `{
  "code": "software.saas",
  "description": "Prewritten software the customer uses remotely, by subscription or access, without receiving a copy.",
  "sstReference": null,
  "subcodes": [],
  "facts": {
    "buyer.use": {
      "type": "enum",
      "values": ["personal", "business", "mixed"],
      "question": "Will the purchase be used only for personal purposes, only for business, or both?"
    },
    "buyer.businessBuyer": { "type": "boolean", "question": "Is the purchaser a business?" },
    "item.enterpriseSystem": {
      "type": "boolean",
      "question": "Is the software part of an integrated business-wide software system?"
    },
    "item.primaryService": {
      "type": "enum",
      "values": ["data_processing_or_information", "other"],
      "question": "Is the main service processing data or providing information to the customer, or something else?"
    },
    "order.goodsShare": {
      "type": "number",
      "unit": "percent",
      "min": 0,
      "max": 100,
      "question": "What percent of the total charge is for goods, parts, software or digital products handed over to the buyer (0 if none)?"
    }
  },
  "mappings": {
    "streamlined": [{ "fit": "none", "note": "The Library defines prewritten software (30040) but has no reference for software used remotely." }],
    "stripe": [
      { "code": "txcd_10103000", "name": "Software as a service (SaaS) - personal use", "fit": "narrower", "safe": true, "facts": { "buyer.use": "personal" } },
      { "code": "txcd_10103001", "name": "Software as a service (SaaS) - business use", "fit": "narrower", "safe": true, "facts": { "buyer.use": "business" } }
    ],
    "taxjar": [
      { "code": "30070", "name": "Software as a Service", "fit": "exact", "safe": true },
      { "code": "81162000A0000", "name": "Cloud-based software as a service (SaaS)", "fit": "exact", "safe": true },
      ...
    ],
    "avalara": [
      {
        "code": "SW054000",
        "name": "Cloud services / software as a service (saas) / service agreement / individual use",
        "fit": "narrower",
        "safe": true,
        "facts": { "buyer.use": "personal" }
      },
      {
        "code": "SW054003",
        "name": "Cloud services / software as a service (saas) / service agreement / business use",
        "fit": "narrower",
        "safe": true,
        "facts": { "buyer.use": "business" }
      },
      ...
    ]
  }
}`;

	const PRODUCTS_FROM = `GET /v1/products?from=taxjar:20010

[
  {
    "code": "clothing",
    "description": "...",
    "sstReference": null,
    "match": { "catalog": "taxjar", "code": "20010", "name": "Clothing", "fit": "narrower", "note": "General clothing, without accessories or gear." }
  },
  {
    "code": "clothing.other",
    "description": "...",
    "sstReference": null,
    "match": { "catalog": "taxjar", "code": "20010", "name": "Clothing", "fit": "broader", "note": "Any size; ours is adult sizes (baby and children's sizes have codes of their own)." }
  }
]

GET /v1/products?from=stripe:txcd_10103001

[
  {
    "code": "software.saas",
    "description": "Prewritten software the customer uses remotely, by subscription or access, without receiving a copy.",
    "sstReference": null,
    "match": {
      "catalog": "stripe",
      "code": "txcd_10103001",
      "name": "Software as a service (SaaS) - business use",
      "fit": "narrower",
      "safe": true,
      "facts": { "buyer.use": "business" }
    }
  }
]`;

	const PRODUCT_SST = `GET /v1/products/sst.53010

{ "code": "sst.53010", "description": "Mobility aids, no prescription.", "sstReference": 53010, "subcodes": [], "facts": {},
  "mappings": { "streamlined": [], "stripe": [], "taxjar": [], "avalara": [] } }`;

	const PRODUCT_ERROR = `{ "code": "BAD_REQUEST", "error": "Unknown product code." }`;
</script>

<svelte:head>
	<title>API reference · OpenTaxRate Docs</title>
	<meta name="description" content="The OpenTaxRate API: look up the sales tax rate at a US address, split into the taxes that make it up." />
</svelte:head>

<h1 id="intro">API reference</h1>
<p class="lead">
	One call gives the sales tax rate at a US street address, split into the state, county, city and district taxes that make it
	up. Every answer comes from the state's own published data; when that can't place an address in one rate, the API refuses
	with the reason instead of guessing.
</p>

<table>
	<tbody>
		<tr><td>Base URL</td><td><code>https://api.opentaxrate.com</code></td></tr>
		<tr>
			<td>Auth</td>
			<td>
				<code>Authorization: Bearer &lt;key&gt;</code> or <code>x-api-key: &lt;key&gt;</code>. Create keys in the
				<a class="link" href="/dashboard/keys">dashboard</a>; lookups are paid from your credit (<a class="link" href="/pricing">pricing</a>), 300 a minute per key.
			</td>
		</tr>
		<tr>
			<td>Without a key</td>
			<td>
				Free, 10 lookups a minute and 300 a day per IP address. Addresses are placed only by the geocoders we host
				(Pelias and Photon, built from open address data). When neither can place one, the API answers only if its whole
				ZIP has one rate, and declines otherwise.
			</td>
		</tr>
		<tr>
			<td>With a key</td>
			<td>
				The same data and rules, plus commercial geocoders as further witnesses, so fewer addresses are declined or
				answered from the ZIP alone.
			</td>
		</tr>
		<tr><td>Rates</td><td>Decimals: <code>0.1055</code> is 10.55%.</td></tr>
		<tr>
			<td>OpenAPI</td>
			<td>
				<a class="link" href="https://api.opentaxrate.com/v1/openapi.json" target="_blank" rel="noopener"
					><code>/v1/openapi.json</code></a
				>, for generating a client or importing into Postman. <a class="link" href="#openapi">More</a>.
			</td>
		</tr>
		<tr>
			<td>Endpoints</td>
			<td>
				<a class="link" href="#rate"><code>GET /v1/rate</code></a> (charged with a key, limited without one);
				<a class="link" href="#products"><code>GET /v1/products</code></a>,
				<a class="link" href="#product"><code>GET /v1/products/{'{code}'}</code></a>,
				<a class="link" href="#coverage"><code>GET /v1/coverage</code></a> and
				<a class="link" href="#openapi"><code>GET /v1/openapi.json</code></a>, free.
			</td>
		</tr>
	</tbody>
</table>

<h2 id="rate">GET /v1/rate</h2>
<p>The rate at an address on a given day.</p>
<RateTryIt />

<h3 id="parameters">Parameters</h3>
<p>Give the address one of two ways. Both answer the same; with both, the fields win over the line.</p>
<pre><code>{LINE}</code></pre>
<pre><code>{FIELDS}</code></pre>
<table>
	<thead><tr><th>Name</th><th>Description</th></tr></thead>
	<tbody>
		<tr class="group"><td colspan="2">As one line</td></tr>
		<tr>
			<td><code>address</code></td>
			<td>
				The whole address: <code>1410 E Pine St, Seattle, WA 98122</code>. Commas are optional; the state can be a code or its name;
				the ZIP is optional. A line that can't be read is a 400 saying what's missing.
			</td>
		</tr>
		<tr class="group"><td colspan="2">Or as fields</td></tr>
		<tr><td><code>state</code></td><td>Two-letter state code. Required without <code>address</code>.</td></tr>
		<tr><td><code>street</code></td><td>House number and street, e.g. <code>1410 E Pine St</code>.</td></tr>
		<tr><td><code>city</code></td><td>City name.</td></tr>
		<tr><td><code>zip</code></td><td>Five digits or ZIP+4. Recommended in either form: without it the address is geocoded, and a few more are refused.</td></tr>
		<tr class="group"><td colspan="2">Either way</td></tr>
		<tr><td><code>date</code></td><td><code>YYYY-MM-DD</code>; today at the address when absent. A future date uses the rates published so far.</td></tr>
		<tr>
			<td><code>code</code></td>
			<td>
				What was sold, one or more <a class="link" href="/docs/taxability">taxability codes</a> separated by commas:
				<code>food.catering,food.grocery</code>. Adds <a class="link" href="#taxability"><code>taxability</code></a>, one entry
				per code. An unknown code is a 400 listing the valid ones.
			</td>
		</tr>
		<tr>
			<td><code>describe</code></td>
			<td>
				What was sold in plain words, one item, up to 200 characters: <code>hot rotisserie chicken</code>. Alone, it adds one
				<code>taxability</code> entry keyed by the text; beside one <code>code</code>, the code answers and the text settles the
				rules' cases. A model only picks among the codes and the rules' own cases; the rules decide, and a case that turns on an amount or a count of units stays open. See
				<a class="link" href="/docs/taxability#describe">Describing the sale</a>. Beside two or more codes it is a 400. Needs an API key: without one it is a 403 (<code>KEY_REQUIRED</code>).
			</td>
		</tr>
		<tr>
			<td><code>facts</code></td>
			<td>
				What you know about the sale, as a JSON object, for exactly one <code>code</code> and without <code>describe</code>:
				<code>{'{"buyer":{"use":"business"},"item":{"enterpriseSystem":true}}'}</code>. Group fields under <code>item</code>,
				<code>sale</code>, <code>buyer</code> or <code>order</code>, or send them flat (<code>{'{"use":"business"}'}</code>); leave out
				what you don't know. A field is a yes or no, one of a list of values, or a number: send the amount itself
				(<code>{'{"sale":{"sellerType":"restaurant","sellerPreparedFoodShare":80}}'}</code> for a restaurant whose sales are 80%
				prepared food), and each place's rule compares it with its own threshold. A code's facts are listed by <a class="link" href="#product"><code>/v1/products/{'{code}'}</code></a>.
				An unknown field, a bad value, or facts beside several codes or <code>describe</code> is a 400. Facts are read only
				from <code>facts</code>: a separate parameter such as <code>unitPrice=200</code> is ignored. See
				<a class="link" href="#facts">Sale facts</a>.
			</td>
		</tr>
		<tr>
			<td><code>site</code></td>
			<td>
				<code>seller</code>: the address is the seller's premises, as for a sale over the counter. Some taxes apply by where the
				seller is rather than the buyer (Chicago's additional restaurant tax, Massachusetts' local meals excise), and are settled
				only then; without it, the address is where the buyer receives the sale, and such a tax becomes a question about where the
				sale is made. See <a class="link" href="#separate">Separate local taxes</a>.
			</td>
		</tr>
		<tr>
			<td><code>detail</code></td>
			<td>
				<code>full</code> (the default): the whole answer, with rule citations. <code>rules</code>: the same without
				<code>rule.citations</code>. <code>summary</code>: only <code>state</code>, <code>rate</code>, <code>stateRate</code>,
				<code>localRate</code> and, per code, <code>treatment</code>, <code>rate</code>, <code>amounts</code>,
				<code>neededFacts</code> and each tax's <code>tax</code>, <code>rate</code> and <code>amount</code>. What
				<code>include</code> asks for is added at every level.
			</td>
		</tr>
		<tr>
			<td><code>include</code></td>
			<td>
				<code>trace</code> adds placement evidence; <code>regions</code> adds
				<a class="link" href="/docs/regions">regional data</a>; <code>facts</code> adds <code>neededFacts</code> to each
				conditional <code>taxability</code> entry. Combine as <code>trace,regions</code>. Other values are ignored.
			</td>
		</tr>
	</tbody>
</table>

<h3 id="response">Response</h3>
<pre><code>{RESPONSE}</code></pre>
<table>
	<thead><tr><th>Field</th><th>Description</th></tr></thead>
	<tbody>
		<tr><td><code>rate</code></td><td>The general rate: the combined rate on a general sale of goods. It isn't the rate on any particular kind of sale; with <code>code</code>, each sale's own rate is <code>taxability[code].rate</code>.</td></tr>
		<tr><td><code>stateRate</code>, <code>localRate</code></td><td>The state's part, and everything else.</td></tr>
		<tr>
			<td><code>byType</code></td>
			<td>
				The address's rate tables by type of sale, as the state's files publish them: <code>general</code>,
				<code>generalInterstate</code>, <code>foodDrug</code> (a state's food rate) and <code>foodDrugInterstate</code>;
				<code>null</code> where the state publishes none. They are not this sale's taxability: Seattle's <code>foodDrug</code> is
				10.55% though groceries are exempt there. For what a sale is taxed, send <code>code</code> and read
				<code>taxability[code].rate</code>.
			</td>
		</tr>
		<tr><td><code>parts</code></td><td>Each tax adding up to <code>rate</code>: <code>kind</code> (<code>state</code>, <code>county</code>, <code>city</code>, <code>district</code>), <code>name</code>, <code>code</code> (the publisher's type and code, e.g. <code>01:63000</code>), <code>rate</code>, <code>byType</code>, <code>classRates</code> (the part's own rate on restaurant meals or groceries where its state's table rates them apart, as Arizona's cities do; absent otherwise, never the general rate in its place), <code>classCases</code> (where that rate turns on a fact the address doesn't settle, each case and its rate: an Illinois Metro East location's grocery rate, for a retailer liable for the district's tax or not; a sale taxed at it is then conditional on the cases) and <code>ids</code>.</td></tr>
		<tr>
			<td><code>match</code></td>
			<td>
				How the address was placed: <code>statewide</code>, <code>street</code>, <code>zip4</code>, <code>zip5</code>, <code>map</code>
				(geocoded into outlines), <code>zip_area</code> (the whole ZIP has one rate) or <code>authority</code> (the state's own lookup).
			</td>
		</tr>
		<tr><td><code>locationCode</code></td><td>Our identifier for the combination of taxes. Not a filing code.</td></tr>
		<tr>
			<td><code>jurisdictions</code>, <code>alternatives</code></td>
			<td>
				Whether <code>parts</code> name the jurisdictions the tax is paid to. The rate is settled either way; <code>uncertain</code> where
				the address could be in another combination of jurisdictions with the same total, each listed in <code>alternatives</code>
				as <code>{"{ locationCode, parts }"}</code>, or the state's own lookup gave one local part for every local tax.
			</td>
		</tr>
		<tr><td><code>locationIds</code>, <code>parts[].ids</code></td><td>The state's own codes, as published. See <a class="link" href="/docs/codes">State codes and filing</a>.</td></tr>
		<tr><td><code>zip4</code></td><td>The address's ZIP+4 where a Streamlined state's files give it; else <code>null</code>.</td></tr>
		<tr><td><code>source</code></td><td>The files or service the rate came from, and the date. See <a class="link" href="#old-files">why some source files are old</a>.</td></tr>
		<tr><td><code>ratesAsOf</code></td><td>Only for a future date: the day this state's rates were last loaded. A change published since isn't in the answer. <code>null</code> where we keep the rate table by hand.</td></tr>
		<tr><td><code>reporting</code></td><td>The agency, return, and any local filing; <code>locationKey</code> names the <code>locationIds</code> key the return files under. See <a class="link" href="/docs/codes#reporting">Reporting</a>.</td></tr>
		<tr><td><code>taxability</code></td><td>With <code>code</code>: how each code asked is taxed here, keyed by the code. With <code>describe</code> and no code: one entry keyed by the text as sent. See <a class="link" href="#taxability">Taxability</a>.</td></tr>
		<tr><td><code>regions</code></td><td>With <code>include=regions</code>. See <a class="link" href="/docs/regions">Regional data</a>.</td></tr>
		<tr>
			<td><code>trace</code></td>
			<td>
				With <code>include=trace</code>, how the address was placed: every geocoder's point (<code>geocoders</code>), the
				<code>point</code> used and its margin, the <code>outlines</code> it was tested against, and the street <code>range</code>
				that decided, when one did. It never changes the answer; on a 422 it comes with the error.
			</td>
		</tr>
	</tbody>
</table>

<h3 id="old-files">Why some source files are old</h3>
<p>
	A state publishes a new rate file only when a rate or a boundary changes. A state with one rate everywhere and no local sales
	taxes may go years without one: Kentucky's 6% is the same at every address, so its Streamlined files from 2012 and 2013
	(<code>KYR2012Q4Aug13</code>, <code>KYB2013Q2MAR13</code>) are still the current ones. The date in a file's name is when the
	state published it, not when OpenTaxRate last checked for a newer one.
</p>

<h3 id="taxability">Taxability <TaxabilityBeta /></h3>
<p>Check the cited rules before collecting tax.</p>
<p>
	Name what was sold with <code>code</code> and the answer says whether that sale is taxed at the address on the date, at what
	rate, and the government page that says so. The general <code>rate</code> and <code>parts</code> don't change. Rules are
	researched for every state, DC, and every Canadian province and territory; a code without a rule in that place answers
	<code>not_researched</code>. See <a class="link" href="/docs/taxability">Taxability codes</a> for the
	codes and what each covers.
</p>
<pre><code>{TAX_LINE}</code></pre>
<pre><code>{TAX_RESPONSE}</code></pre>
<p>Read each entry in three lines. When <code>rate</code> is <code>null</code>, never charge the general rate instead.</p>
<pre><code>{READ}</code></pre>
<p id="not-researched">
	<code>not_researched</code> means no rule for this code at this place and date has been researched. It says nothing about
	whether the sale is taxed: don't substitute the general <code>rate</code>, the state's rate or 0. Connecticut has no
	researched rule for uncooked assembled food:
</p>
<pre><code>{NOT_RESEARCHED_LINE}</code></pre>
<pre><code>{NOT_RESEARCHED}</code></pre>
<table>
	<thead><tr><th>Field</th><th>Description</th></tr></thead>
	<tbody>
		<tr>
			<td><code>treatment</code></td>
			<td>
				The sale as a whole: <code>taxable</code> (every part at its rate), <code>partial</code> (some parts, or a reduced rate),
				<code>not_taxed</code> (no part), <code>conditional</code> (it turns on facts the code doesn't fix) or
				<code>not_researched</code> (a part has no researched rule for this code on this date).
			</td>
		</tr>
		<tr><td><code>rate</code></td><td>The combined rate to charge on this sale, unless the rules' <code>conditions</code> list an exception that fits it (e.g. Kentucky's grandfathered fixed-price contracts); <code>null</code> exactly when <code>conditional</code> or <code>not_researched</code>.</td></tr>
		<tr><td><code>taxes[].tax</code></td><td>What the rule covers: a state (every part there), its local parts (<code>CO:local</code>), one local part, named by its code in <code>parts</code>, where that city or county sets its own taxability or rate (<code>CO:local:01:ttr17</code>, Denver's city tax), the state part with the local taxes the state administers but not a self-collected home-rule city's (<code>CO:administered</code>), <code>CA:GST/HST</code>, a province's HST change (<code>ON/CA:HST</code>), a provincial tax (<code>BC:PST</code>), or <code>*</code> for a <code>nontaxable</code> line.</td></tr>
		<tr>
			<td><code>taxes[].name</code></td>
			<td>
				What a person would call the tax, for display: the names of the parts it decides (<code>New York, Kings</code>), or a
				separate tax's name. Until a separate tax's name is stored, it is the area the tax is mapped to as the published list
				describes it, which can name a group of places (Massachusetts lists its local meals excise by start date). Absent where
				nothing names it. Key on <code>tax</code>, never on <code>name</code>.
			</td>
		</tr>
		<tr><td><code>taxes[].level</code></td><td><code>state</code>, <code>county</code>, <code>city</code> or <code>district</code>: the level of every part the entry decides, or of the part a separate tax is keyed to. Absent where the parts differ in level or nothing records it.</td></tr>
		<tr><td><code>taxes[].kind</code></td><td><code>general</code>: parts of the address's sales tax rate. <code>additional</code>: a separate tax charged beside it (a local meals, lodging or rental tax), with its own rate and an empty <code>parts</code>.</td></tr>
		<tr><td><code>taxes[].parts</code></td><td>The <code>code</code>s of the answer's parts this rule decides; together the entries cover every part once.</td></tr>
		<tr>
			<td><code>taxes[].treatment</code></td>
			<td>
				The legal treatment: <code>taxable</code>, <code>special_rate</code> (a rate of its own, such as a separate tax's
				0.75%), <code>exempt</code>, <code>zero_rated</code>, <code>conditional</code>, <code>not_a_sale</code> or
				<code>not_researched</code>. Exempt and zero-rated both mean no tax, but a Canadian return
				reports them on different lines.
			</td>
		</tr>
		<tr><td><code>taxes[].rate</code></td><td>What these parts add to the sale's rate; <code>null</code> when conditional or not researched.</td></tr>
		<tr>
			<td><code>taxes[].share</code>, <code>taxes[].fullRate</code></td>
			<td>
				Where <code>rate</code> is on only a share of the charge (<code>rule.base</code>, or a price band settled by
				<code>item.unitPrice</code>): that share, and the rate charged on it. The tax is exactly price × <code>share</code> ×
				<code>fullRate</code>; <code>rate</code> is that rounded to six places. Massachusetts clothing at $200 is taxed above $175:
				<code>share</code> 0.125, <code>fullRate</code> 0.0625, $1.5625 (<code>rate</code> 0.007813). Absent where the whole charge is
				taxed.
			</td>
		</tr>
		<tr><td><code>taxes[].rule</code></td><td>The rule that decided them; <code>null</code> only when not researched.</td></tr>
		<tr>
			<td><code>rule.from</code>, <code>rule.to</code>, <code>rule.fromIs</code></td>
			<td>
				The days the rule answers for; no <code>to</code> means still in force. <code>effective</code>: <code>from</code> is the day
				it took effect. <code>earliest_verified</code>: it's likely older, but earlier dates aren't researched and answer
				<code>not_researched</code>.
			</td>
		</tr>
		<tr><td><code>rule.summary</code>, <code>rule.treatment</code></td><td>The rule in one sentence, and what it decides.</td></tr>
		<tr>
			<td><code>rule.base</code></td>
			<td>
				Where the law taxes only a share of the charge, that share (<code>0 &lt; base &lt; 1</code>): Texas taxes 80% of a SaaS or
				data processing charge, <code>0.8</code>. Every rate in the answer already applies it, on the whole charge (6.6% of the
				price where the general rate is 8.25%), so don't reduce the amount as well. Absent: the whole charge is taxed.
			</td>
		</tr>
		<tr>
			<td><code>rule.rateClass</code></td>
			<td>
				On a <code>special_rate</code> rule in place of <code>rate</code>: each part is taxed at its own rate for this class,
				the matching key in <code>classRates</code> (for example, <code>restaurant</code> or <code>grocery</code>). Dine-in food in Glendale, Arizona is taxed at
				the city's 3.9% restaurant rate, 10.2% in all, against 9.2% on a general sale. A part with no rate for the class is not researched.
			</td>
		</tr>
		<tr><td><code>rule.conditions</code></td><td>For a conditional rule, each fact the outcome turns on: <code>{'{ when, treatment, rate?, rateClass?, base?, code? }'}</code>; <code>base</code> is the share taxed in that case, <code>code</code> the narrower code that case is. For a settled one, its exceptions: the rule's <code>rate</code> holds unless one of them fits the sale.</td></tr>
		<tr>
			<td><code>outcomes</code></td>
			<td>
				Only when <code>conditional</code>: each case with the sale's combined rate, <code>{'{ when, rate, code?, tax? }'}</code>.
				Where <code>code</code> is set, sending that code instead settles the answer at that rate. Where several taxes are
				undecided, their cases are combined only where they describe the same sale (stated in the same words, or the same
				narrower code), never a case of one with a contradicting case of the other.
			</td>
		</tr>
		<tr>
			<td><code>independent</code></td>
			<td>
				<code>true</code> where several taxes are undecided and their cases don't pair up: the taxes turn on their facts
				independently; combine one case per tax. Each outcome is then one tax's case, named in its <code>tax</code>, at that case's
				rate for its tax plus the settled taxes'. The sale's rate is the settled taxes' plus each chosen case's own share. See
				<a class="link" href="/docs/taxability#outcomes">Outcomes</a>.
			</td>
		</tr>
		<tr>
			<td><code>combined</code></td>
			<td>
				With <code>independent</code>: each total the whole sale can come to, highest first,
				<code>{'{ rate, amounts?, cases: [{ tax, when }] }'}</code>. A total holds where one of the <code>when</code> cases of every
				listed tax does. Absent where the cases can't be checked against each other or there are over 24 totals; combine
				<code>outcomes</code> then.
			</td>
		</tr>
		<tr>
			<td><code>outcomes[].facts</code>, <code>anyOf</code></td>
			<td>
				The facts that make a case: send them as <code>facts</code> to settle it. <code>anyOf</code> lists alternative sets; send
				the one that fits the sale. A number shows as the range it must fall in
				(<code>{'{"sellerPreparedFoodShare":{"gt":50}}'}</code>, with <code>lt</code>, <code>lte</code>, <code>gt</code> or
				<code>gte</code>): send the sale's own number, such as 80, not the range. For <code>{'{"absent":true}'}</code>, omit the field. <code>id</code> and <code>label</code> are for display.
			</td>
		</tr>
		<tr><td><code>question</code></td><td>Where one choice among the outcomes settles the sale, the question to ask.</td></tr>
		<tr>
			<td><code>neededFacts</code></td>
			<td>
				With <code>include=facts</code>, on a conditional entry: the facts the remaining outcomes turn on, keyed
				<code>group.field</code>, each with its <code>question</code> and <code>type</code>: <code>boolean</code>,
				<code>enum</code> with its <code>values</code>, or <code>number</code> with its <code>unit</code>, <code>min</code> and
				<code>max</code>. One outcome may need only some of them. See <a class="link" href="#facts">Sale facts</a>.
			</td>
		</tr>
		<tr>
			<td><code>needs</code>, <code>unresearched</code></td>
			<td>
				Only with <code>describe</code>, on a conditional entry: the facts a description can't settle (an amount, the seller's
				license, <code>one_item</code> when the text names several items), and those the address settles but the rules haven't
				researched for the place.
			</td>
		</tr>
		<tr>
			<td><code>matrix</code></td>
			<td>
				For an unresolved entry, the state's Streamlined taxability matrix mark (<code>taxable</code>, <code>exempt</code> or
				<code>unspecified</code>) with its <code>reference</code>, <code>version</code> and <code>url</code>. Evidence only: a mark can
				have exceptions and never sets a rate.
			</td>
		</tr>
		<tr>
			<td><code>interpreted</code></td>
			<td>
				Only with <code>describe</code>: how the text was read. <code>code</code> is the code it points to (with the model's
				<code>confidence</code>), <code>null</code> with <code>candidates</code> when it could be several;
				<code>conditions</code> lists the rules' cases the text settled, one per tax; <code>mismatch</code> is <code>true</code>
				when the text points away from the code sent (the code still answers); <code>unestablished</code> lists codes the model
				leaned to whose defining fact the text doesn't state; <code>items</code> is <code>true</code> when the text names several
				items; <code>unavailable</code> is <code>true</code> when the text couldn't be read, and the entry answers as without it. See
				<a class="link" href="/docs/taxability#describe">Describing the sale</a>.
			</td>
		</tr>
		<tr><td><code>rule.citations</code></td><td>The official pages the rule was read from: <code>title</code>, <code>url</code> (the page as published), the <code>quote</code> the rule rests on, and <code>archived</code>: OpenTaxRate's copy of the page that shows the quote, opening at the sentence, pinned to its <code>sha256</code>. Link to <code>archived</code>; it names the original too.</td></tr>
	</tbody>
</table>

<p>
	Moving from Stripe Tax or Avalara? <a class="link" href="/docs/code-mapping#treatments">Code mapping</a> has a table of how these
	treatments read against Stripe's <code>taxability_reason</code> and Avalara's taxable and exempt amounts.
</p>

<h3 id="settle">Settling a conditional answer</h3>
<p>
	A <code>conditional</code> answer has no rate yet. It settles in one of two ways: send a narrower code where the outcomes name
	one, or send what you know about the sale as <a class="link" href="#facts"><code>facts</code></a>. In Brooklyn, clothing is
	conditional because the rate depends on the kind of clothing and, for some kinds, the price:
</p>
<pre><code>{NARROW_ASK}</code></pre>
<pre><code>{NARROW_OPEN}</code></pre>
<p>Each outcome with a <code>code</code> is settled by sending that code instead. A costume is taxed by both parts:</p>
<pre><code>{NARROW_SEND}</code></pre>
<pre><code>{NARROW_SETTLED}</code></pre>
<p>
	Where the outcomes give no code, or the code's own answer is still conditional (everyday clothing in New York turns on the
	$110 price), settle it with facts.
</p>

<h3 id="facts">Sale facts</h3>
<p>
	Some rules turn on a fact about the sale, not the place: who buys it, or how it's used. Such an answer is
	<code>conditional</code>, with a <code>null</code> rate. Send what you know as <code>facts</code> and it settles. Maryland
	taxes SaaS at 6%, or at 3% when bought for commercial use in an enterprise computer system:
</p>
<p>1. Ask <a class="link" href="#product"><code>/v1/products/{'{code}'}</code></a> which facts the code's rules use, anywhere.</p>
<pre><code>{FACTS_PRODUCT}</code></pre>
<p>
	2. Look the sale up with <code>include=facts</code>. The entry lists its outcomes, each with the facts that make it, and in
	<code>neededFacts</code> the questions still open here.
</p>
<pre><code>{FACTS_ASK}</code></pre>
<pre><code>{FACTS_OPEN}</code></pre>
<p>
	3. Send the answers as <code>facts</code>, nested as <code>neededFacts</code> names them or flat as an outcome's
	<code>facts</code> are. The entry is settled: one rate, from the rule's 3% case.
</p>
<pre><code>{FACTS_SEND}</code></pre>
<pre><code>{FACTS_SETTLED}</code></pre>
<p>
	A fact left out stays unknown, and an entry that still turns on it stays conditional.
</p>
<h4 id="chicago-meals">Chicago meal examples</h4>
<p>
	For a hot meal (<code>food.prepared.hot</code>), use the seller’s location and send the facts you know.
	These examples assume a seller inside the Metropolitan Pier and Exposition Authority (MPEA) district.
	The district charge is one part of the total.
</p>
<p>A customer eats at a restaurant. The MPEA charge is 1%.</p>
<pre><code>{'{"sale":{"sellerType":"restaurant","consumption":"on_premises"}}'}</code></pre>
<p>
	A grocery store sells a hot meal to go. Prepared food makes up exactly 50% of receipts, with no other qualifying
	drink sales. The MPEA charge is zero.
</p>
<pre><code>{'{"sale":{"sellerType":"grocery","consumption":"off_premises","sellerPreparedFoodShare":50}}'}</code></pre>
<p>
	<a class="link" href="https://tax.illinois.gov/research/taxinformation/sales/mpea.html">Illinois’s rule</a>
	counts qualifying beverage receipts too. Use <code>sellerPreparedFoodShare</code> only for the actual prepared-food
	share. If drinks change which side of 50% the seller falls on, verify the charge separately. A restaurant at
	exactly 50% can still return <code>null</code> for takeout. The API cannot describe a qualifying boat trip.
</p>
<p id="price">
	A price works the same way. Massachusetts taxes only the part of an item of clothing's price above $175. Without the price the
	answer is conditional, and the rule's case shows the price band it taxes:
</p>
<pre><code>{PRICE_OPEN}</code></pre>
<p>Send the item's price as <code>item.unitPrice</code>, in dollars:</p>
<pre><code>{PRICE_SEND}</code></pre>
<pre><code>{PRICE_SETTLED}</code></pre>
<p>
	Only $25 of the $200 is taxed, so <code>share</code> is 0.125 and <code>fullRate</code> is the 6.25% charged on that share.
	The exact tax is price × <code>share</code> × <code>fullRate</code>: $200 × 0.125 × 0.0625 = $1.5625.
	<code>rate</code> is the same product rounded to six places (0.007813); multiplying the price by it gives $1.5626, so use
	<code>share</code> and <code>fullRate</code> where they are present.
</p>

<h3 id="separate">Separate local taxes</h3>
<p>
	Some places charge a tax of their own beside the sales tax, such as a local meals, lodging or rental tax. It comes as its
	own entry in <code>taxes</code>, with <code>kind</code> <code>additional</code>, an empty <code>parts</code> and its own
	<code>rate</code>, which the entry's <code>rate</code> includes. Many apply where the seller is, so they are settled only with
	<code>site=seller</code>; a few apply where the buyer receives the sale (Wisconsin's premier resort area taxes) and are
	settled from the address alone. Boston charges the Massachusetts local option meals excise, 0.75% on top of the state's 6.25%:
</p>
<pre><code>{SELLER_SEND}</code></pre>
<pre><code>{SELLER_SETTLED}</code></pre>
<p>
	Without <code>site=seller</code> the address isn't known to be the seller's, so a meals excise that could apply there is
	<code>conditional</code> and the entry asks where the sale is made, with the rate of each case:
</p>
<pre><code>{SELLER_ASK}</code></pre>
<p>
	Send <code>site=seller</code> when the sale is made at that address. The
	<code>name</code> of a separate tax is for display and can be long (the published area description lists every town in the
	group); key on <code>tax</code>.
</p>

<h3 id="errors">Errors</h3>
<pre><code>{ERROR}</code></pre>
<table>
	<thead><tr><th>Status</th><th>Code</th><th>Meaning</th></tr></thead>
	<tbody>
		<tr><td>400</td><td><code>BAD_REQUEST</code></td><td>A parameter failed validation, or <code>address</code> couldn't be read; the message says what's missing.</td></tr>
		<tr><td>401</td><td><code>INVALID_API_KEY</code></td><td>The key isn't one we issued.</td></tr>
		<tr><td>402</td><td><code>NO_CREDITS</code></td><td>The key's credit doesn't cover the lookup.</td></tr>
		<tr><td>403</td><td><code>KEY_REQUIRED</code></td><td><code>describe</code> was sent without an API key.</td></tr>
		<tr><td>422</td><td><code>ADDRESS_NEEDS_CONFIRMATION</code></td><td>The data can't place the address in one rate; the message says why.</td></tr>
		<tr><td>422</td><td><code>UNSUPPORTED_STATE</code></td><td>No rates for this state yet.</td></tr>
		<tr><td>429</td><td><code>RATE_LIMITED</code>, <code>KEY_LIMITED</code></td><td>Too many lookups; wait the <code>Retry-After</code> seconds.</td></tr>
		<tr><td>502</td><td><code>UPSTREAM_UNAVAILABLE</code></td><td>A state's data isn't loaded, or its service is down.</td></tr>
		<tr><td>504</td><td><code>UPSTREAM_TIMEOUT</code></td><td>A state's service timed out.</td></tr>
	</tbody>
</table>

<h2 id="products">GET /v1/products</h2>
<p>
	The product codes you can send as <code>code</code>: the named codes, each with its description and the Streamlined
	product reference it matches exactly (<code>sstReference</code>, <code>null</code> where none does). Streamlined
	<code>sst.NNNNN</code> codes are accepted too wherever a code is, but aren't listed. Not charged, and not counted against the
	lookup limits. See <a class="link" href="/docs/taxability">Taxability codes</a> for what each covers.
</p>
<TryIt path="/v1/products" />
<pre><code>{PRODUCTS}</code></pre>
<table>
	<thead><tr><th>Name</th><th>Description</th></tr></thead>
	<tbody>
		<tr>
			<td><code>from</code></td>
			<td>
				Optional. A code from another catalog, as <code>catalog:code</code>: <code>streamlined</code>, <code>stripe</code>,
				<code>taxjar</code> or <code>avalara</code> (<code>stripe:txcd_10103001</code>; Stripe's <code>txcd_</code> prefix and
				letter case are optional). Lists only the codes here it maps to, closest first, each with its <code>match</code>; an
				empty list when it maps to none. The rate lookup takes only codes from this list: a vendor's code sent as
					<code>code</code> on <code>/v1/rate</code> is a 400, so translate first, and send the <code>match</code>'s
					<code>facts</code> with our code.
				<a class="link" href="/docs/code-mapping">Code mapping</a> has every mapping.
			</td>
		</tr>
	</tbody>
</table>
<pre><code>{PRODUCTS_FROM}</code></pre>
<table>
	<thead><tr><th>Field</th><th>Description</th></tr></thead>
	<tbody>
		<tr><td><code>code</code></td><td>The code, as <code>code</code> takes it.</td></tr>
		<tr><td><code>description</code></td><td>What it covers.</td></tr>
		<tr><td><code>sstReference</code></td><td>The Streamlined product reference that is exactly this code; <code>null</code> where none is.</td></tr>
		<tr>
			<td><code>match</code></td>
			<td>
				With <code>from</code> only: the catalog's <code>code</code> and <code>name</code>, its <code>fit</code>, and its
				<code>facts</code>, <code>safe</code> and <code>note</code> where it has them, as in a product's
				<a class="link" href="#product"><code>mappings</code></a>.
			</td>
		</tr>
	</tbody>
</table>
<p>
	Errors: 400 <code>BAD_REQUEST</code> when <code>from</code> isn't <code>catalog:code</code> with a known catalog; 401
	<code>INVALID_API_KEY</code> when a key is sent and isn't one we issued.
</p>

<h2 id="product">GET /v1/products/{'{code}'}</h2>
<p>
	One code: its narrower codes, and the sale facts its rules use in any place or on any date, for
	<a class="link" href="#facts"><code>facts</code></a> on a rate lookup. It answers for a Streamlined <code>sst.NNNNN</code>
	code too. Not charged, and not counted against the lookup limits.
</p>
<ProductTryIt />
<table>
	<thead><tr><th>Name</th><th>Description</th></tr></thead>
	<tbody>
		<tr><td><code>code</code></td><td>In the path: a named code from <a class="link" href="#products"><code>/v1/products</code></a>, or <code>sst.NNNNN</code>.</td></tr>
	</tbody>
</table>
<pre><code>{PRODUCT}</code></pre>
<table>
	<thead><tr><th>Field</th><th>Description</th></tr></thead>
	<tbody>
		<tr><td><code>code</code>, <code>description</code>, <code>sstReference</code></td><td>As in the list.</td></tr>
		<tr><td><code>subcodes</code></td><td>The narrower codes under this one, each with its own rules and facts: <code>food.uncooked</code> lists <code>food.uncooked.raw_animal</code> and <code>food.uncooked.other</code>. Only the next level down: <code>food.prepared.bakery.bread</code> is under <code>food.prepared.bakery</code>, not <code>food.prepared</code>.</td></tr>
		<tr>
			<td><code>facts</code></td>
			<td>
				Every fact the code's rules turn on somewhere, keyed <code>group.field</code> (<code>buyer.use</code>): its
				<code>question</code> and its <code>type</code>: <code>boolean</code>, <code>enum</code> with its <code>values</code>, or
				<code>number</code> with its <code>unit</code> (<code>percent</code>, <code>dollars</code>, <code>count</code>,
				<code>days</code> or <code>fluid_ounces</code>) and bounds (<code>{'{"type":"number","unit":"percent","min":0,"max":100}'}</code>: send 80 for 80%). All optional; a given place and date uses some or none of them. <code>{'{}'}</code> when no rule
				does. Send them on <code>/v1/rate</code> as <code>facts={'{"buyer":{"use":"business"}}'}</code>.
			</td>
		</tr>
		<tr>
			<td><code>mappings</code></td>
			<td>
				The code in four other catalogs, keyed <code>streamlined</code>, <code>stripe</code>, <code>taxjar</code> and
				<code>avalara</code>, each a list read from the vendor's published code list. Each entry has the catalog's
				<code>code</code> and its own short <code>name</code> (both absent on <code>none</code>) and a <code>fit</code>:
				<code>exact</code> the same thing; <code>broader</code> their code covers more than this one;
				<code>narrower</code> their code is one kind of this one; <code>none</code> searched, nothing fits (the
				<code>note</code> says why); <code>unverified</code> their list couldn't be read on the last check.
				<code>facts</code>, keyed <code>group.field</code>, are what their code says that this one doesn't
				(<code>{'{"buyer.use":"business"}'}</code>): send them with this code. A <code>null</code> fact is one their code fixes
				without one value (a size, a price); send the value you know. <code>safe: true</code> marks an entry reviewed by hand
				as safe to translate automatically: their code maps to this code alone and the facts say the rest. Without it, check
				the fit and note before you translate. Empty lists for an <code>sst.NNNNN</code> code.
			</td>
		</tr>
	</tbody>
</table>
<pre><code>{PRODUCT_SST}</code></pre>
<table>
	<thead><tr><th>Status</th><th>Code</th><th>Meaning</th></tr></thead>
	<tbody>
		<tr><td>400</td><td><code>BAD_REQUEST</code></td><td>Not a code: <code>{PRODUCT_ERROR}</code></td></tr>
		<tr><td>401</td><td><code>INVALID_API_KEY</code></td><td>The key isn't one we issued.</td></tr>
	</tbody>
</table>

<h2 id="coverage">GET /v1/coverage</h2>
<p>
	Each state, how its addresses are placed, the files loaded for it, and its registered <code>regionSources</code>. See
	<a class="link" href="/sources">Sources</a> for where each state's data comes from, or
	<a class="link" href="{GITHUB}#quick-start" target="_blank" rel="noopener">run the API yourself</a>.
</p>
<TryIt path="/v1/coverage" />
<p>
	Each state's <code>taxabilityCodes</code> are the named codes with a researched rule there today; any other code answers
	<code>not_researched</code>.
</p>

<h2 id="openapi">GET /v1/openapi.json</h2>
<p>
	The API as an <a class="link" href="https://api.opentaxrate.com/v1/openapi.json" target="_blank" rel="noopener">OpenAPI 3.1 document</a>,
	generated from the same schemas the server validates with: every endpoint above, its parameters, answers and errors. Use it
	to generate a client or import the API into Postman. No key needed.
</p>

<style>
	.group td {
		padding-top: 1.25rem;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
</style>
