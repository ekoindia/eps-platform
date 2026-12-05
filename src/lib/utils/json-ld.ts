import {
	SITE_URL,
	SITE_ORG_NAME,
	SITE_LOGO_URL,
	PARENT_SITE_URL,
	PARENT_SITE_NAME,
	COMPANY_FOUNDED_YEAR,
} from "@/lib/config/site";
import type { ProductPageData } from "@/lib/data/api-product-pages";
import { productHref } from "@/lib/data/api-products";
import { PRICED_APIS } from "@/lib/data/api-pricing";
import {
	CC_FEE_PER_TXN,
	CC_SETUP_FEE,
	CREDIT_CARD_ENABLED,
} from "@/lib/data/credit-card-pricing";
import {
	CB_SETUP_FEE,
	CB_TXN_SLABS,
	CONNECTED_BANKING_ENABLED,
} from "@/lib/data/connected-banking-pricing";
import type { FaqItem } from "@/components/sections/FaqSection";
import { stripMarkdown } from "@/lib/utils";

const ORG_ID = `${SITE_URL}/#organization`;
const PARENT_ORG_ID = `${PARENT_SITE_URL}/#organization`;

/**
 * The shared `Organization` node every page's `@graph` opens with.
 *
 * EPS is the publishing entity; Eko Bharat Ventures is its `parentOrganization`.
 * `foundingDate` therefore hangs off the **parent** — 2007 is the parent
 * company's track record and must not be asserted of EPS itself.
 */
function organizationNode(): object {
	return {
		"@type": "Organization",
		"@id": ORG_ID,
		name: SITE_ORG_NAME,
		url: SITE_URL,
		logo: SITE_LOGO_URL,
		parentOrganization: {
			"@type": "Organization",
			"@id": PARENT_ORG_ID,
			name: PARENT_SITE_NAME,
			url: PARENT_SITE_URL,
			foundingDate: String(COMPANY_FOUNDED_YEAR),
		},
	};
}

/**
 * Builds a `schema.org` FAQPage node from any FAQ collection. The single place
 * FAQ answers are serialised for search engines — answers are authored in
 * markdown, which `stripMarkdown` flattens so no `**`, backticks or `](…)`
 * leak into `acceptedAnswer.text`.
 *
 * @param faqs - FAQ entries in either `{q,a}` or `{question,answer}` shape.
 * @param id   - Optional `@id` for the node (omit on pages that don't use one).
 */
export function faqPageJsonLd(faqs: FaqItem[], id?: string): object {
	return {
		"@context": "https://schema.org",
		"@type": "FAQPage",
		...(id ? { "@id": id } : {}),
		mainEntity: faqs.map((faq) => ({
			"@type": "Question",
			name: faq.q ?? faq.question,
			acceptedAnswer: {
				"@type": "Answer",
				text: stripMarkdown(faq.a ?? faq.answer ?? ""),
			},
		})),
	};
}

/**
 * Generates structured JSON-LD schema objects for an API product page.
 *
 * Returns an array of JSON-LD objects:
 * - Always: a `@graph` object containing Organization, Product/SoftwareApplication,
 *   and BreadcrumbList nodes.
 * - When `pageData.faqs` is non-empty: a separate FAQPage object.
 *
 * Each item in the returned array should be serialised into its own
 * `<script type="application/ld+json">` tag.
 *
 * @param pageData - The full product page data record.
 * @param slug     - The URL slug for the product (e.g. "pan-verification-api").
 */
export function generateProductJsonLd(
	pageData: ProductPageData,
	slug: string,
): object[] {
	const productUrl = `${SITE_URL}${productHref(slug)}`;
	const productId = `${productUrl}#product`;

	const graph: object[] = [
		organizationNode(),
		{
			"@type": ["Product", "SoftwareApplication"],
			"@id": productId,
			name: pageData.title,
			description: pageData.seo.description,
			url: productUrl,
			brand: { "@id": ORG_ID },
			applicationCategory: "BusinessApplication",
			operatingSystem: "Cloud",
			offers: {
				"@type": "Offer",
				url: productUrl,
				priceCurrency: "INR",
				price: "0",
				availability: "https://schema.org/InStock",
				category: "API subscription",
				seller: { "@id": ORG_ID },
			},
			...(pageData.whoShouldUse?.length
				? {
						audience: {
							"@type": "BusinessAudience",
							audienceType: pageData.whoShouldUse.join(", "),
						},
					}
				: {}),
		},
		{
			"@type": "BreadcrumbList",
			"@id": `${productUrl}#breadcrumb`,
			itemListElement: [
				{
					"@type": "ListItem",
					position: 1,
					name: "Home",
					item: SITE_URL,
				},
				{
					"@type": "ListItem",
					position: 2,
					name: "Products",
					item: `${SITE_URL}/products`,
				},
				{
					"@type": "ListItem",
					position: 3,
					name: pageData.title,
					item: productUrl,
				},
			],
		},
	];

	const result: object[] = [
		{
			"@context": "https://schema.org",
			"@graph": graph,
		},
	];

	if (pageData.faqs?.length) {
		result.push(faqPageJsonLd(pageData.faqs, `${productUrl}#faq`));
	}

	return result;
}

/**
 * Generates structured JSON-LD schema objects for the pricing page.
 *
 * Returns an array of JSON-LD objects:
 * - A `@graph` with Organization, an OfferCatalog of per-API Offers (each
 *   with a UnitPriceSpecification in INR per transaction), and BreadcrumbList.
 * - A FAQPage object when `faqs` is non-empty.
 *
 * Each item should be serialised into its own
 * `<script type="application/ld+json">` tag.
 *
 * @param faqs - The FAQ entries rendered on the pricing page.
 */
export function generatePricingJsonLd(faqs: FaqItem[]): object[] {
	const pricingUrl = `${SITE_URL}/pricing`;

	const graph: object[] = [
		organizationNode(),
		{
			"@type": "OfferCatalog",
			"@id": `${pricingUrl}#offers`,
			name: "Verification API Pricing",
			url: pricingUrl,
			itemListElement: PRICED_APIS.map((api) => ({
				"@type": "Offer",
				name: api.name,
				url: pricingUrl,
				priceCurrency: "INR",
				price: api.tiers[0].rate.toFixed(2),
				priceSpecification: {
					"@type": "UnitPriceSpecification",
					price: api.tiers[0].rate.toFixed(2),
					priceCurrency: "INR",
					unitText: api.unitLabel ?? "per verification",
					valueAddedTaxIncluded: false,
				},
				availability: "https://schema.org/InStock",
				seller: { "@id": ORG_ID },
			})),
		},
		// Credit Card Bill Payment is a cost (a flat fee per payment), unlike the
		// BBPS commissions, so it gets Offer semantics like verification APIs.
		// Dropped entirely while the product is disabled.
		...(CREDIT_CARD_ENABLED
			? [
					{
						"@type": "OfferCatalog",
						"@id": `${pricingUrl}#credit-card-offers`,
						name: "Credit Card Bill Payment Pricing",
						url: pricingUrl,
						itemListElement: [
							{
								"@type": "Offer",
								name: "Credit Card Bill Payment — per payment",
								url: pricingUrl,
								priceCurrency: "INR",
								price: CC_FEE_PER_TXN.toFixed(2),
								priceSpecification: {
									"@type": "UnitPriceSpecification",
									price: CC_FEE_PER_TXN.toFixed(2),
									priceCurrency: "INR",
									unitText: "per payment",
									valueAddedTaxIncluded: false,
								},
								availability: "https://schema.org/InStock",
								seller: { "@id": ORG_ID },
							},
							{
								"@type": "Offer",
								name: "Credit Card Bill Payment — one-time setup",
								url: pricingUrl,
								priceCurrency: "INR",
								price: CC_SETUP_FEE.toFixed(2),
								priceSpecification: {
									"@type": "UnitPriceSpecification",
									price: CC_SETUP_FEE.toFixed(2),
									priceCurrency: "INR",
									unitText: "one-time",
									valueAddedTaxIncluded: false,
								},
								availability: "https://schema.org/InStock",
								seller: { "@id": ORG_ID },
							},
						],
					},
				]
			: []),
		// Connected Banking is a cost product, so Offer semantics apply.
		// DMT/AePS/BBPS commissions are income to the buyer — deliberately
		// NOT modelled as Offers; they are covered by the FAQPage entries.
		// Dropped entirely while the product is disabled.
		...(CONNECTED_BANKING_ENABLED
			? [
					{
						"@type": "OfferCatalog",
						"@id": `${pricingUrl}#banking-offers`,
						name: "Connected Banking Pricing",
						url: pricingUrl,
						itemListElement: [
							{
								"@type": "Offer",
								name: "Connected Banking — one-time setup (per bank per user)",
								url: pricingUrl,
								priceCurrency: "INR",
								price: CB_SETUP_FEE.toFixed(2),
								priceSpecification: {
									"@type": "UnitPriceSpecification",
									price: CB_SETUP_FEE.toFixed(2),
									priceCurrency: "INR",
									unitText: "one-time, per bank per user",
									valueAddedTaxIncluded: false,
								},
								availability: "https://schema.org/InStock",
								seller: { "@id": ORG_ID },
							},
							...CB_TXN_SLABS.map((slab) => ({
								"@type": "Offer",
								name: `Connected Banking — transactions of ₹${slab.from.toLocaleString("en-IN")}–₹${(slab.upTo ?? 0).toLocaleString("en-IN")}`,
								url: pricingUrl,
								priceCurrency: "INR",
								price: (slab.flat ?? 0).toFixed(2),
								priceSpecification: {
									"@type": "UnitPriceSpecification",
									price: (slab.flat ?? 0).toFixed(2),
									priceCurrency: "INR",
									unitText: "per transaction",
									valueAddedTaxIncluded: false,
								},
								availability: "https://schema.org/InStock",
								seller: { "@id": ORG_ID },
							})),
						],
					},
				]
			: []),
		{
			"@type": "BreadcrumbList",
			"@id": `${pricingUrl}#breadcrumb`,
			itemListElement: [
				{
					"@type": "ListItem",
					position: 1,
					name: "Home",
					item: SITE_URL,
				},
				{
					"@type": "ListItem",
					position: 2,
					name: "Pricing",
					item: pricingUrl,
				},
			],
		},
	];

	const result: object[] = [
		{
			"@context": "https://schema.org",
			"@graph": graph,
		},
	];

	if (faqs.length) {
		result.push(faqPageJsonLd(faqs, `${pricingUrl}#faq`));
	}

	return result;
}

/**
 * Generates a FAQPage JSON-LD object for the global `/faq` page. Only the
 * question/answer text is serialised; any "Also See" `links` are presentational
 * and intentionally omitted from the structured data.
 *
 * @param faqs - The FAQ entries rendered on the global FAQ page.
 */
export function generateFaqJsonLd(faqs: FaqItem[]): object[] {
	const faqUrl = `${SITE_URL}/faq`;
	if (!faqs.length) return [];
	return [faqPageJsonLd(faqs, `${faqUrl}#faq`)];
}

/**
 * Generates the JSON-LD `@graph` for the About Us page (`/about-us`).
 *
 * The page describes the parent company, so the graph leads with the shared
 * Organization node (whose `parentOrganization` carries `foundingDate`) and
 * adds an `AboutPage` node pointing at that parent entity, plus a breadcrumb.
 *
 * @param description - The page's meta description, reused as the node's description.
 */
export function generateAboutJsonLd(description: string): object[] {
	const aboutUrl = `${SITE_URL}/about-us`;

	return [
		{
			"@context": "https://schema.org",
			"@graph": [
				organizationNode(),
				{
					"@type": "AboutPage",
					"@id": `${aboutUrl}#about`,
					url: aboutUrl,
					name: `About ${PARENT_SITE_NAME}`,
					description,
					mainEntity: { "@id": PARENT_ORG_ID },
					publisher: { "@id": ORG_ID },
				},
				{
					"@type": "BreadcrumbList",
					"@id": `${aboutUrl}#breadcrumb`,
					itemListElement: [
						{ "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
						{
							"@type": "ListItem",
							position: 2,
							name: "About Us",
							item: aboutUrl,
						},
					],
				},
			],
		},
	];
}
