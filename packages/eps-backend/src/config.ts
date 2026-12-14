import { createPublicKey } from "node:crypto";
import { type EkoLogLevel, parseEkoLogLevel } from "./audit/ekoLog";

export interface Config {
	port: number;
	jwtSecret: string;
	accessTtlSec: number;
	refreshTtlSec: number;
	adminRefreshTtlSec: number;
	/**
	 * DEV/UAT ONLY. Echoes the upstream-returned OTP back to the caller from
	 * `/auth/otp/start` so testers need no SMS. MUST stay false in production:
	 * it would hand anyone who knows a mobile number that number's login code.
	 */
	demoOtp: boolean;
	/**
	 * `DEV_ADMIN_LOGIN=true` mounts `POST /auth/admin/dev-login`, which mints an
	 * admin session with no OAuth — local dev only. `loadConfig` refuses to boot
	 * with it under `NODE_ENV=production` or Secure cookies, so a copied `.env`
	 * stops a deployed server from starting rather than opening it.
	 */
	devAdminLogin: boolean;
	cookieSecure: boolean;
	cookieSameSite: string;
	adminPostLoginRedirect: string;
	corsOrigins: string[];
	redisUrl?: string;
	kvEncryptionKey?: string;
	redisTlsRejectUnauthorized: boolean;
	/**
	 * SQLite file for ⌘K search logs (`ANALYTICS_DB_PATH`). Unset = in-memory:
	 * fine locally, but every restart empties it, so production must set it to
	 * a path on a mounted volume.
	 */
	analyticsDbPath?: string;
	eko: {
		scheme: string;
		host: string;
		port: number;
		path: string;
		/**
		 * Full upstream URL for interaction 154 (transaction history), which lives
		 * on a different box AND an older API version than everything else — its
		 * own scheme, host, port and path.
		 *
		 * Every part is an optional `SIMPLIBANK_HISTORY_API_*` override that falls
		 * back to the matching `SIMPLIBANK_API_*` value, so a deploy that shares
		 * one box only needs the path (connect-api switches the same way in
		 * `utils/url.js:70-99`, pinning `/ekoicici/v1/request` against
		 * `/ekoicici/v2/request` for the default).
		 */
		historyUrl: string;
		developerKey: string;
		initiatorId: string;
		userCode: string;
		defaultOrgId: number;
		/**
		 * Per-request abort for direct SimpliBank calls. UAT regularly answers
		 * interaction 151 in 10-11s, which the old hardcoded 10s default aborted —
		 * a slow upstream read arriving as a 502 on `/me`.
		 */
		timeoutMs: number;
		logLevel: EkoLogLevel;
		/**
		 * DEV/UAT ONLY. Skips the EPS-business-partner gate (org 1 / user_type 23)
		 * so ANY authenticated Eloka user — retailer, distributor, agent — earns a
		 * developer session. For testing the console with existing test mobiles.
		 * MUST stay false in production: it opens the developer portal to the whole
		 * Eloka user base.
		 *
		 * Lives in the `eko` block because both auth paths need it and both already
		 * receive it: the direct client takes `Config["eko"]`, the connect provider
		 * takes the whole config.
		 */
		devAllowAnyUserType?: boolean;
	};
	/**
	 * Present only when `CONNECT_API_BASE_URL` is set, which selects Eloka's
	 * connect-api as the auth provider instead of calling SimpliBank's OTP
	 * interactions directly. Absent → the original direct path (the default).
	 */
	connectApi?: {
		baseUrl: string;
		/**
		 * The connect-api org this portal authenticates against, and the org a
		 * profile must belong to to earn a developer session. 1 = Eko.
		 */
		orgId: number;
		timeoutMs: number;
	};
	/**
	 * Present only when `CONTEXT_BUNDLE_URL` is set, which mounts the anonymous
	 * eps-context-mcp server at `/context/*` (public: mcp.eko.in/context/mcp).
	 * Absent → those routes do not exist at all.
	 */
	contextMcp?: {
		/** Live agent bundle, re-validated on `ttlSec` so docs edits reach agents. */
		bundleUrl: string;
		ttlSec: number;
	};
	/**
	 * Present only when a provider AND key are configured, which is what mounts
	 * `POST /chat/ask`. Absent → the route answers 503 CHAT_DISABLED and the
	 * feature is dark. Chat also needs `contextMcp` for its bundle.
	 */
	chat?: {
		provider: "anthropic" | "openai" | "openrouter";
		model: string;
		apiKey: string;
		/** Overrides the provider default (self-host, gateway, OpenRouter). */
		baseUrl?: string;
		/**
		 * Monthly cost guard in USD; 0 disables it. Requires both prices — they
		 * cannot be inferred from an arbitrary model id or base URL, and guessing
		 * would silently misprice every request.
		 */
		monthlyBudgetUsd: number;
		inputPerMTok: number;
		outputPerMTok: number;
	};
	/**
	 * Present only when `ACTIVATION_FEE_WEBHOOK_URL` is set, which is what makes
	 * `POST /activation-fee/intimate` able to send. Absent → the route still
	 * mounts and answers 503 ACTIVATION_FEE_DISABLED, so a partner sees "we
	 * can't take this right now" rather than a 404 on a page they were sent to.
	 *
	 * The URL is a secret: it is an unauthenticated webhook that mails Eko
	 * staff, so it must never reach the browser bundle.
	 */
	activationFee?: {
		webhookUrl: string;
		/**
		 * Mailboxes the intimation is addressed to, from
		 * `ACTIVATION_FEE_RECIPIENTS`. Required whenever the webhook is set —
		 * there is no default, so no deployment can mail a stale team.
		 */
		recipients: string[];
		timeoutMs: number;
	};
	/**
	 * Eko's activation-fee collection account, as the partner is shown it. Kept
	 * apart from `activationFee` because the page shows where to pay even on a
	 * deployment with no webhook to report the payment through. Absent unless the
	 * account name, number and IFSC are all set, so a partner is never shown part
	 * of an account. See {@link parseActivationFeeBank}.
	 */
	activationFeeBank?: ActivationFeeBank;
	github: {
		clientId: string;
		clientSecret: string;
		callbackUrl: string;
		repo: string;
		editBase: string;
		prodBase: string;
	};
	zoho: {
		enabled: boolean;
		/**
		 * REST API host, e.g. `https://www.zohoapis.in`. Trailing slash stripped.
		 * NOT `crmRecordBaseUrl` — see below.
		 */
		baseUrl: string;
		/** OAuth refresh-token grant. Required when `enabled`. */
		clientId?: string;
		clientSecret?: string;
		refreshToken?: string;
		/**
		 * Zoho's OAuth accounts host, e.g. `https://accounts.zoho.in`. Derived from
		 * `baseUrl` when unset; set explicitly for a custom domain or a data centre
		 * whose accounts host does not follow the `zohoapis` → `accounts.zoho` shape.
		 */
		accountsUrl: string;
		/**
		 * Base of a CRM **record URL** in the Zoho web app, including the org
		 * segment — e.g. `https://crm.zoho.in/crm/org60006414357`. Deliberately
		 * NOT `baseUrl`, which is the REST API host that lead enrichment calls:
		 * the two differ by host AND path, so reusing one for the other produces
		 * links that 404.
		 *
		 * Absent → record links are simply omitted. A missing convenience link is
		 * not worth refusing to boot over, unlike a missing mail recipient.
		 */
		crmRecordBaseUrl?: string;
	};
	/**
	 * Production RSA public key partners use to encrypt Aadhaar numbers — Base64
	 * DER `SubjectPublicKeyInfo`, whitespace stripped. Served only to `active`
	 * developers via `GET /credentials/aadhaar-key`; kept out of the repo and the
	 * public site bundle. Absent → that route answers 404 `NOT_CONFIGURED`.
	 */
	aadhaarRsaPublicKeyProd?: string;
	/**
	 * Present only when `GOOGLE_ADS_ENABLED=true`, which arms the
	 * "signup complete" offline conversion sent to Google Ads through the Data
	 * Manager API. Absent → no conversion is ever sent. See
	 * docs/features/google-ads-conversions.md for the setup checklist.
	 */
	googleAds?: GoogleAdsConfig;
}

/** Service-account credentials + Ads destination for Data Manager uploads. */
export interface GoogleAdsConfig {
	/** OAuth client (Desktop app type), as `npm run auth:google` uses it. */
	clientId: string;
	/** Secret. */
	clientSecret: string;
	/** User refresh token minted with the `datamanager` scope. Secret. */
	refreshToken: string;
	/** Google Ads account that owns the conversion action. Digits only. */
	customerId: string;
	/** Manager (MCC) account the token's user reaches the customer through, if any. */
	loginCustomerId?: string;
	/** The "EPS E-sign agreement complete" conversion action id. Digits only. */
	conversionActionId: string;
}

/**
 * Reads the Google Ads conversion config. Unset key = feature dark; a key with
 * missing or malformed companions fails boot, so a half-configured deploy can
 * never look armed while silently dropping every conversion.
 * @param env - The process environment.
 * @returns The validated config, or undefined when the feature is off.
 */
/**
 * Google Ads signup-conversion settings: an OAuth client plus a refresh token
 * minted by `npm run auth:google` (scripts/get-google-refresh-token.ts).
 * `GOOGLE_ADS_DEVELOPER_TOKEN` is ignored if present: the Data Manager API
 * takes none.
 * @param env - Process environment.
 * @returns The config, or undefined unless `GOOGLE_ADS_ENABLED=true`.
 * @throws When enabled but a value is missing or an id is not numeric.
 */
function googleAdsConfig(env: NodeJS.ProcessEnv): GoogleAdsConfig | undefined {
	if (env.GOOGLE_ADS_ENABLED !== "true") return undefined;
	const value = (name: string) => env[name]?.trim() || undefined;
	const id = (name: string) => value(name)?.replace(/-/g, "");
	const fields = {
		clientId: ["GOOGLE_ADS_CLIENT_ID", value("GOOGLE_ADS_CLIENT_ID")],
		clientSecret: [
			"GOOGLE_ADS_CLIENT_SECRET",
			value("GOOGLE_ADS_CLIENT_SECRET"),
		],
		refreshToken: [
			"GOOGLE_ADS_REFRESH_TOKEN",
			value("GOOGLE_ADS_REFRESH_TOKEN"),
		],
		customerId: ["GOOGLE_ADS_CUSTOMER_ID", id("GOOGLE_ADS_CUSTOMER_ID")],
		conversionActionId: [
			"GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID",
			id("GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID"),
		],
	} as const;
	const missing = Object.values(fields)
		.filter(([, v]) => !v)
		.map(([k]) => k);
	if (missing.length > 0) {
		throw new Error(
			`GOOGLE_ADS_ENABLED=true but missing: ${missing.join(", ")}`,
		);
	}
	const loginCustomerId = id("GOOGLE_ADS_LOGIN_CUSTOMER_ID");
	for (const [name, v] of [
		fields.customerId,
		fields.conversionActionId,
		["GOOGLE_ADS_LOGIN_CUSTOMER_ID", loginCustomerId],
	] as const) {
		if (v && !/^\d+$/.test(v)) throw new Error(`${name} must be numeric`);
	}
	return {
		clientId: fields.clientId[1]!,
		clientSecret: fields.clientSecret[1]!,
		refreshToken: fields.refreshToken[1]!,
		customerId: fields.customerId[1]!,
		loginCustomerId,
		conversionActionId: fields.conversionActionId[1]!,
	};
}

/**
 * Reads and validates `EPS_AADHAAR_RSA_PUBLIC_KEY_PROD`. A malformed key would
 * be served happily and break every partner's encryption, so it fails boot
 * instead. The error never echoes the value.
 */
function aadhaarRsaPublicKey(raw: string | undefined): string | undefined {
	const key = raw?.replace(/\s+/g, "");
	if (!key) return undefined;
	try {
		const parsed = createPublicKey({
			key: Buffer.from(key, "base64"),
			format: "der",
			type: "spki",
		});
		if (parsed.asymmetricKeyType === "rsa") return key;
	} catch {
		// Falls through to the shared error below.
	}
	throw new Error(
		"EPS_AADHAAR_RSA_PUBLIC_KEY_PROD must be a Base64 DER SubjectPublicKeyInfo RSA public key",
	);
}

const REQUIRED = [
	"JWT_SECRET",
	"SIMPLIBANK_API_HOST",
	"SIMPLIBANK_API_PORT",
	"SIMPLIBANK_API_PATH",
	"EKO_DEVELOPER_KEY",
	"GITHUB_CLIENT_ID",
	"GITHUB_CLIENT_SECRET",
	"GITHUB_CALLBACK_URL",
	"GITHUB_REPO",
] as const;

/** Default Zoho REST host — the India data centre, which is the org we use. */
const ZOHO_DEFAULT_BASE_URL = "https://www.zohoapis.in";

/**
 * The `zoho` config block.
 *
 * Fails at boot when `ZOHO_ENABLED=true` without a complete OAuth refresh-token
 * grant. The predecessor of this block validated nothing, so a deployment with
 * the flag on and no credentials booted happily and every CRM call returned
 * "not found" forever — a silent outage nobody could see. Disabled stays inert:
 * an unconfigured Zoho is a normal state, a half-configured one is not.
 * @param env - The process environment.
 * @param crmRecordBaseUrl - Already-validated web-app record URL base.
 * @returns The validated Zoho config.
 */
function zohoConfig(
	env: NodeJS.ProcessEnv,
	crmRecordBaseUrl: string | undefined,
): Config["zoho"] {
	const enabled = env.ZOHO_ENABLED === "true";
	const baseUrl = (env.ZOHO_BASE_URL || ZOHO_DEFAULT_BASE_URL).replace(
		/\/+$/,
		"",
	);
	const clientId = env.ZOHO_CLIENT_ID || undefined;
	const clientSecret = env.ZOHO_CLIENT_SECRET || undefined;
	const refreshToken = env.ZOHO_REFRESH_TOKEN || undefined;
	if (enabled) {
		const missing = [
			["ZOHO_CLIENT_ID", clientId],
			["ZOHO_CLIENT_SECRET", clientSecret],
			["ZOHO_REFRESH_TOKEN", refreshToken],
		]
			.filter(([, v]) => !v)
			.map(([k]) => k);
		if (missing.length > 0) {
			throw new Error(`ZOHO_ENABLED=true but missing: ${missing.join(", ")}`);
		}
	}
	// `zohoapis.in` → `accounts.zoho.in`. Only ever a guess about Zoho's own
	// hosting, so ZOHO_ACCOUNTS_URL overrides it for a custom domain or a data
	// centre that breaks the pattern.
	const accountsUrl = (
		env.ZOHO_ACCOUNTS_URL ||
		baseUrl.replace(/^https:\/\/(www\.)?zohoapis/, "https://accounts.zoho")
	).replace(/\/+$/, "");
	if (enabled && !accountsUrl.startsWith("https://")) {
		throw new Error(
			`Cannot derive a Zoho accounts host from ZOHO_BASE_URL="${baseUrl}" — set ZOHO_ACCOUNTS_URL`,
		);
	}
	return {
		enabled,
		baseUrl,
		clientId,
		clientSecret,
		refreshToken,
		accountsUrl,
		crmRecordBaseUrl,
	};
}

/** The activation-fee collection account. Unset optional fields are omitted. */
export interface ActivationFeeBank {
	accountName: string;
	accountNumber: string;
	ifsc: string;
	bankName?: string;
	branchAddress?: string;
}

/**
 * Reads the activation-fee collection account from the environment.
 *
 * Partners transfer real money on the strength of these values, so a malformed
 * account number or IFSC fails at boot. A missing one does not: the rest of the
 * backend can run without it, so the account is withheld and a warning names what
 * is missing. Messages name the variable and never the value, which would
 * otherwise land in boot logs.
 * @param env - The process environment.
 * @returns The account, or undefined when a required field is unset.
 * @throws Error when the account number or IFSC is set but malformed.
 */
function parseActivationFeeBank(
	env: NodeJS.ProcessEnv,
): ActivationFeeBank | undefined {
	const accountNumber = env.ACTIVATION_FEE_BANK_ACCOUNT_NUMBER?.trim();
	if (accountNumber && !/^\d{9,18}$/.test(accountNumber)) {
		throw new Error(
			"ACTIVATION_FEE_BANK_ACCOUNT_NUMBER must be 9-18 digits with no spaces",
		);
	}
	const ifsc = env.ACTIVATION_FEE_BANK_IFSC?.trim();
	if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
		throw new Error(
			"ACTIVATION_FEE_BANK_IFSC must be 4 capital letters, a zero, then 6 capital letters or digits",
		);
	}
	const accountName = env.ACTIVATION_FEE_BANK_ACCOUNT_NAME?.trim();
	const bankName = env.ACTIVATION_FEE_BANK_NAME?.trim();
	const branchAddress = env.ACTIVATION_FEE_BANK_BRANCH_ADDRESS?.trim();
	if (!accountName || !accountNumber || !ifsc) {
		// All unset is a deployment that simply has not configured this.
		if (accountName || accountNumber || ifsc || bankName || branchAddress) {
			const missing = [
				!accountName && "ACTIVATION_FEE_BANK_ACCOUNT_NAME",
				!accountNumber && "ACTIVATION_FEE_BANK_ACCOUNT_NUMBER",
				!ifsc && "ACTIVATION_FEE_BANK_IFSC",
			].filter(Boolean);
			console.warn(
				`[eps-backend] activation-fee bank details withheld, missing: ${missing.join(", ")}`,
			);
		}
		return undefined;
	}
	return {
		accountName,
		accountNumber,
		ifsc,
		...(bankName && { bankName }),
		...(branchAddress && { branchAddress }),
	};
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
	const missing = REQUIRED.filter((k) => !env[k]);
	if (missing.length > 0) {
		throw new Error(`Missing required env vars: ${missing.join(", ")}`);
	}
	// An env var set to "" is unset, not configured: `??` alone would let a blank
	// SIMPLIBANK_HISTORY_API_HOST win over its fallback and build a broken URL.
	const opt = (value: string | undefined) => value || undefined;
	const ekoScheme = opt(env.SIMPLIBANK_API_SCHEME) ?? "https";
	const ekoHost = env.SIMPLIBANK_API_HOST!;
	const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
	const allowInsecureHttp = env.SIMPLIBANK_ALLOW_INSECURE_HTTP === "true";
	const assertSchemeSafe = (
		scheme: string,
		host: string,
		schemeVar: string,
	) => {
		if (scheme === "http" && !LOOPBACK_HOSTS.has(host) && !allowInsecureHttp) {
			throw new Error(
				`${schemeVar}=http is only allowed for loopback hosts; refusing plaintext to "${host}". Set SIMPLIBANK_ALLOW_INSECURE_HTTP=true to opt in for a trusted private-network upstream.`,
			);
		}
	};
	assertSchemeSafe(ekoScheme, ekoHost, "SIMPLIBANK_API_SCHEME");
	// Interaction 154 (history) can sit on its own box, port and API version; each
	// part falls back to the main upstream. The scheme is inherited too, so a
	// history host reached over plaintext http still hits the guard above.
	const historyScheme = opt(env.SIMPLIBANK_HISTORY_API_SCHEME) ?? ekoScheme;
	const historyHost = opt(env.SIMPLIBANK_HISTORY_API_HOST) ?? ekoHost;
	const historyPort =
		opt(env.SIMPLIBANK_HISTORY_API_PORT) ?? env.SIMPLIBANK_API_PORT!;
	const historyPath =
		opt(env.SIMPLIBANK_HISTORY_API_PATH) ?? "/ekoicici/v1/request";
	assertSchemeSafe(historyScheme, historyHost, "SIMPLIBANK_HISTORY_API_SCHEME");
	// `new URL` validates scheme/host/port/path in one shot, brackets IPv6 hosts
	// and drops a redundant default port — a bad value fails at boot, not on the
	// first history request.
	let historyUrl: string;
	try {
		historyUrl = new URL(
			historyPath,
			`${historyScheme}://${historyHost}:${historyPort}`,
		).toString();
	} catch {
		throw new Error(
			`SIMPLIBANK_HISTORY_API_* does not form a valid URL: "${historyScheme}://${historyHost}:${historyPort}${historyPath}"`,
		);
	}
	// Setting CONNECT_API_BASE_URL switches the auth provider. A malformed or
	// plaintext value must fail at boot, not at the first login attempt.
	let connectApi: Config["connectApi"];
	const connectBaseUrl = env.CONNECT_API_BASE_URL || undefined;
	if (connectBaseUrl) {
		let parsed: URL;
		try {
			parsed = new URL(connectBaseUrl);
		} catch {
			throw new Error(
				`CONNECT_API_BASE_URL is not a valid URL: "${connectBaseUrl}"`,
			);
		}
		if (parsed.protocol !== "https:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
			throw new Error(
				`CONNECT_API_BASE_URL must be https for a non-loopback host; refusing plaintext to "${parsed.hostname}". Access tokens and OTPs travel over this connection.`,
			);
		}
		connectApi = {
			baseUrl: connectBaseUrl,
			orgId: Number(env.CONNECT_ORG_ID ?? 1),
			timeoutMs: Number(env.CONNECT_API_TIMEOUT_MS ?? 15_000),
		};
		if (!Number.isFinite(connectApi.orgId) || connectApi.orgId < 1) {
			throw new Error("CONNECT_ORG_ID must be a positive integer");
		}
	}
	// Setting CONTEXT_BUNDLE_URL mounts the public MCP server; a malformed or
	// plaintext value must fail at boot rather than serve a broken endpoint.
	let contextMcp: Config["contextMcp"];
	const contextBundleUrl = env.CONTEXT_BUNDLE_URL || undefined;
	if (contextBundleUrl) {
		let parsed: URL;
		try {
			parsed = new URL(contextBundleUrl);
		} catch {
			throw new Error(
				`CONTEXT_BUNDLE_URL is not a valid URL: "${contextBundleUrl}"`,
			);
		}
		if (parsed.protocol !== "https:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
			throw new Error(
				`CONTEXT_BUNDLE_URL must be https for a non-loopback host; refusing plaintext to "${parsed.hostname}".`,
			);
		}
		const ttlSec = Number(env.CONTEXT_BUNDLE_TTL_SEC ?? 900);
		if (!Number.isFinite(ttlSec) || ttlSec < 1) {
			throw new Error("CONTEXT_BUNDLE_TTL_SEC must be a positive integer");
		}
		contextMcp = { bundleUrl: contextBundleUrl, ttlSec };
	}

	// Chat is opt-in per environment: deploying the code with no EPS_CHAT_* set
	// leaves the feature fully dark. Half-configuring it is a boot error rather
	// than a runtime surprise on the first user question.
	let chat: Config["chat"];
	const chatProvider = env.EPS_CHAT_PROVIDER || undefined;
	const chatApiKey = env.EPS_CHAT_API_KEY || undefined;
	if (chatProvider || chatApiKey) {
		if (!chatProvider || !chatApiKey) {
			throw new Error(
				"EPS_CHAT_PROVIDER and EPS_CHAT_API_KEY must be set together",
			);
		}
		if (
			chatProvider !== "anthropic" &&
			chatProvider !== "openai" &&
			chatProvider !== "openrouter"
		) {
			throw new Error(
				`EPS_CHAT_PROVIDER must be anthropic, openai or openrouter; got "${chatProvider}"`,
			);
		}
		const model = env.EPS_CHAT_MODEL || "claude-haiku-4-5";
		const baseUrl = env.EPS_CHAT_BASE_URL || undefined;
		if (baseUrl) {
			let parsedBase: URL;
			try {
				parsedBase = new URL(baseUrl);
			} catch {
				throw new Error(`EPS_CHAT_BASE_URL is not a valid URL: "${baseUrl}"`);
			}
			if (
				parsedBase.protocol !== "https:" &&
				!LOOPBACK_HOSTS.has(parsedBase.hostname)
			) {
				throw new Error(
					`EPS_CHAT_BASE_URL must be https for a non-loopback host; refusing plaintext to "${parsedBase.hostname}".`,
				);
			}
		}
		const monthlyBudgetUsd = Number(env.EPS_CHAT_MONTHLY_BUDGET_USD ?? 0);
		if (!Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd < 0) {
			throw new Error(
				"EPS_CHAT_MONTHLY_BUDGET_USD must be a non-negative number",
			);
		}
		const inputPerMTok = Number(env.EPS_CHAT_PRICE_INPUT_PER_MTOK ?? 0);
		const outputPerMTok = Number(env.EPS_CHAT_PRICE_OUTPUT_PER_MTOK ?? 0);
		if (monthlyBudgetUsd > 0) {
			// Without prices the budget cannot be enforced, and a silently
			// unenforced spend cap is worse than an obvious absent one.
			if (
				!Number.isFinite(inputPerMTok) ||
				inputPerMTok <= 0 ||
				!Number.isFinite(outputPerMTok) ||
				outputPerMTok <= 0
			) {
				throw new Error(
					"EPS_CHAT_PRICE_INPUT_PER_MTOK and EPS_CHAT_PRICE_OUTPUT_PER_MTOK must be positive when EPS_CHAT_MONTHLY_BUDGET_USD is set",
				);
			}
		}
		chat = {
			provider: chatProvider,
			model,
			apiKey: chatApiKey,
			baseUrl,
			monthlyBudgetUsd,
			inputPerMTok,
			outputPerMTok,
		};
	}
	// Setting ACTIVATION_FEE_WEBHOOK_URL arms the activation-fee intimation mail.
	// A malformed or plaintext value must fail at boot: this URL carries partner
	// PAN/GST and a payment reference to an unauthenticated endpoint.
	let activationFee: Config["activationFee"];
	const activationFeeUrl = env.ACTIVATION_FEE_WEBHOOK_URL || undefined;
	if (activationFeeUrl) {
		let parsed: URL;
		try {
			parsed = new URL(activationFeeUrl);
		} catch {
			throw new Error(
				`ACTIVATION_FEE_WEBHOOK_URL is not a valid URL: "${activationFeeUrl}"`,
			);
		}
		if (parsed.protocol !== "https:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
			throw new Error(
				`ACTIVATION_FEE_WEBHOOK_URL must be https for a non-loopback host; refusing plaintext to "${parsed.hostname}". Partner PAN, GST and payment references travel over this connection.`,
			);
		}
		// Deliberately no baked-in default. Who gets told about a partner's payment
		// is a deployment decision, not a source-code constant: a default would
		// mail whoever was on the team the day this was written, from every
		// environment that happens to set a webhook, and would keep doing so long
		// after they moved on. Naming the mailboxes is part of arming the feature.
		const recipients = (env.ACTIVATION_FEE_RECIPIENTS ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		// Sending to nobody and reporting success would silently lose every
		// payment intimation, which is worse than refusing to boot.
		if (recipients.length === 0) {
			throw new Error(
				"ACTIVATION_FEE_RECIPIENTS must name at least one mailbox when ACTIVATION_FEE_WEBHOOK_URL is set",
			);
		}
		const bad = recipients.filter(
			(address) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address),
		);
		if (bad.length > 0) {
			throw new Error(
				`ACTIVATION_FEE_RECIPIENTS contains invalid addresses: ${bad.join(", ")}`,
			);
		}
		const timeoutMs = Number(env.ACTIVATION_FEE_TIMEOUT_MS ?? 20_000);
		if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
			throw new Error("ACTIVATION_FEE_TIMEOUT_MS must be a positive integer");
		}
		activationFee = { webhookUrl: activationFeeUrl, recipients, timeoutMs };
	}
	// Base of a Zoho CRM record URL, used to link a partner's Lead/Contact from
	// the activation-fee mail. Validated here so a typo surfaces at boot rather
	// than as a dead link in somebody's inbox.
	let crmRecordBaseUrl = env.ZOHO_CRM_RECORD_BASE_URL || undefined;
	if (crmRecordBaseUrl) {
		let parsed: URL;
		try {
			parsed = new URL(crmRecordBaseUrl);
		} catch {
			throw new Error(
				`ZOHO_CRM_RECORD_BASE_URL is not a valid URL: "${crmRecordBaseUrl}"`,
			);
		}
		if (parsed.protocol !== "https:") {
			throw new Error(
				`ZOHO_CRM_RECORD_BASE_URL must be https; got "${parsed.protocol}"`,
			);
		}
		// Trailing slash stripped once here so every caller can append "/tab/..."
		// without each guessing whether it needs to.
		crmRecordBaseUrl = crmRecordBaseUrl.replace(/\/+$/, "");
	}

	const devAdminLogin = env.DEV_ADMIN_LOGIN === "true";
	if (
		devAdminLogin &&
		(env.NODE_ENV === "production" || env.COOKIE_SECURE !== "false")
	) {
		throw new Error(
			"DEV_ADMIN_LOGIN is local-dev only: it requires COOKIE_SECURE=false and a non-production NODE_ENV",
		);
	}

	const redisUrl = env.REDIS_URL || undefined;
	const kvEncryptionKey = env.KV_ENCRYPTION_KEY || undefined;
	if (redisUrl) {
		if (!kvEncryptionKey) {
			throw new Error("KV_ENCRYPTION_KEY is required when REDIS_URL is set");
		}
		if (Buffer.from(kvEncryptionKey, "base64").length !== 32) {
			throw new Error("KV_ENCRYPTION_KEY must decode to 32 bytes");
		}
	}
	return {
		port: Number(env.PORT ?? 8787),
		jwtSecret: env.JWT_SECRET!,
		accessTtlSec: Number(env.ACCESS_TTL_SEC ?? 900),
		refreshTtlSec: Number(env.REFRESH_TTL_SEC ?? 60 * 60 * 24 * 30),
		adminRefreshTtlSec: Number(env.ADMIN_REFRESH_TTL_SEC ?? 28800),
		demoOtp: env.DEMO_OTP === "true",
		devAdminLogin,
		cookieSecure: env.COOKIE_SECURE !== "false",
		cookieSameSite: env.COOKIE_SAMESITE ?? "Lax",
		adminPostLoginRedirect: env.ADMIN_POST_LOGIN_REDIRECT ?? "/admin",
		corsOrigins: (env.CORS_ORIGINS ?? "https://eps.eko.in")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean),
		redisUrl,
		kvEncryptionKey,
		redisTlsRejectUnauthorized: env.REDIS_TLS_REJECT_UNAUTHORIZED !== "false",
		analyticsDbPath: env.ANALYTICS_DB_PATH || undefined,
		eko: {
			scheme: ekoScheme,
			host: ekoHost,
			port: Number(env.SIMPLIBANK_API_PORT!),
			path: env.SIMPLIBANK_API_PATH!,
			historyUrl,
			developerKey: env.EKO_DEVELOPER_KEY!,
			initiatorId: env.EKO_INITIATOR_ID ?? "1234567891",
			userCode: env.EKO_USER_CODE ?? "99029899",
			defaultOrgId: Number(env.EKO_DEFAULT_ORG_ID ?? 1),
			timeoutMs: Number(env.SIMPLIBANK_API_TIMEOUT_MS ?? 30_000),
			logLevel: parseEkoLogLevel(env.EKO_LOG_LEVEL),
			devAllowAnyUserType: env.DEV_ALLOW_ANY_USER_TYPE === "true",
		},
		connectApi,
		contextMcp,
		chat,
		activationFee,
		activationFeeBank: parseActivationFeeBank(env),
		github: {
			clientId: env.GITHUB_CLIENT_ID!,
			clientSecret: env.GITHUB_CLIENT_SECRET!,
			callbackUrl: env.GITHUB_CALLBACK_URL!,
			repo: env.GITHUB_REPO!,
			editBase: env.GITHUB_EDIT_BASE ?? "dev",
			prodBase: env.GITHUB_PROD_BASE ?? "main",
		},
		zoho: zohoConfig(env, crmRecordBaseUrl),
		aadhaarRsaPublicKeyProd: aadhaarRsaPublicKey(
			env.EPS_AADHAAR_RSA_PUBLIC_KEY_PROD,
		),
		googleAds: googleAdsConfig(env),
	};
}
