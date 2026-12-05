# API Technical Specifications

> See also: [docs/ai-agent-platform.md](./ai-agent-platform.md) for the AI-agent artifact layer (`/agent/*`) generated from these specs.

The single source of truth for **endpoint-level REST details** of every Eko API
— method, path, headers, request params, request/response examples, nested
response field trees (with verification `imp` flags), and error scenarios. Rich
enough to drive product-page API previews, the LLM Markdown twins, and a future
standalone developer reference portal.

This data is kept **separate from product-page marketing content**
(`api-product-pages.ts`) so each concern has one home.

## Why a separate layer

Previously, partial technical data (`docsUrl`, `inputOutputPreview(s)`) was
embedded inside `api-product-pages.ts`, mixing marketing copy with API specs and
duplicating shared elements. It now lives in a dedicated, **DRY** config layer:
shared pieces (auth, common params, response envelope, error codes) are defined
once and composed; each API entry declares only what is unique to it.

## The model

```
one product (api-products.ts)  ──<  many APIs (api-specs.ts)
   e.g. "bank"                        bank-account-verification, bulk-bank-account-verification
```

`ApiSpec.productId` is a foreign key into `API_PRODUCTS` (`api-products.ts`).

## Files

| File                                | Responsibility                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/data/api-specs.ts`         | `API_SPECS: ApiSpec[]` (registry), `API_SPECS_MAP`, `getSpecsForProduct(productId)`                                                               |
| `src/lib/data/api-specs-common.ts`  | Types (`ApiSpec`, `ResponseField`, `ApiParam`), `COMMON_REQUEST_PARAMS`, `COMMON_RESPONSE_ENVELOPE`, `FINANCIAL_RESPONSE_ENVELOPE`, and resolvers |
| `src/lib/data/api-auth.ts`          | `AUTH_HEADERS`, `API_ENVIRONMENTS` (sandbox/production base URLs), `API_AUTH_INFO` (token-gen notes)                                              |
| `src/lib/data/api-error-codes.ts`   | `HTTP_STATUS_CODES`, `RESPONSE_STATUS_CODES` (business `status` codes), `AUTH_ERROR_CODES` (401 body codes 2483–2487), `TX_STATUS_CODES` + `txStatusSummary()`, `getErrorCodeMeaning()`        |
| `src/lib/data/api-spec-previews.ts` | Adapters that turn specs into product-page previews + docs links                                                                                  |

## DRY: deltas + resolvers

An `ApiSpec` stores **only what is unique** to that endpoint:

- `extraRequestParams` — API-specific params only. The common body params
  (`initiator_id`, `client_ref_id`) and all auth headers are **not** repeated
  here. (`user_code` is no longer a common param — endpoints that need it, e.g.
  AePS, declare it explicitly in `extraRequestParams`.)
- `responseData` — only the `data` subtree. The response envelope
  (`status`, `response_status_id`, `message`, `response_type_id`, plus
  `tx_status`/`txstatus_desc` for financial APIs) is **not** repeated here.
- `responseTypes` — the `response_type_id` values this endpoint branches on,
  with the next endpoint for each. Never hand-write that table into
  `description`; see [`responseTypes`](#responsetypes-branching-on-response_type_id).
- `financial: true` opts an endpoint into the financial response envelope
  (`tx_status`/`txstatus_desc`).
- `trxnTypeId` / `epsProductCode` — Eko's internal `trxn_type_id` and
  `eps_product_code` for the endpoint (source: the EPS portal API ↔ product-code
  mapping sheet). Optional; set both or neither (guarded in `api-specs.test.ts`).
  Exported to the agent bundle (→ MCP) and OpenAPI as `x-eko-trxn-type-id` /
  `x-eko-product-code` (on the operation and each `x-eko-variants` entry).
- `uatUnavailable: true` — UAT/sandbox is not provisioned for this endpoint;
  requests there return an error. Renders a warning on the docs page, in the
  Try-it console's UAT tab (Send stays enabled) and in the `.md` twin; exported
  as `uatUnavailable` (agent bundle) and `x-eko-uat-unavailable` (OpenAPI).
  Set per endpoint, not per product — e.g. DMT is unavailable on UAT, BBPS is not.

To reconstruct a full view (for a portal or preview), use the resolvers in
`api-specs-common.ts` — they merge the shared layer back in:

```ts
import { getSpecsForProduct } from "@/lib/data/api-specs";
import {
	resolveHeaders, // AUTH_HEADERS
	resolveRequestParams, // method-applicable COMMON_REQUEST_PARAMS (− omitted/overridden) + extraRequestParams
	buildSampleRequest, // request body example: override or generated from in:"body" examples
	resolveResponseFields, // envelope with data = responseData
} from "@/lib/data/api-specs-common";

const spec = getSpecsForProduct("pan")[0];
const headers = resolveHeaders(spec);
const params = resolveRequestParams(spec);
const fields = resolveResponseFields(spec);
```

## The `ApiSpec` shape

```ts
interface ApiSpec {
	id: string; // unique kebab id, e.g. "pan-lite"
	productId: string; // FK -> API_PRODUCTS.id
	name: string; // "PAN Lite"
	slug: string;
	summary: string;
	description?: string; // short text (used by .md twin / OpenAPI / agent bundle)
	descriptionFile?: string; // rich .md file basename (used by the docs page). Both may be set.
	// category is NOT stored here — it is derived from the product via
	// categoryForSpec(spec) (productId -> API_PRODUCTS[…].category).
	relevance?: "H" | "M" | "L";
	disabled?: boolean; // hide the endpoint everywhere — see "Hide (disable) an API"
	bestFor?: string;
	method: "GET" | "POST" | "PUT" | "DELETE";
	semantics?: ApiSemantics; // read-only / idempotent / billable / side effects — see "Semantics"
	path: string; // relative; full URL = environment baseUrl + path
	docsUrl?: string; // developer-portal reference link
	financial?: boolean; // adds the financial response envelope
	trxnTypeId?: number; // Eko trxn_type_id (set with epsProductCode)
	epsProductCode?: number; // Eko eps_product_code
	uatUnavailable?: boolean; // UAT not provisioned → warning in docs/Try-it/.md/OpenAPI
	extraRequestParams: ApiParam[]; // API-specific; same name overrides a common param
	// (ApiParam may carry format / enum / min / max / maxLength — see below)
	omitCommonParams?: string[]; // rare: drop a common param
	sampleRequest?: Record<string, unknown>; // optional override; else generated from in:"body" examples
	responseData: ResponseField[]; // the `data` subtree only
	sampleSuccessResponse: Record<string, unknown>;
	errorScenarios?: { scenario: string; statusCode?: number; example: object }[];
	responseTypes?: { id: number; meaning: string; next?: string }[]; // response_type_id routing
}
```

### Param constraints (`format`, `enum`, `min`/`max`, `maxLength`)

`ApiParam` carries optional, machine-readable constraints beside the prose
`description`. They are baked into `data/sdk-surface.json` and enforced by every
SDK **before** a request is signed (see "Value validation conformance" in
`docs/sdk-golden-vector.md`):

```ts
{ name: "dob", type: "string", required: true, format: "date" }
{ name: "client_ref_id", type: "string", required: false, format: "client-ref", maxLength: 20 }
```

- `format` names an entry in `src/lib/data/api-formats.ts` — the single
  registry of syntactic regexes (`date`, `mobile`, `pan`, `aadhaar`, `ifsc`,
  `pincode`, `lat-long`, `client-ref`). The build fails on an unknown name
  (`assertParamFormats`) and on a pattern outside the portable subset the five
  regex engines share (anchored, ASCII, no lookaround / backreferences / named
  groups — RE2 is the binding constraint).
- `enum` lists allowed values, compared as wire strings; `min`/`max` are
  inclusive numeric bounds; `maxLength` caps the wire string in UTF-8 bytes.

Seed constraints only where the param's own description already states the
rule, and check real UAT values before touching a common param — `initiator_id`
is on every endpoint, and a wrong `format` there rejects every call
client-side.

### `responseTypes` (branching on `response_type_id`)

Most EPS endpoints return a `response_type_id` identifying **which** response
shape came back, and integrators branch on it to pick the next call. Declare
those values as data — never as a hand-written table in `description`:

```ts
responseTypes: [
  { id: 308, meaning: "Sender not found", next: "dmt-onboard-sender" },
  { id: 309, meaning: "Sender found", next: "dmt-get-recipients" },
],
```

One field feeds every surface, so they cannot drift:

- the **Response types** table on `/docs/<slug>` and its `.md` twin;
- the OpenAPI operation description + example summaries (Scalar);
- `responseTypes` in the agent bundle → MCP `get_api`;
- an annotation beside every sample payload whose `response_type_id` matches,
  via `responseTypeFor(spec, payload)`.

`next` is a FK into the **documented** spec slugs. `assertResponseTypeSlugs`
(run from `build-agent-bundle.ts`) fails the build on a dangling target or a
duplicated id, so a stale slug can never ship as a dead link.

The meaning of an id is flow-specific — `308` routes to a different onboarding
endpoint per product — so these live per-spec rather than in a global registry.
Only declare the ids an endpoint actually branches on; the section is omitted
when `responseTypes` is unset.

Recipes (`api-recipes.ts`) branch on the same field: a `RecipeBranch` sets
**exactly one** of `onResponseTypeId` (the usual routing key) or `onStatus`
(financial endpoints, whose responses carry no `response_type_id`; `status` is
the envelope's success flag, `0` = success). Renderers call
`branchCondition(branch)` for the field name and value rather than assuming
either. A step that runs only for some requests sets `appliesWhen` (e.g.
`"amount > ₹5,000"`) instead of a branch — see the recipe notes in
`ai-agent-platform.md`.

### Semantics (`readOnly`, `idempotent`, `billable`, `sideEffects`)

Every spec of an **active** product must declare what a call does to the world:

```ts
semantics: {
	readOnly: false,
	idempotent: false,
	billable: true,
	sideEffects: ["moves-money"], // absent when readOnly; ≥1 entry otherwise
},
```

- Set it explicitly. Never infer it from `method` (POST lookups are read-only;
  `digilocker-verification-status` is a billable GET) or from `financial`.
- `idempotent: true` only with evidence. A wrong `true` invites a retry that
  duplicates a side effect.
- `billable` means Eko charges per call (verification price list, DMT charges).
  Commission the partner earns (AePS, BBPS) is not a charge.
- `SideEffect` values: `moves-money`, `sends-otp`, `consumes-otp`, `creates`,
  `updates`, `deactivates`, `enqueues`, `opens-session`.

`assertSemantics` runs inside `buildAgentBundle` over `getDocumentedSpecs()` and
fails the build when a label is missing or inconsistent. Specs of disabled
products may stay unlabelled; re-enabling the product fails the build until they
are labelled. Signed-off values and their evidence:
[`semantics-review-sheet.md`](semantics-review-sheet.md). Consumers: the agent
bundle (`semantics`), OpenAPI (`x-eko-semantics`, `x-eko-financial`), the SDK
surface (`retrySafe` from `isRetrySafe`), the transact MCP's annotations, and the
docs badges (`semanticBadges`, which shows a billable call's price from
`spec-prices.ts`).

A billable spec must have a price: add `specId` to its `PRICED_APIS` row (or an
entry in `spec-prices.ts` for a DMT / AePS charge). `spec-prices.test.ts`
enforces billable ↔ priced in both directions.

### `imp` flags ("What can you verify?")

`ResponseField` is a recursive tree (`children` for objects / arrays). Any field
— including deeply nested ones — can set `imp: true` to mark it as an important
verifiable field. Verification product pages surface these as the highlighted
"What can you verify?" outputs.

## Rich descriptions (markdown)

Description content is **GFM markdown**. It supports callouts, section headings
(`h2`–`h4`), ordered/unordered lists, tables, inline code, and
syntax-highlighted fenced code blocks. Two resolvers in `endpoint-descriptions.ts`
pick the right variant per sink:

| Resolver                  | Precedence                     | Used by                                      |
| ------------------------- | ------------------------------ | -------------------------------------------- |
| `resolveDescription`      | **file** → inline (rich wins)  | Docs HTML page only                          |
| `resolveShortDescription` | **inline** → file (short wins) | `.md` twin, OpenAPI/Scalar, agent/MCP bundle |

So a spec can carry BOTH: a long, rich `descriptionFile` for the docs page and a
short inline `description` for the text sinks. With only one set, both resolvers
fall back to it.

| Sink                                         | Resolver                  | How it renders                                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Docs page (middle pane)                      | `resolveDescription`      | `MarkdownProse.tsx` — `react-markdown` + `remark-gfm` + `remarkCallout`; code via `MarkdownCodeBlock.tsx` (prism, own `--mdc-*` theme), callouts via `Callout.tsx`. `h1` is stripped (the endpoint title owns it). |
| `.md` twin (`render-doc.ts`)                 | `resolveShortDescription` | inserted raw — any callouts stay native GitHub-alert blockquotes                                                                                                                                                   |
| OpenAPI → Scalar (`build-openapi.ts`)        | `resolveShortDescription` | CommonMark in the operation `description` (primary spec only for grouped path+method variants)                                                                                                                     |
| Agent bundle / MCP (`build-agent-bundle.ts`) | `resolveShortDescription` | raw string                                                                                                                                                                                                         |

**Callouts** use GitHub-alert syntax (no dependency — `remark-callout.ts` is a
hand-rolled mdast transform):

```md
> [!WARNING]
> You need to **encrypt the Aadhaar number** before passing it.
```

Supported types: `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`, `DANGER`.

**Fenced code blocks** are highlighted (prism); register any extra grammar in
`src/lib/docs/prism-setup.ts` (e.g. `java` is registered there). Unknown
languages fall back to plain text — they never throw.

### Inline vs external (`descriptionFile`)

For short descriptions use the inline `description` string. For long/rich ones
(callouts + code), author a markdown file under
`src/content/docs/endpoints/<name>.md` and set `descriptionFile: "<name>.md"`.
This keeps `api-specs.ts` lean and gives real markdown editing. Set **both** when
the docs page should show the rich file but the `.md` twin / OpenAPI / agent
bundle should stay concise.

> Note: MDX is excluded from `content/docs/endpoints/**` (`ssg/mdx-options.ts`)
> so these files load as raw text, not compiled components.

## Authentication

Every call sends the same auth headers (`developer_key`, `secret-key`,
`secret-key-timestamp`, `content-type`). The `secret-key` is
`base64(HMAC-SHA256(timestamp, base64(access_key)))`. Full details + key types + environments are in
`api-auth.ts` (`API_AUTH_INFO`), sourced from
<https://developers.eko.in/docs/auth>. **Never** hard-code an `access_key` in
source.

## How consumers use it

- **Product pages** — `ProductDetailPage.tsx` calls `getApiPreviewsForProduct()`
  and `getProductDocsUrl()` (from `api-spec-previews.ts`) and passes the derived
  previews + docs link into `ProductPageLayout`. The on-page preview is capped;
  the full set powers the developer reference.
- **Markdown / LLM twins** — `render-product.ts` and `render-products-index.ts`
  take the product's specs as an optional argument (default = registry lookup),
  so they stay pure and unit-testable. See [markdown-generation.md](markdown-generation.md).

## Add or edit an API

1. Add/modify an `ApiSpec` object in `api-specs.ts`. Set `productId` to an
   existing `API_PRODUCTS` id; declare **deltas only** (skip common params, auth
   headers, and the response envelope — the resolvers add them).
2. For verification APIs, mark the verifiable response fields with `imp: true`.
3. Set `semantics` (see [Semantics](#semantics-readonly-idempotent-billable-sideeffects));
   the build fails without it. Add a row to `semantics-review-sheet.md`.
   Set `financial: true` for money-debit endpoints (adds the financial response envelope).
   Add `trxnTypeId` + `epsProductCode` when known, and `uatUnavailable: true`
   if the API is not available on UAT (it then returns an error there).
4. If the endpoint's `response_type_id` decides the next call, declare
   `responseTypes` — the table, the OpenAPI description and the sample
   annotations all generate from it. See
   [`responseTypes`](#responsetypes-branching-on-response_type_id).
5. For a rich description (callouts, code, headings), author
   `src/content/docs/endpoints/<name>.md` and set `descriptionFile: "<name>.md"`
   — optionally alongside a short inline `description` for the `.md` twin /
   OpenAPI / agent bundle. See [Rich descriptions](#rich-descriptions-markdown).
6. Verify: `npx tsc --noEmit`, `npm run test`, then `npm run build` and check the
   product's `.md` twin (e.g. `dist/products/<slug>.md`) renders the new preview.

## Hide (disable) an API

To stop shipping an endpoint, set `disabled: true` on its spec — **do not delete
the object**. The researched request/response data survives in the file, and
re-enabling is a one-word change.

The filter is applied once, at the `API_SPECS` export in `api-specs.ts`
(`enabledSpecs(ALL_API_SPECS)`), so a disabled spec disappears from every surface
with no other edit: docs page + sidebar nav, product-page previews, `.md` twins,
`llms.txt` / `llms-full.txt`, the command-palette search index, `openapi.json`,
the agent bundle (and therefore MCP, the JS/PHP SDK surfaces, the Postman
collection, mock-server fixtures and the context packs), the prerender routes and
`sitemap.xml`. The raw literal `ALL_API_SPECS` is module-private and must stay
that way — there is no runtime accessor for disabled specs, by design.

**Clean up inbound references in the same change**, or the build/tests fail:

| Pointer                                                                                  | Guard                                     |
| ---------------------------------------------------------------------------------------- | ----------------------------------------- |
| A recipe `step.specSlug` or branch `goto`                                                | `assertRecipeSlugs` throws at build       |
| Another spec's `responseTypes[].next`                                                    | `assertResponseTypeSlugs` throws at build |
| A curated `relatedLinks[].slug`                                                          | asserted in `docs-registry.test.ts`       |
| A hard-coded `API_SPECS_MAP["<id>"]` (e.g. the `/docs` showcase spec, code-sample tests) | becomes `undefined` — update the caller   |
| A `PricedApi.specId` in `api-pricing.ts` (rate-card row)                                 | `spec-prices.test.ts` — set `disabled: true` on the row |

Loud failure is deliberate: a half-removed endpoint leaving a recipe with a
missing step is exactly the drift these guards exist to catch. Note this is a
different mechanism from the `-status` convention, which only hides async-job
pollers from the _marketing_ surface while keeping their docs pages.

Hand-written marketing copy (product-page hero/FAQ in `api-product-pages.ts`,
`industries.ts` / `solutions.ts` chips and blurbs, standalone pages) is not
derived from specs — scrub names and capability claims by hand; add removed
chip names to `STALE_DISPLAY_CHIPS` in `curated-api-refs.test.ts`.

Currently disabled: `bbps-transaction-status` (alias of `transaction-inquiry`);
`pan-fetch`, `pan-advanced`, `pan-bulk-verify`, `pan-bulk-status`
(discontinued by the provider, 2026-12).

## Data provenance & caveat

`API_SPECS` was initially populated by scraping
<https://developers.eko.in>. Some response shapes — for JavaScript-rendered or
rate-limited portal pages — were seeded from curated samples rather than the live
page. Treat those as best-effort and reconcile against live API calls before
relying on them as authoritative.
