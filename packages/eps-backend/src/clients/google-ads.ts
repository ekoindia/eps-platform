import type { GoogleAdsConfig } from "../config";
import { withTimeout } from "./http";

/**
 * Google click identifiers captured from an ad landing URL. Google asks for
 * every one that was captured, not a single pick, so all present are sent.
 */
export interface AdsClickIds {
	gclid?: string;
	gbraid?: string;
	wbraid?: string;
}

export interface SignupConversion {
	clickIds: AdsClickIds;
	/** Stable per conversion — Google dedupes repeats on it. */
	transactionId: string;
	/** When signup actually completed, not when this upload happens. */
	at: Date;
}

export interface GoogleAdsClient {
	/**
	 * Sends one "signup complete" offline conversion.
	 * @returns Google's `requestId`, for the log line.
	 * @throws GoogleAdsError when the token grant or ingest call fails.
	 */
	sendSignupConversion(conversion: SignupConversion): Promise<string>;
}

export class GoogleAdsError extends Error {
	status?: number;
	constructor(message: string, status?: number) {
		super(message);
		this.name = "GoogleAdsError";
		this.status = status;
	}
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
// Data Manager, not the Google Ads API: since 2026-06-15 Google refuses
// `UploadClickConversions` (CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE) from any
// project that had no offline uploads before then — which includes ours.
const INGEST_URL = "https://datamanager.googleapis.com/v1/events:ingest";
/** Refresh a little before Google's stated expiry. */
const REFRESH_MARGIN_SEC = 300;

/**
 * Data Manager client on an OAuth refresh-token grant — the same client and
 * token eps-marketing-agent uses, provided the token was minted with the
 * `datamanager` scope. No developer token: the Data Manager API takes none.
 * The access token is cached in memory and a 401 drops it and retries once,
 * mirroring the Zoho client.
 * @param cfg - The validated `googleAds` config block.
 * @param fetchImpl - Fetch to use; injected by tests.
 * @returns The client.
 */
export function createGoogleAdsClient(
	cfg: GoogleAdsConfig,
	fetchImpl: typeof fetch = fetch,
): GoogleAdsClient {
	const doFetch = withTimeout(fetchImpl);
	let cache: { token: string; expiresAt: number } | null = null;

	async function accessToken(): Promise<string> {
		if (cache && cache.expiresAt > Date.now()) return cache.token;
		const res = await doFetch(TOKEN_URL, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				client_id: cfg.clientId,
				client_secret: cfg.clientSecret,
				refresh_token: cfg.refreshToken,
			}),
		});
		const data = (await res.json().catch(() => ({}))) as {
			access_token?: string;
			expires_in?: number;
			error?: string;
		};
		if (!res.ok || !data.access_token) {
			throw new GoogleAdsError(
				`token grant failed: ${res.status} ${data.error ?? ""}`.trim(),
				res.status,
			);
		}
		cache = {
			token: data.access_token,
			expiresAt:
				Date.now() + ((data.expires_in ?? 3600) - REFRESH_MARGIN_SEC) * 1000,
		};
		return cache.token;
	}

	return {
		async sendSignupConversion({ clickIds, transactionId, at }) {
			const account = (accountId: string) => ({
				accountType: "GOOGLE_ADS",
				accountId,
			});
			const body = JSON.stringify({
				destinations: [
					{
						operatingAccount: account(cfg.customerId),
						...(cfg.loginCustomerId && {
							loginAccount: account(cfg.loginCustomerId),
						}),
						productDestinationId: cfg.conversionActionId,
					},
				],
				events: [
					{
						adIdentifiers: clickIds,
						eventTimestamp: at.toISOString(),
						transactionId,
						eventSource: "WEB",
					},
				],
			});
			const send = async () =>
				doFetch(INGEST_URL, {
					method: "POST",
					headers: {
						Authorization: `Bearer ${await accessToken()}`,
						"Content-Type": "application/json",
					},
					body,
				});
			let res = await send();
			if (res.status === 401) {
				cache = null;
				res = await send();
			}
			if (!res.ok) {
				throw new GoogleAdsError(
					`ingest failed: ${res.status} ${await res.text()}`,
					res.status,
				);
			}
			const data = (await res.json().catch(() => ({}))) as {
				requestId?: string;
			};
			return data.requestId ?? "<none>";
		},
	};
}
