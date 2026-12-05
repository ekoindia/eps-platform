import { AiHint } from "@/components/AiHint";
import { BreadcrumbNav } from "@/components/BreadcrumbNav";
import { FadeIn } from "@/components/FadeIn";
import { Footer } from "@/components/Footer";
import { ConnectedBankingCalculator } from "@/components/pricing/banking/ConnectedBankingCalculator";
import { CreditCardCalculator } from "@/components/pricing/credit-card/CreditCardCalculator";
import { DmtCalculator } from "@/components/pricing/dmt/DmtCalculator";
import { DmtRateTable } from "@/components/pricing/dmt/DmtRateTable";
import { PaymentsCalculator } from "@/components/pricing/payments/PaymentsCalculator";
import { PaymentsRateTable } from "@/components/pricing/payments/PaymentsRateTable";
import { PricingCalculator } from "@/components/pricing/PricingCalculator";
import { PricingTable } from "@/components/pricing/PricingTable";
import { PricingTabs } from "@/components/pricing/PricingTabs";
import { SectionContainer, SectionHeader } from "@/components/SectionContainer";
import { FaqSection } from "@/components/sections/FaqSection";
import { PageHero } from "@/components/sections/PageHero";
import { SITE_URL } from "@/lib/config/site";
import {
	HAS_VOLUME_DISCOUNTS,
	PRICING_FAQS,
	SETUP_FEE_DISCOUNTED,
	SETUP_FEE_DISCOUNT_PERCENT,
	SETUP_FEE_OFFER_LABEL,
} from "@/lib/data/api-pricing";
import {
	CB_FAQS,
	CONNECTED_BANKING_ENABLED,
} from "@/lib/data/connected-banking-pricing";
import {
	CC_FAQS,
	CC_FEE_PER_TXN,
	CREDIT_CARD_ENABLED,
} from "@/lib/data/credit-card-pricing";
import { DMT_FAQS } from "@/lib/data/dmt-pricing";
import { PAYMENTS_FAQS } from "@/lib/data/payments-pricing";
import { generatePricingJsonLd } from "@/lib/utils/json-ld";
import {
	BadgeCheck,
	IndianRupee,
	Sparkles,
	TrendingDown,
	Zap,
} from "lucide-react";
import { Helmet } from "react-helmet-async";
import { PageMeta } from "@/components/PageMeta";

const TRUST_CHIPS = [
	{ icon: IndianRupee, label: "Per-transaction billing" },
	{ icon: Zap, label: "No monthly minimums" },
	...(HAS_VOLUME_DISCOUNTS
		? [{ icon: TrendingDown, label: "Volume discounts" }]
		: []),
	{ icon: BadgeCheck, label: "Only successful calls billed" },
];

/**
 * All pricing FAQs — verification, DMT, AePS & BBPS, plus credit card bill
 * payment and Connected Banking when enabled (`CC_FAQS` / `CB_FAQS` are empty
 * while they are not). Feeds both the visible FAQ accordion and the FAQPage
 * JSON-LD.
 */
const ALL_FAQS = [
	...PRICING_FAQS,
	...DMT_FAQS,
	...PAYMENTS_FAQS,
	...CC_FAQS,
	...CB_FAQS,
];

/** Optional cost products named in the meta description, when enabled. */
const EXTRA_COSTS = [
	CREDIT_CARD_ENABLED && "credit card bill payment fees",
	CONNECTED_BANKING_ENABLED && "Connected Banking charges",
].filter(Boolean);

const PAGE_DESCRIPTION = `Transparent pricing for 25+ verification APIs and partner commissions for DMT, AePS, UPI Cash Withdrawal and BBPS${EXTRA_COSTS.length ? `, plus ${EXTRA_COSTS.join(" and ")}` : ""}. Estimate your monthly cost or earnings with our interactive calculators.`;

const PricingPage = () => {
	const jsonLdSchemas = generatePricingJsonLd(ALL_FAQS);

	return (
		<>
			<PageMeta
				title="API Pricing & Commissions Calculator | Eko Platform Services"
				description={PAGE_DESCRIPTION}
			/>
			<Helmet>
				<link rel="canonical" href={`${SITE_URL}/pricing`} />
				<link
					rel="alternate"
					type="text/markdown"
					href={`${SITE_URL}/pricing.md`}
				/>
				{jsonLdSchemas.map((schema, i) => (
					<script key={i} type="application/ld+json">
						{JSON.stringify(schema)}
					</script>
				))}
			</Helmet>

			<AiHint mdPath="/pricing.md" />

			<div className="min-h-screen bg-background">
				{/* pb keeps the mobile sticky summary bar from covering the footer */}
				<main className="pb-16 lg:pb-0">
					{/* Hero */}
					<PageHero className="pb-16">
						<BreadcrumbNav
							crumbs={[{ label: "Home", href: "/" }, { label: "Pricing" }]}
						/>
						<FadeIn onView={false} delay={100} className="text-center">
							<h1 className="text-4xl md:text-5xl font-bold text-white mb-4 text-balance">
								Transparent API pricing & partner commissions
							</h1>
							<p className="text-xl text-white/70 max-w-2xl mx-auto mb-8">
								{SETUP_FEE_DISCOUNT_PERCENT >= 100
									? "Pay per use for verification APIs — setup fee waived for a limited time. Earn commission on every DMT, AePS, UPI Cash Withdrawal and BBPS transaction."
									: SETUP_FEE_DISCOUNTED
										? `Pay per use for verification APIs — ${SETUP_FEE_DISCOUNT_PERCENT}% off the one-time setup fee for a limited time. Earn commission on every DMT, AePS, UPI Cash Withdrawal and BBPS transaction.`
										: "Pay per use for verification APIs. Earn commission on every DMT, AePS, UPI Cash Withdrawal and BBPS transaction."}
							</p>
							<div className="flex flex-wrap justify-center gap-3">
								{SETUP_FEE_DISCOUNTED && (
									<span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-eko-gold/20 border border-eko-gold/40 text-sm font-semibold text-eko-gold">
										<Sparkles className="w-4 h-4" />
										{SETUP_FEE_OFFER_LABEL}
									</span>
								)}
								{TRUST_CHIPS.map((chip) => (
									<span
										key={chip.label}
										className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 border border-white/10 text-sm text-white/90"
									>
										<chip.icon className="w-4 h-4 text-eko-gold" />
										{chip.label}
									</span>
								))}
							</div>
						</FadeIn>
					</PageHero>

					<PricingTabs
						verification={
							<>
								{/* Calculator */}
								<SectionContainer
									id="calculator"
									className="scroll-mt-24 pt-10 lg:pt-14"
								>
									<SectionHeader
										badge="Pricing Calculator"
										title="Estimate your monthly cost"
										subtitle="Pick the APIs you need, set your monthly volumes, and see your cost instantly."
									/>
									<PricingCalculator />
								</SectionContainer>

								{/* Full rate card */}
								<SectionContainer variant="muted" id="rate-card">
									<SectionHeader
										title="Full rate card"
										subtitle="Every verification API at a glance — per transaction, exclusive of GST @ 18%."
									/>
									<PricingTable />
								</SectionContainer>
							</>
						}
						dmt={
							<>
								{/* DMT ledger calculator */}
								<SectionContainer
									id="dmt-calculator"
									className="scroll-mt-24 pt-10 lg:pt-14"
								>
									<SectionHeader
										badge="DMT Calculator"
										title="See exactly what you earn per transfer"
										subtitle="The sender's 1% fee already includes GST. Follow it all the way down to your take-home — and see who pays the GST under reverse charge."
									/>
									<DmtCalculator />
								</SectionContainer>

								{/* DMT rate card */}
								<SectionContainer variant="muted" id="dmt-rates">
									<SectionHeader
										title="DMT rate card"
										subtitle="Commission at representative transfer amounts — the full ledger, from the sender's fee to your net."
									/>
									<DmtRateTable />
								</SectionContainer>
							</>
						}
						payments={
							<>
								{/* Earnings calculator */}
								<SectionContainer
									id="payments-calculator"
									className="scroll-mt-24 pt-10 lg:pt-14"
								>
									<SectionHeader
										badge="Earnings Calculator"
										title="Estimate your monthly earnings"
										subtitle="AePS and BBPS pay you a commission per transaction. Set your volumes and average amounts to see your estimated monthly earnings."
									/>
									<PaymentsCalculator />
								</SectionContainer>

								{/* Commission rate card */}
								<SectionContainer variant="muted" id="payments-rates">
									<SectionHeader
										title="Commission rate card"
										subtitle="AePS and BBPS commissions at a glance — per transaction, exclusive of GST @ 18%."
									/>
									<PaymentsRateTable />
								</SectionContainer>
							</>
						}
						creditCard={
							CREDIT_CARD_ENABLED ? (
								<SectionContainer
									id="credit-card-calculator"
									className="scroll-mt-24 pt-10 lg:pt-14"
								>
									<SectionHeader
										badge="Cost Calculator"
										title="Estimate your credit card bill payment cost"
										subtitle={`Credit card bill payments carry a flat fee of ₹${CC_FEE_PER_TXN} + GST per payment, whatever the bill amount. Set your monthly volume to see your cost.`}
									/>
									<CreditCardCalculator />
								</SectionContainer>
							) : undefined
						}
						banking={
							CONNECTED_BANKING_ENABLED ? (
								<SectionContainer
									id="banking-calculator"
									className="scroll-mt-24 pt-10 lg:pt-14"
								>
									<SectionHeader
										badge="Connected Banking"
										title="Virtual accounts & BaaS pricing"
										subtitle="One-time setup per bank per user, plus simple per-transaction charges."
									/>
									<ConnectedBankingCalculator />
								</SectionContainer>
							) : undefined
						}
					/>

					{/* FAQ — shared across tabs (matches the FAQPage JSON-LD) */}
					<FaqSection faqs={ALL_FAQS} variant="default" />

					{/* Bottom CTA */}
					{/* <LeadFormCTASection
						heading="Start building today"
						formTitle="Get API Access"
						description="Sign up now, test in the free sandbox, and go live in days — not weeks."
					/> */}
				</main>
				<Footer />
			</div>
		</>
	);
};

export default PricingPage;
