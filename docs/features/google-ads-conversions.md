# Google Ads "Signup complete" conversion

When a lead who arrived from a Google ad finishes self-serve signup (e-sign done,
console home reachable), eps-backend reports an offline click conversion to
Google Ads. Bidding then learns which clicks became real partners rather than
which clicks reached a form.

The code ships **dark**: nothing is sent until `GOOGLE_ADS_ENABLED=true`.
It authenticates as a Google user through an OAuth client and refresh token
that this repo mints itself (`npm run auth:google -w packages/eps-backend`).
The Google Ads conversion action is named **EPS E-sign agreement complete**
(category _Sign-up_). Follow the [setup checklist](#setup-checklist) to arm it.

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

| Var                                      | Required         | Notes                                                                              |
| ---------------------------------------- | ---------------- | ---------------------------------------------------------------------------------- |
| `GOOGLE_ADS_ENABLED`                     | arms the feature | `true` = every var below except the MCC id is required (boot error otherwise)      |
| `GOOGLE_ADS_CLIENT_ID`                   | when enabled     | OAuth client of type **Desktop app** (step 1)                                      |
| `GOOGLE_ADS_CLIENT_SECRET`               | when enabled     | **Secret**                                                                         |
| `GOOGLE_ADS_REFRESH_TOKEN`               | when enabled     | **Secret.** Minted by `npm run auth:google` with the `datamanager` scope (step 2)  |
| `GOOGLE_ADS_CUSTOMER_ID`                 | when enabled     | Ads account that owns the conversion action. Dashes allowed                        |
| `GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID` | when enabled     | The "EPS E-sign agreement complete" action's Conversion type ID. eps-backend only  |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID`           | optional         | Manager (MCC) id, when the token's Google user reaches the account through the MCC |
| `GOOGLE_ADS_DEVELOPER_TOKEN`             | ignored          | Data Manager takes none; harmless if present                                       |

Enabled with a value missing fails boot, naming every missing var. A
half-configured deploy never looks armed while it drops conversions.

## Setup checklist

Do this once per environment (only prod needs it). Steps 1–2 need Owner or
Editor on a Google Cloud project; steps 3–4 need Admin on the Google Ads
account. An existing OAuth client and refresh token can be reused if they
satisfy steps 1–2 (Desktop app client, both scopes, token minted after
publishing).

1. **Google Cloud project and OAuth client.** In the
   [Cloud Console](https://console.cloud.google.com/), pick or create a project.
   - **Enable the Data Manager API**:
     <https://console.cloud.google.com/apis/library/datamanager.googleapis.com>.
   - **Consent screen**: **APIs & Services → OAuth consent screen** (newer
     consoles redirect to **Google Auth Platform**). If none exists, create it:
     app name, support email, and user type _Internal_ (Google Workspace, users
     in your domain only) or _External_. Scopes need not be listed here; the
     token script requests them. Then open **Audience**:
     - **User type _Internal_**: no token expiry issue, done.
     - **User type _External_**: **Publishing status** must read **In
       production**. In _Testing_, refresh tokens die after 7 days and
       conversions silently stop a week after deploy. If it says _Testing_,
       click **Publish app**. A "verification required" notice (the Ads and
       Data Manager scopes are sensitive) does not block internal use: the
       signing-in user sees "Google hasn't verified this app" once and
       continues via **Advanced → Go to app**.
     - **Publish before minting the token (step 2).** A token minted while the
       app was in _Testing_ keeps its 7-day life after publishing; re-mint it.
   - **OAuth client**: **APIs & Services → Credentials → Create credentials →
     OAuth client ID** (or **Google Auth Platform → Clients → Create client**),
     application type **Desktop app**. Copy the client ID and secret →
     `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`. A _Web application_
     client fails with `redirect_uri_mismatch`; the script relies on Desktop
     clients accepting any loopback redirect.
2. **Mint the refresh token** on a machine with a browser, from the repo root:

   ```bash
   GOOGLE_ADS_CLIENT_ID=... GOOGLE_ADS_CLIENT_SECRET=... \
     npm run auth:google -w packages/eps-backend
   ```

   (Without the env vars it prompts for both.) It opens Google's consent page
   and catches the redirect on `http://localhost:3000` (`AUTH_PORT=...` to
   change). Sign in as the Google user that will own the uploads and leave
   **both** permissions ticked (Data Manager and Google Ads); the script fails
   if one was unticked. It prints `GOOGLE_ADS_REFRESH_TOKEN=...` (secret).
   - That user needs **Standard** (or Admin) access on the Ads account, or on
     a manager (MCC) account above it, then set `GOOGLE_ADS_LOGIN_CUSTOMER_ID`
     to the MCC id.
   - `No refresh_token in response`: Google issues one only on the first
     consent. Revoke the app at <https://myaccount.google.com/permissions> and
     re-run.
   - `GOOGLE_ADS_CUSTOMER_ID` is the Ads account id shown top-right in Google
     Ads (`123-456-7890`; dashes allowed). It must be the account that owns
     the conversion action.
3. **Conversion action.** Data Manager only accepts an action of type
   `UPLOAD_CLICKS`, whose conversion source the UI shows as **Website (Import
   from clicks)**. Do **not** create it from the CRM connector data source
   (e.g. _Zoho CRM_, if the account has one connected): a CRM-connector action
   is a different type and the upload is rejected.

   Guided setup (Goals → Conversions → new conversion action):
   1. **Get started.** Tick only **Conversions offline** → **Edit data
      sources** → **Skip this step and set up a data source later** (no
      connector: the API feeds it). Tick the customer-data policy checkbox if
      _Done_ requires it (we send click ids only). The row now lists _Connect
      data source later_ (beside any existing connection). **Save and continue**.
   2. **Category.** **See all → Sign-up** ("creates an account"). Not
      _Converted lead_ (a later, paid stage, where a CRM import usually
      sits) and not _Qualified lead_. **Save and continue**.
   3. **+ Create conversion** → source **Connect data source later** →
      Conversion settings:
      - Action optimisation: **Secondary** to start. _Sign-up_ is an account
        default goal; if it already holds another action (e.g. a website
        tag on the signup form), Primary would count each signup twice in
        bidding. Promote it (and demote the other) once uploads look right.
      - Conversion name: **`EPS E-sign agreement complete`**.
      - Value: same value for each conversion (INR); the upload sends none, so
        this value is used for every signup.
      - Count **One**, click-through window **90 days**, attribution
        Data-driven. The engaged-view window is irrelevant to click uploads.
      - **Done**. The row reads _Connect data source later · Event to be set
        up later · EPS E-sign agreement complete_.
   4. **Save and continue** → **Summary** → finish.

   The classic flow works too: New conversion action → Import → _CRM, files or
   other data sources_ → _Track conversions from clicks_.

   Get the id: Conversions → click the action → **Details** tab → the number
   next to **Conversion type ID** → `GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID`.
   On that tab, also confirm the source reads _Website (Import from clicks)_.

4. **Auto-tagging.** Google Ads → Admin → Account settings → Auto-tagging:
   **on**. Without it ad clicks carry no `gclid`.
5. **Give the new action a few hours** before judging the first uploads. With
   the Google Ads API, a brand-new action rejected imports for ~6 hours
   (`TOO_RECENT_CONVERSION_ACTION`); assume the same lag here.
6. **Deploy.** Put `GOOGLE_ADS_ENABLED=true` and the other `GOOGLE_ADS_*`
   values from the [env table](#env-vars-eps-backend) into the VM's
   `/deploy/.env`, and redeploy
   eps-backend. Confirm boot is clean (`docker logs`). A config error names the
   offending var.
7. **Verify** (see below).

### Giving teammates access

Managing the OAuth setup and minting a token need different access.

**Manage OAuth clients and the consent screen** (Google Cloud IAM): IAM &
Admin → IAM → **Grant access** → their Google account or a Google Group →
roles:

- **OAuth Config Editor**: consent screen (branding, audience, publishing).
- **Client Auth Config Editor**: create and edit OAuth clients, view and reset
  secrets.
- **Service Usage Admin** (optional): enable APIs such as Data Manager.

**Editor** covers all of these but grants broad access to the whole project.

**Mint a token** (`npm run auth:google`): no Cloud role is needed.

- Share the client ID and secret through a password manager.
- The consent screen must admit them: _Internal_ = anyone in the Workspace
  domain; _External_ + _In production_ = anyone; _External_ + _Testing_ =
  only accounts listed under **Audience → Test users**.
- The token acts as whoever signed in, so they need **Standard** (or Admin)
  access in Google Ads → Admin → **Access and security** (on the manager
  account if access goes through one).

A token dies when its owner loses Ads access or leaves. Mint the production
token from a shared role account (e.g. a dedicated Workspace mailbox) rather
than a personal one.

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

| Line                                                             | Meaning                                                                            |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `[ads] signup conversion sent`                                   | Accepted by Data Manager (matching happens later, async)                           |
| `[ads] signup conversion skipped: no click id`                   | Lead's first landing was not a Google ad click. Expected for organic/other sources |
| `[ads] signup conversion pending: Lead has no First_Visited_URL` | Attribution sync had not landed. Stays pending                                     |
| `[ads] signup conversion failed (stays pending)`                 | Token grant, Zoho or Data Manager error. `err` carries Google's body               |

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
