# Google Ads "Signup complete" conversion

When a lead who arrived from a Google ad finishes self-serve signup (e-sign done,
console home reachable), eps-backend reports an offline click conversion to
Google Ads. Bidding then learns which clicks became real partners rather than
which clicks reached a form.

The code ships **dark**: nothing is sent until `GOOGLE_ADS_ENABLED=true`.
It reuses the **same `GOOGLE_ADS_*` variables as `eps-marketing-agent`**
(same OAuth client and refresh token), so one `.env` block serves both.
Follow the [setup checklist](#setup-checklist) to arm it.

## Why the Data Manager API, not the Google Ads API

Since **2026-06-15**, Google refuses `ConversionUploadService.UploadClickConversions`
with `CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE` for any Google Cloud project (or
legacy developer token) that had no offline-conversion uploads between
2025-12-17 and 2026-06-15. EPS had none, so new integrations must use the
[Data Manager API](https://developers.google.com/data-manager/api/devguides/events/google-ads/offline/send-events)
`POST https://datamanager.googleapis.com/v1/events:ingest`.

The Data Manager API does **not** use a Google Ads developer token. Developer
tokens were sunset on 2026-09-09 in favour of Google Cloud projects.

## Flow

1. The browser keeps the first ad landing URL (`eps_first_visit`,
   `src/hooks/use-tracking-params.ts`). An organic first landing is replaced by
   a later ad landing.
2. During signup the lead store syncs it to the Zoho Lead's `First_Visited_URL`
   via `POST /crm/lead/attribution` (see [crm-lead.md](crm-lead.md#marketing-attribution)).
3. When signup state turns `done`, `respond()` in
   `packages/eps-backend/src/http/signup.ts` calls the recorder for
   `state.crmLeadId`. This runs before the developer-session upgrade and does
   not depend on it. It is fire-and-forget, so neither Zoho nor Google adds
   latency to the response.
4. The recorder (`packages/eps-backend/src/signup/ads-conversion.ts`):
   - reads KV `ads:signup-conv:<leadId>`. If it holds `sent` or `skipped`, it
     stops. Otherwise it keeps the stored completion time, or stores "now" on
     the first attempt.
   - reads the Lead's `First_Visited_URL` and extracts every `gclid` / `gbraid`
     / `wbraid` present (`adsClickIdsFromUrl`). It drops an id that was cut by
     URL truncation.
   - no URL yet → stays **pending**, because the attribution sync may land later.
     URL with no Google click id → `skipped`.
   - sends one event via `src/clients/google-ads.ts`: `eventSource: WEB`, the
     original completion time, and `transactionId: eps-signup-<leadId>`. Google
     dedupes on that id, so concurrent or repeat sends are harmless. Then it
     marks the record `sent`.
5. On failure the record stays pending. The next `done` response for that user
   retries it with the original timestamp. That only happens if they still hold
   a signup cookie, so most failures need the [manual backfill](#manual-backfill).

KV records expire after 90 days, the maximum click-through window.

## Env vars (eps-backend)

| Var | Required | Notes |
| --- | --- | --- |
| `GOOGLE_ADS_ENABLED` | arms the feature | `true` = every var below except the MCC id is required (boot error otherwise) |
| `GOOGLE_ADS_CLIENT_ID` | when enabled | OAuth client, shared with eps-marketing-agent |
| `GOOGLE_ADS_CLIENT_SECRET` | when enabled | **Secret** |
| `GOOGLE_ADS_REFRESH_TOKEN` | when enabled | **Secret.** Must carry the `datamanager` scope (see step 2) |
| `GOOGLE_ADS_CUSTOMER_ID` | when enabled | Ads account that owns the conversion action. Dashes allowed |
| `GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID` | when enabled | The "EPS Signup complete" action id. eps-backend only |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | optional | Manager (MCC) id, when the token's Google user reaches the account through the MCC |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | ignored | Fine to leave in a block copied from eps-marketing-agent; Data Manager takes none |

Enabled with a value missing fails boot, naming every missing var. A
half-configured deploy never looks armed while it drops conversions.

## Setup checklist

Do this once per environment (only prod needs it). Steps 1–2 reuse the
eps-marketing-agent OAuth setup (`eps-marketing-agent/docs/google-ads.md`);
steps 3–4 need Admin access on the Google Ads account.

1. **Enable the Data Manager API** in the Google Cloud project that owns the
   eps-marketing-agent OAuth client (`GOOGLE_ADS_CLIENT_ID`):
   <https://console.cloud.google.com/apis/library/datamanager.googleapis.com>.
   While there, check APIs & Services → OAuth consent screen → publishing
   status is **In production**. In *Testing*, refresh tokens die after 7 days
   and conversions silently stop a week after deploy.
2. **Re-mint the refresh token with both scopes.** The current token was minted
   with `adwords` only and gets `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT` from Data Manager.
   In `eps-marketing-agent/packages/collector/scripts/get-google-refresh-token.ts`
   set `SCOPE` to the space-separated pair
   `https://www.googleapis.com/auth/adwords https://www.googleapis.com/auth/datamanager`,
   run `npm run auth:google -w packages/collector` signed in as the same Google
   user, and put the new `GOOGLE_ADS_REFRESH_TOKEN` in **both** apps' `.env`.
   That user needs **Standard** (or Admin) access on the Ads account (or on the
   MCC, then set `GOOGLE_ADS_LOGIN_CUSTOMER_ID`).
3. **Conversion action.** Google Ads → Goals → Conversions → New conversion
   action → Import → *CRM, files or other data sources* → *Track conversions
   from clicks*. Settings:
   - Name `EPS Signup complete`, category *Sign-up* (or *Qualified lead*).
   - Count **One**, click-through window **90 days**.
   - Value: one fixed value, or none. The upload sends no value, so the
     action's default is used.
   - Primary vs Secondary: Primary only if Smart Bidding should optimise for
     it. Don't also fire a GTM/gtag conversion into this same action, or it
     will double-count.

   Copy the action id from the URL (`ctId=`) → `GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID`.
4. **Auto-tagging.** Google Ads → Admin → Account settings → Auto-tagging:
   **on**. Without it ad clicks carry no `gclid`.
5. **Give the new action a few hours** before judging the first uploads. With
   the Google Ads API, a brand-new action rejected imports for ~6 hours
   (`TOO_RECENT_CONVERSION_ACTION`); assume the same lag here.
6. **Deploy.** Copy the marketing-agent `GOOGLE_ADS_*` block into the VM's
   `/deploy/.env`, add `GOOGLE_ADS_ENABLED=true` and
   `GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID`, and redeploy
   eps-backend. Confirm boot is clean (`docker logs`). A config error names the
   offending var.
7. **Verify** (see below).

## Verify

**Dry run** (no conversion recorded), with the same `.env` values loaded in
your shell:

```bash
TOKEN=$(curl -s https://oauth2.googleapis.com/token \
  -d client_id="$GOOGLE_ADS_CLIENT_ID" -d client_secret="$GOOGLE_ADS_CLIENT_SECRET" \
  -d refresh_token="$GOOGLE_ADS_REFRESH_TOKEN" -d grant_type=refresh_token \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["access_token"])')
curl -sS https://datamanager.googleapis.com/v1/events:ingest \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{
    "destinations":[{"operatingAccount":{"accountType":"GOOGLE_ADS","accountId":"CUSTOMER_ID"},
      "productDestinationId":"CONVERSION_ACTION_ID"}],
    "events":[{"adIdentifiers":{"gclid":"TEST_GCLID"},
      "eventTimestamp":"2026-12-13T10:00:00Z","transactionId":"dry-run","eventSource":"WEB"}],
    "validateOnly":true}'
```

A `{"requestId": ...}` reply means auth, account access and destination are
all right. `ACCESS_TOKEN_SCOPE_INSUFFICIENT` means the token lacks the
`datamanager` scope (step 2). `PERMISSION_DENIED` means the token's user lacks
Ads access, the MCC id is missing, or an id is wrong.

**Live.** Land on `https://eps.eko.in/?gclid=<real gclid from a test ad click>`,
complete signup with a test mobile, then:

- Backend log shows `[ads] signup conversion sent { leadId, requestId, ids }`.
- Google Ads → Goals → Conversions → the action → **Uploads / Diagnostics**
  shows the import within a few hours.

## Log lines

| Line | Meaning |
| --- | --- |
| `[ads] signup conversion sent` | Accepted by Data Manager (matching happens later, async) |
| `[ads] signup conversion skipped: no click id` | Lead's first landing was not a Google ad click. Expected for organic/other sources |
| `[ads] signup conversion pending: Lead has no First_Visited_URL` | Attribution sync had not landed. Stays pending |
| `[ads] signup conversion failed (stays pending)` | Token grant, Zoho or Data Manager error. `err` carries Google's body |

An accepted `requestId` is not a match. Google matches asynchronously, and
click-level problems (expired click, click not found, too-new action) show up
in the conversion action's diagnostics, not in this response.

## Manual backfill

For failed or pending records, use Zoho to find Leads that converted in the
period and have `gclid=` in `First_Visited_URL`. Upload them as a CSV through
Google Ads → Goals → Uploads, using `Google Click ID`, `Conversion Name` and
`Conversion Time` (the signup completion time, e.g. the Lead's conversion or
modified time). Use the same conversion action.

## Not done yet

- **Enhanced conversions for leads** (hashed mobile/email) would match signups
  without a gclid, e.g. cross-device. It is deferred until legal confirms the
  privacy-policy wording and the Google Ads customer-data terms are accepted.
  The Data Manager event already has a `userData` slot for it.
- **No retry sweeper.** Failures are retried only on a revisit, or backfilled by
  hand. Add one if the `failed` log lines show real losses.
- **Serverless.** The send is fire-and-forget, which is safe on the long-lived
  VM process. A Vercel/serverless deploy (`api/index.ts`) would need it awaited.
