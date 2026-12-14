import { describe, expect, it, vi } from "vitest";
import { createGoogleAdsClient, GoogleAdsError } from "./google-ads";

const cfg = {
	clientId: "cid",
	clientSecret: "csecret",
	refreshToken: "1//rt",
	customerId: "1234567890",
	loginCustomerId: "5555555555",
	conversionActionId: "987654",
};
const conversion = {
	clickIds: { gclid: "G1", wbraid: "W1" },
	transactionId: "signup-L1",
	at: new Date("2026-12-13T10:00:00Z"),
};

/** Fake fetch: token endpoint always grants; ingest answers from `ingest`. */
function fakeFetch(...ingest: Response[]) {
	return vi.fn(async (url: string | URL | Request) =>
		String(url).includes("oauth2")
			? Response.json({ access_token: "tok" })
			: ingest.shift()!,
	) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("createGoogleAdsClient", () => {
	it("trades the refresh token and posts the conversion", async () => {
		const fetchImpl = fakeFetch(Response.json({ requestId: "r1" }));
		const client = createGoogleAdsClient(cfg, fetchImpl);

		expect(await client.sendSignupConversion(conversion)).toBe("r1");

		const [tokenUrl, tokenInit] = fetchImpl.mock.calls[0];
		expect(String(tokenUrl)).toBe("https://oauth2.googleapis.com/token");
		expect(
			Object.fromEntries(new URLSearchParams(String(tokenInit.body))),
		).toEqual({
			grant_type: "refresh_token",
			client_id: "cid",
			client_secret: "csecret",
			refresh_token: "1//rt",
		});

		const [ingestUrl, ingestInit] = fetchImpl.mock.calls[1];
		expect(String(ingestUrl)).toBe(
			"https://datamanager.googleapis.com/v1/events:ingest",
		);
		expect(ingestInit.headers.Authorization).toBe("Bearer tok");
		expect(JSON.parse(ingestInit.body)).toEqual({
			destinations: [
				{
					operatingAccount: {
						accountType: "GOOGLE_ADS",
						accountId: "1234567890",
					},
					loginAccount: { accountType: "GOOGLE_ADS", accountId: "5555555555" },
					productDestinationId: "987654",
				},
			],
			events: [
				{
					adIdentifiers: { gclid: "G1", wbraid: "W1" },
					eventTimestamp: "2026-12-13T10:00:00.000Z",
					transactionId: "signup-L1",
					eventSource: "WEB",
				},
			],
		});
	});

	it("caches the token across calls and retries once on 401", async () => {
		const fetchImpl = fakeFetch(
			Response.json({ requestId: "r1" }),
			new Response("", { status: 401 }),
			Response.json({ requestId: "r2" }),
		);
		const client = createGoogleAdsClient(cfg, fetchImpl);
		await client.sendSignupConversion(conversion);
		expect(await client.sendSignupConversion(conversion)).toBe("r2");
		const tokenCalls = fetchImpl.mock.calls.filter(([u]) =>
			String(u).includes("oauth2"),
		);
		// One grant up front, one more after the 401 dropped the cache.
		expect(tokenCalls).toHaveLength(2);
	});

	it("throws GoogleAdsError carrying Google's error body", async () => {
		const client = createGoogleAdsClient(
			cfg,
			fakeFetch(
				new Response('{"error":{"status":"PERMISSION_DENIED"}}', {
					status: 403,
				}),
			),
		);
		await expect(client.sendSignupConversion(conversion)).rejects.toThrow(
			new GoogleAdsError(
				'ingest failed: 403 {"error":{"status":"PERMISSION_DENIED"}}',
				403,
			),
		);
	});
});
