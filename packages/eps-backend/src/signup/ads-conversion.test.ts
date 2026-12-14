import { describe, expect, it, vi } from "vitest";
import type { GoogleAdsClient } from "../clients/google-ads";
import type { ZohoClient } from "../clients/zoho";
import { createInMemoryKV } from "../store/kv";
import { createSignupConversionRecorder } from "./ads-conversion";

function setup(firstVisitedUrl: string | undefined, send = vi.fn()) {
	const kv = createInMemoryKV();
	const ads = {
		sendSignupConversion: send.mockResolvedValue("req-1"),
	} as unknown as GoogleAdsClient;
	const zoho = {
		getLead: vi.fn().mockResolvedValue({ First_Visited_URL: firstVisitedUrl }),
	} as unknown as ZohoClient;
	return {
		kv,
		send,
		zoho,
		record: createSignupConversionRecorder({ ads, zoho, kv }),
	};
}

describe("createSignupConversionRecorder", () => {
	it("sends once per Lead with the Lead-derived transaction id", async () => {
		const { kv, send, record } = setup("https://eps.eko.in/?gclid=G1");
		await record("L1");
		await record("L1");
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0][0]).toMatchObject({
			clickIds: { gclid: "G1" },
			transactionId: "eps-signup-L1",
		});
		expect(await kv.get("ads:signup-conv:L1")).toBe("sent");
	});

	it("skips, and remembers skipping, when the Lead has no Google click id", async () => {
		const { kv, send, zoho, record } = setup("https://eps.eko.in/aeps/");
		await record("L1");
		await record("L1");
		expect(send).not.toHaveBeenCalled();
		expect(zoho.getLead).toHaveBeenCalledTimes(1);
		expect(await kv.get("ads:signup-conv:L1")).toBe("skipped");
	});

	it("stays pending while the Lead has no first-visit URL yet", async () => {
		const { kv, send, record } = setup(undefined);
		await record("L1");
		expect(send).not.toHaveBeenCalled();
		expect(await kv.get("ads:signup-conv:L1")).toMatch(/^\d{4}-/);
	});

	it("keeps the original completion time when a failed send is retried", async () => {
		const send = vi.fn();
		const { record } = setup("https://eps.eko.in/?gclid=G1", send);
		send.mockRejectedValueOnce(new Error("google down"));
		vi.useFakeTimers({ now: new Date("2026-12-13T10:00:00Z") });
		await expect(record("L1")).rejects.toThrow("google down");
		vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
		await record("L1");
		vi.useRealTimers();
		expect(send).toHaveBeenCalledTimes(2);
		expect(send.mock.calls[1][0].at.toISOString()).toBe(
			"2026-12-13T10:00:00.000Z",
		);
	});
});
