# Pricing Calculator (`/pricing`)

One page, five client-side tabs:

1. **Verification APIs** — interactive COST calculator + crawlable rate card
   (you pay per call).
2. **Money Transfer (DMT)** — per-transaction LEDGER calculator + RCM
   explainer + crawlable rate card. DMT does not fit the slab-commission
   model: the customer fee is GST-_inclusive_, GST is carved back _out_ of
   it, Eko's flat ₹2.80 comes off the taxable value, then TDS.
3. **AePS & BBPS** — interactive EARNINGS calculator + commission rate card
   (these products pay the partner a commission per transaction — inverted
   semantics vs. verification).
4. **Credit Card Bills** — COST calculator + rate card. Credit card bill
   payment is CHARGED a flat fee per payment (₹5 + GST), unlike the other
   BBPS categories, which earn a commission — so it is not in
   `BBPS_CATEGORIES` (moved out 2026-10-22; it is also becoming its own API,
   separate from BBPS). **Currently disabled** (2026-12) — see below.
5. **Connected Banking** — COST calculator (one-time setup per bank per user
   - per-transaction charges). **Currently disabled** — see below.

DigiKhata is intentionally out of scope.

> **Connected Banking is switched off.** `CONNECTED_BANKING_ENABLED` in
> `src/lib/data/connected-banking-pricing.ts` is `false`, so the tab, its
> FAQs, the `#banking-offers` JSON-LD `OfferCatalog`, the `/pricing.md`
> section and the workbook's "Connected Banking" sheet are all omitted, and
> a stale `/pricing?tab=banking` link falls back to the Verification tab with
> the parameter stripped. Everything below still describes live code — flip
> the const to `true` to restore the whole surface in one edit.

## Architecture

```
src/lib/data/api-pricing.ts                ← verification config + pure quote math (no React)
src/lib/data/payments-pricing.ts           ← AePS/BBPS commission config + earnings math (no React)
src/lib/data/dmt-pricing.ts                ← DMT ledger config + per-txn/monthly math (no React)
src/lib/data/product-earnings.ts           ← getEarningsHighlight() — spans both, so it lives in neither
src/lib/data/credit-card-pricing.ts        ← Credit Card Bill Payment fee + cost math (no React)
src/lib/data/connected-banking-pricing.ts  ← Connected Banking config + cost math (no React)
src/lib/data/bbps-operators.ts             ← full BBPS operator list (Excel-ONLY — never imported client-side)
src/pages/PricingPage.tsx                  ← page assembly, SEO, tabs, combined FAQ
src/components/pricing/
  PricingTabs.tsx                          ← tab shell: ?tab= sync, forceMount panels; an
                                             undefined panel prop drops that tab entirely
  PricingCalculator.tsx                    ← verification orchestrator: state + URL sync
  ApiPicker.tsx                            ← searchable grouped multi-select
  SelectedApiRow.tsx                       ← volume slider + numeric input per API
  QuoteSummary.tsx                         ← live cost estimate (desktop sidebar + mobile drawer)
  MobileSummaryBar.tsx                     ← MobileEstimateBar (generic sticky bottom bar) + cost wrapper
  PricingTable.tsx                         ← static SSG-rendered verification rate card (SEO)
  payments/
    PaymentsCalculator.tsx                 ← earnings orchestrator: state + ?pay= URL sync
    PaymentsPicker.tsx                     ← grouped multi-select (AePS / BBPS)
    EarningsProductRow.tsx                 ← txn-count slider + avg-amount input per product
    EarningsSummary.tsx                    ← live earnings estimate (gross + after-TDS)
    PaymentsRateTable.tsx                  ← static commission tables (AePS, BBPS categories)
  dmt/
    DmtCalculator.tsx                      ← DMT ledger orchestrator: state + ?dmt= URL sync
    RcmExplainer.tsx                       ← forward-charge vs reverse-charge comparison (live figures)
    DmtRateTable.tsx                       ← static DMT rate card, DERIVED from calcDmtTxn (SEO)
  credit-card/
    CreditCardCalculator.tsx               ← payment-count input + fee/GST/setup summary + ?cc= URL sync + static rate card
  banking/
    ConnectedBankingCalculator.tsx         ← inputs + setup/monthly blocks + ?cb= URL sync + static rate card
src/lib/utils/json-ld.ts                   ← generatePricingJsonLd() (OfferCatalogs + FAQPage)
```

## Tab architecture (SEO-safe)

`PricingTabs.tsx` wraps shadcn/Radix Tabs with **`forceMount` +
`data-[state=inactive]:hidden`** on every `TabsContent`:

- Every panel stays in the prerendered HTML → every product's rates are
  crawlable from the single `/pricing` URL.
- Calculator state survives tab switches for free (nothing unmounts).
- `display:none` also hides each inactive tab's `position:fixed` mobile
  summary bar, so only the active tab's bar is ever visible.
- The tab bar is `sticky top-0 z-40` — the fixed site header (z-50)
  auto-hides on scroll-down, so the tab bar surfaces at the top while reading.

Active tab mirrors to `?tab=` (`dmt` / `payments` / `credit-card` / `banking`; **`verification` is
the canonical default and never written**). `activeTab` always starts as
`verification` (matching the query-less prerender) and the follow-the-URL
effect applies `?tab=` right after hydration, so a hard-loaded deep link —
with or without the trailing slash — opens the right tab and causes no
hydration mismatch. Calculator params (`?sel=`, `?cc=`…) still produce the
accepted recoverable text mismatch (see docs/ssg-hydration.md).

## Pricing config

### Verification (`src/lib/data/api-pricing.ts`)

Each sellable API is a `PricedApi`:

| Field       | Meaning                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | URL-stable id used in query params (e.g. `pan-lite`). Never rename once shipped — breaks shared links.                                                                                                  |
| `name`      | Display name                                                                                                                                                                                            |
| `productId` | Optional — maps to `ApiProductRef.id` in `api-products.ts`. One product → many priced APIs (`bank` → Penny-drop / Pennyless / Bulk). Omit when no product page exists (e.g. `ckyc-download`). |
| `group`     | Section heading; ordered by `PRICING_GROUP_ORDER`                                                                                                                                                       |
| `tiers`     | Volume slabs, ascending; last has `upTo: null`. Flat rate = single entry.                                                                                                                               |
| `tierMode`  | `"volume"` (default — matched slab rate applies to all units) or `"graduated"` (each slab priced separately)                                                                                            |
| `unitLabel` | e.g. `"per lookup"`; defaults to `"per verification"`                                                                                                                                                   |
| `popular`   | Shows the Popular badge + quick-add chip eligibility                                                                                                                                                    |
| `setupFee`  | One-time activation fee (INR, excl. GST). Omit when none.                                                                                                                                               |
| `isBulk`    | Bulk APIs (billed per individual verification inside the bulk request) — renders an asterisk + footnote; list bulk APIs **after** non-bulk APIs within their group                                      |
| `specId` | Documented endpoint (`ApiSpec.id`) this row prices; drives the docs price badge and the billable ↔ priced test. Omit when the API has no docs page yet. |
| `disabled` | Hide the row everywhere while keeping its rates in source. Set it whenever the `specId` spec is disabled. See below. |

All rates: **INR per transaction, exclusive of GST @ 18%** (`GST_RATE`).
Money math runs in integer paise to avoid float drift (`calcQuote`, `calcLineCost`).

Rows added or re-keyed 2026-10-15 from the [semantics review](semantics-review-sheet.md):

- `ip` (₹2.50, per lookup) was missing although the API is paid.
- `bank-ifsc` (₹1.00, per lookup) now prices `get-ifsc-details` under the
  Bank & IFSC product. The key is reused from the ₹0.18 row removed in fdf0ac64.
- DigiLocker: Create URL is free. `digilocker-create-url` was replaced by
  `digilocker-get-document` (₹2.50) and `digilocker-verification-status`
  (₹2.50 per check, `setupFee: 0` because it is a companion call). Old share
  links carrying `digilocker-create-url` now drop that line; `calcQuote` ignores
  unknown ids.

Each row that prices a documented endpoint names it in `specId` (`dl` →
`driving-license`). `spec-prices.ts` turns rows, DMT add-ons and AePS
settlement charges into the price badge on each endpoint's docs page, and
`SPEC_COMMISSIONS` adds an "Earns commission" badge to AePS cash withdrawal /
mini statement, BBPS pay bill and DMT transfers. Every badge links to its
calculator section (`#calculator`, `#dmt-calculator`, `#payments-calculator`;
AePS links preselect their line via `pay=`), and
`spec-prices.test.ts` fails when a billable endpoint has no price or a price
points at a non-billable endpoint. Rows with no documented endpoint yet
(`ckyc-download`, `doctor`, `upi-mobile-to-vpa`, `gst-advance`,
`epfo-passbook`) omit `specId`.

**Hidden rows.** The literal is the module-private `ALL_PRICED_APIS`; the
exported `PRICED_APIS` keeps only rows passing `isPricedApiShown` — not
`disabled` and not on a `disabled` product in `api-products.ts`. So
`PRICED_APIS_MAP`, `PRICING_GROUPS`, `getPricedApisForProduct`,
`getStartingRate`, docs price badges, the console activation fee, `/pricing.md`
and the xlsx all drop a hidden row with no other edit, and old `?apis=` share
links carrying its id drop that line. A disabled product's rows hide on their
own; a disabled *spec* needs `disabled: true` on its row, because reading spec
state here would pull `api-specs.ts` (~95 KB gz) into the pricing and
marketing chunks. Forgetting it is caught: `spec-prices.test.ts` fails when a
shown row's `specId` is not a documented endpoint. Hidden since 2026-12
(discontinued by the provider): `pan-fetch`, `pan-advanced`, `pan-bulk`.

### Payments & BC (`src/lib/data/payments-pricing.ts`)

Commission products keyed on **transaction amount** (not monthly volume):

- `AEPS_CASHOUT_SLABS` (0.40% ≤ ₹3,000; ₹13 flat ₹3,001–₹10,000),
  `AEPS_MINI_STATEMENT_COMMISSION` (₹0.75), `AEPS_SETTLEMENT_CHARGES`
  (₹5/₹10 + GST — informational cost, never netted into earnings).
- `UPI_CASH_WITHDRAWAL_SLABS` — UPI Cash Withdrawal has the same commercials as
  AePS cashout, so these are **derived** from `AEPS_CASHOUT_SLABS` cut to the
  UPI range (`UPI_CW_MIN`–`UPI_CW_MAX`, ₹200–₹5,000): 0.40% ≤ ₹3,000; ₹13 flat
  ₹3,001–₹5,000. Never copy the numbers — an AePS rate change must flow through.
  UPI Cash Withdrawal is its own family (`"UPI"`), so it carries its own
  `BC_SETUP_FEE`. It is a hand-listed section (like AePS) in
  `PaymentsRateTable`, `render-pricing.ts`, `render-products-index.ts` and both
  payments Excel sheets.
- `BBPS_CATEGORIES` — ~16 `BbpsCategory` entries, each carrying **two**
  `AmountSlab[]` rate cards: `online` (instant settlement, always present)
  and `offline` (minimum 6-working-hour settlement, higher commission;
  `null` where the category is instant-only). The partner picks the mode per
  transaction with the `communication` request parameter — `0` online
  (default), `1` offline — sent on **both** Fetch Bill and Pay Bill
  (`BBPS_MODE_PARAM`, `BBPS_OFFLINE_SETTLEMENT_HOURS`). Read the slabs with
  `bbpsSlabsForMode(category, mode)`, which falls back to `online` for
  instant-only categories. Where operator rates vary (prepaid, DTH, FASTag
  general), the **lowest** rate is used (conservative estimate) and
  `rangeNote` carries the spread. The full operator table lives only in the
  Excel workbook.
- `EARNINGS_PRODUCTS` / `EARNINGS_GROUPS` — the unified product list the
  calculator iterates (`dmt`, `aeps-cashout`, `upi-cash-withdrawal`,
  `aeps-mini`, `bbps-*`), grouped by `family` (`AePS` / `UPI` / `BBPS`).
  `needsAmount: false` only for `aeps-mini`. `amountDependent` is a separate,
  derived flag — whether the commission VALUE moves with the amount (a
  percentage rate, or a second slab), computed over the ONLINE slabs. It
  drives the picker's "?" explainer, which names the `defaultAvgAmount` the
  preview rate was computed at, so e.g. Water Bill's ₹9.60 (1.2% × ₹800) does
  not read as arbitrary beside a flat ₹1.20. Flat-rate rows get no icon.
- Math: `commissionPerTxn(productId, avgAmount, mode = "online")`,
  `calcEarningsQuote(sel)` (each selection may carry `mode`) →
  `{ lines, total, totalAfterTds, totalTxns }`. `TDS_RATE` (2%) is applied as
  an indicative payout line — the headline stays GROSS (excl. GST).
- Estimates use the **average** txn amount; real earnings depend on the
  amount distribution — disclaimer copy lives in the summary, Excel and
  /pricing.md.

### Credit Card Bill Payment (`src/lib/data/credit-card-pricing.ts`)

A COST, not a commission. `CC_FEE_PER_TXN` (₹5 excl. GST, any bill amount)
and its own one-time `CC_SETUP_FEE` (₹20,000 excl. GST, separate from the
BBPS fee; the site-wide setup-fee discount applies). `calcCcQuote(monthlyTxns)`
→ `{ monthlyTxns, perTxn, monthlySubtotal, monthlyGst, monthlyTotal, setupFee }`;
zero payments carry no setup fee (same rule as the payments calculator). The
calculator's URL key is `cc=<monthlyTxns>`; old `pay=bbps-credit-card:…`
links drop that line (the `pay=` parser ignores unknown ids). Surfaces:
the tab, `CC_FAQS`, the `#credit-card-offers` JSON-LD `OfferCatalog`, the
`/pricing.md` section, the workbook's "Credit Card Bills" sheet and the ⌘K
palette (`credit card …` → a cost card linking to `?tab=credit-card&cc=…`).

`CREDIT_CARD_ENABLED` is the master switch (currently `false`, since
2026-12), mirroring `CONNECTED_BANKING_ENABLED`. While false every surface
above is omitted: `PricingPage` passes `creditCard={undefined}` so the tab and
panel drop out (a `?tab=credit-card` link falls back to Verification and the
stale key is stripped); `CC_FAQS` is `[]`; the JSON-LD catalog, the `.md`
section, the setup-fee note's CC clause, the "This page covers" item, the
workbook sheet and its Index row are skipped; and the ⌘K query still resolves
to `credit-card` (so no BBPS commission claims it) but answers with the
generic calculator card. Tests pair `skipIf(!CREDIT_CARD_ENABLED)` /
`runIf(!CREDIT_CARD_ENABLED)` like Connected Banking's. Flip to `true` to
restore everything; the fee config and maths are untouched.

### Connected Banking (`src/lib/data/connected-banking-pricing.ts`)

`CONNECTED_BANKING_ENABLED` is the master switch for this product (currently
`false`); the config and maths below are unaffected by it.

`CB_SETUP_FEE` (₹75,000 + GST per bank per user), `CB_BANKS` (HDFC, IDFC
FIRST, RBL, SLICE), `CB_TXN_SLABS` (₹8 up to ₹25,000; ₹15 up to ₹50,000).
`calcCbQuote({ bankUsers, monthlyTxns, avgAmount })` returns separate
**one-time** (`setupFee`/`setupGst`/`setupTotal`) and **monthly**
(`perTxn`/`monthlySubtotal`/`monthlyGst`/`monthlyTotal`) blocks.

### BBPS operators (`src/lib/data/bbps-operators.ts`)

~135 `BbpsOperator` rows (`operator`, `category`, `commAbove5k`,
`commUpTo5k`, `type: "fixed" | "pct"`; pct values are percent numbers, e.g.
`2.56` = 2.56%). **Excel-only payload** — loaded via `ssrLoadModule` by
`vite-plugin-generate-xlsx.ts`, never imported by client code. To update the
operator list, edit this file; the workbook regenerates on the next build.

### Setup fees & the discount campaign

**The fees**

- Verification: `VERIFICATION_SETUP_FEE` (₹6,000, excl. GST) applies **per
  priced API**. A `PricedApi` that omits `setupFee` inherits it; set
  `setupFee: 0` to exempt one deliberately (`setupFeeFor` resolves this, and
  a test asserts no API gets exempted by accident).
- BC/Payments: `BC_SETUP_FEE` (₹20,000, excl. GST) in `payments-pricing.ts`,
  charged **once per API family** — DMT, AePS, UPI Cash Withdrawal and BBPS
  are one API each, so
  enabling six BBPS bill categories still carries a single BBPS fee. See
  `calcPaymentsSetupFee`.
- Connected Banking's `CB_SETUP_FEE` is separate and **never discounted**.
- Discounted bundles: add to `SETUP_FEE_PACKS` (`{ id, name, apiIds, fee }`).
  A pack applies when ALL its `apiIds` are selected and its `fee` beats the
  sum of those APIs' individual fees (greedy, declared order, each API
  counted once) — see `calcSetupFee`. Not modelled in the Excel workbook.

**The discount** — `SETUP_FEE_DISCOUNT_PERCENT` (currently `25`) in
`api-pricing.ts` is the **single source of truth for every setup-fee claim on
the site**. It has three states, and all copy follows automatically:

| Value    | Copy                                                                  | Payable         |
| -------- | --------------------------------------------------------------------- | --------------- |
| `100`    | "No setup fee." / "₹0 setup fee — limited-time offer"                 | ₹0              |
| `1`–`99` | "{pct}% off setup fee." / "{pct}% off setup fee — limited-time offer" | fee × (1 − pct) |
| `0`      | no offer copy at all                                                  | full fee        |

Change the number and nothing else. It drives the pricing hero chip and
subtitle, both calculator summaries, the pricing and payments FAQs, the 12
solution `pricingBlurb`s, the industries platform-fee FAQ, `/pricing.md`,
`/products.md` and both Excel calculator sheets.

- Builders live in `api-pricing.ts`: `setupFeeClause` (blurb sentence),
  `setupFeeOfferLabel` (chip/badge), `setupFeeFaqAnswer`, and
  `applySetupFeeDiscount` (paise-exact). Each **clamps its own input** via
  `clampDiscountPercent`, so no caller can emit "0% off" or "33.4% off".
- Both builders return `""` at 0, and data files compose with `sentences(...)`
  so a dropped clause leaves no double space.
- A "full waiver against a higher monthly volume commitment" is a **standing
  commercial term**, not campaign copy — it stays in the FAQ answers at 0%.

**Activation semantics** — an API attracts its setup fee only once it has
**non-zero volume** (`calcQuote` filters before calling `calcSetupFee`;
`calcEarningsQuote` filters on `monthlyTxns`). The Excel formulas gate on the
same condition, so a row parked at zero costs nothing in either place.

- The setup fee is always a **separate one-time line** (`SetupFeeLine`, shared
  by both summaries), never added into the monthly total or netted off
  commission. It carries its own GST (`SetupFeeQuote.gst` / `.total`) and
  respects the summary's incl./excl.-GST toggle.

### Volume-discount visibility

`HAS_VOLUME_DISCOUNTS` is **derived** — true only when some API has more than
one tier. All "volume discount" UI (hero chip, FAQ entry, rate-card footnote,
summary microcopy, per-line "volume discount" hint) appears automatically when
multi-tier rates are added and is hidden while all rates are flat. No separate
flag to keep in sync.

### Self-serve funnel

No "Talk to Sales" buttons in the calculators — the only CTAs are
"Get Started", "Copy estimate link" and the Excel download.

"Get Started" is `GetStartedButton` (`src/components/GetStartedButton.tsx`),
the shared primary CTA also used by the header and the Products mega-menu.
Where it goes depends on `VITE_SHOW_USER_LOGIN`:

- **off** (prod default) — opens the Zoho chat, as before.
- **on** — links to `/console`, so a returning developer logs in and a new one
  starts onboarding. Those clicks then create no Zoho lead and push no
  `apis_interested` context; self-serve console signup replaces that path.
  Carrying calculator context into the console onboarding record is a known
  follow-up.

### DMT (`src/lib/data/dmt-pricing.ts`)

DMT is a closed-form **ledger**, not a slab table:

```
fee = max(₹10, 1% × amount)          ← GST-INCLUSIVE; nothing is added on top
taxable = round(fee ÷ 1.18)          ← round HERE, before the next step
gross   = taxable − ₹2.80            ← EKO_DMT_CHARGE, deducted exactly ONCE
tds     = round(gross × 2%)
```

- `calcDmtTxn(amount)` → `DmtTxnBreakdown`. `rcmGst` (18% of `gross`) is what
  Eko pays under reverse charge; `ekoGst` takes the rounding residual so
  `rcmGst + ekoGst === gstInFee` exactly.
- `calcDmtQuote(input)` → monthly projection. **TDS is withheld on the monthly
  aggregate**, not per transaction (₹367.80 vs ₹370.00 at 1,000 × ₹2,500).
- Add-ons are debited from the partner's wallet: `DMT_SENDER_KYC_FEE` (₹11
  **incl.** GST, per new sender), `DMT_RECIPIENT_VERIFY_FEE` (₹3.54 incl. GST,
  per new **recipient**, not per transfer). Both are the same for every DMT
  provider (Fino, Levin), so the calculator has no provider switch. Changed
  2026-10-15 from ₹11 + GST (₹12.98) and ₹3.25, on figures supplied by the
  product owner during the semantics review; the public DMT pricing claims were
  earlier flagged as pending marketing sign-off. `recoverChargesFromCustomer` adds
  an **offsetting credit** — it never zeroes the debit, because the wallet is
  debited either way.
- `dmtRateCardRows()` derives the rate card from `calcDmtTxn`, so the table,
  `/pricing.md` and the Excel sheet cannot drift.

> Superseded 2026-08-22: the old `DMT_SLABS` table deducted the ₹2.80 Eko
> charge **twice** (its `ekoPricing` column was in fact the correct gross
> commission) and resolved every amount to its slab's upper bound. The
> formula fixes both; the published "Earn up to" figure moved ₹36.77 → ₹39.57.

### How to update rates

1. Verification: edit `tiers` in `PRICED_APIS`. DMT: edit the constants in
   `dmt-pricing.ts` (the ledger derives). AePS/BBPS: edit `AEPS_*`,
   `BBPS_CATEGORIES` (`online` and/or `offline` slabs — and
   `bbps-operators.ts` for the Excel list).
   Connected Banking: edit `CB_*` constants (and set
   `CONNECTED_BANKING_ENABLED = true` — the product is currently disabled).
2. No other file changes needed — calculators, rate cards, JSON-LD,
   `/pricing.md` and the Excel workbook all derive from these configs.

## Product-page integration

`ProductPageLayout` shows a hero "View Pricing" CTA (deep link
`/pricing?apis={productId}`) and a "Starts at ₹X per verification" line when
`getPricedApisForProduct(productId)` is non-empty. Products without priced
APIs (e.g. `ip`) automatically show neither.

## URL param scheme

| Param  | Owner                      | Example                                                | Meaning                                                                                                                                                          |
| ------ | -------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tab`  | PricingTabs                | `tab=dmt`                                              | Active tab (`dmt` / `payments` / `banking`). Absent = verification (never written).                                                                              |
| `sel`  | PricingCalculator          | `sel=pan-lite:50000,bank-pennydrop:10000`              | Verification state — `apiId:volume` pairs.                                                                                                                       |
| `apis` | PricingCalculator          | `apis=pan`                                             | Deep-link entry. Accepts priced-API ids OR product ids (expands at `DEFAULT_VOLUME`). Normalised into `sel` after load.                                          |
| `gst`  | PricingCalculator          | `gst=1`                                                | Verification headline total includes GST                                                                                                                         |
| `pay`  | PaymentsCalculator         | `pay=dmt:5000:2500,bbps-electricity:1000:1500:offline` | Earnings state — `productId:monthlyTxns:avgAmount[:offline]` (avgAmount omitted for `aeps-mini`; the `offline` suffix only on BBPS lines using the 6-hour mode). |
| `dmt`  | DmtCalculator              | `dmt=2500:1000:50:80:0`                                | `amount:monthlyTxns:newSenders:newRecipients:recover` (recover = `1`/`0`). Written only after the user touches an input.                                         |
| `cb`   | ConnectedBankingCalculator | `cb=2:5000:10000`                                      | `bankUsers:monthlyTxns:avgAmount`. Written only after the user touches an input.                                                                                 |

Every writer uses the **functional `setSearchParams` updater** (debounced
300 ms, `replace: true`, `preventScrollReset: true`) and deletes/sets **only
its own keys** — UTM/tracking params and the other calculators' state always
survive. Unknown ids are dropped, duplicates deduped, values clamped.
Garbage params never crash the page.

**External URL changes are followed.** `PricingTabs` (`tab`),
`PaymentsCalculator` (`pay`) and `DmtCalculator` (`dmt`) re-read their key
when something else rewrites it while the page is mounted — the ⌘K earnings
card links to `/pricing?tab=…&pay=…` from `/pricing` itself. Each calculator
remembers its own last write (`lastWritten`) and ignores it, so the follow
never fights typing or slider drags. `serializeSelection` (`pay`) and
`serializeDmtInput` / `DMT_DEFAULT_INPUT` (`dmt`) live in the pricing data
files so the ⌘K card builds the same links and quotes the same numbers.

**Hash links survive the write-back.** `setSearchParams` drops the URL hash;
`ScrollToTop` scrolls to a hash target once it is rendered and visible
(polls up to 2 s — lazy routes and hidden tab panels render late) and scrolls
to top only on a pathname change, so the write-back never jumps the page.

## Cross-component handoff

- Verification rate card "+": dispatches `pricing:add-api`
  (`detail.apiId`), scrolls to `#calculator`; `PricingCalculator` listens.
- Payments rate card "+": dispatches `pricing:add-earnings-product`
  (`detail.productId`), scrolls to `#payments-calculator`;
  `PaymentsCalculator` listens.

## Lead attribution (Google Ads / UTM / calculator interest)

Implemented in `src/hooks/use-tracking-params.ts`:

- **Capture matcher** `isTrackingParam`: prefixes `utm_*`, `gad_*`, `gcl_*` +
  exact keys (`gclid`, `gbraid`, `wbraid`, `fbclid`, `msclkid`, `ttclid`,
  `twclid`, `li_fat_id`, `campaign_name`, `adgroup`, `matchtype`, `network`,
  `keyword`). Captured to localStorage (`eps_tracking_params`, envelope
  `{ params, capturedAt }`), first-touch (stored values win), expires 30 days
  after first capture (`TRACKING_TTL_MS`). A legacy sessionStorage record is
  migrated once on first read.
- **Console signup (interaction 521)**: `SignupWizard` POSTs the stored
  params as the JSON body of `/signup/profile`; the backend
  (`http/signup.ts` `parseAttribution`) forwards only `ATTRIBUTION_KEYS`
  (`gclid`, `fbclid`, `utm_source`, `utm_medium`, `utm_campaign`) — string
  values, trimmed, ≤200 chars, never blocking account creation — as fields on
  the SimpliBank `createPartialAccount` (521) request under the same names.
  Calculator selection is deliberately not sent.
- **First visited URL**: `captureFirstVisit` records the document's landing
  URL once per page load (localStorage `eps_first_visit`, `{ url,
  capturedAt }`, hash dropped, same 30-day TTL). First-touch, except an
  organic first landing is replaced by a later ad-attributed one. Only the
  real landing is recorded — the capture effect's own param re-append never
  counts. Feeds the CRM Lead's attribution fields after console signup; see
  `docs/features/crm-lead.md` → *Marketing attribution*.
- **URL re-append**: `useCaptureTrackingParams` (App root) re-appends stored
  tracking params to the URL after every internal navigation (replace, no
  history spam) — Zoho SalesIQ records page URLs, so attribution survives
  any link click. Works for plain `Link`s; no per-link wrapper needed.
- **Calculators never wipe foreign params**: each URL write-back only
  rewrites its own keys (see table above).
- **Calculator context**: verification selection is mirrored to
  sessionStorage (`saveCalculatorContext`) so leads capture API interest
  after the user leaves /pricing. (Payments/CB interest is NOT yet carried
  into lead context — known follow-up.)
- **Zoho form**: `buildLeadWebsiteUrl()` builds the CRM `Website` field
  (max 450 chars). Priority: origin+path → tracking params → calculator
  selection; degrades full `sel` → `apis=` ids only → no calculator;
  tracking params are never dropped — as a last resort the URL is cut to 450
  chars ending in `…` (the last param's value is then incomplete).
- **SalesIQ chat**: `openZohoChat` pushes `visitor.info` with tracking
  params + `apis_interested` before opening (best-effort). For a logged-in
  user it also pushes `visitor.name/email/contactnumber` so the operator sees
  a named visitor: `AuthProvider` keeps the identity in a module store via
  `setChatIdentity(chatIdentity(state))`, and `openZohoChat` applies it at
  open time (the widget lazy-loads, so it rarely exists when `/me` resolves).
  Logging out clears it. Requires `VITE_SHOW_USER_LOGIN=true` to be reachable.

## JSON-LD

`generatePricingJsonLd(faqs)` emits:

- Verification `OfferCatalog` (`#offers`) — one Offer per priced API.
- Connected Banking `OfferCatalog` (`#banking-offers`) — setup-fee Offer
  ("one-time, per bank per user") + per-txn-slab Offers.
- **No Offers for DMT/AePS/BBPS commissions** — they are income to the buyer,
  so Offer semantics would be wrong/misleading for rich results. They are
  covered by the FAQPage entries instead.
- FAQPage — grows automatically: the page passes
  `[...PRICING_FAQS, ...PAYMENTS_FAQS, ...CB_FAQS]` (the same combined array
  rendered in the visible FAQ section, keeping HTML and schema consistent).

## Markdown version (`/pricing.md`)

`src/lib/markdown/render-pricing.ts` generates an AI-agent-friendly Markdown
document from the same data modules (see docs/markdown-generation.md): the
verification rate card, the DMT slab table, AePS commissions + settlement
charges, the BBPS category table (with a pointer to the Excel operator list)
and the Connected Banking section, plus the combined FAQ set. Rate edits flow
into `/pricing.md` automatically.

## Offline Excel calculator (`/eps-pricing-calculator.xlsx`)

A downloadable companion workbook generated at build time from the same data
modules. **Eight sheets, in tab order:**

| Sheet                     | Purpose                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `Index`                   | First tab: what's inside + internal hyperlinks (`{ text, hyperlink: "#'Sheet Name'!A1" }`) to every sheet                            |
| `Verification Calculator` | Monthly COST estimate — usage inputs, line/subtotal/GST formulas                                                                     |
| `DMT Calculator`          | Per-txn ledger + monthly take-home — **all live formulas** (closed-form, no lookup table)                                            |
| `Payments Earnings`       | Monthly EARNINGS estimate for AePS/UPI Cash Withdrawal/BBPS — settlement-mode dropdown (BBPS), avg-amount + txn inputs; gross / TDS / net payout summary |
| `Connected Banking`       | Setup (₹75,000 × banks + GST) and monthly (per-txn slab IF + GST) blocks                                                             |
| `Verification Rate Card`  | Static verification reference                                                                                                        |
| `Payments Rate Card`      | Static AePS + UPI Cash Withdrawal reference + BBPS categories with both settlement modes side by side                                |
| `BBPS Operator Rates`     | Full operator list, frozen header + auto-filter                                                                                      |

- **Renderer**: `ssg/render-pricing-xlsx.ts` — pure `renderPricingXlsx(data)`
  → `Buffer` (unit-tested in `src/test/render-pricing-xlsx.test.ts`). It
  orchestrates per-sheet builders in `ssg/xlsx/` (`shared.ts` holds brand
  styling, the `PricingXlsxData` contract and the `SHEETS` name constants).
  Worksheets are created up-front so **tab order is independent of build
  order**.
- **DMT formulas**: fully closed-form, so there is no VLOOKUP and no
  cross-sheet range threading. `ROUND` must sit at the SAME points as
  `calcDmtTxn` — `ROUND(MAX(10,amt*1%),2)` → `ROUND(fee/(1+0.18),2)` →
  `−2.8` → `−ROUND(gross*0.02,2)` — or the workbook and the site disagree.
  AePS/BBPS slab products use nested `IF`s generated from their
  `AmountSlab[]`.
- **Plugin**: `vite-plugin-generate-xlsx.ts` (registered in `vite.config.ts`)
  mirrors the markdown plugin — `closeBundle` writes
  `dist/eps-pricing-calculator.xlsx`; dev middleware serves the route on the
  fly during `npm run dev`. All five data modules are loaded via
  `ssrLoadModule`, so the `exceljs` devDependency never reaches the client
  bundle (exceljs is CJS-only — the renderer loads it via `createRequire`
  because named ESM imports of CJS fail inside the node-ESM Vite config
  bundle).
- **Protection**: every sheet is protected **without a password** — only the
  light-gold input cells are editable. The goal is preventing accidental
  edits, not access control; "Unprotect Sheet" works without a prompt.
- **Entry points**: "Download Excel calculator" links in `QuoteSummary.tsx`
  and `EarningsSummary.tsx`, plus the operator-list pointer in
  `PaymentsRateTable.tsx`.

## Route registration (3 places)

`src/App.tsx` (lazy), `src/AppServer.tsx` (eager — `React.lazy` unsupported in
`renderToString`), `ssg/routes.ts` (`ROUTE_CHUNK_MAP` + `PRERENDER_ROUTES`,
which also feeds sitemap.xml). The tabs are client-side only — no new routes.
