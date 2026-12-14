import { generateKeyPairSync, randomBytes } from "node:crypto";
import { afterEach, describe, it, expect, vi } from "vitest";
import { loadConfig } from "./config";

const base = {
	JWT_SECRET: "x".repeat(32),
	SIMPLIBANK_API_HOST: "sb.local",
	SIMPLIBANK_API_PORT: "8080",
	SIMPLIBANK_API_PATH: "/v1",
	EKO_DEVELOPER_KEY: "devkey",
	GITHUB_CLIENT_ID: "gid",
	GITHUB_CLIENT_SECRET: "gsecret",
	GITHUB_CALLBACK_URL: "https://eps.eko.in/api/auth/admin/github/callback",
	GITHUB_REPO: "ekoindia/eps-platform",
};

describe("loadConfig", () => {
	it("parses a valid env with sensible defaults", () => {
		const cfg = loadConfig(base);
		expect(cfg.eko.host).toBe("sb.local");
		expect(cfg.eko.initiatorId).toBe("1234567891");
		expect(cfg.eko.userCode).toBe("99029899");
		expect(cfg.eko.defaultOrgId).toBe(1);
		expect(cfg.eko.timeoutMs).toBe(30_000);
		expect(cfg.eko.devAllowAnyUserType).toBe(false);
		expect(cfg.zoho.enabled).toBe(false);
		expect(cfg.port).toBe(8787);
	});

	it("throws listing all missing required vars", () => {
		expect(() => loadConfig({})).toThrowError(/JWT_SECRET/);
		expect(() => loadConfig({})).toThrowError(/EKO_DEVELOPER_KEY/);
	});

	it("defaults the upstream scheme to https", () => {
		expect(loadConfig(base).eko.scheme).toBe("https");
	});

	it("allows http only for loopback hosts", () => {
		expect(
			loadConfig({
				...base,
				SIMPLIBANK_API_SCHEME: "http",
				SIMPLIBANK_API_HOST: "localhost",
			}).eko.scheme,
		).toBe("http");
	});

	it("rejects http for non-loopback hosts", () => {
		expect(() =>
			loadConfig({ ...base, SIMPLIBANK_API_SCHEME: "http" }),
		).toThrowError(/SIMPLIBANK_API_SCHEME/);
	});

	it("allows http for non-loopback hosts when explicitly opted in", () => {
		expect(
			loadConfig({
				...base,
				SIMPLIBANK_API_SCHEME: "http",
				SIMPLIBANK_ALLOW_INSECURE_HTTP: "true",
			}).eko.scheme,
		).toBe("http");
	});

	it("points history at the main upstream when no override is set", () => {
		expect(loadConfig(base).eko.historyUrl).toBe(
			"https://sb.local:8080/ekoicici/v1/request",
		);
	});

	it("gives history its own host, port and path", () => {
		const cfg = loadConfig({
			...base,
			SIMPLIBANK_HISTORY_API_HOST: "10.100.10.9",
			SIMPLIBANK_HISTORY_API_PORT: "8080",
			SIMPLIBANK_HISTORY_API_PATH: "/eko/v1/request",
			SIMPLIBANK_API_PORT: "25008",
		});
		expect(cfg.eko.historyUrl).toBe("https://10.100.10.9:8080/eko/v1/request");
		// the main upstream is untouched
		expect(cfg.eko.host).toBe("sb.local");
		expect(cfg.eko.port).toBe(25008);
		expect(cfg.eko.path).toBe("/v1");
	});

	it("inherits the parts history does not override", () => {
		expect(
			loadConfig({ ...base, SIMPLIBANK_HISTORY_API_HOST: "10.100.10.9" }).eko
				.historyUrl,
		).toBe("https://10.100.10.9:8080/ekoicici/v1/request");
		expect(
			loadConfig({ ...base, SIMPLIBANK_HISTORY_API_PORT: "9090" }).eko
				.historyUrl,
		).toBe("https://sb.local:9090/ekoicici/v1/request");
	});

	it("treats a blank history override as unset, not as a value", () => {
		expect(
			loadConfig({
				...base,
				SIMPLIBANK_HISTORY_API_HOST: "",
				SIMPLIBANK_HISTORY_API_PORT: "",
			}).eko.historyUrl,
		).toBe("https://sb.local:8080/ekoicici/v1/request");
	});

	it("rejects http to a non-loopback history host inherited from the scheme", () => {
		// Main host is loopback so the main guard passes; history is not, and it
		// inherits SIMPLIBANK_API_SCHEME=http.
		expect(() =>
			loadConfig({
				...base,
				SIMPLIBANK_API_SCHEME: "http",
				SIMPLIBANK_API_HOST: "localhost",
				SIMPLIBANK_HISTORY_API_HOST: "10.100.10.9",
			}),
		).toThrowError(/SIMPLIBANK_HISTORY_API_SCHEME/);
	});

	it("rejects http to a non-loopback history host set explicitly", () => {
		expect(() =>
			loadConfig({
				...base,
				SIMPLIBANK_HISTORY_API_SCHEME: "http",
				SIMPLIBANK_HISTORY_API_HOST: "10.100.10.9",
			}),
		).toThrowError(/SIMPLIBANK_HISTORY_API_SCHEME/);
	});

	it("rejects a history port that is not a valid port", () => {
		expect(() =>
			loadConfig({ ...base, SIMPLIBANK_HISTORY_API_PORT: "not-a-port" }),
		).toThrowError(/valid URL/);
	});

	it("defaults edit/prod base branches and allows override", () => {
		const base = {
			JWT_SECRET: "x".repeat(32),
			SIMPLIBANK_API_HOST: "h",
			SIMPLIBANK_API_PORT: "1",
			SIMPLIBANK_API_PATH: "/p",
			EKO_DEVELOPER_KEY: "k",
			GITHUB_CLIENT_ID: "g",
			GITHUB_CLIENT_SECRET: "s",
			GITHUB_CALLBACK_URL: "https://x/cb",
			GITHUB_REPO: "o/r",
		};
		const def = loadConfig(base);
		expect(def.github.editBase).toBe("dev");
		expect(def.github.prodBase).toBe("main");
		const over = loadConfig({
			...base,
			GITHUB_EDIT_BASE: "staging",
			GITHUB_PROD_BASE: "release",
		});
		expect(over.github.editBase).toBe("staging");
		expect(over.github.prodBase).toBe("release");
	});
});

const baseEnv = {
	JWT_SECRET: "x".repeat(32),
	SIMPLIBANK_API_HOST: "h",
	SIMPLIBANK_API_PORT: "1",
	SIMPLIBANK_API_PATH: "/p",
	EKO_DEVELOPER_KEY: "k",
	GITHUB_CLIENT_ID: "g",
	GITHUB_CLIENT_SECRET: "s",
	GITHUB_CALLBACK_URL: "https://x/cb",
	GITHUB_REPO: "o/r",
};

it("defaults to no redis and reject-unauthorized true", () => {
	const cfg = loadConfig({ ...baseEnv });
	expect(cfg.redisUrl).toBeUndefined();
	expect(cfg.redisTlsRejectUnauthorized).toBe(true);
});

it("requires KV_ENCRYPTION_KEY when REDIS_URL is set", () => {
	expect(() => loadConfig({ ...baseEnv, REDIS_URL: "redis://r:6379" })).toThrow(
		/KV_ENCRYPTION_KEY/,
	);
});

it("rejects a KV_ENCRYPTION_KEY that is not 32 bytes", () => {
	expect(() =>
		loadConfig({
			...baseEnv,
			REDIS_URL: "redis://r:6379",
			KV_ENCRYPTION_KEY: randomBytes(16).toString("base64"),
		}),
	).toThrow(/32 bytes/);
});

it("accepts a valid REDIS_URL + 32-byte key and TLS opt-out", () => {
	const cfg = loadConfig({
		...baseEnv,
		REDIS_URL: "rediss://r:6379",
		KV_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
		REDIS_TLS_REJECT_UNAUTHORIZED: "false",
	});
	expect(cfg.redisUrl).toBe("rediss://r:6379");
	expect(cfg.redisTlsRejectUnauthorized).toBe(false);
});

describe("connect-api auth provider config", () => {
	it("is absent by default, selecting the direct-to-SimpliBank path", () => {
		expect(loadConfig(baseEnv).connectApi).toBeUndefined();
	});

	it("defaults org to 1 and carries a request timeout", () => {
		const cfg = loadConfig({
			...baseEnv,
			CONNECT_API_BASE_URL: "https://api.beta.ekoconnect.in",
		});
		expect(cfg.connectApi).toEqual({
			baseUrl: "https://api.beta.ekoconnect.in",
			orgId: 1,
			timeoutMs: 15000,
		});
	});

	it("rejects a malformed base URL at boot, not at first login", () => {
		expect(() =>
			loadConfig({ ...baseEnv, CONNECT_API_BASE_URL: "api.ekoconnect.in" }),
		).toThrow(/not a valid URL/);
	});

	it("refuses plaintext http to a non-loopback host", () => {
		// OTPs and access tokens travel over this connection.
		expect(() =>
			loadConfig({
				...baseEnv,
				CONNECT_API_BASE_URL: "http://api.beta.ekoconnect.in",
			}),
		).toThrow(/must be https/);
	});

	it("allows plaintext http to loopback for local development", () => {
		const cfg = loadConfig({
			...baseEnv,
			CONNECT_API_BASE_URL: "http://127.0.0.1:8001",
		});
		expect(cfg.connectApi?.baseUrl).toBe("http://127.0.0.1:8001");
	});

	it("rejects a non-positive CONNECT_ORG_ID", () => {
		expect(() =>
			loadConfig({
				...baseEnv,
				CONNECT_API_BASE_URL: "https://api.beta.ekoconnect.in",
				CONNECT_ORG_ID: "nope",
			}),
		).toThrow(/positive integer/);
	});

	describe("contextMcp", () => {
		it("is absent unless CONTEXT_BUNDLE_URL is set", () => {
			expect(loadConfig(base).contextMcp).toBeUndefined();
		});

		it("parses the bundle URL with a 15-minute default TTL", () => {
			const cfg = loadConfig({
				...base,
				CONTEXT_BUNDLE_URL: "https://eps.eko.in/agent/eps.json",
			});
			expect(cfg.contextMcp).toEqual({
				bundleUrl: "https://eps.eko.in/agent/eps.json",
				ttlSec: 900,
			});
		});

		it("rejects a malformed URL, plaintext to a remote host, or a bad TTL", () => {
			expect(() =>
				loadConfig({ ...base, CONTEXT_BUNDLE_URL: "eps.eko.in/agent" }),
			).toThrowError(/not a valid URL/);
			expect(() =>
				loadConfig({ ...base, CONTEXT_BUNDLE_URL: "http://eps.eko.in/a.json" }),
			).toThrowError(/must be https/);
			expect(() =>
				loadConfig({
					...base,
					CONTEXT_BUNDLE_URL: "https://eps.eko.in/a.json",
					CONTEXT_BUNDLE_TTL_SEC: "0",
				}),
			).toThrowError(/positive integer/);
		});

		it("allows a loopback bundle URL over http for local dev", () => {
			const cfg = loadConfig({
				...base,
				CONTEXT_BUNDLE_URL: "http://localhost:5173/agent/eps.json",
			});
			expect(cfg.contextMcp?.bundleUrl).toBe(
				"http://localhost:5173/agent/eps.json",
			);
		});
	});
});

describe("loadConfig — activation-fee bank details", () => {
	const account = "12345678901234";
	const ifsc = "TEST0000001";
	const accountName = "Test Payee Pvt Ltd";
	const required = {
		ACTIVATION_FEE_BANK_ACCOUNT_NAME: accountName,
		ACTIVATION_FEE_BANK_ACCOUNT_NUMBER: account,
		ACTIVATION_FEE_BANK_IFSC: ifsc,
	};

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("stays silent and absent when every var is unset", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(loadConfig(base).activationFeeBank).toBeUndefined();
		expect(warn).not.toHaveBeenCalled();
	});

	it("omits the optional fields when they are unset", () => {
		expect(loadConfig({ ...base, ...required }).activationFeeBank).toEqual({
			accountName,
			accountNumber: account,
			ifsc,
		});
	});

	it("includes the optional fields when they are set", () => {
		expect(
			loadConfig({
				...base,
				...required,
				ACTIVATION_FEE_BANK_NAME: "Test Bank",
				ACTIVATION_FEE_BANK_BRANCH_ADDRESS: "1 Test Road, Testville",
			}).activationFeeBank,
		).toEqual({
			accountName,
			accountNumber: account,
			ifsc,
			bankName: "Test Bank",
			branchAddress: "1 Test Road, Testville",
		});
	});

	it.each(Object.keys(required))(
		"withholds the account and warns when %s is missing",
		(name) => {
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			expect(
				loadConfig({
					...base,
					...required,
					ACTIVATION_FEE_BANK_NAME: "Test Bank",
					[name]: "   ",
				}).activationFeeBank,
			).toBeUndefined();
			expect(warn.mock.calls[0][0]).toContain(name);
			expect(warn.mock.calls[0][0]).not.toContain("Test Bank");
		},
	);

	it("treats blank optional values as unset", () => {
		expect(
			loadConfig({
				...base,
				...required,
				ACTIVATION_FEE_BANK_NAME: "   ",
				ACTIVATION_FEE_BANK_BRANCH_ADDRESS: "",
			}).activationFeeBank,
		).toEqual({ accountName, accountNumber: account, ifsc });
	});

	it("trims surrounding whitespace before validating", () => {
		expect(
			loadConfig({
				...base,
				ACTIVATION_FEE_BANK_ACCOUNT_NAME: ` ${accountName} `,
				ACTIVATION_FEE_BANK_ACCOUNT_NUMBER: ` ${account} `,
				ACTIVATION_FEE_BANK_IFSC: ` ${ifsc} `,
			}).activationFeeBank,
		).toEqual({ accountName, accountNumber: account, ifsc });
	});

	it.each([
		["ACTIVATION_FEE_BANK_ACCOUNT_NUMBER", "1234 5678 9012"],
		["ACTIVATION_FEE_BANK_ACCOUNT_NUMBER", "12345"],
		["ACTIVATION_FEE_BANK_IFSC", "test0000001"],
		["ACTIVATION_FEE_BANK_IFSC", "TEST1000001"],
	])("refuses to boot on a malformed %s without echoing it", (name, value) => {
		let message = "";
		try {
			loadConfig({ ...base, [name]: value });
		} catch (error) {
			message = (error as Error).message;
		}
		expect(message).toContain(name);
		expect(message).not.toContain(value);
	});
});

describe("loadConfig — activation fee", () => {
	const url = "https://automaton8n.eko.in/webhook/abc";

	it("leaves the block absent when the webhook URL is unset", () => {
		expect(loadConfig(base).activationFee).toBeUndefined();
	});

	/** Both halves of the pairing, for tests that are about something else. */
	const armed = {
		ACTIVATION_FEE_WEBHOOK_URL: url,
		ACTIVATION_FEE_RECIPIENTS: "finance@eko.co.in",
	};

	it("takes the recipients from the env and defaults the timeout", () => {
		const cfg = loadConfig({ ...base, ...armed });
		expect(cfg.activationFee?.webhookUrl).toBe(url);
		expect(cfg.activationFee?.recipients).toEqual(["finance@eko.co.in"]);
		expect(cfg.activationFee?.timeoutMs).toBe(20_000);
	});

	// No baked-in default: a stale team would otherwise be mailed by every
	// environment that sets a webhook, forever.
	it("throws when a webhook is set with no recipients", () => {
		expect(() =>
			loadConfig({ ...base, ACTIVATION_FEE_WEBHOOK_URL: url }),
		).toThrowError(/ACTIVATION_FEE_RECIPIENTS must name at least one mailbox/);
	});

	it("hardcodes no address of its own", () => {
		const cfg = loadConfig({
			...base,
			...armed,
			ACTIVATION_FEE_RECIPIENTS: "only@example.test",
		});
		expect(cfg.activationFee?.recipients).toEqual(["only@example.test"]);
	});

	it("throws on a malformed webhook URL", () => {
		expect(() =>
			loadConfig({ ...base, ACTIVATION_FEE_WEBHOOK_URL: "not-a-url" }),
		).toThrowError(/ACTIVATION_FEE_WEBHOOK_URL is not a valid URL/);
	});

	it("refuses plaintext to a non-loopback host", () => {
		expect(() =>
			loadConfig({
				...base,
				ACTIVATION_FEE_WEBHOOK_URL: "http://automaton8n.eko.in/webhook/abc",
			}),
		).toThrowError(/must be https/);
	});

	it("allows http for a loopback webhook", () => {
		expect(
			loadConfig({
				...base,
				...armed,
				ACTIVATION_FEE_WEBHOOK_URL: "http://127.0.0.1:5678/webhook/abc",
			}).activationFee?.webhookUrl,
		).toBe("http://127.0.0.1:5678/webhook/abc");
	});

	it("splits and trims a configured recipient list", () => {
		expect(
			loadConfig({
				...base,
				ACTIVATION_FEE_WEBHOOK_URL: url,
				ACTIVATION_FEE_RECIPIENTS: " a@eko.in , b@eko.in ",
			}).activationFee?.recipients,
		).toEqual(["a@eko.in", "b@eko.in"]);
	});

	it("throws on an explicitly emptied recipient list", () => {
		expect(() =>
			loadConfig({
				...base,
				ACTIVATION_FEE_WEBHOOK_URL: url,
				ACTIVATION_FEE_RECIPIENTS: " , ",
			}),
		).toThrowError(/must name at least one mailbox/);
	});

	it("throws on a malformed recipient address", () => {
		expect(() =>
			loadConfig({
				...base,
				ACTIVATION_FEE_WEBHOOK_URL: url,
				ACTIVATION_FEE_RECIPIENTS: "a@eko.in,not-an-address",
			}),
		).toThrowError(/invalid addresses: not-an-address/);
	});
});

describe("loadConfig — Zoho OAuth credentials", () => {
	const creds = {
		ZOHO_ENABLED: "true",
		ZOHO_CLIENT_ID: "cid",
		ZOHO_CLIENT_SECRET: "secret",
		ZOHO_REFRESH_TOKEN: "rtok",
	};

	it("defaults to the India REST host and its accounts host", () => {
		const cfg = loadConfig(base);
		expect(cfg.zoho.baseUrl).toBe("https://www.zohoapis.in");
		expect(cfg.zoho.accountsUrl).toBe("https://accounts.zoho.in");
	});

	it("derives the accounts host from a configured REST host", () => {
		const cfg = loadConfig({ ...base, ZOHO_BASE_URL: "https://www.zohoapis.com/" });
		expect(cfg.zoho.baseUrl).toBe("https://www.zohoapis.com");
		expect(cfg.zoho.accountsUrl).toBe("https://accounts.zoho.com");
	});

	it("lets ZOHO_ACCOUNTS_URL override the guess", () => {
		expect(
			loadConfig({ ...base, ZOHO_ACCOUNTS_URL: "https://accounts.zoho.eu/" }).zoho
				.accountsUrl,
		).toBe("https://accounts.zoho.eu");
	});

	it("carries the credentials when enabled", () => {
		const cfg = loadConfig({ ...base, ...creds });
		expect(cfg.zoho.enabled).toBe(true);
		expect(cfg.zoho.refreshToken).toBe("rtok");
	});

	// The predecessor validated nothing here, so a deployment with the flag on
	// and no credentials booted fine and every CRM call failed silently forever.
	it("throws when enabled without a complete refresh-token grant", () => {
		expect(() =>
			loadConfig({ ...base, ZOHO_ENABLED: "true" }),
		).toThrowError(
			/ZOHO_ENABLED=true but missing: ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN/,
		);
		expect(() =>
			loadConfig({ ...base, ...creds, ZOHO_REFRESH_TOKEN: "" }),
		).toThrowError(/missing: ZOHO_REFRESH_TOKEN/);
	});

	it("stays inert when disabled, however incomplete", () => {
		expect(loadConfig({ ...base, ZOHO_CLIENT_ID: "cid" }).zoho.enabled).toBe(
			false,
		);
	});

	it("refuses an undeducible accounts host when enabled", () => {
		expect(() =>
			loadConfig({ ...base, ...creds, ZOHO_BASE_URL: "crm.example.test" }),
		).toThrowError(/set ZOHO_ACCOUNTS_URL/);
	});
});

describe("loadConfig — Zoho CRM record links", () => {
	const url = "https://crm.zoho.in/crm/org60006414357";

	it("leaves the base URL absent when unset, disabling the links", () => {
		expect(loadConfig(base).zoho.crmRecordBaseUrl).toBeUndefined();
	});

	it("keeps a configured base URL", () => {
		expect(
			loadConfig({ ...base, ZOHO_CRM_RECORD_BASE_URL: url }).zoho
				.crmRecordBaseUrl,
		).toBe(url);
	});

	// Every caller appends "/tab/...", so the slash is normalised once here
	// rather than guessed at each call site.
	it("strips a trailing slash so callers can append a path", () => {
		expect(
			loadConfig({ ...base, ZOHO_CRM_RECORD_BASE_URL: `${url}///` }).zoho
				.crmRecordBaseUrl,
		).toBe(url);
	});

	it("throws on a malformed base URL rather than emitting dead links", () => {
		expect(() =>
			loadConfig({ ...base, ZOHO_CRM_RECORD_BASE_URL: "crm.zoho.in/org1" }),
		).toThrowError(/ZOHO_CRM_RECORD_BASE_URL is not a valid URL/);
	});

	it("refuses plaintext", () => {
		expect(() =>
			loadConfig({ ...base, ZOHO_CRM_RECORD_BASE_URL: "http://crm.zoho.in/x" }),
		).toThrowError(/must be https/);
	});

	// The REST host and the record host differ; conflating them yields 404s.
	it("is independent of ZOHO_BASE_URL", () => {
		const cfg = loadConfig({
			...base,
			ZOHO_BASE_URL: "https://www.zohoapis.in",
			ZOHO_CRM_RECORD_BASE_URL: url,
		});
		expect(cfg.zoho.baseUrl).toBe("https://www.zohoapis.in");
		expect(cfg.zoho.crmRecordBaseUrl).toBe(url);
	});
});

describe("EPS_AADHAAR_RSA_PUBLIC_KEY_PROD", () => {
	const rsaDer = generateKeyPairSync("rsa", { modulusLength: 1024 })
		.publicKey.export({ format: "der", type: "spki" })
		.toString("base64");

	it("is unset when absent or blank", () => {
		expect(loadConfig(base).aadhaarRsaPublicKeyProd).toBeUndefined();
		expect(
			loadConfig({ ...base, EPS_AADHAAR_RSA_PUBLIC_KEY_PROD: "  " })
				.aadhaarRsaPublicKeyProd,
		).toBeUndefined();
	});

	it("accepts a Base64 DER RSA key, stripping whitespace", () => {
		const wrapped = rsaDer.replace(/(.{64})/g, "$1\n");
		expect(
			loadConfig({ ...base, EPS_AADHAAR_RSA_PUBLIC_KEY_PROD: wrapped })
				.aadhaarRsaPublicKeyProd,
		).toBe(rsaDer);
	});

	it("fails boot on a malformed or non-RSA key without echoing it", () => {
		const ecDer = generateKeyPairSync("ec", { namedCurve: "P-256" })
			.publicKey.export({ format: "der", type: "spki" })
			.toString("base64");
		for (const bad of ["not-a-key", ecDer]) {
			expect(() =>
				loadConfig({ ...base, EPS_AADHAAR_RSA_PUBLIC_KEY_PROD: bad }),
			).toThrowError(/^EPS_AADHAAR_RSA_PUBLIC_KEY_PROD must be a Base64 DER/);
		}
	});
});

describe("loadConfig — google ads conversions", () => {
	const armed = {
		...base,
		GOOGLE_ADS_ENABLED: "true",
		GOOGLE_ADS_CLIENT_ID: "cid.apps.googleusercontent.com",
		GOOGLE_ADS_CLIENT_SECRET: "csecret",
		GOOGLE_ADS_REFRESH_TOKEN: "1//rt",
		GOOGLE_ADS_DEVELOPER_TOKEN: "ignored",
		GOOGLE_ADS_CUSTOMER_ID: "123-456-7890",
		GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID: "987654",
	};

	it("is dark unless GOOGLE_ADS_ENABLED=true", () => {
		expect(loadConfig(base).googleAds).toBeUndefined();
		expect(loadConfig({ ...armed, GOOGLE_ADS_ENABLED: "false" }).googleAds).toBeUndefined();
	});

	it("parses a complete config and strips dashes from ids", () => {
		expect(loadConfig(armed).googleAds).toEqual({
			clientId: "cid.apps.googleusercontent.com",
			clientSecret: "csecret",
			refreshToken: "1//rt",
			customerId: "1234567890",
			loginCustomerId: undefined,
			conversionActionId: "987654",
		});
	});

	it("fails boot when enabled with values missing", () => {
		expect(() =>
			loadConfig({ ...armed, GOOGLE_ADS_REFRESH_TOKEN: "", GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID: "" }),
		).toThrowError(
			"GOOGLE_ADS_ENABLED=true but missing: GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_SIGNUP_CONVERSION_ACTION_ID",
		);
	});

	it("fails boot on a non-numeric id", () => {
		expect(() => loadConfig({ ...armed, GOOGLE_ADS_LOGIN_CUSTOMER_ID: "abc" })).toThrowError(
			/GOOGLE_ADS_LOGIN_CUSTOMER_ID must be numeric/,
		);
	});
});
