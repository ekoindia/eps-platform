import {
	CC_FAQS,
	CC_FEE_PER_TXN,
	CREDIT_CARD_ENABLED,
} from "@/lib/data/credit-card-pricing";
import { describe, expect, it } from "vitest";
import { renderPricingMarkdown } from "@/lib/markdown/render-pricing";
import {
	PRICED_APIS,
	PRICING_FAQS,
	PRICING_GROUPS,
} from "@/lib/data/api-pricing";
import { BBPS_CATEGORIES, PAYMENTS_FAQS } from "@/lib/data/payments-pricing";
import { DMT_FAQS, dmtRateCardRows } from "@/lib/data/dmt-pricing";
import {
	CB_FAQS,
	CONNECTED_BANKING_ENABLED,
} from "@/lib/data/connected-banking-pricing";

describe("renderPricingMarkdown", () => {
	const md = renderPricingMarkdown();

	it("includes YAML front-matter with canonical URL", () => {
		expect(md).toMatch(/^---\n/);
		expect(md).toContain('canonical: "https://eps.eko.in/pricing"');
		expect(md).toContain('type: "pricing"');
	});

	it("includes the canonical notice and H1", () => {
		expect(md).toContain("**Canonical URL:** https://eps.eko.in/pricing");
		expect(md).toContain("# EPS API Pricing — Full Rate Card & Commissions");
	});

	it("renders a rate-card section per pricing group", () => {
		for (const group of PRICING_GROUPS) {
			expect(md).toContain(`### ${group.label}`);
		}
	});

	it("lists every priced API with its rate", () => {
		for (const api of PRICED_APIS) {
			expect(md).toContain(api.name);
			const lowestRate = Math.min(...api.tiers.map((tier) => tier.rate));
			expect(md).toContain(`₹${lowestRate.toFixed(2)}`);
		}
	});

	it("includes the bulk-billing footnote", () => {
		expect(md).toContain("Bulk APIs are billed per individual verification");
	});

	it("renders the DMT ledger table with every derived row", () => {
		expect(md).toContain("## Domestic Money Transfer (DMT) Charges");
		for (const row of dmtRateCardRows()) {
			expect(md).toContain(`₹${row.grossCommission.toFixed(2)}`);
			expect(md).toContain(`₹${row.netCommission.toFixed(2)}`);
		}
		expect(md).toContain("minimum ₹10.00");
		expect(md).toContain("₹39.57 gross commission");
	});

	it("explains the reverse charge mechanism and the other DMT charges", () => {
		expect(md).toContain("### Reverse Charge Mechanism (RCM)");
		expect(md).toContain('RCM option set to "YES"');
		expect(md).toContain("₹7.12"); // 18% of the ₹39.57 commission
		expect(md).toContain("₹11.00"); // sender KYC incl. GST
		expect(md).toContain("₹3.54"); // recipient account verification
		expect(md).toContain("debited from your wallet");
	});

	it("renders the AePS section with settlement charges", () => {
		expect(md).toContain("### AePS — Aadhaar-Enabled Payment System");
		expect(md).toContain("0.4% of amount");
		expect(md).toContain("₹13.00");
		expect(md).toContain("₹0.75 per transaction");
		expect(md).toContain("₹5.00 + GST");
		expect(md).toContain("₹10.00 + GST");
		// Top settlement slab is uncapped — "₹25,001+", not a bounded range.
		expect(md).toContain("₹25,001+");
	});

	it("renders every BBPS category and points to the Excel rate card", () => {
		for (const category of BBPS_CATEGORIES) {
			expect(md).toContain(category.name);
		}
		expect(md).toContain("https://eps.eko.in/eps-pricing-calculator.xlsx");
	});

	it("never lists Credit Card Bill Payment as a BBPS commission", () => {
		expect(BBPS_CATEGORIES.map((c) => c.name)).not.toContain(
			"Credit Card Bill Payment",
		);
	});

	it.skipIf(!CREDIT_CARD_ENABLED)(
		"renders Credit Card Bill Payment as a fee when the product is enabled",
		() => {
			expect(md).toContain("## Credit Card Bill Payment Pricing");
			expect(md).toContain(
				`| Fee per payment (any bill amount) | ₹${CC_FEE_PER_TXN} |`,
			);
		},
	);

	it.runIf(!CREDIT_CARD_ENABLED)(
		"omits Credit Card Bill Payment entirely when the product is disabled",
		() => {
			// Section, rate table, setup-fee note, "covers" line and FAQs.
			expect(md).not.toMatch(/credit card/i);
			expect(CC_FAQS).toEqual([]);
		},
	);

	it.skipIf(!CONNECTED_BANKING_ENABLED)(
		"renders the Connected Banking section when the product is enabled",
		() => {
			expect(md).toContain("## Connected Banking Pricing");
			expect(md).toContain("₹75,000 + GST per bank per user");
			expect(md).toContain("HDFC, IDFC FIRST, RBL, SLICE");
			expect(md).toContain("₹8.00");
			expect(md).toContain("₹15.00");
		},
	);

	it.runIf(!CONNECTED_BANKING_ENABLED)(
		"omits Connected Banking entirely when the product is disabled",
		() => {
			// Covers the section, the rate table and the FAQs in one assertion —
			// every CB string on the page carries the product name.
			expect(md).not.toContain("Connected Banking");
			expect(CB_FAQS).toEqual([]);
		},
	);

	it("includes every FAQ across all product families", () => {
		for (const faq of [
			...PRICING_FAQS,
			...DMT_FAQS,
			...PAYMENTS_FAQS,
			...CC_FAQS,
			...(CONNECTED_BANKING_ENABLED ? CB_FAQS : []),
		]) {
			expect(md).toContain(`### ${faq.q}`);
			expect(md).toContain(faq.a);
		}
	});

	it("points to the interactive calculator on the HTML page", () => {
		expect(md).toContain("calculator");
		expect(md).toContain("https://eps.eko.in/pricing");
	});
});
