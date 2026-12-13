import type { GoogleAdsClient } from "../clients/google-ads";
import { adsClickIdsFromUrl } from "../clients/lead-attribution";
import type { ZohoClient } from "../clients/zoho";
import type { KV } from "../store/kv";

/**
 * Google ignores clicks older than the conversion action's click-through
 * window (max 90 days), so the record need not outlive it.
 */
const RECORD_TTL_SEC = 90 * 24 * 3600;
const SENT = "sent";
const SKIPPED = "skipped";

/**
 * Builds the "signup complete" Google Ads conversion recorder.
 *
 * KV `ads:signup-conv:<leadId>` holds the completion time while the upload is
 * pending, then `sent` / `skipped`. Keeping the first-seen time means a retry
 * (the next `/signup/state` from a stale signup cookie) still reports when the
 * signup really completed. Concurrent or repeated sends are harmless: Google
 * dedupes on `transactionId`, which is derived from the Lead id.
 *
 * @param deps.ads - Data Manager client.
 * @param deps.zoho - Reads the Lead's `First_Visited_URL` for click ids.
 * @param deps.kv - Pending/terminal state per Lead.
 * @returns `record(leadId)`; rejects on Zoho/Google/KV failure, leaving the
 *   record pending for the next attempt.
 */
export function createSignupConversionRecorder(deps: {
	ads: GoogleAdsClient;
	zoho: ZohoClient;
	kv: KV;
}): (leadId: string) => Promise<void> {
	const { ads, zoho, kv } = deps;
	return async function record(leadId) {
		const key = `ads:signup-conv:${leadId}`;
		const stored = await kv.get(key);
		if (stored === SENT || stored === SKIPPED) return;
		const at = stored ? new Date(stored) : new Date();
		if (!stored) await kv.set(key, at.toISOString(), RECORD_TTL_SEC);

		const lead = await zoho.getLead(leadId);
		const url = lead?.First_Visited_URL;
		if (typeof url !== "string" || !url) {
			// Attribution sync is best-effort and may not have landed yet: stay
			// pending so a later attempt can still find the click id.
			console.warn(
				"[ads] signup conversion pending: Lead has no First_Visited_URL",
				{ leadId },
			);
			return;
		}
		const clickIds = adsClickIdsFromUrl(url);
		if (!clickIds) {
			// Not from a Google ad (or the id was lost) — nothing Ads can match.
			await kv.set(key, SKIPPED, RECORD_TTL_SEC);
			console.log("[ads] signup conversion skipped: no click id", { leadId });
			return;
		}
		const requestId = await ads.sendSignupConversion({
			clickIds,
			transactionId: `eps-signup-${leadId}`,
			at,
		});
		await kv.set(key, SENT, RECORD_TTL_SEC);
		console.log("[ads] signup conversion sent", {
			leadId,
			requestId,
			ids: Object.keys(clickIds),
		});
	};
}
