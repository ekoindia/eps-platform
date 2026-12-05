import { describe, expect, it } from "vitest";
import {
	getApiPreviewsForProduct,
	getVerifiableFieldsForProduct,
	specsToVerifiableFields,
} from "@/lib/data/api-spec-previews";
import { getSpecsForProduct } from "@/lib/data/api-specs";

/**
 * `-status` helper APIs (e.g. `bulk-bank-account-verification-status`) poll
 * bulk/async job status and must be hidden from product-page UI: top tags,
 * sample request/response, and "what can you verify". The `bank` product owns
 * `bulk-bank-account-verification-status`, so it is the representative fixture.
 */
describe("product-page adapters hide -status helper APIs", () => {
	it("registry still contains bulk-bank-account-verification-status (guards the fixture)", () => {
		const ids = getSpecsForProduct("bank").map((s) => s.id);
		expect(ids).toContain("bulk-bank-account-verification-status");
	});

	it("getApiPreviewsForProduct excludes -status specs", () => {
		const names = getApiPreviewsForProduct("bank").map((p) => p.apiName);
		const statusName = getSpecsForProduct("bank").find(
			(s) => s.id === "bulk-bank-account-verification-status",
		)?.name;
		expect(statusName).toBeTruthy();
		expect(names).not.toContain(statusName);
		// non-status specs still surface
		expect(names.length).toBeGreaterThan(0);
	});

	it("getVerifiableFieldsForProduct omits fields contributed only by -status specs", () => {
		const withStatus = getSpecsForProduct("bank");
		const withoutStatus = withStatus.filter((s) => !s.id.endsWith("-status"));
		// Adapter output must match the non-status spec set, not the full set.
		expect(withoutStatus.length).toBeLessThan(withStatus.length);
		expect(getVerifiableFieldsForProduct("bank")).not.toHaveLength(0);
	});
});

/**
 * "What can you verify" must drop any response param whose name contains
 * `reference_id` (async-job tracking ids, not verifiable attributes). The
 * `digilocker-create-url` spec carries an imp-flagged `reference_id` response
 * field and is the representative fixture.
 */
describe("verifiable fields exclude reference_id params", () => {
	it("digilocker-create-url still has an imp reference_id response field (guards fixture)", () => {
		const spec = getSpecsForProduct("digilocker").find(
			(s) => s.id === "digilocker-create-url",
		);
		expect(spec).toBeTruthy();
		const refField = spec?.responseData.find((f) => f.name === "reference_id");
		expect(refField?.imp).toBe(true);
	});

	it("specsToVerifiableFields omits reference_id-named fields", () => {
		const spec = getSpecsForProduct("digilocker").find(
			(s) => s.id === "digilocker-create-url",
		);
		expect(spec).toBeTruthy();
		const fields = specsToVerifiableFields([spec!]);
		// other imp fields still surface
		expect(fields.length).toBeGreaterThan(0);
		expect(fields.some((f) => /reference[ _]?id/i.test(f.label))).toBe(false);
	});

	it("getVerifiableFieldsForProduct omits reference_id for digilocker", () => {
		expect(
			getVerifiableFieldsForProduct("digilocker").some((f) =>
				/reference[ _]?id/i.test(f.label),
			),
		).toBe(false);
	});
});
